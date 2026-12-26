#!/usr/bin/env python3
"""行动工作台只读投影：今日时间线、微信摘要、项目真实状态与 25 分钟行动建议。

规则移植自 guihua v2.2 的纯规则部分（parsers.js / daily-context-core.js /
decision-engine.js），只做单向只读：本模块从不写入知识库，也不改写任何文件。
优先级：今日计划 > 今日时间线里的明确动作 > TODO 唯一 WIP > 项目状态下一检查点
> 最新周计划 > 当前月计划。缺失即降级并在 warnings 记录原因，不编造内容。
"""

from __future__ import annotations

import json
import os
import re
from datetime import date, datetime
from pathlib import Path

KNOWLEDGE_DIR = Path(
    os.environ.get("OPS_KNOWLEDGE_DIR") or Path.home() / "Documents" / "knowledge"
).expanduser()

WECHAT_FILE = "微信.md"
DIARY_DRAFT_FILE = "日记.md"
PROJECT_STATUS_CANDIDATES = ("01-Daily/项目状态.md", "02-Thesis/大论文-违建识别/项目状态.md")
PATHS_FILE = Path(__file__).resolve().parents[1] / "data" / "private" / "workbench_paths.json"

MAX_TIMELINE_ENTRIES = 12
MAX_SUMMARY_ITEMS = 4

SECTION_RE = re.compile(r"^##\s+(.+?)\s*$", re.M)
DATE_HEADING_RE = re.compile(r"^##\s+(\d{4}-\d{2}-\d{2})(?:\s+.+)?\s*$", re.M)
TIMELINE_LINE_RE = re.compile(
    r"^\s*((?:(?:凌晨|早上|上午|中午|下午|傍晚|晚上)\s*)?\d{1,2}\s*(?:点(?:钟|半)?|[:：]\d{1,2})"
    r"(?:\s*(?:到|至|[-—~])\s*(?:(?:凌晨|早上|上午|中午|下午|傍晚|晚上)\s*)?\d{1,2}\s*"
    r"(?:点(?:钟|半)?|[:：]\d{1,2}))?)\s*(.*)$"
)
WECHAT_COVERAGE_RE = re.compile(
    r"^\s*>\s*覆盖[：:].*?(?:→|至)\s*(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)", re.M
)
WECHAT_DRAFT_DATE_RE = re.compile(
    r"^#\s+(?:(\d{4})年)?(\d{1,2})月(\d{1,2})日(?:\s+.*)?$", re.M
)
WECHAT_DAILY_FACT_RE = re.compile(
    r"^\s*-\s+\*\*(?:(\d{4})[-年])?(\d{1,2})/(\d{1,2})(?:[^*]*)\*\*[：:]\s*(.+)$", re.M
)
LIST_LINE_RE = re.compile(r"^\s*(?:[-*+]\s+|\d+[.)]\s+)")
DIRECTIVE_WORDS = "要|准备|打算|计划|先|只|继续|开始|做|处理|完成|推进|执行|写|修改|检查|查看|阅读|分析|训练|整理|复盘|去"
TEMPORAL_WORDS = "现在|接下来|下一步|待会(?:儿)?|稍后|今天|今晚|下午|晚上"
EXPLICIT_ACTION_START = re.compile(
    rf"^(?:我\s*)?(?:(?:{DIRECTIVE_WORDS})|(?:{TEMPORAL_WORDS})\s*[：:,，]?\s*(?:{DIRECTIVE_WORDS}))"
)
COMPLETED_ACTION_START = re.compile(r"^(?:今天\s*)?(?:已经|刚(?:刚)?|完成了|做了|处理了|吃了|去了|看了)")
ACTION_PREFIX = re.compile(
    rf"^(?:我\s*)?(?:(?:{TEMPORAL_WORDS})\s*[：:,，]?\s*)?(?:(?:要|准备|打算|计划|先|只|继续|开始)\s*)?"
    rf"(?:(?:做|处理|完成|推进|执行|写|修改|检查|查看|阅读|分析|训练|整理|复盘|去)\s*)?[：:,，]?\s*"
)


