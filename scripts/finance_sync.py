#!/usr/bin/env python3
"""scripts/finance_sync.py: 从知识库日记读取个人实付消费，同步进财务账本。

输入
----
知识库日记 01-Daily/YYYY-MM/YYYY-MM-DD.md 中形如
「支出：样例午餐 13.50 元 + 样例晚餐 16.25 元，当日个人实付支出合计 **29.75 元**」（虚构示例）
的行。只认这种写明合计口径的行，不从正文里猜金额。

输出
----
更新后的 financial_data.json（写到指定路径），可直接上传到服务器发布。

口径
----
- 只加不改：已记录的日期与已有条目原样保留，重复运行不会产生重复记录。
- 日记缺失的日期不补零，按仪表盘既有口径记 pending_review / missing。
- 日记中的转账或借款叙述只作待核线索，不计消费，也不自动增加应收；
  对方是否领取须以本人确认的台账为准，不能从旧日记中的「借出」推断。
- 金额按日记原值写入，不重算、不四舍五入；汇总字段由逐日数组机械推导。
- 汇总里 dailyBaseline 与 runwayMonths 按「历史已记录月支出」折算，
  不随本月增量变动，因此保持原值。
"""

import argparse
import copy
import hashlib
import json
import math
import os
import re
import sys
from datetime import date, datetime
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent

MONEY = r"\d+(?:\.\d{1,2})?"
EXPENSE_PREFIX = re.compile(r"^\s*(?:[-*]\s*)?支出[：:]\s*(.*)$")
EXPENSE_LINE = re.compile(
    rf"^(?P<items>.+?)[，,]\s*当日个人实付支出合计\s*(?P<total>{MONEY})\s*元(?P<tail>.*)$"
)
EQUATION_LINE = re.compile(rf"^(?P<items>.+?)\s*=\s*(?P<total>{MONEY})\s*元(?P<tail>.*)$")
ITEM_LINE = re.compile(rf"^\s*(?P<label>.+?)\s*(?P<amount>{MONEY})\s*元\s*$")
LOAN_LINE = re.compile(r"另转账?(?P<who>[^,，()（）\d]{2,6}?)\s*(?P<amount>\d+(?:\.\d+)?)\s*元")
UNCERTAIN = re.compile(r"待核|待确认|未核|未确认|未知|不确定|大约|约|估算|估计|大概|左右|可能|暂记|退款")

# 日常餐饮及其他内部的子分类，与账本 desc 的既有写法一致
ROUTINE_SUBCATEGORIES = (
    ("餐饮", ("餐饮", "外卖", "饭", "餐", "粥", "火锅", "烧烤", "串", "面", "粉", "包", "水饺", "卤", "汉堡", "奶茶", "咖啡", "食堂", "点心", "早")),
    ("医疗健康", ("医疗", "药", "医院", "体检", "门诊", "看病")),
    ("食品采购", ("食品采购", "买菜", "生鲜", "食材", "矿泉水", "饮料", "牛奶", "水果", "零食")),
    ("日用品", ("日用", "纸巾", "洗衣", "沐浴", "理发")),
    ("交通", ("交通", "地铁", "公交", "打车", "高铁", "火车", "油费", "停车", "单车", "电动车", "充电")),
    ("学习学业", ("打印", "教材", "买书", "资料")),
)
CAPITAL_MARKERS = ("订阅", "充值", "会员", "土币", "TRY", "API 充值", "开通", "续费", "域名", "服务器")
CAPITAL_STUDY_MARKERS = ("课程", "网课", "报名费", "学费")

# 账本既有配色，逐笔条目沿用同一张表
CATEGORY_COLORS = {
    "餐饮": "#EC4899",
    "医疗健康": "#F43F5E",
    "食品采购": "#34D399",
    "日用品": "#94A3B8",
    "交通": "#0EA5E9",
    "学习学业": "#6366F1",
    "订阅AI": "#4F46E5",
}


def classify(label):
    """返回 (子分类, 类型)。资本性支出单独成类；日常消费按子分类归入餐饮及其他。"""
    if any(marker in label for marker in CAPITAL_STUDY_MARKERS):
        return "学习学业", "capital"
    if any(marker in label for marker in CAPITAL_MARKERS):
        return "订阅AI", "capital"
    for name, keys in ROUTINE_SUBCATEGORIES:
        if any(key in label for key in keys):
            return name, "routine"
    return None


def _split_expression(text, separator):
    """括号内的说明不能被当作新的消费条目。"""
    parts, start, stack = [], 0, []
    for index, character in enumerate(text):
        if character in "（(":
            stack.append(character)
        elif character in "）)":
            if not stack or (stack.pop(), character) not in (("（", "）"), ("(", ")")):
                return None
        elif character == separator and not stack:
            parts.append(text[start:index].strip())
            start = index + 1
    return None if stack else parts + [text[start:].strip()]


