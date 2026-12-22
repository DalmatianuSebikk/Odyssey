import { describe, expect, test } from "bun:test";
import { sha256Digest } from "../../src/contracts/canonical.ts";
import { ASSESSMENT_ACCOUNT_IDENTITY, ASSESSMENT_ACCOUNT_METHOD, ASSESSMENT_ACCOUNT_SERVICE,
  accountReadScopeDigest, parseAccountReadEvidence, parseAccountReadParameters, parseAssessmentAccountGrant,
  type AccountReadEvidence, type AccountReadScope, type AssessmentAccountGrant } from "../../src/contracts/assessment-session.ts";
import type { Keyring } from "../../src/cli/keyring.ts";
import { accountBrokerAvailable, accountCredentialReference, executeAccountRead, recoverAccountCredential } from "../../src/execution/session-broker.ts";

const fixed = "2026-12-21T12:00:00.000Z";
function grant(variant: AssessmentAccountGrant["variant"] = "initial", validFrom = "2026-12-21T11:00:00.000Z", validUntil = "2026-12-21T13:00:00.000Z") {
  return parseAssessmentAccountGrant({ schemaVersion: "assessment-account-grant-v1", serviceId: ASSESSMENT_ACCOUNT_SERVICE,
    method: ASSESSMENT_ACCOUNT_METHOD, identityId: ASSESSMENT_ACCOUNT_IDENTITY, variant, validFrom, validUntil });
}
function params(g = grant(), context: "anonymous" | "reader" = "reader") {
  return { serviceId: ASSESSMENT_ACCOUNT_SERVICE, method: ASSESSMENT_ACCOUNT_METHOD, context, grantDigest: g.digest };
}
function scope(actionId = "action-account-read"): AccountReadScope {
  return { missionId: "mission-account", engagementId: "laboratory", engagementDigest: sha256Digest("engagement"),
    planDigest: sha256Digest("plan"), runId: "run-account", actionId };
}
function memoryVault() {
  const entries = new Map<string, string>();
  const writes: { id: string; value: string }[] = [];
  const removals: string[] = [];
  const vault: Keyring = {
    async prompt() { throw new Error("Synthetic tests must never prompt for real secrets."); },
    async get(id) { return entries.get(id) ?? null; },
    async set(id, value) { entries.set(id, value); writes.push({ id, value }); },
    async remove(id) { entries.delete(id); removals.push(id); },
  };
  return { vault, entries, writes, removals };
}

const readerReceipt: AccountReadEvidence = {
  schemaVersion: "assessment-account-read-v1", serviceId: ASSESSMENT_ACCOUNT_SERVICE, method: ASSESSMENT_ACCOUNT_METHOD,
  context: "reader", identityId: ASSESSMENT_ACCOUNT_IDENTITY, grantDigest: grant().digest, scopeDigest: accountReadScopeDigest(scope()),
  sessionRef: "session-0123456789abcdef0123456789abcdef", sessionExpiresAt: "2026-12-21T12:00:15.000Z",
  outcome: "observed", status: 200, protectedControlVisible: true, requests: { login: 1, read: 1, logout: 1 },
  sessionCleanup: "verified", vaultCleanup: "verified",
};

