"""The loopback workbench consumes synthetic fixtures in these tests."""
import http.client
import io
import json
import os
from pathlib import Path
import plistlib
import sqlite3
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest.mock import Mock, patch
from urllib.error import HTTPError

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import hub_server as hub


class HubTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()

    def make_repo(self, path, commit_date=None):
        path.mkdir(parents=True, exist_ok=True)
        env = {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}
        env.update({
            "GIT_AUTHOR_NAME": "Fixture",
            "GIT_AUTHOR_EMAIL": "fixture@example.invalid",
            "GIT_COMMITTER_NAME": "Fixture",
            "GIT_COMMITTER_EMAIL": "fixture@example.invalid",
        })
        subprocess.run(["git", "init", "-q", str(path)], check=True,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env=env)
        if commit_date:
            (path / "fixture.txt").write_text("fixture", encoding="utf-8")
            subprocess.run(["git", "-C", str(path), "add", "--", "fixture.txt"], check=True,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env=env)
            env["GIT_AUTHOR_DATE"] = commit_date
            env["GIT_COMMITTER_DATE"] = commit_date
            subprocess.run(["git", "-C", str(path), "commit", "-q", "-m", "fixture"], check=True,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env=env)
        return path

    def test_catalog_only_lists_documented_present_directories(self):
        (self.root / "README.md").write_text(
            "## 项目\n| app | 学习 | x |\n| app/sub | 课程 | x |\n| absent | y | z |\n"
            "| ops-hub-local | tree | x |\n| alias | link | x |\n| archive | 归档 | x |\n"
            "| PaperArchive | 外部论文 | x |\n| defuddle | 外部克隆 | x |\n"
            "## GitHub 仓库索引\n| indexed | 索引 | x |\n"
            "## 论文项目\n| manuscripts | 稿件 | x |\n"
            "## 合作项目\n| partner | 合作 | x |\n"
            "## 资料与设备档案\n| notes | 记录 | x |\n"
        )
        for d in ("app", "notes", "other", "ops-hub-local", "archive", "PaperArchive",
                  "defuddle", "indexed", "partner", "manuscripts"):
            (self.root / d).mkdir()
        (self.root / "alias").symlink_to(self.root / "app")
        self.assertEqual(hub.projects(self.root), [{"slug": "app", "description": "学习"}])

    def test_project_metadata_uses_head_revision_and_beijing_committer_day(self):
        (self.root / "README.md").write_text("## 项目\n| app | 学习 | x |\n", encoding="utf-8")
        repo = self.make_repo(self.root / "app", "2026-01-01T16:30:00+00:00")
        expected_revision = subprocess.run(
            ["git", "-C", str(repo), "rev-parse", "--short=8", "HEAD"],
            check=True, text=True, capture_output=True,
        ).stdout.strip()

        rows = hub.projects(self.root)

        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["updatedDay"], "2026-01-02")
        self.assertEqual(rows[0]["revision"], expected_revision)
        self.assertEqual(set(rows[0]), {"slug", "description", "updatedDay", "revision"})

    def test_projects_skip_symlinks_worktrees_unlisted_repositories_and_aggregate_children(self):
        (self.root / "README.md").write_text(
            "## 项目\n| app | 学习 | x |\n| index | 聚合索引 | x |\n"
            "| alias | 软链 | x |\n| checkout | 工作树 | x |\n", encoding="utf-8")
        app = self.make_repo(self.root / "app", "2026-01-01T00:00:00+00:00")
        (self.root / "index/repos/upstream").mkdir(parents=True)
        self.make_repo(self.root / "index/repos/upstream/.", "2026-01-01T00:00:00+00:00")
        self.make_repo(self.root / "unlisted", "2026-01-01T00:00:00+00:00")
        (self.root / "checkout").mkdir()
        (self.root / "checkout/.git").write_text("gitdir: ../app/.git/worktrees/checkout\n", encoding="utf-8")
        self.make_repo(self.root / "external", "2026-01-01T00:00:00+00:00")
        (self.root / "alias").symlink_to(self.root / "external")
        (self.root / ".git").mkdir()

        with patch.object(hub, "_git_head_metadata", wraps=hub._git_head_metadata) as reader:
            rows = hub.projects(self.root)

        self.assertEqual([row["slug"] for row in rows], ["app", "index", "checkout"])
        self.assertEqual(reader.call_count, 1)
        self.assertEqual(reader.call_args.args[0], app)
        self.assertNotIn("updatedDay", rows[1])
        self.assertNotIn("revision", rows[2])

    def test_finance_uses_documented_app_repository_when_available(self):
        (self.root / "README.md").write_text("## 项目\n| finance | 账务 | x |\n", encoding="utf-8")
        self.make_repo(self.root / "finance", "2024-01-01T00:00:00+00:00")
        app = self.make_repo(self.root / "finance/app", "2026-01-01T16:30:00+00:00")

        row = hub.projects(self.root)[0]

        self.assertEqual(row["updatedDay"], "2026-01-02")
        self.assertEqual(row["revision"], subprocess.run(
            ["git", "-C", str(app), "rev-parse", "--short=8", "HEAD"],
            check=True, text=True, capture_output=True,
        ).stdout.strip())

    def test_unavailable_head_keeps_existing_project_record(self):
        (self.root / "README.md").write_text("## 项目\n| app | 学习 | x |\n", encoding="utf-8")
        self.make_repo(self.root / "app", "2026-01-01T00:00:00+00:00")
        with patch.object(hub.subprocess, "run", side_effect=PermissionError("unavailable")):
            row = hub.projects(self.root)[0]
        self.assertEqual(row, {"slug": "app", "description": "学习"})

        with patch.object(hub.subprocess, "run", side_effect=subprocess.TimeoutExpired("git", 0.5)):
            row = hub.projects(self.root)[0]
        self.assertEqual(row, {"slug": "app", "description": "学习"})

    def test_unborn_repository_keeps_existing_project_record(self):
        (self.root / "README.md").write_text("## 项目\n| app | 学习 | x |\n", encoding="utf-8")
        self.make_repo(self.root / "app")
        self.assertEqual(hub.projects(self.root), [{"slug": "app", "description": "学习"}])

    def test_git_metadata_command_disables_lazy_fetch_and_protocols(self):
        revision = "a" * 40
        completed = Mock(returncode=0, stdout=f"{revision}\0{int(1767225600)}\n")
        with patch.object(hub.subprocess, "run", return_value=completed) as run:
            metadata = hub._git_head_metadata(self.root)

        self.assertEqual(metadata["revision"], revision[:8])
        env = run.call_args.kwargs["env"]
        self.assertEqual(env["GIT_NO_LAZY_FETCH"], "1")
        self.assertEqual(env["GIT_ALLOW_PROTOCOL"], "")
        self.assertEqual(env["GIT_OPTIONAL_LOCKS"], "0")
        self.assertEqual(run.call_args.kwargs["timeout"], hub.GIT_METADATA_TIMEOUT)

    def test_calendar_returns_real_slots_and_ignores_invalid_dates(self):
        p = self.root / "fixture.plist"
        p.write_bytes(plistlib.dumps({"StartCalendarInterval":
            [{"Hour":20,"Minute":30}, {"Hour":2,"Minute":7}, {"Hour":25,"Minute":12}]}))
        self.assertEqual(hub.calendar("fixture", self.root), ["02:07", "20:30"])
        self.assertEqual(hub.calendar("missing", self.root), [])

    def test_only_active_exact_project_daily_jobs_supply_slots(self):
        path=self.root/"example.db"
        db=sqlite3.connect(path)
        db.execute("CREATE TABLE automations (status TEXT, deleted_at TEXT, cwds TEXT, rrule TEXT)")
        for name,status,hour in [("docs","ACTIVE",8),("docs-old","ACTIVE",9),("docs","PAUSED",10)]:
            db.execute("INSERT INTO automations VALUES (?,NULL,?,?)",
                       (status,json.dumps([str(self.root/name)], ensure_ascii=False),
                        f"FREQ=DAILY;BYHOUR={hour};BYMINUTE=15"))
        db.commit()
        db.close()
        self.assertEqual(hub.content_slots(self.root/"docs",path),["08:15"])
        self.assertEqual(hub.content_slots(self.root/"other",path),[])

    def test_ledger_failure_never_reads_private_fallback(self):
        with patch.object(hub.ops_common, "fetch_json", side_effect=HTTPError("test",403,"locked",None,None)), \
                patch.object(hub.finance_publish, "fetch_ledger") as authenticated:
            self.assertEqual(hub.verify_finance(), {"error": "账本需要授权"})
            authenticated.assert_not_called()

    def test_published_rows_are_not_copied_to_hub_output(self):
        with patch.object(hub.ops_common,"fetch_json",return_value={"asOf":"2031-04-04","accounts":["private"]}), \
                patch.object(hub.finance_publish,"dashboard_review",return_value={"asOf":"2031-04-04","days":[]}):
            result=hub.verify_finance()
        self.assertNotIn("private", json.dumps(result))
        self.assertIn("checkedAt", result)

    def test_history_is_local_metadata_only(self):
        path = self.root / "private" / "runs.json"
        hub.record_result("finance", False, path)
        hub.record_result("ops", True, path)
        rows = hub.run_log(path)
        self.assertEqual([r["status"] for r in rows], ["error","ok"])
        self.assertTrue(all(set(r)=={"at","id","status"} for r in rows))
        with self.assertRaises(ValueError):
            hub.record_result("unrecognized", True, path)

    def test_files_and_symlinks_outside_allowlist_are_rejected(self):
        (self.root/"index.html").write_text("ok")
        (self.root/"js").mkdir()
        (self.root/"vendor").mkdir()
        (self.root/"vendor/tailwind.css").write_text("ok")
        self.assertEqual(hub.static_path(self.root, "/vendor/tailwind.css"), self.root/"vendor/tailwind.css")
        (self.root/"js/bad.js").symlink_to(self.root/"index.html")
        self.assertEqual(hub.static_path(self.root,"/"),self.root/"index.html")
        for path in ["/js/bad.js", "/.git/config", "/../index.html","/data/private/hub-runs.json",
                     "/data/private_aliases.json", "/data/knowledge.json", "/scripts/collector.py"]:
            self.assertIsNone(hub.static_path(self.root,path),path)

    def test_new_day_does_not_reuse_old_cache(self):
        stamp=hub.now().isoformat()
        loader=Mock(side_effect=[{"observedAt":"2000-01-01T00:00:00+08:00"},{"observedAt":stamp}])
        cache=hub.Snapshot(loader)
        cache.read()
        self.assertEqual(cache.read()["observedAt"],stamp)
        cache.read()
        self.assertEqual(loader.call_count,2)

    def test_http_prevents_cross_origin_reads_and_rejects_writes(self):
        loader=Mock(return_value={"mode":"local","observedAt":hub.now().isoformat()})
        with hub.server(0, hub.Snapshot(loader), chat_db=self.root / 'chats.db') as srv:
            thread=threading.Thread(target=srv.serve_forever,daemon=True)
            thread.start()
            def request(path,headers,method="GET"):
                con=http.client.HTTPConnection("127.0.0.1",srv.server_port,timeout=3)
                con.request(method,path,headers=headers)
                reply=con.getresponse()
                response=(reply.status,reply.getheader("Cache-Control"),reply.read())
                con.close()
                return response
            try:
                head={"X-Ops-Workbench":"1"}
                for headers in ({}, dict(head,Host="example.invalid"), dict(head,Origin="https://example.invalid"),
                                {**head,"Sec-Fetch-Site":"cross-site"}):
                    self.assertEqual(request("/api/hub",headers)[0],403)
                    self.assertEqual(request("/api/hub/diary-progress",headers)[0],403)
                with patch.object(hub.diary_refresh, "view", return_value={"date":"2030-01-01"}) as reader:
                    code,cache,body=request("/api/hub/diary-progress",head)
                    self.assertEqual(code,200)
                    self.assertIn("no-store",cache)
                    self.assertEqual(json.loads(body),{"date":"2030-01-01"})
                    reader.assert_called_once()
                self.assertEqual(request("/data/private/diary-progress/job.json",head)[0],404)
                self.assertEqual(request("/api/hub/ledger",{})[0],403)
                self.assertEqual(request("/api/hub/vita",{})[0],403)
                self.assertEqual(request("/api/hub",head,"POST")[0],501)
                self.assertEqual(request("/data/%2e%2e/.git/config",{})[0],404)
                self.assertEqual(request("/api/hub/images/daily/%2e%2e/x.png",{})[0],404)
                loader.assert_not_called()
                code,cache,body=request("/api/hub",head)
                self.assertEqual(code,200)
                self.assertIn("no-store",cache)
                self.assertEqual(json.loads(body)["mode"],"local")
                self.assertEqual(request("/api/hub",head)[0],200)
                loader.assert_called_once()
            finally:
                srv.shutdown()
                thread.join(timeout=2)


