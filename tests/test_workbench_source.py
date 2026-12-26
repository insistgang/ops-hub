"""行动工作台只读投影的回归测试。"""

import os
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import knowledge_source
import sanitize_public
import workbench_source

PROJECT_STATUS = """---
title: 大论文—违建识别项目状态
modified: 2026-11-27
当前阶段: IMPLEMENT
---

# 大论文—违建识别项目状态

## 当前里程碑

| 里程碑 | 状态 | 权威证据 |
|---|---|---|
| M3 数据冻结 | 已完成 | 旧口径 |
| M4 自采数据与类别验收 | 进行中：v1.1 精修 | 657 张 / 5,154 框 |

## 2026-11-27 复核

- 完成 v1.1 全量复核
- 补齐误差分析
- 同步 4-seed 方差

## 当前问题与风险

| 问题/风险 | 影响 | 应对 | 状态 |
|---|---|---|---|
| 剩余段待查项清理 | 高 | 逐段复核 | 待处理 |
| 旧版对照丢失 | 中 | 重新导出 | 已解决 |
| 数据集类别命名 | 低 | 统一命名 | 阻塞待本人确认 |

## 下一检查点

**2026-12-01** 完成第三章补充验证记录，并回报结果。

第二段不需要展示。
"""

DIARY = """# 12月25日
09:00 完成旧任务
"""

DIARY_TODAY = """# 12月26日
08:30 已经完成晨读和打卡
09:10 要整理第三章的补充验证记录
2 点半左右 处理**导师反馈**
"""

WECHAT_CURRENT = """---
last_reviewed_at: 2026-12-26T00:10:00+08:00
---

# 12月25日
昨天的事

> 覆盖：2026-12-25 00:00:00 至 2026-12-26 00:10:00

- **12/26 当日复盘**：把微信里的主线收窄到一件事

# 12月26日
今天的事实一
todo-list
- 候选一
- 候选二

### 当前只保留的行动判断
- 主线：只推进第三章补充验证记录
"""

TODAY_PLAN = """---
title: 今日计划 2026-12-26
date: 2026-12-26
---

# 今日计划

## 🎯 今日必做（1 件）

### 1. [P0] 整理第三章补充验证记录
- **第一步**：先写验证记录表头。
"""

TODO = """## 当前 WIP

| 位置 | 事项 | 下一步 |
|---|---|---|
| 1 | **微信摘要与行动建议只读投影** `[必须本人]` | 把规则移植进 OPS 并补测试 |
"""


class ProjectStatusTest(unittest.TestCase):
    def test_parses_milestone_blockers_and_next_action(self):
        parsed = workbench_source.parse_project_status(PROJECT_STATUS)
        self.assertEqual(parsed["state"], "ready")
        self.assertEqual(parsed["phase"], "IMPLEMENT")
        self.assertEqual(parsed["modified"], "2026-11-27")
        self.assertIn("M4 自采数据与类别验收", parsed["milestone"])
        self.assertEqual(len(parsed["recent_completed"]), 3)
        # 已解决的风险被过滤，只留下未关闭的两条
        self.assertEqual(len(parsed["blockers"]), 2)
        self.assertNotIn("重新导出", "".join(parsed["blockers"]))
        self.assertIn("完成第三章补充验证记录", parsed["next_action"])
        self.assertNotIn("**", parsed["next_action"])

    def test_missing_sections_report_diagnostics(self):
        parsed = workbench_source.parse_project_status("# 只有标题\n")
        self.assertEqual(parsed["state"], "parse_error")
        self.assertEqual(parsed["milestone"], None)
        self.assertIn("缺少活动里程碑", parsed["diagnostic"])


class TimelineTest(unittest.TestCase):
    def test_extracts_entries_and_latest(self):
        timeline = workbench_source.parse_timeline(DIARY_TODAY, "2026-12-26")
        self.assertTrue(timeline["exists"])
        self.assertEqual(len(timeline["entries"]), 3)
        self.assertEqual(timeline["latest"]["time"], "2 点半")
        self.assertIn("导师反馈", timeline["latest"]["text"])
        self.assertNotIn("**", timeline["latest"]["text"])

    def test_missing_day_is_reported(self):
        timeline = workbench_source.parse_timeline(DIARY, "2026-12-26")
        self.assertFalse(timeline["exists"])
        self.assertEqual(timeline["entries"], [])
        self.assertTrue(timeline["diagnostics"])

    def test_extract_diary_day_only_reads_target_day(self):
        day = workbench_source.extract_diary_day(DIARY_TODAY, "2026-12-26")
        self.assertTrue(day["exists"])
        self.assertFalse(day["review_exists"])
        self.assertIn("整理第三章", day["content"])


