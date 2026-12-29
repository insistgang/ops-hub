"""Synthetic diary and offline repositories only. Never query a model or a real remote."""

from __future__ import annotations

import datetime as dt
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import diary_refresh as diary
import publish_aliyun

ALIASES = {"names": {"测试甲": "某人"}, "relations": {}, "paths": {}, "ips": {}}
TODAY = dt.datetime(2030, 1, 1, 10, tzinfo=diary.TZ)


class DiaryTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.private = self.root / "private"

    def write(self, name, text):
        file = self.root / name
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(text, encoding="utf-8")
        return file

    def run_slot(self, when, ask, scheduled=True):
        return diary.refresh(when, self.root, self.private, ALIASES, scheduled, ask=ask)

    def test_beijing_wall_clock_and_year_boundary(self):
        for hour, slot, following in [
            (0, "24:00", 10),
            (9, "24:00", 10),
            (10, "10:00", 15),
            (14, "10:00", 15),
            (15, "15:00", 20),
            (20, "20:00", 0),
            (23, "20:00", 0),
        ]:
            moment = TODAY.replace(hour=hour).astimezone(dt.timezone(dt.timedelta(0)))
            day, label, after = diary.schedule(moment)
            self.assertEqual(label, slot)
            self.assertEqual(day, dt.date(2029, 12, 31) if hour < 10 else TODAY.date())
            self.assertEqual(after.hour, following)
            self.assertGreater(after, moment)

    def test_only_selected_section_and_dated_plans(self):
        self.write("01-Daily/今日计划/2029-12-31.md", "### 1. 过期计划")
        self.write("01-Daily/2029-12/2029-12-31.md", "## 明日计划\n- [ ] 复习单词\n## 其他\n- [x] 无关条目")
        self.write("01-Daily/2030-01/2030-01-01.md", "## 今日计划与执行状态\n- [x] 复习单词")
        draft = self.write(
            "日记.md",
            """# 2029年1月1日
去年内容
# 1月1日 周二
测试甲正在学习。电话 13000000000。转账 88 元。
```
# 1月2日
代码块中内容
```
- [ ] 整理文献
- [ ] 银行卡业务
## 明日计划
- [ ] 明天的项目
## 晚间
处理材料。
# 1月2日
下一天内容
""",
        )
        before = draft.read_bytes()
        plans, entries = diary.inputs(self.root, TODAY.date(), ALIASES)
        self.assertEqual([row["text"] for row in plans], ["复习单词", "整理文献", "个人事项（内容已隐藏）"])
        self.assertEqual(plans[0]["status"], "done")
        self.assertEqual(entries, ["某人正在学习。", "处理材料。"])
        self.assertEqual(draft.read_bytes(), before)
        self.write("01-Daily/今日计划/2030-01-01-0901.md", "### 1. 整理专利")
        self.assertEqual(diary.inputs(self.root, TODAY.date(), ALIASES)[0][0]["text"], "整理专利")

    def test_verified_quotes_and_explicit_checks_win(self):
        plans = [
            {"text": title, "status": "todo", "origin": "今日计划"}
            for title in ["提交论文", "整理专利", "整理文献", "修改代码", "口语练习"]
        ]
        plans.append({"text": "英语学习", "status": "todo", "origin": "草稿勾选"})
        entries = ["论文已提交。", "专利还没完成。", "代码已经修复。", "英语学习已完成。"]
        items = [
            (1, 1, "论文已提交"),
            (2, 2, "专利还没完成"),
            (3, 1, "论文已提交"),
            (4, 3, "捏造代码修复"),
            (5, 0, "口语练习已完成"),
            (6, 4, "英语学习已完成"),
        ]
        result = {
            "summary": "今日进展",
            "tasks": [{"plan": p, "entry": e, "quote": q, "status": "done"} for p, e, q in items],
        }
        _, rows, _ = diary.validated_report(plans, entries, result, ALIASES)
        self.assertEqual([r["status"] for r in rows], ["done", "unknown", "todo", "todo", "todo", "todo"])

    def test_no_work_on_empty_day_and_no_carry_over(self):
        self.write("日记.md", "# 12月31日\n项目已完成。")
        self.write("01-Daily/今日计划/2029-12-31.md", "### 1. 旧日任务")
        ask = Mock()
        row = self.run_slot(TODAY, ask)
        self.assertEqual((row["mode"], row["tasks"]), ("empty", []))
        ask.assert_not_called()
        self.assertIsNone(diary.view(TODAY + dt.timedelta(days=2), self.private, True))

    def test_single_call_per_slot_manual_is_independent(self):
        self.write("日记.md", "# 1月1日\n正在学习英语。")
        ask = Mock(return_value={"summary": "复习中", "tasks": []})
        self.run_slot(TODAY, ask, False)
        for hour in (10, 10, 13, 15, 16, 20, 23):
            self.run_slot(TODAY.replace(hour=hour), ask)
        self.assertEqual(
            [call.args[0]["slot"] for call in ask.call_args_list], ["manual", "10:00", "15:00", "20:00"]
        )
        self.assertEqual(diary.view(TODAY.replace(hour=21), self.private)["slot"], "20:00")
        for file in self.private.glob("*.json"):
            self.assertEqual(file.stat().st_mode & 0o777, 0o600)

    def test_midnight_can_also_show_new_plans_without_model(self):
        self.write("日记.md", "# 12月31日\n报告已提交。\n# 1月1日\n- [ ] 整理文献")
        ask = Mock(return_value={"summary": "提交报告", "tasks": []})
        midnight = TODAY.replace(hour=0)
        self.run_slot(midnight, ask)
        self.run_slot(midnight.replace(hour=7), ask)
        ask.assert_called_once()
        self.assertEqual(ask.call_args.args[0]["date"], "2029-12-31")
        data = diary.view(midnight, self.private, True)
        self.assertEqual((data["date"], data["slot"], data["mode"]), ("2030-01-01", "start", "rules"))
        self.assertEqual((data["previous"]["date"], data["previous"]["slot"]), ("2029-12-31", "24:00"))
        self.assertEqual(data["nextAt"], TODAY.isoformat(timespec="seconds"))

    def test_model_or_parse_failure_only_shows_local_evidence(self):
        self.write("日记.md", "# 1月1日\n- [x] 整理专利\n正在修改草稿。")
        for ask in (Mock(side_effect=TimeoutError("private error")), Mock(return_value={"summary": "bad"})):
            report = self.run_slot(TODAY, ask, False)
            self.assertEqual(report["mode"], "rules")
            self.assertEqual([row["status"] for row in report["tasks"]], ["done", "unknown"])
            self.assertNotIn("private error", json.dumps(report))

    def test_public_view_cannot_relay_source_or_free_text(self):
        self.write("日记.md", "# 1月1日\n- [ ] 专利内部编号甲\n正在编写论文隐私乙。")
        self.run_slot(
            TODAY,
            Mock(
                return_value={
                    "summary": "无关机密丙",
                    "next": "建议私密丁",
                    "tasks": [{"entry": 1, "plan": 0, "quote": "正在编写论文隐私乙", "status": "doing"}],
                }
            ),
        )
        data = diary.view(TODAY, self.private, True)
        self.assertEqual([t["text"] for t in data["tasks"]], ["专利材料整理", "论文写作与修改"])
        self.assertTrue(data["public"])
        self.assertIn("论文写作与修改", data["next"])
        for private in ("内部编号", "隐私乙", "机密丙", "私密丁", "evidence", "草稿勾选"):
            self.assertNotIn(private, json.dumps(data, ensure_ascii=False))


class OfflinePublishTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        base = Path(tmp.name).resolve()
        self.root = base / "work"
        self.private = base / "private"
        self.remote = str(base / "remote.git")
        self.root.mkdir()
        env = {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}
        env.update(GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1")
        for item in (
            patch.dict(os.environ, env, clear=True),
            patch.object(diary, "ROOT", self.root),
            patch.object(diary, "ORIGIN", self.remote),
            patch.object(publish_aliyun, "publish", return_value=True),
        ):
            item.start()
            self.addCleanup(item.stop)
        diary.git("init", "--bare", self.remote)
        diary.git("init", "-b", "main")
        diary.git("config", "user.name", "Fixture")
        diary.git("config", "user.email", "fixture@example.invalid")
        diary.git("remote", "add", "origin", self.remote)
        diary.atomic_write(self.root / diary.PUBLIC_PATH, {}, 0o644)
        (self.root / "other").write_text("initial")
        diary.git("add", "--", diary.PUBLIC_PATH, "other")
        diary.git("commit", "-m", "base")
        diary.git("push", "origin", "main")
        self.before = diary.remote_head()
        (self.root / "other").write_text("do not publish")
        diary.refresh(TODAY, self.root, self.private, ALIASES, True, ask=Mock())

    def test_only_projection_is_committed_and_duplicates_are_noops(self):
        head = diary.publish_progress(TODAY, self.private)
        self.assertEqual(diary.git("diff", "--name-only", self.before, head), diary.PUBLIC_PATH)
        self.assertEqual(diary.remote_head(), head)
        self.assertEqual(diary.git("show", "HEAD:other"), "initial")
        self.assertEqual((self.root / "other").read_text(), "do not publish")
        self.assertEqual(diary.publish_progress(TODAY, self.private), head)
        publish_aliyun.publish.assert_called_once()

    def test_staged_files_and_unrelated_commits_stop_automatic_push(self):
        diary.git("add", "--", "other")
        with self.assertRaises(RuntimeError):
            diary.publish_progress(TODAY, self.private)
        self.assertEqual(diary.git("diff", "--cached", "--name-only"), "other")
        diary.git("commit", "-m", "user work")
        with self.assertRaises(RuntimeError):
            diary.publish_progress(TODAY, self.private)
        self.assertEqual(diary.remote_head(), self.before)
        publish_aliyun.publish.assert_not_called()

    def test_failed_git_push_and_failed_deploy_can_resume(self):
        run = diary.git

        def fail_push(*args):
            if args[0] == "push":
                raise subprocess.CalledProcessError(1, "git")
            return run(*args)

        with (
            patch.object(diary, "git", side_effect=fail_push),
            self.assertRaises(subprocess.CalledProcessError),
        ):
            diary.publish_progress(TODAY, self.private)
        head = run("rev-parse", "HEAD")
        self.assertEqual(diary.remote_head(), self.before)
        self.assertNotEqual(head, self.before)
        publish_aliyun.publish.return_value = False
        with self.assertRaises(RuntimeError):
            diary.publish_progress(TODAY, self.private)
        self.assertEqual(diary.remote_head(), head)
        publish_aliyun.publish.return_value = True
        self.assertEqual(diary.publish_progress(TODAY, self.private), head)
        self.assertFalse((self.private / "pending.json").exists())


if __name__ == "__main__":
    unittest.main()
