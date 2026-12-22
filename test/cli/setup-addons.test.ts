/**
 * M3.2B-2 repeatable installation, extension catalogue and knowledge/MCP wiring
 * through the CLI, in-process. Offline: the informational MCP server is the
 * in-process synthetic fixture injected through `mcpFetchImpl` (the test
 * network tripwire stays armed).
 */

import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli, type CliRuntimeDeps, type CliExecutionResult } from "../../src/cli/main.ts";
import { buildExtension, defaultReferenceFiles, syntheticSource } from "../helpers/extensions.ts";
import { createFixtureMcpFetch } from "../../src/mcp/index.ts";
import type { McpServerLifecycle } from "../../src/mcp/lifecycle.ts";
import { MonolithStore } from "../../src/monolith/index.ts";

const FIXTURE_ROOT = resolveRepo("fixtures");
const UNGUARDED = resolveRepo("fixtures/m2-code-review/case-01-unguarded");
const CYBERMES = "mcp-server.cybermes";
const FIXTURE_SERVER = "mcp-server.odyssey-informational-fixture";

function resolveRepo(relative: string): string {
  return join(process.cwd(), relative);
}

interface Captured {
  readonly result: CliExecutionResult;
  readonly stdout: string;
  readonly stderr: string;
}

async function cli(args: readonly string[], deps?: CliRuntimeDeps): Promise<Captured> {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const result = await runCli(
    args,
    {
      stdout: (text) => stdout.push(text),
      stderr: (text) => stderr.push(text),
      writeRaw: (text) => stdout.push(text),
    },
    deps,
  );
  return { result, stdout: stdout.join("\n"), stderr: stderr.join("\n") };
}

function parseJson<T>(text: string): T {
  const start = text.indexOf("{");
  if (start < 0) throw new Error(`no JSON object in CLI output: ${text.slice(0, 200)}`);
  return JSON.parse(text.slice(start)) as T;
}

interface SetupReport {
  readonly runtime: { readonly compatible: boolean; readonly interfaceVersion: string; readonly bunVersion: string };
  readonly database: { readonly created: boolean; readonly path: string };
  readonly mathRegistry: { readonly domains: number; readonly heuristics: number; readonly mathPrimitives: number; readonly statisticalOperations: number };
  readonly knowledgeCatalogue: {
    /** Extension ids installed (or already present) by this invocation. */
    readonly installed: readonly string[];
    readonly alreadyInstalled: readonly string[];
    readonly enabled: readonly string[];
    readonly failed: readonly unknown[];
    readonly availableApproved: number;
    readonly operatorSupplied: readonly { readonly extensionId: string; readonly state: string }[];
  };
  readonly providerConfig: { readonly present: boolean };
  readonly informationalMcp: { readonly enabledBySetup: boolean };
  readonly offline: boolean;
  readonly changed: boolean;
}

interface DoctorReport {
  readonly status: "ok" | "warning" | "failed";
  readonly checks: readonly { readonly name: string; readonly status: "ok" | "warning" | "failed"; readonly detail: string }[];
}

