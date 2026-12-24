import { describe, expect, test } from "bun:test";
import { ChandraSupervisor, createDefaultM0Policy, createFieldWebPolicy, FIELD_WEB_DATA_CLASS, authorizeAssessmentAction } from "../../src/chandra/index.ts";
import { fieldDepthMethods, fieldScopeEntries, parseFieldWebScope } from "../../src/contracts/field-web.ts";
import { parseAssessmentPlan, parseEngagementRevision } from "../../src/contracts/engagement.ts";

const now = "2026-12-22T12:00:00.000Z";
const scope = parseFieldWebScope({ origins: ["https://example.com", "http://10.0.0.5:8080"], excludePaths: ["/logout"], respectRobots: true, allowPrivateAddresses: true });
const entries = fieldScopeEntries(scope);
const engagementInput = {
  schemaVersion: "engagement-v1", missionId: "m1", engagementId: "eng-1", revision: 1, previousDigest: null, recordedAt: now, operatorIdentity: "operator-a",
  kind: "penetration-testing", objective: "Map the external surface of the authorized targets.", authorization: { reference: "written-authorization-1", validFrom: now, validUntil: "2026-12-23T12:00:00.000Z" },
  profile: "field-web", fixtures: entries, allowedCapabilities: ["web.fetch", "web.inspect"], automation: "phase",
  limits: { actions: 40, bytes: 20 * 1024 * 1024, steps: 20, wallMs: 3600000 }, providerData: "local-only", fieldScope: scope, localModel: "qwen2.5:7b-instruct-q4_K_M",
};
const engagement = parseEngagementRevision(engagementInput);
const plan = parseAssessmentPlan({
  schemaVersion: "assessment-plan-v1", missionId: "m1", engagementId: "eng-1", engagementDigest: engagement.digest, planId: "plan-1", revision: 1, previousDigest: null, recordedAt: now,
  phases: [{ phaseId: "surface", objective: "Map the surface", fixtureIds: ["scope-0", "scope-1"], capabilities: ["web.fetch", "web.inspect"], maxActions: 20 }],
});
const action = (parameters: Record<string, unknown>, capabilityId: "web.fetch" | "web.inspect" = "web.fetch", extra: Record<string, unknown> = {}) => ({
  actionId: "a1", missionId: "m1", runId: "run-1", engagementDigest: engagement.digest, planDigest: plan.digest, phaseId: "surface", actorRole: "hal", actorId: "hal",
  capabilityVersion: "1", rationale: "Read the start page.", capabilityId, parameters, ...extra,
});
const fieldSupervisor = () => new ChandraSupervisor(createFieldWebPolicy({ missionId: "m1", targetHosts: ["example.com", "10.0.0.5:8080"], allowedSchemes: ["https", "http"], allowPrivateAddresses: true }));

describe("field web policy", () => {
  test("grants target fetches for exact hosts, admits a shell command as a whole and keeps the other prohibitions", () => {
    const policy = createFieldWebPolicy({ missionId: "m1", targetHosts: ["example.com", "10.0.0.5:8080"] });
    expect(policy.allowedCapabilities).toEqual(["fixture.read", "persistence.local", "network.fetch"]);
    // A survey's shell command cannot be admitted selectively, so the capabilities a command implies are not
    // forbidden in a field policy (ADR 0093); scanning, credential collection and the two opt-in routes stay so.
    expect(policy.forbiddenCapabilities).toEqual(["advisory.fetch", "inventory.live", "network.scan", "credential.collect"]);
    expect(policy.forbiddenCapabilities).not.toContain("exploit.exec");
    expect(policy.forbiddenCapabilities).not.toContain("network.fetch");
    expect(policy.targetEgress).toEqual({ optIn: true, allowedHosts: ["example.com", "10.0.0.5:8080"], allowedSchemes: ["https"] });
    expect(policy.providerEgress?.optIn).toBe(false);
    const local = createFieldWebPolicy({ missionId: "m1", targetHosts: ["example.com"], providerHosts: ["127.0.0.1:11434"], extraCapabilities: ["sal.review"] });
    expect(local.allowedCapabilities).toEqual(["fixture.read", "persistence.local", "network.fetch", "provider.inference", "sal.review"]);
    expect(local.providerEgress).toEqual({ optIn: true, allowedHosts: ["127.0.0.1:11434"], allowedDataClasses: ["synthetic-evidence", FIELD_WEB_DATA_CLASS] });
    expect(createDefaultM0Policy({ missionId: "m1", allowedFixtureRoots: [] }).forbiddenCapabilities).toContain("network.fetch");
  });

  test("refuses target entries that are not exact hosts", () => {
    for (const hosts of [["*.example.com"], ["Example.com"], ["example.com/path"], ["example.com@"], [""], ["https://example.com"], []]) {
      expect(() => createFieldWebPolicy({ missionId: "m1", targetHosts: hosts })).toThrow();
    }
  });
});

