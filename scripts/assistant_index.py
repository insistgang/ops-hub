#!/usr/bin/env python3
"""scripts/assistant_index.py: Build and search embeddings for the local ops assistant.

Reads local data files, chunks them into retrievable snippets, calls OpenAI's
text-embedding-3-small API (via urllib, stdlib only), and persists embeddings to
data/private/assistant/embeddings.jsonl.

The OPENAI_API_KEY environment variable is required; it is never written to disk
or logged.
"""
from __future__ import annotations

import argparse
import json
import math
import os
import sys
from pathlib import Path
from typing import Any
from urllib.error import HTTPError
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = ROOT / "data"
PRIVATE_DIR = DATA_DIR / "private"
EMBEDDINGS_DIR = PRIVATE_DIR / "assistant"
EMBEDDINGS_PATH = EMBEDDINGS_DIR / "embeddings.jsonl"
OPENAI_API_URL = "https://api.openai.com/v1/embeddings"
DEFAULT_BASE_URL = "https://api.openai.com/v1"
EMBEDDING_MODEL = "text-embedding-3-small"


def _embeddings_url() -> str:
    base = os.environ.get("OPENAI_BASE_URL", "").strip()
    if not base:
        return OPENAI_API_URL
    return base.rstrip("/") + "/embeddings"


def _load_json(path: Path, default: Any = None) -> Any:
    try:
        with open(path, "r", encoding="utf-8") as handle:
            return json.load(handle)
    except (OSError, json.JSONDecodeError):
        return default


def cosine_similarity(a: list[float], b: list[float]) -> float:
    """Cosine similarity between two equal-length vectors."""
    if len(a) != len(b) or not a:
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    norm_a = math.sqrt(sum(x * x for x in a))
    norm_b = math.sqrt(sum(x * x for x in b))
    if norm_a == 0.0 or norm_b == 0.0:
        return 0.0
    return dot / (norm_a * norm_b)


def _api_key() -> str:
    key = os.environ.get("OPENAI_API_KEY", "").strip()
    if not key:
        raise RuntimeError(
            "OPENAI_API_KEY environment variable is not set. "
            "Set it before building the assistant index, e.g.: export OPENAI_API_KEY='sk-...'"
        )
    return key


def embed_texts(texts: list[str], api_key: str | None = None) -> list[list[float]]:
    """Call OpenAI embeddings endpoint for a batch of texts."""
    if not texts:
        return []
    key = api_key or _api_key()
    payload = {
        "input": texts,
        "model": EMBEDDING_MODEL,
        "encoding_format": "float",
    }
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    request = Request(
        _embeddings_url(),
        data=data,
        headers={
            "Authorization": f"Bearer {key}",
            "Content-Type": "application/json",
            "User-Agent": "ops-hub-assistant/1.0",
        },
        method="POST",
    )
    try:
        with urlopen(request, timeout=120) as response:
            result = json.loads(response.read().decode("utf-8"))
    except HTTPError as error:
        try:
            detail = json.loads(error.read().decode("utf-8"))
        except (OSError, json.JSONDecodeError):
            detail = None
        raise RuntimeError(f"OpenAI embeddings API error {error.code}: {detail}") from error

    if not isinstance(result, dict) or "data" not in result:
        raise RuntimeError("Unexpected OpenAI embeddings response format")

    ordered = sorted(result["data"], key=lambda item: item.get("index", 0))
    return [item["embedding"] for item in ordered]


def embed_query(query: str, api_key: str | None = None) -> list[float]:
    """Embed a single query string."""
    embeddings = embed_texts([query], api_key=api_key)
    return embeddings[0] if embeddings else []


def _chunk_record(source: str, text: str, meta: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": f"{source}_{meta.get('id', meta.get('title', meta.get('name', hash(text) & 0xFFFFFFFF)))}",
        "source": source,
        "text": text.strip(),
        "meta": meta,
    }


