#!/usr/bin/env python3
"""Strict-allowlist cached feed proxy for Ops-Hub public cards.

Serves only six fixed public URLs from RAM/disk cache with stale-while-revalidate
and ETag support. Never accepts arbitrary upstream URLs. Binds to 127.0.0.1 only.
"""

import base64
import gzip
import hashlib
import json
import os
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

CONFIG_DIR = Path(os.environ.get("FEED_CACHE_DIR", "/var/lib/ops-feed-cache"))
PROXY_URL = os.environ.get("FEED_CACHE_PROXY", "http://127.0.0.1:7897")
PORT = int(os.environ.get("FEED_CACHE_PORT", "18797"))

FEEDS = {
    "words": ("https://insistgang.top/liuji/data/daily_words.json", 300, "proxy"),
    "quota": ("https://insistgang.top/ai-quota-monitor/", 180, "proxy"),
    "knowledge": ("https://insistgang.top/ai-knowledge-base/", 300, "proxy"),
    "commits-ops": ("https://api.github.com/repos/insistgang/ops-hub/commits?sha=main&per_page=30", 900, "direct"),
    "commits-quota": ("https://api.github.com/repos/insistgang/ai-quota-monitor/commits?sha=main&per_page=30", 900, "direct"),
    "commits-knowledge": ("https://api.github.com/repos/insistgang/ai-knowledge-base/commits?path=knowledge&sha=main&per_page=32", 900, "direct"),
}

_cache = {}
_refreshing = set()
_key_locks = {}
_lock = threading.Lock()
fetcher = None


def _opener(use_proxy):
    if use_proxy and PROXY_URL:
        handler = urllib.request.ProxyHandler({"http": PROXY_URL, "https": PROXY_URL})
        return urllib.request.build_opener(handler)
    return urllib.request.build_opener(urllib.request.ProxyHandler({}))


def _http_get(url, use_proxy, timeout=25):
    req = urllib.request.Request(url, headers={"User-Agent": "Ops-Hub-FeedCache/1.0", "Accept": "*/*"})
    with _opener(use_proxy).open(req, timeout=timeout) as resp:
        raw = resp.read()
        ct = resp.headers.get("Content-Type") or "application/octet-stream"
        if "charset" not in ct.lower() and ("json" in ct or "html" in ct):
            ct += "; charset=utf-8"
        return raw, ct, resp.headers.get("Last-Modified")


def default_fetch(url, mode):
    if mode == "direct":
        try:
            return _http_get(url, False, timeout=10)
        except Exception:
            return _http_get(url, True, timeout=25)
    try:
        return _http_get(url, True, timeout=25)
    except Exception:
        return _http_get(url, False, timeout=20)


def _load_disk(key):
    path = CONFIG_DIR / f"{key}.json"
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        raw = gzip.decompress(base64.b64decode(data["gz"]))
        return {
            "raw": raw,
            "gz": base64.b64decode(data["gz"]),
            "etag": data["etag"],
            "content_type": data["content_type"],
            "last_modified": data.get("last_modified"),
            "fetched_at": data["fetched_at"],
        }
    except (OSError, ValueError, KeyError):
        return None


def _save_disk(key, entry):
    import tempfile
    tmp_path = None
    try:
        CONFIG_DIR.mkdir(parents=True, exist_ok=True)
        path = CONFIG_DIR / f"{key}.json"
        fd, tmp_path = tempfile.mkstemp(dir=str(CONFIG_DIR), prefix=f".{key}.")
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump({
                "gz": base64.b64encode(entry["gz"]).decode("ascii"),
                "etag": entry["etag"],
                "content_type": entry["content_type"],
                "last_modified": entry["last_modified"],
                "fetched_at": entry["fetched_at"],
            }, fh)
        os.chmod(tmp_path, 0o600)
        os.replace(tmp_path, path)
    except OSError:
        if tmp_path:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass


_WORD_KEYS = ("id", "word", "phonetic", "definition_cn", "example_en", "example_cn", "group", "memory")
_LESSON_KEYS = ("date", "title", "image")


