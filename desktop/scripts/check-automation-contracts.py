#!/usr/bin/env python3
"""Check compact Review verdict reporting in saved automation history."""
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

SCRIPT = Path(__file__).with_name("automation-history.py")
spec = importlib.util.spec_from_file_location("automation_history", SCRIPT)
assert spec and spec.loader
history_cli = importlib.util.module_from_spec(spec)
spec.loader.exec_module(history_cli)


class ReviewContractReporting(unittest.TestCase):
    def test_new_completeness_and_verdict_fields_are_reported(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            folder = root / "automation-logs" / "review" / "project"
            folder.mkdir(parents=True)
            entry = {
                "automationId": "review", "repositoryId": "project", "runId": "run-1",
                "title": "Review", "createdAt": 1, "status": "completed", "kind": "agent",
                "command": "", "stdout": "", "stderr": "", "response": "", "activity": "",
                "branch": "wip", "commitSha": "a" * 40, "reviewVerdictStatus": "complete",
                "reviewVerdict": {"schema": 1, "reviewedSha": "a" * 40, "disposition": "approved",
                                  "architecture": "none", "justification": "Routine change.",
                                  "approval": {"runId": "run-1", "route": "publish"}},
                "architectureMaintenanceBypassed": True,
                "emittedHandoffs": ["publish"], "emittedHandoffIds": {"publish": "run-1"},
                "conversation": {"id": "chat-1"},
            }
            (folder / "run-1.json").write_text(json.dumps(entry), encoding="utf-8")
            row = next(history_cli.history(root))
            self.assertEqual(row["reviewVerdictStatus"], "complete")
            self.assertEqual(row["reviewVerdict"]["architecture"], "none")
            self.assertEqual(row["reviewVerdict"]["approval"]["runId"], row["runId"])
            self.assertEqual(row["emittedHandoffIds"]["publish"], row["runId"])
            self.assertTrue(row["architectureMaintenanceBypassed"])
            self.assertEqual(row["conversationId"], "chat-1")

    def test_legacy_logs_remain_unobserved_not_missing(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            folder = root / "automation-logs" / "review" / "project"
            folder.mkdir(parents=True)
            entry = {"automationId": "review", "repositoryId": "project", "runId": "old",
                     "createdAt": 1, "status": "completed", "kind": "agent"}
            (folder / "old.json").write_text(json.dumps(entry), encoding="utf-8")
            row = next(history_cli.history(root))
            self.assertIsNone(row["reviewVerdictStatus"])
            self.assertIsNone(row["reviewVerdict"])
            self.assertIsNone(row["conversationId"])


if __name__ == "__main__":
    unittest.main()
