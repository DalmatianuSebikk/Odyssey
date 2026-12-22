import { explicitReferenceOmissions, latestContextSnapshot } from "../contracts/index.ts";
import { aggregateUsageRecords } from "../ae35/index.ts";
import type {
  AssessmentResultRecord,
  ConversationMessage,
  ConversationRecord,
  MissionRecord,
  RunRecord,
  UsageRecord,
} from "../contracts/index.ts";
import type { DomainCapability } from "../discovery/index.ts";
import {
  DEFAULT_PROVIDER_MAX_RETRIES,
  DEFAULT_PROVIDER_TIMEOUT_MS,
  type EffectiveProviderSettingsSnapshot,
  type ProviderModelDiscoveryResult,
  type ProviderProfile,
} from "../hal/index.ts";
import type {
  CancelRunOutcome,
  ChatTurnOutcome,
  ConversationOutcome,
  RunExecutionOutcome,
} from "../harness/index.ts";
import type { RunInspectionView } from "../monolith/index.ts";

function formatOptionalCount(value: number | null): string {
  return value === null ? "unknown (null)" : String(value);
}

function formatField(label: string, value: string, width: number): string {
  const padded = label.length < width ? label.padEnd(width) : `${label} `;
  return `  ${padded}${value}`;
}

function formatResultBlock(result: AssessmentResultRecord): string[] {
  const lines: string[] = [];
  const header =
    result.status === "accepted"
      ? `Accepted Result (${result.resultId})`
      : `Rejected Diagnostic Output (${result.resultId} — NOT accepted)`;
  lines.push(header);
  lines.push(
    formatField("Mock result:", result.syntheticMock ? "YES (synthetic mock adapter — not real LLM intelligence)" : "no", 13),
  );
  lines.push(
    formatField(
      "Adapter:",
      `${result.adapterId} (model: ${result.modelIdentity ?? "unknown (null)"})`,
      13,
    ),
  );

  if (result.draft !== null) {
    const d = result.draft;
    lines.push(formatField("Claim ID:", d.claimId, 13));
    lines.push(formatField("Label:", d.domainLabel, 13));
    lines.push(
      formatField(
        "Metadata:",
        `basis=${d.basis} | certainty=${d.certainty} | severity=${d.severity} | exploitability=${d.exploitability}`,
        13,
      ),
    );
    lines.push(formatField("Statement:", d.statement, 13));

    if (d.supportingCitations.length > 0) {
      lines.push("  Supporting Citations:");
      for (const c of d.supportingCitations) {
        lines.push(`    - [${c.role}] ${c.evidenceId} ${c.locator} (${c.contentHash})`);
      }
    } else {
      lines.push("  Supporting Citations: none");
    }

    if (d.contradictoryCitations.length > 0) {
      lines.push("  Contradictory Citations:");
      for (const c of d.contradictoryCitations) {
        lines.push(`    - [${c.role}] ${c.evidenceId} ${c.locator} (${c.contentHash})`);
      }
    }

    if (d.missingPrerequisites.length > 0) {
      lines.push("  Missing Prerequisites / Uncertainty:");
      for (const mp of d.missingPrerequisites) {
        lines.push(`    - [${mp.code}] ${mp.description}`);
      }
    }

    if (d.limitations.length > 0) {
      lines.push("  Limitations:");
      for (const lim of d.limitations) {
        lines.push(`    - ${lim}`);
      }
    }
  }

  if (result.structuralIssues.length > 0) {
    lines.push("  Structural Validation Issues:");
    for (const issue of result.structuralIssues) {
      lines.push(`    - [${issue.code}] ${issue.message}`);
    }
  }
  if (result.domainSupport !== null && !result.domainSupport.supported) {
    lines.push("  Domain Support Issues:");
    for (const issue of result.domainSupport.issues) {
      lines.push(`    - [${issue.code}] ${issue.message}`);
    }
  }

  return lines;
}

