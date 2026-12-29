import contextlib
import io
import plistlib
import subprocess
import tempfile
import unittest
from pathlib import Path

from scripts import diary_schedule


class MockLaunchctl:
    def __init__(self):
        self.loaded = False
        self.fail_bootstrap = False
        self.calls = []

    def __call__(self, command, **kwargs):
        self.calls.append(list(command))
        action = command[1]
        if action == "print":
            return subprocess.CompletedProcess(
                command, 0 if self.loaded else 113, "private output", "private error"
            )
        if action == "bootstrap":
            if self.fail_bootstrap:
                self.fail_bootstrap = False
                return subprocess.CompletedProcess(command, 5, "private output", "secret-bearing error")
            self.loaded = True
            return subprocess.CompletedProcess(command, 0, "", "")
        if action == "bootout":
            if not self.loaded:
                return subprocess.CompletedProcess(command, 113, "", "")
            self.loaded = False
            return subprocess.CompletedProcess(command, 0, "", "")
        raise AssertionError(f"Unexpected launchctl action: {action}")


class DiaryScheduleTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary.name) / "project with spaces"
        self.scripts = self.root / "scripts"
        self.scripts.mkdir(parents=True)
        self.script_path = self.scripts / "diary_schedule.py"
        self.script_path.write_text("# scheduler placeholder\n", encoding="utf-8")
        self.refresh_path = self.scripts / "diary_refresh.py"
        self.refresh_path.write_text("# refresh placeholder\n", encoding="utf-8")
        self.home = Path(self.temporary.name) / "account home"
        self.launchctl = MockLaunchctl()
        self.uid = 501

    def tearDown(self):
        self.temporary.cleanup()

    @property
    def plist_path(self):
        return self.home / "Library" / "LaunchAgents" / f"{diary_schedule.LABEL}.plist"

    def run_cli(self, command, python_executable="/path with spaces/python3"):
        stdout = io.StringIO()
        stderr = io.StringIO()
        with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
            result = diary_schedule.main(
                [command],
                home=self.home,
                script_path=self.script_path,
                python_executable=python_executable,
                launchctl="/mock/launchctl",
                uid=self.uid,
                system_name="Darwin",
                runner=self.launchctl,
            )
        return result, stdout.getvalue(), stderr.getvalue()

    def test_install_generates_private_timezone_schedule_from_live_paths(self):
        result, stdout, stderr = self.run_cli("install")

        self.assertEqual(result, 0, stderr)
        self.assertIn("10:00, 15:00, 20:00, and 00:00 Asia/Shanghai", stdout)
        self.assertTrue(self.launchctl.loaded)
        with self.plist_path.open("rb") as source:
            payload = plistlib.load(source)
        self.assertEqual(payload["Label"], diary_schedule.LABEL)
        self.assertEqual(
            payload["ProgramArguments"],
            ["/path with spaces/python3", str(self.refresh_path.resolve()), "--scheduled"],
        )
        self.assertEqual(
            payload["StartCalendarInterval"],
            [
                {"Hour": 10, "Minute": 0},
                {"Hour": 15, "Minute": 0},
                {"Hour": 20, "Minute": 0},
                {"Hour": 0, "Minute": 0},
            ],
        )
        self.assertTrue(payload["RunAtLoad"])
        self.assertEqual(
            payload["EnvironmentVariables"],
            {
                "TZ": "Asia/Shanghai",
                "PATH": "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
            },
        )
        self.assertEqual(payload["WorkingDirectory"], str(self.root.resolve()))
        self.assertNotIn("StandardOutPath", payload)
        self.assertNotIn("StandardErrorPath", payload)
        self.assertEqual(self.plist_path.stat().st_mode & 0o777, 0o600)

    def test_install_is_idempotent_when_file_and_job_are_current(self):
        self.assertEqual(self.run_cli("install")[0], 0)
        calls_after_first_install = len(self.launchctl.calls)

        result, stdout, stderr = self.run_cli("install")

        self.assertEqual(result, 0, stderr)
        self.assertIn("already installed and loaded", stdout)
        self.assertEqual(len(self.launchctl.calls), calls_after_first_install + 1)
        self.assertEqual(self.launchctl.calls[-1][1], "print")

    def test_status_does_not_echo_launchctl_output(self):
        self.run_cli("install")

        result, stdout, stderr = self.run_cli("status")

        self.assertEqual(result, 0, stderr)
        self.assertIn("LaunchAgent file: present; loaded: yes", stdout)
        self.assertNotIn("private output", stdout + stderr)
        self.assertNotIn("private error", stdout + stderr)

    def test_uninstall_only_boots_out_own_label_and_removes_own_file(self):
        self.run_cli("install")

        result, stdout, stderr = self.run_cli("uninstall")

        self.assertEqual(result, 0, stderr)
        self.assertIn("Removed", stdout)
        self.assertFalse(self.plist_path.exists())
        self.assertFalse(self.launchctl.loaded)
        self.assertTrue(
            any(
                command[1:] == ["bootout", f"gui/{self.uid}/{diary_schedule.LABEL}"]
                for command in self.launchctl.calls
            )
        )

    def test_uninstall_is_idempotent_when_already_absent(self):
        result, stdout, stderr = self.run_cli("uninstall")

        self.assertEqual(result, 0, stderr)
        self.assertIn("not installed", stdout)
        self.assertFalse(self.plist_path.exists())

    def test_missing_refresh_script_prevents_install_without_writing_plist(self):
        self.refresh_path.unlink()

        result, _stdout, stderr = self.run_cli("install")

        self.assertEqual(result, 1)
        self.assertIn("refresh script is missing", stderr)
        self.assertFalse(self.plist_path.exists())
        self.assertFalse(any(command[1] == "bootstrap" for command in self.launchctl.calls))

    def test_bootstrap_failure_removes_new_plist_and_hides_command_output(self):
        self.launchctl.fail_bootstrap = True

        result, stdout, stderr = self.run_cli("install")

        self.assertEqual(result, 1)
        self.assertIn("could not bootstrap", stderr)
        self.assertNotIn("secret-bearing error", stdout + stderr)
        self.assertFalse(self.plist_path.exists())

    def test_update_bootstrap_failure_restores_previous_file_and_job(self):
        self.assertEqual(self.run_cli("install")[0], 0)
        previous_content = self.plist_path.read_bytes()
        self.launchctl.fail_bootstrap = True

        result, _stdout, stderr = self.run_cli("install", python_executable="/new/python3")

        self.assertEqual(result, 1)
        self.assertIn("could not bootstrap", stderr)
        self.assertEqual(self.plist_path.read_bytes(), previous_content)
        self.assertTrue(self.launchctl.loaded)
        bootstraps = [command for command in self.launchctl.calls if command[1] == "bootstrap"]
        self.assertEqual(len(bootstraps), 3)

    def test_scheduler_refuses_to_replace_or_delete_symlink(self):
        self.plist_path.parent.mkdir(parents=True)
        protected = self.home / "protected.plist"
        protected.write_text("leave this file alone", encoding="utf-8")
        self.plist_path.symlink_to(protected)

        install_result, _, install_error = self.run_cli("install")
        uninstall_result, _, uninstall_error = self.run_cli("uninstall")

        self.assertEqual(install_result, 1)
        self.assertEqual(uninstall_result, 1)
        self.assertIn("safely prepare", install_error)
        self.assertIn("safe regular file", uninstall_error)
        self.assertTrue(self.plist_path.is_symlink())
        self.assertEqual(protected.read_text(encoding="utf-8"), "leave this file alone")

    def test_non_macos_platform_is_rejected(self):
        stdout = io.StringIO()
        stderr = io.StringIO()
        with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
            result = diary_schedule.main(["status"], system_name="Linux")

        self.assertEqual(result, 1)
        self.assertIn("requires macOS", stderr.getvalue())


if __name__ == "__main__":
    unittest.main()
