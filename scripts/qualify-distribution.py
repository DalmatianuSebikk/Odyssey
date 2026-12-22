"""Rehearse two signed releases on this host using only disposable synthetic records."""

import argparse
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import time

DIST = Path(__file__).with_name("distribute-odyssey.py").resolve()


def call(*args, json_output=True, negative=False):
    result = subprocess.run(args, capture_output=True, timeout=120)
    if negative:
        if result.returncode == 0:
            raise RuntimeError("Unexpected acceptance of a negative control.")
        return
    if result.returncode:
        raise RuntimeError(result.stderr.decode(errors="replace")[-512:])
    return json.loads(result.stdout) if json_output else result.stdout


def dist(*args, **kwargs):
    return call(sys.executable, "-B", DIST, *args, **kwargs)


def populated_team(root, old):
    """Prepare a separate, signed synthetic case on a team-capable prior release."""
    launcher = old / "odyssey"
    folder = "signed-check"
    data = root / "team-fixture.json"
    members = []
    for role in ["author", "reviewer", "recipient", "curator", "auditor", "source"]:
        members.append({"id": role, "role": role, **call(launcher, "team", "keygen", root / ("check-" + role))})
    signer = members.pop()
    del signer["role"]
    data.write_text(json.dumps({"tenant": "fixture", "missionId": "history", "members": members,
                                "signers": [signer], "retainUntil": "2099-01-01T00:00:00.000Z"}))
    enrollment = call(launcher, "team", "init", old / ".odyssey" / folder, data)
    snapshot = None

    def send(prefix, actor, operation, payload, negative=False):
        nonlocal snapshot
        data.write_text(json.dumps({"policy": enrollment["policy"], "actor": actor, "operation": operation,
                                    "snapshotId": snapshot, "payload": payload}))
        packet = call(prefix / "odyssey", "team", "sign", root / ("check-" + actor), data)
        data.write_text(json.dumps(packet))
        response = call(prefix / "odyssey", "team", "submit", prefix / ".odyssey" / folder, data, negative=negative)
        if not negative:
            snapshot = response["receipt"]["snapshotId"]
            return response["data"]

    def pin(name, fmt, row):
        # The fixture has ASCII keys, no floats and no non-ASCII text.
        manifest = {"missionId": enrollment["missionId"], "signer": "source", "id": name, "version": "1.0.0",
                    "domain": "cve-research-applicability", "interfaceVersion": "1.0.0", "dependencies": [],
                    "format": fmt, "data": json.dumps([row])}
        data.write_text(json.dumps(manifest, sort_keys=True, separators=(",", ":")))
        signature = call("bun", "--no-env-file", "-e", """
            import {createPrivateKey, sign} from 'node:crypto';
            const key=createPrivateKey({key:await Bun.file(process.argv[1]).bytes(),format:"der",type:"pkcs8"});
            console.log(JSON.stringify(sign(null,await Bun.file(process.argv[2]).bytes(),key).toString("base64")));
        """, root / "check-source", data)
        envelope = json.dumps({"manifest": manifest, "signature": signature})
        digest = send(old, "curator", "package", {"action": "import", "reason": "fixture", "envelope": envelope})["digest"]
        for action in ["approve", "pin"]:
            send(old, "curator", "package", {"action": action, "digest": digest, "reason": "fixture"})
        return digest

    send(old, "author", "queue", {})
    at = "2025-01-01T00:00:00.000Z"
    event = pin("events", "event-v1", {"id": "test", "at": at, "actor": {"type": "user", "id": "u"},
                                       "subject": {"type": "host", "id": "h"}, "relation": "observed"})
    finding = pin("records", "json-v2", {"id": "item", "summary": "Local record", "tool": "review", "asset": "a",
                                          "toolVersion": "1", "severity": "low", "observation": "detected", "observedAt": at})
    row = send(old, "author", "queue", {})["findingSources"][0]
    case = {"caseId": "record", "reason": "fixture"}
    details = {"track": "assurance", "scope": "local", "owner": "recipient", "reviewer": "reviewer",
               "uncertainty": "limited", "limitations": "synthetic", "evidence": [], "timeline": {"digest": event},
               "finding": {"digest": finding, "rowId": row["rowId"], "stage": "open", "remediation": ""},
               "fields": {"report": "local", "inventory": "fixture", "remediation": "review", "regression": "check"},
               "delivery": {"scope": "Demo", "executive": "Synthetic", "impact": "Limited", "analysis": "Observed",
                            "action": "Review", "limits": "Local"}}
    send(old, "author", "case", {**case, "action": "open", "data": details})
    preview = send(old, "reviewer", "inspect", case)["row"]["client"]
    approved = send(old, "reviewer", "case", {**case, "action": "approve", "reviewed": True,
                                              "clientDigest": preview["digest"], "disposition": "retain"})
    share = {"caseId": "record", "eventId": approved["eventId"], "format": "clientMarkdown", "reviewed": True}
    edition = send(old, "recipient", "share", share)
    send(old, "curator", "package", {"action": "revoke", "digest": event, "reason": "correction"})
    history = send(old, "auditor", "audit", {})["receipts"]
    consumed = root / "consumed.json"
    consumed.write_bytes(data.read_bytes())

    def verify(prefix):
        call(prefix / "odyssey", "team", "submit", prefix / ".odyssey" / folder, consumed, negative=True)
        receipts = send(prefix, "auditor", "audit", {})["receipts"]
        current = send(prefix, "reviewer", "inspect", case)["row"]
        if (receipts[:len(history)] != history or current["head"]["eventId"] != approved["eventId"] or
                current["head"]["archive"]["clientMarkdown"] != edition["content"] or
                not current["stale"] or not current["hold"] or current["timeline"] is not None):
            raise RuntimeError("Signed records, reviewed edition or revocation lost during recovery.")
        send(prefix, "recipient", "share", share, negative=True)

    return verify