export function formatRunOutcome(outcome: RunExecutionOutcome): string {
  const lines: string[] = [];
  lines.push("ODYSSEY Run Summary");
  lines.push(formatField("Mission:", outcome.missionId, 10));
  lines.push(formatField("Run:", outcome.runId ?? "(unpersisted)", 10));
  lines.push(formatField("State:", outcome.state, 10));

  if (outcome.run !== null) {
    const p = outcome.run.pinned;
    lines.push(
      formatField(
        "Pinned:",
        `${p.domainId}@${p.domainRevision} (DCS ${p.dcsVersion}) question=${p.questionId}`,
        10,
      ),
    );
    if (outcome.run.parentRunId !== null) {
      lines.push(formatField("Parent:", `${outcome.run.parentRunId} (linked reassessment)`, 10));
    }
    lines.push(
      formatField(
        "Limits:",
        `soft=${p.limits.softBudget} hard=${p.limits.hardLimit} capacity=${p.limits.modelContextCapacity}`,
        10,
      ),
    );
  }

  if (outcome.acceptedResult !== null) {
    lines.push("");
    lines.push(...formatResultBlock(outcome.acceptedResult));
  }

  if (outcome.rejectedResult !== null) {
    lines.push("");
    lines.push(...formatResultBlock(outcome.rejectedResult));
  }

  for (const ctx of [outcome.contextProvenance, outcome.salContextProvenance]) {
    if (!ctx) continue;
    lines.push("");
    lines.push((ctx.consumer ?? "hal").toUpperCase() + " Context & Accounting (Labeled Estimate — Not Exact Provider Tokens)");
    lines.push(`  Estimator: ${ctx.estimatorId}`);
    lines.push(
      `  Estimated Units: total=${ctx.estimatedTotalUnits} (instructions=${ctx.instructionUnits}, required=${ctx.requiredEvidenceUnits}, selected=${ctx.selectedEvidenceUnits})`,
    );
    lines.push(
      `  Soft Budget Exceeded: ${String(ctx.softBudgetExceeded)} | Required Context Blocked: ${String(ctx.requiredContextBlocked)}`,
    );
    lines.push(...explicitReferenceOmissions(ctx));
    if (ctx.omissions.length > 0) {
      lines.push("  Context Omissions:");
      for (const om of ctx.omissions) {
        lines.push(`    - ${om.sourceId} (${om.artifactKind}): ${om.reason}`);
      }
    }
  }

  if (outcome.usage.length > 0) {
    const agg = aggregateUsageRecords(outcome.usage);
    lines.push(
      `  Aggregated Usage: ops=${agg.operationCount} est_in=${agg.totalEstimatedInputUnits} est_out=${formatOptionalCount(agg.totalEstimatedOutputUnits)} provider_in=${formatOptionalCount(agg.totalProviderInputTokens)} provider_out=${formatOptionalCount(agg.totalProviderOutputTokens)}`,
    );
    if (agg.providerOperationsCount > 0) {
      lines.push(
        `  Provider Telemetry: requests=${agg.totalProviderRequests} latency_ms=${formatOptionalCount(agg.totalProviderLatencyMs)} uncached=${formatOptionalCount(agg.reportedProviderUncachedInputTokens)} cache_read=${formatOptionalCount(agg.reportedProviderCacheReadTokens)} cache_write=${formatOptionalCount(agg.reportedProviderCacheWriteTokens)} reasoning=${formatOptionalCount(agg.reportedProviderReasoningTokens)}`,
      );
    }
  }

  if (outcome.latestCheckpoint !== null) {
    const chk = outcome.latestCheckpoint;
    lines.push("");
    lines.push(
      `Checkpoint: ${chk.checkpointId} (seq=${chk.sequence}, stage=${chk.stage}, resumable=${String(chk.resumable)}, evidence=${chk.committedEvidenceIds.length})`,
    );
  }

  if (outcome.failure !== null) {
    lines.push("");
    lines.push("Failure / Diagnostic Detail");
    lines.push(`  Code: ${outcome.failure.code} (stage: ${outcome.failure.stage})`);
    lines.push(`  Message: ${outcome.failure.message}`);
    lines.push(
      `  Resumable: ${String(outcome.resumable)} | Checkpoint Survived: ${String(outcome.checkpointSurvived)} | HAL Invoked: ${String(outcome.halInvoked)}`,
    );
  }

  return lines.join("\n");
}