class WorkbenchSourceError(Exception):
    """行动工作台投影无法解析时抛出。"""


def _now() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")


def _bounded(value: object, limit: int = 180) -> str:
    text = re.sub(r"\s+", " ", str(value or "")).strip()
    return text if len(text) <= limit else text[: limit - 1] + "…"


def _clean_inline(value: object) -> str:
    text = str(value or "")
    text = re.sub(r"^\s*(?:[-*+]\s+|\d+[.)]\s+)", "", text)
    text = re.sub(r"^\[[ xX]\]\s*", "", text)
    return text.replace("**", "").replace("`", "").strip()


def _read(path: Path) -> str:
    return path.read_text(encoding="utf-8", errors="replace")


def _frontmatter(markdown: str) -> dict:
    if not markdown.startswith("---"):
        return {}
    closing = markdown.find("\n---", 3)
    if closing == -1:
        return {}
    values: dict[str, str] = {}
    for line in markdown[3:closing].strip().splitlines():
        if ":" not in line:
            continue
        key, _, value = line.partition(":")
        key = key.strip()
        if key:
            values[key] = value.strip().strip('"')
    return values


def _section(markdown: str, heading: str) -> str:
    pattern = re.compile(rf"^##\s+{re.escape(heading)}\s*$", re.M)
    match = pattern.search(markdown)
    if not match:
        return ""
    remainder = markdown[match.end():]
    nxt = SECTION_RE.search(remainder)
    return (remainder[: nxt.start()] if nxt else remainder).strip()


def _table_rows(section: str) -> list[list[str]]:
    rows: list[list[str]] = []
    for line in section.splitlines():
        stripped = line.strip()
        if not (stripped.startswith("|") and stripped.endswith("|")):
            continue
        cells = [cell.strip() for cell in stripped[1:-1].split("|")]
        if cells and all(re.fullmatch(r":?-{3,}:?", cell) for cell in cells):
            continue
        rows.append(cells)
    return rows[1:]


def _first_paragraph(section: str) -> str | None:
    for block in re.split(r"\n\s*\n", section):
        text = re.sub(r"\s*\n\s*", " ", block).strip()
        if text:
            return text
    return None


def _dated_sections(markdown: str) -> list[tuple[str, int]]:
    return [(m.group(1), m.start()) for m in DATE_HEADING_RE.finditer(markdown)]


def _latest_progress_section(markdown: str) -> str:
    sections = _dated_sections(markdown)
    if not sections:
        return ""
    day, start = max(sections, key=lambda item: (item[0], item[1]))
    heading_end = markdown.find("\n", start)
    remainder = markdown[heading_end + 1 if heading_end != -1 else start:]
    nxt = SECTION_RE.search(remainder)
    return (remainder[: nxt.start()] if nxt else remainder).strip()


# --------------------------------------------------------------------------
# 项目真实状态  项目状态.md
# --------------------------------------------------------------------------