describe("assessment account scope, receipt and credential boundary", () => {
  test("pins fixed synthetic method, role, variant and time; rejects authority and digest drift", () => {
    const g = grant();
    expect(parseAssessmentAccountGrant(g)).toEqual(g);
    expect(grant("remediated").digest).not.toBe(g.digest);
    expect(parseAccountReadParameters(params())).toEqual(params());
    for (const patch of [{ identityId: "foreign-account" }, { serviceId: "other" }, { method: "write" },
      { path: "/outside" }, { credential: "user-secret" }, { variant: "remediated" }, { validUntil: fixed }]) {
      expect(() => parseAssessmentAccountGrant({ ...g, ...patch })).toThrow();
    }
    expect(() => grant("initial", fixed, fixed)).toThrow();
    for (const patch of [{ path: "http://example.invalid/" }, { origin: "remote" }, { headers: {} }, { identityId: "lab-reader" },
      { context: "administrator" }, { method: "write" }, { variant: "initial" }]) {
      expect(() => parseAccountReadParameters({ ...params(), ...patch })).toThrow();
    }
    expect(accountReadScopeDigest(scope("second-action"))).not.toBe(accountReadScopeDigest(scope()));
    expect(accountReadScopeDigest({ ...scope(), runId: "other-run" })).not.toBe(accountReadScopeDigest(scope()));
    expect(accountCredentialReference(scope())).not.toBe(accountCredentialReference(scope("second-action")));
  });

  test("closed evidence shape denies fabricated or incomplete session observations", () => {
    expect(parseAccountReadEvidence(readerReceipt)).toEqual(readerReceipt);
    for (const patch of [{ token: "leak" }, { stdout: "credential" }, { url: "http://external" }, { identityId: "foreign" },
      { context: "anonymous" }, { status: 201 }, { protectedControlVisible: null }, { vaultCleanup: "unknown" }, { sessionCleanup: "unknown" },
      { sessionRef: "raw-token" }, { sessionExpiresAt: null }, { requests: { login: 0, read: 1, logout: 1 } }, { outcome: "denied" }]) {
      expect(() => parseAccountReadEvidence({ ...readerReceipt, ...patch })).toThrow();
    }
    const anonymous = { ...readerReceipt, context: "anonymous", identityId: null, sessionRef: null, sessionExpiresAt: null,
      requests: { login: 0, read: 1, logout: 0 }, sessionCleanup: "not-required", vaultCleanup: "not-required" };
    expect(parseAccountReadEvidence(anonymous)).toEqual(anonymous);
    expect(() => parseAccountReadEvidence({ ...anonymous, identityId: "lab-reader" })).toThrow();
    expect(() => parseAccountReadEvidence({ ...anonymous, requests: { login: 1, read: 1, logout: 0 } })).toThrow();
  });

  test("rejects expired, revoked or mismatched dispatch and pre-abort before vault or HTTP", async () => {
    const g = grant(), { vault, entries, writes } = memoryVault(), options = { vault, now: () => fixed };
    const revoked = await executeAccountRead(g, params(g), scope(), () => false, undefined, options);
    expect(revoked).toMatchObject({ outcome: "denied", status: null, requests: { login: 0, read: 0, logout: 0 }, vaultCleanup: "not-required" });
    const expired = await executeAccountRead(g, params(g), scope(), () => true, undefined, { vault, now: () => g.validUntil });
    expect(expired.outcome).toBe("expired");
    const foreign = await executeAccountRead(g, params(grant("remediated")), scope(), () => true, undefined, options);
    expect(foreign.outcome).toBe("denied");
    const signal = new AbortController(); signal.abort();
    const cancelled = await executeAccountRead(g, params(g), scope(), () => true, signal.signal, options);
    expect(cancelled.outcome).toBe("cancelled");
    expect(entries.size).toBe(0); expect(writes.length).toBe(0);
    for (const item of [revoked, expired, foreign, cancelled]) {
      expect(parseAccountReadEvidence(item)).toEqual(item);
      expect(item.requests).toEqual({ login: 0, read: 0, logout: 0 });
      expect(item.protectedControlVisible).toBeNull();
    }
  });

  test("does not overwrite stale exact-reservation credential; recovery touches only its reference", async () => {
    const g = grant(), { vault, entries, writes, removals } = memoryVault();
    const stale = accountCredentialReference(scope()), other = accountCredentialReference(scope("different-action"));
    entries.set(stale, "orphaned-synthetic-secret"); entries.set(other, "different-reservation");
    const denied = await executeAccountRead(g, params(g), scope(), () => true, undefined, { vault, now: () => fixed });
    expect(denied.outcome).toBe("denied"); expect(denied.vaultCleanup).toBe("unknown");
    expect(denied.requests).toEqual({ login: 0, read: 0, logout: 0 });
    expect(writes.length).toBe(0); expect(removals.length).toBe(0);
    expect(entries.get(stale)).toBe("orphaned-synthetic-secret");
    expect(await recoverAccountCredential(scope(), vault)).toBe(true);
    expect(entries.get(stale)).toBeUndefined(); expect(entries.get(other)).toBe("different-reservation");
    expect(removals).toEqual([stale]);
    expect(JSON.stringify(denied)).not.toContain("orphaned-synthetic-secret");
  });

  test("cleanup compensates for uncertain vault write without leaking secret or attempting login", async () => {
    const g = grant(), mem = memoryVault(), original = mem.vault.set.bind(mem.vault);
    mem.vault.set = async (id, value) => { await original(id, value); throw new Error(`private failure ${value}`); };
    const result = await executeAccountRead(g, params(g), scope(), () => true, undefined, { vault: mem.vault, now: () => fixed });
    expect(result).toMatchObject({ outcome: "unavailable", requests: { login: 0, read: 0, logout: 0 }, vaultCleanup: "verified" });
    expect(mem.entries.size).toBe(0); expect(mem.writes.length).toBe(1);
    expect(JSON.stringify(result)).not.toContain(mem.writes[0]!.value);
    expect(JSON.stringify(result)).not.toContain("private failure");
  });

  test("active reservation excludes simultaneous dispatch and exact-key recovery", async () => {
    const g = grant(), mem = memoryVault();
    let release!: () => void, entered!: () => void, current = true;
    const waiting = new Promise<void>(resolve => { release = resolve; });
    const ready = new Promise<void>(resolve => { entered = resolve; });
    const get = mem.vault.get.bind(mem.vault);
    mem.vault.get = async id => { entered(); await waiting; return get(id); };
    const first = executeAccountRead(g, params(g), scope(), () => current, undefined, { vault: mem.vault, now: () => fixed });
    await ready;
    const second = await executeAccountRead(g, params(g), scope(), () => true, undefined, { vault: mem.vault, now: () => fixed });
    expect(second.outcome).toBe("unavailable");
    expect(await recoverAccountCredential(scope(), mem.vault)).toBe(false);
    current = false; release();
    expect((await first).outcome).toBe("denied"); expect(mem.writes.length).toBe(0);
  });
});

