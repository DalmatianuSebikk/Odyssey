import { deriveStableId, evidenceReferenceFromRecord, hashCanonicalValue, sha256Digest,
  type DcsDeclaration, type DcsQuestionSpec, type EvidenceRecord,
  type NormalizedFeatureRecord, type ObservationRecord } from "../../contracts/index.ts";
import { JSON_FORMAT_TOOL_ID, parseCommandResult, type CommandResultEvidence } from "../../contracts/assessment-tool.ts";
import { WEB_LAB_RESOURCES, type WebAcquisition } from "../../contracts/web-assessment.ts";
import { WEB_ENGAGEMENT_DECLARATION, observeWebResponseRecords } from "../web-engagement/index.ts";

export const TERMINAL_ENGAGEMENT_QUESTION: DcsQuestionSpec = {
  questionId: "config-metadata-terminal", description: "Observe approved synthetic HTTP metadata, verify its reviewed command transformation, and analyze the derived artifact.",
  outputLabels: null, nonGoals: [...WEB_ENGAGEMENT_DECLARATION.questions[0]!.nonGoals, "Arbitrary executable or shell invocation"],
};

// Explicitly selected by the qualified engagement workflow, never by a generic offline run.
export const TERMINAL_ENGAGEMENT_DECLARATION: DcsDeclaration = {
  ...WEB_ENGAGEMENT_DECLARATION, domainRevision: "0.2",
  implementedQuestionIds: [TERMINAL_ENGAGEMENT_QUESTION.questionId], questions: [TERMINAL_ENGAGEMENT_QUESTION],
  supportedArtifactKinds: ["response", "command-result", "python-result"], optionalEvidenceRoles: ["command-result", "python-result"],
  allowedOperations: [...WEB_ENGAGEMENT_DECLARATION.allowedOperations, "command.run"],
  contextPriorityOrder: ["command-result", "response", "python-result"],
};

/** Separate pinned declaration for the explicit ENG-06 assessment profile. */
export const MCP_ENGAGEMENT_DECLARATION: DcsDeclaration = {
  ...TERMINAL_ENGAGEMENT_DECLARATION, domainRevision: "0.3",
  supportedArtifactKinds: [...TERMINAL_ENGAGEMENT_DECLARATION.supportedArtifactKinds, "mcp-result"],
  optionalEvidenceRoles: [...TERMINAL_ENGAGEMENT_DECLARATION.optionalEvidenceRoles, "mcp-result"],
  allowedOperations: [...TERMINAL_ENGAGEMENT_DECLARATION.allowedOperations, "mcp.invoke"],
  contextPriorityOrder: ["command-result", "response", "mcp-result", "python-result"],
};

/** Additional qualified read-oriented profiles retain the existing terminal analysis. */
export const ACCOUNT_ENGAGEMENT_DECLARATION: DcsDeclaration = {
  ...MCP_ENGAGEMENT_DECLARATION, domainRevision: "0.4",
  supportedArtifactKinds: [...MCP_ENGAGEMENT_DECLARATION.supportedArtifactKinds, "account-result"],
  optionalEvidenceRoles: [...MCP_ENGAGEMENT_DECLARATION.optionalEvidenceRoles, "account-result"],
  allowedOperations: [...MCP_ENGAGEMENT_DECLARATION.allowedOperations, "account.read"],
  contextPriorityOrder: [...MCP_ENGAGEMENT_DECLARATION.contextPriorityOrder, "account-result"],
};
export const CONTROL_ENGAGEMENT_DECLARATION: DcsDeclaration = {
  ...MCP_ENGAGEMENT_DECLARATION, domainRevision: "0.5",
  supportedArtifactKinds: [...MCP_ENGAGEMENT_DECLARATION.supportedArtifactKinds, "control-evidence"],
  optionalEvidenceRoles: [...MCP_ENGAGEMENT_DECLARATION.optionalEvidenceRoles, "control-evidence"],
  allowedOperations: [...MCP_ENGAGEMENT_DECLARATION.allowedOperations, "control.inspect"],
  contextPriorityOrder: [...MCP_ENGAGEMENT_DECLARATION.contextPriorityOrder, "control-evidence"],
};

