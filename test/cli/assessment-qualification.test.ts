import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli } from "../../src/cli/main.ts";
import { hashCanonicalValue, sha256Digest } from "../../src/contracts/canonical.ts";
import { MonolithStore } from "../../src/monolith/index.ts";

const now = "2026-12-21T12:00:00.000Z";
const scope = {
  schemaVersion: "assessment-qualification-scope-v1", qualificationId: "owner-control-review", operatorIdentity: "operator-a",
  ownerIdentity: "asset-owner", stopContactIdentity: "incident-contact", environment: "authorized-staging", kind: "blue-teaming", objectiveId: "detect-coverage-review", method: "offline-control-evidence-v1",
  authorization: { referenceId: "approved-roE", documentDigest: sha256Digest("authorization document"), approvedBy: "asset-owner",
    validFrom: "2026-12-21T11:00:00.000Z", validUntil: "2026-12-21T13:00:00.000Z" },
  assetIds: ["service-a"], excludedAssetIds: ["service-b"],
  artifacts: [{ artifactId: "telemetry-a", assetId: "service-a", contentHash: sha256Digest("export"), byteLength: 128, kind: "control-telemetry" }],
  dataHandling: { classification: "declared-sanitized", providerDelivery: "none", retainUntil: "2026-12-21T14:00:00.000Z" },
  limits: { artifacts: 2, bytes: 1024 },
};

async function cli(args: string[], at = now) {
  let stdout = "", stderr = "";
  let providerCalls = 0;
  const result = await runCli(["engagement", ...args], { stdout: text => { stdout += text; }, stderr: text => { stderr += text; } }, {
    now: () => at, transport: async () => { providerCalls++; throw new Error("Unexpected qualification provider request."); },
  });
  expect(providerCalls).toBe(0);
  return { ...result, stdout, stderr };
}