def _mixed_equation(body, day_value):
    """带待核充值的公式仅采纳独立、精确且相符的餐饮小计。"""
    equation = _split_expression(body, "=")
    if equation is None:
        return {"error": "支出括号或公式结构无效，需人工核对", "day": day_value}
    if len(equation) != 2:
        return None
    chunks = _split_expression(equation[0], "+")
    if chunks is None:
        return {"error": "支出条目结构无效，需人工核对", "day": day_value}
    pending = [chunk for chunk in chunks if re.search(r"充值|话费", chunk) and UNCERTAIN.search(chunk)]
    if not pending:
        return None
    error = {"error": "含待核充值的支出未能证明独立餐饮小计一致，需人工核对", "day": day_value}
    total_match = re.fullmatch(rf"\s*(?:约\s*)?(?P<low>{MONEY})(?:\s*(?:--|—|~|～|至|-)\s*(?P<high>{MONEY}))?\s*元(?P<tail>.*)", equation[1])
    if not total_match:
        return error
    tail = total_match.group("tail").strip()
    if tail and tail[0] not in "（(，,；;。":
        return error
    subtotals = list(re.finditer(rf"(?:^|[（(；;，,+])\s*餐饮\s*(?P<amount>{MONEY})\s*元(?=\s*(?:[+；;，,）)]|$))", tail))
    if len(subtotals) != 1:
        return error
    subtotal = float(subtotals[0].group("amount"))
    low, high = float(total_match.group("low")), float(total_match.group("high") or total_match.group("low"))
    items = []
    for chunk in chunks:
        if chunk in pending:
            continue
        match = ITEM_LINE.fullmatch(chunk)
        if not match:
            return error
        label, amount = match.group("label").strip(), float(match.group("amount"))
        if (classify(label) != ("餐饮", "routine") or UNCERTAIN.search(label)
                or re.search(r"[\d=<>~～±负-]", label) or not math.isfinite(amount) or amount <= 0):
            return error
        items.append({"label": label, "amount": amount, "category": "餐饮", "type": "routine"})
    summed = round(sum(item["amount"] for item in items), 2)
    if not items or not all(math.isfinite(n) for n in (subtotal, low, high)) or low > high or high < summed or abs(summed - subtotal) > .005:
        return error
    return {"day": day_value, "items": items, "loans": [], "routineAccount": "", "total": subtotal,
            "routine": subtotal, "capital": 0.0, "count": len(items), "recordStatus": "pending_review",
            "format": "equation", "requiresReview": True, "pending": True}


def parse_day(text, day_value):
    """只读显式的支出行；公式格式仅生成待人工确认的候选，不扫描日记正文。"""
    lines = [line for line in text.splitlines() if EXPENSE_PREFIX.match(line)]
    if not lines:
        return None
    if len(lines) != 1:
        return {"error": "存在多条支出记录，需人工核对", "day": day_value}
    for source in lines:
        line = source.replace("`", "").replace("*", "").replace("＋", "+")
        body = EXPENSE_PREFIX.match(line).group(1)
        mixed = _mixed_equation(body, day_value)
        if mixed is not None:
            return mixed
        match = EXPENSE_LINE.match(body)
        style = "legacy"
        if not match:
            match = EQUATION_LINE.match(body)
            style = "equation"
        if not match:
            return {"error": "支出行缺少可核对的明确合计，需人工核对", "day": day_value}
        tail = match.group("tail").strip()
        if tail and tail[0] not in "（(，,；;。":
            return {"error": "支出合计后存在歧义，需人工核对", "day": day_value}
        total = float(match.group("total"))
        if not math.isfinite(total):
            return {"error": "支出金额无效，需人工核对", "day": day_value}
        items = []
        for chunk in match.group("items").split("+"):
            chunk = chunk.strip()
            if not chunk:
                return {"error": "支出条目缺失，需人工核对", "day": day_value}
            item = ITEM_LINE.match(chunk)
            if not item:
                return {"error": "无法解析支出条目，需人工核对", "day": day_value}
            label = item.group("label").strip()
            amount = float(item.group("amount"))
            classification = classify(label)
            if classification is None:
                return {"error": "无法确定支出分类，请手工核对", "day": day_value}
            if UNCERTAIN.search(label) or not math.isfinite(amount) or amount <= 0 or re.search(r"[\d=<>~～±负-]", label):
                return {"error": "支出含估算、未知或非正金额，需人工核对", "day": day_value}
            category, kind = classification
            items.append({"label": label, "amount": amount, "category": category, "type": kind})
        summed = round(sum(i["amount"] for i in items), 2)
        if abs(summed - total) > 0.005:
            return {
                "error": "条目合计与日记合计不一致，拒绝写入",
                "day": day_value,
            }
        loans = []
        for loan in LOAN_LINE.finditer(line):
            loans.append({"who": loan.group("who").strip(), "amount": float(loan.group("amount"))})
        routine = round(sum(i["amount"] for i in items if i["type"] == "routine"), 2)
        capital = float(round(sum(i["amount"] for i in items if i["type"] == "capital"), 2))
        account = re.search(r"日常支出走(中信|微信|中国银行|建设银行|招商银行|网商银行)(?=[；，。)）]|$)", line)
        incomplete = "当天尚未结束" in line or "全天未结束" in line or "当日未结束" in line
        uncertain = bool(UNCERTAIN.search(tail))
        return {
            "day": day_value,
            "routineAccount": account.group(1) if account else "",
            "items": items,
            "loans": loans,
            "total": total,
            "routine": routine,
            "capital": capital,
            "count": len(items),
            "recordStatus": "pending_review" if incomplete else "recorded",
            "format": style,
            "requiresReview": style != "legacy" or uncertain or "`" in source,
            "pending": uncertain or incomplete,
        }
    return None