def chunk_status(data: dict[str, Any]) -> list[dict[str, Any]]:
    """Chunk the local status snapshot."""
    chunks: list[dict[str, Any]] = []
    if not isinstance(data, dict):
        return chunks

    topology = data.get("topology") or {}
    if isinstance(topology, dict):
        for device, info in topology.items():
            if not isinstance(info, dict):
                continue
            text = f"Device {device}: {info.get('device', '')}. Role: {info.get('role', '')}. Status: {info.get('status', '')}."
            chunks.append(_chunk_record("status/topology", text, {"device": device, **info}))

    career = data.get("career_summary") or {}
    if isinstance(career, dict):
        for record in career.get("records") or []:
            if not isinstance(record, dict):
                continue
            text = (
                f"求职记录 {record.get('company', '')} - {record.get('position', '')}: "
                f"状态 {record.get('status', '')}, 优先级 {record.get('priority', '')}, "
                f"投递日期 {record.get('apply_date', '')}."
            )
            chunks.append(_chunk_record("status/career", text, record))

    checks = data.get("daily_checks") or {}
    if isinstance(checks, dict):
        date = checks.get("date", "")
        for key, value in (checks.get("checks") or {}).items():
            text = f"今日四勾 {date}: {key} = {'完成' if value else '未完成'}."
            chunks.append(_chunk_record("status/daily_checks", text, {"date": date, "key": key, "value": value}))

    allocation = data.get("device_allocation") or {}
    if isinstance(allocation, dict):
        for device in allocation.get("devices") or []:
            if not isinstance(device, dict):
                continue
            text = (
                f"{device.get('name', '')} ({device.get('hardware', '')}): "
                f"{device.get('role', '')}. 主任务: {'; '.join(device.get('primary_tasks', [])[:3])}."
            )
            chunks.append(_chunk_record("status/device_allocation", text, device))

    knowledge = data.get("knowledge") or {}
    if isinstance(knowledge, dict):
        today_plan = knowledge.get("today_plan") or {}
        if isinstance(today_plan, dict):
            for item in today_plan.get("items") or []:
                if not isinstance(item, dict):
                    continue
                text = (
                    f"今日计划 {today_plan.get('date', '')}: {item.get('tag', '')} {item.get('title', '')}. "
                    f"负责人: {item.get('assignee', '')}. 完成标准: {item.get('done_standard', '')}. "
                    f"第一步: {item.get('first_step', '')}."
                )
                chunks.append(_chunk_record("status/knowledge/today_plan", text, {"date": today_plan.get("date"), **item}))
        wip = knowledge.get("wip") or {}
        if isinstance(wip, dict):
            for item in wip.get("items") or []:
                if not isinstance(item, dict):
                    continue
                text = f"WIP {item.get('position', '')}: {item.get('title', '')}. 负责人: {item.get('assignee', '')}. 行动: {item.get('action', '')}."
                chunks.append(_chunk_record("status/knowledge/wip", text, item))
        hard_nodes = knowledge.get("hard_nodes") or {}
        if isinstance(hard_nodes, dict):
            for node in (hard_nodes.get("active") or []) + (hard_nodes.get("weekly") or []) + (hard_nodes.get("monthly") or []):
                if not isinstance(node, dict):
                    continue
                text = f"硬节点 {node.get('date', '')} ({node.get('type', '')}): {node.get('title', '')}. 决策: {node.get('decision', '')}. 影响: {node.get('impact', '')}."
                chunks.append(_chunk_record("status/knowledge/hard_nodes", text, node))
        projects = knowledge.get("projects") or {}
        if isinstance(projects, dict):
            for item in projects.get("items") or []:
                if not isinstance(item, dict):
                    continue
                text = f"项目台账 {item.get('name', '')}: {item.get('summary', '')}."
                chunks.append(_chunk_record("status/knowledge/projects", text, item))
        finance = knowledge.get("finance") or {}
        if isinstance(finance, dict):
            for summary in finance.get("summary") or []:
                if not isinstance(summary, dict):
                    continue
                text = f"财务复盘 {finance.get('month', '')}: {summary.get('label', '')} {summary.get('amount_raw', '')}. 备注: {summary.get('note', '')}."
                chunks.append(_chunk_record("status/knowledge/finance", text, {"month": finance.get("month"), **summary}))

    weight = data.get("weight") or {}
    if isinstance(weight, dict):
        for user in (weight.get("users") or []):
            if not isinstance(user, dict):
                continue
            text = f"体重记录用户: {user.get('name', '')}, 目标 {user.get('goal', '')}kg."
            chunks.append(_chunk_record("status/weight", text, user))
        for record in (weight.get("records") or []):
            if not isinstance(record, dict):
                continue
            text = f"体重记录 {record.get('date', '')}: {record.get('weight', '')}kg. {record.get('note', '')}."
            chunks.append(_chunk_record("status/weight", text, record))

    return chunks


