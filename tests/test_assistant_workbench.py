"""Tests for scripts/assistant_workbench.py: full workbench context & validated updates."""
from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))


class AssistantWorkbenchTests(unittest.TestCase):
    def setUp(self):
        import assistant_workbench as wb
        self.wb = wb
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name).resolve()
        self.pub = self.base / "public"
        self.pub.mkdir()
        (self.pub / "status.json").write_text(json.dumps({
            "meta": {"sanitized": True, "last_synced": "2026-12-21 20:30:00"},
            "topology": {"mac": {"device": "MacBook Air", "role": "主力中枢", "status": "Online"}},
            "career_summary": {
                "stats": {"total": 1, "interview": 0, "written_test": 0, "offer": 0},
                "records": [{"id": "c-1", "company": "南通大学", "position": "辅导员", "status": "笔试中", "priority": "High", "apply_date": "2026-12-19"}],
            },
            "projects_and_exams": [
                {"id": "e-cet6", "name": "大学英语六级 (CET-6)", "category": "等级考试", "type": "exam",
                 "target_date": "2026-12-12", "status": "日常积累", "next_action": "刷真题", "priority": "Medium"},
            ],
            "daily_checks": {"date": "2026-12-21", "checks": {"up": True, "move": False, "write": False, "off": False}},
            "device_allocation": {"devices": [{"name": "MacBook Air", "hardware": "M5", "role": "中枢", "primary_tasks": ["论文写作"]}]},
        }, ensure_ascii=False), encoding="utf-8")
        (self.pub / "knowledge.json").write_text(json.dumps({
            "available": True,
            "today_plan": {"date": "2026-12-21", "items": [{"n": 1, "tag": "P0", "title": "提交1+7梳理", "assignee": "本人"}]},
            "wip": {"items": [{"position": "1／首要", "title": "MS-LightCD 终读", "assignee": "本人", "action": "改投北航学报"}]},
            "hard_nodes": {"active": [{"date": "2027-01-09", "type": "考试", "title": "南通大学笔试", "decision": "已缴费", "impact": "按时赴考", "status": "活跃"}]},
            "projects": {"items": [{"name": "档案 MCP", "summary": "390 张表同步中"}]},
        }, ensure_ascii=False), encoding="utf-8")
        (self.pub / "diary-todos.json").write_text(json.dumps({
            "items": [{"id": "diary-1", "source_date": "2026-12-19", "title": "交卓繁周报", "completed": False}]
        }, ensure_ascii=False), encoding="utf-8")
        (self.pub / "energy.json").write_text(json.dumps({
            "days": [{"date": "2026-12-19", "metrics": {"精力": {"score": 4.5, "scale": 10}, "专注": {"score": 5.0, "scale": 10}}}]
        }, ensure_ascii=False), encoding="utf-8")
        (self.pub / "weight.json").write_text(json.dumps({
            "users": [{"id": "u-1", "name": "Leo", "goal": 70}],
            "records": [{"id": "w-1", "date": "2026-12-15", "weight": 76.5, "note": "晨起"}],
        }, ensure_ascii=False), encoding="utf-8")

    def test_context_covers_all_workspaces_client_state_and_overrides(self):
        actions = self.wb.validate_actions([
            {"type": "project_upsert", "id": "e-cet6", "name": "大学英语六级 (CET-6)",
             "status": "12/12 已完成笔试，成绩待公布", "next_action": "等成绩公布"},
        ], scope="public")
        overrides = self.wb.apply_actions_to_overrides({}, actions, "2026-12-21")
        ctx = self.wb.build_workbench_context(
            self.pub,
            overrides=overrides,
            client_state={
                "day": "2026-12-21",
                "activeTab": "今日概览",
                "focus": [{"text": "准备 1+7 汇报", "done": False}],
                "checks": {"up": True, "move": True, "write": False, "off": False},
                "vitaflow": {"todos": [{"id": "vf-1", "text": "下午张总审看", "completed": False}]},
            },
            scope="public",
        )
        for expected in (
            "OPS Hub 工作区总览",
            "准备 1+7 汇报",
            "下午张总审看",
            "12/12 已完成笔试，成绩待公布",
            "南通大学",
            "MS-LightCD 终读",
            "档案 MCP",
            "76.5",
        ):
            self.assertIn(expected, ctx)

    def test_validate_actions_enforces_schema_and_public_privacy(self):
        valid = self.wb.validate_actions([
            {"type": "focus_set", "items": [{"text": "写论文", "done": False}]},
            {"type": "checks_update", "checks": {"起了": True, "write": True}},
            {"type": "vitaflow_todo_add", "text": "提交测试报告", "date": "2026-12-21"},
            {"type": "weight_add", "date": "2026-12-21", "weight": 75.8, "note": "晚间"},
            {"type": "career_upsert", "company": "上海师范大学", "position": "专职辅导员", "status": "已投递", "priority": "High", "apply_date": "2026-12-14"},
        ], scope="public")
        self.assertEqual(len(valid), 5)
        self.assertTrue(all(a.get("summary") for a in valid))
        self.assertEqual(valid[1]["checks"], {"up": True, "write": True})

        # Reject private paths/keys in public scope, >3 focus items, bad weight, unknown action
        rejected = self.wb.validate_actions([
            {"type": "unknown_op"},
            {"type": "focus_set", "items": [{"text": "1"}, {"text": "2"}, {"text": "3"}, {"text": "4"}]},
            {"type": "weight_add", "date": "2026-12-21", "weight": 999},
            {"type": "project_upsert", "name": "Bad", "status": "/Users/secret/path"},
            {"type": "project_upsert", "name": "KeyLeak", "status": "sk-" + "fixture1234567890"},
        ], scope="public")
        self.assertEqual(rejected, [])

    def test_merge_overrides_into_local_sources_persists_across_sync(self):
        data_dir = self.base / "local_data"
        data_dir.mkdir()
        (data_dir / "projects.json").write_text(json.dumps([
            {"id": "e-cet6", "name": "大学英语六级 (CET-6)", "category": "等级考试", "type": "exam",
             "target_date": "2026-12-12", "status": "旧状态", "next_action": "旧动作", "priority": "Medium"}
        ], ensure_ascii=False), encoding="utf-8")
        (data_dir / "daily_checks.json").write_text(json.dumps({
            "date": "2026-12-21",
            "checks": {"up": False, "move": False, "write": False, "off": False},
            "history": [],
        }, ensure_ascii=False), encoding="utf-8")
        (data_dir / "weight_records.json").write_text(json.dumps({
            "users": [{"id": "u-1", "name": "Leo", "goal": 70}],
            "records": [],
        }, ensure_ascii=False), encoding="utf-8")
        (data_dir / "career_records.json").write_text("[]", encoding="utf-8")

        actions = self.wb.validate_actions([
            {"type": "project_upsert", "id": "e-cet6", "status": "笔试已完成，待查分", "next_action": "等成绩公布", "phase": "result_pending"},
            {"type": "checks_update", "date": "2026-12-21", "checks": {"up": True, "write": True}},
            {"type": "weight_add", "date": "2026-12-21", "weight": 75.4, "note": "实测"},
            {"type": "career_upsert", "company": "盐城幼师", "position": "08岗辅导员", "status": "初筛", "priority": "High", "apply_date": "2026-12-19"},
        ], scope="local")
        overrides = self.wb.apply_actions_to_overrides({}, actions, "2026-12-21")
        self.wb.merge_overrides_into_local_sources(data_dir, overrides)

        projects = json.loads((data_dir / "projects.json").read_text(encoding="utf-8"))
        self.assertEqual(projects[0]["status"], "笔试已完成，待查分")
        checks = json.loads((data_dir / "daily_checks.json").read_text(encoding="utf-8"))
        self.assertTrue(checks["checks"]["up"])
        self.assertTrue(checks["checks"]["write"])
        weights = json.loads((data_dir / "weight_records.json").read_text(encoding="utf-8"))
        self.assertEqual(weights["records"][-1]["weight"], 75.4)
        careers = json.loads((data_dir / "career_records.json").read_text(encoding="utf-8"))
        self.assertEqual(careers[0]["company"], "盐城幼师")

    def test_parse_plan_response_handles_json_and_fenced_blocks(self):
        raw = '```json\n{"reply": "已为你准备好更新", "actions": [{"type": "checks_update", "checks": {"up": true}}]}\n```'
        reply, actions = self.wb.parse_plan_response(raw, scope="public")
        self.assertEqual(reply, "已为你准备好更新")
        self.assertEqual(len(actions), 1)
        self.assertEqual(actions[0]["type"], "checks_update")


if __name__ == "__main__":
    unittest.main()
