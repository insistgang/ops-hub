#!/usr/bin/env python3
"""Manage the private diary refresh LaunchAgent."""

from __future__ import annotations

import argparse
import os
import platform
import plistlib
import shutil
import subprocess
import sys
import tempfile
from collections.abc import Callable, Sequence
from pathlib import Path

LABEL = "com.insistgang.opshub.diary-refresh"
SCHEDULE = ((10, 0), (15, 0), (20, 0), (0, 0))
TIMEZONE = "Asia/Shanghai"
LAUNCHD_PATH = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
LAUNCHD_TIMEOUT_SECONDS = 15

Runner = Callable[..., subprocess.CompletedProcess[str]]


def _service_target(uid: int) -> str:
    return f"gui/{uid}/{LABEL}"


def _launchctl_call(
    launchctl: str,
    arguments: Sequence[str],
    *,
    runner: Runner,
) -> subprocess.CompletedProcess[str] | None:
    """Run launchctl without exposing its output, which may contain user data."""
    try:
        return runner(
            [launchctl, *arguments],
            capture_output=True,
            text=True,
            timeout=LAUNCHD_TIMEOUT_SECONDS,
            check=False,
        )
    except (OSError, subprocess.SubprocessError):
        return None


def _loaded_state(
    launchctl: str,
    target: str,
    *,
    runner: Runner,
) -> bool | None:
    result = _launchctl_call(launchctl, ("print", target), runner=runner)
    if result is None:
        return None
    return result.returncode == 0


def _plist_payload(script_path: Path, python_executable: str) -> bytes:
    resolved_script = script_path.resolve()
    refresh_script = (resolved_script.parent / "diary_refresh.py").resolve()
    project_root = resolved_script.parent.parent.resolve()
    contents = {
        "Label": LABEL,
        "ProgramArguments": [python_executable, str(refresh_script), "--scheduled"],
        "WorkingDirectory": str(project_root),
        "StartCalendarInterval": [{"Hour": hour, "Minute": minute} for hour, minute in SCHEDULE],
        "RunAtLoad": True,
        "EnvironmentVariables": {"PATH": LAUNCHD_PATH, "TZ": TIMEZONE},
    }
    return plistlib.dumps(contents, fmt=plistlib.FMT_XML, sort_keys=True)


def _ensure_private_directory(path: Path) -> None:
    path.mkdir(mode=0o700, parents=True, exist_ok=True)
    if not path.is_dir():
        raise OSError("LaunchAgents path is not a directory")


def _read_existing_plist(path: Path) -> bytes | None:
    try:
        metadata = path.lstat()
    except FileNotFoundError:
        return None
    if path.is_symlink() or not path.is_file():
        raise OSError("Existing LaunchAgent path is not a regular file")
    if metadata.st_uid != os.getuid():
        raise OSError("Existing LaunchAgent file is not owned by this user")
    return path.read_bytes()


def _atomic_write(path: Path, content: bytes) -> None:
    fd, temporary_name = tempfile.mkstemp(prefix=f".{LABEL}.", suffix=".tmp", dir=path.parent)
    temporary_path = Path(temporary_name)
    try:
        os.fchmod(fd, 0o600)
        with os.fdopen(fd, "wb") as output:
            output.write(content)
            output.flush()
            os.fsync(output.fileno())
        os.replace(temporary_path, path)
    except BaseException:
        try:
            os.close(fd)
        except OSError:
            pass
        try:
            temporary_path.unlink()
        except FileNotFoundError:
            pass
        raise


def _atomic_restore(path: Path, old_content: bytes) -> None:
    _atomic_write(path, old_content)


def _install(
    *,
    plist_path: Path,
    script_path: Path,
    python_executable: str,
    launchctl: str,
    uid: int,
    runner: Runner,
) -> tuple[bool, str]:
    refresh_script = (script_path.resolve().parent / "diary_refresh.py").resolve()
    if not refresh_script.is_file():
        return False, "Install failed: diary refresh script is missing beside the scheduler."

    try:
        new_content = _plist_payload(script_path, python_executable)
        _ensure_private_directory(plist_path.parent)
        old_content = _read_existing_plist(plist_path)
    except (OSError, ValueError):
        return False, "Install failed: could not safely prepare the LaunchAgent file."

    target = _service_target(uid)
    was_loaded = _loaded_state(launchctl, target, runner=runner)
    if was_loaded is None:
        return False, "Install failed: launchctl could not be reached."
    if old_content == new_content and was_loaded:
        return True, "Diary refresh schedule is already installed and loaded."

    if was_loaded:
        result = _launchctl_call(launchctl, ("bootout", target), runner=runner)
        if result is None or result.returncode != 0:
            return False, "Install failed: the existing diary schedule could not be unloaded."

    try:
        _atomic_write(plist_path, new_content)
    except OSError:
        if was_loaded and old_content is not None:
            try:
                _atomic_restore(plist_path, old_content)
            except OSError:
                pass
            _launchctl_call(launchctl, ("bootstrap", f"gui/{uid}", str(plist_path)), runner=runner)
        return False, "Install failed: could not write the LaunchAgent file."

    result = _launchctl_call(
        launchctl,
        ("bootstrap", f"gui/{uid}", str(plist_path)),
        runner=runner,
    )
    if result is not None and result.returncode == 0:
        return True, "Installed diary refresh schedule for 10:00, 15:00, 20:00, and 00:00 Asia/Shanghai."

    # Keep the operation recoverable after bootstrap errors. Restore the old
    # file when there was one; otherwise remove only the plist created here.
    if old_content is None:
        try:
            plist_path.unlink()
        except OSError:
            pass
    else:
        try:
            _atomic_restore(plist_path, old_content)
        except OSError:
            pass
        if was_loaded:
            _launchctl_call(launchctl, ("bootstrap", f"gui/{uid}", str(plist_path)), runner=runner)
    return False, "Install failed: launchctl could not bootstrap the diary schedule."