export function formatInspectionView(view: RunInspectionView): string {
  const lines: string[] = [];
  lines.push("ODYSSEY Mission & Run Inspection");
  lines.push(`  Mission: ${view.mission.missionId} — ${view.mission.objective}`);
  lines.push(`  Run: ${view.run.runId} | State: ${view.run.state}`);
  if (view.run.parentRunId !== null) {
    lines.push(`  Parent Run: ${view.run.parentRunId}`);
  }
  lines.push(
    `  Pinned: ${view.run.pinned.domainId}@${view.run.pinned.domainRevision} (DCS ${view.run.pinned.dcsVersion}) question=${view.run.pinned.questionId}`,
  );
  lines.push(`  Settings Hash: ${view.run.pinned.effectiveSettingsHash}`);
  lines.push(
    `  Limits: soft=${view.run.pinned.limits.softBudget} hard=${view.run.pinned.limits.hardLimit} capacity=${view.run.pinned.limits.modelContextCapacity}`,
  );

  lines.push("");
  lines.push(`Evidence Records (${view.evidence.length}):`);
  for (const ev of view.evidence) {
    const ingestedBy = ev.runId !== view.run.runId ? ` ingested-by=${ev.runId}` : "";
    lines.push(
      `  - ${ev.evidenceId} [${ev.artifactKind} ${ev.mediaType}] source=${ev.provenance.sourceId} bytes=${ev.byteLength} hash=${ev.contentHash}${ingestedBy}`,
    );
  }

  if (view.unsupportedRepresentations.length > 0) {
    lines.push("");
    lines.push(`Unsupported Representations (${view.unsupportedRepresentations.length}):`);
    for (const u of view.unsupportedRepresentations) {
      lines.push(
        `  - ${u.sourceId} [${u.artifactKind} ${u.mediaType}] required=${String(u.requiredByQuestion)}: ${u.reason}`,
      );
    }
  }

  if (view.acceptedResults.length > 0) {
    lines.push("");
    for (const r of view.acceptedResults) {
      lines.push(...formatResultBlock(r));
    }
  }

  if (view.rejectedResults.length > 0) {
    lines.push("");
    for (const r of view.rejectedResults) {
      lines.push(...formatResultBlock(r));
    }
  }

  for (const consumer of ["hal", "sal"] as const) {
    const latest = latestContextSnapshot(view.contextSnapshots, consumer);
    if (!latest) continue;
    lines.push("");
    lines.push(`Latest Context Snapshot (${latest.snapshotId}) — ${consumer.toUpperCase()}:`);
    lines.push(
      `  Estimator: ${latest.estimatorId} | Total: ${latest.estimatedTotalUnits} | Soft exceeded: ${String(latest.softBudgetExceeded)} | Blocked: ${String(latest.requiredContextBlocked)}`,
    );
    lines.push(...explicitReferenceOmissions(latest));
    if (latest.omissions.length > 0) {
      lines.push("  Omissions:");
      for (const om of latest.omissions) {
        lines.push(`    - ${om.sourceId} (${om.artifactKind}): ${om.reason}`);
      }
    }
  }

  if (view.usage.length > 0) {
    const agg = aggregateUsageRecords(view.usage);
    lines.push("");
    lines.push(
      `Usage Summary: ops=${agg.operationCount} est_in=${agg.totalEstimatedInputUnits} est_out=${formatOptionalCount(agg.totalEstimatedOutputUnits)} provider_in=${formatOptionalCount(agg.totalProviderInputTokens)} provider_out=${formatOptionalCount(agg.totalProviderOutputTokens)}`,
    );
    if (agg.providerOperationsCount > 0) {
      lines.push(
        `  Provider Telemetry: requests=${agg.totalProviderRequests} latency_ms=${formatOptionalCount(agg.totalProviderLatencyMs)} uncached=${formatOptionalCount(agg.reportedProviderUncachedInputTokens)} cache_read=${formatOptionalCount(agg.reportedProviderCacheReadTokens)} cache_write=${formatOptionalCount(agg.reportedProviderCacheWriteTokens)} reasoning=${formatOptionalCount(agg.reportedProviderReasoningTokens)}`,
      );
    }
  }

  lines.push("");
  lines.push(`Checkpoints (${view.checkpoints.length}):`);
  for (const chk of view.checkpoints) {
    lines.push(
      `  - #${chk.sequence} ${chk.checkpointId} stage=${chk.stage} resumable=${String(chk.resumable)} evidence=${chk.committedEvidenceIds.length}${chk.note ? ` (${chk.note})` : ""}`,
    );
  }

  if (view.run.failure !== null) {
    lines.push("");
    lines.push("Failure:");
    lines.push(
      `  [${view.run.failure.code}] (${view.run.failure.stage}) ${view.run.failure.message}`,
    );
  }

  lines.push("");
  lines.push(`Audit Log (${view.audit.length} entries):`);
  for (const a of view.audit) {
    lines.push(
      `  - [${a.decision.toUpperCase()}] (${a.category}) ${a.action} -> ${a.reasonCode}: ${a.reason}`,
    );
  }

  return lines.join("\n");
}