export const TERMINAL_PYTHON_OUTPUT_SCHEMA = "Read the JSON input array with json.load(sys.stdin). It has exactly one item: a pinned reviewed command result. Decode its rawContent string to a JSON command envelope with json.loads(inputs[0]['rawContent']). Decode the envelope's stdout string with json.loads(command['stdout']); it is an array of the original normalized web acquisition objects in approved order. For each object, copy exactly these seven top-level keys, preserving values and order: path, status, contentType, nosniff, cookieSecure, cookieHttpOnly, cookieState. path and cookieState are strings; status is an integer; contentType is a string or null; nosniff, cookieSecure and cookieHttpOnly are booleans or null. Preserve nulls (Python None), including both cookie attributes for a conflicting cookieState. Print exactly one JSON object with the responses array using print(json.dumps({'responses': rows})).";

type VerificationDescription = { readonly verified: boolean; readonly reason: string; readonly mismatchPaths: string[] };

function invalid(reason: string, mismatchPaths: string[] = []): VerificationDescription {
  return { verified: false, reason, mismatchPaths };
}

function requireSyntheticRecord(evidence: EvidenceRecord, artifactKind: string, method: string): void {
  if (!evidence.synthetic || evidence.basis !== "observed" || evidence.artifactKind !== artifactKind ||
      evidence.mediaType !== "application/json" || evidence.trustClass !== "untrusted-artifact" ||
      evidence.provenance.acquisitionMethod !== method || evidence.contentHash !== sha256Digest(evidence.rawContent) ||
      evidence.byteLength !== new TextEncoder().encode(evidence.rawContent).length) {
    throw new Error("Evidence does not match the observed synthetic execution contract.");
  }
}

function scopedResponses(evidence: EvidenceRecord, originals: readonly EvidenceRecord[]): WebAcquisition[] {
  const evidenceIds = new Set<string>();
  const resourceIds = new Set<string>();
  return originals.map(original => {
    if (original.missionId !== evidence.missionId || original.runId !== evidence.runId || evidenceIds.has(original.evidenceId) ||
        resourceIds.has(original.provenance.sourceId)) throw new Error("Duplicate or foreign original response evidence.");
    // Reuse DISCOVERY's web evidence validation, including normalized cookie semantics and provenance.
    observeWebResponseRecords(original, original.provenance.ingestedAt);
    evidenceIds.add(original.evidenceId);
    resourceIds.add(original.provenance.sourceId);
    return JSON.parse(original.rawContent) as WebAcquisition;
  });
}

function readCommand(evidence: EvidenceRecord): CommandResultEvidence {
  requireSyntheticRecord(evidence, "command-result", "isolated-command-execution");
  if (evidence.provenance.sourceId !== JSON_FORMAT_TOOL_ID) throw new Error("Command result provenance does not identify the reviewed tool.");
  return parseCommandResult(JSON.parse(evidence.rawContent));
}

function readPython(evidence: EvidenceRecord): Record<string, unknown> {
  requireSyntheticRecord(evidence, "python-result", "isolated-python-execution");
  const value: unknown = JSON.parse(evidence.rawContent);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid Python result envelope.");
  return value as Record<string, unknown>;
}

function matchesPins(evidence: EvidenceRecord, inputs: unknown, originals: readonly EvidenceRecord[]): boolean {
  const pins = originals.map(original => ({ evidenceId: original.evidenceId, runId: original.runId, contentHash: original.contentHash }));
  return Array.isArray(inputs) && hashCanonicalValue(inputs) === hashCanonicalValue(pins) &&
    hashCanonicalValue(evidence.provenance.derivationLinks) === hashCanonicalValue(pins.map(pin => pin.evidenceId));
}