test("qualification preview has an exact scope digest and never opens a database or authorizes execution", async () => {
  const dir = mkdtempSync(join(tmpdir(), "odyssey-preflight-"));
  const path = join(dir, "scope.json"), db = join(dir, "test.sqlite");
  try {
    writeFileSync(path, JSON.stringify(scope));
    const result = await cli(["preflight", "--scope-file", path, "--db", db]);
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ scopeDigest: hashCanonicalValue(scope), scope, executionAuthorized: false, status: "preflight-valid" });
    expect(existsSync(db)).toBe(false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("recording requires the reviewed digest and explicit operator attestation, with durable status and no runnable mission", async () => {
  const dir = mkdtempSync(join(tmpdir(), "odyssey-scope-record-"));
  const path = join(dir, "scope.json"), db = join(dir, "test.sqlite");
  const digest = hashCanonicalValue(scope);
  const base = ["qualify", "--scope-file", path, "--db", db];
  const statusArgs = ["qualification-status", "--qualification", scope.qualificationId, "--db", db];
  try {
    writeFileSync(path, JSON.stringify(scope));
    const args = [...base, "--scope-digest", digest, "--operator", scope.operatorIdentity, "--confirm-scope"];
    for (const invalid of [base, [...base, "--scope-digest", digest, "--operator", "other", "--confirm-scope"], [...base, "--scope-digest", sha256Digest("wrong"), "--operator", scope.operatorIdentity, "--confirm-scope"]]) {
      expect((await cli(invalid)).exitCode).toBe(1);
      expect(existsSync(db)).toBe(false);
    }
    const result = await cli(args);
    expect(result.exitCode).toBe(0);
    const recorded = JSON.parse(result.stdout);
    expect(recorded).toMatchObject({ scope, scopeDigest: digest, status: "recorded", executionAuthorized: false, recordedAt: now, recordedBy: scope.operatorIdentity, revocation: null });
    expect(recorded.receiptDigest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(JSON.parse((await cli(statusArgs)).stdout)).toEqual(recorded);
    expect(JSON.parse((await cli(args, "2026-12-21T12:15:00.000Z")).stdout)).toEqual(recorded);
    const store = new MonolithStore({ dbPath: db });
    try { expect(store.listMissions()).toEqual([]); } finally { store.close(); }
    const changed = { ...scope, limits: { artifacts: 1, bytes: 1024 } };
    writeFileSync(path, JSON.stringify(changed));
    expect((await cli([...base, "--scope-digest", hashCanonicalValue(changed), "--operator", scope.operatorIdentity, "--confirm-scope"])).exitCode).toBe(1);
    expect(JSON.parse((await cli(statusArgs)).stdout)).toEqual(recorded);
    expect(JSON.parse((await cli(statusArgs, scope.authorization.validUntil)).stdout).status).toBe("expired");
    expect((await cli(["advance", "--mission", scope.qualificationId, "--engagement", scope.qualificationId, "--db", db])).exitCode).toBe(1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("scope revocation binds the exact receipt and operator and survives reopen", async () => {
  const dir = mkdtempSync(join(tmpdir(), "odyssey-scope-revoke-"));
  const path = join(dir, "scope.json"), db = join(dir, "test.sqlite");
  const digest = hashCanonicalValue(scope), at = "2026-12-21T12:30:00.000Z";
  const register = ["qualify", "--scope-file", path, "--db", db, "--scope-digest", digest, "--operator", scope.operatorIdentity, "--confirm-scope"];
  const statusArgs = ["qualification-status", "--qualification", scope.qualificationId, "--db", db];
  const revoke = ["revoke-qualification", "--qualification", scope.qualificationId, "--db", db];
  try {
    writeFileSync(path, JSON.stringify(scope));
    const registered = await cli(register);
    expect(registered.exitCode).toBe(0);
    const recorded = JSON.parse(registered.stdout);
    expect((await cli([...revoke, "--receipt-digest", recorded.receiptDigest, "--operator", "other"], at)).exitCode).toBe(1);
    expect((await cli([...revoke, "--receipt-digest", sha256Digest("wrong"), "--operator", scope.operatorIdentity], at)).exitCode).toBe(1);
    expect(JSON.parse((await cli(statusArgs, at)).stdout).status).toBe("recorded");
    const result = await cli([...revoke, "--receipt-digest", recorded.receiptDigest, "--operator", scope.operatorIdentity], at);
    expect(result.exitCode).toBe(0);
    const revoked = JSON.parse(result.stdout);
    expect(revoked).toMatchObject({ scopeDigest: digest, receiptDigest: recorded.receiptDigest, status: "revoked", executionAuthorized: false,
      revocation: { receiptDigest: recorded.receiptDigest, revokedAt: at, revokedBy: scope.operatorIdentity } });
    expect(JSON.parse((await cli(statusArgs, "2026-12-21T12:40:00.000Z")).stdout)).toEqual(revoked);
    expect((await cli(register, "2026-12-21T12:40:00.000Z")).exitCode).toBe(1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("the scope preflight rejects malformed or unsafe metadata and separates all execution options", async () => {
  const dir = mkdtempSync(join(tmpdir(), "odyssey-preflight-deny-"));
  const path = join(dir, "scope.json"), db = join(dir, "test.sqlite");
  try {
    const invalid = [
      { ...scope, method: "unreviewed-active-scan" },
      { ...scope, kind: "red-teaming" },
      { ...scope, objectiveId: "" },
      { ...scope, target: "https://example.invalid" },
      { ...scope, assetIds: ["service-b"] },
      { ...scope, assetIds: ["service-a", "service-a"] },
      { ...scope, artifacts: [{ ...scope.artifacts[0], assetId: "service-b" }] },
      { ...scope, artifacts: [scope.artifacts[0], scope.artifacts[0]] },
      { ...scope, dataHandling: { ...scope.dataHandling, providerDelivery: "hosted" } },
      { ...scope, dataHandling: { ...scope.dataHandling, retainUntil: "2026-12-21T11:30:00.000Z" } },
      { ...scope, authorization: { ...scope.authorization, validUntil: "2026-12-21T12:00:00.000Z" } },
      { ...scope, limits: { artifacts: 2, bytes: 127 } },
      { ...scope, artifacts: [{ ...scope.artifacts[0], path: "/tmp/unreviewed" }] },
    ];
    for (const manifest of invalid) {
      writeFileSync(path, JSON.stringify(manifest));
      expect((await cli(["preflight", "--scope-file", path, "--db", db])).exitCode).toBe(1);
      expect(existsSync(db)).toBe(false);
    }
    writeFileSync(path, '{"qualificationId":"duplicate",' + JSON.stringify(scope).slice(1));
    expect((await cli(["preflight", "--scope-file", path, "--db", db])).stderr).toContain("Duplicate JSON field");
    writeFileSync(path, " ".repeat(64 * 1024 + 1));
    expect((await cli(["preflight", "--scope-file", path, "--db", db])).exitCode).toBe(1);
    writeFileSync(path, JSON.stringify(scope));
    const link = join(dir, "link.json"); symlinkSync(path, link);
    expect((await cli(["preflight", "--scope-file", link, "--db", db])).exitCode).toBe(1);
    expect((await cli(["preflight", "--scope-file", path, "--db", db, "--local-model", "model"])).exitCode).toBe(1);
    expect((await cli(["create", "--mission", scope.qualificationId, "--operator", scope.operatorIdentity, "--confirm-lab", "--scope-file", path, "--db", db])).exitCode).toBe(1);
    expect(existsSync(db)).toBe(false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});


test("qualification storage refuses a changed scope or forged execution authority and detects revocation digest drift", async () => {
  const dir = mkdtempSync(join(tmpdir(), "odyssey-scope-integrity-"));
  const path = join(dir, "scope.json"), db = join(dir, "test.sqlite");
  const register = ["qualify", "--scope-file", path, "--db", db, "--scope-digest", hashCanonicalValue(scope), "--operator", scope.operatorIdentity, "--confirm-scope"];
  const statusArgs = ["qualification-status", "--qualification", scope.qualificationId, "--db", db];
  try {
    writeFileSync(path, JSON.stringify(scope));
    const registered = await cli(register);
    expect(registered.exitCode).toBe(0);
    const approved = JSON.parse(registered.stdout);
    const raw = new Database(db);
    try {
      const existing = raw.query<{ payload: string }>("SELECT payload FROM assessment_qualification_receipts WHERE qualification_id=?").get(scope.qualificationId)!.payload;
      raw.run("UPDATE assessment_qualification_receipts SET payload=? WHERE qualification_id=?", JSON.stringify({ ...JSON.parse(existing), executionAuthorized: true }), scope.qualificationId);
      expect((await cli(statusArgs)).exitCode).toBe(1);
      raw.run("UPDATE assessment_qualification_receipts SET payload=? WHERE qualification_id=?", JSON.stringify({ ...JSON.parse(existing), scope: { ...scope, assetIds: ["service-a", "foreign-asset"] } }), scope.qualificationId);
      expect((await cli(statusArgs)).exitCode).toBe(1);
      raw.run("UPDATE assessment_qualification_receipts SET payload=? WHERE qualification_id=?", existing, scope.qualificationId);
      expect((await cli(statusArgs)).exitCode).toBe(0);
      const revoked = await cli(["revoke-qualification", "--qualification", scope.qualificationId, "--db", db, "--receipt-digest", approved.receiptDigest, "--operator", scope.operatorIdentity]);
      expect(revoked.exitCode).toBe(0);
      raw.run("UPDATE assessment_qualification_revocations SET digest=? WHERE qualification_id=?", sha256Digest("forged"), scope.qualificationId);
      expect((await cli(statusArgs)).exitCode).toBe(1);
    } finally { raw.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("owned lab planning pins an explicit minimized local route and acquisition spec without granting execution", async () => {
  const dir = mkdtempSync(join(tmpdir(), "odyssey-lab-preflight-"));
  const path = join(dir, "scope.json");
  try {
    const lab = { ...scope, environment: "authorized-lab", dataHandling: { ...scope.dataHandling, classification: "controlled-synthetic", providerDelivery: "minimized-local-reviewed", acquisition: "owned-lab-read-only" }, artifacts: [{ ...scope.artifacts[0]!, labSpecDigest: sha256Digest("owned laboratory spec") }] };
    writeFileSync(path, JSON.stringify(lab));
    const preview = await cli(["preflight", "--scope-file", path]);
    expect(preview.exitCode).toBe(0);
    expect(JSON.parse(preview.stdout)).toMatchObject({ scope: lab, scopeDigest: hashCanonicalValue(lab), executionAuthorized: false });
    for (const invalid of [{ ...lab, environment: "authorized-staging" }, { ...lab, dataHandling: { ...lab.dataHandling, classification: "declared-sanitized" } }, { ...lab, artifacts: scope.artifacts }, { ...scope, dataHandling: { ...scope.dataHandling, providerDelivery: "minimized-local-reviewed" } }]) {
      writeFileSync(path, JSON.stringify(invalid));
      expect((await cli(["preflight", "--scope-file", path])).exitCode).toBe(1);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