export function formatDomains(capabilities: readonly DomainCapability[]): string {
  const lines: string[] = [];
  lines.push(`ODYSSEY Registered DISCOVERY Domains (${capabilities.length})`);
  for (const cap of capabilities) {
    const d = cap.declaration;
    lines.push("");
    lines.push(`- ${d.domainId}@${d.domainRevision} (DCS ${d.dcsVersion}, status=${d.status})`);
    lines.push(`  Implemented questions: ${d.implementedQuestionIds.join(", ") || "none"}`);
    lines.push(
      `  Declared questions: ${d.questions.map((q) => q.questionId).join(", ")}`,
    );
    lines.push(`  Artifact kinds: ${d.supportedArtifactKinds.join(", ")}`);
    lines.push(`  Media types: ${d.supportedMediaTypes.join(", ")}`);
    lines.push(`  Allowed operations: ${d.allowedOperations.join(", ")}`);
    lines.push(`  Forbidden operations: ${d.forbiddenOperations.join(", ")}`);
  }
  return lines.join("\n");
}

export function formatMissions(
  missions: readonly { readonly mission: MissionRecord; readonly runs: readonly RunRecord[] }[],
): string {
  const lines: string[] = [];
  lines.push(`ODYSSEY Persisted Missions (${missions.length})`);
  if (missions.length === 0) {
    lines.push("  (no missions persisted yet)");
    return lines.join("\n");
  }
  for (const entry of missions) {
    lines.push("");
    lines.push(`- ${entry.mission.missionId}: ${entry.mission.objective}`);
    if (entry.runs.length === 0) {
      lines.push("    (no runs)");
      continue;
    }
    for (const run of entry.runs) {
      lines.push(
        `    * ${run.runId} [${run.state}] ${run.pinned.domainId}@${run.pinned.domainRevision}#${run.pinned.questionId}${run.parentRunId ? ` (parent=${run.parentRunId})` : ""}`,
      );
    }
  }
  return lines.join("\n");
}

export function formatCancelOutcome(outcome: CancelRunOutcome): string {
  return [
    "ODYSSEY Cancellation Result",
    `  Recorded: ${String(outcome.recorded)} | Transitioned to cancelled: ${String(outcome.transitionedToCancelled)}`,
    `  State: ${outcome.run?.state ?? "not-found"}`,
    `  Message: ${outcome.message}`,
  ].join("\n");
}