// Loopback listener qualification is opt-in in the restricted development
// environment, following the original owned web laboratory fixture tests.
if (process.env.ODYSSEY_VERIFY_ACCOUNT_LAB === "1") {
  test("real owned anonymous and authenticated HTTP observations across controlled remediation, verified logout and vault absence", async () => {
    for (const variant of ["initial", "remediated"] as const) {
      const g = grant(variant), mem = memoryVault(), options = { vault: mem.vault, now: () => fixed };
      const anonymous = await executeAccountRead(g, params(g, "anonymous"), scope(`anonymous-${variant}`), () => true, undefined, options);
      expect(anonymous).toMatchObject({ context: "anonymous", identityId: null, outcome: "observed", status: 200,
        protectedControlVisible: variant === "initial", requests: { login: 0, read: 1, logout: 0 }, sessionCleanup: "not-required", vaultCleanup: "not-required" });
      expect(mem.writes.length).toBe(0);
      const readerScope = scope(`reader-${variant}`);
      const reader = await executeAccountRead(g, params(g), readerScope, () => true, undefined, options);
      expect(reader).toMatchObject({ context: "reader", identityId: "lab-reader", outcome: "observed", status: 200, protectedControlVisible: true,
        requests: { login: 1, read: 1, logout: 1 }, sessionCleanup: "verified", vaultCleanup: "verified" });
      expect(reader.sessionRef).toMatch(/^session-[a-f0-9]{32}$/);
      expect(reader.sessionExpiresAt).toBe("2026-12-21T12:00:15.000Z");
      expect(reader.scopeDigest).not.toBe(anonymous.scopeDigest);
      expect(mem.entries.size).toBe(0); expect(mem.writes.length).toBe(1); expect(mem.removals).toEqual([accountCredentialReference(readerScope)]);
      expect(JSON.stringify(reader)).not.toContain(mem.writes[0]!.value);
      expect(JSON.stringify(reader)).not.toContain(accountCredentialReference(readerScope));
    }
  });

  for (const reason of ["denied", "expired", "cancelled"] as const) {
    test(`actual reader response becomes incomplete after ${reason} during cleanup`, async () => {
      const g = grant(), mem = memoryVault();
      let at = fixed, allowed = true;
      const abort = new AbortController();
      const original = mem.vault.remove.bind(mem.vault);
      mem.vault.remove = async id => {
        await original(id);
        if (reason === "denied") allowed = false;
        else if (reason === "expired") at = g.validUntil;
        else abort.abort();
      };
      const result = await executeAccountRead(g, params(g), scope(`resolve-${reason}`), () => allowed, abort.signal, { vault: mem.vault, now: () => at });
      expect(result).toMatchObject({ outcome: reason, status: null, protectedControlVisible: null,
        requests: { login: 1, read: 1, logout: 1 }, sessionCleanup: "verified", vaultCleanup: "verified" });
      expect(mem.entries.size).toBe(0);
      expect(JSON.stringify(result)).not.toContain(mem.writes[0]!.value);
    });
  }

  test("refuses a result when synthetic vault removal cannot be established", async () => {
    const g = grant(), mem = memoryVault(), s = scope("vault-cleanup-failed"), remove = mem.vault.remove.bind(mem.vault);
    mem.vault.remove = async () => { throw new Error("vault inaccessible"); };
    const result = await executeAccountRead(g, params(g), s, () => true, undefined, { vault: mem.vault, now: () => fixed });
    expect(result).toMatchObject({ outcome: "unavailable", status: null, protectedControlVisible: null,
      requests: { login: 1, read: 1, logout: 1 }, sessionCleanup: "verified", vaultCleanup: "unknown" });
    mem.vault.remove = remove;
    expect(await recoverAccountCredential(s, mem.vault)).toBe(true);
    expect(mem.entries.size).toBe(0);
  });

  if (accountBrokerAvailable() && process.env.ODYSSEY_VERIFY_ACCOUNT_NATIVE_VAULT === "1") {
    test("actual native isolated assessment vault ready, roundtrip and cleanup", async () => {
      const g = grant(), s = scope(`native-${Date.now()}`);
      try {
        const result = await executeAccountRead(g, params(g), s, () => true, undefined, { now: () => fixed });
        expect(result).toMatchObject({ outcome: "observed", sessionCleanup: "verified", vaultCleanup: "verified",
          requests: { login: 1, read: 1, logout: 1 } });
      } finally { expect(await recoverAccountCredential(s)).toBe(true); }
    });
  }
}