def _status(*, plist_path: Path, launchctl: str, uid: int, runner: Runner) -> tuple[bool, str]:
    try:
        existing = _read_existing_plist(plist_path)
    except OSError:
        return False, "Status unavailable: the LaunchAgent path is not a safe regular file."
    loaded = _loaded_state(launchctl, _service_target(uid), runner=runner)
    if loaded is None:
        return (
            False,
            f"LaunchAgent file: {'present' if existing is not None else 'absent'}; launchd state: unavailable.",
        )
    return (
        True,
        f"LaunchAgent file: {'present' if existing is not None else 'absent'}; loaded: {'yes' if loaded else 'no'}.",
    )


def _uninstall(*, plist_path: Path, launchctl: str, uid: int, runner: Runner) -> tuple[bool, str]:
    try:
        existing = _read_existing_plist(plist_path)
    except OSError:
        return False, "Uninstall failed: the LaunchAgent path is not a safe regular file."

    target = _service_target(uid)
    loaded = _loaded_state(launchctl, target, runner=runner)
    if loaded is None:
        if existing is None:
            return True, "Diary refresh schedule is not installed."
        return False, "Uninstall failed: launchctl could not be reached; the file was kept."
    if not loaded and existing is None:
        return True, "Diary refresh schedule is not installed."

    if loaded:
        result = _launchctl_call(launchctl, ("bootout", target), runner=runner)
        if result is None or result.returncode != 0:
            return False, "Uninstall failed: the diary schedule could not be unloaded; the file was kept."

    if existing is not None:
        try:
            plist_path.unlink()
        except OSError:
            return False, "Uninstall failed: could not remove the diary LaunchAgent file."
    return True, "Removed the diary refresh schedule."


def main(
    argv: Sequence[str] | None = None,
    *,
    home: Path | None = None,
    script_path: Path | None = None,
    python_executable: str | None = None,
    launchctl: str | None = None,
    uid: int | None = None,
    system_name: str | None = None,
    runner: Runner = subprocess.run,
) -> int:
    parser = argparse.ArgumentParser(description="Manage the private diary refresh LaunchAgent.")
    parser.add_argument("command", choices=("install", "status", "uninstall"))
    args = parser.parse_args(argv)

    current_system = system_name if system_name is not None else platform.system()
    if current_system != "Darwin":
        print("This scheduler requires macOS launchd.", file=sys.stderr)
        return 1

    account_home = (home if home is not None else Path.home()).expanduser().absolute()
    own_script = (script_path if script_path is not None else Path(__file__)).absolute()
    executable = python_executable if python_executable is not None else sys.executable
    account_uid = uid if uid is not None else os.getuid()
    launchctl_path = launchctl if launchctl is not None else shutil.which("launchctl")
    plist_path = account_home / "Library" / "LaunchAgents" / f"{LABEL}.plist"

    if args.command == "status":
        if launchctl_path is None:
            print(
                f"LaunchAgent file: {'present' if plist_path.exists() else 'absent'}; launchd state: unavailable."
            )
            return 1
        ok, message = _status(plist_path=plist_path, launchctl=launchctl_path, uid=account_uid, runner=runner)
    elif args.command == "uninstall":
        if launchctl_path is None:
            if not plist_path.exists():
                print("Diary refresh schedule is not installed.")
                return 0
            print("Uninstall failed: launchctl could not be reached; the file was kept.", file=sys.stderr)
            return 1
        ok, message = _uninstall(
            plist_path=plist_path, launchctl=launchctl_path, uid=account_uid, runner=runner
        )
    else:
        if launchctl_path is None:
            print("Install failed: launchctl could not be reached.", file=sys.stderr)
            return 1
        ok, message = _install(
            plist_path=plist_path,
            script_path=own_script,
            python_executable=executable,
            launchctl=launchctl_path,
            uid=account_uid,
            runner=runner,
        )

    print(message, file=sys.stdout if ok else sys.stderr)
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