describe("odyssey setup / doctor", () => {
  test("clean install creates the runtime directory, installs approved built-ins disabled and is idempotent", async () => {
    const runtimeDir = mkdtempSync(join(tmpdir(), "odyssey-setup-clean-"));
    try {
      const first = await cli(["setup", "--runtime-dir", runtimeDir, "--json"]);
      expect(first.stderr).toBe("");
      expect(first.result.exitCode).toBe(0);
      const report = parseJson<SetupReport>(first.stdout);
      expect(report.offline).toBe(true);
      expect(report.changed).toBe(true);
      expect(report.runtime.compatible).toBe(true);
      expect(report.database.created).toBe(true);
      expect(report.database.path).toBe(join(runtimeDir, "odyssey-v7.sqlite"));
      expect(report.mathRegistry).toEqual({ domains: 3, heuristics: 7, mathPrimitives: 14, statisticalOperations: 13 });
      expect(report.knowledgeCatalogue.installed).toHaveLength(22);
      expect(report.knowledgeCatalogue.alreadyInstalled).toHaveLength(0);
      expect(report.knowledgeCatalogue.enabled).toHaveLength(0);
      expect(report.knowledgeCatalogue.failed).toEqual([]);
      expect(report.knowledgeCatalogue.availableApproved).toBe(22);
      expect(report.informationalMcp.enabledBySetup).toBe(false);
      expect(report.providerConfig.present).toBe(false);
      expect(existsSync(report.database.path)).toBe(true);

      // Nothing is silently activated: every lock entry is disabled.
      const store = new MonolithStore({ dbPath: report.database.path });
      const installed = store.listExtensions();
      expect(installed).toHaveLength(22);
      expect(installed.every((entry) => entry.activation === "disabled")).toBe(true);
      expect(installed.every((entry) => entry.compatibility.status === "compatible")).toBe(true);
      expect(installed.some((entry) => entry.extensionId === CYBERMES)).toBe(false);
      const eventsBefore = store.listExtensionEvents().length;
      store.close();

      // Second run: nothing changes, the database is reused, every entry is re-verified.
      const second = await cli(["setup", "--runtime-dir", runtimeDir, "--json"]);
      expect(second.result.exitCode).toBe(0);
      const again = parseJson<SetupReport>(second.stdout);
      expect(again.changed).toBe(false);
      expect(again.database.created).toBe(false);
      expect(again.knowledgeCatalogue.installed).toHaveLength(0);
      expect(again.knowledgeCatalogue.alreadyInstalled).toHaveLength(22);

      const reopened = new MonolithStore({ dbPath: report.database.path });
      const events = reopened.listExtensionEvents(200);
      expect(events.length).toBe(eventsBefore + 22);
      expect(events.filter((event) => event.action === "verify" && event.reasonCode === "reverified")).toHaveLength(22);
      expect(reopened.listExtensions().every((entry) => entry.activation === "disabled")).toBe(true);
      reopened.close();
    } finally {
      rmSync(runtimeDir, { recursive: true, force: true });
    }
  });

  test("setup preserves an existing provider configuration and web settings byte for byte", async () => {
    const runtimeDir = mkdtempSync(join(tmpdir(), "odyssey-setup-preserve-"));
    try {
      const halPath = join(runtimeDir, "hal.json");
      const settingsPath = join(runtimeDir, "odyssey-web-settings.json");
      const halBytes = '{"selection":{"mode":"synthetic-mock"},"note":"operator written"}\n';
      const settingsBytes = '{"theme":"hal-dark","operatorNote":"keep me"}\n';
      writeFileSync(halPath, halBytes);
      writeFileSync(settingsPath, settingsBytes);

      const result = await cli(["setup", "--runtime-dir", runtimeDir, "--json"]);
      expect(result.result.exitCode).toBe(0);
      expect(parseJson<SetupReport>(result.stdout).providerConfig.present).toBe(true);
      expect(readFileSync(halPath, "utf8")).toBe(halBytes);
      expect(readFileSync(settingsPath, "utf8")).toBe(settingsBytes);

      // An operator mission database is never overwritten: a mission written before setup survives.
      const store = new MonolithStore({ dbPath: join(runtimeDir, "odyssey-v7.sqlite") });
      const missionId = "cli-preserved-mission";
      store.createMission({ missionId, title: "Preserved", objective: "survive setup", createdAt: "2026-12-15T00:00:00.000Z", updatedAt: "2026-12-15T00:00:00.000Z" });
      store.close();
      const third = await cli(["setup", "--runtime-dir", runtimeDir, "--json"]);
      expect(third.result.exitCode).toBe(0);
      const after = new MonolithStore({ dbPath: join(runtimeDir, "odyssey-v7.sqlite") });
      expect(after.getMission(missionId)?.objective).toBe("survive setup");
      after.close();
    } finally {
      rmSync(runtimeDir, { recursive: true, force: true });
    }
  });

  test("--enable-knowledge activates only reviewed knowledge; doctor reports what is and is not available", async () => {
    const runtimeDir = mkdtempSync(join(tmpdir(), "odyssey-setup-enable-"));
    try {
      const enabled = await cli(["setup", "--runtime-dir", runtimeDir, "--enable-knowledge", "--json"]);
      expect(enabled.result.exitCode).toBe(0);
      const report = parseJson<SetupReport>(enabled.stdout);
      // Native and assessment packs, the web assessment and defensive web baseline packs, 11 skills and the reviewed
      // pack; plugin and MCP server stay disabled.
      expect(report.knowledgeCatalogue.enabled).toHaveLength(20);

      const store = new MonolithStore({ dbPath: join(runtimeDir, "odyssey-v7.sqlite") });
      const entries = store.listExtensions();
      expect(entries.filter((entry) => entry.activation === "enabled").map((entry) => entry.extensionId).sort()).toEqual(
        entries
          .filter((entry) => entry.type === "skill" || entry.type === "knowledge-pack")
          .map((entry) => entry.extensionId)
          .sort(),
      );
      expect(entries.find((entry) => entry.extensionId === FIXTURE_SERVER)?.activation).toBe("disabled");
      expect(entries.find((entry) => entry.extensionId === "plugin.ae35-knowledge-selection")?.activation).toBe("disabled");
      store.close();

      const doctor = await cli(["doctor", "--db", join(runtimeDir, "odyssey-v7.sqlite"), "--json"]);
      expect(doctor.result.exitCode).toBe(0);
      const diagnosis = parseJson<DoctorReport>(doctor.stdout);
      expect(diagnosis.status).toBe("ok");
      expect(diagnosis.checks.every((check) => check.status !== "failed")).toBe(true);
      expect(diagnosis.checks.find((check) => check.name.toLowerCase().includes("mcp"))?.status).toBe("ok");
      // An absent optional provider profile is reported, but never degrades the verdict or leaks a host.
      expect(diagnosis.checks.find((check) => check.name.includes("provider"))?.status).toBe("warning");
      expect(doctor.stdout).not.toContain("api.z.ai");
    } finally {
      rmSync(runtimeDir, { recursive: true, force: true });
    }
  });

  test("doctor without a database warns and never creates one", async () => {
    const runtimeDir = mkdtempSync(join(tmpdir(), "odyssey-doctor-empty-"));
    try {
      const dbPath = join(runtimeDir, "missing", "odyssey.sqlite");
      const doctor = await cli(["doctor", "--db", dbPath, "--json"]);
      expect(doctor.result.exitCode).toBe(0);
      const diagnosis = parseJson<DoctorReport>(doctor.stdout);
      expect(diagnosis.status).toBe("warning");
      expect(diagnosis.checks.find((check) => check.name.toLowerCase().includes("database"))?.status).toBe("warning");
      expect(existsSync(dbPath)).toBe(false);
    } finally {
      rmSync(runtimeDir, { recursive: true, force: true });
    }
  });

  test("operator-supplied packages are never installed or approved by setup, and doctor reports them by review state", async () => {
    const runtimeDir = mkdtempSync(join(tmpdir(), "odyssey-operator-setup-"));
    try {
      // The manifest declares itself approved: that declaration must count for nothing.
      buildExtension(runtimeDir, join("extensions", "skill.operator-local"), {
        extensionId: "skill.operator-local",
        type: "skill",
        files: defaultReferenceFiles("operator"),
        manifest: { source: syntheticSource({ kind: "operator", repository: "operator/local-notes" }) },
      });
      const dbPath = join(runtimeDir, "odyssey-v7.sqlite");
      const setup = await cli(["setup", "--runtime-dir", runtimeDir, "--enable-knowledge", "--json"]);
      expect(setup.result.exitCode).toBe(0);
      const report = parseJson<SetupReport>(setup.stdout);
      expect(report.knowledgeCatalogue.installed).not.toContain("skill.operator-local");
      expect(report.knowledgeCatalogue.enabled).not.toContain("skill.operator-local");
      expect(report.knowledgeCatalogue.operatorSupplied).toEqual([{ extensionId: "skill.operator-local", state: "not installed" }]);
      // A second run changes nothing: operator content stays where the operator left it.
      const again = await cli(["setup", "--runtime-dir", runtimeDir, "--enable-knowledge", "--json"]);
      expect(again.result.exitCode).toBe(0);
      expect(parseJson<SetupReport>(again.stdout).changed).toBe(false);

      const installed = await cli(["addons", "install", "skill.operator-local", "--db", dbPath, "--json"]);
      expect(installed.result.exitCode).toBe(0);
      const pending = parseJson<SetupReport>((await cli(["setup", "--runtime-dir", runtimeDir, "--json"])).stdout);
      expect(pending.knowledgeCatalogue.operatorSupplied).toEqual([{ extensionId: "skill.operator-local", state: "pending" }]);
      expect(pending.knowledgeCatalogue.enabled).not.toContain("skill.operator-local");

      const doctor = await cli(["doctor", "--db", dbPath, "--json"]);
      const diagnosis = parseJson<DoctorReport>(doctor.stdout);
      const operator = diagnosis.checks.find((check) => check.name === "operator content");
      expect(operator?.status).toBe("warning");
      expect(operator?.detail).toContain("skill.operator-local: pending, review pending (operator-declared-pending)");
      // A package awaiting review is not an installation failure.
      expect(diagnosis.checks.find((check) => check.name === "extensions")?.status).toBe("warning");
      expect(diagnosis.checks.find((check) => check.name === "extensions")?.detail).toContain("1 awaiting or carrying a review decision");
    } finally {
      rmSync(runtimeDir, { recursive: true, force: true });
    }
  });
});

