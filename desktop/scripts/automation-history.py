#!/usr/bin/env python3
"""List Cerberus automation history and submit exact-run commands."""
import argparse
import json
import os
from pathlib import Path
import re
import sys
import tempfile
import uuid


def default_data_dir():
    if sys.platform == "darwin":
        base = Path.home() / "Library" / "Application Support"
    elif sys.platform == "win32":
        base = Path(os.environ["APPDATA"])
    else:
        base = Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local" / "share")
    return base / "dev.gitcerberus.app"


def history(root):
    fields = ("automationId", "repositoryId", "runId", "title", "createdAt",
              "branch", "commitSha", "handoffName", "dismissed", "status", "triage", "recovery",
              "reviewVerdictStatus", "reviewVerdict", "architectureNoChange",
              "architectureMaintenanceBypassed", "emittedHandoffs", "emittedHandoffIds")
    for path in (root / "automation-logs").glob("*/*/*.json"):
        try:
            entry = json.loads(path.read_text(encoding="utf-8"))
        except (FileNotFoundError, json.JSONDecodeError):
            continue
        if not isinstance(entry, dict) or entry.get("status") not in ("running", "completed", "error"):
            continue
        if (entry.get("automationId"), entry.get("repositoryId"), entry.get("runId")) != (
            path.parent.parent.name, path.parent.name, path.stem
        ):
            continue
        yield {**{key: entry.get(key) for key in fields}, "hasRetryContext": bool(entry.get("retry")),
               "conversationId": (entry.get("conversation") or {}).get("id")}


def submit(queue, action, run):
    queue.mkdir(mode=0o700, parents=True, exist_ok=True)
    command_id = uuid.uuid4().hex
    request = dict(action=action, id=command_id)
    request.update(run)
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=queue, delete=False) as file:
        pending = Path(file.name)
        json.dump(request, file)
    try:
        suffix = ".commit.request.json" if action == "recheckCommit" else ".request.json"
        pending.rename(queue / f"{command_id}{suffix}")
    finally:
        pending.unlink(missing_ok=True)
    return {"commandId": command_id, **({"runId": run["runId"]} if "runId" in run else {})}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=default_data_dir())
    sub = parser.add_subparsers(dest="action", required=True)
    listing = sub.add_parser("list", help="List automation runs")
    listing.add_argument("--status", choices=("error", "completed", "running", "all"), default="error")
    for action in ("retry", "delete"):
        sub.add_parser(action, help=f"Queue {action} for failed runs").add_argument("run_ids", nargs="+")
    recheck = sub.add_parser("recheck-commit", help="Recheck a locally committed branch tip against enabled rules")
    recheck.add_argument("repository_id")
    recheck.add_argument("branch")
    recheck.add_argument("commit_sha")
    sub.add_parser("result", help="Read command results").add_argument("command_ids", nargs="+")
    args = parser.parse_args()
    queue = args.data_dir / "automation-history-commands"
    if args.action == "result":
        results = []
        for command_id in args.command_ids:
            if not re.fullmatch(r"[0-9a-f]{32}", command_id):
                parser.error(f"Invalid command ID: {command_id}")
            result = queue / f"{command_id}.result.json"
            if result.exists():
                results.append(json.loads(result.read_text(encoding="utf-8")))
            elif (queue / f"{command_id}.running.json").exists():
                results.append({"id": command_id, "state": "running"})
            elif any((queue / f"{command_id}{suffix}").exists() for suffix in (".request.json", ".commit.request.json")):
                results.append({"id": command_id, "state": "queued"})
            else:
                results.append({"id": command_id, "state": "unknown"})
        print(json.dumps(results, indent=2))
        return
    if args.action == "recheck-commit":
        if not re.fullmatch(r"(?:[0-9a-fA-F]{40}|[0-9a-fA-F]{64})", args.commit_sha):
            parser.error("Use the full commit SHA.")
        print(json.dumps([submit(queue, "recheckCommit", {
            "repositoryId": args.repository_id, "branch": args.branch, "commitSha": args.commit_sha.lower()
        })], indent=2))
        return
    status = args.status if args.action == "list" else "error"
    runs = sorted((run for run in history(args.data_dir) if status in ("all", run["status"])),
                  key=lambda entry: entry["createdAt"], reverse=True)
    if args.action == "list":
        print(json.dumps(runs, indent=2))
        return
    selected = []
    for run_id in dict.fromkeys(args.run_ids):
        matches = [run for run in runs if run["runId"] == run_id]
        if len(matches) != 1:
            parser.error(f"Expected one failed run with ID {run_id}, found {len(matches)}")
        run = matches[0]
        if args.action == "retry" and not run["hasRetryContext"]:
            parser.error(f"No saved retry context for {run_id}")
        selected.append({key: run[key] for key in ("automationId", "repositoryId", "runId")})
    print(json.dumps([submit(queue, args.action, run) for run in selected], indent=2))


if __name__ == "__main__":
    main()
