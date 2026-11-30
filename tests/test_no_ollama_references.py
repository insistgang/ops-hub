import unittest
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch


PROJECT_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT_ROOT / "scripts"))

import probe

OPERATIONAL_FILES = (
    "AGENTS.md",
    "README.md",
    "index.html",
    "ops",
    "js/app.js",
    "scripts/ops_common.py",
    "scripts/cli_commands.py",
    "scripts/probe.py",
    "docs/PRD.md",
)
OPTIONAL_IGNORED_FILES = (
    "data/device_allocation.json",
    "data/memory_rules.json",
    "data/memory_rules.js",
    "data/status.json",
    "data/status.js",
)


def stale_operational_files(root):
    """Scan tracked operational files and any private local files that happen to exist."""
    stale_files = []
    for relative_path in OPERATIONAL_FILES:
        content = (root / relative_path).read_text(encoding="utf-8")
        if "ollama" in content.casefold():
            stale_files.append(relative_path)
    for relative_path in OPTIONAL_IGNORED_FILES:
        path = root / relative_path
        if path.is_file() and "ollama" in path.read_text(encoding="utf-8").casefold():
            stale_files.append(relative_path)
    return stale_files


class RemovedLocalModelServiceTests(unittest.TestCase):
    def test_operational_surfaces_do_not_reference_removed_service(self):
        self.assertEqual([], stale_operational_files(PROJECT_ROOT))

    def test_clean_clone_needs_no_private_data_and_scans_it_when_present(self):
        with tempfile.TemporaryDirectory(dir=PROJECT_ROOT) as temp:
            fixture_root = Path(temp)
            for relative_path in OPERATIONAL_FILES:
                path = fixture_root / relative_path
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text("synthetic operational content\n", encoding="utf-8")

            self.assertEqual([], stale_operational_files(fixture_root))
            private_fixture = fixture_root / OPTIONAL_IGNORED_FILES[0]
            private_fixture.parent.mkdir(parents=True, exist_ok=True)
            private_fixture.write_text("synthetic ollama marker\n", encoding="utf-8")
            self.assertEqual([OPTIONAL_IGNORED_FILES[0]], stale_operational_files(fixture_root))

    FAKE_MAC = {"device": "MacBook Air", "status": "Online", "services": []}

    def _patched(self, tcp_open, ping_ok, tailscale=None):
        return (
            patch.object(probe, "probe_ping", return_value=(ping_ok, 20.0 if ping_ok else None)),
            patch.object(probe, "WIN_IPS", ["192.0.2.10"]),
            patch.object(
                probe,
                "probe_tcp",
                side_effect=lambda ip, port, timeout=1.5: (
                    tcp_open(port), 12.0 if tcp_open(port) else None
                ),
            ),
            patch.object(probe, "tailscale_status", return_value=tailscale or {}),
            patch.object(probe, "get_mac_stats", return_value=self.FAKE_MAC),
        )

    def test_windows_probe_reports_real_remote_services(self):
        a, b, c, d, e = self._patched(lambda port: port in {22, 445}, True)
        with a, b, c, d, e:
            windows = probe.probe_all()["windows"]

        self.assertTrue(windows["ssh_active"])
        self.assertTrue(windows["smb_active"])
        self.assertNotIn("ollama_active", windows)
        self.assertFalse(any("ollama" in item.casefold() for item in windows["services"]))

    def test_windows_online_when_only_tcp_reachable(self):
        """Tailscale 走 DERP 时不转发 ICMP：ping 全丢但端口握手成功，必须判在线。"""
        a, b, c, d, e = self._patched(lambda port: port in {22, 445}, False)
        with a, b, c, d, e:
            windows = probe.probe_all()["windows"]

        self.assertEqual("Online", windows["status"])
        self.assertIsNotNone(windows["latency_ms"])

    def test_windows_offline_but_control_plane_online(self):
        """控制面说在线、端口却无响应：状态必须如实报离线，同时保留链路线索。"""
        peer = {"192.0.2.10": {"online": True, "relay": "hkg", "direct": False,
                               "os": "windows", "last_seen": "", "host": "PC"}}
        a, b, c, d, e = self._patched(lambda port: False, False, tailscale=peer)
        with a, b, c, d, e:
            windows = probe.probe_all()["windows"]

        self.assertEqual("Offline", windows["status"])
        self.assertTrue(windows["control_online"])
        self.assertEqual("DERP · hkg", windows["via"])


if __name__ == "__main__":
    unittest.main()