class WeChatTest(unittest.TestCase):
    def test_current_digest_keeps_today_only(self):
        parsed = workbench_source.parse_wechat_summary(WECHAT_CURRENT, "2026-12-26")
        self.assertTrue(parsed["is_current"])
        self.assertEqual(parsed["covered_through"], "2026-12-26 00:10:00")
        self.assertTrue(any("把微信里的主线收窄到一件事" in item for item in parsed["daily_facts"]))
        self.assertIn("主线：只推进第三章补充验证记录", parsed["current_actions"])
        self.assertIn("候选一", parsed["candidate_tasks"])

    def test_stale_digest_is_not_used_for_today(self):
        stale = "---\nlast_reviewed_at: 2026-12-26T00:10:00+08:00\n---\n\n# 12月25日\n昨天的事\n"
        parsed = workbench_source.parse_wechat_summary(stale, "2026-12-26")
        self.assertFalse(parsed["is_current"])
        self.assertEqual(parsed["daily_facts"], [])
        self.assertEqual(parsed["current_actions"], [])
        self.assertTrue(any("只覆盖到 2026-12-25" in item for item in parsed["diagnostics"]))


class NextActionTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.knowledge = Path(self.tmp.name)
        (self.knowledge / "00-Inbox").mkdir()
        (self.knowledge / "00-Inbox" / "TODO.md").write_text(TODO, encoding="utf-8")
        (self.knowledge / "日记.md").write_text(DIARY_TODAY, encoding="utf-8")

    def tearDown(self):
        self.tmp.cleanup()

    def _plan(self, is_today=True):
        return {
            "date": "2026-12-26",
            "is_today": is_today,
            "file": "2026-12-26-0900.md",
            "items": [{"title": "整理第三章补充验证记录"}],
        }

    def test_priority_order(self):
        timeline = workbench_source.parse_timeline(DIARY_TODAY, "2026-12-26")
        status = workbench_source.parse_project_status(PROJECT_STATUS)
        status["source_path"] = "项目状态.md"

        chosen = workbench_source.build_next_action(
            self.knowledge, "2026-12-26", today_plan=self._plan(), timeline=timeline
        )
        self.assertEqual(chosen["source_label"], "今日计划")
        self.assertIn("整理第三章补充验证记录", chosen["action"])

        # 今日计划不是当天时不能冒充，退到今日时间线的明确动作
        chosen = workbench_source.build_next_action(
            self.knowledge, "2026-12-26", today_plan=self._plan(is_today=False), timeline=timeline
        )
        self.assertEqual(chosen["source_label"], "今日时间线")
        self.assertIn("补充验证记录", chosen["action"])

        # 没有时间线动作时退到 TODO 唯一 WIP
        chosen = workbench_source.build_next_action(
            self.knowledge,
            "2026-12-26",
            wip={"items": [{"title": "WIP 标题", "action": "把规则移植进 OPS 并补测试"}]},
        )
        self.assertEqual(chosen["source_label"], "TODO 唯一 WIP")
        self.assertEqual(chosen["action"], "把规则移植进 OPS 并补测试")

        # 再退到项目状态下一检查点
        chosen = workbench_source.build_next_action(
            self.knowledge, "2026-12-26", project_status=status
        )
        self.assertEqual(chosen["source_label"], "项目状态")
        self.assertIn("完成第三章补充验证记录", chosen["action"])

        # 什么都没有时诚实降级
        chosen = workbench_source.build_next_action(self.knowledge, "2026-12-26")
        self.assertIsNone(chosen["action"])
        self.assertTrue(chosen["diagnostics"])

    def test_completed_line_is_not_an_action(self):
        timeline = {"entries": [{"time": "08:30", "text": "已经完成晨读和打卡"}], "source_path": "日记.md"}
        chosen = workbench_source.build_next_action(
            self.knowledge, "2026-12-26", timeline=timeline
        )
        self.assertNotEqual(chosen["source_label"], "今日时间线")


class CollectTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.knowledge = self.root / "knowledge"
        (self.knowledge / "00-Inbox").mkdir(parents=True)
        (self.knowledge / "01-Daily" / "今日计划").mkdir(parents=True)
        (self.knowledge / "01-Daily" / "2026-12").mkdir(parents=True)
        (self.knowledge / "00-Inbox" / "TODO.md").write_text(TODO, encoding="utf-8")
        (self.knowledge / "日记.md").write_text(DIARY_TODAY, encoding="utf-8")
        (self.knowledge / "微信.md").write_text(WECHAT_CURRENT, encoding="utf-8")
        (self.knowledge / "01-Daily" / "2026-12" / "2026-12-26.md").write_text(
            "---\ntitle: 日记\n---\n## 状态\n- 专注 7 分\n", encoding="utf-8"
        )
        (self.knowledge / "01-Daily" / "今日计划" / "2026-12-26-0900.md").write_text(
            TODAY_PLAN, encoding="utf-8"
        )
        self.status_file = self.root / "项目状态.md"
        self.status_file.write_text(PROJECT_STATUS, encoding="utf-8")
        self._env = os.environ.get("OPS_PROJECT_STATUS_FILE")
        self._paths_file = workbench_source.PATHS_FILE
        workbench_source.PATHS_FILE = self.root / "workbench_paths.json"
        os.environ["OPS_PROJECT_STATUS_FILE"] = str(self.status_file)

    def tearDown(self):
        workbench_source.PATHS_FILE = self._paths_file
        if self._env is None:
            os.environ.pop("OPS_PROJECT_STATUS_FILE", None)
        else:
            os.environ["OPS_PROJECT_STATUS_FILE"] = self._env
        self.tmp.cleanup()

    def test_collect_reads_project_status_wechat_and_timeline(self):
        workbench = workbench_source.collect(self.knowledge, day="2026-12-26")
        self.assertEqual(workbench["project_status"]["state"], "ready")
        self.assertTrue(workbench["timeline"]["exists"])
        self.assertTrue(workbench["wechat"]["is_current"])
        self.assertEqual(workbench["formal_diary"]["status"], ["专注 7 分"])
        self.assertEqual(workbench["next_action"]["source_label"], "今日时间线")

    def test_collect_is_read_only(self):
        files = sorted(p for p in self.knowledge.rglob("*") if p.is_file())
        before = {p: (p.read_bytes(), p.stat().st_mtime_ns) for p in files}
        workbench = workbench_source.collect(self.knowledge, day="2026-12-26")
        after = {p: (p.read_bytes(), p.stat().st_mtime_ns) for p in files}
        self.assertEqual(before, after)
        self.assertTrue(workbench)

    def test_missing_status_file_degrades_without_crashing(self):
        os.environ["OPS_PROJECT_STATUS_FILE"] = str(self.root / "不存在.md")
        workbench = workbench_source.collect(self.knowledge, day="2026-12-26")
        self.assertIsNone(workbench["project_status"])
        self.assertTrue(any("不存在" in item for item in workbench["warnings"]))

    def test_knowledge_projection_includes_workbench_but_public_does_not(self):
        projection = knowledge_source.collect(self.knowledge)
        self.assertIn("workbench", projection)
        self.assertIsNotNone(projection["workbench"])
        aliases = {"ips": {}, "paths": {}, "names": {}, "relations": {}}
        public = sanitize_public.build_public_knowledge(projection, aliases)
        self.assertIsInstance(public, dict)
        self.assertNotIn("workbench", public)
        serialized = str(public)
        # 公开白名单只含 today_plan/wip/hard_nodes/projects/finance，不含工作台的私有投影
        self.assertNotIn("导师反馈", serialized)
        self.assertNotIn("把微信里的主线收窄到一件事", serialized)
        self.assertNotIn("只推进第三章补充验证记录", serialized)


if __name__ == "__main__":
    unittest.main()