def parse_project_status(markdown: str) -> dict:
    """解析项目状态文件，返回里程碑、最近进展、阻塞与下一检查点。"""
    metadata = _frontmatter(markdown)
    milestone_section = _section(markdown, "当前里程碑")
    milestone_row = None
    for row in _table_rows(milestone_section):
        status = _clean_inline(row[1] if len(row) > 1 else "")
        if status and not re.match(r"^(?:已完成|未开始)(?:$|[：:，,；;。])", status):
            milestone_row = row
            break
    milestone = (
        f"{_clean_inline(milestone_row[0])}：{_clean_inline(milestone_row[1])}"
        if milestone_row and len(milestone_row) > 1
        else None
    )

    progress = _latest_progress_section(markdown)
    recent: list[str] = []
    for line in progress.splitlines():
        match = re.match(r"^-\s+(.+)$", line)
        if match:
            recent.append(_bounded(_clean_inline(match.group(1)), 160))
        if len(recent) >= 3:
            break

    risk_section = _section(markdown, "当前问题与风险")
    blockers: list[str] = []
    for row in _table_rows(risk_section):
        status = _clean_inline(row[3]) if len(row) > 3 else ""
        if re.match(r"^(?:已关闭|已解决|完成|已完成|已修复)(?:$|[：:，,；;。])", status):
            continue
        issue = _clean_inline(row[0]) if row else "未命名风险"
        blockers.append(f"{issue}（{status or '状态未记录'}）")
        if len(blockers) >= 2:
            break

    next_section = _section(markdown, "下一检查点")
    next_action = _first_paragraph(next_section)
    if next_action:
        next_action = _bounded(_clean_inline(next_action), 200)

    diagnostics: list[str] = []
    if not milestone:
        diagnostics.append("缺少活动里程碑")
    if not progress:
        diagnostics.append("缺少最近进展")
    if not risk_section:
        diagnostics.append("缺少当前问题与风险")
    if not next_action:
        diagnostics.append("缺少下一检查点")

    return {
        "state": "ready" if not diagnostics else "parse_error",
        "title": metadata.get("title") or None,
        "phase": metadata.get("当前阶段") or None,
        "modified": metadata.get("modified") or None,
        "milestone": _bounded(milestone, 200) if milestone else None,
        "recent_completed": recent,
        "blockers": [_bounded(item, 160) for item in blockers],
        "next_action": next_action or None,
        "diagnostic": "；".join(diagnostics),
        "diagnostics": diagnostics,
    }


