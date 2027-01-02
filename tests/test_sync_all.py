"""sync_all.py 定时流水线财务边界：只读核验、不自动发布、核验失败不阻断后续步骤。"""
import io
import sys
import types
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import sync_all


class SyncAllFinanceBoundaryTests(unittest.TestCase):
    def run_pipeline(self, finance_verify_ok):
        calls = []
        recorded = []

        def fake_step(title, command):
            calls.append((title, list(command)))
            if Path(command[1]).name == "finance_publish.py":
                self.assertEqual(command[2:], ["--verify"])
                return finance_verify_ok
            return True

        hub_stub = types.SimpleNamespace(record_result=lambda name, ok: recorded.append((name, ok)))
        with patch.dict(sys.modules, {"collector": types.ModuleType("collector"), "hub_server": hub_stub}), \
                patch.object(sync_all, "pull_remote_assistant_overrides", return_value=None), \
                patch.object(sync_all, "step", side_effect=fake_step), \
                redirect_stdout(io.StringIO()):
            status = sync_all.main()
        return status, calls, recorded

    def test_finance_step_is_read_only_verify(self):
        status, calls, recorded = self.run_pipeline(True)
        self.assertEqual(status, 0)
        self.assertEqual(len(calls), 6)
        finance_calls = [c for _, c in calls if Path(c[1]).name == "finance_publish.py"]
        self.assertEqual(len(finance_calls), 1)
        self.assertEqual(finance_calls[0][2:], ["--verify"])
        self.assertIn(("finance", True), recorded)

    def test_finance_verify_failure_only_warns_and_continues(self):
        status, calls, recorded = self.run_pipeline(False)
        self.assertEqual(status, 0)
        self.assertEqual(len(calls), 6)
        scripts = [Path(c[1]).name for _, c in calls]
        self.assertIn("sync_assistant_chats.py", scripts)
        self.assertIn(("finance", False), recorded)


if __name__ == "__main__":
    unittest.main()