export function formatConversationOutcome(outcome: ConversationOutcome): string {
  if (!outcome.result.ok) {
    return [
      "ODYSSEY HAL Conversation Error",
      `  Mission: ${outcome.missionId}`,
      `  Error: [${outcome.result.errorCode}] ${outcome.result.message}`,
    ].join("\n");
  }
  return [
    "ODYSSEY HAL Conversation",
    `  Mission: ${outcome.missionId}`,
    `  Adapter: ${outcome.result.adapterIdentity.adapterId} | Model: ${outcome.result.adapterIdentity.modelIdentity} | Synthetic mock: ${String(outcome.result.adapterIdentity.syntheticMock)}`,
    `  Reply: ${outcome.result.output.message}`,
  ].join("\n");
}

export function formatChatTurnFooter(
  outcome: ChatTurnOutcome,
  options?: { readonly includeReply?: boolean },
): string {
  const lines: string[] = [];
  const convId = outcome.conversation?.conversationId ?? "(none)";
  if (!outcome.ok) {
    lines.push("ODYSSEY Chat Error");
    lines.push(formatField("Mission:", outcome.missionId, 14));
    lines.push(formatField("Conversation:", convId, 14));
    lines.push(
      formatField(
        "Error:",
        `[${outcome.errorCode ?? "error"}] ${outcome.errorMessage ?? "Unknown chat error"}`,
        14,
      ),
    );
  } else {
    if (options?.includeReply && outcome.assistantMessage !== null) {
      lines.push(outcome.assistantMessage.content);
      lines.push("");
    }
    lines.push("---");
    lines.push(
      `Conversation: ${convId} (mission=${outcome.missionId}${outcome.conversation?.linkedRunId ? `, linked_run=${outcome.conversation.linkedRunId}` : ""})`,
    );
    if (outcome.result !== null) {
      const id = outcome.result.adapterIdentity;
      const streamed = outcome.result.telemetry?.streamed ?? false;
      lines.push(
        `HAL: ${id.adapterId} | model=${id.modelIdentity} | synthetic_mock=${String(id.syntheticMock)} | streamed=${String(streamed)}`,
      );
    }
  }

  if (outcome.omissions.length > 0) {
    lines.push(`Context Omissions (${outcome.omissions.length}):`);
    for (const om of outcome.omissions) {
      lines.push(`  - ${om.sourceId}: ${om.reason}`);
    }
  }

  if (outcome.usage.length > 0) {
    const agg = aggregateUsageRecords(outcome.usage);
    lines.push(
      `Usage: ops=${agg.operationCount} est_in=${agg.totalEstimatedInputUnits} est_out=${formatOptionalCount(agg.totalEstimatedOutputUnits)} provider_in=${formatOptionalCount(agg.totalProviderInputTokens)} provider_out=${formatOptionalCount(agg.totalProviderOutputTokens)} requests=${agg.totalProviderRequests} latency_ms=${formatOptionalCount(agg.totalProviderLatencyMs)}`,
    );
    if (agg.providerOperationsCount > 0) {
      lines.push(
        `  Breakdown: uncached=${formatOptionalCount(agg.reportedProviderUncachedInputTokens)} cache_read=${formatOptionalCount(agg.reportedProviderCacheReadTokens)} cache_write=${formatOptionalCount(agg.reportedProviderCacheWriteTokens)} reasoning=${formatOptionalCount(agg.reportedProviderReasoningTokens)}`,
      );
    }
  }

  return lines.join("\n");
}

