import { describe, expect, test } from "bun:test";
import {
  ChandraSupervisor,
  KNOWLEDGE_SYNC_CAPABILITY,
  KNOWLEDGE_SYNC_DATA_CLASS,
  M1_PROVIDER_INFERENCE_CAPABILITY,
  MCP_INFORMATIONAL_CAPABILITY,
  MCP_INFORMATIONAL_DATA_CLASS,
  createDefaultM0Policy,
  createKnowledgeSyncPolicy,
  createM1ProviderPolicy,
  type EngagementPolicy,
} from "../../src/chandra/index.ts";

describe("CHANDRA knowledge synchronization egress (M3.2B-3)", () => {
  const now = "2026-12-15T12:00:00.000Z";
  const missionId = "knowledge-sync";
  const host = "packages.example";
  const revision = "a".repeat(40);
  const packageUrl = `https://${host}/skill.remote-notes/${revision}/manifest.json`;

  const capability = (supervisor: ChandraSupervisor) =>
    supervisor.authorizeCapability({ missionId, runId: null, capability: KNOWLEDGE_SYNC_CAPABILITY, now });

  const egress = (supervisor: ChandraSupervisor, endpoint: string, options: { capability?: string; dataClass?: string; missionId?: string } = {}) =>
    supervisor.authorizeProviderEgress({
      missionId: options.missionId ?? missionId,
      runId: null,
      endpoint,
      dataClass: (options.dataClass ?? KNOWLEDGE_SYNC_DATA_CLASS) as never,
      model: "",
      now,
      ...(options.capability === undefined ? {} : { capability: options.capability }),
    });

  test("the default M0 policy grants neither the capability nor package egress", () => {
    const supervisor = new ChandraSupervisor(createDefaultM0Policy({ missionId, allowedFixtureRoots: [] }));
    const decision = capability(supervisor);
    expect(decision.allowed).toBe(false);
    expect(decision.reasonCode).toBe("unknown-or-unauthorized-capability");
    const denied = egress(supervisor, packageUrl, { capability: KNOWLEDGE_SYNC_CAPABILITY });
    expect(denied.allowed).toBe(false);
    expect(denied.reasonCode).toBe("unknown-or-unauthorized-capability");
  });

  test("createKnowledgeSyncPolicy authorizes exactly the pinned host for pinned package requests", () => {
    const policy = createKnowledgeSyncPolicy({ missionId, allowedHosts: [host] });
    const supervisor = new ChandraSupervisor(policy);

    expect(capability(supervisor).allowed).toBe(true);
    const allowed = egress(supervisor, packageUrl, { capability: KNOWLEDGE_SYNC_CAPABILITY });
    expect(allowed.allowed).toBe(true);
    expect(allowed.host).toBe(host);
    expect(allowed.reasonCode).toBe("provider-egress-authorized");
    expect(allowed.audit.category).toBe("egress");
    expect(allowed.audit.action).toBe(`egress:${KNOWLEDGE_SYNC_CAPABILITY}`);

    // Exact host only: other hosts, plain HTTP, embedded credentials and other missions stay denied.
    expect(egress(supervisor, `https://other.example/x/manifest.json`, { capability: KNOWLEDGE_SYNC_CAPABILITY }).reasonCode).toBe("egress-host-not-allowed");
    expect(egress(supervisor, `https://${host}.evil.example/x`, { capability: KNOWLEDGE_SYNC_CAPABILITY }).reasonCode).toBe("egress-host-not-allowed");
    expect(egress(supervisor, `http://${host}/x/manifest.json`, { capability: KNOWLEDGE_SYNC_CAPABILITY }).reasonCode).toBe("egress-insecure-scheme-denied");
    expect(egress(supervisor, `https://user:secret@${host}/x`, { capability: KNOWLEDGE_SYNC_CAPABILITY }).reasonCode).toBe("egress-credentials-in-url-denied");
    expect(egress(supervisor, packageUrl, { capability: KNOWLEDGE_SYNC_CAPABILITY, missionId: "other-mission" }).reasonCode).toBe("mission-scope-mismatch");
    // Only the package-request data class is admitted for this capability.
    expect(egress(supervisor, packageUrl, { capability: KNOWLEDGE_SYNC_CAPABILITY, dataClass: "synthetic-evidence" }).reasonCode).toBe(
      "egress-data-class-not-allowed",
    );
  });

  test("the synchronization policy grants no model-provider, MCP, network or installation capability", () => {
    const policy = createKnowledgeSyncPolicy({ missionId, allowedHosts: [host] });
    const supervisor = new ChandraSupervisor(policy);

    expect(supervisor.authorizeCapability({ missionId, runId: null, capability: M1_PROVIDER_INFERENCE_CAPABILITY, now }).allowed).toBe(false);
    expect(supervisor.authorizeCapability({ missionId, runId: null, capability: MCP_INFORMATIONAL_CAPABILITY, now }).allowed).toBe(false);
    expect(egress(supervisor, `https://${host}/v1/chat/completions`).reasonCode).toBe("unknown-or-unauthorized-capability");
    expect(egress(supervisor, `https://${host}/mcp`, { capability: MCP_INFORMATIONAL_CAPABILITY, dataClass: MCP_INFORMATIONAL_DATA_CLASS }).reasonCode).toBe(
      "unknown-or-unauthorized-capability",
    );
    for (const forbidden of ["network.fetch", "package.install", "shell.exec", "subprocess.exec", "exploit.exec", "credential.collect"]) {
      expect(policy.forbiddenCapabilities).toContain(forbidden);
      expect(supervisor.authorizeCapability({ missionId, runId: null, capability: forbidden, now }).allowed).toBe(false);
      expect(egress(supervisor, packageUrl, { capability: forbidden }).reasonCode).toBe("capability-forbidden");
    }
    expect(policy.providerEgress?.optIn).toBe(false);
    expect(policy.informationalEgress).toBeUndefined();
  });

  test("provider and informational MCP egress policies never authorize package synchronization, nor the reverse", () => {
    const m1 = createM1ProviderPolicy({
      missionId,
      allowedFixtureRoots: [],
      allowedProviderHosts: [host],
      allowedDataClasses: ["synthetic-evidence", "operator-conversation", KNOWLEDGE_SYNC_DATA_CLASS],
    });
    const m1WithCapability: EngagementPolicy = { ...m1, allowedCapabilities: [...m1.allowedCapabilities, KNOWLEDGE_SYNC_CAPABILITY] };
    const providerSupervisor = new ChandraSupervisor(m1WithCapability);
    // The same host is allowed for the model provider, yet the synchronization capability has no opt-in of its own.
    expect(egress(providerSupervisor, packageUrl, { capability: KNOWLEDGE_SYNC_CAPABILITY }).reasonCode).toBe("provider-egress-not-opted-in");

    const informational: EngagementPolicy = {
      ...m1WithCapability,
      allowedCapabilities: [...m1WithCapability.allowedCapabilities, MCP_INFORMATIONAL_CAPABILITY],
      informationalEgress: { optIn: true, allowedHosts: [host], allowedDataClasses: [MCP_INFORMATIONAL_DATA_CLASS] },
    };
    const informationalSupervisor = new ChandraSupervisor(informational);
    expect(egress(informationalSupervisor, packageUrl, { capability: MCP_INFORMATIONAL_CAPABILITY, dataClass: MCP_INFORMATIONAL_DATA_CLASS }).allowed).toBe(true);
    expect(egress(informationalSupervisor, packageUrl, { capability: KNOWLEDGE_SYNC_CAPABILITY }).reasonCode).toBe("provider-egress-not-opted-in");

    const syncPolicy = createKnowledgeSyncPolicy({ missionId, allowedHosts: [host] });
    const syncSupervisor = new ChandraSupervisor(syncPolicy);
    const withProviderCapability: EngagementPolicy = {
      ...syncPolicy,
      allowedCapabilities: [...syncPolicy.allowedCapabilities, M1_PROVIDER_INFERENCE_CAPABILITY],
    };
    const mixedSupervisor = new ChandraSupervisor(withProviderCapability);
    // A pinned package host never becomes a model-provider host.
    expect(egress(mixedSupervisor, packageUrl).reasonCode).toBe("provider-egress-not-opted-in");
    expect(syncPolicy.knowledgeSyncEgress?.allowedDataClasses).toEqual([KNOWLEDGE_SYNC_DATA_CLASS]);
  });
});
