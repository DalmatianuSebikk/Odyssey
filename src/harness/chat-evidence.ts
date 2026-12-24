/**
 * Single-owner helper for persisting interactive chat tool outputs and
 * historical conversation transcripts/receipts into MONOLITH mission evidence.
 *
 * Security invariants:
 * - Never writes evidence into `general` or replay-only missions.
 * - Deterministic evidence IDs make repeated backfills idempotent without
 *   hash-conflict errors or duplicate records.
 * - Bounded raw payload size (<= 64 KiB per record).
 */

import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import {
  CHAT_COMMAND_CAPABILITY,
  CHAT_MCP_CAPABILITY,
  CHAT_PYTHON_CAPABILITY,
  M0_DEFAULT_LIMITS,
} from "../chandra/policy.ts";
import {
  hashCanonicalValue,
  sha256Digest,
  type AcquisitionMethod,
  type ConversationId,
  type EvidenceId,
  type MissionId,
  type RunId,
} from "../contracts/index.ts";
import type { MonolithStore } from "../monolith/index.ts";
import { detectAutoMission } from "./auto-mission.ts";

const MAX_CHAT_EVIDENCE_BYTES = 65_536;
const MAX_BACKFILL_RECEIPTS = 32;

function ensureChatOpsRun(store: MonolithStore, missionId: MissionId, now: string): RunId {
  const mission = store.getMission(missionId);
  if (!mission) {
    throw new Error(`Mission "${missionId}" does not exist.`);
  }
  const runId = `chat-ops-${sha256Digest(missionId).slice(0, 12)}` as RunId;
  if (!store.getRun(missionId, runId)) {
    const pinned = {
      objective: mission.objective,
      domainId: "interactive-chat-ops",
      domainRevision: "1.0.0",
      dcsVersion: "1.0.0",
      questionId: "interactive-operational-evidence",
      limits: M0_DEFAULT_LIMITS,
      allowedCapabilities: [CHAT_COMMAND_CAPABILITY, CHAT_PYTHON_CAPABILITY, CHAT_MCP_CAPABILITY],
      effectiveSettingsHash: hashCanonicalValue({ missionId, runId, domainId: "interactive-chat-ops" }),
    };
    store.createRun({
      runId,
      missionId,
      parentRunId: null,
      state: "pending",
      pinned,
      createdAt: now,
      updatedAt: now,
      completedAt: null,
      failure: null,
      cancellationRequestedAt: null,
      cancellationReason: null,
    });
  }
  return runId;
}

function serializeBoundedPayload(payload: Record<string, unknown>): string {
  let rawContent = JSON.stringify(payload, null, 2);
  if (Buffer.byteLength(rawContent) > MAX_CHAT_EVIDENCE_BYTES) {
    const excerpt = rawContent.slice(0, MAX_CHAT_EVIDENCE_BYTES - 512);
    rawContent = JSON.stringify(
      {
        tool: payload["tool"] ?? null,
        conversationId: payload["conversationId"] ?? null,
        truncatedForEvidenceStore: true,
        excerpt,
      },
      null,
      2,
    ).slice(0, MAX_CHAT_EVIDENCE_BYTES);
  }
  return rawContent;
}

/**
 * Persist one verified interactive chat tool output into MONOLITH mission evidence.
 * Returns the saved `EvidenceId`, or `null` when skipped (`general`, replay-only, or error).
 */
export function persistChatToolEvidence(
  store: MonolithStore,
  missionId: string,
  entry: {
    readonly artifactKind: "chat-command-output" | "chat-python-output" | "chat-mcp-output";
    readonly acquisitionMethod: AcquisitionMethod;
    readonly sourceId: string;
    readonly payload: Record<string, unknown>;
    readonly evidenceId?: string;
  },
): string | null {
  if (!missionId || missionId === "general" || store.replayOnly(missionId)) return null;
  if (!store.getMission(missionId as MissionId)) return null;
  try {
    const now = new Date().toISOString();
    const runId = ensureChatOpsRun(store, missionId as MissionId, now);
    const rawContent = serializeBoundedPayload(entry.payload);
    const evidenceId = (entry.evidenceId ?? `ev-chat-${randomUUID().slice(0, 12)}`) as EvidenceId;
    if (store.getEvidence(missionId as MissionId, evidenceId)) {
      return evidenceId;
    }
    store.ingestEvidence(missionId as MissionId, runId, {
      evidenceId,
      missionId: missionId as MissionId,
      runId,
      artifactKind: entry.artifactKind,
      mediaType: "application/json",
      basis: "observed",
      synthetic: false,
      trustClass: "untrusted-artifact",
      contentHash: sha256Digest(rawContent),
      byteLength: Buffer.byteLength(rawContent),
      rawContent,
      provenance: {
        sourceId: entry.sourceId.slice(0, 160),
        sourcePath: null,
        sourceRevision: null,
        acquisitionMethod: entry.acquisitionMethod,
        capturedAt: now,
        ingestedAt: now,
        derivationLinks: [],
        relationships: [],
      },
    });
    return evidenceId;
  } catch {
    return null;
  }
}