describe("target egress authorization", () => {
  test("allows GET and HEAD to the exact authorized origin", () => {
    const supervisor = fieldSupervisor();
    const allowed = supervisor.authorizeTargetEgress({ missionId: "m1", runId: "run-1", endpoint: "https://example.com/pages/1?x=2", method: "GET", pinnedAddress: "93.184.216.34", now });
    expect(allowed.allowed).toBe(true);
    expect(allowed.canonicalEndpoint).toBe("https://example.com/pages/1?x=2");
    expect(allowed.audit.action).toBe("egress:network.fetch");
    expect(allowed.audit.metadata.pinnedAddress).toBe("93.184.216.34");
    expect(supervisor.authorizeTargetEgress({ missionId: "m1", runId: "run-1", endpoint: "http://10.0.0.5:8080/", method: "HEAD", pinnedAddress: "10.0.0.5", now }).allowed).toBe(true);
    expect(supervisor.authorizeTargetEgress({ missionId: "m1", runId: "run-1", endpoint: "https://example.com/", method: "GET", tlsHandshake: true, pinnedAddress: "93.184.216.34", now }).allowed).toBe(true);
  });

  test("refuses missing, private, mapped link-local and mismatched literal pins", () => {
    const supervisor = new ChandraSupervisor(createFieldWebPolicy({ missionId: "m1", targetHosts: ["example.com", "93.184.216.34"] }));
    for (const pinnedAddress of [undefined, "127.0.0.1", "::ffff:a9fe:a9fe", "not-an-address"]) {
      expect(supervisor.authorizeTargetEgress({ missionId: "m1", runId: "run-1", endpoint: "https://example.com/", method: "GET", ...(pinnedAddress === undefined ? {} : { pinnedAddress }), now }).reasonCode).toBe("target-address-pin-denied");
    }
    expect(supervisor.authorizeTargetEgress({ missionId: "m1", runId: "run-1", endpoint: "https://93.184.216.34/", method: "GET", pinnedAddress: "93.184.216.35", now }).allowed).toBe(false);
  });

  test("denies everything outside the exact host, port, scheme and method set", () => {
    const supervisor = fieldSupervisor();
    const deny = (endpoint: string, method = "GET", reasonCode: string) =>
      expect(supervisor.authorizeTargetEgress({ missionId: "m1", runId: "run-1", endpoint, method, now })).toMatchObject({ allowed: false, reasonCode });
    deny("https://www.example.com/", "GET", "target-host-not-allowed");
    deny("https://example.com:8443/", "GET", "target-host-not-allowed");
    deny("https://example.com/", "POST", "target-method-denied");
    deny("https://user:pw@example.com/", "GET", "target-credentials-in-url-denied");
    deny("ftp://example.com/", "GET", "target-scheme-denied");
    deny("not a url", "GET", "invalid-egress-endpoint");
    expect(supervisor.authorizeTargetEgress({ missionId: "m1", runId: "run-1", endpoint: "https://example.com/other", method: "GET", tlsHandshake: true, now }).reasonCode).toBe("target-handshake-scope-denied");
    expect(supervisor.authorizeTargetEgress({ missionId: "other", runId: "run-1", endpoint: "https://example.com/", method: "GET", now }).reasonCode).toBe("mission-scope-mismatch");
    const offline = new ChandraSupervisor(createDefaultM0Policy({ missionId: "m1", allowedFixtureRoots: [] }));
    expect(offline.authorizeTargetEgress({ missionId: "m1", runId: "run-1", endpoint: "https://example.com/", method: "GET", now }).reasonCode).toBe("capability-forbidden");
  });

  test("a method beyond GET and HEAD passes only when the scope's depth permits it", () => {
    const supervisorFor = (allowedMethods?: readonly string[]) =>
      new ChandraSupervisor(createFieldWebPolicy({ missionId: "m1", targetHosts: ["example.com"], ...(allowedMethods ? { allowedMethods } : {}) }));
    const request = { missionId: "m1", runId: "run-1", endpoint: "https://example.com/login", pinnedAddress: "93.184.216.34", now };
    // No methods named: the policy stays read-only.
    expect(supervisorFor().authorizeTargetEgress({ ...request, method: "POST" }).reasonCode).toBe("target-method-denied");
    expect(supervisorFor().authorizeTargetEgress({ ...request, method: "HEAD" }).allowed).toBe(true);
    const active = supervisorFor(fieldDepthMethods("active"));
    expect(active.authorizeTargetEgress({ ...request, method: "POST" })).toMatchObject({ allowed: true, audit: { action: "egress:network.fetch" } });
    expect(active.authorizeTargetEgress({ ...request, method: "DELETE" }).reasonCode).toBe("target-method-denied");
    // Full permits every method, and only inside the exact host.
    const full = supervisorFor(fieldDepthMethods("full"));
    expect(full.authorizeTargetEgress({ ...request, method: "DELETE" }).allowed).toBe(true);
    expect(full.authorizeTargetEgress({ ...request, endpoint: "https://other.example/login", method: "DELETE" }).reasonCode).toBe("target-host-not-allowed");
    expect(() => createFieldWebPolicy({ missionId: "m1", targetHosts: ["example.com"], allowedMethods: ["get"] })).toThrow("Invalid target method");
  });
});