export function formatConversationList(
  missionId: string,
  conversations: readonly ConversationRecord[],
): string {
  const lines: string[] = [];
  lines.push(`ODYSSEY Persisted Conversations (mission=${missionId}, count=${conversations.length})`);
  if (conversations.length === 0) {
    lines.push("  (no conversations persisted yet)");
    return lines.join("\n");
  }
  for (const conv of conversations) {
    lines.push(
      `  - ${conv.conversationId}: ${conv.title} (updated=${conv.updatedAt}${conv.linkedRunId ? `, run=${conv.linkedRunId}` : ""})`,
    );
  }
  return lines.join("\n");
}

export function formatConversationHistory(params: {
  readonly conversation: ConversationRecord;
  readonly messages: readonly ConversationMessage[];
  readonly usage: readonly UsageRecord[];
}): string {
  const lines: string[] = [];
  lines.push(`ODYSSEY Conversation ${params.conversation.conversationId}`);
  lines.push(formatField("Mission:", params.conversation.missionId, 12));
  lines.push(formatField("Title:", params.conversation.title, 12));
  if (params.conversation.linkedRunId !== null) {
    lines.push(formatField("Linked Run:", params.conversation.linkedRunId, 12));
  }
  lines.push(formatField("Created:", params.conversation.createdAt, 12));
  lines.push(formatField("Updated:", params.conversation.updatedAt, 12));
  lines.push("");
  lines.push(`Messages (${params.messages.length}):`);
  for (const msg of params.messages) {
    const attr =
      msg.attribution !== null
        ? ` [${msg.attribution.adapterId} / ${msg.attribution.modelIdentity}${msg.attribution.syntheticMock ? " MOCK" : ""}]`
        : "";
    lines.push(`  #${msg.sequence} ${msg.role.toUpperCase()}${attr} (${msg.createdAt}):`);
    for (const contentLine of msg.content.split("\n")) {
      lines.push(`    ${contentLine}`);
    }
  }
  if (params.usage.length > 0) {
    const agg = aggregateUsageRecords(params.usage);
    lines.push("");
    lines.push(
      `Usage Summary: ops=${agg.operationCount} est_in=${agg.totalEstimatedInputUnits} est_out=${formatOptionalCount(agg.totalEstimatedOutputUnits)} provider_in=${formatOptionalCount(agg.totalProviderInputTokens)} provider_out=${formatOptionalCount(agg.totalProviderOutputTokens)} requests=${agg.totalProviderRequests} latency_ms=${formatOptionalCount(agg.totalProviderLatencyMs)}`,
    );
  }
  return lines.join("\n");
}

export function formatHalProfilesView(params: {
  readonly configPath: string | null;
  readonly defaultProfile: string | null;
  readonly profiles: readonly ProviderProfile[];
  readonly selectedSnapshot: EffectiveProviderSettingsSnapshot | null;
}): string {
  const lines: string[] = [];
  lines.push("ODYSSEY HAL Provider Configuration (M1 Opt-In)");
  lines.push(
    formatField(
      "Config file:",
      params.configPath ?? "(none — using built-in presets; create .odyssey/hal.json to customize)",
      18,
    ),
  );
  lines.push(
    formatField(
      "Default profile:",
      params.defaultProfile ?? "mock (offline M0 default; pass --hal-profile <id> to opt in)",
      18,
    ),
  );
  lines.push(
    formatField(
      "Credential rule:",
      "API keys are NEVER stored in config, SQLite, or audits; env vars are read only at invocation time.",
      18,
    ),
  );
  lines.push("");
  lines.push(`Available Provider Profiles (${params.profiles.length}):`);
  for (const p of params.profiles) {
    const authHeader =
      p.authHeader ?? (p.protocol === "anthropic" ? "x-api-key" : "Authorization");
    const authPrefix =
      p.authPrefix ?? (p.protocol === "anthropic" ? "" : "Bearer ");
    const timeoutMs = p.timeoutMs ?? DEFAULT_PROVIDER_TIMEOUT_MS;
    const maxRetries = p.maxRetries ?? DEFAULT_PROVIDER_MAX_RETRIES;
    lines.push(`  - ${p.id} (${p.label})`);
    lines.push(
      `      protocol=${p.protocol} | model=${p.model} | base_url=${p.baseUrl}`,
    );
    lines.push(
      `      api_key_env=${p.apiKeyEnv ?? "(none required)"} | auth_header=${authHeader}${authPrefix ? ` (${authPrefix.trim()})` : ""} | timeout=${timeoutMs}ms | max_retries=${maxRetries}`,
    );
    if (p.suggestedModels && p.suggestedModels.length > 0) {
      lines.push(`      suggested_models=${p.suggestedModels.join(", ")}`);
    }
    if (p.notes) {
      lines.push(`      note=${p.notes}`);
    }
  }

  if (params.selectedSnapshot !== null) {
    const s = params.selectedSnapshot;
    lines.push("");
    lines.push("Selected Effective Provider Snapshot (Non-Secret):");
    lines.push(
      `  profile=${s.profileId} | protocol=${s.protocol} | host=${s.host} | model=${s.model} | api_key_env=${s.apiKeyEnv ?? "(none)"}`,
    );
  }

  lines.push("");
  lines.push(
    "Note on subscription / coding-plan tokens: Z.AI GLM Coding Plan endpoints (/api/coding/paas/v4 and /api/anthropic)",
  );
  lines.push(
    "are documented by Z.AI for coding scenarios with dedicated coding-plan keys; verify your plan terms before use.",
  );

  return lines.join("\n");
}

