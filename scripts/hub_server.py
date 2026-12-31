"""Read-only workbench server for ops serve. No automatic accounting or publishing."""
from __future__ import annotations

import json
import mimetypes
import os
import plistlib
import re
import sqlite3
import subprocess
import threading
import time
import webbrowser
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import urllib.error
import urllib.request
from urllib.error import HTTPError
from urllib.parse import unquote, urlsplit

import assistant_history
import assistant_models
import diary_refresh
import finance_publish
import hub_sources
import ops_common

try:
    import assistant_index
    import assistant_workbench
except ImportError:
    assistant_index = None
    assistant_workbench = None

ROOT = Path(__file__).resolve().parents[1]
TZ = hub_sources.BEIJING
SITE = {
    "index.html", "favicon.svg", "favicon-32.png", "favicon-192.png",
    "data/status.js", "data/status.json", "data/memory_rules.js", "data/memory_rules.json",
    "data/private/knowledge.js", "data/private/weight.js",
    *(f"{area}/native-workspace.{ext}" for area in ("finance", "weight-tracker", "vitaflow")
      for ext in ("css", "js")),
}
LOG = ROOT / "data/private/hub-runs.json"
DAY = re.compile(r"^\d{4}-\d{2}-\d{2}$")
IMAGE = re.compile(r"^images/daily/[\w.-]+\.(?:png|webp|jpg|jpeg)$", re.I)
GIT_METADATA_TIMEOUT = 0.5
GIT_METADATA_WORKERS = 4
GIT_REVISION = re.compile(r"^(?:[0-9a-f]{40}|[0-9a-f]{64})$")


def now():
    return datetime.now(TZ)


def projects(parent):
    """Use only locally present, documented first-level projects, never arbitrary folder contents."""
    try:
        guide = (parent / "README.md").read_text(encoding="utf-8")
    except OSError:
        return []
    result = {}
    section = ""
    for line in guide.splitlines():
        if line.startswith("## "):
            section = line[3:]
        if (section in ("GitHub 仓库索引", "资料与设备档案")
                or section.startswith(("合作", "论文", "科研", "归档"))
                or not line.startswith("| ")):
            continue
        fields = [field.strip() for field in line.split("|")]
        if len(fields) < 5:
            continue
        slug, description = fields[1:3]
        if not re.fullmatch(r"[\w-]{1,72}", slug) or slug in {
            "PaperArchive", "PaperStudio", "read_paper", "archive", "defuddle", "ops-hub-local", "零散成品", "目录"
        }:
            continue
        path = parent / slug
        if not path.is_dir() or path.is_symlink():
            continue
        result[slug] = {"slug": slug, "description": description[:95]}

    repositories = {}
    for slug in result:
        path = parent / slug
        # finance's documented dashboard repository lives one level below its local data root.
        if slug == "finance" and not path.is_symlink():
            app = path / "app"
            if not app.is_symlink() and app.is_dir() and _has_git_directory(app):
                repositories[slug] = app
                continue
        if _has_git_directory(path):
            repositories[slug] = path

    if repositories:
        with ThreadPoolExecutor(max_workers=min(GIT_METADATA_WORKERS, len(repositories))) as pool:
            pending = {pool.submit(_git_head_metadata, repository): slug
                       for slug, repository in repositories.items()}
            for future, slug in pending.items():
                try:
                    metadata = future.result()
                except Exception:
                    metadata = None
                if metadata:
                    result[slug].update(metadata)
    return list(result.values())


def _has_git_directory(path):
    git_dir = path / ".git"
    return not git_dir.is_symlink() and git_dir.is_dir()