/** Compare the reviewed formatter's actual stdout with every original normalized response in approved order. */
export function describeTerminalCommandResult(evidence: EvidenceRecord, originals: readonly EvidenceRecord[]): VerificationDescription {
  try {
    const result = readCommand(evidence);
    const expected = scopedResponses(evidence, originals);
    if (expected.length !== WEB_LAB_RESOURCES.length || !WEB_LAB_RESOURCES.every(resource => expected.some(row => row.resourceId === resource.fixtureId)) ||
        !matchesPins(evidence, result.inputs, originals)) return invalid("Command input coverage and order do not match all approved original responses.");
    if (expected.some(row => row.outcome !== "observed" || row.status !== 200 || row.cookieState === "unknown")) {
      return invalid("Original HTTP response metadata is incomplete; command verification is unavailable.");
    }
    if (result.status !== "succeeded" || result.exitCode !== 0 || result.cleanupVerified !== true) {
      return invalid("Reviewed command execution was unsuccessful.");
    }
    let actual: unknown;
    try { actual = JSON.parse(result.stdout); } catch { return invalid("Command stdout is not valid JSON.", ["/stdout"]); }
    if (hashCanonicalValue(actual) !== hashCanonicalValue(expected)) {
      return invalid("Command stdout does not exactly preserve the decoded original responses in approved input order.", ["/stdout"]);
    }
    return { verified: true, reason: "Command stdout independently preserves all approved original HTTP evidence.", mismatchPaths: [] };
  } catch { return invalid("Command result or original HTTP evidence could not be independently verified."); }
}

export function assessTerminalCommandResult(evidence: EvidenceRecord, originals: readonly EvidenceRecord[]): boolean {
  return describeTerminalCommandResult(evidence, originals).verified;
}

function summary(response: WebAcquisition) {
  return { path: response.path, status: response.status, contentType: response.contentType, nosniff: response.nosniff,
    cookieSecure: response.cookieSecure, cookieHttpOnly: response.cookieHttpOnly, cookieState: response.cookieState };
}

/** Check the singleton command input pin and independently derive expected Python output from the originals. */
export function describeTerminalPythonResult(evidence: EvidenceRecord, originals: readonly EvidenceRecord[], commandEvidence: EvidenceRecord): VerificationDescription {
  try {
    const result = readPython(evidence);
    if (commandEvidence.missionId !== evidence.missionId || commandEvidence.runId !== evidence.runId ||
        !matchesPins(evidence, result.inputs, [commandEvidence])) return invalid("Python result does not pin the exact reviewed command artifact as its sole input.");
    if (!assessTerminalCommandResult(commandEvidence, originals)) return invalid("The command input is not independently verified against the authorized original responses.");
    const expected = scopedResponses(evidence, originals).map(summary);
    if (result.status !== "succeeded" || result.exitCode !== 0 || result.cleanupVerified !== true || typeof result.stdout !== "string") {
      return invalid("Execution was unsuccessful. Use the actual error to correct the program.");
    }
    let actual: unknown;
    try { actual = JSON.parse(result.stdout); } catch { return invalid("stdout failed independent JSON verification: print one valid JSON object."); }
    if (hashCanonicalValue(actual) === hashCanonicalValue({ responses: expected })) {
      return { verified: true, reason: "Python output independently matches the original HTTP metadata through the verified command input.", mismatchPaths: [] };
    }
    const root = actual && typeof actual === "object" && !Array.isArray(actual) ? actual as Record<string, unknown> : null;
    if (!root || !Array.isArray(root.responses) || root.responses.length !== expected.length || Object.keys(root).length !== 1) {
      return invalid("stdout failed independent JSON result verification: expected exactly a responses array with one row per original response.", ["/responses"]);
    }
    const paths: string[] = [];
    const rows = root.responses;
    expected.forEach((row, index) => {
      const output = rows[index];
      if (!output || typeof output !== "object" || Array.isArray(output)) { paths.push(`/responses/${index}`); return; }
      const fields = output as Record<string, unknown>;
      for (const [field, value] of Object.entries(row)) {
        if (!Object.hasOwn(fields, field) || fields[field] !== value) paths.push(`/responses/${index}/${field}`);
      }
      if (Object.keys(fields).some(key => !Object.hasOwn(row, key))) paths.push(`/responses/${index}`);
    });
    return invalid("stdout failed independent result verification: listed output paths differ from the original response metadata. Check the decoded command stdout field paths and preserve nulls.", paths);
  } catch { return invalid("Python result, command input or original HTTP evidence could not be independently verified."); }
}