export function formatModelsOutcome(
  result: ProviderModelDiscoveryResult,
  profile: ProviderProfile,
): string {
  const lines: string[] = [];
  lines.push(`ODYSSEY Provider Models (${profile.id} / ${profile.protocol})`);
  lines.push(formatField("Base URL:", profile.baseUrl, 14));
  lines.push(formatField("Default Model:", profile.model, 14));
  lines.push(formatField("Latency (ms):", String(result.latencyMs), 14));
  if (!result.ok) {
    lines.push(
      formatField("Error:", `[${result.errorCode}] ${result.message}`, 14),
    );
    if (result.fallbackModels.length > 0) {
      lines.push("");
      lines.push("Profile Suggested Models (NOT live API results):");
      for (const m of result.fallbackModels) {
        lines.push(`  - ${m.id}`);
      }
    }
    return lines.join("\n");
  }
  lines.push(formatField("Source:", result.source, 14));
  if (result.note) {
    lines.push(formatField("Note:", result.note, 14));
  }
  lines.push("");
  lines.push(`Models (${result.models.length}):`);
  for (const m of result.models) {
    lines.push(`  - ${m.id}${m.ownedBy ? ` (owner=${m.ownedBy})` : ""}`);
  }
  return lines.join("\n");
}

export function formatHalTestOutcome(params: {
  readonly ok: boolean;
  readonly snapshot: EffectiveProviderSettingsSnapshot;
  readonly reply: string | null;
  readonly errorCode: string | null;
  readonly errorMessage: string | null;
  readonly usage: UsageRecord | null;
}): string {
  const lines: string[] = [];
  lines.push("ODYSSEY HAL Provider Connectivity Test");
  lines.push(formatField("Status:", params.ok ? "OK" : "FAILED", 14));
  lines.push(formatField("Profile:", params.snapshot.profileId, 14));
  lines.push(formatField("Protocol:", params.snapshot.protocol, 14));
  lines.push(formatField("Host:", params.snapshot.host, 14));
  lines.push(formatField("Model:", params.snapshot.model, 14));
  lines.push(formatField("API Key Env:", params.snapshot.apiKeyEnv ?? "(none)", 14));
  if (params.reply !== null) {
    lines.push(formatField("Reply:", params.reply, 14));
  }
  if (params.errorMessage !== null) {
    lines.push(
      formatField("Error:", `[${params.errorCode ?? "error"}] ${params.errorMessage}`, 14),
    );
  }
  if (params.usage !== null) {
    const t = params.usage.telemetry;
    lines.push(
      formatField(
        "Telemetry:",
        `requests=${t?.requestCount ?? 0} http_status=${formatOptionalCount(t?.httpStatus ?? null)} latency_ms=${formatOptionalCount(t?.latencyMs ?? null)} provider_in=${formatOptionalCount(params.usage.providerTokens.input)} provider_out=${formatOptionalCount(params.usage.providerTokens.output)}`,
        14,
      ),
    );
  }
  return lines.join("\n");
}

