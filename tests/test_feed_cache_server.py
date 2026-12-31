import gzip
import http.client
import json
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import feed_cache_server as mod


class FeedCacheTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.old_dir = mod.CONFIG_DIR
        mod.CONFIG_DIR = Path(self.tmp.name)
        self.addCleanup(lambda: setattr(mod, "CONFIG_DIR", self.old_dir))
        with mod._lock:
            mod._cache.clear()
            mod._refreshing.clear()

        self.payload = [b'{"hello":"world"}', b'<html>page</html>']

        def fake_fetch(url, mode):
            self.payload[0] = self.payload[0]
            body = b'{"version": 1, "items": ["a", "b"]}'
            if b"daily_words" in url.encode():
                body = b'{"lessons": [{"date": "2026-12-31", "words": [{"word": "demo"}]}]}'
            return body, "application/json", "Wed, 31 Dec 2026 12:00:00 GMT"

        self.calls = []
        def counting_fetch(url, mode):
            self.calls.append((url, mode))
            return fake_fetch(url, mode)

        self.fetch = counting_fetch
        self.httpd = mod.FeedCacheServer(("127.0.0.1", 0), mod.FeedHandler)
        self.port = self.httpd.server_address[1]
        t = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        t.start()
        self.addCleanup(self.httpd.server_close)
        self.addCleanup(self.httpd.shutdown)

    def req(self, path, headers=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        conn.request("GET", path, headers=headers or {})
        r = conn.getresponse()
        body = r.read()
        hdrs = {k.lower(): v for k, v in r.getheaders()}
        conn.close()
        return r.status, hdrs, body

    def test_unknown_feed_rejected_and_no_arbitrary_proxy(self):
        self.assertEqual(self.req("/f/evil")[0], 404)
        self.assertEqual(self.req("/proxy?url=https://example.com")[0], 404)

    def test_gzip_cache_etag_304_and_warm_serving(self):
        # seed via warm_all then read through HTTP handler using default_fetch monkeypatch
        old_fetch = mod.default_fetch
        mod.default_fetch = self.fetch
        self.addCleanup(lambda: setattr(mod, "default_fetch", old_fetch))
        mod.refresh("words", self.fetch)
        self.assertEqual(len(self.calls), 1)

        st, hdrs, body = self.req("/f/words", {"Accept-Encoding": "gzip"})
        self.assertEqual(st, 200)
        self.assertEqual(hdrs.get("content-encoding"), "gzip")
        self.assertIn("no-cache", hdrs.get("cache-control", ""))
        self.assertEqual(json.loads(gzip.decompress(body))["lessons"][0]["date"], "2026-12-31")

        # Second read served from cache without upstream call
        st2, _, _ = self.req("/f/words")
        self.assertEqual(st2, 200)
        self.assertEqual(len(self.calls), 1)

        # ETag conditional returns 304 empty body
        st3, h3, b3 = self.req("/f/words", {"If-None-Match": hdrs["etag"]})
        self.assertEqual((st3, b3), (304, b""))
        self.assertNotIn("content-length", h3)
        self.assertNotIn("content-encoding", h3)
        self.assertEqual(h3.get("etag"), hdrs["etag"])

    def test_stale_swr_serves_immediately_and_refreshes_in_background(self):
        old_fetch = mod.default_fetch
        mod.default_fetch = self.fetch
        self.addCleanup(lambda: setattr(mod, "default_fetch", old_fetch))
        entry = mod.get_entry("quota", self.fetch)[0]
        # make entry stale
        entry["fetched_at"] = time.time() - 10000
        with mod._lock:
            mod._cache["quota"] = entry
        st, hdrs, _ = self.req("/f/quota")
        self.assertEqual(st, 200)
        self.assertIn("x-feed-age", hdrs)
        for _ in range(50):
            if len(self.calls) >= 2:
                break
            time.sleep(0.02)
        self.assertGreaterEqual(len(self.calls), 2)

    def test_disk_persistence_restores_after_memory_clear(self):
        mod.refresh("knowledge", self.fetch)
        with mod._lock:
            mod._cache.clear()
        entry, warm = mod.get_entry("knowledge", self.fetch)
        self.assertIsNotNone(entry)
        self.assertTrue(warm)
        self.assertEqual(len(self.calls), 1)


    def test_compact_words_strips_unused_markdown(self):
        raw = json.dumps({"lessons": [{"date": "2027-01-01", "title": "T", "markdown": "x" * 5000,
                                      "words": [{"word": "apple", "phonetic": "ae", "junk": "y" * 500, "definition_cn": "苹果"}]}]}).encode()
        out = mod._compact_words(raw)
        self.assertLess(len(out), 500)
        j = json.loads(out)
        self.assertEqual(j["lessons"][0]["words"][0]["word"], "apple")
        self.assertIn("definition_cn", j["lessons"][0]["words"][0])
        self.assertNotIn("markdown", j["lessons"][0])
        self.assertNotIn("junk", j["lessons"][0]["words"][0])


    def test_cold_single_flight_calls_upstream_once(self):
        import time
        calls = []
        def slow_fetch(url, mode):
            calls.append(url)
            time.sleep(0.12)
            return b'{"lessons": [{"date": "2027-01-01", "words": [{"word": "one"}]}]}', "application/json", None

        results = []
        def worker():
            e, _ = mod.get_entry("words", slow_fetch, block=True)
            results.append(e)

        threads = [threading.Thread(target=worker) for _ in range(6)]
        for t in threads: t.start()
        for t in threads: t.join(timeout=5)
        self.assertEqual(len(results), 6)
        self.assertTrue(all(r is not None for r in results))
        self.assertEqual(len(calls), 1)


if __name__ == "__main__":
    unittest.main()