describe("target-derived data reaches only a model endpoint the policy authorizes", () => {
  test("derived target evidence reaches the model endpoint the policy authorizes; other endpoints may not", () => {
    const local = new ChandraSupervisor(createFieldWebPolicy({ missionId: "m1", targetHosts: ["example.com"], providerHosts: ["127.0.0.1:11434"] }));
    expect(local.authorizeProviderEgress({ missionId: "m1", runId: "run-1", endpoint: "http://127.0.0.1:11434/v1/chat/completions", dataClass: FIELD_WEB_DATA_CLASS, model: "local", now }).allowed).toBe(true);
    const remote = new ChandraSupervisor(createFieldWebPolicy({ missionId: "m1", targetHosts: ["example.com"], providerHosts: ["api.example.com"], allowedSchemes: ["https"] }));
    const decision = remote.authorizeProviderEgress({ missionId: "m1", runId: "run-1", endpoint: "https://api.example.com/v1/chat/completions", dataClass: FIELD_WEB_DATA_CLASS, model: "remote", now });
    expect(decision.allowed).toBe(true);
    const other = remote.authorizeProviderEgress({ missionId: "m1", runId: "run-1", endpoint: "https://other.example.com/v1/chat/completions", dataClass: FIELD_WEB_DATA_CLASS, model: "remote", now });
    expect(other.allowed).toBe(false);
    expect(decision.reasonCode).toBe("provider-egress-authorized");
    expect(remote.authorizeProviderEgress({ missionId: "m1", runId: "run-1", endpoint: "https://api.example.com/v1/chat/completions", dataClass: "non-synthetic-evidence", model: "remote", now }).reasonCode).toBe("egress-sensitive-data-denied");
    const noProvider = fieldSupervisor();
    expect(noProvider.authorizeProviderEgress({ missionId: "m1", runId: "run-1", endpoint: "http://127.0.0.1:11434/v1/chat/completions", dataClass: FIELD_WEB_DATA_CLASS, model: "local", now }).reasonCode).toBe("unknown-or-unauthorized-capability");
  });
});