def chunk_knowledge(data: dict[str, Any]) -> list[dict[str, Any]]:
    """Chunk the knowledge snapshot (same shape as status.knowledge)."""
    return chunk_status({"knowledge": data})


def chunk_career_records(records: list[Any]) -> list[dict[str, Any]]:
    """Chunk each career record."""
    chunks: list[dict[str, Any]] = []
    for record in records or []:
        if not isinstance(record, dict):
            continue
        text = (
            f"求职 {record.get('company', '')} - {record.get('position', '')}: "
            f"状态 {record.get('status', '')}, 优先级 {record.get('priority', '')}, "
            f"投递日期 {record.get('apply_date', '')}."
        )
        chunks.append(_chunk_record("career_records", text, record))
    return chunks


def chunk_projects(items: list[Any]) -> list[dict[str, Any]]:
    """Chunk each project or exam record."""
    chunks: list[dict[str, Any]] = []
    for item in items or []:
        if not isinstance(item, dict):
            continue
        text = (
            f"项目 {item.get('name', '')} ({item.get('category', '')}): "
            f"状态 {item.get('status', '')}, 下一步 {item.get('next_action', '')}, "
            f"优先级 {item.get('priority', '')}."
        )
        chunks.append(_chunk_record("projects", text, item))
    return chunks


def chunk_memory_rules(data: dict[str, Any]) -> list[dict[str, Any]]:
    """Chunk memory rules into actionable snippets."""
    chunks: list[dict[str, Any]] = []
    if not isinstance(data, dict):
        return chunks
    for scene in (data.get("scene_contracts") or []):
        if not isinstance(scene, dict):
            continue
        text = (
            f"场景契约 {scene.get('scene', '')}: {scene.get('mode', '')}. "
            f"规则: {'; '.join(scene.get('rules', []))}."
        )
        chunks.append(_chunk_record("memory_rules/scene", text, scene))
    for principle in (data.get("focus_principles") or []):
        if not isinstance(principle, dict):
            continue
        text = f"聚焦原则 {principle.get('principle', '')}: {principle.get('desc', '')}."
        chunks.append(_chunk_record("memory_rules/principle", text, principle))
    for definition in (data.get("four_checks_definition") or []):
        if not isinstance(definition, dict):
            continue
        text = f"四勾定义 {definition.get('name', '')} ({definition.get('key', '')}): {definition.get('desc', '')}."
        chunks.append(_chunk_record("memory_rules/four_checks", text, definition))
    health = data.get("health_supplements") or {}
    if isinstance(health, dict):
        for entry in (health.get("schedule") or []):
            if not isinstance(entry, dict):
                continue
            text = f"补剂安排 {entry.get('period', '')}: {entry.get('items', '')}."
            chunks.append(_chunk_record("memory_rules/health", text, entry))
    return chunks