class AssistantLoopbackTests(unittest.TestCase):
    def srv_db_path(self):
        if not hasattr(self, '_tmp_db'):
            self._tmp_db = tempfile.TemporaryDirectory()
            self.addCleanup(self._tmp_db.cleanup)
        return Path(self._tmp_db.name) / 'chats.db'

    def setUp(self):
        self.srv = hub.server(0, hub.Snapshot(lambda: {}), chat_db=self.srv_db_path())
        self.thread = threading.Thread(target=self.srv.serve_forever, daemon=True)
        self.thread.start()
        self.addCleanup(self.thread.join, 2)
        self.addCleanup(self.srv.server_close)
        self.addCleanup(self.srv.shutdown)

    def post(self, path, payload):
        con = http.client.HTTPConnection("127.0.0.1", self.srv.server_port, timeout=4)
        try:
            con.request("POST", path, json.dumps(payload).encode(), {
                "X-Ops-Workbench": "1", "Content-Type": "application/json",
            })
            reply = con.getresponse()
            return reply.status, reply.getheader("Content-Type", ""), reply.read()
        finally:
            con.close()

    def test_rag_errors_are_actionable_json_and_do_not_leak_exception_text(self):
        with patch.dict(hub.os.environ, {}, clear=True):
            status, mime, body = self.post("/api/assistant/rag", {"query": "你好啊"})
        self.assertEqual(status, 503)
        self.assertTrue(mime.startswith("application/json"))
        self.assertIn("assistant.env", json.loads(body)["error"])

        with patch.dict(hub.os.environ, {"OPENAI_API_KEY": "test-key"}), \
                patch.object(hub.assistant_index, "embed_query", side_effect=RuntimeError("private-secret-detail")):
            status, _, body = self.post("/api/assistant/rag", {"query": "你好啊"})
        self.assertEqual(status, 502)
        data = json.loads(body)
        self.assertIn("向量检索失败", data["error"])
        self.assertNotIn("private-secret-detail", body.decode())

    def test_openai_chat_uses_urllib_request_and_configured_model(self):
        fake_response = io.BytesIO(b'{}')
        with patch.dict(hub.os.environ, {"OPENAI_API_KEY": "test-key", "OPENAI_BASE_URL": "https://api.example.test/v1/"}), \
                patch("urllib.request.urlopen", return_value=fake_response) as opened:
            result = hub.Handler._openai_chat(hub.Handler, [{"role": "user", "content": "hi"}], model="gpt-6.1-sol")
        self.assertIs(result, fake_response)
        request = opened.call_args.args[0]
        self.assertEqual(request.full_url, "https://api.example.test/v1/chat/completions")
        self.assertEqual(json.loads(request.data)["model"], "gpt-6.1-sol")

    def test_rag_stream_relays_sse_and_reports_upstream_http_errors_safely(self):
        event = 'data: {"choices":[{"delta":{"content":"你好"}}]}\n\ndata: [DONE]\n\n'.encode('utf-8')
        with patch.dict(hub.os.environ, {"OPENAI_API_KEY": "test-key"}), \
                patch.object(hub.assistant_index, "embed_query", return_value=[1.0, 0.0]), \
                patch.object(hub.assistant_index, "search", return_value=[
                    {"source": "fixture", "score": 0.9, "text": "公开片段"}]), \
                patch.object(hub.assistant_workbench, "build_workbench_context", return_value="工作台快照"), \
                patch.object(hub.Handler, "_openai_chat", return_value=io.BytesIO(event)) as chat:
            status, mime, body = self.post("/api/assistant/rag", {"query": "你好啊", "stream": True})
        self.assertEqual(status, 200)
        self.assertTrue(mime.startswith("text/event-stream"))
        text = body.decode()
        self.assertIn('"sources"', text)
        self.assertIn("你好", text)
        self.assertIn("data: [DONE]", text)
        messages = chat.call_args.args[0]
        self.assertIn("工作台快照", messages[1]["content"])
        self.assertIn("标准 Markdown 表格", messages[0]["content"])
        self.assertIn("【七、输出风格】", messages[0]["content"])
        self.assertIn("快照最近同步时间", messages[0]["content"])
        self.assertNotIn("{{", messages[0]["content"])

        upstream = HTTPError("https://example.invalid/v1/chat/completions", 401, "Unauthorized", None,
                             io.BytesIO(b'{"error":{"message":"secret provider detail"}}'))
        with patch.dict(hub.os.environ, {"OPENAI_API_KEY": "test-key"}), \
                patch.object(hub.assistant_index, "embed_query", return_value=[1.0, 0.0]), \
                patch.object(hub.assistant_index, "search", return_value=[]), \
                patch.object(hub.Handler, "_openai_chat", side_effect=upstream):
            status, _, body = self.post("/api/assistant/rag", {"query": "你好", "stream": True})
        self.assertEqual(status, 502)
        error = json.loads(body)["error"]
        self.assertIn("接口密钥无效或权限不足", error)
        self.assertNotIn("secret provider detail", error)

    def test_non_openai_provider_routing_and_key_isolation(self):
        response = io.BytesIO(b'{}')
        with patch.dict(hub.os.environ, {"MINIMAX_API_KEY": "mm-local-key"}, clear=True), \
                patch("urllib.request.urlopen", return_value=response) as opened:
            hub.Handler._openai_chat(hub.Handler, [{"role": "user", "content": "hi"}], model="DeepSeek-Flash")
        request = opened.call_args.args[0]
        self.assertEqual(request.full_url, "https://api.minimax.cn/v1/chat/completions")
        self.assertEqual(request.get_header("Authorization"), "Bearer mm-local-key")
        self.assertEqual(json.loads(request.data)["model"], "DeepSeek-Flash")
        self.assertNotIn("store", json.loads(request.data))

        with patch.dict(hub.os.environ, {"OPENAI_API_KEY": "gpt-only"}, clear=True):
            with self.assertRaises(RuntimeError):
                hub.Handler._openai_chat(hub.Handler, [{"role": "user", "content": "hi"}], model="k3.1-pro")
            with patch.object(hub.assistant_index, "embed_query", side_effect=AssertionError("must not embed")):
                status, _, body = self.post("/api/assistant/rag", {"query": "你好", "model": "k3.1-pro"})
            self.assertEqual(status, 503)
            self.assertIn("Kimi", json.loads(body)["error"])

        quota = HTTPError("https://api.minimax.cn/v1/chat/completions", 402, "Payment Required", None, None)
        with patch.dict(hub.os.environ, {"MINIMAX_API_KEY": "mm-key"}, clear=True), \
                patch.object(hub.assistant_index, "embed_query", return_value=[1.0]), \
                patch.object(hub.assistant_index, "search", return_value=[]), \
                patch.object(hub.Handler, "_openai_chat", side_effect=quota):
            status, _, body = self.post("/api/assistant/rag", {"query": "hi", "model": "MiniMax-M3.1-Flash"})
        self.assertEqual(status, 402)
        self.assertIn("套餐额度", json.loads(body)["error"])

    def test_chat_history_api_works_without_model_key(self):
        conv = {"id": "chat_localapi1", "title": "本机历史", "created_at": 50000, "updated_at": 50000}
        msg = {"id": "msg_localapi1", "role": "user", "content": "不调用模型也能保存", "model": "", "created_at": 50000, "updated_at": 50000}
        with patch.dict(hub.os.environ, {}, clear=True):
            status, mime, body = self.post("/api/assistant/chats", {"action": "save", "conversation": conv, "message": msg})
            self.assertEqual((status, json.loads(body)["saved"]), (200, 1))
            self.assertTrue(mime.startswith("application/json"))
            status, _, body = self.post("/api/assistant/chats", {"action": "list", "query": "保存"})
            self.assertEqual(status, 200)
            self.assertEqual(json.loads(body)["conversations"][0]["title"], "本机历史")