def load_aliases():
    path = BASE_DIR / "data" / "private_aliases.json"
    if not path.exists():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    if not isinstance(data, dict):
        return {}
    mapping = {}
    for group in ("names", "relations"):
        entries = data.get(group)
        if isinstance(entries, dict):
            for real, alias in entries.items():
                if isinstance(real, str) and isinstance(alias, str):
                    mapping[real] = alias
    return mapping


def scrub(text, aliases):
    if not isinstance(text, str):
        return text
    out = text
    for real, alias in aliases.items():
        if real:
            out = out.replace(real, alias)
    return out


def ledger_digest(ledger):
    """确认书绑定整份输入账本，防止旧预览覆盖新记录。"""
    return hashlib.sha256(json.dumps(ledger, ensure_ascii=False, sort_keys=True,
                                    separators=(",", ":"), allow_nan=False).encode("utf-8")).hexdigest()


def ledger_period(ledger):
    period = ledger.get("period") if isinstance(ledger, dict) else None
    if not isinstance(period, str) or not re.fullmatch(r"\d{4}-\d{2}", period):
        raise ValueError("账本月份缺失或格式错误，需人工核对")
    try:
        first = date.fromisoformat(period + "-01")
    except ValueError:
        raise ValueError("账本月份无效，需人工核对") from None
    return period, first.year, first.month


def _amount(value):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or value < 0:
        raise ValueError("账本金额缺失或无效，需人工核对")
    if abs(value * 100 - round(value * 100)) > 0.00001:
        raise ValueError("账本金额精度无效，需人工核对")
    return float(value)


def _ledger_rows(ledger):
    period, year, month = ledger_period(ledger)
    transactions = ledger.get("transactions")
    if not isinstance(transactions, dict):
        raise ValueError("账本逐笔结构缺失，需人工核对")
    daily, items = transactions.get("daily"), transactions.get("items", [])
    if not isinstance(daily, list) or not isinstance(items, list):
        raise ValueError("账本逐日或逐笔结构无效，需人工核对")
    seen = set()
    for row in daily:
        if not isinstance(row, dict) or type(row.get("day")) is not int:
            raise ValueError("账本逐日日期无效，需人工核对")
        try:
            date(year, month, row["day"])
        except ValueError:
            raise ValueError("账本逐日日期无效，需人工核对") from None
        if row["day"] in seen:
            raise ValueError("账本逐日日期重复，需人工核对")
        seen.add(row["day"])
        _amount(row.get("total"))
        for key in ("routine", "capital"):
            if key in row:
                _amount(row[key])
        if "routine" in row and "capital" in row and abs(row["routine"] + row["capital"] - row["total"]) > .005:
            raise ValueError("账本逐日分类合计不一致，需人工核对")
        if "count" in row and (type(row["count"]) is not int or row["count"] < 0):
            raise ValueError("账本逐日笔数无效，需人工核对")
    for row in items:
        if not isinstance(row, dict):
            raise ValueError("账本逐笔结构无效，需人工核对")
        try:
            stamp = date.fromisoformat(row.get("date", ""))
        except (ValueError, TypeError):
            raise ValueError("账本逐笔日期无效，需人工核对") from None
        if stamp.isoformat() != row["date"] or stamp.isoformat()[:7] != period or ("day" in row and row["day"] != stamp.day):
            raise ValueError("账本逐笔日期与月份不一致，需人工核对")
        _amount(row.get("amount"))
        if not isinstance(row.get("note", ""), str) or not isinstance(row.get("category"), str):
            raise ValueError("账本逐笔分类或备注无效，需人工核对")
    return daily, items


def diary_records(ledger, knowledge_dir=None):
    """只读当前账本月份；错误提示不含本地路径或日记原文。"""
    period, year, month = ledger_period(ledger)
    root = Path(knowledge_dir) if knowledge_dir is not None else Path(
        os.environ.get("OPS_KNOWLEDGE_DIR") or Path.home() / "Documents" / "knowledge")
    directory = root / "01-Daily" / period
    if not directory.is_dir():
        raise ValueError("账本月份的日记目录不可用，尚未完成核对")
    records = []
    for path in sorted(directory.glob("*.md")):
        match = re.fullmatch(r"(\d{4}-\d{2}-\d{2})(?:[^\d].*)?\.md", path.name)
        if not match:
            continue
        stamp = match.group(1)
        try:
            current = date.fromisoformat(stamp)
        except ValueError:
            raise ValueError("日记文件日期无效，需人工核对") from None
        if stamp[:7] != period:
            continue
        try:
            parsed = parse_day(path.read_text(encoding="utf-8"), current.day)
        except (OSError, UnicodeError):
            raise ValueError("日记文件无法读取，尚未完成核对") from None
        if parsed is not None:
            if any(record[0] == stamp for record in records):
                raise ValueError("同一天有多个日记文件，需人工核对")
            records.append((stamp, parsed))
    return records