def load_all_chunks() -> list[dict[str, Any]]:
    """Load and chunk all data sources."""
    chunks: list[dict[str, Any]] = []

    status = _load_json(DATA_DIR / "status.json", {})
    chunks.extend(chunk_status(status))

    knowledge = _load_json(DATA_DIR / "knowledge.json", {})
    chunks.extend(chunk_knowledge(knowledge))

    career = _load_json(DATA_DIR / "career_records.json", [])
    chunks.extend(chunk_career_records(career))

    projects = _load_json(DATA_DIR / "projects.json", [])
    chunks.extend(chunk_projects(projects))

    memory = _load_json(DATA_DIR / "memory_rules.json", {})
    chunks.extend(chunk_memory_rules(memory))

    # Deduplicate by text content to avoid double-indexing identical items.
    seen: set[str] = set()
    unique: list[dict[str, Any]] = []
    for chunk in chunks:
        text = chunk.get("text", "")
        if text and text not in seen:
            seen.add(text)
            unique.append(chunk)
    return unique


def build_index(api_key: str | None = None) -> Path:
    """Build embeddings.jsonl from all data sources."""
    chunks = load_all_chunks()
    if not chunks:
        print("No chunks found; index will be empty.")
        EMBEDDINGS_DIR.mkdir(parents=True, exist_ok=True)
        EMBEDDINGS_PATH.write_text("", encoding="utf-8")
        return EMBEDDINGS_PATH

    key = api_key or _api_key()
    texts = [chunk["text"] for chunk in chunks]
    print(f"Embedding {len(texts)} snippets with {EMBEDDING_MODEL}...")

    # Batch in groups of 100 to stay well under OpenAI's per-request limit.
    embeddings: list[list[float]] = []
    batch_size = 100
    for i in range(0, len(texts), batch_size):
        batch = texts[i:i + batch_size]
        embeddings.extend(embed_texts(batch, api_key=key))

    EMBEDDINGS_DIR.mkdir(parents=True, exist_ok=True)
    with open(EMBEDDINGS_PATH, "w", encoding="utf-8") as handle:
        for chunk, embedding in zip(chunks, embeddings):
            record = {
                "id": chunk["id"],
                "source": chunk["source"],
                "text": chunk["text"],
                "embedding": embedding,
                "meta": chunk["meta"],
            }
            handle.write(json.dumps(record, ensure_ascii=False) + "\n")

    print(f"Wrote {len(chunks)} embeddings to {EMBEDDINGS_PATH}")
    return EMBEDDINGS_PATH


def load_embeddings(path: Path | None = None) -> list[dict[str, Any]]:
    """Load embeddings from JSONL."""
    path = path or EMBEDDINGS_PATH
    if not path.is_file():
        return []
    records = []
    with open(path, "r", encoding="utf-8") as handle:
        for line in handle:
            line = line.strip()
            if not line:
                continue
            try:
                records.append(json.loads(line))
            except json.JSONDecodeError:
                continue
    return records


def search(query_embedding: list[float], top_k: int = 5) -> list[dict[str, Any]]:
    """Return top-k results by cosine similarity."""
    records = load_embeddings()
    scored = []
    for record in records:
        embedding = record.get("embedding")
        if not isinstance(embedding, list):
            continue
        score = cosine_similarity(query_embedding, embedding)
        scored.append({**record, "score": score})
    scored.sort(key=lambda r: r["score"], reverse=True)
    return scored[:top_k]


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Build or query the local ops assistant index.")
    parser.add_argument("--build", action="store_true", help="Build embeddings from local data.")
    parser.add_argument("--query", type=str, help="Search the index and print top-5 results as JSON.")
    args = parser.parse_args(argv)

    if args.build:
        try:
            build_index()
            return 0
        except RuntimeError as error:
            print(f"Error: {error}", file=sys.stderr)
            return 1

    if args.query:
        try:
            query_embedding = embed_query(args.query)
            results = search(query_embedding, top_k=5)
            print(json.dumps(results, ensure_ascii=False, indent=2))
            return 0
        except RuntimeError as error:
            print(f"Error: {error}", file=sys.stderr)
            return 1

    parser.print_help()
    return 0


if __name__ == "__main__":
    sys.exit(main())