export function assessTerminalPythonResult(evidence: EvidenceRecord, originals: readonly EvidenceRecord[], commandEvidence: EvidenceRecord): boolean {
  return describeTerminalPythonResult(evidence, originals, commandEvidence).verified;
}

function observeVerification(evidence: EvidenceRecord, originals: readonly EvidenceRecord[], verification: VerificationDescription,
  commandEvidence?: EvidenceRecord): [ObservationRecord, NormalizedFeatureRecord] {
  const role = evidence.artifactKind;
  const command = role === "command-result";
  const propositionKey = command ? "engagement.web.command-output-matches" : "engagement.web.terminal-python-output-matches";
  const algorithmId = command ? "owned-http-command-comparison" : "owned-http-terminal-python-comparison";
  const inputs = commandEvidence ? [commandEvidence, ...originals] : originals;
  const observation: ObservationRecord = {
    kind: "observation", observationId: deriveStableId("obs", [evidence.missionId, evidence.runId, evidence.evidenceId, propositionKey]),
    missionId: evidence.missionId, runId: evidence.runId, domainId: TERMINAL_ENGAGEMENT_DECLARATION.domainId, propositionKey,
    statement: command ? "Independently compared reviewed command output with all pinned synthetic HTTP responses." :
      "Independently compared Python output through the verified command transformation with all original synthetic HTTP responses.",
    basis: "observed", observedValue: verification.verified, unit: null,
    evidenceRefs: [evidenceReferenceFromRecord(evidence, Object.hasOwn(JSON.parse(evidence.rawContent), "stdout") ? "/stdout" : "", role),
      ...inputs.map(input => evidenceReferenceFromRecord(input, "", input.artifactKind))],
    derivedFrom: [evidence, ...inputs].map(item => ({ nodeKind: "evidence", nodeId: item.evidenceId, relation: "derived-from" })),
    attribution: { sourceKind: "deterministic", producerId: TERMINAL_ENGAGEMENT_DECLARATION.domainId,
      algorithmId, algorithmVersion: "1", inputDigest: hashCanonicalValue([evidence.contentHash, ...inputs.map(input => input.contentHash)]) },
    synthetic: true, limitations: ["Verification covers the approved owned synthetic metadata and declared execution output only.", verification.reason],
    recordedAt: evidence.provenance.ingestedAt,
  };
  const feature: NormalizedFeatureRecord = {
    kind: "normalized-feature", featureId: deriveStableId("feat", [observation.observationId]), missionId: observation.missionId,
    runId: observation.runId, domainId: observation.domainId, featureName: propositionKey,
    schemaVersion: "boolean-v1", valueKind: "boolean", value: verification.verified, unit: null,
    sourceObservationIds: [observation.observationId], evidenceRefs: observation.evidenceRefs,
    normalizer: { algorithmId, version: "1", category: "normalizer" },
    status: "computed", assumptions: [], limitations: observation.limitations, recordedAt: observation.recordedAt,
  };
  return [observation, feature];
}

export function observeTerminalCommandResult(evidence: EvidenceRecord, originals: readonly EvidenceRecord[]): [ObservationRecord, NormalizedFeatureRecord] {
  readCommand(evidence);
  scopedResponses(evidence, originals);
  return observeVerification(evidence, originals, describeTerminalCommandResult(evidence, originals));
}

export function observeTerminalPythonResult(evidence: EvidenceRecord, originals: readonly EvidenceRecord[], commandEvidence: EvidenceRecord): [ObservationRecord, NormalizedFeatureRecord] {
  readPython(evidence);
  readCommand(commandEvidence);
  if (commandEvidence.missionId !== evidence.missionId || commandEvidence.runId !== evidence.runId) throw new Error("Foreign command result evidence.");
  scopedResponses(evidence, originals);
  return observeVerification(evidence, originals, describeTerminalPythonResult(evidence, originals, commandEvidence), commandEvidence);
}
