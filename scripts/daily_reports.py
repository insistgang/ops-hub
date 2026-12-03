"""Read-only Ops-Hub reports for the local page and the private H5."""

import json
from datetime import date, datetime
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from zoneinfo import ZoneInfo

import knowledge_source

SHANGHAI = ZoneInfo("Asia/Shanghai")
API_PATH = "/api/daily-reports"
PAGE_PATH = "/daily-reports"
LIVE_KNOWLEDGE_PATH = "/data/private/knowledge.js"
H5_ASSETS = {
    PAGE_PATH: "daily-reports.html",
    "/css/daily-reports.css": "css/daily-reports.css",
    "/js/daily-reports.js": "js/daily-reports.js",
}


def iso_day(value):
    day = date.fromisoformat(value)
    if day.isoformat() != value:
        raise ValueError("expected YYYY-MM-DD")
    return day


def _modified(path):
    return datetime.fromtimestamp(path.stat().st_mtime, SHANGHAI).isoformat(timespec="seconds")


def _plan(plan_dir, day):
    path = plan_dir / f"{day.isoformat()}.md"
    result = {"state": "missing", "report": "", "modified_at": None}
    if path.is_symlink() or not path.is_file():
        return result
    try:
        modified = _modified(path)
        with path.open(encoding="utf-8") as report:
            text = report.read(1_048_577)
        _, body = knowledge_source._parse_frontmatter(text)
        if not body.strip() or len(text) > 1_048_576:
            return {**result, "state": "unavailable", "modified_at": modified}
        return {"state": "ready", "report": body.strip(), "modified_at": modified}
    except (OSError, UnicodeError):
        return {**result, "state": "unavailable"}


def _report_dates(plan_dir, today):
    days = []
    for path in plan_dir.glob("*.md"):
        if path.is_symlink() or not path.is_file():
            continue
        try:
            if iso_day(path.stem) <= today:
                days.append(path.stem)
        except ValueError:
            continue
    return sorted(days, reverse=True)


def _radar(root, selected, today):
    radar = {"state": "current_only", "items": [], "modified_at": None}
    if selected != today:
        return radar
    path = root / knowledge_source.HARD_NODES_FILE
    try:
        if not path.resolve().is_relative_to(root):
            raise ValueError("outside knowledge directory")
        nodes = knowledge_source.parse_hard_nodes(root, today)
        items = nodes["overdue"] + [
            item for item in nodes["active"]
            if item["days_left"] is not None and item["days_left"] <= 7
        ]
        return {"state": "ready", "items": items, "modified_at": _modified(path)}
    except (OSError, ValueError, knowledge_source.KnowledgeSourceError):
        return {**radar, "state": "unavailable"}


def report_data(knowledge_dir, selected, today):
    root = knowledge_dir.resolve()
    plan_dir = (root / knowledge_source.TODAY_PLAN_DIR).resolve()
    if plan_dir.is_relative_to(root):
        plan = _plan(plan_dir, selected)
        dates = _report_dates(plan_dir, today)
    else:
        plan = {"state": "unavailable", "report": "", "modified_at": None}
        dates = []
    return {
        "date": selected.isoformat(),
        "today": today.isoformat(),
        "available_dates": dates,
        "plan": plan,
        "radar": _radar(root, selected, today),
    }


def make_server(port, site_dir, knowledge_dir, *, phone=None):
    """Use a separate instance for Tailscale Serve so its routes always require identity."""
    class Handler(SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(site_dir), **kwargs)

        def _authorized(self, path):
            hosts = self.headers.get_all("Host", [])
            if len(hosts) != 1:
                return False
            host = hosts[0]
            if phone:
                domain, user = phone
                if host not in {domain, f"{domain}:443"}:
                    return False
                if self.headers.get_all("Tailscale-User-Login", []) != [user]:
                    return False
                protocol = "https"
            else:
                bound_port = self.server.server_address[1]
                if host not in {f"localhost:{bound_port}", f"127.0.0.1:{bound_port}"}:
                    return False
                protocol = "http"
            origins = self.headers.get_all("Origin", [])
            if origins and origins != [f"{protocol}://{host}"]:
                return False
            if self.headers.get("Sec-Fetch-Site") not in {"cross-site", "same-site"}:
                return True
            return (
                (path == PAGE_PATH or (not phone and path in {"/", "/index.html"}))
                and self.headers.get("Sec-Fetch-Mode") == "navigate"
                and self.headers.get("Sec-Fetch-Dest") == "document"
            )

        def _send(self, body, content_type, head_only):
            self.send_response(200)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "private, no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Cross-Origin-Resource-Policy", "same-origin")
            if content_type.startswith("text/html"):
                self.send_header(
                    "Content-Security-Policy",
                    "default-src 'none'; connect-src 'self'; script-src 'self'; "
                    "style-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
                )
            self.end_headers()
            if not head_only:
                self.wfile.write(body)

        def _serve_api(self, query, head_only):
            today = datetime.now(SHANGHAI).date()
            try:
                params = parse_qs(query, keep_blank_values=True, strict_parsing=True, max_num_fields=1)
                selected = iso_day(params["date"][0]) if params else today
            except (KeyError, ValueError):
                self.send_error(400, "Expected one date parameter in YYYY-MM-DD format")
                return
            data = report_data(knowledge_dir, selected, today)
            self._send(json.dumps(data, ensure_ascii=False).encode("utf-8"),
                       "application/json; charset=utf-8", head_only)

        def _serve_asset(self, path, head_only):
            asset = site_dir / H5_ASSETS[path]
            try:
                body = asset.read_bytes()
            except OSError:
                self.send_error(404)
                return
            self._send(body, self.guess_type(str(asset)), head_only)

        def _serve(self, head_only):
            try:
                target = urlsplit(self.path)
            except ValueError:
                self.send_error(400)
                return
            if not self._authorized(target.path):
                self.send_error(403)
                return
            if target.path == API_PATH:
                self._serve_api(target.query, head_only)
            elif target.path in H5_ASSETS:
                self._serve_asset(target.path, head_only)
            elif phone:
                self.send_error(404)
            elif target.path == LIVE_KNOWLEDGE_PATH:
                today = datetime.now(SHANGHAI).date()
                data = knowledge_source.collect(knowledge_dir, today)
                script = f"window.__OPS_KNOWLEDGE__ = {json.dumps(data)};\n"
                self._send(script.encode("utf-8"), "text/javascript; charset=utf-8", head_only)
            elif head_only:
                super().do_HEAD()
            else:
                super().do_GET()

        def do_GET(self):
            self._serve(False)

        def do_HEAD(self):
            self._serve(True)

    return ThreadingHTTPServer(("127.0.0.1", port), Handler)