export interface SaveConversationEvidenceResult {
  readonly missionId: string;
  readonly createdMission: boolean;
  readonly savedCount: number;
  readonly skippedCount: number;
  readonly evidenceIds: readonly string[];
  readonly totalEvidence: number;
}

/**
 * Save a conversation's history/conclusions and backfill prior chat tool audit
 * receipts into a MONOLITH mission's `evidence_records`.
 */
export function saveConversationToEvidence(
  store: MonolithStore,
  options: {
    readonly sourceMissionId: string;
    readonly conversationId: string;
    readonly destinationMissionId?: string | null;
    readonly now?: string;
  },
): SaveConversationEvidenceResult {
  const now = options.now ?? new Date().toISOString();
  const sourceMissionId = options.sourceMissionId as MissionId;
  const conversationId = options.conversationId as ConversationId;
  const conversation = store.getConversation(sourceMissionId, conversationId);
  if (!conversation) {
    throw new Error("Conversation not found.");
  }
  const messages = store.listConversationMessages(sourceMissionId, conversationId);
  if (messages.length === 0) {
    throw new Error("This chat has no messages to save yet.");
  }

  let targetMissionId = options.destinationMissionId?.trim() || (sourceMissionId !== "general" ? sourceMissionId : "");
  let createdMission = false;

  if (!targetMissionId || targetMissionId === "general") {
    const firstOperatorText = messages
      .filter((m) => m.role === "operator")
      .map((m) => m.content)
      .join("\n");
    const detected = detectAutoMission(firstOperatorText);
    if (!detected) {
      throw new Error("Choose a destination mission to save evidence from a General chat.");
    }
    targetMissionId = detected.missionId;
    if (!store.getMission(targetMissionId as MissionId)) {
      store.createMission({
        missionId: targetMissionId as MissionId,
        missionFamily: detected.missionFamily,
        title: detected.title,
        objective: detected.objective,
        createdAt: now,
        updatedAt: now,
      });
      createdMission = true;
    }
  }

  if (store.replayOnly(targetMissionId)) {
    throw new Error(`Mission "${targetMissionId}" is read-only and cannot accept new evidence.`);
  }
  if (!store.getMission(targetMissionId as MissionId)) {
    throw new Error(`Destination mission "${targetMissionId}" was not found.`);
  }

  const runId = ensureChatOpsRun(store, targetMissionId as MissionId, now);
  const savedIds: string[] = [];
  let skippedCount = 0;

  // 1) Persist a bounded structured snapshot of the conversation history & conclusions.
  // Keep recent messages in full (newest findings/reports first if huge) plus opening prompt.
  const formattedMessages = messages.map((m) => ({
    sequence: m.sequence,
    role: m.role,
    createdAt: m.createdAt,
    content: m.content.slice(0, 8192),
  }));
  const transcriptPayload: Record<string, unknown> = {
    type: "chat-conversation-history",
    sourceMissionId,
    conversationId,
    title: conversation.title,
    messageCount: messages.length,
    capturedAt: now,
    messages: formattedMessages,
  };
  let rawTranscript = JSON.stringify(transcriptPayload, null, 2);
  if (Buffer.byteLength(rawTranscript) > MAX_CHAT_EVIDENCE_BYTES) {
    // Keep opening operator message + as many newest messages as fit inside 64 KiB.
    const opening = formattedMessages.find((m) => m.role === "operator");
    const tail: typeof formattedMessages = [];
    let budget = MAX_CHAT_EVIDENCE_BYTES - 2048;
    if (opening) budget -= Buffer.byteLength(JSON.stringify(opening));
    for (let i = formattedMessages.length - 1; i >= 0; i -= 1) {
      const msg = formattedMessages[i]!;
      if (opening && msg.sequence === opening.sequence) continue;
      const size = Buffer.byteLength(JSON.stringify(msg)) + 8;
      if (size > budget) break;
      tail.unshift(msg);
      budget -= size;
    }
    rawTranscript = serializeBoundedPayload({
      ...transcriptPayload,
      truncatedOlderMessages: true,
      messages: opening ? [opening, ...tail] : tail,
    });
  }

  const transcriptHash = sha256Digest(rawTranscript);
  const transcriptEvidenceId = `ev-chat-hist-${sha256Digest(`${conversationId}:${messages.length}:${transcriptHash}`).slice(0, 12)}` as EvidenceId;
  if (store.getEvidence(targetMissionId as MissionId, transcriptEvidenceId)) {
    skippedCount += 1;
  } else {
    store.ingestEvidence(targetMissionId as MissionId, runId, {
      evidenceId: transcriptEvidenceId,
      missionId: targetMissionId as MissionId,
      runId,
      artifactKind: "chat-conversation-history",
      mediaType: "application/json",
      basis: "observed",
      synthetic: false,
      trustClass: "untrusted-artifact",
      contentHash: transcriptHash,
      byteLength: Buffer.byteLength(rawTranscript),
      rawContent: rawTranscript,
      provenance: {
        sourceId: `chat:${conversationId}#1-${messages.length}`.slice(0, 160),
        sourcePath: null,
        sourceRevision: null,
        acquisitionMethod: "operator-pinned-minimized-projection",
        capturedAt: messages[messages.length - 1]?.createdAt ?? now,
        ingestedAt: now,
        derivationLinks: [],
        relationships: [],
      },
    });
    savedIds.push(transcriptEvidenceId);
  }

  // 2) Backfill prior chat tool audit receipts (command/python) from this mission that pre-dated auto-persistence.
  const auditSources = sourceMissionId === targetMissionId ? [targetMissionId] : [sourceMissionId, targetMissionId];
  const seenJobIds = new Set<string>();
  let backfilled = 0;
  for (const auditMission of auditSources) {
    const audits = store.listAudit(auditMission as MissionId);
    for (const row of audits) {
      if (backfilled >= MAX_BACKFILL_RECEIPTS) break;
      if (row.action !== "chat.command-receipt" && row.action !== "chat.python-receipt") continue;
      const meta = row.metadata;
      if (meta["status"] !== "succeeded") continue;
      const jobId = typeof meta["jobId"] === "string" ? meta["jobId"] : row.auditId;
      if (seenJobIds.has(jobId)) continue;
      seenJobIds.add(jobId);

      const receiptEvidenceId = `ev-chat-rcpt-${sha256Digest(jobId).slice(0, 12)}` as EvidenceId;
      if (store.getEvidence(targetMissionId as MissionId, receiptEvidenceId)) {
        skippedCount += 1;
        continue;
      }
      const isCmd = row.action === "chat.command-receipt";
      const receiptPayload: Record<string, unknown> = {
        type: "backfilled-chat-tool-receipt",
        action: row.action,
        jobId,
        decidedAt: row.decidedAt,
        ...(isCmd && typeof meta["command"] === "string" ? { command: meta["command"] } : {}),
        resultDigest: meta["resultDigest"] ?? null,
        receiptDigest: meta["receiptDigest"] ?? null,
        status: meta["status"],
      };
      const rawReceipt = serializeBoundedPayload(receiptPayload);
      store.ingestEvidence(targetMissionId as MissionId, runId, {
        evidenceId: receiptEvidenceId,
        missionId: targetMissionId as MissionId,
        runId,
        artifactKind: isCmd ? "chat-command-output" : "chat-python-output",
        mediaType: "application/json",
        basis: "observed",
        synthetic: false,
        trustClass: "untrusted-artifact",
        contentHash: sha256Digest(rawReceipt),
        byteLength: Buffer.byteLength(rawReceipt),
        rawContent: rawReceipt,
        provenance: {
          sourceId: (isCmd && typeof meta["command"] === "string" ? `cmd:${meta["command"]}` : `python:receipt:${jobId}`).slice(0, 160),
          sourcePath: null,
          sourceRevision: null,
          acquisitionMethod: isCmd ? "isolated-command-execution" : "isolated-python-execution",
          capturedAt: row.decidedAt,
          ingestedAt: now,
          derivationLinks: [],
          relationships: [],
        },
      });
      savedIds.push(receiptEvidenceId);
      backfilled += 1;
    }
  }

  store.recordAudit({
    auditId: randomUUID(),
    missionId: targetMissionId as MissionId,
    runId,
    category: "validation",
    action: "chat.evidence-saved",
    decision: "allow",
    reasonCode: "operator-chat-evidence-backfill",
    reason: `Saved ${savedIds.length} chat history/receipt evidence record(s) into mission ${targetMissionId}.`,
    decidedAt: now,
    metadata: {
      sourceMissionId,
      conversationId,
      savedCount: savedIds.length,
      skippedCount,
      createdMission,
    },
  });

  return {
    missionId: targetMissionId,
    createdMission,
    savedCount: savedIds.length,
    skippedCount,
    evidenceIds: savedIds,
    totalEvidence: store.missionInventoryCounts(targetMissionId as MissionId).evidenceRecords,
  };
}