describe("odyssey addons / skills / plugins / mcp / knowledge", () => {
  test("reference group activation is explicit and excludes plugins and servers", async () => {
    const { runtimeDir, dbPath } = await installedRuntime("pack-selection");
    try {
      const id = "knowledge-pack.reviewed-defensive-security";
      const activate = (target: string) => cli(["addons", "enable", target, "--db", dbPath, "--with-dependencies"]);
      expect((await activate(FIXTURE_SERVER)).result.exitCode).toBe(1);
      expect((await cli(["addons", "enable", id, "--db", dbPath])).stderr).toContain("--with-dependencies");
      expect((await activate(id)).result.exitCode).toBe(0);
      const store = new MonolithStore({dbPath});
      try {
        const enabled = store.listExtensions().filter((entry) => entry.activation === "enabled");
        expect(enabled.filter((entry) => entry.type === "skill")).toHaveLength(11);
        expect(enabled).toHaveLength(12);
        expect(store.getExtension(FIXTURE_SERVER)?.activation).toBe("disabled");
      } finally { store.close(); }
    } finally { rmSync(runtimeDir, { recursive: true, force: true }); }
  });

  async function installedRuntime(label: string): Promise<{ runtimeDir: string; dbPath: string }> {
    const runtimeDir = mkdtempSync(join(tmpdir(), `odyssey-addons-${label}-`));
    const dbPath = join(runtimeDir, "odyssey-v7.sqlite");
    const setup = await cli(["setup", "--runtime-dir", runtimeDir, "--json"]);
    if (setup.result.exitCode !== 0) throw new Error(`setup failed: ${setup.stderr}`);
    return { runtimeDir, dbPath };
  }

  test("list, inspect, enable, verify, disable and remove are audited; read-only commands never create a database", async () => {
    const { runtimeDir, dbPath } = await installedRuntime("lifecycle");
    try {
      const readOnly = await cli(["addons", "list", "--db", join(runtimeDir, "absent.sqlite")]);
      expect(readOnly.result.exitCode).toBe(0);
      expect(existsSync(join(runtimeDir, "absent.sqlite"))).toBe(false);
      expect(readOnly.stdout).toContain("skill.trailofbits-fp-check");
      expect(readOnly.stdout).toContain(CYBERMES);

      const listed = parseJson<{ installed: readonly { extensionId: string; activation: string }[]; available: readonly { extensionId: string; installed: boolean }[]; reviewedExcluded: readonly { extensionId: string }[] }>(
        (await cli(["addons", "list", "--db", dbPath, "--json"])).stdout,
      );
      expect(listed.installed).toHaveLength(22);
      expect(listed.available.map((item) => item.extensionId)).toContain("plugin.ae35-knowledge-selection");
      expect(listed.reviewedExcluded.map((item) => item.extensionId)).toEqual([CYBERMES]);

      const inspected = parseJson<{ extensionId: string; available: { manifest: { type: string } } | null; installed: { type: string } | null; excluded: unknown }>(
        (await cli(["addons", "inspect", "skill.owasp-security-terminology", "--db", dbPath, "--json"])).stdout,
      );
      expect(inspected.extensionId).toBe("skill.owasp-security-terminology");
      expect(inspected.installed?.type).toBe("skill");
      expect(inspected.available?.manifest.type).toBe("skill");
      expect(inspected.excluded).toBeNull();

      const enable = await cli(["addons", "enable", "skill.owasp-security-terminology", "--db", dbPath, "--json"]);
      expect(enable.result.exitCode).toBe(0);
      const verified = await cli(["addons", "verify", "--all", "--db", dbPath, "--json"]);
      expect(verified.result.exitCode).toBe(0);
      expect(verified.stdout).toContain('"compatible"');
      const disable = await cli(["addons", "disable", "skill.owasp-security-terminology", "--db", dbPath, "--json"]);
      expect(disable.result.exitCode).toBe(0);

      const store = new MonolithStore({ dbPath });
      const events = store.listExtensionEvents(400);
      for (const action of ["enable", "verify", "disable"] as const) {
        expect(events.some((event) => event.action === action && event.extensionId === "skill.owasp-security-terminology" && event.decision === "allow")).toBe(true);
      }
      store.close();
    } finally {
      rmSync(runtimeDir, { recursive: true, force: true });
    }
  });

  test("reviewed-and-excluded sources are refused with the recorded reason; type-specific installers enforce the type", async () => {
    const { runtimeDir, dbPath } = await installedRuntime("refusals");
    try {
      const refused = await cli(["mcp", "install", CYBERMES, "--db", dbPath, "--json"]);
      expect(refused.result.exitCode).toBe(1);
      // JSON mode reports the refusal on stdout as a structured error; text mode writes it to stderr.
      expect(`${refused.stdout}\n${refused.stderr}`).toContain("review-excluded");
      expect(`${refused.stdout}\n${refused.stderr}`).toContain("target interaction");

      const store = new MonolithStore({ dbPath });
      expect(store.getExtension(CYBERMES)).toBeNull();
      expect(store.listExtensionEvents().some((event) => event.extensionId === CYBERMES && event.decision === "deny")).toBe(true);
      store.close();

      const wrongType = await cli(["skills", "install", "plugin.ae35-knowledge-selection", "--db", dbPath, "--json"]);
      expect(wrongType.result.exitCode).toBe(1);
      expect(`${wrongType.stdout}\n${wrongType.stderr}`).toContain("wrong-type");
      const wrongPlugin = await cli(["plugins", "install", "skill.owasp-security-terminology", "--db", dbPath, "--json"]);
      expect(wrongPlugin.result.exitCode).toBe(1);
      expect(`${wrongPlugin.stdout}\n${wrongPlugin.stderr}`).toContain("wrong-type");

      const plugin = await cli(["plugins", "install", "plugin.ae35-knowledge-selection", "--db", dbPath, "--json"]);
      expect(plugin.result.exitCode).toBe(0);
      expect(plugin.stdout).toContain("re-verified");

      const knowledge = await cli(["knowledge", "list", "--db", dbPath, "--json"]);
      expect(knowledge.result.exitCode).toBe(0);
      expect(knowledge.stdout).toContain("knowledge-pack.odyssey-native");

      const coverageText = await cli(["knowledge", "coverage", "--db", dbPath]);
      expect(coverageText.result.exitCode).toBe(0);
      expect(coverageText.stdout).toContain("Knowledge coverage inventory");
      expect(coverageText.stdout).toContain("known gaps");
      const coverage = await cli(["knowledge", "coverage", "--db", dbPath, "--json"]);
      expect(coverage.result.exitCode).toBe(0);
      const coveragePayload = JSON.parse(coverage.stdout) as {
        coverage: {
          method: string;
          scope: { references: number; enabledOnly: boolean };
          references: { referenceId: string; verified: boolean; technologies: string[] }[];
          gapCandidates: { area: string; headingMatches: number }[];
        };
      };
      expect(coveragePayload.coverage.method).toBe("odyssey-knowledge-coverage-inventory-v1");
      // Coverage counts enabled, compatible knowledge only; this test enabled no knowledge pack.
      expect(coveragePayload.coverage.scope.enabledOnly).toBe(true);
      expect(Array.isArray(coveragePayload.coverage.references)).toBe(true);
      expect(coveragePayload.coverage.references.every((reference) => reference.verified && reference.technologies.length === 0)).toBe(true);
      expect(coveragePayload.coverage.gapCandidates.find((gap) => gap.area === "Mobile application security")?.headingMatches).toBe(0);
      // `--all` also inventories installed knowledge that is not enabled.
      const allCoverage = await cli(["knowledge", "coverage", "--all", "--db", dbPath, "--json"]);
      expect(allCoverage.result.exitCode).toBe(0);
      const allPayload = JSON.parse(allCoverage.stdout) as {
        coverage: { scope: { references: number; enabledOnly: boolean }; references: { referenceId: string; lifecycle: string }[] };
      };
      expect(allPayload.coverage.scope.enabledOnly).toBe(false);
      expect(allPayload.coverage.scope.references).toBe(44);
      expect(allPayload.coverage.references.every((reference) => reference.lifecycle.startsWith("disabled"))).toBe(true);
      const unknownKnowledge = await cli(["knowledge", "nope", "--db", dbPath]);
      expect(unknownKnowledge.result.exitCode).toBe(1);
      expect(`${unknownKnowledge.stdout}\n${unknownKnowledge.stderr}`).toContain("list|coverage|inspect <id>|sync");

      const sync = await cli(["knowledge", "sync", "--db", dbPath, "--json"]);
      expect(sync.result.exitCode).toBe(0);
      expect(sync.stdout).toContain('"network": false');
    } finally {
      rmSync(runtimeDir, { recursive: true, force: true });
    }
  });

  test("addons review records an attributable decision bound to the installed manifest; a changed manifest ends the approval", async () => {
    const { runtimeDir, dbPath } = await installedRuntime("review");
    try {
      const skill = buildExtension(runtimeDir, join("extensions", "skill.operator-local"), {
        extensionId: "skill.operator-local",
        type: "skill",
        files: defaultReferenceFiles("operator"),
        manifest: { source: syntheticSource({ kind: "operator", repository: "operator/local-notes" }) },
      });
      const installed = await cli(["addons", "install", "skill.operator-local", "--db", dbPath, "--json"]);
      expect(installed.result.exitCode).toBe(0);
      const refused = await cli(["addons", "enable", "skill.operator-local", "--db", dbPath, "--json"]);
      expect(refused.result.exitCode).toBe(1);
      expect(`${refused.stdout}\n${refused.stderr}`).toContain("review-not-approved");

      const listed = parseJson<{ installed: readonly { extensionId: string; lifecycle: string; reviewStatus: string; reviewOrigin: string }[] }>(
        (await cli(["addons", "list", "--db", dbPath, "--json"])).stdout,
      );
      expect(listed.installed.find((entry) => entry.extensionId === "skill.operator-local")).toMatchObject({
        lifecycle: "pending",
        reviewStatus: "pending",
        reviewOrigin: "operator-declared-pending",
      });

      // Refusals are explicit and never create a database for an unknown target.
      const invalid = await cli(["addons", "review", "skill.operator-local", "--decision", "maybe", "--reviewer", "Ada", "--summary", "Checked", "--db", dbPath, "--json"]);
      expect(invalid.result.exitCode).toBe(1);
      expect(`${invalid.stdout}\n${invalid.stderr}`).toContain("invalid-review-input");
      const missingReviewer = await cli(["addons", "review", "skill.operator-local", "--decision", "approved", "--summary", "Checked", "--db", dbPath, "--json"]);
      expect(missingReviewer.result.exitCode).toBe(1);
      const absentPath = join(runtimeDir, "absent-review.sqlite");
      const absent = await cli(["addons", "review", "skill.not-installed", "--decision", "approved", "--reviewer", "Ada", "--summary", "Checked", "--db", absentPath, "--json"]);
      expect(absent.result.exitCode).toBe(1);
      expect(`${absent.stdout}\n${absent.stderr}`).toContain("not-installed");
      expect(existsSync(absentPath)).toBe(false);

      const approved = parseJson<{
        ok: boolean;
        decision: string;
        lifecycle: string;
        review: { status: string; origin: string };
        decisionRecord: { reviewer: string; summary: string; limitations: string[]; manifestHash: string };
      }>(
        (
          await cli([
            "addons",
            "review",
            "skill.operator-local",
            "--decision",
            "approved",
            "--reviewer",
            "Ada Reviewer",
            "--summary",
            "Read every file; licence and source checked",
            "--limitation",
            "General guidance only",
            "--db",
            dbPath,
            "--json",
          ])
        ).stdout,
      );
      expect(approved).toMatchObject({ ok: true, decision: "approved", lifecycle: "disabled", review: { status: "approved", origin: "operator-decision" } });
      expect(approved.decisionRecord).toMatchObject({ reviewer: "Ada Reviewer", limitations: ["General guidance only"] });
      expect(approved.decisionRecord.manifestHash).toBe(skill.manifestHash);

      const enabled = await cli(["addons", "enable", "skill.operator-local", "--db", dbPath, "--json"]);
      expect(enabled.result.exitCode).toBe(0);
      const inspected = parseJson<{ lifecycle: string; review: { status: string; history: unknown[] } }>(
        (await cli(["addons", "inspect", "skill.operator-local", "--db", dbPath, "--json"])).stdout,
      );
      expect(inspected.lifecycle).toBe("enabled");
      expect(inspected.review.history).toHaveLength(1);

      // A changed source revision is a different manifest: the approval no longer applies.
      skill.writeManifest({ ...skill.manifest, source: { ...skill.manifest.source, revision: "1".repeat(40) } });
      const updated = await cli(["addons", "update", "skill.operator-local", "--db", dbPath, "--json"]);
      expect(updated.result.exitCode).toBe(0);
      const invalidated = parseJson<{ installed: readonly { extensionId: string; lifecycle: string; reviewStatus: string }[] }>(
        (await cli(["addons", "list", "--db", dbPath, "--json"])).stdout,
      );
      expect(invalidated.installed.find((entry) => entry.extensionId === "skill.operator-local")).toMatchObject({ lifecycle: "pending", reviewStatus: "pending" });
      const enableAgain = await cli(["addons", "enable", "skill.operator-local", "--db", dbPath, "--json"]);
      expect(enableAgain.result.exitCode).toBe(1);
      expect(`${enableAgain.stdout}\n${enableAgain.stderr}`).toContain("manifest changed");

      const rejected = await cli([
        "addons",
        "review",
        "skill.operator-local",
        "--decision",
        "rejected",
        "--reviewer",
        "Ada Reviewer",
        "--summary",
        "Revision changed; re-review required",
        "--db",
        dbPath,
        "--json",
      ]);
      expect(rejected.result.exitCode).toBe(0);
      const enableRejected = await cli(["addons", "enable", "skill.operator-local", "--db", dbPath, "--json"]);
      expect(enableRejected.result.exitCode).toBe(1);
      expect(`${enableRejected.stdout}\n${enableRejected.stderr}`).toContain("review-rejected");

      const store = new MonolithStore({ dbPath });
      const reviews = store.listExtensionReviews("skill.operator-local");
      expect(reviews.map((review) => review.decision)).toEqual(["approved", "rejected"]);
      expect(reviews[0]?.manifestHash).toBe(skill.manifestHash);
      const events = store.listExtensionEvents(600);
      expect(events.some((event) => event.action === "review" && event.reasonCode === "review-approved" && event.reason.includes("Ada Reviewer"))).toBe(true);
      expect(events.some((event) => event.action === "disable" && event.reasonCode === "approval-invalidated")).toBe(true);
      store.close();
    } finally {
      rmSync(runtimeDir, { recursive: true, force: true });
    }
  });

  test("run --knowledge --mcp uses enabled reviewed knowledge and the gated informational client without touching the network", async () => {
    const { runtimeDir, dbPath } = await installedRuntime("run");
    const fixture = createFixtureMcpFetch();
    const missionId = "cli-knowledge-mission";
    try {
      expect((await cli(["addons", "enable", "knowledge-pack.odyssey-native", "--db", dbPath, "--json"])).result.exitCode).toBe(0);
      expect((await cli(["mcp", "install", FIXTURE_SERVER, "--db", dbPath, "--json"])).result.exitCode).toBe(0);
      expect((await cli(["addons", "enable", FIXTURE_SERVER, "--db", dbPath, "--json"])).result.exitCode).toBe(0);

      const run = await cli(
        [
          "run",
          "--db",
          dbPath,
          "--mission",
          missionId,
          "--domain",
          "source-code-review",
          "--allow-root",
          FIXTURE_ROOT,
          "--artifact",
          `review-contract:${join(UNGUARDED, "review-contract.json")}`,
          "--artifact",
          `source-file:${join(UNGUARDED, "source-file-app.py")}`,
          "--family",
          "blue-teaming",
          "--knowledge",
          "--mcp",
          FIXTURE_SERVER,
        ],
        { mcpFetchImpl: fixture.fetchImpl },
      );
      expect(run.stderr).toBe("");
      expect(run.result.exitCode).toBe(0);
      expect(run.stdout).toContain("State:    completed");

      // Each approved resource is read through its own short session (initialize, initialised, read);
      // the fixture advertises a tool that is never called.
      expect(fixture.state.methods).toEqual([
        "initialize",
        "notifications/initialized",
        "resources/read",
        "initialize",
        "notifications/initialized",
        "resources/read",
      ]);
      expect(fixture.state.methods.some((method) => method.startsWith("tools/"))).toBe(false);

      const store = new MonolithStore({ dbPath });
      const runs = store.listRuns(missionId);
      expect(runs).toHaveLength(1);
      const latest = store.listContextSnapshots(missionId, runs[0]!.runId).at(-1);
      expect(latest).not.toBeNull();
      const knowledgeSelection = latest?.knowledgeSelection ?? null;
      expect(knowledgeSelection).not.toBeNull();
      const includedIds = (knowledgeSelection?.included ?? []).map((entry) => entry.extensionId);
      expect(includedIds).toContain("knowledge-pack.odyssey-native");
      expect(includedIds).toContain(FIXTURE_SERVER);
      expect(latest?.reasoningSelection?.included.length).toBe(2);

      const audits = store.listAudit(missionId);
      const participation = audits.find((audit) => audit.action === "context-participation:hal");
      expect(participation?.decision).toBe("allow");
      expect(participation?.metadata.knowledgeIncluded).toBe(includedIds.length);
      const reads = audits.filter((audit) => audit.action === `mcp-read-resource:${FIXTURE_SERVER}`);
      expect(reads).toHaveLength(2);
      expect(reads.every((audit) => audit.decision === "allow")).toBe(true);
      store.close();

      // M3.2B-3: `mcp status` derives the lifecycle of every server from those records without
      // contacting anything; with --mission it first performs an authorized resources/list probe.
      const status = await cli(["mcp", "status", "--db", dbPath, "--json"]);
      expect(status.result.exitCode).toBe(0);
      const report = JSON.parse(status.stdout) as { servers: McpServerLifecycle[]; probes: unknown[] };
      expect(report.probes).toEqual([]);
      const fixtureServer = report.servers.find((server) => server.extensionId === FIXTURE_SERVER);
      expect(fixtureServer?.stage).toBe("context-included");
      expect(fixtureServer?.states.configured.observed).toBe(true);
      expect(fixtureServer?.states.authorized).toMatchObject({ observed: true, count: 2 });
      expect(fixtureServer?.states.connected.observed).toBe(true);
      expect(fixtureServer?.states.invoked.count).toBe(2);
      expect(fixtureServer?.states["response-received"].count).toBe(2);
      expect(fixtureServer?.states["context-included"].count).toBe(1);
      expect(fixtureServer?.states.referenced).toMatchObject({ observed: false, count: 0 });
      expect(fixtureServer?.states.failed.observed).toBe(false);
      const before = fixture.state.methods.length;
      const probed = await cli(["mcp", "status", "--db", dbPath, "--mission", missionId, "--json"], { mcpFetchImpl: fixture.fetchImpl });
      expect(probed.result.exitCode).toBe(0);
      const probedReport = JSON.parse(probed.stdout) as { servers: McpServerLifecycle[]; probes: { extensionId: string; ok: boolean; detail: string }[] };
      expect(probedReport.probes).toEqual([{ extensionId: FIXTURE_SERVER, ok: true, detail: expect.stringContaining("resources/list completed"), resources: 2 }]);
      expect(probedReport.servers.find((server) => server.extensionId === FIXTURE_SERVER)?.states.invoked.count).toBe(3);
      expect(fixture.state.methods.slice(before)).toEqual(["initialize", "notifications/initialized", "resources/list"]);
      expect(fixture.state.methods.some((method) => method.startsWith("tools/"))).toBe(false);
      const text = await cli(["mcp", "status", "--db", dbPath]);
      expect(text.stdout).toContain("furthest stage: context-included");
      expect(text.stdout).toContain("referenced");
    } finally {
      rmSync(runtimeDir, { recursive: true, force: true });
    }
  });

  test("run --mcp with a disabled or unreviewed server fails clearly before any inference", async () => {
    const { runtimeDir, dbPath } = await installedRuntime("run-disabled");
    const fixture = createFixtureMcpFetch();
    try {
      const run = await cli(
        [
          "run",
          "--db",
          dbPath,
          "--mission",
          "cli-disabled-mcp",
          "--domain",
          "source-code-review",
          "--allow-root",
          FIXTURE_ROOT,
          "--artifact",
          `review-contract:${join(UNGUARDED, "review-contract.json")}`,
          "--artifact",
          `source-file:${join(UNGUARDED, "source-file-app.py")}`,
          "--mcp",
          FIXTURE_SERVER,
        ],
        { mcpFetchImpl: fixture.fetchImpl },
      );
      expect(run.result.exitCode).toBe(1);
      expect(`${run.stdout}\n${run.stderr}`).toContain("disabled");
      expect(`${run.stdout}\n${run.stderr}`).not.toContain("State:    completed");
      expect(fixture.state.methods).toEqual([]);

      const cybermes = await cli([
        "run",
        "--db",
        dbPath,
        "--mission",
        "cli-cybermes-mcp",
        "--domain",
        "source-code-review",
        "--allow-root",
        FIXTURE_ROOT,
        "--artifact",
        `review-contract:${join(UNGUARDED, "review-contract.json")}`,
        "--artifact",
        `source-file:${join(UNGUARDED, "source-file-app.py")}`,
        "--mcp",
        CYBERMES,
      ]);
      expect(cybermes.result.exitCode).toBe(1);
      expect(`${cybermes.stdout}\n${cybermes.stderr}`).not.toContain("State:    completed");
      expect(fixture.state.methods).toEqual([]);
    } finally {
      rmSync(runtimeDir, { recursive: true, force: true });
    }
  });
});
