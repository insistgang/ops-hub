"""Read-only workbench server for ops serve. No automatic accounting or publishing."""
from __future__ import annotations

import json
import mimetypes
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
from urllib.error import HTTPError
from urllib.parse import unquote, urlsplit

import finance_publish
import hub_sources
import ops_common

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
        if section in ("GitHub 仓库索引", "资料与设备档案") or not line.startswith("| "):
            continue
        fields = [field.strip() for field in line.split("|")]
        if len(fields) < 5:
            continue
        slug, description = fields[1:3]
        if not re.fullmatch(r"[\w-]{1,72}", slug) or slug in {
            "PaperArchive", "archive", "defuddle", "ops-hub-local", "零散成品", "目录"
        }:
            continue
        path = parent / slug
        if not path.is_dir() or path.is_symlink():
            continue
        result[slug] = {"slug": slug, "description": description[:95]}
    return list(result.values())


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
    image = sources.get("english", {}).get("image")
    if image and IMAGE.fullmatch(image) and ".." not in image:
        sources["english"]["image"] = "/api/hub/" + image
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
    if not (part in SITE or re.fullmatch(r"(?:js/[\w-]+\.js|css/[\w-]+\.css|data/public/[\w-]+\.(?:js|json))", part)):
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

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        port = self.server.server_port
        host = self.headers.get("Host", "").lower()
        if host not in {f"127.0.0.1:{port}", f"localhost:{port}"}:
            return self.respond(403)
        origin = self.headers.get("Origin")
        if origin and origin != "http://" + host:
            return self.respond(403)
        if self.headers.get("Sec-Fetch-Site") in ("same-site", "cross-site") and self.headers.get("Sec-Fetch-Mode") != "navigate":
            return self.respond(403)
        url = urlsplit(self.path)
        path = unquote(url.path)
        try:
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


def server(port, snapshot=None):
    instance = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    instance.snapshot = snapshot or Snapshot()
    return instance


def serve(port=3000, open_browser=True):
    with server(port) as listener:
        url = f"http://127.0.0.1:{listener.server_port}/"
        print(f"Ops Hub 本机工作台  {url}", flush=True)
        if open_browser:
            webbrowser.open(url)
        try:
            listener.serve_forever()
        except KeyboardInterrupt:
            pass
