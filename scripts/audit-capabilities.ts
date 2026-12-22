import { createDefaultDomainRegistry, createReasoningRegistry } from "../src/discovery/index.ts";
import { M0_DEFAULT_ALLOWED_CAPABILITIES, M0_DEFAULT_FORBIDDEN_CAPABILITIES, SAL_REVIEW_CAPABILITY, SAL_POST_REVIEW_CAPABILITY,
  M1_PROVIDER_INFERENCE_CAPABILITY, MCP_INFORMATIONAL_CAPABILITY, KNOWLEDGE_SYNC_CAPABILITY } from "../src/chandra/policy.ts";
/** Offline inventory of selected integration points. File hashes attest to bytes only. */
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { hashCanonicalValue, sha256Digest } from "../src/contracts/canonical.ts";

interface Capability {
  readonly id: string;
  readonly owner: "HAL" | "SAL" | "AE-35" | "DISCOVERY" | "CHANDRA" | "MONOLITH";
  readonly track: "product" | "experiment";
  readonly stage: "implemented" | "registered" | "connected";
  readonly implementation: string;
  readonly check: string;
}

export const inventory: readonly Capability[] = [
  { id: "engagement-real-scope-preflight", owner: "CHANDRA", track: "product", stage: "connected", implementation: "src/chandra/assessment-qualification.ts", check: "test/cli/assessment-qualification.test.ts" },
  { id: "engagement-qualification-attestation", owner: "MONOLITH", track: "product", stage: "connected", implementation: "src/monolith/assessment-qualification.ts", check: "test/cli/assessment-qualification.test.ts" },
  { id: "engagement-qualification-workstation", owner: "MONOLITH", track: "product", stage: "connected", implementation: "src/web/assessment-qualification.ts", check: "test/web/assessment-qualification.test.ts" },
  { id: "engagement-offline-admission", owner: "CHANDRA", track: "product", stage: "connected", implementation: "src/chandra/offline-assessment.ts", check: "test/cli/offline-control-assessment.test.ts" },
  { id: "engagement-offline-evidence-custody", owner: "MONOLITH", track: "product", stage: "connected", implementation: "src/monolith/offline-assessment.ts", check: "test/cli/offline-control-assessment.test.ts" },
  { id: "engagement-offline-control-method", owner: "DISCOVERY", track: "product", stage: "connected", implementation: "src/discovery/offline-control-assessment.ts", check: "test/cli/offline-control-assessment.test.ts" },
  { id: "engagement-offline-reviewed-worker", owner: "CHANDRA", track: "product", stage: "connected", implementation: "src/harness/offline-control-worker.ts", check: "test/cli/offline-control-assessment.test.ts" },
  { id: "engagement-offline-reviewed-model-route", owner: "CHANDRA", track: "product", stage: "connected", implementation: "src/chandra/offline-model-route.ts", check: "test/cli/offline-control-assessment.test.ts" },
  { id: "engagement-offline-physical-model-accounting", owner: "MONOLITH", track: "product", stage: "connected", implementation: "src/monolith/offline-model-execution.ts", check: "test/cli/offline-control-assessment.test.ts" },
  { id: "engagement-independent-control-model-interpretation", owner: "HAL", track: "product", stage: "connected", implementation: "src/harness/offline-control-cognition.ts", check: "test/hal/offline-control-cognition.test.ts" },
  { id: "engagement-offline-reviewed-command-mcp", owner: "CHANDRA", track: "product", stage: "connected", implementation: "src/execution/offline-control-tools.ts", check: "test/execution/offline-control-tools.test.ts" },
  { id: "engagement-owned-control-lab-acquisition", owner: "CHANDRA", track: "product", stage: "connected", implementation: "src/execution/offline-control-lab.ts", check: "test/execution/offline-control-lab.test.ts" },
  { id: "engagement-offline-autonomous-assessment", owner: "HAL", track: "product", stage: "connected", implementation: "src/harness/offline-autonomous.ts", check: "test/cli/offline-control-assessment.test.ts" },
  { id: "engagement-offline-control-benchmark", owner: "DISCOVERY", track: "experiment", stage: "connected", implementation: "src/evaluation/assessment/offline-control-benchmark.ts", check: "test/evaluation/offline-control-benchmark.test.ts" },
  { id: "engagement-offline-release-review", owner: "CHANDRA", track: "product", stage: "connected", implementation: "src/evaluation/assessment/offline-control-release.ts", check: "test/evaluation/offline-control-release.test.ts" },
  { id: "standalone-local-install", owner: "MONOLITH", track: "product", stage: "connected", implementation: "scripts/install-odyssey.py", check: "test/cli/install-odyssey.test.ts" },
  { id: "engagement-versioned-default-database", owner: "MONOLITH", track: "product", stage: "connected", implementation: "src/cli/database.ts", check: "test/cli/database-migration.test.ts" },
  { id: "engagement-provider-attempt-fence", owner: "CHANDRA", track: "product", stage: "connected", implementation: "src/harness/provider.ts", check: "test/harness/engagement-adaptive.test.ts" },
  { id: "engagement-account-session-broker", owner: "CHANDRA", track: "product", stage: "connected", implementation: "src/execution/session-broker.ts", check: "test/execution/assessment-session.test.ts" },
  { id: "engagement-authenticated-account-method", owner: "DISCOVERY", track: "product", stage: "connected", implementation: "src/discovery/assessment-profiles.ts", check: "test/discovery/authenticated-assessment.test.ts" },
  { id: "engagement-qualified-control-evidence", owner: "DISCOVERY", track: "product", stage: "connected", implementation: "src/execution/control-evidence.ts", check: "test/integration/assessment-domain-profiles.test.ts" },
  { id: "engagement-linked-remediation-retest", owner: "MONOLITH", track: "product", stage: "connected", implementation: "src/monolith/assessment-retest.ts", check: "test/integration/assessment-retest.test.ts" },
  { id: "engagement-profile-release", owner: "HAL", track: "product", stage: "connected", implementation: "src/harness/engagement-workflow.ts", check: "test/integration/assessment-profile-release.test.ts" },
  { id: "engagement-operational-cognition", owner: "DISCOVERY", track: "product", stage: "connected", implementation: "src/harness/assessment-cognition.ts", check: "test/integration/assessment-cognition.test.ts" },
  { id: "engagement-cognitive-adaptation", owner: "HAL", track: "product", stage: "connected", implementation: "src/harness/engagement-workflow.ts", check: "test/integration/assessment-adaptation.test.ts" },
  { id: "engagement-independent-critique", owner: "SAL", track: "product", stage: "connected", implementation: "src/hal/provider/prompt.ts", check: "test/integration/assessment-sal.test.ts" },
  { id: "engagement-cognitive-participation", owner: "MONOLITH", track: "product", stage: "connected", implementation: "src/views/participation.ts", check: "test/integration/assessment-participation.test.ts" },
  { id: "engagement-matched-assessment-evaluation", owner: "DISCOVERY", track: "experiment", stage: "connected", implementation: "src/evaluation/assessment/scorer.ts", check: "test/evaluation/assessment.test.ts" },
  { id: "engagement-reviewed-tool-registry", owner: "CHANDRA", track: "product", stage: "connected", implementation: "src/execution/tool-registry.ts", check: "test/execution/tool-registry.test.ts" },
  { id: "engagement-reviewed-command", owner: "CHANDRA", track: "product", stage: "connected", implementation: "src/execution/command-executor.ts", check: "test/execution/command-executor.test.ts" },
  { id: "engagement-terminal-composition", owner: "DISCOVERY", track: "product", stage: "connected", implementation: "src/discovery/terminal-engagement/index.ts", check: "test/discovery/terminal-engagement.test.ts" },
  { id: "engagement-owned-web-broker", owner: "CHANDRA", track: "product", stage: "connected", implementation: "src/execution/network-broker.ts", check: "test/execution/network-broker.test.ts" },
  { id: "engagement-web-configuration", owner: "DISCOVERY", track: "product", stage: "connected", implementation: "src/discovery/web-engagement/index.ts", check: "test/discovery/web-engagement.test.ts" },
  { id: "engagement-web-reports", owner: "MONOLITH", track: "product", stage: "connected", implementation: "src/views/assessment-report.ts", check: "test/integration/web-assessment-report.test.ts" },
  { id: "engagement-web-adaptive", owner: "HAL", track: "product", stage: "connected", implementation: "src/harness/engagement-workflow.ts", check: "test/integration/engagement-web-e2e.test.ts" },
  { id: "engagement-adaptive-assessment", owner: "HAL", track: "product", stage: "connected", implementation: "src/harness/engagement-desk.ts", check: "test/harness/engagement-adaptive.test.ts" },
  { id: "engagement-isolated-python", owner: "CHANDRA", track: "product", stage: "connected", implementation: "src/execution/python-worker.ts", check: "test/execution/python-worker.test.ts" },
  { id: "engagement-step-protocol", owner: "HAL", track: "product", stage: "connected", implementation: "src/hal/provider/prompt.ts", check: "test/hal/assessment-step.test.ts" },
  { id: "engagement-workstation", owner: "MONOLITH", track: "product", stage: "connected", implementation: "src/web/engagement.ts", check: "test/web/engagement.test.ts" },
  { id: "engagement-fixture-acquisition", owner: "CHANDRA", track: "product", stage: "connected", implementation: "src/harness/engagement-workflow.ts", check: "test/harness/engagement-workflow.test.ts" },
  { id: "engagement-script-custody", owner: "MONOLITH", track: "product", stage: "connected", implementation: "src/execution/workspace.ts", check: "test/execution/workspace.test.ts" },
  { id: "conversation", owner: "HAL", track: "product", stage: "connected", implementation: "src/harness/runner.ts", check: "test/integration/chat-consistency.test.ts" },
  { id: "independent-review", owner: "SAL", track: "product", stage: "connected", implementation: "src/sal/critic.ts", check: "test/sal/sal.test.ts" },
  { id: "conversation-context", owner: "AE-35", track: "product", stage: "connected", implementation: "src/ae35/compiler.ts", check: "test/ae35/conversation.test.ts" },
  { id: "domain-registry", owner: "DISCOVERY", track: "product", stage: "connected", implementation: "src/discovery/index.ts", check: "test/discovery/declaration.test.ts" },
  { id: "egress-control", owner: "CHANDRA", track: "product", stage: "connected", implementation: "src/chandra/supervisor.ts", check: "test/chandra/egress.test.ts" },
  { id: "mission-ledger", owner: "MONOLITH", track: "product", stage: "connected", implementation: "src/monolith/knowledge.ts", check: "test/monolith/knowledge.test.ts" },
  { id: "mission-brief", owner: "MONOLITH", track: "product", stage: "connected", implementation: "src/web/mission-brief.ts", check: "test/web/web-knowledge.test.ts" },
  { id: "paired-reading", owner: "HAL", track: "experiment", stage: "connected", implementation: "scripts/audit-reading.ts", check: "test/evaluation/matched-reading.test.ts" },
  { id: "mission-dependencies", owner: "DISCOVERY", track: "product", stage: "connected", implementation: "src/knowledge/mission-dependencies.ts", check: "test/knowledge/mission-dependencies.test.ts" },
  { id: "mission-review", owner: "MONOLITH", track: "product", stage: "connected", implementation: "src/knowledge/mission-decisions.ts", check: "test/web/web-knowledge.test.ts" },
  { id: "mission-handoff", owner: "AE-35", track: "product", stage: "connected", implementation: "src/ae35/mission.ts", check: "test/web/web-knowledge.test.ts" },
  { id: "authorization", owner: "CHANDRA", track: "product", stage: "connected", implementation: "src/chandra/supervisor.ts", check: "test/chandra/chandra.test.ts" },
  { id: "integrity", owner: "CHANDRA", track: "product", stage: "connected", implementation: "src/chandra/reasoning-records.ts", check: "test/chandra/reasoning-record-set.test.ts" },
  { id: "context-parity", owner: "SAL", track: "product", stage: "connected", implementation: "src/harness/runner.ts", check: "test/integration/m3.2b-3-context-parity.test.ts" },
  { id: "calculation", owner: "DISCOVERY", track: "product", stage: "connected", implementation: "src/harness/calculation-workflow.ts", check: "test/harness/calculation-workflow.test.ts" },
  { id: "heuristics", owner: "DISCOVERY", track: "product", stage: "connected", implementation: "src/harness/heuristic-workflow.ts", check: "test/harness/heuristic-workflow.test.ts" },
  { id: "mission-producers", owner: "DISCOVERY", track: "product", stage: "connected", implementation: "src/harness/reasoning-producer.ts", check: "test/integration/m3.1f-domain-producers.test.ts" },
  { id: "provider", owner: "HAL", track: "product", stage: "connected", implementation: "src/hal/runtime.ts", check: "test/hal/provider.test.ts" },
  { id: "reference-selection", owner: "AE-35", track: "product", stage: "connected", implementation: "src/knowledge/select.ts", check: "test/knowledge/select.test.ts" },
  { id: "history", owner: "AE-35", track: "product", stage: "connected", implementation: "src/knowledge/historical-context.ts", check: "test/knowledge/historical-context.test.ts" },
  { id: "acquisition", owner: "MONOLITH", track: "product", stage: "connected", implementation: "src/monolith/store.ts", check: "test/monolith/evidence-acquisitions.test.ts" },
  { id: "extensions", owner: "CHANDRA", track: "product", stage: "connected", implementation: "src/extensions/catalogue.ts", check: "test/cli/setup-addons.test.ts" },
  { id: "workstation", owner: "HAL", track: "product", stage: "connected", implementation: "src/web/api.ts", check: "test/web/web.test.ts" },
  { id: "cli", owner: "HAL", track: "product", stage: "connected", implementation: "src/cli/index.ts", check: "test/cli/cli.test.ts" },
  { id: "recovery", owner: "MONOLITH", track: "product", stage: "connected", implementation: "src/harness/runner.ts", check: "test/integration/runtime-recovery.test.ts" },
  { id: "evaluation", owner: "HAL", track: "experiment", stage: "connected", implementation: "src/evaluation/runner.ts", check: "test/evaluation/runner.test.ts" },
  { id: "context-utility", owner: "AE-35", track: "product", stage: "connected", implementation: "src/ae35/utility.ts", check: "test/ae35/ae35.test.ts" },
  { id: "selective-criticism", owner: "SAL", track: "experiment", stage: "connected", implementation: "src/harness/post-review.ts", check: "test/integration/m3-sal.test.ts" },
  { id: "matched-quality", owner: "AE-35", track: "experiment", stage: "connected", implementation: "src/evaluation/route-quality.ts", check: "test/evaluation/route-quality.test.ts" },
  { id: "mission-science", owner: "HAL", track: "experiment", stage: "connected", implementation: "src/evaluation/science/pipeline.ts", check: "test/evaluation/science.test.ts" },
  { id: "mission-workstation", owner: "MONOLITH", track: "product", stage: "connected", implementation: "src/web/workstation.ts", check: "test/web/workstation.test.ts" },
  { id: "defensive-packages", owner: "MONOLITH", track: "product", stage: "connected", implementation: "src/extensions/defensive.ts", check: "test/extensions/defensive.test.ts" },
  { id: "redacted-reports", owner: "MONOLITH", track: "product", stage: "connected", implementation: "src/web/redacted.ts", check: "test/web/web.test.ts" },
  { id: "source-participation", owner: "AE-35", track: "product", stage: "connected", implementation: "src/ae35/chat-sources.ts", check: "test/integration/chat-consistency.test.ts" },
  { id: "interoperability", owner: "HAL", track: "experiment", stage: "connected", implementation: "scripts/verify-interoperability.ts", check: "test/evaluation/interoperability.test.ts" },
  { id: "professional-cases", owner: "MONOLITH", track: "product", stage: "connected", implementation: "src/knowledge/cases.ts", check: "test/integration/professional-cases.test.ts" },
];