export function formatUsageReport(params: {
  readonly scopeLabel: string;
  readonly records: readonly UsageRecord[];
}): string {
  const lines: string[] = [];
  const agg = aggregateUsageRecords(params.records);
  lines.push(`ODYSSEY Resource Accounting (${params.scopeLabel})`);
  lines.push(formatField("Records:", String(agg.operationCount), 22));
  lines.push(
    formatField(
      "Estimator IDs:",
      agg.estimatorIds.length > 0 ? agg.estimatorIds.join(", ") : "none",
      22,
    ),
  );
  lines.push(
    formatField(
      "Estimated Units:",
      `input=${agg.totalEstimatedInputUnits} | output=${formatOptionalCount(agg.totalEstimatedOutputUnits)}`,
      22,
    ),
  );
  lines.push(
    formatField(
      "Provider Calls:",
      `ops=${agg.providerOperationsCount} (reported=${agg.providerReportedOperations}, unreported=${agg.unreportedProviderOperationsCount}) | requests=${agg.totalProviderRequests} | latency_ms=${formatOptionalCount(agg.totalProviderLatencyMs)}`,
      22,
    ),
  );
  lines.push(
    formatField(
      "Provider Tokens:",
      `input=${formatOptionalCount(agg.totalProviderInputTokens)} | output=${formatOptionalCount(agg.totalProviderOutputTokens)}`,
      22,
    ),
  );
  lines.push(
    formatField(
      "Reported Breakdown:",
      `input=${formatOptionalCount(agg.reportedProviderInputTokens)} | uncached=${formatOptionalCount(agg.reportedProviderUncachedInputTokens)} | cache_read=${formatOptionalCount(agg.reportedProviderCacheReadTokens)} | cache_write=${formatOptionalCount(agg.reportedProviderCacheWriteTokens)} | output=${formatOptionalCount(agg.reportedProviderOutputTokens)} | reasoning=${formatOptionalCount(agg.reportedProviderReasoningTokens)}`,
      22,
    ),
  );
  lines.push(
    formatField(
      "Overlap Semantics:",
      agg.overlapSemanticsSeen.length > 0 ? agg.overlapSemanticsSeen.join("; ") : "none",
      22,
    ),
  );

  if (params.records.length > 0) {
    lines.push("");
    lines.push("Operations:");
    for (const rec of params.records) {
      const scope = rec.runId
        ? `run=${rec.runId}`
        : rec.conversationId
          ? `conv=${rec.conversationId}`
          : "mission-level";
      const telemetryStr = rec.telemetry
        ? ` reqs=${rec.telemetry.requestCount} status=${formatOptionalCount(rec.telemetry.httpStatus)} latency_ms=${formatOptionalCount(rec.telemetry.latencyMs)} streamed=${String(rec.telemetry.streamed)}`
        : "";
      lines.push(
        `  - [${rec.recordedAt}] ${rec.operation} (${scope}) adapter=${rec.adapterId} model=${rec.modelIdentity ?? "unknown (null)"} mock=${String(rec.syntheticMock)} est_in=${formatOptionalCount(rec.estimatedInputUnits)} est_out=${formatOptionalCount(rec.estimatedOutputUnits)} prov_in=${formatOptionalCount(rec.providerTokens.input)} prov_out=${formatOptionalCount(rec.providerTokens.output)}${telemetryStr}`,
      );
    }
  }

  return lines.join("\n");
}