describe("field web action authorization", () => {
  const authorize = (supervisor: ChandraSupervisor, a: ReturnType<typeof action>, revision = engagement) => authorizeAssessmentAction({
    supervisor, engagement: revision, plan, action: a as never, actor: { role: "hal", id: "hal" }, now,
  });

  test("authorizes a pinned in-scope read-only action", () => {
    const decision = authorize(fieldSupervisor(), action({ ...entries[0], path: "/", method: "GET" }));
    expect(decision.allowed).toBe(true);
    expect(decision.reasonCode).toBe("assessment-scope-authorized");
    expect(decision.audit.action).toBe("assessment:web.fetch");
    expect(authorize(fieldSupervisor(), action({ ...entries[1], path: "/", method: "GET" }, "web.inspect")).allowed).toBe(true);
  });

  test("denies excluded paths, foreign pins and wrong shapes", () => {
    const supervisor = fieldSupervisor();
    expect(authorize(supervisor, action({ ...entries[0], path: "/logout", method: "GET" })).reasonCode).toBe("assessment-web-scope-denied");
    expect(authorize(supervisor, action({ ...entries[0], contentHash: "sha256:" + "0".repeat(64), path: "/", method: "GET" })).reasonCode).toBe("assessment-web-scope-denied");
    expect(authorize(supervisor, action({ ...entries[0], path: "/deep", method: "GET" }, "web.inspect")).reasonCode).toBe("assessment-web-scope-denied");
    const restricted = parseAssessmentPlan({ ...plan, phases: [{ phaseId: "surface", objective: "Map", fixtureIds: ["scope-0"], capabilities: ["web.fetch"], maxActions: 5 }], digest: undefined });
    expect(authorizeAssessmentAction({ supervisor, engagement, plan: restricted, action: action({ ...entries[0], path: "/", method: "GET" }, "web.inspect", { planDigest: restricted.digest }) as never, actor: { role: "hal", id: "hal" }, now }).reasonCode).toBe("assessment-action-outside-envelope");
    expect(authorizeAssessmentAction({ supervisor, engagement, plan, action: action({ ...entries[0], path: "/", method: "GET" }, "web.inspect", { planDigest: "sha256:" + "0".repeat(64) }) as never, actor: { role: "hal", id: "hal" }, now }).reasonCode).toBe("assessment-pin-mismatch");
  });

  test("checks exclusions against the actual URL path before granting either method", () => {
    const supervisor = fieldSupervisor();
    for (const path of ["/logout?next=1", "/public/../logout", "/public/%2e%2e/logout", "/%6cogout", "/%256cogout", "/public%2flogout", "/public%5clogout"]) {
      for (const method of ["GET", "HEAD"]) {
        expect(authorize(supervisor, action({ ...entries[0], path, method })).allowed).toBe(false);
      }
    }
    expect(authorize(supervisor, action({ ...entries[0], path: "/catalog?ref=logout", method: "GET" })).allowed).toBe(true);
    expect(authorize(supervisor, action({ ...entries[0], path: "/catalog%20entry", method: "GET" })).allowed).toBe(true);
  });

  test("field parameters are denied under any other profile and without the capability", () => {
    const supervisor = fieldSupervisor();
    const otherProfile = { ...engagement, profile: "laboratory-fixture" as const };
    expect(authorize(supervisor, action({ ...entries[0], path: "/", method: "GET" }), otherProfile as never).reasonCode).toBe("assessment-web-scope-denied");
    const offline = new ChandraSupervisor(createDefaultM0Policy({ missionId: "m1", allowedFixtureRoots: [] }));
    expect(authorize(offline, action({ ...entries[0], path: "/", method: "GET" })).reasonCode).toBe("capability-forbidden");
  });
});
