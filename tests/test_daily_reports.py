import json
import sys
import tempfile
import threading
import unittest
from datetime import date
from http.client import HTTPConnection
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import daily_reports


class DailyReportsTest(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.root = Path(work.name)
        self.today = date(2026, 11, 20)
        plans = self.root / "01-Daily" / "今日计划"
        plans.mkdir(parents=True)
        (plans / "2026-11-20.md").write_text(
            "---\ntype: daily-plan\n---\n# 今日计划\n\n## 个人四象限\n内容\n", encoding="utf-8"
        )
        (plans / "2026-11-17.md").write_text("# 旧报告\n", encoding="utf-8")
        (plans / "2026-02-31.md").touch()
        (plans / "2026-11-18.md").symlink_to(self.root / "unrelated.md")
        (self.root / "unrelated.md").write_text("outside", encoding="utf-8")
        (plans / "2026-11-16.md").write_text(" \n", encoding="utf-8")
        ledger = self.root / "00-Inbox" / "硬节点台账.md"
        ledger.parent.mkdir()
        ledger.write_text(
            "## 活跃节点\n"
            "| 日期 | 类型 | 事项 | 决策日 | 影响 | 来源 | 状态 |\n"
            "| --- | --- | --- | --- | --- | --- | --- |\n"
            "| 2026-11-18 | 截止 | 逾期 | — | — | — | 活跃 |\n"
            "| 2026-11-27 | 截止 | 第七天 | — | — | — | 活跃 |\n"
            "| 2026-11-28 | 截止 | 第八天 | — | — | — | 活跃 |\n",
            encoding="utf-8",
        )

    def test_today_uses_full_report_and_current_radar(self):
        data = daily_reports.report_data(self.root, self.today, self.today)
        self.assertEqual(data["available_dates"], ["2026-11-20", "2026-11-17", "2026-11-16"])
        self.assertEqual(data["plan"]["state"], "ready")
        self.assertIn("个人四象限", data["plan"]["report"])
        self.assertNotIn("type: daily-plan", data["plan"]["report"])
        self.assertEqual([row["title"] for row in data["radar"]["items"]], ["逾期", "第七天"])

    def test_missing_or_blank_today_does_not_fall_back_and_history_does_not_use_current_radar(self):
        for when, state in [(17, "ready"), (18, "missing"), (19, "missing"), (16, "unavailable")]:
            with self.subTest(when=when):
                data = daily_reports.report_data(self.root, date(2026, 11, when), self.today)
                self.assertEqual(data["plan"]["state"], state)
                self.assertEqual(data["radar"]["state"], "current_only")
                self.assertEqual(data["radar"]["items"], [])

    def serve(self, phone=None):
        server = daily_reports.make_server(0, self.root, self.root, phone=phone)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(thread.join, 2)
        self.addCleanup(server.shutdown)
        return server.server_address[1]

    def request(self, port, path, headers=None, method="GET"):
        conn = HTTPConnection("127.0.0.1", port, timeout=3)
        try:
            conn.request(method, path, headers=headers or {})
            res = conn.getresponse()
            return res.status, dict(res.headers), res.read()
        finally:
            conn.close()

    def test_read_only_local_api_rejects_invalid_dates_and_cross_origin(self):
        port = self.serve()
        no_cache = self.request(port, "/api/daily-reports?date=2026-11-20")
        self.assertEqual(no_cache[0], 200)
        self.assertIn("no-store", no_cache[1]["Cache-Control"])
        self.assertEqual(json.loads(no_cache[2])["date"], "2026-11-20")
        self.assertEqual(self.request(port, "/api/daily-reports?date=20261120")[0], 400)
        self.assertEqual(self.request(port, "/api/daily-reports?date=2026-11-20&date=2026-11-19")[0], 400)
        self.assertEqual(self.request(port, "/api/daily-reports?date=2026-11-31")[0], 400)
        self.assertEqual(self.request(port, "/api/daily-reports", {"Host": "other.test"})[0], 403)
        self.assertEqual(self.request(port, "/api/daily-reports", {"Sec-Fetch-Site": "cross-site"})[0], 403)
        self.assertIn(self.request(port, "/api/daily-reports", method="POST")[0], [405, 501])

    def test_phone_requires_owner_and_never_exposes_other_local_files(self):
        owner = "owner@example.test"
        host = "phone-access.tail.example.test"
        (self.root / "daily-reports.html").write_text("<title>日报</title>", encoding="utf-8")
        port = self.serve(phone=(host, owner))
        headers = {"Host": host, "Tailscale-User-Login": owner}
        for path in ["/api/daily-reports", "/daily-reports", "/css/daily-reports.css"]:
            self.assertEqual(self.request(port, path, {"Host": host})[0], 403)
        self.assertEqual(self.request(port, "/api/daily-reports", {**headers, "Tailscale-User-Login": "guest@example.test"})[0], 403)
        self.assertEqual(self.request(port, "/api/daily-reports", headers)[0], 200)
        for path in ["/", "/unrelated.md", "/data/private/knowledge.js", "/.git/config", "/daily-reports/../unrelated.md"]:
            self.assertEqual(self.request(port, path, headers)[0], 404)
        self.assertEqual(self.request(port, "/api/daily-reports")[0], 403)

        navigation = {**headers, "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "document"}
        self.assertEqual(self.request(port, "/daily-reports", navigation)[0], 200)
        self.assertEqual(self.request(port, "/api/daily-reports", navigation)[0], 403)


if __name__ == "__main__":
    unittest.main()