def _compact_words(raw):
    """Strip upstream-only fields unused by Ops lesson() and emit compact JSON."""
    try:
        data = json.loads(raw.decode("utf-8"))
        lessons = []
        for item in data.get("lessons") or []:
            if not isinstance(item, dict):
                continue
            words = []
            for w in item.get("words") or []:
                if isinstance(w, dict) and isinstance(w.get("word"), str) and w.get("word").strip():
                    words.append({k: v for k in _WORD_KEYS if isinstance((v := w.get(k)), str)})
            if words:
                lessons.append({
                    **{k: item[k] for k in _LESSON_KEYS if isinstance(item.get(k), str)},
                    "words": words,
                })
        return json.dumps({"lessons": lessons}, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    except (ValueError, UnicodeDecodeError):
        return raw


def refresh(key, fetch=None):
    fetch = fetch or default_fetch
    if key not in FEEDS:
        return False
    url, _, mode = FEEDS[key]
    try:
        raw, content_type, last_modified = fetch(url, mode)
        if key == "words":
            raw = _compact_words(raw)
        etag = '"' + hashlib.sha256(raw).hexdigest()[:24] + '"'
        entry = {
            "raw": raw,
            "gz": gzip.compress(raw, compresslevel=6, mtime=0),
            "etag": etag,
            "content_type": content_type,
            "last_modified": last_modified,
            "fetched_at": time.time(),
        }
        with _lock:
            _cache[key] = entry
        _save_disk(key, entry)
        return True
    except Exception:
        return False
    finally:
        with _lock:
            _refreshing.discard(key)


def get_entry(key, fetch=None, block=True):
    fetch = fetch or default_fetch
    if key not in FEEDS:
        return None, False
    now = time.time()
    ttl = FEEDS[key][1]
    with _lock:
        entry = _cache.get(key)
        if entry is None:
            entry = _load_disk(key)
            if entry is not None:
                _cache[key] = entry
        fresh = entry is not None and (now - entry["fetched_at"] < ttl)
        start_bg = entry is not None and not fresh and key not in _refreshing
        if start_bg:
            _refreshing.add(key)
    if entry is None and block:
        with _lock:
            klock = _key_locks.setdefault(key, threading.Lock())
        with klock:
            with _lock:
                cached = _cache.get(key)
            if cached is None:
                cached = _load_disk(key)
                if cached is not None:
                    with _lock:
                        _cache[key] = cached
            if cached is None:
                refresh(key, fetch)
        with _lock:
            entry = _cache.get(key)
        return entry, False
    if start_bg:
        try:
            threading.Thread(target=refresh, args=(key, fetch), daemon=True).start()
        except RuntimeError:
            with _lock:
                _refreshing.discard(key)
    return entry, True


def warm_all(fetch=default_fetch):
    for key in FEEDS:
        try:
            refresh(key, fetch)
        except Exception:
            pass


def background_loop():
    warm_all()
    while True:
        time.sleep(30)
        now = time.time()
        with _lock:
            due = [k for k in FEEDS if k not in _refreshing
                   and (k not in _cache or now - _cache[k]["fetched_at"] >= FEEDS[k][1] * 0.75)]
            for k in due:
                _refreshing.add(k)
        for k in due:
            try:
                threading.Thread(target=refresh, args=(k, default_fetch), daemon=True).start()
            except RuntimeError:
                with _lock:
                    _refreshing.discard(k)


class FeedCacheServer(ThreadingHTTPServer):
    daemon_threads = True

    def server_bind(self):
        import socketserver
        socketserver.TCPServer.server_bind(self)
        self.server_name = "127.0.0.1"
        self.server_port = self.server_address[1]


class FeedHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.0"
    timeout = 30

    def log_message(self, fmt, *args):
        return

    def do_HEAD(self):
        self.do_GET()

    def _send(self, code, body=b"", content_type="application/json", extra=None, head_only=False):
        self.send_response(code)
        if content_type:
            self.send_header("Content-Type", content_type)
        if code not in (204, 304):
            self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-cache")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if not head_only and body and self.command != "HEAD":
            self.wfile.write(body)

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path == "/health":
            with _lock:
                ages = {k: round(time.time() - e["fetched_at"], 1) for k, e in _cache.items()}
            self._send(200, json.dumps({"ok": True, "ages": ages}).encode())
            return
        if not path.startswith("/f/"):
            self._send(404, b'{"error":"not found"}')
            return
        key = path[3:]
        if key not in FEEDS:
            self._send(404, b'{"error":"not found"}')
            return
        block = self.headers.get("X-Feed-Nonblock") != "1"
        entry, _ = get_entry(key, block=block)
        if entry is None:
            self._send(503, b'{"error":"feed temporarily unavailable"}')
            return

        extra = {
            "ETag": entry["etag"],
            "Vary": "Accept-Encoding",
            "X-Feed-Age": str(round(max(0.0, time.time() - entry["fetched_at"]))),
            "Access-Control-Allow-Origin": "*",
        }
        if entry.get("last_modified"):
            extra["Last-Modified"] = entry["last_modified"]
        inm = self.headers.get("If-None-Match")
        if inm and inm.strip() == entry["etag"]:
            self._send(304, b"", content_type=None, extra=extra, head_only=True)
            return

        accepts_gzip = "gzip" in (self.headers.get("Accept-Encoding") or "").lower()
        if accepts_gzip:
            extra["Content-Encoding"] = "gzip"
            self._send(200, entry["gz"], entry["content_type"], extra)
        else:
            self._send(200, entry["raw"], entry["content_type"], extra)


def main():
    CONFIG_DIR.mkdir(parents=True, exist_ok=True)
    os.chmod(CONFIG_DIR, 0o700)
    threading.Thread(target=background_loop, daemon=True).start()
    server = FeedCacheServer(("127.0.0.1", PORT), FeedHandler)
    server.serve_forever()


if __name__ == "__main__":
    main()
