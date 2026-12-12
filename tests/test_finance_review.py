"""隔离的虚构日记：差异预览、人工确认与默认发布边界。"""
import copy
import io
import json
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import finance_publish
import finance_sync


def ledger_fixture():
    """完全虚构且自洽的账本，不引用用户账目或其他测试的历史样例。"""
    return {
        "period": "2031-03", "asOf": "2031-03-06", "updatedAt": "2031-03-06",
        "daysInPeriod": 6, "status": "虚构测试账本", "assetSnapshotDate": "2031-03-06",
        "summary": {
            "incomeTotal": 0.0, "expenseTotal": 40.0, "routineTotal": 40.0,
            "oneTimeTotal": 0.0, "dailyAverageRoutine": 6.67, "dailyAverageTotal": 6.67,
            "netSavings": -40.0, "netSavingsExcludeFamily": -40.0,
            "receivablesTotal": 75.0, "totalAssets": 300.0, "totalNetAssets": 300.0,
        },
        "receivables": [{"title": "虚构应收A", "amount": 75.0, "type": "个人借款",
                         "status": "仅供测试的虚构应收", "desc": "无真实资金往来"}],
        "expenseStructure": [{"category": "日常餐饮及其他", "amount": 40.0, "type": "routine",
                              "desc": "餐饮34、日用品4.4、交通1.6", "color": "#EC4899"}],
        "transactions": {
            "coverage": "partial", "note": "虚构测试说明", "total": 40.0, "count": 4,
            "recordedDays": 1, "maxDay": 6, "coverageRatio": 100.0,
            "avgPerRecordedDay": 40.0, "avgPerItem": 10.0,
            "maxItem": {"amount": 27.35, "category": "餐饮", "note": "样例午餐",
                        "date": "2031-03-04"},
            "daily": [
                {"day": 4, "routine": 40.0, "capital": 0.0, "total": 40.0,
                 "count": 4, "recordStatus": "recorded"},
                {"day": 6, "routine": 0.0, "capital": 0.0, "total": 0.0,
                 "count": 0, "recordStatus": "confirmed_zero"},
            ],
            "byDay": [], "zeroDays": [6], "reviewDays": [], "byCategory": [],
            "items": [
                {"date": "2031-03-04", "day": 4, "amount": 27.35, "category": "餐饮",
                 "note": "样例午餐", "account": "", "kind": "routine", "weekday": "二", "color": "#EC4899"},
                {"date": "2031-03-04", "day": 4, "amount": 6.65, "category": "餐饮",
                 "note": "样例晚餐", "account": "", "kind": "routine", "weekday": "二", "color": "#EC4899"},
                {"date": "2031-03-04", "day": 4, "amount": 4.4, "category": "日用品",
                 "note": "测试日用品", "account": "", "kind": "routine", "weekday": "二", "color": "#94A3B8"},
                {"date": "2031-03-04", "day": 4, "amount": 1.6, "category": "交通",
                 "note": "测试交通", "account": "", "kind": "routine", "weekday": "二", "color": "#0EA5E9"},
            ],
        },
        "spendingRhythm": {},
        "monthlySummaries": [{"period": "2031-03", "through": "2031-03-06", "expense": 40.0, "note": "测试月报"}],
        "historicalComparison": [{"month": "3月（已记录）", "expense": 40.0, "income": 0.0, "savings": -40.0}],
    }


DAY_TEXT = ("- 支出：样例午餐 13.50 元 + 样例晚餐测试餐食 16.25 元，"
            "当日个人实付支出合计 **29.75 元**（日常支出走微信；"
            "另转账示例对象乙 26.40 元往来应急借款，属暂付周转资本项单独标注）\n")


FORMULA = "- 支出：样例午餐 `13.50` 元 + 样例晚餐测试餐食 `16.25` 元 = `29.75` 元（其他说明）\n"
MIXED_FORMULA = ("- 支出：样例午餐测试餐食甲 `14.75` 元 + 测试话费充值 `44` 元"
                 "（测试优惠 `0.50` 元，实付约 `43.50`--`44.00` 元待核） + 样例晚餐测试餐食乙 `14.75` 元"
                 " = 约 `73.00`--`73.50` 元（餐饮 `29.50` 元 + 通讯充值约 `43.50`--`44.00` 元；另有资金往来）。")


class FinanceReviewTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.daily = self.root / "01-Daily" / "2031-03"
        self.daily.mkdir(parents=True)
        self.aliases = patch.object(finance_sync, "load_aliases", return_value={})
        self.aliases.start()
        self.addCleanup(self.aliases.stop)
        output = redirect_stdout(io.StringIO())
        output.__enter__()
        self.addCleanup(output.__exit__, None, None, None)

    def diary(self, text=FORMULA, stamp="2031-03-17"):
        target = self.root / "01-Daily" / stamp[:7] / (stamp + ".md")
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(text, encoding="utf-8")
        return target

    def partial_ledger(self, amount=13.5, note="样例午餐"):
        ledger = ledger_fixture()
        ledger["transactions"]["daily"].append({
            "day": 17, "routine": amount, "capital": 0.0, "total": amount,
            "count": 1, "recordStatus": "recorded"})
        ledger["transactions"]["items"].append({
            "date": "2031-03-17", "day": 17, "amount": amount, "category": "餐饮",
            "note": note, "kind": "routine", "account": "", "weekday": "一", "color": "#EC4899"})
        ledger["transactions"]["total"] = 40.0 + amount
        ledger["transactions"]["count"] = 5
        return ledger

    def test_formula_is_recognized_but_not_implicitly_applied(self):
        parsed = finance_sync.parse_day(FORMULA, 17)
        self.assertIsNotNone(parsed)
        self.assertEqual(parsed["total"], 29.75)
        ledger = ledger_fixture()
        original = copy.deepcopy(ledger)
        changed, _ = finance_sync.apply_day(ledger, parsed, {}, 2031, 3)
        self.assertFalse(changed)
        self.assertEqual(ledger, original)

    def test_dashboard_reports_only_proven_missing_and_never_raw_text(self):
        self.diary(FORMULA.replace("其他说明", "私密线索甲；测试充值约 44 元，待核"))
        ledger = self.partial_ledger()
        original = copy.deepcopy(ledger)
        review = finance_publish.dashboard_review(ledger, self.root)
        self.assertEqual(review["missingCount"], 1)
        self.assertEqual(review["days"][0]["date"], "2031-03-17")
        self.assertEqual(review["days"][0]["count"], 1)
        self.assertIn("后补", review["days"][0]["reason"])
        self.assertEqual(review["pendingDates"], ["2031-03-17"])
        self.assertEqual(review["asOf"], "2031-03-06")
        self.assertEqual(set(review), {"asOf", "missingCount", "days", "pendingDates"})
        output = json.dumps(review, ensure_ascii=False)
        for private in ("私密线索甲", "充值", "测试餐食", "13.5", "16.25"):
            self.assertNotIn(private, output)
        self.assertEqual(ledger, original)

    def test_unknown_missing_total_conflict_and_equal_amount_are_pending(self):
        for text, ledger in [
            ("- 支出：未知测试商品 6.40 元 = 6.40 元", ledger_fixture()),
            ("- 支出：样例午餐 13.50 元", ledger_fixture()),
            (FORMULA.replace("`29.75`", "`72.60`"), ledger_fixture()),
            (FORMULA, self.partial_ledger(14.0)),
            (FORMULA, self.partial_ledger(16.25, "其他测试餐饮")),
            ("- 支出：样例午餐约 13.50 元 + 样例晚餐 16.25 元 = 29.75 元", ledger_fixture()),
        ]:
            with self.subTest(text=text):
                self.diary(text)
                result = finance_publish.dashboard_review(ledger, self.root)
                self.assertEqual(result["missingCount"], 0)
                self.assertEqual(result["days"], [])
                self.assertEqual(result["pendingDates"], ["2031-03-17"])

    def test_manual_approval_applies_selected_part_and_replay_does_not_duplicate(self):
        self.diary()
        ledger = ledger_fixture()
        plan = finance_sync.review_from_diary(ledger, self.root)
        self.assertEqual(len(plan["candidates"]), 2)
        approved = {"version": 1, "ledgerDigest": plan["ledgerDigest"],
                    "approved": [plan["candidates"][0]["id"]]}
        updated, applied = finance_sync.apply_review(ledger, approved, self.root)
        self.assertEqual(len(applied), 1)
        self.assertEqual(updated["transactions"]["total"], 53.5)
        self.assertEqual(ledger["transactions"]["total"], 40.0)
        new = updated["transactions"]["items"][-1]
        self.assertEqual(new["amount"], 13.5)
        self.assertEqual(new["account"], "")
        self.assertNotIn("测试餐食", json.dumps([i for i in updated["transactions"]["items"]
                                             if i["date"] == "2031-03-17"], ensure_ascii=False))
        rerun = finance_sync.review_from_diary(updated, self.root)
        self.assertEqual([c["amount"] for c in rerun["candidates"]], [16.25])
        with self.assertRaises(ValueError):
            finance_sync.apply_review(updated, approved, self.root)
        second = {"version": 1, "ledgerDigest": rerun["ledgerDigest"],
                  "approved": [rerun["candidates"][0]["id"]]}
        complete, _ = finance_sync.apply_review(updated, second, self.root)
        self.assertEqual(complete["transactions"]["total"], 69.75)
        self.assertEqual(finance_publish.dashboard_review(complete, self.root)["missingCount"], 0)

    def test_stale_or_modified_source_cannot_be_applied(self):
        self.diary()
        ledger = ledger_fixture()
        plan = finance_sync.review_from_diary(ledger, self.root)
        approved = {"version": 1, "ledgerDigest": plan["ledgerDigest"],
                    "approved": [plan["candidates"][0]["id"]]}
        self.diary(FORMULA.replace("`13.50`", "`14.00`").replace("`29.75`", "`30.25`"))
        with self.assertRaises(ValueError):
            finance_sync.apply_review(ledger, approved, self.root)

    def test_default_sync_and_main_do_not_publish_new_format(self):
        self.diary()
        ledger = ledger_fixture()
        original = copy.deepcopy(ledger)
        applied, changed = finance_publish.sync_from_diary(ledger, self.root)
        self.assertEqual(applied, [])
        self.assertFalse(changed)
        self.assertEqual(ledger, original)
        output = io.StringIO()
        def forbidden(*args, **kwargs):
            raise AssertionError("默认任务不应发布新格式")
        with patch.object(finance_publish, "fetch_ledger", return_value=ledger), \
                patch.object(finance_publish, "publish", side_effect=forbidden), redirect_stdout(output):
            self.assertEqual(finance_publish.main(["--knowledge-dir", str(self.root)]), 0)
        self.assertNotIn("已是最新", output.getvalue())
        self.assertIn("人工", output.getvalue())

    def test_old_format_new_day_retains_existing_authorized_flow(self):
        self.diary(DAY_TEXT)
        ledger = ledger_fixture()
        _, changed = finance_publish.sync_from_diary(ledger, self.root)
        self.assertTrue(changed)
        self.assertEqual(ledger["transactions"]["total"], 69.75)

    def test_bad_structure_and_missing_directory_are_explicit(self):
        for ledger in ({}, {"period": "not-a-month"},
                       {"period": "2031-03", "asOf": "2031-03-06", "transactions": {"daily": "bad"}}):
            with self.subTest(ledger=ledger), self.assertRaises(ValueError):
                finance_publish.dashboard_review(ledger, self.root)
        with self.assertRaises(ValueError):
            finance_publish.dashboard_review(ledger_fixture(), self.root / "absent")

    def test_offline_cli_review_and_apply_selected_item(self):
        self.diary(FORMULA.replace("其他说明", "私密线索乙"))
        source = self.root / "ledger.json"
        preview = self.root / "review.json"
        approval_path = self.root / "approval.json"
        target = self.root / "updated.json"
        source.write_text(json.dumps(ledger_fixture()), encoding="utf-8")
        original = source.read_bytes()
        def forbidden(*args, **kwargs):
            raise AssertionError("隔离流程不应联网、发布或读取姓名映射")
        with patch.object(finance_publish, "fetch_ledger", side_effect=forbidden), \
                patch.object(finance_publish, "publish", side_effect=forbidden), \
                patch.object(finance_sync, "load_aliases", side_effect=forbidden):
            status = finance_publish.main(["--ledger", str(source), "--knowledge-dir", str(self.root),
                                           "--review", "--review-out", str(preview)])
            self.assertEqual(status, 0)
            plan = json.loads(preview.read_text())
            self.assertNotIn("私密线索乙", preview.read_text())
            approval_path.write_text(json.dumps({"version": 1, "ledgerDigest": plan["ledgerDigest"],
                                                "approved": [plan["candidates"][1]["id"]]}))
            status = finance_publish.main(["--ledger", str(source), "--knowledge-dir", str(self.root),
                                           "--apply-review", str(approval_path), "--out", str(target)])
            self.assertEqual(status, 0)
        self.assertEqual(source.read_bytes(), original)
        updated = json.loads(target.read_text())
        self.assertEqual(updated["transactions"]["total"], 56.25)
        self.assertNotIn("测试餐食", json.dumps([i for i in updated["transactions"]["items"]
                                             if i["date"] == "2031-03-17"], ensure_ascii=False))

    def test_local_sync_defaults_to_ledger_month_and_refuses_mismatch(self):
        ledger = ledger_fixture()
        ledger["period"] = "2032-02"
        ledger["asOf"] = "2032-02-06"
        for item in ledger["transactions"]["items"]:
            item["date"] = item["date"].replace("2031-03", "2032-02")
        self.diary(DAY_TEXT, "2032-02-17")
        source, target = self.root / "ledger.json", self.root / "out.json"
        source.write_text(json.dumps(ledger))
        status = finance_sync.main(["--ledger", str(source), "--out", str(target),
                                    "--knowledge-dir", str(self.root)])
        self.assertEqual(status, 0)
        self.assertEqual(json.loads(target.read_text())["asOf"], "2032-02-17")
        target.unlink()
        status = finance_sync.main(["--ledger", str(source), "--out", str(target),
                                    "--knowledge-dir", str(self.root), "--period", "2031-03"])
        self.assertEqual(status, 1)
        self.assertFalse(target.exists())

    def test_unknown_income_is_preserved_in_derived_fields(self):
        ledger = ledger_fixture()
        ledger["summary"]["incomeTotal"] = None
        ledger["summary"]["netSavings"] = None
        ledger["summary"]["netSavingsExcludeFamily"] = None
        finance_sync.apply_day(ledger, finance_sync.parse_day(DAY_TEXT, 17), {}, 2031, 3)
        self.assertIsNone(ledger["summary"]["incomeTotal"])
        self.assertIsNone(ledger["summary"]["netSavings"])
        self.assertIsNone(ledger["summary"]["netSavingsExcludeFamily"])
        self.assertIsNone(ledger["summary"]["savingsRate"])

    def test_estimated_recharge_with_exact_meal_subtotal_and_equal_price_dinner(self):
        ledger = self.partial_ledger(14.75, "样例午餐测试餐食甲（已有记录的说明）")
        self.diary(MIXED_FORMULA)
        result = finance_publish.dashboard_review(ledger, self.root)
        self.assertEqual(result["missingCount"], 1)
        self.assertEqual(result["days"][0]["count"], 1)
        self.assertEqual(result["pendingDates"], ["2031-03-17"])
        plan = finance_sync.review_from_diary(ledger, self.root)
        self.assertEqual([c["amount"] for c in plan["candidates"]], [14.75])
        approval = {"version": 1, "ledgerDigest": plan["ledgerDigest"],
                    "approved": [plan["candidates"][0]["id"]]}
        updated, _ = finance_sync.apply_review(ledger, approval, self.root)
        self.assertEqual(updated["transactions"]["total"], 69.5)
        self.assertNotIn("当日未结束", updated["transactions"]["note"])
        self.assertEqual(finance_publish.dashboard_review(updated, self.root)["missingCount"], 0)
        self.assertEqual(finance_publish.dashboard_review(updated, self.root)["pendingDates"], ["2031-03-17"])

    def test_estimated_expression_requires_an_independent_consistent_exact_meal_subtotal(self):
        for text in (MIXED_FORMULA.replace("餐饮 `29.50`", "餐饮约 `29.50`"),
                     MIXED_FORMULA.replace("餐饮 `29.50`", "餐饮 `31.50`"),
                     MIXED_FORMULA.replace("（餐饮 `29.50` 元 + 通讯", "（通讯")):
            with self.subTest(text=text):
                self.diary(text)
                result = finance_publish.dashboard_review(self.partial_ledger(14.75), self.root)
                self.assertEqual(result["missingCount"], 0)
                self.assertEqual(result["pendingDates"], ["2031-03-17"])

    def test_default_does_not_expand_to_markdown_legacy_format(self):
        self.diary("- 支出：样例午餐 `13.50` 元，当日个人实付支出合计 **13.50 元**")
        ledger = ledger_fixture()
        _, changed = finance_publish.sync_from_diary(ledger, self.root)
        self.assertFalse(changed)
        self.assertEqual(ledger["transactions"]["total"], 40.0)

    def test_confirmed_zero_and_missing_fields_cannot_be_overwritten(self):
        self.diary(FORMULA, "2031-03-06")
        ledger = ledger_fixture()
        result = finance_publish.dashboard_review(ledger, self.root)
        self.assertEqual(result["days"], [])
        self.assertEqual(result["pendingDates"], ["2031-03-06"])
        self.diary()
        ledger = self.partial_ledger()
        del ledger["transactions"]["daily"][-1]["routine"]
        result = finance_publish.dashboard_review(ledger, self.root)
        self.assertEqual(result["missingCount"], 0)
        self.assertIn("2031-03-17", result["pendingDates"])

    def test_verify_cannot_turn_an_offline_request_into_network_access(self):
        def forbidden(*args, **kwargs):
            raise AssertionError("隔离参数组合不应触发线上验证")
        with patch.object(finance_publish, "verify", side_effect=forbidden), redirect_stderr(io.StringIO()):
            with self.assertRaises(SystemExit) as exit_info:
                finance_publish.main(["--ledger", str(self.root / "fixture.json"), "--review", "--verify"])
            self.assertEqual(exit_info.exception.code, 2)

    def test_note_prefix_does_not_hide_an_unambiguous_existing_meal(self):
        self.diary(MIXED_FORMULA)
        ledger = self.partial_ledger(14.75, "记录：样例午餐测试餐食甲（原有说明）")
        self.assertEqual(finance_publish.dashboard_review(ledger, self.root)["missingCount"], 1)
        ledger["transactions"]["items"][-1]["note"] = "午餐及晚餐合计"
        self.assertEqual(finance_publish.dashboard_review(ledger, self.root)["missingCount"], 0)

    def test_unknown_secondary_summary_values_are_not_zeroed(self):
        ledger = ledger_fixture()
        ledger["summary"]["subscriptionTotal"] = None
        ledger["summary"]["receivablesTotal"] = None
        ledger["historicalComparison"][0]["income"] = None
        ledger["historicalComparison"][0]["savings"] = None
        finance_sync.apply_day(ledger, finance_sync.parse_day(DAY_TEXT, 17), {}, 2031, 3)
        self.assertIsNone(ledger["summary"]["subscriptionTotal"])
        self.assertIsNone(ledger["summary"]["receivablesTotal"])
        self.assertIsNone(ledger["historicalComparison"][0]["savings"])

    def test_confirmed_loan_does_not_invent_account_or_private_explanation(self):
        ledger = ledger_fixture()
        day = finance_sync.parse_day(DAY_TEXT, 17)
        day["loans"][0]["confirmed"] = True
        finance_sync.apply_day(ledger, day, {}, 2031, 3)
        added = ledger["receivables"][-1]
        self.assertNotIn("微信", added["status"])
        self.assertNotIn("中信", added["status"])
        self.assertNotIn("薪资", added["status"])

    def test_legacy_amount_spacing_remains_compatible(self):
        self.diary("- 支出：样例午餐13.50元，当日个人实付支出合计 **13.50 元**")
        ledger = ledger_fixture()
        _, changed = finance_publish.sync_from_diary(ledger, self.root)
        self.assertTrue(changed)
        self.assertEqual(ledger["transactions"]["total"], 53.5)

    def test_cross_month_and_year_fields_use_real_period(self):
        ledger = ledger_fixture()
        ledger["period"] = "2032-02"
        ledger["asOf"] = "2032-02-06"
        ledger["assetSnapshotDate"] = "2032-02-06"
        ledger["monthlySummaries"] = [{"period": "2032-02", "through": "2032-02-06"}]
        ledger["historicalComparison"] = [{"month": "2月（已记录）", "expense": 40.0, "income": 0}]
        for item in ledger["transactions"]["items"]:
            item["date"] = item["date"].replace("2031-03", "2032-02")
        parsed = finance_sync.parse_day("- 支出：样例午餐 51.20 元，当日个人实付支出合计 **51.20 元**", 17)
        changed, message = finance_sync.apply_day(ledger, parsed, {}, 2032, 2)
        self.assertTrue(changed)
        self.assertEqual(ledger["asOf"], "2032-02-17")
        self.assertEqual(ledger["transactions"]["maxItem"]["date"], "2032-02-17")
        self.assertEqual(ledger["monthlySummaries"][0]["through"], "2032-02-17")
        self.assertEqual(ledger["historicalComparison"][0]["expense"], 91.2)
        self.assertTrue(message.startswith("02/17"))
        self.diary(FORMULA, "2032-02-18")
        self.diary(FORMULA, "2031-03-18")
        review = finance_publish.dashboard_review(ledger, self.root)
        self.assertEqual([day["date"] for day in review["days"]], ["2032-02-18"])


if __name__ == "__main__":
    unittest.main()
