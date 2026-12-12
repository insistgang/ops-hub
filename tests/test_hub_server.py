"""The loopback workbench consumes synthetic fixtures in these tests."""
import http.client
import json
from pathlib import Path
import plistlib
import sqlite3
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

    def test_catalog_only_lists_documented_present_directories(self):
        (self.root / "README.md").write_text(
            "## 项目\n| app | 学习 | x |\n| app/sub | 课程 | x |\n| absent | y | z |\n"
            "| ops-hub-local | tree | x |\n| alias | link | x |\n## 资料与设备档案\n| notes | 记录 | x |\n"
        )
        for d in ("app", "notes", "other", "ops-hub-local"):
            (self.root / d).mkdir()
        (self.root / "alias").symlink_to(self.root / "app")
        self.assertEqual(hub.projects(self.root), [{"slug": "app", "description": "学习"}])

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
        with hub.server(0,hub.Snapshot(loader)) as srv:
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
