#!/usr/bin/env python3
"""tests/test_assistant_index.py: Unit tests for scripts/assistant_index.py."""
from __future__ import annotations

import json
import math
import os
import sys
import tempfile
import unittest
from unittest.mock import patch
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import assistant_index


class CosineSimilarityTests(unittest.TestCase):
    def test_identical_vectors(self):
        v = [1.0, 2.0, 3.0]
        self.assertAlmostEqual(assistant_index.cosine_similarity(v, v), 1.0)

    def test_orthogonal_vectors(self):
        self.assertAlmostEqual(assistant_index.cosine_similarity([1.0, 0.0], [0.0, 1.0]), 0.0)

    def test_opposite_vectors(self):
        self.assertAlmostEqual(assistant_index.cosine_similarity([1.0, 0.0], [-1.0, 0.0]), -1.0)

    def test_known_vectors(self):
        a = [1.0, 2.0, 3.0]
        b = [4.0, 5.0, 6.0]
        dot = sum(x * y for x, y in zip(a, b))
        norm_a = math.sqrt(sum(x * x for x in a))
        norm_b = math.sqrt(sum(x * x for x in b))
        expected = dot / (norm_a * norm_b)
        self.assertAlmostEqual(assistant_index.cosine_similarity(a, b), expected)

    def test_mismatched_lengths(self):
        self.assertEqual(assistant_index.cosine_similarity([1.0, 2.0], [1.0]), 0.0)

    def test_zero_vector(self):
        self.assertEqual(assistant_index.cosine_similarity([0.0, 0.0], [1.0, 0.0]), 0.0)


class ChunkTests(unittest.TestCase):
    def test_chunk_status_topology(self):
        data = {
            "topology": {
                "mac": {"device": "MacBook Air", "role": "mobile", "status": "Online"},
            },
            "career_summary": {"records": []},
            "daily_checks": {"date": "2026-12-21", "checks": {}},
            "device_allocation": {"devices": []},
            "knowledge": {"today_plan": {"items": []}, "wip": {"items": []}, "hard_nodes": {}},
            "weight": {"users": [], "records": []},
        }
        chunks = assistant_index.chunk_status(data)
        self.assertEqual(len(chunks), 1)
        self.assertEqual(chunks[0]["source"], "status/topology")
        self.assertIn("MacBook Air", chunks[0]["text"])

    def test_chunk_knowledge_today_plan(self):
        data = {
            "today_plan": {
                "date": "2026-12-21",
                "items": [
                    {"n": 1, "tag": "P0", "title": "Write tests", "assignee": "AI", "done_standard": "Pass", "first_step": "Run pytest"},
                ],
            },
            "wip": {"items": []},
            "hard_nodes": {},
            "projects": {"items": []},
            "finance": {"summary": []},
        }
        chunks = assistant_index.chunk_knowledge(data)
        self.assertEqual(len(chunks), 1)
        self.assertEqual(chunks[0]["source"], "status/knowledge/today_plan")
        self.assertIn("Write tests", chunks[0]["text"])

    def test_chunk_career_records(self):
        records = [
            {"id": "app-001", "company": "Example", "position": "Dev", "status": "已投递", "priority": "high"},
        ]
        chunks = assistant_index.chunk_career_records(records)
        self.assertEqual(len(chunks), 1)
        self.assertEqual(chunks[0]["source"], "career_records")
        self.assertIn("Example", chunks[0]["text"])

    def test_chunk_projects(self):
        items = [
            {"name": "Thesis", "category": "academic", "status": "ongoing", "next_action": "write", "priority": "Critical"},
        ]
        chunks = assistant_index.chunk_projects(items)
        self.assertEqual(len(chunks), 1)
        self.assertEqual(chunks[0]["source"], "projects")
        self.assertIn("Thesis", chunks[0]["text"])

    def test_chunk_memory_rules(self):
        data = {
            "scene_contracts": [{"scene": "Library", "mode": "Focus", "rules": ["No phone"]}],
            "focus_principles": [{"principle": "3 max", "desc": "At most 3"}],
            "four_checks_definition": [{"key": "up", "name": "起床", "desc": "Get up"}],
            "health_supplements": {"schedule": [{"period": "morning", "items": "Vit B"}]},
        }
        chunks = assistant_index.chunk_memory_rules(data)
        self.assertEqual(len(chunks), 4)
        sources = {c["source"] for c in chunks}
        self.assertEqual(sources, {"memory_rules/scene", "memory_rules/principle", "memory_rules/four_checks", "memory_rules/health"})


class BuildIndexTests(unittest.TestCase):
    def test_build_index_skips_without_api_key(self):
        # Exercise the missing-key branch even on a clean clone with no private data.
        with tempfile.TemporaryDirectory() as tmpdir:
            folder = Path(tmpdir)
            path = folder / "embeddings.jsonl"
            with (
                patch.dict(os.environ, {"OPENAI_API_KEY": ""}),
                patch.object(assistant_index, "load_all_chunks", return_value=[{"text": "index test"}]),
                patch.object(assistant_index, "EMBEDDINGS_DIR", folder),
                patch.object(assistant_index, "EMBEDDINGS_PATH", path),
                patch.object(assistant_index, "embed_texts", side_effect=AssertionError("unexpected request")),
                self.assertRaises(RuntimeError),
            ):
                assistant_index.build_index()
            self.assertFalse(path.exists())


class SearchTests(unittest.TestCase):
    def test_search_top_k_ordered(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            path = Path(tmpdir) / "embeddings.jsonl"
            records = [
                {"id": "a", "source": "src1", "text": "apple", "embedding": [1.0, 0.0, 0.0], "meta": {}},
                {"id": "b", "source": "src1", "text": "banana", "embedding": [0.0, 1.0, 0.0], "meta": {}},
                {"id": "c", "source": "src2", "text": "cherry", "embedding": [0.0, 0.0, 1.0], "meta": {}},
            ]
            with open(path, "w", encoding="utf-8") as handle:
                for record in records:
                    handle.write(json.dumps(record) + "\n")

            original_path = assistant_index.EMBEDDINGS_PATH
            assistant_index.EMBEDDINGS_PATH = path
            try:
                query = [0.9, 0.1, 0.0]
                results = assistant_index.search(query, top_k=2)
                self.assertEqual(len(results), 2)
                self.assertEqual(results[0]["id"], "a")
                self.assertEqual(results[1]["id"], "b")
                self.assertGreater(results[0]["score"], results[1]["score"])
            finally:
                assistant_index.EMBEDDINGS_PATH = original_path

    def test_search_empty_embeddings(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            path = Path(tmpdir) / "embeddings.jsonl"
            path.write_text("", encoding="utf-8")
            original_path = assistant_index.EMBEDDINGS_PATH
            assistant_index.EMBEDDINGS_PATH = path
            try:
                results = assistant_index.search([1.0, 0.0], top_k=5)
                self.assertEqual(results, [])
            finally:
                assistant_index.EMBEDDINGS_PATH = original_path


if __name__ == "__main__":
    unittest.main()