const root = resolve((import.meta as ImportMeta & { dir: string }).dir, "..");

export function buildManifest(items: readonly Capability[] = inventory) {
  if (!items.length) throw new Error("Empty inventory");
  const files = new Map<string, string>();
  function collect(dir: string) {
    for (const entry of readdirSync(resolve(root, dir), { withFileTypes: true })) {
      const file = dir + "/" + entry.name;
      if (entry.isDirectory()) collect(file);
      else if (entry.isFile() && /\.(ts|js|css|html|py)$/.test(file)) {
        files.set(file, sha256Digest(readFileSync(resolve(root, file))));
      }
    }
  }
  for (const dir of ["src", "test", "scripts"]) collect(dir);
  for (const file of ["package.json", "tsconfig.json", "bunfig.toml"]) {
    files.set(file, sha256Digest(readFileSync(resolve(root, file))));
  }
  const seen = new Set<string>();
  const entries = items.map(item => {
    if (seen.has(item.id)) throw new Error("Duplicate capability " + item.id);
    seen.add(item.id);
    const implementationDigest = files.get(item.implementation);
    const testDigest = files.get(item.check);
    if (!implementationDigest || !testDigest || !/^(src|scripts)\//.test(item.implementation) ||
        !/^test\/.*\.test\.ts$/.test(item.check)) throw new Error("Invalid evidence for " + item.id);
    return { ...item, implementationDigest, testDigest };
  });
  const ownership: Record<string, Capability["owner"] | "shared"> = {
    hal: "HAL", sal: "SAL", ae35: "AE-35", chandra: "CHANDRA", monolith: "MONOLITH", discovery: "DISCOVERY",
    contracts: "shared", web: "shared", cli: "shared", harness: "shared", views: "shared", "runtime.d.ts": "shared",
    extensions: "CHANDRA", mcp: "CHANDRA", execution: "shared", knowledge: "AE-35", reasoning: "DISCOVERY", evaluation: "shared",
  };
  const coverage = [...files.keys()].filter(path => /^(src|scripts)\//.test(path)).sort().map(path => {
    const group = path.split("/")[1]!;
    const declarations = items.filter(item => item.implementation === path);
    const owner = declarations.length === 1 ? declarations[0]!.owner : path.startsWith("scripts/") ? "shared" : ownership[group];
    if (!owner) throw new Error("Unmapped source module " + path);
    return { path, digest: files.get(path)!, owner, connections: declarations.map(item => item.id),
      track: path.startsWith("scripts/") ? "tooling" : group === "evaluation" ? "experiment" : "product" };
  });
  const domains = createDefaultDomainRegistry();
  const reasoning = createReasoningRegistry(domains);
  const registry = {
    domains: domains.listCapabilities().map(c => ({ id: c.declaration.domainId, revision: c.declaration.domainRevision,
      questions: c.declaration.questions.map(q => q.questionId), reasoningProducer: Boolean(c.reasoningProducer) })),
    heuristics: reasoning.list(), primitives: reasoning.listMathPrimitives(), statistics: reasoning.listStatisticalOperations(),
    policy: { local: M0_DEFAULT_ALLOWED_CAPABILITIES, forbidden: M0_DEFAULT_FORBIDDEN_CAPABILITIES,
      optIn: [SAL_REVIEW_CAPABILITY, SAL_POST_REVIEW_CAPABILITY, M1_PROVIDER_INFERENCE_CAPABILITY, MCP_INFORMATIONAL_CAPABILITY, KNOWLEDGE_SYNC_CAPABILITY,
        "mission.review", "mission.recall"] },
  };
  const content = {
    registry,
    coverage, qualification: { empirical: false, production: false },
    schema: "odyssey.capabilities.v2", entries, fileCount: files.size,
    sourceDigest: hashCanonicalValue([...files.keys()].sort().map(path => [path, files.get(path)])),
  };
  return { ...content, digest: hashCanonicalValue(content), runtime: Bun.version,
    scope: "Selected connections declared by maintainers. No checks executed or effectiveness inferred." };
}

if ((import.meta as ImportMeta & { main: boolean }).main) console.log(JSON.stringify(buildManifest(), null, 2));