def qualify(args, root):
    platform = dist("platform")
    old, new, backup = root / "old", root / "new", root / "backup.tar"
    def options(release, serial):
        return ["--release", release, "--publisher", args.publisher, "--minimum", str(serial)]
    prior = dist("verify", *options(args.prior, 1))
    first = options(args.prior, prior["serial"])
    second = options(args.release, args.minimum)
    candidate = dist("verify", *second)
    if candidate["serial"] <= prior["serial"] or candidate["archive"] == prior["archive"]:
        raise RuntimeError("Use a distinct later signed build.")
    dist("verify", *options(args.prior, candidate["serial"]), negative=True)
    start = time.monotonic()
    dist("install", *first, "--prefix", old)
    installed = time.monotonic()
    fixture = "distribution-check"
    call(old / "odyssey", "run", "--mission", fixture, "--domain", "cve-research-applicability",
         "--fixture-dir", "fixtures/m0-cve/case-01-affected", json_output=False)
    (old / ".odyssey" / "note").write_bytes(b"synthetic")
    check_team = populated_team(root, old) if args.populated_team else None
    copied = time.monotonic()
    snapshot = dist("backup", *first, "--prefix", old, "--output", backup, "--confirm-stopped")
    saved = time.monotonic()
    dist("install", *second, "--prefix", new, "--backup", backup, "--backup-digest", "invalid", negative=True)
    if new.exists():
        raise RuntimeError("Invalid backup published.")
    began = time.monotonic()
    result = dist("install", *second, "--prefix", new, "--backup", backup,
                  "--backup-digest", snapshot["backupDigest"])
    restored = time.monotonic()
    for prefix in (old, new):
        missions = call(prefix / "odyssey", "missions", "--json")["missions"]
        if not any(row["mission"]["missionId"] == fixture for row in missions) or (
                prefix / ".odyssey" / "note").read_bytes() != b"synthetic":
            raise RuntimeError("Runtime did not survive upgrade and rollback check.")
    benchmark = call(new / "odyssey", "engagement", "offline-benchmark", "--json")
    if not benchmark["controlledTargetsMet"] or benchmark["classification"] != "controlled-synthetic":
        raise RuntimeError("Installed offline benchmark did not meet its controlled targets.")
    if check_team:
        check_team(new)
    # Authenticate a fresh team queue through the installed launcher.
    launcher = new / "odyssey"
    people = []
    for role in ["author", "reviewer", "recipient", "curator", "source"]:
        people.append({"id": role, "role": role, **call(launcher, "team", "keygen", root / role)})
    source = people.pop()
    del source["role"]
    policy = {"tenant": "fixture", "missionId": "signed", "members": people, "signers": [source],
              "retainUntil": "2099-01-01T00:00:00.000Z"}
    data = root / "request.json"
    data.write_text(json.dumps(policy))
    scope = call(launcher, "team", "init", new / ".odyssey" / "workspace", data)["policy"]
    data.write_text(json.dumps({"policy": scope, "actor": "author", "operation": "queue", "payload": {}}))
    data.write_text(json.dumps(call(launcher, "team", "sign", root / "author", data)))
    if call(launcher, "team", "submit", new / ".odyssey" / "workspace", data)["data"]["cases"] != []:
        raise RuntimeError("Unexpected team records.")
    call(launcher, "team", "submit", new / ".odyssey" / "workspace", data, negative=True)
    recovery = root / "recovery"
    team_backup = root / "team.tar"
    team_snapshot = dist("backup", *second, "--prefix", new, "--output", team_backup, "--confirm-stopped")
    dist("install", *second, "--prefix", recovery, "--backup", team_backup,
         "--backup-digest", team_snapshot["backupDigest"])
    restored_launcher = recovery / "odyssey"
    workspace = recovery / ".odyssey" / "workspace"
    # Used nonces survive recovery. A newly authorized packet still works.
    call(restored_launcher, "team", "submit", workspace, data, negative=True)
    data.write_text(json.dumps({"policy": scope, "actor": "reviewer", "operation": "context", "payload": {}}))
    data.write_text(json.dumps(call(restored_launcher, "team", "sign", root / "reviewer", data)))
    if "preview" not in call(restored_launcher, "team", "submit", workspace, data)["data"]:
        raise RuntimeError("Missing authenticated mission preview after recovery.")
    if check_team:
        check_team(recovery)
    return {**platform, "populatedTeamVerified": bool(check_team), "recoveredTeamContext": True, "qualification": "local-synthetic-only", "prior": prior["archive"],
            "candidate": candidate["archive"], "health": result["doctor"], "warnings": result["warnings"], "runtimePreserved": True,
            "originalReadable": True, "signedQueue": True, "rollbackAndTamperRejected": True,
            "offlineBenchmark": True, "ms": {"installPrior": round(1000*(installed-start)),
            "backup": round(1000*(saved-copied)), "restoreAndUpgrade": round(1000*(restored-began))}}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--populated-team", action="store_true", help="Exercise a populated team on two team-capable releases.")
    parser.add_argument("--prior", type=Path, required=True)
    parser.add_argument("--release", type=Path, required=True)
    parser.add_argument("--publisher", required=True)
    parser.add_argument("--minimum", type=int, required=True)
    with tempfile.TemporaryDirectory(prefix="odyssey-platform-") as temp:
        print(json.dumps(qualify(parser.parse_args(), Path(temp).resolve()), indent=2))