def _git_head_metadata(repository):
    """Read only the local HEAD hash and committer epoch; never inspect the worktree."""
    environment = {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}
    environment.update({
        "GIT_OPTIONAL_LOCKS": "0",
        "GIT_NO_REPLACE_OBJECTS": "1",
        "GIT_NO_LAZY_FETCH": "1",
        "GIT_ALLOW_PROTOCOL": "",
        "GIT_CONFIG_NOSYSTEM": "1",
        "GIT_CONFIG_GLOBAL": os.devnull,
        "GIT_TERMINAL_PROMPT": "0",
    })
    try:
        completed = subprocess.run(
            ["git", "-C", str(repository), "log", "-1", "--format=%H%x00%ct",
             "--no-show-signature"],
            text=True, capture_output=True, stdin=subprocess.DEVNULL,
            timeout=GIT_METADATA_TIMEOUT, env=environment,
        )
        fields = completed.stdout.rstrip("\r\n").split("\0")
        if completed.returncode or len(fields) != 2:
            return None
        revision, raw_epoch = fields
        if not GIT_REVISION.fullmatch(revision) or not re.fullmatch(r"-?\d{1,16}", raw_epoch):
            return None
        updated_day = datetime.fromtimestamp(int(raw_epoch), TZ).date().isoformat()
        return {"updatedDay": updated_day, "revision": revision[:8]}
    except (OSError, subprocess.SubprocessError, ValueError, OverflowError, UnicodeError):
        return None


def calendar(label, directory=None):
    directory = directory or Path.home() / "Library/LaunchAgents"
    try:
        with (directory / (label + ".plist")).open("rb") as f:
            plan = plistlib.load(f).get("StartCalendarInterval")
        rows = [plan] if isinstance(plan, dict) else plan
        return sorted({f"{p['Hour']:02}:{p['Minute']:02}" for p in rows
                       if set(p) == {"Hour", "Minute"} and 0 <= p["Hour"] < 24 and 0 <= p["Minute"] < 60})
    except (OSError, ValueError, TypeError, KeyError, AttributeError, plistlib.InvalidFileException):
        return []


def content_slots(project, db_path=None):
    """Read only daily recurrence fields for active jobs assigned to this exact project."""
    db_path = db_path or Path.home() / ".workbuddy/workbuddy.db"
    if not db_path.is_file():
        return []
    try:
        with closing(sqlite3.connect(db_path.as_uri() + "?mode=ro", uri=True, timeout=.25)) as db:
            db.execute("PRAGMA query_only=ON")
            rows = db.execute(
                "SELECT rrule FROM automations WHERE status='ACTIVE' AND deleted_at IS NULL "
                "AND instr(cwds, ?) > 0", (json.dumps(str(project), ensure_ascii=False),))
            slots = set()
            for (rule,) in rows:
                parts = dict(part.split("=", 1) for part in (rule or "").split(";") if "=" in part)
                if set(parts) != {"FREQ", "BYHOUR", "BYMINUTE"} or parts["FREQ"] != "DAILY":
                    continue
                hour, minute = int(parts["BYHOUR"]), int(parts["BYMINUTE"])
                if 0 <= hour <= 23 and 0 <= minute <= 59:
                    slots.add(f"{hour:02}:{minute:02}")
            return sorted(slots)
    except (OSError, sqlite3.Error, ValueError, TypeError):
        return []


def ops_times(root, day):
    try:
        run = subprocess.run(["git", "-C", str(root), "log", "-12", "--format=%s", "--",
                              "data/public/status.json"], text=True, capture_output=True, timeout=1.5)
    except (OSError, subprocess.TimeoutExpired):
        return []
    pattern = r"^chore: sync ops status \[" + re.escape(day) + r" ([0-2]\d:[0-5]\d)\]$"
    return sorted(set(re.findall(pattern, run.stdout, re.M)))