def _item_id(stamp, item, account):
    payload = [stamp, item["label"], item["amount"], item["category"], item["type"], account]
    return hashlib.sha256(json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")).hexdigest()


def _meal(label):
    aliases = {"早饭": "早餐", "午饭": "午餐", "晚饭": "晚餐", "宵夜": "夜宵"}
    meals = {aliases.get(meal, meal) for meal in re.findall(r"早餐|早饭|午餐|午饭|晚餐|晚饭|夜宵|宵夜", label)}
    return next(iter(meals)) if len(meals) == 1 else None


def day_difference(ledger, parsed, year, month):
    """既有逐笔必须是显式清单的可证明子集；同额、冲突、缺项均保守待核。"""
    stamp = date(year, month, parsed["day"]).isoformat()
    result = {"date": stamp, "candidates": [], "pending": bool(parsed.get("pending")), "reason": ""}
    if parsed.get("error"):
        result.update(pending=True, reason=parsed["error"])
        return result
    daily, all_items = _ledger_rows(ledger)
    row = next((r for r in daily if r["day"] == parsed["day"]), None)
    existing = [r for r in all_items if r["date"] == stamp]
    source = parsed["items"]
    account = parsed.get("routineAccount", "")
    ids = [_item_id(stamp, item, account if item["type"] == "routine" else "") for item in source]

    def blocked(reason):
        result.update(candidates=[], pending=True, reason=reason)
        return result

    if len(ids) != len(set(ids)):
        return blocked("日记存在重复条目，需人工核对")
    if row is not None:
        if any(key not in row for key in ("routine", "capital", "count", "recordStatus")):
            return blocked("账本逐日信息缺项，需人工核对")
        if row.get("recordStatus") == "confirmed_zero":
            return blocked("支出与既有零消费记录冲突，需人工核对")
        if (not existing or abs(sum(item["amount"] for item in existing) - row["total"]) > .005
                or ("count" in row and row["count"] != len(existing))):
            return blocked("账本逐日与逐笔不一致，需人工核对")
    elif existing:
        return blocked("账本缺少对应逐日记录，需人工核对")

    used = set()
    for old in existing:
        matches = [i for i, item in enumerate(source) if i not in used and
                   abs(item["amount"] - old["amount"]) < .005 and
                   item["category"] == old["category"] and
                   old.get("kind", item["type"]) == item["type"] and
                   (old.get("sourceId") == ids[i] or old.get("note", "").strip() == item["label"].strip()
                    or (_meal(item["label"]) is not None and _meal(item["label"]) == _meal(old.get("note", ""))))]
        if len(matches) != 1:
            return blocked("已有记录金额相同、冲突或无法对应，需人工核对")
        used.add(matches[0])
    for i, item in enumerate(source):
        if i in used:
            continue
        if any(abs(item["amount"] - old["amount"]) < .005 and
               not (old.get("sourceId") in ids and old.get("sourceId") != ids[i]) and
               not (_meal(item["label"]) and _meal(old.get("note", "")) and
                    _meal(item["label"]) != _meal(old.get("note", ""))) for old in existing):
            return blocked("已有同额记录，需人工核对")
        if parsed.get("pending") and item["category"] != "餐饮":
            result["pending"] = True
            continue
        result["candidates"].append({
            "id": ids[i], "date": stamp, "amount": item["amount"], "category": item["category"],
            "kind": item["type"], "account": account if item["type"] == "routine" else "",
        })
    result["reason"] = ("当天已有记录，发现后补支出" if row is not None else
                        "日记新格式未同步" if parsed.get("format") == "equation" else "日记明确支出尚未同步")
    return result


def review_from_diary(ledger, knowledge_dir=None):
    """隔离预览：仅金额/分类/日期与指纹，不输出日记片段、姓名或私密备注。"""
    period, year, month = ledger_period(ledger)
    _ledger_rows(ledger)
    as_of = ledger.get("asOf")
    try:
        valid_date = date.fromisoformat(as_of)
    except (ValueError, TypeError):
        raise ValueError("账本更新日期缺失或无效，需人工核对") from None
    if valid_date.isoformat() != as_of or as_of[:7] != period:
        raise ValueError("账本更新日期与月份不一致，需人工核对")
    days = [day_difference(ledger, parsed, year, month) for _, parsed in diary_records(ledger, knowledge_dir)]
    return {"version": 1, "period": period, "asOf": as_of, "ledgerDigest": ledger_digest(ledger),
            "candidates": [item for day in days for item in day["candidates"]],
            "days": [{"date": day["date"], "count": len(day["candidates"]), "reason": day["reason"]}
                     for day in days if day["candidates"]],
            "pendingDates": [day["date"] for day in days if day["pending"]]}


def apply_review(ledger, approval, knowledge_dir=None):
    """显式批准指定候选；重新解析并验证指纹，在副本上只补确认部分。"""
    if (not isinstance(approval, dict) or approval.get("version") != 1 or
            approval.get("ledgerDigest") != ledger_digest(ledger)):
        raise ValueError("确认书与当前账本不一致，请重新预览并人工核对")
    approved = approval.get("approved")
    if (not isinstance(approved, list) or not approved or not all(isinstance(i, str) for i in approved)
            or len(set(approved)) != len(approved)):
        raise ValueError("确认书须显式列出不重复的 approved 候选指纹")
    plan = review_from_diary(ledger, knowledge_dir)
    candidates = {item["id"]: item for item in plan["candidates"]}
    if any(item_id not in candidates for item_id in approved):
        raise ValueError("候选已变化、已记录或不可证明，请重新人工核对")
    updated = copy.deepcopy(ledger)
    _, year, month = ledger_period(ledger)
    records = dict(diary_records(ledger, knowledge_dir))
    applied = []
    for stamp in sorted({candidates[item_id]["date"] for item_id in approved}):
        selected = [candidates[item_id] for item_id in approved if candidates[item_id]["date"] == stamp]
        parsed = records[stamp]
        current_ids = {_item_id(stamp, item, parsed.get("routineAccount", "") if item["type"] == "routine" else "")
                       for item in parsed.get("items", [])}
        if any(item["id"] not in current_ids for item in selected):
            raise ValueError("日记在确认期间变化，请重新人工核对")
        remaining = any(item["id"] not in approved for item in plan["candidates"] if item["date"] == stamp)
        items = [{"label": item["category"] + "（人工核对）", "amount": item["amount"],
                  "category": item["category"], "type": item["kind"], "sourceId": item["id"]}
                 for item in selected]
        day = {"day": int(stamp[-2:]), "format": "review", "items": items, "loans": [],
               "routineAccount": parsed.get("routineAccount", ""), "count": len(items),
               "total": round(sum(i["amount"] for i in items), 2),
               "routine": round(sum(i["amount"] for i in items if i["type"] == "routine"), 2),
               "capital": round(sum(i["amount"] for i in items if i["type"] == "capital"), 2),
               "recordStatus": "pending_review" if remaining or parsed.get("pending") else "recorded"}
        changed, message = apply_day(updated, day, {}, year, month, human_confirmed=True)
        if not changed:
            raise ValueError("已确认候选未能安全应用，账本未写入")
        applied.append(message)
    return updated, applied


def weekly_buckets(daily, year, month):
    """按周一起算把逐日数组切成自然周。

    返回 [起始日, 结束日, 合计, 笔数, 实际天数]。跨月的周（如 11/01 是周日，
    其自然周从上月最后一天开始）显示起点夹取到账本覆盖的第一天。
    """
    buckets = []
    for entry in daily:
        day = int(entry["day"])
        current = date(year, month, day)
        start = day - current.weekday()
        if not buckets or buckets[-1][0] != start:
            buckets.append([start, day, 0.0, 0, 0])
        buckets[-1][1] = day
        buckets[-1][2] += float(entry.get("total") or 0.0)
        buckets[-1][3] += int(entry.get("count") or 0)
        buckets[-1][4] += 1
    return buckets


def rebuild_spending_rhythm(rhythm, daily, as_of, year, month):
    """按逐日数组重算本月/本周/今日口径。"""
    month_days = [int(e["day"]) for e in daily]
    month_total = round(sum(float(e.get("total") or 0.0) for e in daily), 2)
    month_count = sum(int(e.get("count") or 0) for e in daily)
    buckets = weekly_buckets(daily, year, month)
    current = buckets[-1]
    previous = buckets[-2] if len(buckets) > 1 else None
    day_entry = next((e for e in daily if int(e["day"]) == as_of), None)
    prev_day = next((e for e in daily if int(e["day"]) == as_of - 1), None)
    first_day = month_days[0]
    month_label = f"{month:02d}-{first_day:02d} ~ {month:02d}-{month_days[-1]:02d}"
    weekday = "一二三四五六日"[date(year, month, as_of).weekday()]

    def week_range(bucket):
        # 跨月自然周的显示起点夹取到账本覆盖的第一天
        start = max(bucket[0], first_day)
        return f"{month:02d}-{start:02d}~{month:02d}-{bucket[1]:02d}"
    return {
        "asOf": f"{month:02d}-{as_of:02d}",
        "weekday": weekday,
        "month": {
            "label": "本月累计",
            "range": month_label,
            "days": len(month_days),
            "total": month_total,
            "count": month_count,
            "avgPerDay": round(month_total / len(month_days), 2) if month_days else 0.0,
        },
        "week": {
            "label": "本周至今",
            "range": week_range(current),
            "days": current[4],
            "total": round(current[2], 2),
            "count": current[3],
            "prevRange": week_range(previous) if previous else "",
            "prevTotal": round(previous[2], 2) if previous else 0,
            "prevCount": previous[3] if previous else 0,
            "avgPerDay": round(current[2] / current[4], 2) if current[4] else 0.0,
        },
        "day": {
            "label": "今日",
            "range": f"{month:02d}-{as_of:02d}",
            "days": 1,
            "total": round(float(day_entry.get("total") or 0.0), 2) if day_entry else 0.0,
            "count": int(day_entry.get("count") or 0) if day_entry else 0,
            "prevRange": f"{month:02d}-{as_of - 1:02d}" if prev_day else "",
            "prevTotal": round(float(prev_day.get("total") or 0.0), 2) if prev_day else 0.0,
            "avgPerDay": round(float(day_entry.get("total") or 0.0), 2) if day_entry else 0.0,
        },
        "byWeek": [
            {
                "label": week_range(bucket),
                "short": f"{max(bucket[0], first_day)}–{bucket[1]}",
                "days": bucket[4],
                "total": round(bucket[2], 2),
                "count": bucket[3],
                "partial": True,
            }
            for bucket in buckets
        ],
    }


def parse_expense_desc(desc):
    parts = {}
    for segment in (desc or "").split("、"):
        segment = segment.strip()
        match = re.match(r"^(?P<name>.+?)\s*(?P<amount>\d+(?:\.\d+)?)$", segment)
        if match:
            parts[match.group("name").strip()] = float(match.group("amount"))
    return parts


def apply_day(ledger, day, aliases, year, month, *, human_confirmed=False):
    """保留旧格式新日期入口；公式与逐笔补差仅接受显式人工确认。"""
    if not isinstance(day, dict) or day.get("error"):
        return False, "支出记录不可证明，需人工核对"
    if (day.get("requiresReview") or day.get("format") in ("equation", "review")) and not human_confirmed:
        return False, f"{month:02d}/{day['day']:02d} 新格式或待核记录须人工确认，未写入"
    if ledger_period(ledger)[0] != f"{year:04d}-{month:02d}":
        raise ValueError("同步月份与账本不一致，拒绝写入")
    date(year, month, day["day"])
    daily_rows, existing_items = _ledger_rows(ledger)
    if any(any(key not in row for key in ("routine", "capital", "count", "recordStatus")) for row in daily_rows):
        raise ValueError("账本逐日信息缺项，拒绝用零覆盖未知值")
    if human_confirmed:
        if day.get("format") != "review" or not all(item.get("sourceId") for item in day.get("items", [])):
            raise ValueError("新格式与补差须使用逐笔人工确认书")
        if any(item.get("sourceId") == old.get("sourceId") for item in day["items"] for old in existing_items):
            return False, "已确认条目已在账本中，未重复写入"
    # 旧日记里的「借出」不能证明对方实际收款；只允许经过显式确认的结构化
    # 事件增加应收。parse_day 只读自然语言，不会自行设置 confirmed。
    receivables = ledger.setdefault("receivables", [])
    loan_total = 0.0
    for loan in day.get("loans") or []:
        if loan.get("confirmed") is not True:
            continue
        amount = float(loan["amount"])
        stamp = f"{month:02d}/{day['day']:02d} "
        if any(isinstance(row, dict) and str(row.get("status", "")).startswith(stamp)
               and "转出应急借款" in str(row.get("status", "")) for row in receivables):
            continue
        titles = {row.get("title") for row in receivables if isinstance(row, dict)}
        letter = "C"
        while f"个人借款{letter}" in titles:
            letter = chr(ord(letter) + 1)
        who = scrub(loan["who"], aliases) or "同事"
        account = loan.get("account") or "账户未注明"
        detail = (f"{stamp}{account}转出应急借款；{who}；回款日未定，匿名展示；"
                  "现金转应收，不是消费或本人负债")
        receivables.append({
            "title": f"个人借款{letter}",
            "amount": amount,
            "type": "个人借款",
            "status": detail,
            "desc": detail,
        })
        loan_total = round(loan_total + amount, 2)

    if loan_total:
        summary = ledger.setdefault("summary", {})
        if summary.get("receivablesTotal") is not None:
            summary["receivablesTotal"] = round(float(summary["receivablesTotal"]) + loan_total, 2)
        for key in ("totalAssets", "totalNetAssets"):
            if key in summary and summary[key] is not None:
                summary[key] = round(float(summary[key]) + loan_total, 2)

    transactions = ledger["transactions"]
    daily = list(transactions.get("daily") or [])
    previous = next((e for e in daily if int(e["day"]) == day["day"]), None)
    if previous is not None and not human_confirmed:
        if loan_total:
            return True, f"{month:02d}/{day['day']:02d} 消费已存在，新增应收 {loan_total:.2f} 元"
        return False, f"{month:02d}/{day['day']:02d} 已在账本中，跳过"

    routine, capital = day["routine"], day["capital"]
    addition_row = {
        "day": day["day"],
        "routine": routine,
        "capital": capital,
        "total": day["total"],
        "count": day["count"],
        "recordStatus": day["recordStatus"],
    }
    if previous is not None:
        if previous.get("recordStatus") == "confirmed_zero":
            raise ValueError("确认零消费日期与新增支出冲突，拒绝写入")
        for key in ("routine", "capital", "total"):
            addition_row[key] = round(_amount(previous.get(key)) + addition_row[key], 2)
        addition_row["count"] += previous["count"]
        daily[daily.index(previous)] = {**previous, **addition_row}
    else:
        daily.append(addition_row)
    daily.sort(key=lambda e: int(e["day"]))

    # 汇总金额由逐日数组机械推导
    total = round(sum(float(e.get("total") or 0.0) for e in daily), 2)
    count = sum(int(e.get("count") or 0) for e in daily)
    recorded_days = sum(1 for e in daily if int(e.get("count") or 0) > 0)
    max_day = max(int(e["day"]) for e in daily)
    transactions["daily"] = daily
    transactions["byDay"] = [dict(e) for e in daily]
    transactions["total"] = total
    transactions["count"] = count
    transactions["recordedDays"] = recorded_days
    transactions["maxDay"] = max_day
    transactions["coverageRatio"] = 100.0 if total else 0.0
    transactions["avgPerRecordedDay"] = round(total / recorded_days, 2) if recorded_days else 0.0
    transactions["avgPerItem"] = round(total / count, 2) if count else 0.0

    # 单笔最大项：账本没有逐笔清单，历史最大值保留；新条目更大才替换
    max_item = transactions.get("maxItem")
    for item in day["items"]:
        candidate = {
            "amount": item["amount"],
            "category": item["category"],
            "note": scrub(item["label"], aliases),
            "date": f"{year:04d}-{month:02d}-{day['day']:02d}",
        }
        if not max_item or candidate["amount"] > float(max_item.get("amount") or 0):
            max_item = candidate
    if max_item:
        transactions["maxItem"] = max_item

    # 逐笔条目：沿用账本既有字段结构，让新消费真正出现在「逐笔开支」列表
    items_list = list(transactions.get("items") or [])
    weekday = "一二三四五六日"[date(year, month, day["day"]).weekday()]
    for item in day["items"]:
        items_list.append({
            "date": f"{year:04d}-{month:02d}-{day['day']:02d}",
            "day": day["day"],
            "amount": item["amount"],
            "category": item["category"],
            "note": scrub(item["label"], aliases),
            "account": day.get("routineAccount", "") if item["type"] == "routine" else "",
            "kind": item["type"],
            "weekday": weekday,
            "color": CATEGORY_COLORS.get(item["category"], "#94A3B8"),
            **({"sourceId": item["sourceId"]} if item.get("sourceId") else {}),
        })
    items_list.sort(key=lambda entry: (entry["date"], entry.get("note") or ""))
    transactions["items"] = items_list

    # 分类汇总：由逐笔条目机械推导，金额降序
    grouped = {}
    for item in items_list:
        entry = grouped.setdefault(item["category"], {"amount": 0.0, "count": 0, "kind": item["kind"], "color": item["color"]})
        entry["amount"] = round(entry["amount"] + item["amount"], 2)
        entry["count"] += 1
    transactions["byCategory"] = [
        {
            "category": category,
            "amount": entry["amount"],
            "count": entry["count"],
            "kind": entry["kind"],
            "color": entry["color"],
            "pct": round(entry["amount"] / total * 100, 1) if total else 0.0,
        }
        for category, entry in sorted(grouped.items(), key=lambda pair: -pair[1]["amount"])
    ]

    # 零消费日与待核实日：由逐日数组的记录状态推导
    transactions["zeroDays"] = [int(e["day"]) for e in daily if e.get("recordStatus") == "confirmed_zero"]
    transactions["reviewDays"] = [int(e["day"]) for e in daily if e.get("recordStatus") == "pending_review"]

    # 支出分类：日常餐饮及其他按子分类累加，资本性单列
    structure = ledger.get("expenseStructure") or []
    routine_index = next((i for i, s in enumerate(structure) if s.get("type") == "routine"), None)
    capital_index = next((i for i, s in enumerate(structure) if s.get("type") == "onetime_capital"), None)
    sub_parts = parse_expense_desc(structure[routine_index].get("desc")) if routine_index is not None else {}
    for item in day["items"]:
        if item["type"] == "capital":
            if capital_index is not None:
                structure[capital_index]["amount"] = round(
                    float(structure[capital_index].get("amount") or 0.0) + item["amount"], 2)
                desc = structure[capital_index].get("desc") or ""
                entry = f"{month:02d}/{day['day']:02d} {scrub(item['label'], aliases)} {item['amount']:.2f} 元"
                structure[capital_index]["desc"] = f"{desc} + {entry}" if desc else entry
        else:
            if routine_index is None:
                continue
            sub_parts[item["category"]] = round(sub_parts.get(item["category"], 0.0) + item["amount"], 2)
    if routine_index is not None:
        structure[routine_index]["amount"] = round(
            float(structure[routine_index].get("amount") or 0.0) + routine, 2)
        structure[routine_index]["desc"] = "、".join(
            f"{name}{amount:g}" for name, amount in sub_parts.items())
    ledger["expenseStructure"] = structure

    # 逐笔说明：只追加新的一天，保留原有口径文字
    note = transactions.get("note") or ""
    addition = f"{month:02d}/{day['day']:02d}支出{day['count']}笔{day['total']:.2f}元"
    if day["recordStatus"] == "pending_review":
        addition += "（尚有支出待人工核对）" if day.get("format") == "review" else "（当日未结束，待继续核对）"
    for loan in day.get("loans") or []:
        addition += f"（另有转账{scrub(loan['who'], aliases)} {loan['amount']:.2f} 元的日记记载，是否形成借款待核，不计消费）"
    base = (note or "").rstrip("。； ")
    transactions["note"] = f"{base}；{addition}" if base else addition

    # 期间口径
    as_of = max_day
    ledger["asOf"] = f"{year:04d}-{month:02d}-{as_of:02d}"
    ledger["updatedAt"] = date.today().isoformat()
    ledger["daysInPeriod"] = as_of

    summary = ledger.setdefault("summary", {})
    routine_total = round(sum(float(e.get("routine") or 0.0) for e in daily), 2)
    capital_total = round(sum(float(e.get("capital") or 0.0) for e in daily), 2)
    summary["expenseTotal"] = total
    summary["expenseTotalWithPro"] = total
    summary["routineTotal"] = routine_total
    summary["oneTimeTotal"] = capital_total
    subscription_amounts = [row.get("amount") for row in structure
                            if "订阅" in row.get("category", "") or "AI" in row.get("category", "")]
    subscription_total = (round(sum(subscription_amounts), 2)
                          if all(isinstance(n, (int, float)) and math.isfinite(n) for n in subscription_amounts)
                          and (subscription_amounts or summary.get("subscriptionTotal", 0) is not None) else None)
    summary["subscriptionTotal"] = subscription_total
    summary["oneTimeRatio"] = round(capital_total / total * 100, 1) if total else 0.0
    summary["subscriptionRatio"] = (round(subscription_total / total * 100, 1) if total else 0.0) if subscription_total is not None else None
    summary["dailyAverageRoutine"] = round(routine_total / as_of, 2) if as_of else 0.0
    summary["dailyAverageTotal"] = round(total / as_of, 2) if as_of else 0.0
    income_value = summary.get("incomeTotal")
    income = float(income_value) if isinstance(income_value, (int, float)) and not isinstance(income_value, bool) and math.isfinite(income_value) else None
    summary["netSavings"] = round(income - total, 2) if income is not None else None
    family_rows = [row.get("amount") for row in ledger.get("incomeBreakdown") or []
                   if row.get("source") in ("家庭支持", "家庭一次性补助")]
    family = sum(family_rows) if all(isinstance(n, (int, float)) and not isinstance(n, bool) and math.isfinite(n)
                                   for n in family_rows) else None
    summary["netSavingsExcludeFamily"] = (round(summary["netSavings"] - family, 2)
                                           if summary["netSavings"] is not None and family is not None else None)
    if summary.get("receivablesTotal") is not None:
        summary["receivablesTotal"] = round(float(summary["receivablesTotal"]), 2)
    applicable = bool(income) and ledger.get("incomeRecordStatus", "recorded") != "unrecorded"
    summary["savingsRate"] = (round(summary["netSavings"] / income * 100, 1) if applicable else
                              None if income is None or ledger.get("incomeCoverage") == "partial" else 0.0)
    summary["savingsRateApplicable"] = applicable

    ledger["spendingRhythm"] = rebuild_spending_rhythm(ledger.get("spendingRhythm"), daily, as_of, year, month)

    for month_row in ledger.get("monthlySummaries") or []:
        if month_row.get("period") == f"{year:04d}-{month:02d}":
            month_row["through"] = f"{year:04d}-{month:02d}-{as_of:02d}"
            month_row["expense"] = total
            note_text = month_row.get("note") or ""
            marker = f"{month:02d}/{day['day']:02d}支出{day['total']:.2f}元已并入"
            if marker not in note_text:
                month_row["note"] = f"{note_text} {marker}。"

    for row in ledger.get("historicalComparison") or []:
        if re.match(rf"^0?{month}月(?:\D|$)", str(row.get("month"))):
            row["expense"] = total
            row["savings"] = round(float(row["income"]) - total, 2) if isinstance(row.get("income"), (int, float)) else None

    zeros = [
        f"{month:02d}/{int(e['day']):02d}"
        for e in daily if e.get("recordStatus") == "confirmed_zero"
    ]
    snapshot = ledger.get("assetSnapshotDate")
    snapshot_label = str(snapshot)[-5:] if snapshot else "日期待核"
    status = f"资产{snapshot_label}用户自报，消费截至{month:02d}/{as_of:02d}共{count}笔"
    if zeros:
        status += f"（{'、'.join(zeros)}确认零消费）"
    status += "；收入未完整核验"
    ledger["status"] = status

    return True, f"{month:02d}/{day['day']:02d} 写入 {day['count']} 笔 {day['total']:.2f} 元"


def main(argv=None):
    parser = argparse.ArgumentParser(description="从知识库日记同步个人消费到财务账本")
    parser.add_argument("--ledger", required=True, help="financial_data.json 的本地路径")
    parser.add_argument("--out", required=True, help="更新后的账本输出路径")
    parser.add_argument("--knowledge-dir", default=None, help="知识库根目录，默认 ~/Documents/knowledge")
    parser.add_argument("--period", help="要同步的月份；默认采用账本 period，不能跨月写入")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args(argv)

    try:
        ledger = json.loads(Path(args.ledger).read_text(encoding="utf-8"))
        period, _, _ = ledger_period(ledger)
        if args.period and args.period != period:
            raise ValueError("请求月份与账本不一致，拒绝跨月写入")
        # 在函数内部导入，保留旧 CLI，同时与发布入口共用相同的授权边界。
        import finance_publish
        applied, _ = finance_publish.sync_from_diary(ledger, args.knowledge_dir)
        review = finance_publish.dashboard_review(ledger, args.knowledge_dir)
        print(f"合计写入 {len(applied)} 天；{review['missingCount']} 笔候选、{len(review['pendingDates'])} 天待人工核对")
        if args.dry_run:
            print("（dry-run，未写文件）")
            return 0
        Path(args.out).write_text(json.dumps(ledger, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print("✅ 已写出本地账本，未发布")
        return 0
    except (ValueError, OSError) as error:
        message = str(error) if type(error) is ValueError else "账本文件读取失败，尚未完成核对"
        print(f"⚠️ {message}")
        return 1


if __name__ == "__main__":
    sys.exit(main())