def resolve_project_status_path(knowledge_dir: Path = KNOWLEDGE_DIR) -> tuple[Path | None, list[str]]:
    """按 环境变量 → 本机私有映射 → 知识库候选路径 的顺序定位项目状态文件。"""
    warnings: list[str] = []
    explicit = os.environ.get("OPS_PROJECT_STATUS_FILE", "").strip()
    if explicit:
        path = Path(explicit).expanduser()
        if path.is_file():
            return path, warnings
        warnings.append(f"项目状态：OPS_PROJECT_STATUS_FILE 指向的文件不存在：{path}")

    if PATHS_FILE.is_file():
        try:
            mapping = json.loads(PATHS_FILE.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            mapping = {}
        configured = mapping.get("projectStatus") if isinstance(mapping, dict) else None
        if isinstance(configured, str) and configured.strip():
            path = Path(configured).expanduser()
            if path.is_file():
                return path, warnings
            warnings.append(f"项目状态：本机映射的文件不存在：{path}")

    for relative in PROJECT_STATUS_CANDIDATES:
        candidate = knowledge_dir / relative
        if candidate.is_file():
            return candidate, warnings

    warnings.append(
        "项目状态：未找到 项目状态.md（候选 " + "、".join(PROJECT_STATUS_CANDIDATES) + "）"
    )
    return None, warnings


# --------------------------------------------------------------------------
# 日记与时间线
# --------------------------------------------------------------------------


def extract_diary_day(markdown: str, day: str) -> dict:
    """抽取 日记.md 中指定日期的章节。"""
    match_date = re.fullmatch(r"(\d{4})-(\d{1,2})-(\d{1,2})", day)
    if not match_date:
        raise WorkbenchSourceError(f"日期格式无效：{day}")
    year, month, day_num = (int(part) for part in match_date.groups())
    heading = re.compile(rf"^#\s+(?:{year}年)?{month}月{day_num}日(?:[ \t]+.*)?$", re.M)
    match = heading.search(markdown)
    if not match:
        return {"exists": False, "content": "", "review_exists": False}
    remainder = markdown[match.end():]
    nxt = re.search(r"^#\s+", remainder, re.M)
    content = (remainder[: nxt.start()] if nxt else remainder).strip()
    return {
        "exists": True,
        "content": content,
        "review_exists": bool(re.search(r"^##\s+工作复盘\s*$", content, re.M)),
    }


def parse_timeline_line(line: str) -> dict | None:
    match = TIMELINE_LINE_RE.match(line)
    if not match:
        return None
    text = re.sub(r"^[-—:：]\s*", "", match.group(2).strip())
    if not text:
        return None
    return {"time": match.group(1).strip(), "text": _bounded(_clean_inline(text), 240)}


def parse_timeline(markdown: str, day: str, source_path: str = DIARY_DRAFT_FILE) -> dict:
    """抽取当天时间线条目（最新一条单独给出）。"""
    section = extract_diary_day(markdown, day)
    if not section["exists"]:
        return {
            "date": day,
            "exists": False,
            "entries": [],
            "latest": None,
            "source_path": source_path,
            "diagnostics": [f"{day} 的日记草稿尚未记录"],
        }
    entries = [item for item in (parse_timeline_line(line) for line in section["content"].splitlines()) if item]
    entries = entries[-MAX_TIMELINE_ENTRIES:]
    return {
        "date": day,
        "exists": True,
        "entries": entries,
        "latest": entries[-1] if entries else None,
        "source_path": source_path,
        "diagnostics": [] if entries else ["当天草稿存在，但没有可解析的时间线"],
    }


def _level_section(markdown: str, level: int, matches) -> str:
    pattern = re.compile(rf"^#{{{level}}}\s+(.+)$", re.M)
    headings = [m for m in pattern.finditer(markdown) if matches(m.group(1).strip())]
    if not headings:
        return ""
    chosen = headings[-1]
    remainder = markdown[chosen.end():]
    nxt = re.search(rf"^#{{1,{level}}}\s+", remainder, re.M)
    return (remainder[: nxt.start()] if nxt else remainder).strip()


def _list_items(section: str, limit: int = MAX_SUMMARY_ITEMS) -> list[str]:
    items = [
        _bounded(_clean_inline(line))
        for line in section.splitlines()
        if LIST_LINE_RE.match(line)
    ]
    return [item for item in items if item][:limit]


def parse_formal_diary(markdown: str, day: str, source_path: str) -> dict:
    """抽取当天正式日记的状态、待续事项与明日计划。"""
    status = _level_section(markdown, 2, lambda h: h == "状态")
    plan = _level_section(markdown, 2, lambda h: h.startswith("明日计划"))
    pending_match = re.search(r"\*\*待续未完成事项\*\*[：:]\s*([^\n]+)", markdown)
    return {
        "date": day,
        "status": _list_items(status, 3),
        "pending": [_bounded(_clean_inline(pending_match.group(1)))] if pending_match else [],
        "next_plan": _list_items(plan),
        "source_path": source_path,
    }


def _latest_draft_date(markdown: str, day: str) -> str | None:
    target_year, target_month = (int(p) for p in day.split("-")[:2])
    candidates: list[str] = []
    for match in WECHAT_DRAFT_DATE_RE.finditer(markdown):
        month, day_num = int(match.group(2)), int(match.group(3))
        year = int(match.group(1)) if match.group(1) else (target_year if month <= target_month else target_year - 1)
        candidates.append(f"{year:04d}-{month:02d}-{day_num:02d}")
    eligible = [item for item in candidates if item <= day]
    return max(eligible) if eligible else None


def _draft_facts(markdown: str, day: str) -> list[str]:
    section = extract_diary_day(markdown, day)
    if not section["exists"]:
        return []
    head = re.split(r"^todo-list\s*$", section["content"], maxsplit=1, flags=re.M | re.I)[0]
    lines = [_bounded(_clean_inline(line)) for line in head.splitlines()]
    return [line for line in lines if line and not re.match(r"^#{1,6}\s+", line)][-3:]


def _draft_todos(markdown: str, day: str) -> list[str]:
    section = extract_diary_day(markdown, day)
    if not section["exists"]:
        return []
    match = re.search(r"(?:^|\n)todo-list\s*\n([\s\S]*?)(?=\n#\s+|$)", section["content"], re.I)
    return _list_items(match.group(1), 3) if match else []


def parse_wechat_summary(markdown: str, day: str, source_path: str = WECHAT_FILE) -> dict:
    """解析微信摘要：以正文实际覆盖日期为准，不用较新的 frontmatter 冒充当日。"""
    metadata = _frontmatter(markdown)
    explicit = [f"{m.group(1)} {m.group(2)}" for m in WECHAT_COVERAGE_RE.finditer(markdown)]
    explicit_covered = max(explicit) if explicit else None
    draft_covered = _latest_draft_date(markdown, day)
    options = [item for item in (explicit_covered, draft_covered) if item]
    covered = max(options) if options else None
    current = bool(covered and covered[:10] >= day)

    _, month, day_num = re.fullmatch(r"(\d{4})-(\d{2})-(\d{2})", day).groups()
    review_facts = [
        _bounded(_clean_inline(m.group(4)))
        for m in WECHAT_DAILY_FACT_RE.finditer(markdown)
        if int(m.group(2)) == int(month) and int(m.group(3)) == int(day_num)
    ]
    review_facts = [item for item in review_facts if item][:3]
    daily_facts: list[str] = []
    for item in [*review_facts, *_draft_facts(markdown, day)]:
        if item not in daily_facts:
            daily_facts.append(item)
    daily_facts = daily_facts[-3:]

    current_actions = _list_items(
        _level_section(markdown, 3, lambda h: h == "当前只保留的行动判断"), 3
    )
    candidate_tasks: list[str] = []
    for item in [
        *_list_items(_level_section(markdown, 4, lambda h: h.startswith("候选待办")), 3),
        *_draft_todos(markdown, day),
    ]:
        if item not in candidate_tasks:
            candidate_tasks.append(item)
    candidate_tasks = candidate_tasks[:3]

    diagnostics: list[str] = []
    if not covered:
        diagnostics.append("微信摘要没有可解析的实际覆盖终点")
    elif not current:
        diagnostics.append(f"微信摘要实际只覆盖到 {covered[:10]}")
    elif not daily_facts:
        diagnostics.append("微信摘要已覆盖今天，但没有提取到当日事实")

    return {
        "last_reviewed_at": metadata.get("last_reviewed_at") or None,
        "covered_through": covered,
        "is_current": current,
        "daily_facts": daily_facts if current else [],
        "current_actions": current_actions if current else [],
        "candidate_tasks": candidate_tasks if current else [],
        "source_path": source_path,
        "diagnostics": diagnostics,
    }


# --------------------------------------------------------------------------
# 25 分钟行动建议（规则来源，非模型）
# --------------------------------------------------------------------------


def _explicit_timeline_action(timeline: dict | None) -> dict | None:
    entries = (timeline or {}).get("entries") or []
    for entry in reversed(entries):
        text = _bounded(entry.get("text", ""))
        if not text or COMPLETED_ACTION_START.match(text) or not EXPLICIT_ACTION_START.match(text):
            continue
        action = re.sub(ACTION_PREFIX, "", text).strip() or text
        return {
            "kind": "timeline",
            "source_label": "今日时间线",
            "action": _bounded(action, 120),
            "source_path": (timeline or {}).get("source_path"),
        }
    return None


def _weekly_monthly_candidate(knowledge_dir: Path, day: str) -> dict | None:
    daily_root = knowledge_dir / "01-Daily"
    if not daily_root.is_dir():
        return None
    weekly: list[tuple[int, str, Path]] = []
    monthly: list[tuple[str, Path]] = []
    for path in daily_root.rglob("*.md"):
        name = path.name
        if "周" in name:
            week = re.search(r"第\s*(\d+)\s*周|week\D*(\d+)", name, re.I)
            if week:
                number = int(week.group(1) or week.group(2))
                monthly_year = re.search(r"(20\d{2})", str(path))
                year = int(monthly_year.group(1)) if monthly_year else 0
                weekly.append((year * 100 + number, str(path), path))
        if name.endswith("月计划.md") and "/今日计划/" not in str(path):
            monthly.append((name, path))

    if weekly:
        _, _, path = max(weekly)
        try:
            text = _read(path)
        except OSError:
            return None
        section = _level_section(text, 2, lambda h: re.match(r"^(?:下周|下一周).*计划", h))
        items = _list_items(section, 2)
        if items:
            return {
                "kind": "weekly",
                "source_label": f"最新周计划（{path.stem}）",
                "action": _bounded(items[0], 120),
                "source_path": str(path.relative_to(knowledge_dir)),
            }
    if monthly:
        _, path = max(monthly)
        try:
            text = _read(path)
        except OSError:
            return None
        goals = [
            _bounded(_clean_inline(m.group(1)), 120)
            for m in re.finditer(r"^###\s+(.+)$", text, re.M)
            if re.match(r"^目标(?:[一二三四五六七八九十]|\d+)", _bounded(_clean_inline(m.group(1)), 120))
        ]
        if goals:
            return {
                "kind": "monthly",
                "source_label": f"当前月计划（{path.stem}）",
                "action": goals[0],
                "source_path": str(path.relative_to(knowledge_dir)),
            }
    return None


def build_next_action(
    knowledge_dir: Path,
    day: str,
    today_plan: dict | None = None,
    wip: dict | None = None,
    project_status: dict | None = None,
    timeline: dict | None = None,
    wechat: dict | None = None,
) -> dict:
    """按固定优先级挑出一条 25 分钟行动，并保留其余候选供对照。"""
    candidates: list[dict] = []

    plan_items = (today_plan or {}).get("items") or []
    if plan_items and (today_plan or {}).get("is_today"):
        first = plan_items[0]
        action = _bounded(
            first.get("title") or first.get("text") or first, 120
        )
        if action:
            candidates.append({
                "kind": "today_plan",
                "source_label": "今日计划",
                "action": action,
                "source_path": f"01-Daily/今日计划/{(today_plan or {}).get('file') or ''}".rstrip("/"),
            })

    timeline_candidate = _explicit_timeline_action(timeline)
    if timeline_candidate:
        candidates.append(timeline_candidate)

    for item in (wip or {}).get("items") or []:
        action = item.get("action") or item.get("title")
        if action:
            candidates.append({
                "kind": "wip",
                "source_label": "TODO 唯一 WIP",
                "action": _bounded(action, 120),
                "source_path": "00-Inbox/TODO.md",
            })
            break

    if (project_status or {}).get("next_action"):
        candidates.append({
            "kind": "project",
            "source_label": "项目状态",
            "action": _bounded(project_status["next_action"], 120),
            "source_path": project_status.get("source_path"),
        })

    wechat_actions = (wechat or {}).get("current_actions") or []
    if (wechat or {}).get("is_current"):
        mainline = next((item for item in wechat_actions if re.match(r"^主线[：:]", item)), None)
        if mainline:
            candidates.append({
                "kind": "wechat",
                "source_label": "微信摘要当前判断",
                "action": _bounded(re.sub(r"^主线[：:]\s*", "", mainline), 120),
                "source_path": wechat.get("source_path"),
            })

    lower = _weekly_monthly_candidate(knowledge_dir, day)
    if lower:
        candidates.append(lower)

    if not candidates:
        return {
            "action": None,
            "source_label": None,
            "source_path": None,
            "duration_minutes": 25,
            "reason": "今日计划、时间线、TODO、项目状态与周期计划都没有可用条目。",
            "alternatives": [],
            "diagnostics": ["没有足够的来源可用于 25 分钟行动建议"],
        }

    chosen = candidates[0]
    return {
        "action": chosen["action"],
        "source_label": chosen["source_label"],
        "source_path": chosen.get("source_path"),
        "duration_minutes": 25,
        "reason": f"按优先级取自{chosen['source_label']}，只推荐一条，不改写任何来源文件。",
        "alternatives": [
            {"source_label": item["source_label"], "action": item["action"]}
            for item in candidates[1:4]
        ],
        "diagnostics": [],
    }


# --------------------------------------------------------------------------
# 汇总入口
# --------------------------------------------------------------------------


def collect(
    knowledge_dir: Path | None = None,
    day: str | None = None,
    today_plan: dict | None = None,
    wip: dict | None = None,
) -> dict:
    """生成行动工作台只读投影；任何子项失败只降级，不阻断主投影。"""
    root = Path(knowledge_dir) if knowledge_dir else KNOWLEDGE_DIR
    target_day = day or date.today().isoformat()
    warnings: list[str] = []
    result: dict = {
        "generated_at": _now(),
        "date": target_day,
        "project_status": None,
        "wechat": None,
        "timeline": None,
        "formal_diary": None,
        "next_action": None,
        "sources": [],
        "warnings": warnings,
    }
    if not root.is_dir():
        warnings.append(f"知识库目录不存在：{root}")
        return result

    status_path, status_warnings = resolve_project_status_path(root)
    warnings.extend(status_warnings)
    if status_path:
        try:
            status = parse_project_status(_read(status_path))
            status["source_path"] = str(status_path)
            result["project_status"] = status
            result["sources"].append({"label": "项目状态", "path": str(status_path)})
            for diagnostic in status["diagnostics"]:
                warnings.append(f"项目状态：{diagnostic}")
        except OSError as exc:
            warnings.append(f"项目状态：读取失败 {exc}")

    draft_path = root / DIARY_DRAFT_FILE
    if draft_path.is_file():
        try:
            draft_markdown = _read(draft_path)
            result["timeline"] = parse_timeline(draft_markdown, target_day)
            result["sources"].append({"label": "今日时间线", "path": DIARY_DRAFT_FILE})
            warnings.extend(f"时间线：{item}" for item in result["timeline"]["diagnostics"])
        except OSError as exc:
            warnings.append(f"时间线：读取失败 {exc}")
    else:
        warnings.append(f"时间线：缺少 {DIARY_DRAFT_FILE}")

    formal_path = root / "01-Daily" / target_day[:7] / f"{target_day}.md"
    if formal_path.is_file():
        try:
            result["formal_diary"] = parse_formal_diary(
                _read(formal_path), target_day, str(formal_path.relative_to(root))
            )
            result["sources"].append(
                {"label": "正式日记", "path": str(formal_path.relative_to(root))}
            )
        except OSError as exc:
            warnings.append(f"正式日记：读取失败 {exc}")

    wechat_path = root / WECHAT_FILE
    if wechat_path.is_file():
        try:
            result["wechat"] = parse_wechat_summary(_read(wechat_path), target_day)
            result["sources"].append({"label": "微信摘要", "path": WECHAT_FILE})
            warnings.extend(f"微信摘要：{item}" for item in result["wechat"]["diagnostics"])
        except OSError as exc:
            warnings.append(f"微信摘要：读取失败 {exc}")
    else:
        warnings.append(f"微信摘要：缺少 {WECHAT_FILE}")

    result["next_action"] = build_next_action(
        root,
        target_day,
        today_plan=today_plan,
        wip=wip,
        project_status=result["project_status"],
        timeline=result["timeline"],
        wechat=result["wechat"],
    )
    warnings.extend(f"行动建议：{item}" for item in result["next_action"]["diagnostics"])
    return result