def run_log(path=LOG):
    try:
        rows = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(rows, list):
            return [r for r in rows[-200:] if isinstance(r, dict)
                    and r.get("id") in ("ops", "finance")
                    and r.get("status") in ("ok", "error")
                    and isinstance(r.get("at"), str)
                    and re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+08:00", r["at"])]
    except (OSError, ValueError):
        pass
    return []


def record_result(module, success, path=LOG):
    """Persist only a time, a module and an exit result. No stdout or financial details."""
    if module not in ("ops", "finance"):
        raise ValueError("unknown workbench module")
    rows = run_log(path)
    rows.append({"id": module, "at": now().isoformat(timespec="seconds"),
                 "status": "ok" if success else "error"})
    ops_common.atomic_write_json(path, rows[-200:])


def verify_finance():
    """GET only the same public document as the native tab; never fall back to SSH."""
    try:
        ledger = ops_common.fetch_json(finance_publish.LEDGER_URL, timeout=4, retries=(0,), proxies=())
        if not isinstance(ledger, dict) or not DAY.fullmatch(str(ledger.get("asOf") or "")):
            raise ValueError("invalid date")
        review = finance_publish.dashboard_review(ledger)
        return {**review, "checkedAt": now().isoformat(timespec="seconds")}
    except HTTPError as error:
        error.close()
        return {"error": "账本需要授权" if error.code in (401, 403) else "暂时无法读取账本"}
    except (OSError, ValueError, TypeError, KeyError, AttributeError):
        return {"error": "账本或日记暂时无法核对"}


def collect():
    with ThreadPoolExecutor(max_workers=2) as pool:
        review = pool.submit(verify_finance)
        sources = hub_sources.collect_sources(timeout=8.0)
        try:
            sources["finance"] = review.result()
        except Exception:
            sources["finance"] = {"error": "本次财务核对未完成"}
    day = now().date().isoformat()
    sources["ops"] = {"times": ops_times(ROOT, day)}
    sources["schedules"] = {"ops": calendar("com.insistgang.opshub"),
                            "quota": calendar("com.leo.quota-report"),
                            "news": content_slots(ROOT.parent / "ai-news-radar"),
                            "english": sorted(set(content_slots(ROOT.parent / "liuji") +
                                                  calendar("com.insistgang.liuji.daily-publish")))}
    sources["runs"] = [{k: r[k] for k in ("at", "id", "status")} for r in run_log()
                       if r["at"][:10] == day]
    sources["projects"] = projects(ROOT.parent)
    sources["mode"] = "local"
    sources["observedAt"] = now().isoformat(timespec="seconds")
    english = sources.get("english", {})
    for lesson in [english, *english.get("lessons", [])]:
        image = lesson.get("image")
        if image:
            lesson["image"] = "/api/hub/" + image if IMAGE.fullmatch(image) and ".." not in image else None
    return sources


class Snapshot:
    """Coalesce concurrent readers. Private data stays in process memory only."""
    def __init__(self, loader=collect):
        self.loader = loader
        self.lock = threading.Lock()
        self.expires = 0
        self.loaded_at = 0
        self.payload = None

    def read(self, refresh=False):
        requested = time.monotonic()
        with self.lock:
            if (self.payload is None or requested >= self.expires or
                    (refresh and requested > self.loaded_at + 3) or
                    self.payload["observedAt"][:10] != now().date().isoformat()):
                self.payload = self.loader()
                self.loaded_at = time.monotonic()
                self.expires = self.loaded_at + 60
            return self.payload


def static_path(root, path):
    part = path.lstrip("/") or "index.html"
    if not (part in SITE or re.fullmatch(r"(?:js/[\w-]+\.js|css/[\w-]+\.css|vendor/[\w.-]+\.(?:js|css)|data/public/[\w-]+\.(?:js|json))", part)):
        return None
    target = (root / part).resolve()
    return target if target == root / part and target.is_file() else None


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        # Paths and query strings may carry private user information.
        pass

    def respond(self, status, content=b"", content_type="text/plain; charset=utf-8"):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Cache-Control", "private, no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Content-Length", str(len(content)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(content)

    def _local_only(self):
        port = self.server.server_port
        host = self.headers.get("Host", "").lower()
        if host not in {f"127.0.0.1:{port}", f"localhost:{port}"}:
            return False
        origin = self.headers.get("Origin")
        if origin and origin != "http://" + host:
            return False
        if self.headers.get("Sec-Fetch-Site") in ("same-site", "cross-site") and self.headers.get("Sec-Fetch-Mode") != "navigate":
            return False
        return True

    def _read_json_body(self):
        length = self.headers.get("Content-Length")
        if not length:
            return None
        try:
            size = int(length)
            if size <= 0 or size > 2 * 1024 * 1024:
                return None
            raw = self.rfile.read(size)
            return json.loads(raw.decode("utf-8"))
        except (ValueError, OSError, json.JSONDecodeError):
            return None

    def do_HEAD(self):
        self.do_GET()

    def do_POST(self):
        if not self._local_only():
            return self.respond(403)
        if self.headers.get("X-Ops-Workbench") != "1":
            return self.respond(403)
        url = urlsplit(self.path)
        path = unquote(url.path)
        try:
            if path == "/api/hub":
                return self.respond(501, b"Not Implemented")
            if path == "/api/assistant/chat":
                return self._assistant_chat()
            if path == "/api/assistant/chats":
                length = self.headers.get("Content-Length", "0")
                if not length.isdigit() or int(length) > 65536:
                    return self._assistant_failure(413, "聊天记录请求体过大")
                return self._assistant_chats()
            if path == "/api/assistant/rag":
                return self._assistant_rag()
            if path == "/api/assistant/plan":
                return self._assistant_plan()
            if path == "/api/assistant/apply":
                return self._assistant_apply()
        except Exception:
            return self._assistant_failure(503, "本机助手暂时不可用，请稍后重试")
        return self.respond(404)

    ASSISTANT_MODELS = assistant_models.MODELS
    DEFAULT_ASSISTANT_MODEL = assistant_models.DEFAULT_MODEL

    def _assistant_failure(self, status, message):
        return self.respond(status, json.dumps({"error": message}, ensure_ascii=False).encode("utf-8"),
                            "application/json; charset=utf-8")

    def _assistant_upstream_error(self, error, model):
        code = error.code
        provider = assistant_models.model_provider(model)
        label = assistant_models.provider_label(provider)
        try:
            error.close()
        except OSError:
            pass
        if code in (401, 403):
            return self._assistant_failure(502, f"{label} 接口密钥无效或权限不足")
        if code == 402:
            return self._assistant_failure(402, f"{label} 套餐额度或账户余额不足，请切换模型、等待额度重置或补充套餐")
        if code == 429:
            return self._assistant_failure(429, f"{label} 当前调用频率或时段额度已达上限，请稍后重试或切换模型")
        return self._assistant_failure(502, f"{label} 模型服务请求失败")

    def _assistant_chats(self):
        body = self._read_json_body()
        status, payload = self.server.chat_store.handle_action(body or {})
        return self.respond(status, json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                            "application/json; charset=utf-8")

    def _assistant_key_missing(self, model):
        key, _ = assistant_models.credentials_for(model, os.environ)
        if key:
            return False
        provider = assistant_models.model_provider(model)
        label = assistant_models.provider_label(provider)
        self._assistant_failure(
            503, f"{label} 接口密钥尚未在本机加载，请检查 ~/.config/ops-hub/assistant.env 并重启 ops serve")
        return True

    def _relay_assistant_stream(self, response, sources=None):
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "private, no-cache, no-store")
        self.send_header("X-Accel-Buffering", "no")
        self.send_header("Connection", "close")
        self.end_headers()
        self.close_connection = True
        try:
            if sources is not None:
                meta = json.dumps({"sources": sources}, ensure_ascii=False).encode("utf-8")
                self.wfile.write(b"data: " + meta + b"\n\n")
                self.wfile.flush()
            for line in response:
                self.wfile.write(line if line.endswith(b"\n") else line + b"\n")
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            pass
        finally:
            response.close()

    def _local_overrides_path(self):
        return ROOT / "data" / "private" / "assistant_overrides.json"

    def _read_local_overrides(self):
        p = self._local_overrides_path()
        try:
            return json.loads(p.read_text(encoding="utf-8")) if p.is_file() else {}
        except (OSError, ValueError):
            return {}

    def _openai_chat(self, messages, model=DEFAULT_ASSISTANT_MODEL, stream=False, json_mode=False):
        chosen = assistant_models.resolve_model(model)
        provider = assistant_models.model_provider(chosen)
        api_key, base_url = assistant_models.credentials_for(chosen, os.environ)
        if not api_key:
            raise RuntimeError(f"{provider} API key not set")
        payload = {
            "model": chosen,
            "reasoning_effort": "low",
            "max_completion_tokens": 16384,
            "messages": messages,
            "stream": stream,
        }
        if provider == "openai":
            payload["store"] = False
            if json_mode:
                payload["response_format"] = {"type": "json_object"}
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        request = urllib.request.Request(
            f"{base_url}/chat/completions",
            data=data,
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
                "User-Agent": "ops-hub-assistant/1.0",
            },
            method="POST",
        )
        return urllib.request.urlopen(request, timeout=120)

    def _assistant_chat(self):
        body = self._read_json_body()
        if not isinstance(body, dict) or not isinstance(body.get("messages"), list):
            return self._assistant_failure(400, "请求体格式无效")
        model = assistant_models.resolve_model(body.get("model"))
        if self._assistant_key_missing(model):
            return None
        stream = bool(body.get("stream"))
        try:
            response = self._openai_chat(body["messages"], model=model, stream=stream)
        except urllib.error.HTTPError as error:
            return self._assistant_upstream_error(error, model)
        except Exception:
            return self._assistant_failure(502, "无法连接模型服务，请检查本机网络或代理设置")

        if stream:
            return self._relay_assistant_stream(response)

        try:
            data = json.loads(response.read().decode("utf-8"))
        finally:
            response.close()
        return self.respond(200, json.dumps(data, ensure_ascii=False).encode(),
                            "application/json; charset=utf-8")

    def _assistant_rag(self):
        if assistant_index is None:
            return self._assistant_failure(503, "本机向量检索模块不可用")
        body = self._read_json_body()
        if not isinstance(body, dict) or not isinstance(body.get("query"), str):
            return self._assistant_failure(400, "请求体格式无效")
        query = body["query"].strip()
        if not query:
            return self._assistant_failure(400, "查询内容为空")
        if len(query) > 20000:
            return self._assistant_failure(400, "单次问题不能超过 20000 字")
        top_k = body.get("top_k", 5)
        try:
            top_k = int(top_k)
            if top_k < 1 or top_k > 20:
                top_k = 5
        except (ValueError, TypeError):
            top_k = 5
        model = assistant_models.resolve_model(body.get("model"))
        if self._assistant_key_missing(model):
            return None
        stream = bool(body.get("stream"))

        try:
            query_embedding = assistant_index.embed_query(query)
            results = assistant_index.search(query_embedding, top_k=top_k)
        except Exception:
            return self._assistant_failure(502, "向量检索失败，请检查本机 embedding 接口、密钥权限或网络代理")

        sources = [{"source": r.get("source"), "score": r.get("score", 0.0), "text": r.get("text", "")} for r in results]
        context_lines = [f"[{idx}] ({s['source']}) {s['text']}" for idx, s in enumerate(sources, 1) if s["text"]]
        context = "\n".join(context_lines)
        full_ctx = ""
        data_dir = ROOT / "data"
        target_dir = data_dir if (data_dir / "status.json").is_file() else (data_dir / "public")
        snapshot_time = "快照未提供"
        if assistant_workbench is not None:
            full_ctx = assistant_workbench.build_workbench_context(
                target_dir,
                overrides=self._read_local_overrides(),
                client_state=body.get("clientState"),
                scope="local",
            )
            snapshot_time = assistant_workbench.snapshot_sync_time(target_dir)
            today = datetime.now(TZ).date().isoformat()
            system_prompt = assistant_workbench.build_rag_system_prompt(today, snapshot_time)
        else:
            today = datetime.now(TZ).date().isoformat()
            system_prompt = f"你是 OPS 助手，北京时间今天是 {today}，快照最近同步时间为 {snapshot_time}。仅依据资料回答。"
        user_blob = (f"# 工作台全量实时快照\n{full_ctx}\n\n" if full_ctx else "") + f"# 检索片段\n{context}\n\n问题：{query}"
        messages = [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_blob},
        ]
        try:
            response = self._openai_chat(messages, model=model, stream=stream)
        except urllib.error.HTTPError as error:
            return self._assistant_upstream_error(error, model)
        except Exception:
            return self._assistant_failure(502, "无法连接模型服务，请检查本机网络或代理设置")

        if stream:
            return self._relay_assistant_stream(response, sources=sources)

        try:
            data = json.loads(response.read().decode("utf-8"))
        finally:
            response.close()
        choice = data.get("choices", [{}])[0]
        answer = choice.get("message", {}).get("content", "")
        if choice.get("finish_reason") == "length":
            answer += "\n\n> 提示：本次回复达到单次输出长度上限，可能未完整结束。可以让我“接着上文继续”。"
        return self.respond(200, json.dumps({"answer": answer, "sources": sources}, ensure_ascii=False).encode(),
                            "application/json; charset=utf-8")

    def _assistant_plan(self):
        if assistant_workbench is None:
            return self._assistant_failure(503, "工作台更新引擎不可用")
        body = self._read_json_body()
        if not isinstance(body, dict) or not isinstance(body.get("messages"), list) or not body["messages"]:
            return self._assistant_failure(400, "请求体格式无效")
        selected_model = assistant_models.resolve_model(body.get("model"))
        if self._assistant_key_missing(selected_model):
            return None
        data_dir = ROOT / "data"
        target_dir = data_dir if (data_dir / "status.json").is_file() else (data_dir / "public")
        full_ctx = assistant_workbench.build_workbench_context(
            target_dir,
            overrides=self._read_local_overrides(),
            client_state=body.get("clientState"),
            scope="local",
        )
        today = datetime.now(TZ).date().isoformat()
        sys_prompt = f"{assistant_workbench.PLAN_SYSTEM_GUIDE}\n\n北京时间今天是 {today}。\n\n# 工作台全量实时快照\n{full_ctx}"
        convo = [{"role": "system", "content": sys_prompt}] + [
            {"role": m["role"], "content": m["content"]}
            for m in body["messages"][-20:]
            if isinstance(m, dict) and m.get("role") in ("user", "assistant") and isinstance(m.get("content"), str)
        ]
        try:
            response = self._openai_chat(convo, model=selected_model, stream=False, json_mode=True)
            raw = json.loads(response.read().decode("utf-8"))["choices"][0]["message"]["content"]
            response.close()
        except urllib.error.HTTPError as error:
            return self._assistant_upstream_error(error, selected_model)
        except Exception:
            return self._assistant_failure(502, "模型服务暂时不可用，未生成任何数据变更")
        reply, actions = assistant_workbench.parse_plan_response(raw, scope="local")
        return self.respond(200, json.dumps({"reply": reply, "actions": actions}, ensure_ascii=False).encode(),
                            "application/json; charset=utf-8")

    def _assistant_apply(self):
        if assistant_workbench is None:
            return self.respond(503, b"Workbench engine unavailable")
        body = self._read_json_body()
        if not isinstance(body, dict):
            return self.respond(400, b"Invalid request body")
        actions = assistant_workbench.validate_actions(body.get("actions"), scope="local")
        if not actions:
            return self.respond(400, json.dumps({"error": "没有可应用的有效变更"}, ensure_ascii=False).encode(),
                                "application/json; charset=utf-8")
        today = datetime.now(TZ).date().isoformat()
        ov_path = self._local_overrides_path()
        ov_path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        updated = assistant_workbench.apply_actions_to_overrides(self._read_local_overrides(), actions, today)
        ov_path.write_text(json.dumps(updated, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        os.chmod(ov_path, 0o600)
        assistant_workbench.merge_overrides_into_local_sources(ROOT / "data", updated)
        return self.respond(200, json.dumps({"applied": len(actions), "overrides": updated}, ensure_ascii=False).encode(),
                            "application/json; charset=utf-8")

    def do_GET(self):
        if not self._local_only():
            return self.respond(403)
        url = urlsplit(self.path)
        path = unquote(url.path)
        try:
            if path == "/api/assistant/overrides":
                return self.respond(200, json.dumps({"overrides": self._read_local_overrides()}, ensure_ascii=False).encode(),
                                    "application/json; charset=utf-8")
            if path == "/api/hub/diary-progress":
                if self.headers.get("X-Ops-Workbench") != "1":
                    return self.respond(403)
                data = diary_refresh.view(now(), ROOT / "data/private/diary-progress")
                return self.respond(200, json.dumps(data, ensure_ascii=False, allow_nan=False).encode(),
                                    "application/json; charset=utf-8")
            if path in ("/api/hub/ledger", "/api/hub/vita"):
                # Same public GET as the native page, with no local credentials or SSH fallback.
                if self.headers.get("X-Ops-Workbench") != "1":
                    return self.respond(403)
                try:
                    endpoint = (finance_publish.LEDGER_URL if path.endswith("/ledger")
                                else "https://finance.insistgang.top/api/public")
                    body = ops_common.fetch_bytes(endpoint, timeout=6, retries=(0,), proxies=())
                except HTTPError as error:
                    error.close()
                    return self.respond(error.code if error.code in (401, 403) else 502)
                if len(body) > 8 * 1024 * 1024 or not isinstance(json.loads(body), dict):
                    return self.respond(502)
                return self.respond(200, body, "application/json; charset=utf-8")
            if path == "/api/hub":
                if self.headers.get("X-Ops-Workbench") != "1":
                    return self.respond(403)
                data = self.server.snapshot.read(refresh=url.query == "refresh=1")
                return self.respond(200, json.dumps(data, ensure_ascii=False, allow_nan=False).encode(),
                                    "application/json; charset=utf-8")
            if path.startswith("/api/hub/images/daily/"):
                rel = path[len("/api/hub/"):]
                root = ROOT.parent / "liuji/frontend/public"
                if not IMAGE.fullmatch(rel) or ".." in rel:
                    return self.respond(404)
                source = root / rel
                if source.resolve() != source or source.stat().st_size > 16 * 1024 * 1024:
                    return self.respond(404)
            else:
                source = static_path(ROOT, path)
            if not source:
                return self.respond(404)
            self.respond(200, source.read_bytes(), mimetypes.guess_type(source.name)[0] or "application/octet-stream")
        except (BrokenPipeError, ConnectionResetError):
            return
        except (FileNotFoundError, IsADirectoryError):
            self.respond(404)
        except Exception:
            self.respond(503, b"Unavailable")


def server(port, snapshot=None, chat_db=None):
    instance = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    instance.snapshot = snapshot or Snapshot()
    instance.chat_store = assistant_history.ChatStore(chat_db or (ROOT / "data" / "private" / "assistant" / "chats.db"))
    return instance


def _load_local_assistant_env():
    env_file = Path.home() / ".config/ops-hub/assistant.env"
    try:
        if not env_file.is_file() or env_file.is_symlink():
            return
        for raw in env_file.read_text(encoding="utf-8").splitlines():
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            key = key.strip()
            if key in ("OPENAI_API_KEY", "OPENAI_BASE_URL", "KIMI_API_KEY", "KIMI_BASE_URL",
                       "MINIMAX_API_KEY", "MINIMAX_BASE_URL", "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY"):
                os.environ.setdefault(key, value.strip())
    except OSError:
        pass


def serve(port=3000, open_browser=True):
    _load_local_assistant_env()
    with server(port) as listener:
        url = f"http://127.0.0.1:{listener.server_port}/"
        print(f"Ops Hub 本机工作台  {url}", flush=True)
        if open_browser:
            webbrowser.open(url)
        try:
            listener.serve_forever()
        except KeyboardInterrupt:
            pass
