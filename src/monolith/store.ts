import type {TrialEvent} from "../contracts/review-trial.ts";
import type { ArtifactEdition } from "../contracts/work-products.ts";
import {clearReuse} from "../ae35/reuse.ts";
import type {ConversationMemoryRecord,WorkingCheckpoint} from "../contracts/working-context.ts";
import { modes, type InvestigationEvent } from "../contracts/investigation.ts";
import type { MissionDecision } from "../contracts/mission-review.ts";
import { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import type { CaseEvent } from "../contracts/professional.ts";
import { isPrivateEvidenceFormat } from "../extensions/defensive-import.ts";
import { loadTrust, nextAction, resolvePackages, PackageError, type PackageEvent, type TrustKey } from "../extensions/defensive.ts";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import {
  getReasoningNodeId,
  getKnowledgeRecordId,
  deriveStableId,
  hashCanonicalValue,
  isPermittedRunTransition,
  isTerminalRunState,
  sha256Digest,
  type AssessmentResultRecord,
  type AuditRecord,
  type AuthorizedTransition,
  type CheckpointStage,
  type ContextLimits,
  type ContextProvenanceRecord,
  type ConversationAttribution,
  type ConversationId,
  type ConversationMessage,
  type ConversationMessageRole,
  type ConversationRecord,
  type EvidenceId,
  type EvidenceProvenance,
  type EvidenceRecord,
  type ExtensionActivation,
  type ExtensionEvent,
  type ExtensionEventAction,
  type ExtensionLockEntry,
  type ExtensionReviewDecision,
  type ExtensionReviewRecord,
  type ExtensionType,
  type FailureDetail,
  type FoundationalReasoningRecord,
  type IsoTimestamp,
  type KnowledgeLedgerIndexEntry,
  type KnowledgeLedgerRecord,
  type KnowledgeLedgerRecordKind,
  type MissionId,
  type MissionRecord,
  type PinnedRunSettings,
  type PlannedArtifactRef,
  type ReasoningRecordNodeIndexEntry,
  type RunCheckpoint,
  type RunId,
  type RunRecord,
  type RunState,
  type SalAgreement,
  type SalReviewRecord,
  type Sha256Digest,
  type UnsupportedRepresentationRecord,
  type UsageRecord,
  MISSION_FAMILIES,
  type MissionFamily,
  buildSurfaceTargetKey,
  matchesMissionExclusion,
  summarizeSurfaceLedger,
  type MissionExclusionInput,
  type MissionExclusionKind,
  type MissionExclusionRecord,
  type SurfaceEntryKind,
  type SurfaceEntryRecord,
  type SurfaceEntryStatus,
  type SurfaceEntryUpsert,
  type SurfaceLedgerSummary,
  SAL_QUEUE_MAX_PENDING_PER_MISSION,
  summarizeSalQueueItems,
  type SalQueueCompletionInput,
  type SalQueueItemInput,
  type SalQueueItemKind,
  type SalQueueItemRecord,
  type SalQueueStatus,
  type SalQueueSummary,
  type SalQueueVerdict,
} from "../contracts/index.ts";
import { MonolithPersistenceError } from "./errors.ts";
import { assertAssessmentFormat, EngagementLedger } from "./engagement.ts";
import {
  listTerminalRunIds,
  recordKnowledgeLedgerInTx,
  selectKnowledgeLedgerIndex,
  selectKnowledgeRecord,
  selectKnowledgeRecords,
  type RecordKnowledgeLedgerResult,
} from "./knowledge.ts";
import {
  readRunLineage,
  recordReasoningRecordsInTx,
  selectReasoningRecord,
  selectReasoningNodeIndex,
  selectReasoningRecords,
  verifyPermittedHistoricalRunsInTx,
  type RecordReasoningRecordsInput,
  type RecordReasoningRecordsResult,
} from "./reasoning.ts";

export type { RecordKnowledgeLedgerResult, RecordReasoningRecordsInput, RecordReasoningRecordsResult };

export type PersistenceFaultPoint =
  | "ingest-evidence"
  | "commit-result"
  | "write-checkpoint"
  | "transition-run"
  | "write-audit"
  | "record-reasoning"
  | "record-knowledge";

export interface MonolithOptions {
  readonly packageTrust?: readonly TrustKey[];
  readonly team?: {policyDigest:string; initialize?:boolean};
  /** Path to SQLite database file, or `":memory:"` for in-memory testing. */
  readonly dbPath: string;
  /** Optional deterministic fault hook invoked inside transactions before commit (for rollback testing). */
  readonly faultInjector?: (point: PersistenceFaultPoint) => void;
}

export interface IngestEvidenceResult {
  readonly record: EvidenceRecord;
  readonly inserted: boolean;
}

export interface CommitTransitionInput {
  readonly expectedMissionSnapshot?: string;
  readonly transition: AuthorizedTransition;
  readonly failure?: FailureDetail | null;
  readonly checkpoint?: {
    readonly checkpointId: string;
    readonly stage: CheckpointStage;
    readonly committedEvidenceIds: readonly EvidenceId[];
    readonly plannedArtifacts: readonly PlannedArtifactRef[];
    readonly resumable: boolean;
    readonly createdAt: IsoTimestamp;
    readonly note: string | null;
  } | null;
  readonly result?: AssessmentResultRecord | null;
  readonly extraAudits?: readonly AuditRecord[];
  readonly updatedPinned?: PinnedRunSettings | null;
  /** Records how SAL's independent assessment compares with the outcome of this commit (annotation only). */
  readonly salAgreement?: SalAgreementUpdate | null;
}

export interface SalAgreementUpdate {
  readonly agreement: SalAgreement;
  readonly comparedLabel: string | null;
}

export interface CommitTransitionResult {
  readonly run: RunRecord;
  readonly checkpoint: RunCheckpoint | null;
  readonly result: AssessmentResultRecord | null;
}

export interface RunInspectionView {
  readonly mission: MissionRecord;
  readonly run: RunRecord;
  readonly evidence: readonly EvidenceRecord[];
  readonly unsupportedRepresentations: readonly UnsupportedRepresentationRecord[];
  readonly latestCheckpoint: RunCheckpoint | null;
  readonly checkpoints: readonly RunCheckpoint[];
  readonly acceptedResults: readonly AssessmentResultRecord[];
  readonly rejectedResults: readonly AssessmentResultRecord[];
  readonly contextSnapshots: readonly ContextProvenanceRecord[];
  readonly salReview: SalReviewRecord | null;
  readonly usage: readonly UsageRecord[];
  readonly audit: readonly AuditRecord[];
}

export interface CancellationRequestOutcome {
  readonly recorded: boolean;
  readonly run: RunRecord;
}

export interface FailedConversationAttempt {
  readonly attemptId: string;
  readonly missionId: MissionId;
  readonly conversationId: ConversationId;
  readonly afterSequence: number;
  readonly prompt: string;
  readonly errorCode: string;
  readonly errorMessage: string;
  readonly cancelled: boolean;
  readonly createdAt: IsoTimestamp;
}

export interface CommitConversationTurnInput {
  readonly checkpoint?:WorkingCheckpoint;
  readonly expectedMissionSnapshot?: string;
  /** Last sequence in the full append-only history used to compile this turn, or zero for an empty chat. */
  readonly expectedLastSequence: number;
  readonly missionId: MissionId;
  readonly conversationId: ConversationId;
  readonly operatorMessage: {
    readonly messageId: string;
    readonly content: string;
    readonly createdAt: IsoTimestamp;
  };
  readonly assistantMessage?: {
    readonly messageId: string;
    readonly content: string;
    readonly attribution: ConversationAttribution;
    readonly usageId: string | null;
    readonly createdAt: IsoTimestamp;
  } | null;
  readonly usageRecords?: readonly UsageRecord[];
  readonly audits?: readonly AuditRecord[];
}

export interface CommitConversationTurnResult {
  readonly conversation: ConversationRecord;
  readonly operatorMessage: ConversationMessage;
  readonly assistantMessage: ConversationMessage | null;
}

export interface UsageListFilter {
  readonly runId?: RunId;
  readonly conversationId?: ConversationId;
}

interface ConversationRow {
  conversation_id: string;
  mission_id: string;
  title: string;
  linked_run_id: string | null;
  created_at: string;
  updated_at: string;
}

interface ConversationMessageRow {
  message_id: string;
  conversation_id: string;
  mission_id: string;
  sequence: number;
  role: string;
  content: string;
  attribution_json: string | null;
  usage_id: string | null;
  created_at: string;
}

interface TableInfoRow {
  name: string;
  notnull: number;
}

interface MissionRow {
  mission_id: string;
  title: string;
  objective: string;
  created_at: string;
  updated_at: string;
  mission_family?: string | null;
}

interface RunRow {
  run_id: string;
  mission_id: string;
  parent_run_id: string | null;
  state: string;
  pinned_json: string;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
  failure_json: string | null;
  cancellation_requested_at: string | null;
  cancellation_reason: string | null;
}

interface EvidenceRow {
  mission_id: string;
  evidence_id: string;
  run_id: string;
  artifact_kind: string;
  media_type: string;
  basis: string;
  synthetic: number;
  trust_class: string;
  content_hash: string;
  byte_length: number;
  raw_content: string;
  provenance_json: string;
}

interface UnsupportedRow {
  source_id: string;
  artifact_kind: string;
  media_type: string;
  reason: string;
  required_by_question: number;
}

interface PayloadRow {
  payload_json: string;
}

interface AuditRow {
  audit_id: string;
  mission_id: string;
  run_id: string | null;
  category: string;
  action: string;
  decision: string;
  reason_code: string;
  reason: string;
  decided_at: string;
  metadata_json: string;
}

interface ExtensionRow {
  extension_id: string;
  type: string;
  version: string;
  manifest_hash: string;
  content_root: string;
  manifest_json: string;
  activation: string;
  compatibility_json: string;
  installed_at: string;
}

interface ExtensionEventRow {
  sequence: number;
  extension_id: string | null;
  action: string;
  decision: string;
  reason_code: string;
  reason: string;
  recorded_at: string;
}

interface ExtensionReviewRow {
  sequence: number;
  extension_id: string;
  manifest_hash: string;
  decision: string;
  reviewer: string;
  summary: string;
  limitations_json: string;
  recorded_at: string;
}

const SCHEMA_SQL = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS missions (
  mission_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  objective TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS learning_reviews (
  mission TEXT NOT NULL REFERENCES missions(mission_id) ON DELETE CASCADE,
  revision INTEGER NOT NULL, digest TEXT NOT NULL, body TEXT NOT NULL,
  PRIMARY KEY(mission,revision)
);
CREATE TABLE IF NOT EXISTS utility_permissions (
  mission TEXT NOT NULL REFERENCES missions(mission_id) ON DELETE CASCADE,
  agent TEXT NOT NULL, name TEXT NOT NULL, digest TEXT NOT NULL, mode TEXT NOT NULL,
  session TEXT, version INTEGER NOT NULL, destination TEXT NOT NULL,
  PRIMARY KEY(mission,agent,name)
);
CREATE TABLE IF NOT EXISTS utility_activity (
  seq INTEGER PRIMARY KEY, mission TEXT NOT NULL REFERENCES missions(mission_id) ON DELETE CASCADE,
  agent TEXT NOT NULL, name TEXT NOT NULL, outcome TEXT NOT NULL, stamp TEXT NOT NULL, digest TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS utility_recent ON utility_activity(mission,seq);
CREATE TABLE IF NOT EXISTS chat_python_attempts (
  job_id TEXT PRIMARY KEY, mission TEXT NOT NULL REFERENCES missions(mission_id) ON DELETE CASCADE,
  environment TEXT NOT NULL, stamp TEXT NOT NULL, status TEXT NOT NULL, digest TEXT NOT NULL, result_digest TEXT
);
CREATE TABLE IF NOT EXISTS public_advisory_history (
  cve TEXT NOT NULL, source TEXT NOT NULL, stamp TEXT NOT NULL, digest TEXT NOT NULL, body TEXT NOT NULL,
  PRIMARY KEY(cve,source,stamp,digest)
);
CREATE TABLE IF NOT EXISTS public_advisories (
  cve TEXT NOT NULL, source TEXT NOT NULL, stamp TEXT NOT NULL, digest TEXT NOT NULL, body TEXT NOT NULL,
  PRIMARY KEY(cve,source)
);

CREATE TABLE IF NOT EXISTS runs (
  run_id TEXT PRIMARY KEY,
  mission_id TEXT NOT NULL REFERENCES missions(mission_id),
  parent_run_id TEXT REFERENCES runs(run_id),
  state TEXT NOT NULL,
  pinned_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT,
  failure_json TEXT,
  cancellation_requested_at TEXT,
  cancellation_reason TEXT
);

CREATE INDEX IF NOT EXISTS idx_runs_mission ON runs(mission_id, created_at);

CREATE TABLE IF NOT EXISTS evidence_records (
  mission_id TEXT NOT NULL REFERENCES missions(mission_id),
  evidence_id TEXT NOT NULL,
  run_id TEXT NOT NULL REFERENCES runs(run_id),
  artifact_kind TEXT NOT NULL,
  media_type TEXT NOT NULL,
  basis TEXT NOT NULL,
  synthetic INTEGER NOT NULL,
  trust_class TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  byte_length INTEGER NOT NULL,
  raw_content TEXT NOT NULL,
  provenance_json TEXT NOT NULL,
  PRIMARY KEY (mission_id, evidence_id)
);

CREATE INDEX IF NOT EXISTS idx_evidence_mission_run ON evidence_records(mission_id, run_id);

CREATE TABLE IF NOT EXISTS evidence_run_links (
  mission_id TEXT NOT NULL,
  run_id TEXT NOT NULL REFERENCES runs(run_id),
  evidence_id TEXT NOT NULL,
  acquisition_json TEXT,
  PRIMARY KEY (mission_id, run_id, evidence_id),
  FOREIGN KEY (mission_id, evidence_id) REFERENCES evidence_records(mission_id, evidence_id)
);

INSERT OR IGNORE INTO evidence_run_links (mission_id, run_id, evidence_id)
SELECT mission_id, run_id, evidence_id FROM evidence_records;

CREATE TABLE IF NOT EXISTS unsupported_representations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mission_id TEXT NOT NULL REFERENCES missions(mission_id),
  run_id TEXT NOT NULL REFERENCES runs(run_id),
  source_id TEXT NOT NULL,
  artifact_kind TEXT NOT NULL,
  media_type TEXT NOT NULL,
  reason TEXT NOT NULL,
  required_by_question INTEGER NOT NULL,
  UNIQUE (mission_id, run_id, source_id, artifact_kind, media_type)
);

CREATE TABLE IF NOT EXISTS context_snapshots (
  snapshot_id TEXT PRIMARY KEY,
  mission_id TEXT NOT NULL REFERENCES missions(mission_id),
  run_id TEXT NOT NULL REFERENCES runs(run_id),
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Workstation metadata only. Excluded from mission evidence and learning.
CREATE TABLE IF NOT EXISTS diagnostic_receipts(
  scope TEXT NOT NULL, id TEXT NOT NULL, expires INTEGER NOT NULL,
  payload_json TEXT NOT NULL, PRIMARY KEY(scope,id)
);
CREATE TABLE IF NOT EXISTS diagnostic_preferences(
  singleton INTEGER PRIMARY KEY CHECK(singleton=1), payload_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS conversations (
  conversation_id TEXT PRIMARY KEY,
  mission_id TEXT NOT NULL REFERENCES missions(mission_id),
  title TEXT NOT NULL,
  linked_run_id TEXT REFERENCES runs(run_id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_conversations_mission ON conversations(mission_id, updated_at);

CREATE TABLE IF NOT EXISTS deleted_conversations (
  conversation_id TEXT PRIMARY KEY,
  mission_id TEXT NOT NULL REFERENCES missions(mission_id),
  deleted_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS conversation_messages (
  message_id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(conversation_id),
  mission_id TEXT NOT NULL REFERENCES missions(mission_id),
  sequence INTEGER NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('system', 'operator', 'assistant')),
  content TEXT NOT NULL,
  attribution_json TEXT,
  usage_id TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (conversation_id, sequence)
);

CREATE INDEX IF NOT EXISTS idx_conv_messages_conv ON conversation_messages(mission_id, conversation_id, sequence);

CREATE TABLE IF NOT EXISTS conversation_context (
  mission_id TEXT NOT NULL REFERENCES missions(mission_id),
  conversation_id TEXT NOT NULL REFERENCES conversations(conversation_id),
  payload_json TEXT NOT NULL,
  PRIMARY KEY (mission_id, conversation_id)
);

CREATE TABLE IF NOT EXISTS conversation_memory (
  mission_id TEXT NOT NULL REFERENCES missions(mission_id),
  conversation_id TEXT NOT NULL REFERENCES conversations(conversation_id),
  payload_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (mission_id, conversation_id)
);

CREATE TABLE IF NOT EXISTS conversation_failed_attempts (
  attempt_id TEXT PRIMARY KEY,
  mission_id TEXT NOT NULL REFERENCES missions(mission_id),
  conversation_id TEXT NOT NULL REFERENCES conversations(conversation_id),
  after_sequence INTEGER NOT NULL,
  prompt TEXT NOT NULL,
  error_code TEXT NOT NULL,
  error_message TEXT NOT NULL,
  cancelled INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_conv_failed_attempts ON conversation_failed_attempts(mission_id, conversation_id, after_sequence, created_at);

CREATE TABLE IF NOT EXISTS mission_exclusions (
  exclusion_id TEXT PRIMARY KEY,
  mission_id TEXT NOT NULL REFERENCES missions(mission_id),
  kind TEXT NOT NULL,
  pattern TEXT NOT NULL,
  reason TEXT NOT NULL,
  source TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(mission_id, kind, pattern)
);

CREATE INDEX IF NOT EXISTS idx_mission_exclusions ON mission_exclusions(mission_id, kind);

CREATE TABLE IF NOT EXISTS mission_surface_entries (
  mission_id TEXT NOT NULL REFERENCES missions(mission_id),
  target_key TEXT NOT NULL,
  kind TEXT NOT NULL,
  origin TEXT NOT NULL,
  path TEXT NOT NULL,
  method TEXT NOT NULL,
  input_name TEXT,
  status TEXT NOT NULL,
  evidence_id TEXT,
  note TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (mission_id, target_key)
);

CREATE INDEX IF NOT EXISTS idx_mission_surface_status ON mission_surface_entries(mission_id, status, kind);

CREATE TABLE IF NOT EXISTS sal_review_queue (
  queue_id TEXT PRIMARY KEY,
  mission_id TEXT NOT NULL REFERENCES missions(mission_id),
  item_key TEXT NOT NULL,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  claimed_severity TEXT,
  evidence_summary TEXT NOT NULL,
  evidence_ids_json TEXT NOT NULL,
  triage_reason TEXT NOT NULL,
  triage_posterior REAL,
  cvss_vector TEXT,
  cvss_score REAL,
  status TEXT NOT NULL,
  verdict TEXT,
  recommended_severity TEXT,
  sal_cvss_vector TEXT,
  sal_cvss_score REAL,
  sal_rationale TEXT,
  suggested_check TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT,
  UNIQUE(mission_id, item_key)
);

CREATE INDEX IF NOT EXISTS idx_sal_queue_status ON sal_review_queue(mission_id, status, created_at);

CREATE TABLE IF NOT EXISTS usage_records (
  usage_id TEXT PRIMARY KEY,
  mission_id TEXT NOT NULL REFERENCES missions(mission_id),
  run_id TEXT REFERENCES runs(run_id),
  conversation_id TEXT REFERENCES conversations(conversation_id),
  payload_json TEXT NOT NULL,
  recorded_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_usage_mission_run ON usage_records(mission_id, run_id, recorded_at);

CREATE TABLE IF NOT EXISTS investigation_events (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  mission_id TEXT NOT NULL REFERENCES missions(mission_id),
  event_id TEXT NOT NULL UNIQUE,
  payload_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_investigation_events ON investigation_events(mission_id,sequence);

CREATE TABLE IF NOT EXISTS review_trials (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  mission_id TEXT NOT NULL REFERENCES missions(mission_id),
  event_id TEXT NOT NULL UNIQUE,
  payload_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_review_trials ON review_trials(mission_id,sequence);
CREATE TABLE IF NOT EXISTS mission_request_limits (
  mission_id TEXT PRIMARY KEY REFERENCES missions(mission_id),
  version INTEGER NOT NULL,
  maximum INTEGER NOT NULL,
  used INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS mission_artifact_editions (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  mission_id TEXT NOT NULL REFERENCES missions(mission_id),
  artifact_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  event_id TEXT NOT NULL UNIQUE,
  payload_json TEXT NOT NULL,
  UNIQUE(mission_id,artifact_id,revision)
);

CREATE TABLE IF NOT EXISTS mission_case_events (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  mission_id TEXT NOT NULL REFERENCES missions(mission_id),
  event_id TEXT NOT NULL UNIQUE,
  payload_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mission_case_events ON mission_case_events(mission_id, sequence);

CREATE TABLE IF NOT EXISTS mission_package_events (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  mission_id TEXT NOT NULL REFERENCES missions(mission_id),
  payload_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mission_package_events ON mission_package_events(mission_id, sequence);

CREATE TABLE IF NOT EXISTS mission_decisions (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  mission_id TEXT NOT NULL REFERENCES missions(mission_id),
  decision_id TEXT NOT NULL UNIQUE,
  payload_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mission_decisions ON mission_decisions(mission_id, sequence);

CREATE TABLE IF NOT EXISTS assessment_results (
  result_id TEXT PRIMARY KEY,
  mission_id TEXT NOT NULL REFERENCES missions(mission_id),
  run_id TEXT NOT NULL REFERENCES runs(run_id),
  claim_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('accepted', 'rejected')),
  payload_json TEXT NOT NULL,
  recorded_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_results_mission_run ON assessment_results(mission_id, run_id, status);

CREATE TABLE IF NOT EXISTS checkpoints (
  checkpoint_id TEXT PRIMARY KEY,
  mission_id TEXT NOT NULL REFERENCES missions(mission_id),
  run_id TEXT NOT NULL REFERENCES runs(run_id),
  sequence INTEGER NOT NULL,
  stage TEXT NOT NULL,
  state_at_checkpoint TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  resumable INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (mission_id, run_id, sequence)
);

CREATE TABLE IF NOT EXISTS audit_log (
  audit_id TEXT PRIMARY KEY,
  mission_id TEXT NOT NULL REFERENCES missions(mission_id),
  run_id TEXT,
  category TEXT NOT NULL,
  action TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('allow', 'deny')),
  reason_code TEXT NOT NULL,
  reason TEXT NOT NULL,
  decided_at TEXT NOT NULL,
  metadata_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_mission_run ON audit_log(mission_id, run_id, decided_at);

CREATE TABLE IF NOT EXISTS sal_reviews (
  mission_id TEXT NOT NULL REFERENCES missions(mission_id),
  run_id TEXT NOT NULL REFERENCES runs(run_id),
  payload_json TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  PRIMARY KEY (mission_id, run_id)
);

-- Foundational reasoning records (M3.1A.1). Additive and mission-partitioned.
-- producing_run_id is the run that created the record and never changes;
-- reasoning_run_links lists every run that produced or referenced it, mirroring
-- evidence_records/evidence_run_links. Records are immutable (first write wins).
CREATE TABLE IF NOT EXISTS reasoning_records (
  mission_id TEXT NOT NULL REFERENCES missions(mission_id),
  node_id TEXT NOT NULL,
  node_kind TEXT NOT NULL CHECK (node_kind IN (
    'observation', 'normalized-feature', 'heuristic-evaluation',
    'reasoning-result', 'hypothesis', 'assessment-revision'
  )),
  producing_run_id TEXT NOT NULL REFERENCES runs(run_id),
  content_hash TEXT NOT NULL,
  chain_hypothesis_id TEXT,
  chain_revision_number INTEGER,
  payload_json TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  PRIMARY KEY (mission_id, node_id)
);

CREATE INDEX IF NOT EXISTS idx_reasoning_records_mission_run
  ON reasoning_records(mission_id, producing_run_id);
CREATE INDEX IF NOT EXISTS idx_reasoning_records_mission_chain
  ON reasoning_records(mission_id, chain_hypothesis_id, chain_revision_number);

CREATE TABLE IF NOT EXISTS reasoning_run_links (
  mission_id TEXT NOT NULL,
  run_id TEXT NOT NULL REFERENCES runs(run_id),
  node_id TEXT NOT NULL,
  PRIMARY KEY (mission_id, run_id, node_id),
  FOREIGN KEY (mission_id, node_id) REFERENCES reasoning_records(mission_id, node_id)
);

CREATE INDEX IF NOT EXISTS idx_reasoning_run_links_mission_node
  ON reasoning_run_links(mission_id, node_id);

-- M3.2B: persistent knowledge ledger (hypothesis relationships, prediction
-- targets, immutable prediction records, verified outcomes). Additive table;
-- existing databases gain it through CREATE TABLE IF NOT EXISTS.
CREATE TABLE IF NOT EXISTS knowledge_records (
  mission_id TEXT NOT NULL REFERENCES missions(mission_id),
  record_id TEXT NOT NULL,
  record_kind TEXT NOT NULL CHECK (record_kind IN (
    'hypothesis-relationship', 'prediction-target', 'prediction-record', 'verified-outcome'
  )),
  producing_run_id TEXT NOT NULL REFERENCES runs(run_id),
  target_id TEXT,
  corrects_outcome_id TEXT,
  content_hash TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  PRIMARY KEY (mission_id, record_id)
);

CREATE INDEX IF NOT EXISTS idx_knowledge_records_mission_kind
  ON knowledge_records(mission_id, record_kind);
CREATE INDEX IF NOT EXISTS idx_knowledge_records_mission_target
  ON knowledge_records(mission_id, target_id);

-- M3.2B-2: extension catalogue (skills, knowledge packs, plugins, informational
-- MCP servers). One lock row per installed identity; lifecycle decisions are
-- installation-scoped, not mission-scoped, so they live outside audit_log.
-- Additive tables; existing databases gain them through CREATE TABLE IF NOT EXISTS.
CREATE TABLE IF NOT EXISTS extensions (
  extension_id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN (
    'skill', 'knowledge-pack', 'plugin', 'mcp-server', 'math-extension'
  )),
  version TEXT NOT NULL,
  manifest_hash TEXT NOT NULL,
  content_root TEXT NOT NULL,
  manifest_json TEXT NOT NULL,
  activation TEXT NOT NULL CHECK (activation IN ('enabled', 'disabled')),
  compatibility_json TEXT NOT NULL,
  installed_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS extension_events (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  extension_id TEXT,
  action TEXT NOT NULL CHECK (action IN (
    'install', 'update', 'remove', 'enable', 'disable', 'verify', 'review', 'reject'
  )),
  decision TEXT NOT NULL CHECK (decision IN ('allow', 'deny')),
  reason_code TEXT NOT NULL,
  reason TEXT NOT NULL,
  recorded_at TEXT NOT NULL
);

-- M3.2B-3: attributable operator review decisions, bound to the reviewed manifest
-- hash. A decision for any other manifest is not applied (approval invalidation).
CREATE TABLE IF NOT EXISTS extension_reviews (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  extension_id TEXT NOT NULL,
  manifest_hash TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('approved', 'rejected')),
  reviewer TEXT NOT NULL,
  summary TEXT NOT NULL,
  limitations_json TEXT NOT NULL,
  recorded_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_extension_reviews_identity
  ON extension_reviews(extension_id, sequence);
`;

function mapConversationRow(row: ConversationRow): ConversationRecord {
  return {
    conversationId: row.conversation_id,
    missionId: row.mission_id,
    title: row.title,
    linkedRunId: row.linked_run_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapConversationMessageRow(row: ConversationMessageRow): ConversationMessage {
  return {
    messageId: row.message_id,
    conversationId: row.conversation_id,
    missionId: row.mission_id,
    sequence: row.sequence,
    role: row.role as ConversationMessageRole,
    content: row.content,
    attribution:
      row.attribution_json !== null
        ? (JSON.parse(row.attribution_json) as ConversationAttribution)
        : null,
    usageId: row.usage_id,
    createdAt: row.created_at,
  };
}

function parseUsageRow(payloadJson: string): UsageRecord {
  const parsed = JSON.parse(payloadJson) as UsageRecord & {
    conversationId?: ConversationId | null;
    telemetry?: UsageRecord["telemetry"];
  };
  return {
    ...parsed,
    runId: parsed.runId ?? null,
    conversationId: parsed.conversationId ?? null,
    telemetry: parsed.telemetry ?? null,
  };
}

function toMissionFamily(value: string | null | undefined): MissionFamily | null {
  return typeof value === "string" && (MISSION_FAMILIES as readonly string[]).includes(value)
    ? (value as MissionFamily)
    : null;
}

function mapMissionRow(row: MissionRow): MissionRecord {
  return {
    missionId: row.mission_id,
    title: row.title,
    objective: row.objective,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    missionFamily: toMissionFamily(row.mission_family),
  };
}

function mapRunRow(row: RunRow): RunRecord {
  return {
    runId: row.run_id,
    missionId: row.mission_id,
    parentRunId: row.parent_run_id,
    state: row.state as RunState,
    pinned: JSON.parse(row.pinned_json) as PinnedRunSettings,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at,
    failure: row.failure_json === null ? null : (JSON.parse(row.failure_json) as FailureDetail),
    cancellationRequestedAt: row.cancellation_requested_at,
    cancellationReason: row.cancellation_reason,
  };
}

function mapEvidenceRow(row: EvidenceRow): EvidenceRecord {
  return {
    evidenceId: row.evidence_id,
    missionId: row.mission_id,
    runId: row.run_id,
    artifactKind: row.artifact_kind,
    mediaType: row.media_type,
    basis: row.basis as EvidenceRecord["basis"],
    synthetic: row.synthetic === 1,
    trustClass: row.trust_class as EvidenceRecord["trustClass"],
    contentHash: row.content_hash as Sha256Digest,
    byteLength: row.byte_length,
    rawContent: row.raw_content,
    provenance: JSON.parse(row.provenance_json) as EvidenceProvenance,
  };
}

// IDs and bytes belong to the mission. Provenance and classification describe
// how the linked run acquired those bytes. EvidenceRecord.runId stays the
// identifier of their first ingestion, even in a run-scoped view.
type AcquisitionMetadata = Pick<EvidenceRecord,
  "artifactKind" | "mediaType" | "basis" | "synthetic" | "trustClass" | "provenance">;

function acquisitionMetadata(record: AcquisitionMetadata): AcquisitionMetadata {
  const { artifactKind, mediaType, basis, synthetic, trustClass, provenance } = record;
  return { artifactKind, mediaType, basis, synthetic, trustClass, provenance };
}

function linkedEvidence(original: EvidenceRecord, acquisitionJson: string | null): EvidenceRecord {
  // Legacy links and the first acquisition use the metadata on evidence_records.
  if (acquisitionJson === null) return original;
  const metadata = JSON.parse(acquisitionJson) as AcquisitionMetadata;
  return { ...original, ...acquisitionMetadata(metadata) };
}

function mapAuditRow(row: AuditRow): AuditRecord {
  return {
    auditId: row.audit_id,
    missionId: row.mission_id,
    runId: row.run_id,
    category: row.category as AuditRecord["category"],
    action: row.action,
    decision: row.decision as AuditRecord["decision"],
    reasonCode: row.reason_code,
    reason: row.reason,
    decidedAt: row.decided_at,
    metadata: JSON.parse(row.metadata_json) as AuditRecord["metadata"],
  };
}

function wrapStorageError(err: unknown, context: string): never {
  if (err instanceof MonolithPersistenceError) {
    throw err;
  }
  const message = err instanceof Error ? err.message : String(err);
  throw new MonolithPersistenceError("storage-failure", `${context}: ${message}`, err);
}

function mapExtensionRow(row: ExtensionRow): ExtensionLockEntry {
  return {
    extensionId: row.extension_id,
    type: row.type as ExtensionType,
    version: row.version,
    manifest: JSON.parse(row.manifest_json) as ExtensionLockEntry["manifest"],
    manifestHash: row.manifest_hash as Sha256Digest,
    contentRoot: row.content_root,
    installedAt: row.installed_at,
    activation: row.activation as ExtensionActivation,
    compatibility: JSON.parse(row.compatibility_json) as ExtensionLockEntry["compatibility"],
  };
}

function mapExtensionEventRow(row: ExtensionEventRow): ExtensionEvent {
  return {
    sequence: row.sequence,
    extensionId: row.extension_id,
    action: row.action as ExtensionEventAction,
    decision: row.decision as ExtensionEvent["decision"],
    reasonCode: row.reason_code,
    reason: row.reason,
    recordedAt: row.recorded_at,
  };
}

function mapExtensionReviewRow(row: ExtensionReviewRow): ExtensionReviewRecord {
  return {
    extensionId: row.extension_id,
    manifestHash: row.manifest_hash as Sha256Digest,
    decision: row.decision as ExtensionReviewDecision,
    reviewer: row.reviewer,
    summary: row.summary,
    limitations: JSON.parse(row.limitations_json) as string[],
    recordedAt: row.recorded_at,
  };
}

/** SQLite can return BUSY immediately when two first openers contend to
 * switch a new file to WAL, even with its ordinary busy handler installed. */
function enableWal(db: Database): void {
  const deadline = Date.now() + 10000;
  for (;;) {
    try {
      db.exec("PRAGMA journal_mode = WAL;");
      return;
    } catch (error) {
      if ((error as { code?: string }).code !== "SQLITE_BUSY" || Date.now() >= deadline) throw error;
      Bun.sleepSync(25);
    }
  }
}

/**
 * MONOLITH: SQLite-backed, mission-partitioned persistent store.
 * Owns data integrity, evidence provenance, checkpoints and atomic history.
 * Does not own domain semantics, reasoning or policy authorization.
 */
export class MonolithStore {
  readonly engagements: EngagementLedger;
  private readonly db: Database;
  private readonly packageTrust: readonly TrustKey[];
  private readonly faultInjector: ((point: PersistenceFaultPoint) => void) | undefined;
  private closed = false;

  constructor(options: MonolithOptions) {
    this.faultInjector = options.faultInjector;
    this.packageTrust = (options.packageTrust ?? loadTrust(process.env.ODYSSEY_PACKAGE_TRUST)).map(k => ({ ...k }));
    if (options.dbPath !== ":memory:") {
      const parentDir = dirname(options.dbPath);
      if (parentDir && parentDir !== ".") {
        mkdirSync(parentDir, { recursive: true });
      }
    }
    try {
      this.db = new Database(options.dbPath, { create: true, strict: false });
      try {
        // First launches share the same validated database and serialize each
        // schema check and mutation under a SQLite writer transaction.
        this.db.exec("PRAGMA busy_timeout = 10000;");
        {
          const team = options.team;
          const bound = this.db.query("SELECT name FROM sqlite_master WHERE name='team_binding'").get();
          if (team?.initialize) {
            if (this.db.query("SELECT name FROM sqlite_master LIMIT 1").get()) throw new Error("Team setup needs a new store.");
            this.db.transaction(()=>{
              this.db.exec("CREATE TABLE team_binding(policy TEXT PRIMARY KEY); CREATE TABLE team_receipts(seq INTEGER PRIMARY KEY, nonce TEXT UNIQUE, receipt TEXT NOT NULL)");
              this.db.run("INSERT INTO team_binding(policy) VALUES (?)",team.policyDigest);
            }).immediate();
          } else if (bound || team) {
            if (!bound || !team || this.db.query<{policy:string}>("SELECT policy FROM team_binding").get()?.policy !== team.policyDigest)
              throw new Error("Use authenticated team access with the enrolled policy.");
          }
        }
        assertAssessmentFormat(this.db);
        if (options.dbPath !== ":memory:") enableWal(this.db);
        this.db.exec("PRAGMA foreign_keys = ON;");
        this.db.transaction(() => {
          assertAssessmentFormat(this.db);
          this.db.exec(SCHEMA_SQL);
          const links = this.db.query<TableInfoRow>("PRAGMA table_info(evidence_run_links)").all();
          if (!links.some(column => column.name === "acquisition_json")) {
            this.db.exec("ALTER TABLE evidence_run_links ADD COLUMN acquisition_json TEXT");
          }
          this.ensureMissionFamilyColumn();
        }).immediate();
        this.migrateUsageRecordsIfLegacy();
        this.db.exec("CREATE INDEX IF NOT EXISTS idx_usage_mission_conv ON usage_records(mission_id, conversation_id, recorded_at);");
        this.engagements = new EngagementLedger(this.db, audit => {
          this.insertAuditInTx(audit);
          this.triggerFault("write-audit");
        }, missionId => this.replayOnly(missionId), missionId => this.getMissionBriefSource(missionId));
      } catch (error) {
        this.db.close();
        throw error;
      }
    } catch (err) {
      wrapStorageError(err, "Failed to initialize MONOLITH database");
    }
  }

  /**
   * Safely migrate pre-M1 `usage_records` tables where `run_id` was NOT NULL
   * and `conversation_id` did not exist.
   */
  private migrateUsageRecordsIfLegacy(): void {
    // Foreign-key enforcement is connection-local and must be toggled outside
    // a transaction. Recheck the schema inside the writer lock before altering it.
    this.db.exec("PRAGMA foreign_keys = OFF;");
    try {
      const migrateTx = this.db.transaction(() => {
        const columns = this.db.query<TableInfoRow>("PRAGMA table_info(usage_records)").all();
        const hasConversationCol = columns.some(c => c.name === "conversation_id");
        const runIdNotNull = columns.find(c => c.name === "run_id")?.notnull === 1;
        if (hasConversationCol && !runIdNotNull) return;
        this.db.exec(`
          ALTER TABLE usage_records RENAME TO usage_records_legacy;
          CREATE TABLE usage_records (
            usage_id TEXT PRIMARY KEY,
            mission_id TEXT NOT NULL REFERENCES missions(mission_id),
            run_id TEXT REFERENCES runs(run_id),
            conversation_id TEXT REFERENCES conversations(conversation_id),
            payload_json TEXT NOT NULL,
            recorded_at TEXT NOT NULL
          );
          INSERT INTO usage_records (usage_id, mission_id, run_id, conversation_id, payload_json, recorded_at)
          SELECT usage_id, mission_id, run_id, NULL, payload_json, recorded_at
          FROM usage_records_legacy;
          DROP TABLE usage_records_legacy;
          CREATE INDEX IF NOT EXISTS idx_usage_mission_run ON usage_records(mission_id, run_id, recorded_at);
        `);
      });
      migrateTx.immediate();
    } finally {
      this.db.exec("PRAGMA foreign_keys = ON;");
    }
  }

  close(): void {
    if (!this.closed) {
      clearReuse(this);
      this.db.close();
      this.closed = true;
    }
  }

  private assertOpen(): void {
    if (this.closed) {
      throw new MonolithPersistenceError("storage-failure", "MONOLITH store is closed.");
    }
  }

  private triggerFault(point: PersistenceFaultPoint): void {
    if (this.faultInjector) {
      this.faultInjector(point);
    }
  }

  // -------------------------------------------------------------------------
  // Missions
  // -------------------------------------------------------------------------


  /**
   * Adds the nullable mission_family column to databases created before mission
   * families existed. Existing rows stay NULL (unspecified); nothing is reclassified.
   */
  private ensureMissionFamilyColumn(): void {
    const columns = this.db.query<TableInfoRow>("PRAGMA table_info(missions)").all();
    if (!columns.some((column) => column.name === "mission_family")) {
      this.db.exec("ALTER TABLE missions ADD COLUMN mission_family TEXT");
    }
  }
  createMission(mission: MissionRecord): MissionRecord {
    this.assertOpen();
    if (!mission.missionId.trim()) {
      throw new MonolithPersistenceError("integrity-violation", "missionId must be non-empty.");
    }
    try {
      const existing = this.db
        .query<MissionRow>("SELECT * FROM missions WHERE mission_id = ?")
        .get(mission.missionId);
      if (existing) {
        throw new MonolithPersistenceError(
          "mission-already-exists",
          `Mission "${mission.missionId}" already exists.`,
        );
      }
      this.db.run(
        `INSERT INTO missions (mission_id, title, objective, created_at, updated_at, mission_family)
         VALUES (?, ?, ?, ?, ?, ?)`,
        mission.missionId,
        mission.title,
        mission.objective,
        mission.createdAt,
        mission.updatedAt,
        mission.missionFamily ?? null,
      );
      return { ...mission, missionFamily: mission.missionFamily ?? null };
    } catch (err) {
      wrapStorageError(err, `Failed to create mission "${mission.missionId}"`);
    }
  }

  getMission(missionId: MissionId): MissionRecord | null {
    this.assertOpen();
    try {
      const row = this.db
        .query<MissionRow>("SELECT * FROM missions WHERE mission_id = ?")
        .get(missionId);
      return row ? mapMissionRow(row) : null;
    } catch (err) {
      wrapStorageError(err, `Failed to read mission "${missionId}"`);
    }
  }

  listMissions(): readonly MissionRecord[] {
    this.assertOpen();
    try {
      const rows = this.db
        .query<MissionRow>("SELECT * FROM missions ORDER BY created_at ASC, mission_id ASC")
        .all();
      return rows.map(mapMissionRow);
    } catch (err) {
      wrapStorageError(err, "Failed to list missions");
    }
  }

  // -------------------------------------------------------------------------
  // Runs
  // -------------------------------------------------------------------------

  createRun(run: RunRecord): RunRecord {
    this.assertOpen();
    if (run.state !== "pending") {
      throw new MonolithPersistenceError(
        "invalid-transition",
        `New runs must start in "pending" state, received "${run.state}".`,
      );
    }
    try {
      const tx = this.db.transaction(() => {
        const mission = this.db
          .query<MissionRow>("SELECT * FROM missions WHERE mission_id = ?")
          .get(run.missionId);
        if (!mission) {
          throw new MonolithPersistenceError(
            "mission-not-found",
            `Mission "${run.missionId}" does not exist.`,
          );
        }
        const existingRun = this.db
          .query<{ run_id: string }>("SELECT run_id FROM runs WHERE run_id = ?")
          .get(run.runId);
        if (existingRun) {
          throw new MonolithPersistenceError(
            "run-already-exists",
            `Run "${run.runId}" already exists.`,
          );
        }
        if (run.parentRunId !== null) {
          const parent = this.db
            .query<RunRow>("SELECT * FROM runs WHERE mission_id = ? AND run_id = ?")
            .get(run.missionId, run.parentRunId);
          if (!parent) {
            throw new MonolithPersistenceError(
              "run-not-found",
              `Parent run "${run.parentRunId}" was not found in mission "${run.missionId}".`,
            );
          }
          if (!isTerminalRunState(parent.state as RunState)) {
            throw new MonolithPersistenceError(
              "invalid-transition",
              `Parent run "${run.parentRunId}" is in non-terminal state "${parent.state}"; reassessments only link terminal runs.`,
            );
          }
        }
        this.db.run(
          `INSERT INTO runs (
            run_id, mission_id, parent_run_id, state, pinned_json,
            created_at, updated_at, completed_at, failure_json,
            cancellation_requested_at, cancellation_reason
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          run.runId,
          run.missionId,
          run.parentRunId,
          run.state,
          JSON.stringify(run.pinned),
          run.createdAt,
          run.updatedAt,
          run.completedAt,
          run.failure ? JSON.stringify(run.failure) : null,
          run.cancellationRequestedAt,
          run.cancellationReason,
        );
      });
      tx();
      return run;
    } catch (err) {
      wrapStorageError(err, `Failed to create run "${run.runId}"`);
    }
  }

  getRun(missionId: MissionId, runId: RunId): RunRecord | null {
    this.assertOpen();
    try {
      const row = this.db
        .query<RunRow>("SELECT * FROM runs WHERE mission_id = ? AND run_id = ?")
        .get(missionId, runId);
      return row ? mapRunRow(row) : null;
    } catch (err) {
      wrapStorageError(err, `Failed to read run "${runId}"`);
    }
  }

  missionInventoryCounts(missionId: MissionId): {evidenceRecords:number;engagements:number} {
    this.assertOpen();
    const evidenceRecords=this.db.query<{count:number}>("SELECT COUNT(*) AS count FROM evidence_records WHERE mission_id=?").get(missionId)?.count??0;
    const engagements=this.db.query<{count:number}>("SELECT COUNT(DISTINCT engagement_id) AS count FROM engagement_revisions WHERE mission_id=?").get(missionId)?.count??0;
    return {evidenceRecords,engagements};
  }

  runStateCounts(missionId: MissionId): Readonly<Record<string, number>> {
    this.assertOpen();
    const rows=this.db.query<{state: string; count: number}>("SELECT state, COUNT(*) AS count FROM runs WHERE mission_id=? AND state IN ('pending','running','suspended','completed','partial','failed','cancelled') GROUP BY state ORDER BY state").all(missionId);
    return Object.fromEntries(rows.map(row=>[row.state,row.count]));
  }

  listRuns(missionId: MissionId): readonly RunRecord[] {
    this.assertOpen();
    try {
      const rows = this.db
        .query<RunRow>(
          "SELECT * FROM runs WHERE mission_id = ? ORDER BY created_at ASC, run_id ASC",
        )
        .all(missionId);
      return rows.map(mapRunRow);
    } catch (err) {
      wrapStorageError(err, `Failed to list runs for mission "${missionId}"`);
    }
  }

  requestRunCancellation(
    missionId: MissionId,
    runId: RunId,
    reason: string,
    requestedAt: IsoTimestamp,
  ): CancellationRequestOutcome {
    this.assertOpen();
    try {
      const tx = this.db.transaction((): CancellationRequestOutcome => {
        const row = this.db
          .query<RunRow>("SELECT * FROM runs WHERE mission_id = ? AND run_id = ?")
          .get(missionId, runId);
        if (!row) {
          throw new MonolithPersistenceError(
            "run-not-found",
            `Run "${runId}" was not found in mission "${missionId}".`,
          );
        }
        const current = mapRunRow(row);
        if (isTerminalRunState(current.state)) {
          return { recorded: false, run: current };
        }
        if (current.cancellationRequestedAt === null) {
          this.db.run(
            `UPDATE runs
             SET cancellation_requested_at = ?, cancellation_reason = ?, updated_at = ?
             WHERE mission_id = ? AND run_id = ?`,
            requestedAt,
            reason,
            requestedAt,
            missionId,
            runId,
          );
        }
        const updated = this.db
          .query<RunRow>("SELECT * FROM runs WHERE mission_id = ? AND run_id = ?")
          .get(missionId, runId);
        return { recorded: true, run: mapRunRow(updated!) };
      });
      return tx();
    } catch (err) {
      wrapStorageError(err, `Failed to record cancellation request for run "${runId}"`);
    }
  }

  // -------------------------------------------------------------------------
  // Evidence & unsupported representations (strictly mission-partitioned)
  // -------------------------------------------------------------------------

  ingestEvidence(
    missionId: MissionId,
    runId: RunId,
    record: EvidenceRecord,
  ): IngestEvidenceResult {
    this.assertOpen();
    if (record.missionId !== missionId || record.runId !== runId) {
      throw new MonolithPersistenceError(
        "scope-mismatch",
        "Evidence record scope does not match target mission/run.",
      );
    }
    const computedHash = sha256Digest(record.rawContent);
    if (computedHash !== record.contentHash) {
      throw new MonolithPersistenceError(
        "integrity-violation",
        `Evidence "${record.evidenceId}" contentHash does not match rawContent SHA-256.`,
      );
    }
    try {
      const tx = this.db.transaction((): IngestEvidenceResult => {
        const run = this.db
          .query<RunRow>("SELECT * FROM runs WHERE mission_id = ? AND run_id = ?")
          .get(missionId, runId);
        if (!run) {
          throw new MonolithPersistenceError(
            "run-not-found",
            `Run "${runId}" was not found in mission "${missionId}".`,
          );
        }
        const existing = this.db
          .query<EvidenceRow>(
            "SELECT * FROM evidence_records WHERE mission_id = ? AND evidence_id = ?",
          )
          .get(missionId, record.evidenceId);
        if (existing) {
          if (
            existing.content_hash !== record.contentHash ||
            existing.raw_content !== record.rawContent
          ) {
            throw new MonolithPersistenceError(
              "evidence-hash-conflict",
              `Evidence "${record.evidenceId}" already exists with a different content digest.`,
            );
          }
          const original = mapEvidenceRow(existing);
          const link = this.db.query<{ acquisition_json: string | null }>(
            `SELECT acquisition_json FROM evidence_run_links
             WHERE mission_id = ? AND run_id = ? AND evidence_id = ?`,
          ).get(missionId, runId, record.evidenceId);
          const metadata = acquisitionMetadata(record);
          let scoped: EvidenceRecord;
          if (link) {
            scoped = linkedEvidence(original, link.acquisition_json);
            // Replaying the same acquisition may have a later clock reading.
            const replay = { ...metadata, provenance: { ...metadata.provenance, ingestedAt: scoped.provenance.ingestedAt } };
            if (hashCanonicalValue(replay) !== hashCanonicalValue(acquisitionMetadata(scoped))) {
              throw new MonolithPersistenceError("integrity-violation",
                `Evidence "${record.evidenceId}" already has a different acquisition in run "${runId}".`);
            }
          } else {
            this.db.run(
              `INSERT INTO evidence_run_links (mission_id, run_id, evidence_id, acquisition_json)
               VALUES (?, ?, ?, ?)`,
              missionId, runId, record.evidenceId, JSON.stringify(metadata),
            );
            scoped = { ...original, ...metadata };
          }
          this.triggerFault("ingest-evidence");
          return { record: scoped, inserted: false };
        }
        this.db.run(
          `INSERT INTO evidence_records (
            mission_id, evidence_id, run_id, artifact_kind, media_type,
            basis, synthetic, trust_class, content_hash, byte_length,
            raw_content, provenance_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          record.missionId,
          record.evidenceId,
          record.runId,
          record.artifactKind,
          record.mediaType,
          record.basis,
          record.synthetic ? 1 : 0,
          record.trustClass,
          record.contentHash,
          record.byteLength,
          record.rawContent,
          JSON.stringify(record.provenance),
        );
        this.db.run(
          `INSERT OR IGNORE INTO evidence_run_links (mission_id, run_id, evidence_id)
           VALUES (?, ?, ?)`,
          missionId,
          runId,
          record.evidenceId,
        );
        this.triggerFault("ingest-evidence");
        return { record, inserted: true };
      });
      return tx();
    } catch (err) {
      wrapStorageError(err, `Failed to ingest evidence "${record.evidenceId}"`);
    }
  }

  getEvidence(missionId: MissionId, evidenceId: EvidenceId): EvidenceRecord | null {
    this.assertOpen();
    try {
      const row = this.db
        .query<EvidenceRow>(
          "SELECT * FROM evidence_records WHERE mission_id = ? AND evidence_id = ?",
        )
        .get(missionId, evidenceId);
      return row ? mapEvidenceRow(row) : null;
    } catch (err) {
      wrapStorageError(err, `Failed to read evidence "${evidenceId}"`);
    }
  }

  listEvidence(missionId: MissionId, runId?: RunId): readonly EvidenceRecord[] {
    this.assertOpen();
    try {
      if (runId !== undefined) {
        const rows = this.db
          .query<EvidenceRow & { acquisition_json: string | null }>(
            `SELECT e.*, l.acquisition_json
             FROM evidence_records AS e
             JOIN evidence_run_links AS l
               ON l.mission_id = e.mission_id AND l.evidence_id = e.evidence_id
             WHERE l.mission_id = ? AND l.run_id = ?
             ORDER BY e.content_hash ASC, e.evidence_id ASC`,
          )
          .all(missionId, runId);
        return rows.map(row => linkedEvidence(mapEvidenceRow(row), row.acquisition_json));
      }
      const rows = this.db
        .query<EvidenceRow>(
          `SELECT * FROM evidence_records
           WHERE mission_id = ?
           ORDER BY content_hash ASC, evidence_id ASC`,
        )
        .all(missionId);
      return rows.map(mapEvidenceRow);
    } catch (err) {
      wrapStorageError(err, `Failed to list evidence for mission "${missionId}"`);
    }
  }

  recordUnsupportedRepresentation(
    missionId: MissionId,
    runId: RunId,
    record: UnsupportedRepresentationRecord,
  ): void {
    this.assertOpen();
    try {
      const tx = this.db.transaction(() => {
        const run = this.db
          .query<RunRow>("SELECT * FROM runs WHERE mission_id = ? AND run_id = ?")
          .get(missionId, runId);
        if (!run) {
          throw new MonolithPersistenceError(
            "run-not-found",
            `Run "${runId}" was not found in mission "${missionId}".`,
          );
        }
        this.db.run(
          `INSERT OR IGNORE INTO unsupported_representations (
            mission_id, run_id, source_id, artifact_kind, media_type, reason, required_by_question
          ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          missionId,
          runId,
          record.sourceId,
          record.artifactKind,
          record.mediaType,
          record.reason,
          record.requiredByQuestion ? 1 : 0,
        );
      });
      tx();
    } catch (err) {
      wrapStorageError(err, `Failed to record unsupported representation "${record.sourceId}"`);
    }
  }

  listUnsupportedRepresentations(
    missionId: MissionId,
    runId: RunId,
  ): readonly UnsupportedRepresentationRecord[] {
    this.assertOpen();
    try {
      const rows = this.db
        .query<UnsupportedRow>(
          `SELECT source_id, artifact_kind, media_type, reason, required_by_question
           FROM unsupported_representations
           WHERE mission_id = ? AND run_id = ?
           ORDER BY source_id ASC, artifact_kind ASC`,
        )
        .all(missionId, runId);
      return rows.map((row) => ({
        sourceId: row.source_id,
        artifactKind: row.artifact_kind,
        mediaType: row.media_type,
        reason: row.reason,
        requiredByQuestion: row.required_by_question === 1,
      }));
    } catch (err) {
      wrapStorageError(err, `Failed to list unsupported representations for run "${runId}"`);
    }
  }

  // -------------------------------------------------------------------------
  // Context provenance, usage and audit
  // -------------------------------------------------------------------------

  recordContextSnapshot(
    missionId: MissionId,
    runId: RunId,
    snapshot: ContextProvenanceRecord,
  ): void {
    this.assertOpen();
    if (snapshot.missionId !== missionId || snapshot.runId !== runId) {
      throw new MonolithPersistenceError(
        "scope-mismatch",
        "Context snapshot scope does not match target mission/run.",
      );
    }
    try {
      const tx = this.db.transaction(() => {
        const run = this.db
          .query<RunRow>("SELECT * FROM runs WHERE mission_id = ? AND run_id = ?")
          .get(missionId, runId);
        if (!run) {
          throw new MonolithPersistenceError(
            "run-not-found",
            `Run "${runId}" was not found in mission "${missionId}".`,
          );
        }
        this.db.run(
          `INSERT INTO context_snapshots (snapshot_id, mission_id, run_id, payload_json, created_at)
           VALUES (?, ?, ?, ?, ?)`,
          snapshot.snapshotId,
          missionId,
          runId,
          JSON.stringify(snapshot),
          snapshot.createdAt,
        );
      });
      tx();
    } catch (err) {
      wrapStorageError(err, `Failed to record context snapshot "${snapshot.snapshotId}"`);
    }
  }

  listContextSnapshots(missionId: MissionId, runId: RunId): readonly ContextProvenanceRecord[] {
    this.assertOpen();
    try {
      const rows = this.db
        .query<PayloadRow>(
          `SELECT payload_json FROM context_snapshots
           WHERE mission_id = ? AND run_id = ?
           ORDER BY rowid ASC`,
        )
        .all(missionId, runId);
      return rows.map((row) => JSON.parse(row.payload_json) as ContextProvenanceRecord);
    } catch (err) {
      wrapStorageError(err, `Failed to list context snapshots for run "${runId}"`);
    }
  }

  recordUsage(missionId: MissionId, runId: RunId | null, usage: UsageRecord): void {
    this.assertOpen();
    if (usage.missionId !== missionId || usage.runId !== runId) {
      throw new MonolithPersistenceError(
        "scope-mismatch",
        "Usage record scope does not match target mission/run.",
      );
    }
    try {
      const tx = this.db.transaction(() => {
        this.insertUsageInTx(missionId, usage);
      });
      tx();
    } catch (err) {
      wrapStorageError(err, `Failed to record usage "${usage.usageId}"`);
    }
  }

  private insertUsageInTx(missionId: MissionId, usage: UsageRecord): void {
    if (usage.missionId !== missionId) {
      throw new MonolithPersistenceError(
        "scope-mismatch",
        `Usage record "${usage.usageId}" missionId does not match "${missionId}".`,
      );
    }
    if (usage.runId !== null) {
      const run = this.db
        .query<RunRow>("SELECT * FROM runs WHERE mission_id = ? AND run_id = ?")
        .get(missionId, usage.runId);
      if (!run) {
        throw new MonolithPersistenceError(
          "run-not-found",
          `Run "${usage.runId}" was not found in mission "${missionId}".`,
        );
      }
    }
    if (usage.conversationId !== null) {
      const conv = this.db
        .query<ConversationRow>(
          "SELECT * FROM conversations WHERE mission_id = ? AND conversation_id = ?",
        )
        .get(missionId, usage.conversationId);
      if (!conv) {
        throw new MonolithPersistenceError(
          "conversation-not-found",
          `Conversation "${usage.conversationId}" was not found in mission "${missionId}".`,
        );
      }
    }
    if (usage.runId === null && usage.conversationId === null) {
      const mission = this.db
        .query<{ mission_id: string }>("SELECT mission_id FROM missions WHERE mission_id = ?")
        .get(missionId);
      if (!mission) {
        throw new MonolithPersistenceError(
          "mission-not-found",
          `Mission "${missionId}" does not exist.`,
        );
      }
    }
    this.db.run(
      `INSERT INTO usage_records (usage_id, mission_id, run_id, conversation_id, payload_json, recorded_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      usage.usageId,
      missionId,
      usage.runId,
      usage.conversationId,
      JSON.stringify(usage),
      usage.recordedAt,
    );
  }

  listUsage(
    missionId: MissionId,
    filter?: RunId | UsageListFilter,
  ): readonly UsageRecord[] {
    this.assertOpen();
    try {
      let rows: PayloadRow[];
      if (typeof filter === "string") {
        rows = this.db
          .query<PayloadRow>(
            `SELECT payload_json FROM usage_records
             WHERE mission_id = ? AND run_id = ?
             ORDER BY recorded_at ASC, usage_id ASC`,
          )
          .all(missionId, filter);
      } else if (filter?.runId !== undefined && filter?.conversationId !== undefined) {
        rows = this.db
          .query<PayloadRow>(
            `SELECT payload_json FROM usage_records
             WHERE mission_id = ? AND run_id = ? AND conversation_id = ?
             ORDER BY recorded_at ASC, usage_id ASC`,
          )
          .all(missionId, filter.runId, filter.conversationId);
      } else if (filter?.runId !== undefined) {
        rows = this.db
          .query<PayloadRow>(
            `SELECT payload_json FROM usage_records
             WHERE mission_id = ? AND run_id = ?
             ORDER BY recorded_at ASC, usage_id ASC`,
          )
          .all(missionId, filter.runId);
      } else if (filter?.conversationId !== undefined) {
        rows = this.db
          .query<PayloadRow>(
            `SELECT payload_json FROM usage_records
             WHERE mission_id = ? AND conversation_id = ?
             ORDER BY recorded_at ASC, usage_id ASC`,
          )
          .all(missionId, filter.conversationId);
      } else {
        rows = this.db
          .query<PayloadRow>(
            `SELECT payload_json FROM usage_records
             WHERE mission_id = ?
             ORDER BY recorded_at ASC, usage_id ASC`,
          )
          .all(missionId);
      }
      return rows.map((row) => parseUsageRow(row.payload_json));
    } catch (err) {
      wrapStorageError(err, `Failed to list usage records for mission "${missionId}"`);
    }
  }

  // -------------------------------------------------------------------------
  // Persistent conversations (mission-partitioned, atomic turn commit)
  // -------------------------------------------------------------------------

  createConversation(input: {
    readonly missionId: MissionId;
    readonly conversationId: ConversationId;
    readonly title: string;
    readonly linkedRunId?: RunId | null;
    readonly createdAt: IsoTimestamp;
  }): ConversationRecord {
    this.assertOpen();
    const linkedRunId = input.linkedRunId ?? null;
    try {
      const tx = this.db.transaction(() => {
        const mission = this.db
          .query<{ mission_id: string }>("SELECT mission_id FROM missions WHERE mission_id = ?")
          .get(input.missionId);
        if (!mission) {
          throw new MonolithPersistenceError(
            "mission-not-found",
            `Mission "${input.missionId}" does not exist.`,
          );
        }
        const existing = this.db
          .query<{ conversation_id: string }>(
            "SELECT conversation_id FROM conversations WHERE conversation_id = ?",
          )
          .get(input.conversationId);
        if (existing) {
          throw new MonolithPersistenceError(
            "conversation-already-exists",
            `Conversation "${input.conversationId}" already exists.`,
          );
        }
        if (this.db.query("SELECT 1 FROM deleted_conversations WHERE conversation_id = ?").get(input.conversationId)) {
          throw new MonolithPersistenceError("conversation-not-found", "This conversation was deleted.");
        }
        if (linkedRunId !== null) {
          const run = this.db
            .query<RunRow>("SELECT * FROM runs WHERE mission_id = ? AND run_id = ?")
            .get(input.missionId, linkedRunId);
          if (!run) {
            throw new MonolithPersistenceError(
              "run-not-found",
              `Linked run "${linkedRunId}" was not found in mission "${input.missionId}".`,
            );
          }
        }
        this.db.run(
          `INSERT INTO conversations (conversation_id, mission_id, title, linked_run_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
          input.conversationId,
          input.missionId,
          input.title,
          linkedRunId,
          input.createdAt,
          input.createdAt,
        );
        return {
          conversationId: input.conversationId,
          missionId: input.missionId,
          title: input.title,
          linkedRunId,
          createdAt: input.createdAt,
          updatedAt: input.createdAt,
        };
      });
      return tx.immediate();
    } catch (err) {
      wrapStorageError(err, `Failed to create conversation "${input.conversationId}"`);
    }
  }

  getConversation(
    missionId: MissionId,
    conversationId: ConversationId,
  ): ConversationRecord | null {
    this.assertOpen();
    try {
      const row = this.db
        .query<ConversationRow>(
          "SELECT * FROM conversations WHERE mission_id = ? AND conversation_id = ?",
        )
        .get(missionId, conversationId);
      return row ? mapConversationRow(row) : null;
    } catch (err) {
      wrapStorageError(err, `Failed to read conversation "${conversationId}"`);
    }
  }

  listConversations(missionId: MissionId): readonly ConversationRecord[] {
    this.assertOpen();
    try {
      const rows = this.db
        .query<ConversationRow>(
          `SELECT * FROM conversations
           WHERE mission_id = ?
           ORDER BY updated_at DESC, conversation_id ASC`,
        )
        .all(missionId);
      return rows.map(mapConversationRow);
    } catch (err) {
      wrapStorageError(err, `Failed to list conversations for mission "${missionId}"`);
    }
  }

  private writableConversation(missionId: MissionId, conversationId: ConversationId): ConversationRecord {
    const conversation = this.getConversation(missionId, conversationId);
    if (!conversation) throw new MonolithPersistenceError("conversation-not-found", "No such conversation in this mission.");
    if (this.replayOnly(missionId)) throw new MonolithPersistenceError("scope-mismatch", "Replay-only conversations cannot be changed.");
    return conversation;
  }

  private auditConversationChange(missionId: MissionId, conversationId: ConversationId, action: string, reason: string, now: IsoTimestamp, metadata: Readonly<Record<string, string | number>> = {}): void {
    this.insertAuditInTx({ auditId: randomUUID(), missionId, runId: null, category: "validation", action,
      decision: "allow", reasonCode: action, reason, decidedAt: now, metadata: { conversationId, ...metadata } });
  }

  renameConversation(missionId: MissionId, conversationId: ConversationId, title: string, now: IsoTimestamp): ConversationRecord {
    this.assertOpen();
    const normalized = title.trim();
    if (!normalized || normalized.length > 200 || /[\u0000-\u001f\u007f]/.test(normalized)) throw new MonolithPersistenceError("integrity-violation", "Invalid conversation title.");
    return this.db.transaction(() => {
      const conversation = this.writableConversation(missionId, conversationId);
      if (conversation.title === normalized) return conversation;
      this.db.run("UPDATE conversations SET title = ?, updated_at = ? WHERE mission_id = ? AND conversation_id = ?", normalized, now, missionId, conversationId);
      this.auditConversationChange(missionId, conversationId, "conversation.renamed", "Operator renamed a conversation.", now);
      return { ...conversation, title: normalized, updatedAt: now };
    }).immediate();
  }

  deleteConversation(missionId: MissionId, conversationId: ConversationId, now: IsoTimestamp): void {
    this.assertOpen();
    this.db.transaction(() => {
      this.writableConversation(missionId, conversationId);
      this.db.run("INSERT INTO deleted_conversations (conversation_id, mission_id, deleted_at) VALUES (?, ?, ?)", conversationId, missionId, now);
      this.db.run("DELETE FROM conversation_memory WHERE mission_id = ? AND conversation_id = ?", missionId, conversationId);
      this.db.run("DELETE FROM conversation_context WHERE mission_id = ? AND conversation_id = ?", missionId, conversationId);
      this.db.run("DELETE FROM conversation_failed_attempts WHERE mission_id = ? AND conversation_id = ?", missionId, conversationId);
      this.db.run("DELETE FROM conversation_messages WHERE mission_id = ? AND conversation_id = ?", missionId, conversationId);
      this.db.run("DELETE FROM usage_records WHERE mission_id = ? AND conversation_id = ?", missionId, conversationId);
      this.db.run("DELETE FROM conversations WHERE mission_id = ? AND conversation_id = ?", missionId, conversationId);
      this.auditConversationChange(missionId, conversationId, "conversation.deleted", "Operator deleted a conversation and its chat history.", now);
    }).immediate();
    clearReuse(this);
  }

  /** Copy an explicitly selected General transcript into an existing writable mission.
   * Derived context, grants, usage and mission-specific finding pins remain in their original scope. */
  addConversationToMission(sourceMissionId: MissionId, conversationId: ConversationId, destinationMissionId: MissionId, newConversationId: ConversationId, now: IsoTimestamp): ConversationRecord {
    this.assertOpen();
    return this.db.transaction(() => {
      const source = this.writableConversation(sourceMissionId, conversationId);
      if (sourceMissionId !== "general" || source.linkedRunId !== null || destinationMissionId === "general") {
        throw new MonolithPersistenceError("scope-mismatch", "Only a standalone General chat can be added to a mission.");
      }
      if (!this.getMission(destinationMissionId)) throw new MonolithPersistenceError("mission-not-found", "Destination mission not found.");
      if (this.replayOnly(destinationMissionId)) throw new MonolithPersistenceError("scope-mismatch", "Replay-only missions cannot receive conversations.");
      if (this.db.query("SELECT 1 FROM conversations WHERE conversation_id = ? UNION ALL SELECT 1 FROM deleted_conversations WHERE conversation_id = ?").get(newConversationId, newConversationId)) {
        throw new MonolithPersistenceError("conversation-already-exists", "The new conversation identity is unavailable.");
      }
      const copied: ConversationRecord = { ...source, conversationId: newConversationId, missionId: destinationMissionId, createdAt: now, updatedAt: now };
      this.db.run("INSERT INTO conversations (conversation_id, mission_id, title, linked_run_id, created_at, updated_at) VALUES (?, ?, ?, NULL, ?, ?)",
        copied.conversationId, copied.missionId, copied.title, copied.createdAt, copied.updatedAt);
      const messages = this.listConversationMessages(sourceMissionId, conversationId);
      const ids = new Map(messages.map(message => [message.messageId, deriveStableId("msg", [newConversationId, message.messageId])]));
      for (const message of messages) {
        let attribution: ConversationAttribution | null = null;
        if (message.attribution) {
          const { adapterId, modelIdentity, syntheticMock, artifact } = message.attribution;
          const rootId = artifact ? ids.get(artifact.rootId) : undefined;
          const previousId = artifact?.previousId ? ids.get(artifact.previousId) : undefined;
          attribution = { adapterId, modelIdentity, syntheticMock,
            ...(artifact && rootId && (!artifact.previousId || previousId) ? { artifact: { ...artifact, rootId, ...(previousId ? { previousId } : {}) } } : {}) };
        }
        this.db.run("INSERT INTO conversation_messages (message_id, conversation_id, mission_id, sequence, role, content, attribution_json, usage_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)",
          ids.get(message.messageId)!, newConversationId, destinationMissionId, message.sequence, message.role, message.content,
          attribution ? JSON.stringify(attribution) : null, message.createdAt);
      }
      this.auditConversationChange(destinationMissionId, newConversationId, "conversation.copied", "Operator added a copy of a General chat to the mission.", now,
        { sourceConversationId: conversationId, messageCount: messages.length });
      return copied;
    }).immediate();
  }

  /** Only the operator's transcript view needs the entire archive. */
  conversationTail(missionId:MissionId,conversationId:ConversationId,expand=false) {
    this.assertOpen();
    return this.db.query<ConversationMessageRow>(
      "SELECT * FROM conversation_messages WHERE mission_id=? AND conversation_id=? ORDER BY sequence DESC LIMIT ?"
    ).all(missionId,conversationId,expand?64:16).reverse().map(mapConversationMessageRow);
  }

  conversationUsage(missionId:MissionId,conversationId:ConversationId,id:string):UsageRecord|null {
    this.assertOpen();
    const row=this.db.query<PayloadRow>(
      "SELECT payload_json FROM usage_records WHERE mission_id=? AND conversation_id=? AND usage_id=?"
    ).get(missionId,conversationId,id);
    return row?JSON.parse(row.payload_json):null;
  }

  getConversationContext(missionId:MissionId,conversationId:ConversationId):WorkingCheckpoint|null {
    this.assertOpen();
    const row=this.db.query<PayloadRow>(
      "SELECT payload_json FROM conversation_context WHERE mission_id=? AND conversation_id=?"
    ).get(missionId,conversationId);
    const tail=this.db.query<ConversationMessageRow>(
      "SELECT * FROM conversation_messages WHERE mission_id=? AND conversation_id=? ORDER BY sequence DESC LIMIT 2"
    ).all(missionId,conversationId);
    const [a,q]=tail;
    const digest=a?.usage_id?this.conversationUsage(missionId,conversationId,a.usage_id)?.checkpointDigest:null;
    if(!row&&!digest)return null;
    const invalid=()=>new MonolithPersistenceError("integrity-violation","Conversation checkpoint failed verification.");
    if(!row||!digest||!q||!a)throw invalid();
    const c:WorkingCheckpoint=JSON.parse(row.payload_json);
    if(c.missionId!==missionId||c.conversationId!==conversationId||c.through!==a.sequence||
       a.role!=="assistant"||q.role!=="operator"||q.sequence+1!==a.sequence||
       c.lastPair!==hashCanonicalValue([q.message_id,q.content,a.content])||
       digest!==hashCanonicalValue(c))throw invalid();
    const match=this.db.query<{matched:number}>(
      "SELECT 1 AS matched FROM conversation_messages WHERE mission_id=? AND conversation_id=? AND sequence=? AND message_id=? AND role='operator' AND content=?");
    for(const entry of [...c.entries,...c.corrections,...(c.opening?[c.opening]:[])]){
      if(!match.get(missionId,conversationId,entry.sequence,entry.id,entry.text))throw invalid();
    }
    return c;
  }

  getConversationMemory(missionId:MissionId,conversationId:ConversationId):ConversationMemoryRecord|null {
    this.assertOpen();
    const row=this.db.query<PayloadRow>(
      "SELECT payload_json FROM conversation_memory WHERE mission_id=? AND conversation_id=?"
    ).get(missionId,conversationId);
    if(!row)return null;
    try {
      const parsed=JSON.parse(row.payload_json) as ConversationMemoryRecord;
      if(parsed.missionId!==missionId||parsed.conversationId!==conversationId)return null;
      return parsed;
    } catch {
      return null;
    }
  }

  saveConversationMemory(record:ConversationMemoryRecord):void {
    this.assertOpen();
    this.db.query(
      "INSERT INTO conversation_memory(mission_id,conversation_id,payload_json,updated_at) VALUES(?,?,?,?) ON CONFLICT(mission_id,conversation_id) DO UPDATE SET payload_json=excluded.payload_json,updated_at=excluded.updated_at"
    ).run(record.missionId,record.conversationId,JSON.stringify(record),record.updatedAt);
  }

  hasCommittedConversationPair(missionId:MissionId,conversationId:ConversationId,operatorMessageId:string):boolean {
    this.assertOpen();
    return !!this.db.query<{matched:number}>(`SELECT 1 AS matched FROM conversation_messages q JOIN conversation_messages a
      ON a.mission_id=q.mission_id AND a.conversation_id=q.conversation_id AND a.sequence=q.sequence+1
      WHERE q.mission_id=? AND q.conversation_id=? AND q.message_id=? AND q.role='operator' AND a.role='assistant' AND a.usage_id IS NOT NULL`).get(missionId,conversationId,operatorMessageId);
  }

  recordFailedConversationAttempt(attempt: FailedConversationAttempt): FailedConversationAttempt {
    this.assertOpen();
    this.db.transaction(() => {
      const conv = this.db
        .query<{ conversation_id: string }>(
          "SELECT conversation_id FROM conversations WHERE mission_id = ? AND conversation_id = ?",
        )
        .get(attempt.missionId, attempt.conversationId);
      if (!conv) return;
      this.db.run(
        `INSERT OR REPLACE INTO conversation_failed_attempts
         (attempt_id, mission_id, conversation_id, after_sequence, prompt, error_code, error_message, cancelled, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        attempt.attemptId,
        attempt.missionId,
        attempt.conversationId,
        attempt.afterSequence,
        attempt.prompt,
        attempt.errorCode,
        attempt.errorMessage,
        attempt.cancelled ? 1 : 0,
        attempt.createdAt,
      );
      this.db.run(
        "UPDATE conversations SET updated_at = ? WHERE mission_id = ? AND conversation_id = ?",
        attempt.createdAt,
        attempt.missionId,
        attempt.conversationId,
      );
    }).immediate();
    return attempt;
  }

  listFailedConversationAttempts(
    missionId: MissionId,
    conversationId: ConversationId,
  ): readonly FailedConversationAttempt[] {
    this.assertOpen();
    const rows = this.db
      .query<{
        attempt_id: string;
        mission_id: string;
        conversation_id: string;
        after_sequence: number;
        prompt: string;
        error_code: string;
        error_message: string;
        cancelled: number;
        created_at: string;
      }>(
        `SELECT * FROM conversation_failed_attempts
         WHERE mission_id = ? AND conversation_id = ?
         ORDER BY after_sequence ASC, created_at ASC`,
      )
      .all(missionId, conversationId);
    return rows.map((row) => ({
      attemptId: row.attempt_id,
      missionId: row.mission_id as MissionId,
      conversationId: row.conversation_id as ConversationId,
      afterSequence: row.after_sequence,
      prompt: row.prompt,
      errorCode: row.error_code,
      errorMessage: row.error_message,
      cancelled: row.cancelled === 1,
      createdAt: row.created_at as IsoTimestamp,
    }));
  }

  listConversationMessages(
    missionId: MissionId,
    conversationId: ConversationId,
  ): readonly ConversationMessage[] {
    this.assertOpen();
    try {
      const rows = this.db
        .query<ConversationMessageRow>(
          `SELECT * FROM conversation_messages
           WHERE mission_id = ? AND conversation_id = ?
           ORDER BY sequence ASC`,
        )
        .all(missionId, conversationId);
      return rows.map(mapConversationMessageRow);
    } catch (err) {
      wrapStorageError(
        err,
        `Failed to list messages for conversation "${conversationId}"`,
      );
    }
  }

  commitConversationTurn(
    input: CommitConversationTurnInput,
  ): CommitConversationTurnResult {
    this.assertOpen();
    try {
      const tx = this.db.transaction(() => {
        const convRow = this.db
          .query<ConversationRow>(
            "SELECT * FROM conversations WHERE mission_id = ? AND conversation_id = ?",
          )
          .get(input.missionId, input.conversationId);
        if (!convRow) {
          throw new MonolithPersistenceError(
            "conversation-not-found",
            `Conversation "${input.conversationId}" was not found in mission "${input.missionId}".`,
          );
        }

        const seqRow = this.db
          .query<{ max_seq: number | null }>(
            "SELECT MAX(sequence) AS max_seq FROM conversation_messages WHERE mission_id = ? AND conversation_id = ?",
          )
          .get(input.missionId, input.conversationId);
        this.requireMissionSnapshot(input.missionId, input.expectedMissionSnapshot);
        const lastSequence = seqRow?.max_seq ?? 0;
        if (lastSequence !== input.expectedLastSequence) {
          throw new MonolithPersistenceError(
            "stale-conversation",
            "This conversation changed while HAL was replying. The turn was not saved. Review the latest messages before retrying.",
          );
        }
        let nextSeq = lastSequence + 1;

        const opMsg: ConversationMessage = {
          messageId: input.operatorMessage.messageId,
          conversationId: input.conversationId,
          missionId: input.missionId,
          sequence: nextSeq,
          role: "operator",
          content: input.operatorMessage.content,
          attribution: null,
          usageId: null,
          createdAt: input.operatorMessage.createdAt,
        };
        this.db.run(
          `INSERT INTO conversation_messages
             (message_id, conversation_id, mission_id, sequence, role, content, attribution_json, usage_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          opMsg.messageId,
          opMsg.conversationId,
          opMsg.missionId,
          opMsg.sequence,
          opMsg.role,
          opMsg.content,
          null,
          null,
          opMsg.createdAt,
        );
        nextSeq += 1;

        let assistantMsg: ConversationMessage | null = null;
        if (input.assistantMessage) {
          assistantMsg = {
            messageId: input.assistantMessage.messageId,
            conversationId: input.conversationId,
            missionId: input.missionId,
            sequence: nextSeq,
            role: "assistant",
            content: input.assistantMessage.content,
            attribution: input.assistantMessage.attribution,
            usageId: input.assistantMessage.usageId,
            createdAt: input.assistantMessage.createdAt,
          };
          this.db.run(
            `INSERT INTO conversation_messages
               (message_id, conversation_id, mission_id, sequence, role, content, attribution_json, usage_id, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            assistantMsg.messageId,
            assistantMsg.conversationId,
            assistantMsg.missionId,
            assistantMsg.sequence,
            assistantMsg.role,
            assistantMsg.content,
            JSON.stringify(assistantMsg.attribution),
            assistantMsg.usageId,
            assistantMsg.createdAt,
          );
        }

        if(input.checkpoint){
          const c=input.checkpoint;
          if(!assistantMsg || c.through!==assistantMsg.sequence || c.missionId!==input.missionId||
             c.conversationId!==input.conversationId||c.lastPair!==hashCanonicalValue([opMsg.messageId,opMsg.content,assistantMsg.content])||
             input.usageRecords?.find(u=>u.usageId===assistantMsg.usageId)?.checkpointDigest!==hashCanonicalValue(c))
            throw new MonolithPersistenceError("integrity-violation","Checkpoint is not bound to this exchange.");
          this.db.run("INSERT OR REPLACE INTO conversation_context(mission_id,conversation_id,payload_json) VALUES(?,?,?)",
             input.missionId,input.conversationId,JSON.stringify(c));
        }
        if (input.usageRecords) {
          for (const usage of input.usageRecords) {
            if (usage.conversationId !== input.conversationId) {
              throw new MonolithPersistenceError(
                "scope-mismatch",
                `Usage record "${usage.usageId}" conversationId does not match "${input.conversationId}".`,
              );
            }
            this.insertUsageInTx(input.missionId, usage);
          }
        }

        if (input.audits) {
          for (const audit of input.audits) {
            if (audit.missionId !== input.missionId) {
              throw new MonolithPersistenceError(
                "scope-mismatch",
                `Audit record "${audit.auditId}" missionId does not match "${input.missionId}".`,
              );
            }
            this.insertAuditInTx(audit);
          }
        }

        const updatedAt = assistantMsg?.createdAt ?? opMsg.createdAt;
        this.db.run(
          "UPDATE conversations SET updated_at = ? WHERE mission_id = ? AND conversation_id = ?",
          updatedAt,
          input.missionId,
          input.conversationId,
        );

        this.triggerFault("commit-result");

        return {
          conversation: {
            ...mapConversationRow(convRow),
            updatedAt,
          },
          operatorMessage: opMsg,
          assistantMessage: assistantMsg,
        };
      });
      // Acquire the SQLite writer lock before checking the sequence across connections.
      return tx.immediate();
    } catch (err) {
      wrapStorageError(
        err,
        `Failed to commit turn for conversation "${input.conversationId}"`,
      );
    }
  }

  recordAudit(audit: AuditRecord): void {
    this.assertOpen();
    try {
      const tx = this.db.transaction(() => {
        const mission = this.db
          .query<{ mission_id: string }>("SELECT mission_id FROM missions WHERE mission_id = ?")
          .get(audit.missionId);
        if (!mission) {
          throw new MonolithPersistenceError(
            "mission-not-found",
            `Mission "${audit.missionId}" does not exist.`,
          );
        }
        this.insertAuditInTx(audit);
        this.triggerFault("write-audit");
      });
      tx();
    } catch (err) {
      wrapStorageError(err, `Failed to record audit entry "${audit.auditId}"`);
    }
  }

  listAudit(missionId: MissionId, runId?: RunId): readonly AuditRecord[] {
    this.assertOpen();
    try {
      const rows =
        runId !== undefined
          ? this.db
              .query<AuditRow>(
                `SELECT * FROM audit_log
                 WHERE mission_id = ? AND run_id = ?
                 ORDER BY decided_at ASC, audit_id ASC`,
              )
              .all(missionId, runId)
          : this.db
              .query<AuditRow>(
                `SELECT * FROM audit_log
                 WHERE mission_id = ?
                 ORDER BY decided_at ASC, audit_id ASC`,
              )
              .all(missionId);
      return rows.map(mapAuditRow);
    } catch (err) {
      wrapStorageError(err, `Failed to list audit entries for mission "${missionId}"`);
    }
  }

  // -------------------------------------------------------------------------
  // Checkpoints & Results
  // -------------------------------------------------------------------------

  commitCheckpoint(
    missionId: MissionId,
    runId: RunId,
    input: {
      readonly checkpointId: string;
      readonly stage: CheckpointStage;
      readonly committedEvidenceIds: readonly EvidenceId[];
      readonly plannedArtifacts: readonly PlannedArtifactRef[];
      readonly resumable: boolean;
      readonly createdAt: IsoTimestamp;
      readonly note: string | null;
    },
  ): RunCheckpoint {
    this.assertOpen();
    try {
      const tx = this.db.transaction((): RunCheckpoint => {
        const runRow = this.db
          .query<RunRow>("SELECT * FROM runs WHERE mission_id = ? AND run_id = ?")
          .get(missionId, runId);
        if (!runRow) {
          throw new MonolithPersistenceError(
            "run-not-found",
            `Run "${runId}" was not found in mission "${missionId}".`,
          );
        }
        return this.insertCheckpointInTx(missionId, runId, runRow.state as RunState, input);
      });
      return tx();
    } catch (err) {
      wrapStorageError(err, `Failed to commit checkpoint "${input.checkpointId}"`);
    }
  }

  getLatestCheckpoint(missionId: MissionId, runId: RunId): RunCheckpoint | null {
    this.assertOpen();
    try {
      const row = this.db
        .query<PayloadRow>(
          `SELECT payload_json FROM checkpoints
           WHERE mission_id = ? AND run_id = ?
           ORDER BY sequence DESC
           LIMIT 1`,
        )
        .get(missionId, runId);
      return row ? (JSON.parse(row.payload_json) as RunCheckpoint) : null;
    } catch (err) {
      wrapStorageError(err, `Failed to load latest checkpoint for run "${runId}"`);
    }
  }

  listCheckpoints(missionId: MissionId, runId: RunId): readonly RunCheckpoint[] {
    this.assertOpen();
    try {
      const rows = this.db
        .query<PayloadRow>(
          `SELECT payload_json FROM checkpoints
           WHERE mission_id = ? AND run_id = ?
           ORDER BY sequence ASC`,
        )
        .all(missionId, runId);
      return rows.map((row) => JSON.parse(row.payload_json) as RunCheckpoint);
    } catch (err) {
      wrapStorageError(err, `Failed to list checkpoints for run "${runId}"`);
    }
  }

  listAcceptedResults(missionId: MissionId, runId: RunId): readonly AssessmentResultRecord[] {
    this.assertOpen();
    try {
      const rows = this.db
        .query<PayloadRow>(
          `SELECT payload_json FROM assessment_results
           WHERE mission_id = ? AND run_id = ? AND status = 'accepted'
           ORDER BY recorded_at ASC, result_id ASC`,
        )
        .all(missionId, runId);
      return rows.map((row) => JSON.parse(row.payload_json) as AssessmentResultRecord);
    } catch (err) {
      wrapStorageError(err, `Failed to list accepted results for run "${runId}"`);
    }
  }

  listRejectedResults(missionId: MissionId, runId: RunId): readonly AssessmentResultRecord[] {
    this.assertOpen();
    try {
      const rows = this.db
        .query<PayloadRow>(
          `SELECT payload_json FROM assessment_results
           WHERE mission_id = ? AND run_id = ? AND status = 'rejected'
           ORDER BY recorded_at ASC, result_id ASC`,
        )
        .all(missionId, runId);
      return rows.map((row) => JSON.parse(row.payload_json) as AssessmentResultRecord);
    } catch (err) {
      wrapStorageError(err, `Failed to list rejected results for run "${runId}"`);
    }
  }

  // -------------------------------------------------------------------------
  // Atomic CHANDRA-authorized run transition + result + checkpoint + audit
  // -------------------------------------------------------------------------

  commitAuthorizedTransition(input: CommitTransitionInput): CommitTransitionResult {
    this.assertOpen();
    const { transition } = input;
    if (transition.authorized !== true) {
      throw new MonolithPersistenceError(
        "invalid-transition",
        "MONOLITH only persists CHANDRA-authorized transitions.",
      );
    }
    try {
      const tx = this.db.transaction((): CommitTransitionResult => {
        this.requireMissionSnapshot(transition.missionId, input.expectedMissionSnapshot);
        const runRow = this.db
          .query<RunRow>("SELECT * FROM runs WHERE mission_id = ? AND run_id = ?")
          .get(transition.missionId, transition.runId);
        if (!runRow) {
          throw new MonolithPersistenceError(
            "run-not-found",
            `Run "${transition.runId}" was not found in mission "${transition.missionId}".`,
          );
        }

        const current = mapRunRow(runRow);
        if (isTerminalRunState(current.state)) {
          throw new MonolithPersistenceError(
            "terminal-run-immutable",
            `Run "${current.runId}" is in terminal state "${current.state}" and cannot transition to "${transition.toState}".`,
          );
        }
        if (current.state !== transition.fromState) {
          throw new MonolithPersistenceError(
            "stale-run-state",
            `Run "${current.runId}" is currently "${current.state}", not expected "${transition.fromState}".`,
          );
        }
        if (!isPermittedRunTransition(transition.fromState, transition.toState)) {
          throw new MonolithPersistenceError(
            "invalid-transition",
            `Transition "${transition.fromState}" -> "${transition.toState}" is not permitted in M0.`,
          );
        }

        let persistedResult: AssessmentResultRecord | null = null;
        if (input.result !== undefined && input.result !== null) {
          const result = input.result;
          if (
            result.missionId !== transition.missionId ||
            result.runId !== transition.runId
          ) {
            throw new MonolithPersistenceError(
              "scope-mismatch",
              "Assessment result scope does not match target mission/run.",
            );
          }
          if (result.status === "accepted") {
            if (transition.toState !== "completed" && transition.toState !== "partial") {
              throw new MonolithPersistenceError(
                "integrity-violation",
                `Accepted assessment result cannot be committed under state "${transition.toState}".`,
              );
            }
            if (result.draft === null) {
              throw new MonolithPersistenceError(
                "integrity-violation",
                "Accepted assessment result must carry a non-null draft claim.",
              );
            }
            this.verifyCitedEvidenceExistsInTx(transition.missionId, transition.runId, [
              ...result.draft.supportingCitations,
              ...result.draft.contradictoryCitations,
            ]);
          }
          this.db.run(
            `INSERT INTO assessment_results (
              result_id, mission_id, run_id, claim_id, status, payload_json, recorded_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
            result.resultId,
            result.missionId,
            result.runId,
            result.claimId,
            result.status,
            JSON.stringify(result),
            result.recordedAt,
          );
          this.triggerFault("commit-result");
          persistedResult = result;
        }

        let persistedCheckpoint: RunCheckpoint | null = null;
        if (input.checkpoint !== undefined && input.checkpoint !== null) {
          persistedCheckpoint = this.insertCheckpointInTx(
            transition.missionId,
            transition.runId,
            transition.toState,
            input.checkpoint,
          );
        }

        const nextPinned = input.updatedPinned ?? current.pinned;
        const nextFailure = input.failure !== undefined ? input.failure : current.failure;
        const nextCompletedAt = isTerminalRunState(transition.toState)
          ? transition.decidedAt
          : current.completedAt;

        this.db.run(
          `UPDATE runs
           SET state = ?, pinned_json = ?, updated_at = ?, completed_at = ?, failure_json = ?
           WHERE mission_id = ? AND run_id = ?`,
          transition.toState,
          JSON.stringify(nextPinned),
          transition.decidedAt,
          nextCompletedAt,
          nextFailure ? JSON.stringify(nextFailure) : null,
          transition.missionId,
          transition.runId,
        );
        this.triggerFault("transition-run");

        this.insertAuditInTx(transition.audit);
        if (input.extraAudits) {
          for (const extra of input.extraAudits) {
            if (extra.missionId !== transition.missionId) {
              throw new MonolithPersistenceError(
                "scope-mismatch",
                "Audit record missionId does not match target mission.",
              );
            }
            this.insertAuditInTx(extra);
          }
        }
        this.triggerFault("write-audit");

        if (input.salAgreement) {
          // Annotation only: a missing review row is not an integrity failure of this commit.
          this.db
            .run(
              `UPDATE sal_reviews
               SET payload_json = json_set(payload_json, '$.agreement', json(?), '$.comparedLabel', json(?))
               WHERE mission_id = ? AND run_id = ?`,
              JSON.stringify(input.salAgreement.agreement),
              JSON.stringify(input.salAgreement.comparedLabel),
              transition.missionId,
              transition.runId,
            );
        }

        const updatedRow = this.db
          .query<RunRow>("SELECT * FROM runs WHERE mission_id = ? AND run_id = ?")
          .get(transition.missionId, transition.runId);
        return {
          run: mapRunRow(updatedRow!),
          checkpoint: persistedCheckpoint,
          result: persistedResult,
        };
      });
      return tx();
    } catch (err) {
      wrapStorageError(
        err,
        `Failed to commit transition ${transition.fromState} -> ${transition.toState} for run "${transition.runId}"`,
      );
    }
  }

  // -------------------------------------------------------------------------
  // SAL independent reviews (one per run; attributable criticism, never authority)
  // -------------------------------------------------------------------------

  /** Inserts or replaces the SAL review record of one run. */
  recordSalReview(missionId: MissionId, record: SalReviewRecord): void {
    this.assertOpen();
    if (record.missionId !== missionId) {
      throw new MonolithPersistenceError("scope-mismatch", "SAL review missionId does not match the target mission.");
    }
    try {
      this.db
        .run(
          `INSERT INTO sal_reviews (mission_id, run_id, payload_json, recorded_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT (mission_id, run_id)
           DO UPDATE SET payload_json = excluded.payload_json, recorded_at = excluded.recorded_at`,
          missionId,
          record.runId,
          JSON.stringify(record),
          record.recordedAt,
        );
    } catch (err) {
      wrapStorageError(err, `Failed to record SAL review for run "${record.runId}"`);
    }
  }

  getSalReview(missionId: MissionId, runId: RunId): SalReviewRecord | null {
    this.assertOpen();
    const row = this.db
      .query<PayloadRow>("SELECT payload_json FROM sal_reviews WHERE mission_id = ? AND run_id = ?")
      .get(missionId, runId);
    return row ? (JSON.parse(row.payload_json) as SalReviewRecord) : null;
  }

  /** All SAL reviews of a mission across runs, oldest first. */
  listSalReviews(missionId: MissionId): SalReviewRecord[] {
    this.assertOpen();
    const rows = this.db
      .query<PayloadRow & { run_id: string }>(
        "SELECT run_id, payload_json FROM sal_reviews WHERE mission_id = ? ORDER BY recorded_at, run_id",
      )
      .all(missionId);
    return rows.map((row) => JSON.parse(row.payload_json) as SalReviewRecord);
  }

  // -------------------------------------------------------------------------
  // Foundational reasoning records (M3.1A.1; additive, mission-partitioned)
  // -------------------------------------------------------------------------

  /**
   * Atomically validates and persists reasoning records produced by `runId`.
   * Inside one transaction the batch must resolve every reference inside the
   * mission, cite only evidence linked to this run, and stay acyclic; then each
   * new record is stored canonically under its producing run and the run is
   * linked to what it produced or referenced. An identical re-derivation of a
   * persisted record is a no-op; different content under the same id is a
   * conflict. Terminal runs are immutable: reference their records from a
   * descendant run instead of re-recording them.
   */
  recordReasoningRecords(input: RecordReasoningRecordsInput): RecordReasoningRecordsResult {
    this.assertOpen();
    for (const record of input.records) {
      if (record.missionId !== input.missionId) {
        throw new MonolithPersistenceError(
          "scope-mismatch",
          `Reasoning record "${getReasoningNodeId(record)}" belongs to mission "${record.missionId}", not "${input.missionId}".`,
        );
      }
    }
    try {
      const tx = this.db.transaction((): RecordReasoningRecordsResult => {
        const current = readRunLineage(this.db, input.missionId, input.runId);
        if (!current) {
          throw new MonolithPersistenceError(
            "run-not-found",
            `Run "${input.runId}" was not found in mission "${input.missionId}".`,
          );
        }
        if (isTerminalRunState(current.state)) {
          throw new MonolithPersistenceError(
            "terminal-run-immutable",
            `Run "${input.runId}" is ${current.state}; its reasoning records can be referenced from a descendant run but not extended.`,
          );
        }
        const result = recordReasoningRecordsInTx(this.db, input, current);
        this.triggerFault("record-reasoning");
        return result;
      });
      return tx();
    } catch (err) {
      wrapStorageError(err, `Failed to record reasoning records for run "${input.runId}"`);
    }
  }

  /** One reasoning record by node id, or null. */
  getReasoningRecord(missionId: MissionId, nodeId: string): FoundationalReasoningRecord | null {
    this.assertOpen();
    try {
      return selectReasoningRecord(this.db, missionId, nodeId);
    } catch (err) {
      wrapStorageError(err, `Failed to read reasoning record "${nodeId}"`);
    }
  }

  /**
   * Reasoning records of a mission, oldest first. With `runId`, the records
   * produced by that run or referenced by it (including ancestor-run records).
   */
  listReasoningRecords(missionId: MissionId, runId?: RunId): readonly FoundationalReasoningRecord[] {
    this.assertOpen();
    try {
      return selectReasoningRecords(this.db, missionId, runId);
    } catch (err) {
      wrapStorageError(err, `Failed to list reasoning records for mission "${missionId}"`);
    }
  }

  /**
   * Persisted reasoning-record index of one mission: node kind, producing run,
   * semantic digest and revision-chain position. Evidence is listed via `listEvidence`.
   */
  getReasoningNodeIndex(missionId: MissionId): readonly ReasoningRecordNodeIndexEntry[] {
    this.assertOpen();
    try {
      return selectReasoningNodeIndex(this.db, missionId);
    } catch (err) {
      wrapStorageError(err, `Failed to read the reasoning node index for mission "${missionId}"`);
    }
  }

  // -------------------------------------------------------------------------
  // Persistent knowledge ledger (M3.2B)
  // -------------------------------------------------------------------------

  /** Terminal runs of a mission; a knowledge session may reference their records. */
  listTerminalRunIds(missionId: MissionId): readonly RunId[] {
    this.assertOpen();
    try {
      return listTerminalRunIds(this.db, missionId);
    } catch (err) {
      wrapStorageError(err, `Failed to list terminal runs for mission "${missionId}"`);
    }
  }

  /**
   * Atomically persists one knowledge batch of a non-terminal knowledge-session
   * run: its foundational records (hypotheses, assessment revisions) and its
   * ledger records. Reference integrity of both parts is re-verified inside
   * the transaction against the persisted mission index; the explicit
   * `permittedHistoricalRunIds` must all be terminal runs of the mission.
   * Either the whole batch is written or nothing is. Terminal runs are immutable.
   */
  recordKnowledgeBatch(input: {
    readonly missionId: MissionId;
    readonly runId: RunId;
    readonly reasoningRecords: readonly FoundationalReasoningRecord[];
    readonly ledgerRecords: readonly KnowledgeLedgerRecord[];
    readonly permittedHistoricalRunIds: readonly RunId[];
  }): {
    readonly reasoning: RecordReasoningRecordsResult;
    readonly knowledge: RecordKnowledgeLedgerResult;
  } {
    this.assertOpen();
    for (const record of input.reasoningRecords) {
      if (record.missionId !== input.missionId) {
        throw new MonolithPersistenceError(
          "scope-mismatch",
          `Reasoning record "${getReasoningNodeId(record)}" belongs to mission "${record.missionId}", not "${input.missionId}".`,
        );
      }
    }
    for (const record of input.ledgerRecords) {
      if (record.missionId !== input.missionId) {
        throw new MonolithPersistenceError(
          "scope-mismatch",
          `Knowledge record "${getKnowledgeRecordId(record)}" belongs to mission "${record.missionId}", not "${input.missionId}".`,
        );
      }
    }
    try {
      const tx = this.db.transaction((): {
        readonly reasoning: RecordReasoningRecordsResult;
        readonly knowledge: RecordKnowledgeLedgerResult;
      } => {
        const current = readRunLineage(this.db, input.missionId, input.runId);
        if (!current) {
          throw new MonolithPersistenceError(
            "run-not-found",
            `Run "${input.runId}" was not found in mission "${input.missionId}".`,
          );
        }
        if (isTerminalRunState(current.state)) {
          throw new MonolithPersistenceError(
            "terminal-run-immutable",
            `Run "${input.runId}" is ${current.state}; its knowledge records can be referenced from a later session but not extended.`,
          );
        }
        const permitted = verifyPermittedHistoricalRunsInTx(this.db, input.missionId, input.permittedHistoricalRunIds);
        const reasoning = recordReasoningRecordsInTx(
          this.db,
          {
            missionId: input.missionId,
            runId: input.runId,
            records: input.reasoningRecords,
            permittedHistoricalRunIds: input.permittedHistoricalRunIds,
          },
          current,
        );
        const knowledge = recordKnowledgeLedgerInTx(
          this.db,
          {
            missionId: input.missionId,
            runId: input.runId,
            records: input.ledgerRecords,
            reasoningRecords: input.reasoningRecords,
          },
          permitted,
        );
        this.triggerFault("record-knowledge");
        return { reasoning, knowledge };
      });
      return tx();
    } catch (err) {
      wrapStorageError(err, `Failed to record the knowledge batch of run "${input.runId}"`);
    }
  }

  private investigationEvents(missionId:string) {
    let previous:string|null=null;
    return this.db.query<{event_id:string;payload_json:string}>(
      "SELECT event_id,payload_json FROM investigation_events WHERE mission_id=? ORDER BY sequence"
    ).all(missionId).map(row=>{
      const event=JSON.parse(row.payload_json) as InvestigationEvent;
      const {eventId,...body}=event;
      if (eventId!==row.event_id || body.previous!==previous || body.missionId!==missionId ||
          !modes.includes(body.mode) || hashCanonicalValue(body)!==eventId)
        throw new MonolithPersistenceError("integrity-violation","Invalid review history.");
      previous=eventId;
      return event;
    });
  }

  diagnosticPreferences(){
    const row=this.db.query<PayloadRow>("SELECT payload_json FROM diagnostic_preferences WHERE singleton=1").get();
    return row?JSON.parse(row.payload_json) as unknown:null;
  }

  saveDiagnosticPreferences(p:import("../contracts/diagnostics.ts").DiagnosticPreferences){
    this.db.run("INSERT OR REPLACE INTO diagnostic_preferences VALUES(1,?)",[JSON.stringify(p)]);
  }

  diagnosticHistory(scope:string){
    return this.db.query<PayloadRow>("SELECT payload_json FROM diagnostic_receipts WHERE scope=? ORDER BY rowid DESC")
      .all(scope).map(row=>JSON.parse(row.payload_json) as import("../contracts/diagnostics.ts").DiagnosticReceipt);
  }

  updateDiagnostics(scope:string,remove:readonly string[],receipt?:import("../contracts/diagnostics.ts").DiagnosticReceipt,
      expected?:readonly string[]){
    return this.db.transaction(()=>{
      if(expected&&JSON.stringify(this.diagnosticHistory(scope).map(r=>r.id))!==JSON.stringify(expected))return false;
      for(const id of remove)this.db.run("DELETE FROM diagnostic_receipts WHERE scope=? AND id=?",[scope,id]);
      if(receipt)this.db.run("INSERT INTO diagnostic_receipts VALUES(?,?,?,?)",
        [scope,receipt.id,receipt.expires,JSON.stringify(receipt)]);
      return true;
    }).immediate();
  }

  markDiagnostic(scope:string,id:string,role:"sal"|"hal"){
    this.db.run("UPDATE diagnostic_receipts SET payload_json=json_set(payload_json,?,json('true')) WHERE scope=? AND id=?",
      ["$."+role,scope,id]);
  }

  replayOnly(missionId:string) {
    this.assertOpen();
    return this.investigationEvents(missionId).at(-1)?.mode==="replay";
  }

  appendInvestigation(event:InvestigationEvent,audit:AuditRecord) {
    this.assertOpen();
    this.db.transaction(()=>{
      const {eventId,...body}=event;
      const prior=this.investigationEvents(event.missionId).at(-1);
      if (event.missionId!==audit.missionId || audit.action!=="mission.cases" || audit.decision!=="allow" ||
          audit.metadata.eventId!==eventId || hashCanonicalValue(body)!==eventId || event.previous!==(prior?.eventId??null) ||
          (event.action!=="mode" && (event.mode==="replay" || event.mode!==(prior?.mode??"laboratory"))))
        throw new MonolithPersistenceError("scope-mismatch","Invalid review authorization.");
      this.requireMissionSnapshot(event.missionId,event.snapshotId);
      this.db.query("INSERT INTO investigation_events(mission_id,event_id,payload_json) VALUES(?,?,?)")
        .run(event.missionId,eventId,JSON.stringify(event));
      this.recordAudit(audit);
    }).immediate();
  }

  trialEvents(missionId:string):TrialEvent[] {
    this.assertOpen();
    let previous:string|null=null;
    return this.db.query<{event_id:string;payload_json:string}>(
      "SELECT event_id,payload_json FROM review_trials WHERE mission_id=? ORDER BY sequence"
    ).all(missionId).map(row=>{
      const event=JSON.parse(row.payload_json) as TrialEvent;
      const {eventId,...body}=event;
      if(eventId!==row.event_id || body.previous!==previous || body.missionId!==missionId || hashCanonicalValue(body)!==eventId)
        throw new MonolithPersistenceError("integrity-violation","Invalid trial history.");
      previous=eventId;
      return event;
    });
  }

  appendTrial(event:TrialEvent,snapshot:string,audit:AuditRecord) {
    this.assertOpen();
    this.db.transaction(()=>{
      const {eventId,...body}=event;
      if(audit.missionId!==event.missionId || audit.action!=="mission.cases" || audit.decision!=="allow" ||
         audit.metadata.eventId!==eventId || hashCanonicalValue(body)!==eventId || this.replayOnly(event.missionId))
        throw new MonolithPersistenceError("scope-mismatch","Invalid trial authorization.");
      this.requireMissionSnapshot(event.missionId,snapshot);
      if(event.previous!==(this.trialEvents(event.missionId).at(-1)?.eventId??null))
        throw new MonolithPersistenceError("stale-mission","Trial updated in another window.");
      this.db.query("INSERT INTO review_trials(mission_id,event_id,payload_json) VALUES(?,?,?)")
        .run(event.missionId,eventId,JSON.stringify(event));
      this.recordAudit(audit);
    }).immediate();
  }

  requestAllowance(missionId:string) {
    this.assertOpen();
    const row=this.db.query<{version:number;maximum:number;used:number}>(
      "SELECT version,maximum,used FROM mission_request_limits WHERE mission_id=?").get(missionId);
    return {limit:row?.maximum??null,used:row?.used??0,version:row?.version??0};
  }

  setRequestAllowance(missionId:string,limit:number,version:number,audit:AuditRecord) {
    this.assertOpen();
    return this.db.transaction(()=>{
      if(audit.action!=="mission.cases" || audit.decision!=="allow" || audit.missionId!==missionId ||
        this.replayOnly(missionId) || !Number.isSafeInteger(limit) || limit<0)
        throw new MonolithPersistenceError("scope-mismatch","Cannot change request limit.");
      if(this.requestAllowance(missionId).version!==version)
        throw new MonolithPersistenceError("stale-mission","Refresh the request limit.");
      this.db.query(`INSERT INTO mission_request_limits VALUES(?,?,?,0)
        ON CONFLICT(mission_id) DO UPDATE SET maximum=excluded.maximum,version=excluded.version`)
        .run(missionId,version+1,limit);
      this.recordAudit({...audit,metadata:{action:"request-limit",limit,version:version+1}});
      return this.requestAllowance(missionId);
    }).immediate();
  }

  // Reserve before each authorized outbound attempt, including explicit retries.
  // Never refund aborted or failed requests since the remote side may have received them.
  reserveRequest(missionId:string, reserveProvider?:()=>boolean) {
    this.assertOpen();
    return this.db.transaction(()=>{
      if(this.replayOnly(missionId)) return false;
      const {limit,used}=this.requestAllowance(missionId);
      if(limit!==null && used>=limit) return false;
      if(reserveProvider && !reserveProvider()) return false;
      if(limit===null) return true;
      this.db.query("UPDATE mission_request_limits SET used=used+1 WHERE mission_id=?").run(missionId);
      return true;
    }).immediate();
  }

  artifactEditions(missionId:string):ArtifactEdition[] {
    this.assertOpen();
    const heads=new Map<string,ArtifactEdition>();
    return this.db.query<{artifact_id:string;revision:number;event_id:string;payload_json:string}>(
      "SELECT artifact_id,revision,event_id,payload_json FROM mission_artifact_editions WHERE mission_id=? ORDER BY sequence"
    ).all(missionId).map(row=>{
      const event=JSON.parse(row.payload_json) as ArtifactEdition;
      const {eventId,...body}=event;
      const prior=heads.get(event.artifactId);
      if (eventId!==row.event_id || event.missionId!==missionId || event.artifactId!==row.artifact_id ||
          event.revision!==row.revision || event.revision!==(prior?.revision??0)+1 ||
          event.previous!==(prior?.eventId??null) || hashCanonicalValue(body)!==eventId)
        throw new MonolithPersistenceError("integrity-violation","Artifact revision verification failed.");
      heads.set(event.artifactId,event);
      return event;
    });
  }

  appendArtifact(event:ArtifactEdition,snapshotId:string,audit:AuditRecord,versions:ReadonlyMap<string,number>) {
    this.assertOpen();
    this.db.transaction(()=>{
      const {eventId,...body}=event;
      if (event.missionId!==audit.missionId || audit.action!=="mission.cases" || audit.decision!=="allow" ||
          audit.metadata.eventId!==eventId || hashCanonicalValue(body)!==eventId)
        throw new MonolithPersistenceError("scope-mismatch","Missing artifact authorization.");
      this.requireMissionSnapshot(event.missionId,snapshotId);
      for(const [id,through] of versions)
        if((this.getConversationContext(event.missionId,id)?.through??0)!==through)
          throw new MonolithPersistenceError("stale-mission","A linked task changed. Review the current fields.");
      const old=this.artifactEditions(event.missionId).findLast(e=>e.artifactId===event.artifactId);
      if ((old?.eventId??null)!==event.previous || (old?.revision??0)+1!==event.revision)
        throw new MonolithPersistenceError("stale-mission","Refresh the artifact before editing.");
      this.db.query("INSERT INTO mission_artifact_editions(mission_id,artifact_id,revision,event_id,payload_json) VALUES(?,?,?,?,?)")
        .run(event.missionId,event.artifactId,event.revision,eventId,JSON.stringify(event));
      this.recordAudit(audit);
    }).immediate();
  }

  /** Replay reservation, authorization checks, case changes and receipt commit as a single unit. */
  teamTransaction<T>(policy:string, nonce:string, action:(prior:()=>unknown[])=>{result:T;receipt:unknown}):T {
    this.assertOpen();
    return this.db.transaction(()=>{
      if (this.db.query<{policy:string}>("SELECT policy FROM team_binding").get()?.policy !== policy ||
          this.db.query("SELECT seq FROM team_receipts WHERE nonce=?").get(nonce))
        throw new Error("Team policy mismatch or request already used.");
      const prior=()=>this.db.query<{receipt:string}>("SELECT receipt FROM team_receipts ORDER BY seq").all().map(row=>JSON.parse(row.receipt) as unknown);
      const {result,receipt}=action(prior);
      this.db.run("INSERT INTO team_receipts(nonce,receipt) VALUES (?,?)",nonce,JSON.stringify(receipt));
      return result;
    }).immediate();
  }

  appendCaseEvent(event: CaseEvent, snapshotId: string, audit: AuditRecord) {
    this.assertOpen();
    this.db.transaction(() => {
      if (event.missionId !== audit.missionId || audit.action !== "mission.cases" || audit.decision !== "allow" ||
          audit.metadata.eventId !== event.eventId)
        throw new MonolithPersistenceError("scope-mismatch", "Missing case authorization.");
      this.requireMissionSnapshot(event.missionId, snapshotId);
      if ((event.data.finding || event.data.timeline) && event.data.resultId) {
        const result = this.getMissionBriefSource(event.missionId)?.results.find(r => r.resultId === event.data.resultId);
        const domain = result && this.getRun(event.missionId,result.runId)?.pinned.domainId;
        if (!domain || [event.data.finding,event.data.timeline].some(p => p && p.domain !== domain))
          throw new MonolithPersistenceError("scope-mismatch", "Signed evidence and linked result domains differ.");
      }
      this.db.query("INSERT INTO mission_case_events(mission_id,event_id,payload_json) VALUES(?,?,?)")
        .run(event.missionId, event.eventId, JSON.stringify(event));
      this.recordAudit(audit);
    }).immediate();
  }

  private packageEvents(missionId: string): PackageEvent[] {
    return this.db.query<PayloadRow>(
      "SELECT payload_json FROM mission_package_events WHERE mission_id=? ORDER BY sequence",
    ).all(missionId).map(row => JSON.parse(row.payload_json) as PackageEvent);
  }

  activePackageDomains(missionId: string) {
    this.assertOpen();
    return resolvePackages(missionId, this.packageEvents(missionId), this.packageTrust).active.filter(p => !isPrivateEvidenceFormat(p.format)).map(p => p.domain);
  }

  appendPackageAction(missionId: string, input: Record<string, unknown>, audit: AuditRecord,
    domains: readonly string[], at: string) {
    this.assertOpen();
    return this.db.transaction(() => {
      if (audit.missionId !== missionId || audit.action !== "mission.packages" || audit.decision !== "allow")
        throw new MonolithPersistenceError("scope-mismatch", "Missing package authorization.");
      if (!this.getMission(missionId)) throw new MonolithPersistenceError("mission-not-found", "Unknown mission.");
      if (typeof input.snapshotId !== "string") throw new PackageError("A reviewed snapshot is required.");
      this.requireMissionSnapshot(missionId, input.snapshotId);
      const events = this.packageEvents(missionId);
      const event = nextAction(missionId, events, this.packageTrust, input, at);
      if (event.action === "import") {
        const pack = resolvePackages(missionId, [event], this.packageTrust).packages[0];
        if (!pack?.domain || !domains.includes(pack.domain)) throw new PackageError("Unknown package domain.");
      }
      this.db.query("INSERT INTO mission_package_events(mission_id,payload_json) VALUES(?,?)")
        .run(missionId, JSON.stringify(event));
      this.recordAudit({ ...audit, metadata: { action: event.action, digest: event.digest } });
      return { digest: event.digest, action: event.action };
    }).immediate();
  }

  /** Read the review and accounting records in one snapshot, without loading evidence bodies or chat turns. */
  getWorkstationSource(missionId: MissionId) {
    this.assertOpen();
    return this.db.transaction(() => {
      const snapshot = this.getMissionBriefSource(missionId);
      if (!snapshot) return null;
      const views = this.listRuns(missionId).map(run => ({
        run, accepted: this.listAcceptedResults(missionId, run.runId).at(-1),
        rejectedPost: this.listRejectedResults(missionId, run.runId).find(r => r.postReview)?.postReview,
        contexts: this.listContextSnapshots(missionId, run.runId),
        review: this.getSalReview(missionId, run.runId),
      }));
      const audit = this.listAudit(missionId);
      return { snapshot, views, usage: this.listUsage(missionId), extensions:this.listExtensions(),
        requests:audit.filter(a=>a.reasonCode==="context-participation-recorded"),
        reads:audit.filter(a => a.action.startsWith("mcp-read-resource:")) };
    })();
  }

  /** One SQLite snapshot for a local brief. Omit artifact payloads and all conversation data. */
  /** Keep synchronous projections consistent across all their SQLite reads. */
  readSnapshot<T>(read: () => T): T {
    this.assertOpen();
    return this.db.transaction(read)();
  }

  getMissionBriefSource(missionId: MissionId) {
    this.assertOpen();
    try {
      return this.db.transaction(() => {
        const mission = this.getMission(missionId);
        if (!mission) return null;
        const acquisitions = this.db.query<{
          evidence_id: string; content_hash: Sha256Digest; run_id: string; provenance_json: string;
          acquisition_json: string | null; synthetic: number;
        }>(`SELECT e.evidence_id, e.content_hash, e.provenance_json, e.synthetic, l.run_id, l.acquisition_json
            FROM evidence_records e JOIN evidence_run_links l
            ON l.mission_id=e.mission_id AND l.evidence_id=e.evidence_id
            WHERE e.mission_id=? ORDER BY l.run_id, e.evidence_id`).all(missionId).map(row => {
          const metadata = row.acquisition_json ? JSON.parse(row.acquisition_json) as AcquisitionMetadata : null;
          const source = metadata?.provenance ?? JSON.parse(row.provenance_json) as EvidenceProvenance;
          return {
            runId: row.run_id, evidenceId: row.evidence_id, contentHash: row.content_hash,
            synthetic: metadata?.synthetic ?? Boolean(row.synthetic),
            sourceId: source.sourceId, capturedAt: source.capturedAt, ingestedAt: source.ingestedAt,
            derivationLinks: source.derivationLinks, relationships: source.relationships,
          };
        });
        const checkpoints = this.db.query<{
          checkpointId: string; runId: string; sequence: number; stage: string; resumable: number; createdAt: string;
        }>(`SELECT checkpoint_id AS checkpointId, run_id AS runId, sequence, stage, resumable, created_at AS createdAt
            FROM checkpoints WHERE mission_id=? ORDER BY created_at DESC, checkpoint_id DESC`).all(missionId);
        const results = this.db.query<{ payload_json: string }>(
          "SELECT payload_json FROM assessment_results WHERE mission_id=? ORDER BY recorded_at DESC, result_id",
        ).all(missionId).map(row => {
          const r = JSON.parse(row.payload_json) as AssessmentResultRecord;
          return { runId: r.runId, resultId: r.resultId, claimId: r.claimId, status: r.status,
            attribution: r.draft?.attribution ?? null, statement: r.draft?.statement ?? null, basis: r.draft?.basis ?? "unknown", recordedAt: r.recordedAt,
            supporting: r.draft?.supportingCitations ?? [], contradicting: r.draft?.contradictoryCitations ?? [] };
        });
        const decisions = this.db.query<{ payload_json: string }>(
          "SELECT payload_json FROM mission_decisions WHERE mission_id=? ORDER BY sequence",
        ).all(missionId).map(row => JSON.parse(row.payload_json) as MissionDecision);
        const packages = resolvePackages(missionId, this.packageEvents(missionId), this.packageTrust);
        const live = new Set<string>(packages.active.map(p => p.digest));
        const heldRuns = packages.history.length ? [...new Set(results.map(r => r.runId))].filter(id =>
          this.listContextSnapshots(missionId, id).some(c => c.knowledgeSelection?.included.some(k =>
            k.sourceId.startsWith("mission-package:") && (!k.sourceRevision || !live.has(k.sourceRevision))))) : [];
        const caseEvents = this.db.query<{ event_id: string; payload_json: string }>(
          "SELECT event_id,payload_json FROM mission_case_events WHERE mission_id=? ORDER BY sequence",
        ).all(missionId).map(row => {
          const event = JSON.parse(row.payload_json) as CaseEvent;
          if (event.eventId !== row.event_id) throw new MonolithPersistenceError("integrity-violation", "Invalid case event.");
          return event;
        });
        const source = {
          mission, acquisitions, checkpoints, results, decisions, packages, heldRuns, caseEvents,
          records: this.listReasoningRecords(missionId),
          ledger: this.listKnowledgeRecords(missionId),
        };
        const investigations=this.investigationEvents(missionId);
        // Keep pre-upgrade handoff hashes valid until the first review.
        const pinned=investigations.length ? {...source,investigations} : source;
        return { ...source,investigations,snapshotId:hashCanonicalValue(pinned) };
      })();
    } catch (err) {
      wrapStorageError(err, "Failed to read mission brief");
    }
  }

  requireMissionSnapshot(missionId: MissionId, expected?: string) {
    if (expected !== undefined && this.getMissionBriefSource(missionId)?.snapshotId !== expected) {
      throw new MonolithPersistenceError("stale-mission", "Mission changed. Refresh the brief and review it again.");
    }
  }

  appendMissionDecision(decision: MissionDecision, audit: AuditRecord): void {
    this.assertOpen();
    try {
      this.db.transaction(() => {
        this.requireMissionSnapshot(decision.missionId, decision.snapshotId);
        if (audit.missionId !== decision.missionId || audit.decision !== "allow" ||
            audit.action !== "mission.review" || audit.metadata.decisionId !== decision.decisionId) {
          throw new MonolithPersistenceError("scope-mismatch", "Missing scoped decision authorization.");
        }
        this.db.query("INSERT INTO mission_decisions(mission_id,decision_id,payload_json) VALUES(?,?,?)")
          .run(decision.missionId, decision.decisionId, JSON.stringify(decision));
        this.recordAudit(audit);
      }).immediate();
    } catch (error) {
      wrapStorageError(error, "Failed to commit mission decision");
    }
  }

  listKnowledgeRecords(
    missionId: MissionId,
    recordKind?: KnowledgeLedgerRecordKind,
  ): readonly KnowledgeLedgerRecord[] {
    this.assertOpen();
    try {
      return selectKnowledgeRecords(this.db, missionId, recordKind);
    } catch (err) {
      wrapStorageError(err, `Failed to list knowledge records for mission "${missionId}"`);
    }
  }

  /** One ledger record by record id, or null. */
  getKnowledgeRecord(missionId: MissionId, recordId: string): KnowledgeLedgerRecord | null {
    this.assertOpen();
    try {
      return selectKnowledgeRecord(this.db, missionId, recordId);
    } catch (err) {
      wrapStorageError(err, `Failed to read knowledge record "${recordId}"`);
    }
  }

  /** Persisted ledger index of one mission: kind, producing run, semantic digest, target and correction link. */
  getKnowledgeLedgerIndex(missionId: MissionId): readonly KnowledgeLedgerIndexEntry[] {
    this.assertOpen();
    try {
      return selectKnowledgeLedgerIndex(this.db, missionId);
    } catch (err) {
      wrapStorageError(err, `Failed to read the knowledge ledger index for mission "${missionId}"`);
    }
  }

  // -------------------------------------------------------------------------
  // Scoped inspection & resume view
  // -------------------------------------------------------------------------

  getRunInspectionView(missionId: MissionId, runId: RunId): RunInspectionView | null {
    this.assertOpen();
    const mission = this.getMission(missionId);
    if (!mission) {
      return null;
    }
    const run = this.getRun(missionId, runId);
    if (!run) {
      return null;
    }
    const checkpoints = this.listCheckpoints(missionId, runId);
    const latestCheckpoint = checkpoints.length > 0 ? checkpoints[checkpoints.length - 1]! : null;
    return {
      mission,
      run,
      evidence: this.listEvidence(missionId, runId),
      unsupportedRepresentations: this.listUnsupportedRepresentations(missionId, runId),
      latestCheckpoint,
      checkpoints,
      acceptedResults: this.listAcceptedResults(missionId, runId),
      rejectedResults: this.listRejectedResults(missionId, runId),
      contextSnapshots: this.listContextSnapshots(missionId, runId),
      salReview: this.getSalReview(missionId, runId),
      usage: this.listUsage(missionId, runId),
      audit: this.listAudit(missionId, runId),
    };
  }

  // -------------------------------------------------------------------------
  // Internal transaction helpers
  // -------------------------------------------------------------------------

  private verifyCitedEvidenceExistsInTx(
    missionId: MissionId,
    runId: RunId,
    citations: readonly { readonly evidenceId: EvidenceId; readonly contentHash: Sha256Digest }[],
  ): void {
    const stmt = this.db.query<{ content_hash: string }>(
      `SELECT e.content_hash
       FROM evidence_records AS e
       JOIN evidence_run_links AS l
         ON l.mission_id = e.mission_id AND l.evidence_id = e.evidence_id
       WHERE l.mission_id = ? AND l.run_id = ? AND l.evidence_id = ?`,
    );
    for (const citation of citations) {
      const row = stmt.get(missionId, runId, citation.evidenceId);
      if (!row) {
        throw new MonolithPersistenceError(
          "integrity-violation",
          `Cited evidence "${citation.evidenceId}" is not linked to run "${runId}" in mission "${missionId}".`,
        );
      }
      if (row.content_hash !== citation.contentHash) {
        throw new MonolithPersistenceError(
          "integrity-violation",
          `Cited evidence "${citation.evidenceId}" hash does not match stored evidence digest.`,
        );
      }
    }
  }

  private insertCheckpointInTx(
    missionId: MissionId,
    runId: RunId,
    stateAtCheckpoint: RunState,
    input: {
      readonly checkpointId: string;
      readonly stage: CheckpointStage;
      readonly committedEvidenceIds: readonly EvidenceId[];
      readonly plannedArtifacts: readonly PlannedArtifactRef[];
      readonly resumable: boolean;
      readonly createdAt: IsoTimestamp;
      readonly note: string | null;
    },
  ): RunCheckpoint {
    const evidenceCheck = this.db.query<{ evidence_id: string }>(
      `SELECT evidence_id
       FROM evidence_run_links
       WHERE mission_id = ? AND run_id = ? AND evidence_id = ?`,
    );
    for (const evId of input.committedEvidenceIds) {
      if (!evidenceCheck.get(missionId, runId, evId)) {
        throw new MonolithPersistenceError(
          "integrity-violation",
          `Checkpoint references unavailable evidence "${evId}" for run "${runId}" in mission "${missionId}".`,
        );
      }
    }
    const maxRow = this.db
      .query<{ max_seq: number | null }>(
        "SELECT MAX(sequence) AS max_seq FROM checkpoints WHERE mission_id = ? AND run_id = ?",
      )
      .get(missionId, runId);
    const sequence = (maxRow?.max_seq ?? 0) + 1;
    const checkpoint: RunCheckpoint = {
      checkpointId: input.checkpointId,
      missionId,
      runId,
      sequence,
      stage: input.stage,
      stateAtCheckpoint,
      committedEvidenceIds: [...input.committedEvidenceIds],
      plannedArtifacts: [...input.plannedArtifacts],
      resumable: input.resumable,
      createdAt: input.createdAt,
      note: input.note,
    };
    this.db.run(
      `INSERT INTO checkpoints (
        checkpoint_id, mission_id, run_id, sequence, stage,
        state_at_checkpoint, payload_json, resumable, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      checkpoint.checkpointId,
      missionId,
      runId,
      checkpoint.sequence,
      checkpoint.stage,
      checkpoint.stateAtCheckpoint,
      JSON.stringify(checkpoint),
      checkpoint.resumable ? 1 : 0,
      checkpoint.createdAt,
    );
    this.triggerFault("write-checkpoint");
    return checkpoint;
  }

  private insertAuditInTx(audit: AuditRecord): void {
    this.db.run(
      `INSERT INTO audit_log (
        audit_id, mission_id, run_id, category, action,
        decision, reason_code, reason, decided_at, metadata_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      audit.auditId,
      audit.missionId,
      audit.runId,
      audit.category,
      audit.action,
      audit.decision,
      audit.reasonCode,
      audit.reason,
      audit.decidedAt,
      JSON.stringify(audit.metadata),
    );
  }

  // ----- M3.2B-2 extension catalogue (installation-scoped, not mission-scoped) -----

  getExtension(extensionId: string): ExtensionLockEntry | null {
    this.assertOpen();
    try {
      const row = this.db
        .query<ExtensionRow>("SELECT * FROM extensions WHERE extension_id = ?")
        .get(extensionId);
      return row === null || row === undefined ? null : mapExtensionRow(row);
    } catch (error) {
      wrapStorageError(error, `Failed to read extension ${extensionId}`);
    }
  }

  /** Installed lock entries ordered by identity. */
  listExtensions(): readonly ExtensionLockEntry[] {
    this.assertOpen();
    try {
      return this.db
        .query<ExtensionRow>("SELECT * FROM extensions ORDER BY extension_id")
        .all()
        .map(mapExtensionRow);
    } catch (error) {
      wrapStorageError(error, "Failed to list extensions");
    }
  }

  learningHistory(mission:string){
    this.assertOpen();
    let previous:string|null=null;
    return this.db.query<{digest:string;body:string;revision:number}>(
      "SELECT revision,digest,body FROM learning_reviews WHERE mission=? ORDER BY revision").all(mission).map((r,i)=>{
      const event=JSON.parse(r.body) as import("../knowledge/learning.ts").LearningReview;
      if(r.revision!==i+1||event.mission!==mission||event.previous!==previous||hashCanonicalValue(event)!==r.digest)
        throw new MonolithPersistenceError("integrity-violation","Invalid learning history.");
      previous=r.digest;
      return {...event,id:r.digest};
    });
  }

  appendLearningReview(event:import("../knowledge/learning.ts").LearningReview,snapshot:string,audit:AuditRecord){
    this.assertOpen();
    return this.db.transaction(()=>{
      const {mission}=event;
      if(this.replayOnly(mission)||audit.missionId!==mission||audit.action!=="mission.review"||audit.decision!=="allow")
        throw new MonolithPersistenceError("scope-mismatch","Learning review denied.");
      const prior=this.learningHistory(mission);
      if((prior.at(-1)?.id??null)!==event.previous||this.getMissionBriefSource(mission)?.snapshotId!==snapshot)
        throw new MonolithPersistenceError("stale-mission","Refresh Learning.");
      const digest=hashCanonicalValue(event);
      this.db.run("INSERT INTO learning_reviews VALUES(?,?,?,?)",[mission,prior.length+1,digest,JSON.stringify(event)]);
      this.recordAudit({...audit,auditId:digest,metadata:{action:"learning-"+event.action,digest}});
      return digest;
    }).immediate();
  }

  utilityRules(mission:string) {
    this.assertOpen();
    return this.db.query<{agent:string;name:string;digest:string;mode:string;session:string|null;version:number;destination:string}>(
      "SELECT agent,name,digest,mode,session,version,destination FROM utility_permissions WHERE mission=?").all(mission);
  }

  utilityTotals(mission:string){
    this.assertOpen();
    return this.db.query<{agent:string;name:string;outcome:string;total:number}>(
      "SELECT agent,name,outcome,count(*) AS total FROM utility_activity WHERE mission=? GROUP BY agent,name,outcome ORDER BY agent,name,outcome").all(mission);
  }

  unresolvedChatPython(mission:string) {
    this.assertOpen();
    return this.db.query<{job_id:string;environment:string;stamp:string;status:string}>("SELECT job_id,environment,stamp,status FROM chat_python_attempts WHERE mission=? AND status IN ('reserved','unknown')").all(mission);
  }
  reserveChatPython(mission:string,job:string,environment:string,stamp:string,digest:string):boolean {
    this.assertOpen();
    return this.db.transaction(()=>{
      if(this.replayOnly(mission)||this.unresolvedChatPython(mission).length)return false;
      this.db.run("INSERT INTO chat_python_attempts VALUES(?,?,?,?,?,?,NULL)",[job,mission,environment,stamp,"reserved",digest]);
      return true;
    }).immediate();
  }
  finishChatPython(mission:string,job:string,status:"completed"|"unknown"|"recovered",digest:string|null) {
    this.assertOpen();
    this.db.run("UPDATE chat_python_attempts SET status=?,result_digest=? WHERE mission=? AND job_id=? AND status IN ('reserved','unknown')",[status,digest,mission,job]);
  }

  publicAdvisories(cve:string) {
    this.assertOpen();
    return this.db.query<{source:string;stamp:string;digest:string;body:string}>("SELECT source,stamp,digest,body FROM public_advisories WHERE cve=? ORDER BY source").all(cve);
  }

  savePublicAdvisory(cve:string,source:string,stamp:string,digest:string,body:string) {
    this.assertOpen();
    this.db.transaction(()=>{
      this.db.run("INSERT OR IGNORE INTO public_advisory_history VALUES(?,?,?,?,?)",[cve,source,stamp,digest,body]);
      this.db.run("INSERT INTO public_advisories VALUES(?,?,?,?,?) ON CONFLICT(cve,source) DO UPDATE SET stamp=excluded.stamp,digest=excluded.digest,body=excluded.body WHERE excluded.stamp>=public_advisories.stamp",[cve,source,stamp,digest,body]);
    }).immediate();
  }

  utilityActivity(mission:string) {
    this.assertOpen();
    return this.db.query<{agent:string;name:string;outcome:string;stamp:string;digest:string}>(
      "SELECT agent,name,outcome,stamp,digest FROM utility_activity WHERE mission=? ORDER BY seq DESC LIMIT 25").all(mission);
  }

  recordUtility(mission:string,agent:string,name:string,outcome:string,digest:string) {
    this.assertOpen();
    this.db.run("INSERT INTO utility_activity(mission,agent,name,outcome,stamp,digest) VALUES(?,?,?,?,?,?)",
      [mission,agent,name,outcome,new Date().toISOString(),digest]);
  }

  changeUtility(rule:{mission:string;agent:string;name:string;mode:string;digest:string;session:string|null;version:number;destination:string}){
    this.assertOpen();
    const {mission,agent,name,mode,digest,session,version,destination}=rule;
    return this.db.transaction(()=>{
      const previous=this.utilityRules(mission).find(r=>r.agent===agent&&r.name===name);
      if(this.replayOnly(mission)||(previous?.version??0)!==version)return false;
      this.db.run("INSERT OR REPLACE INTO utility_permissions VALUES(?,?,?,?,?,?,?,?)",
        [mission,agent,name,digest,mode,session,version+1,destination]);
      this.recordUtility(mission,agent,name,mode==="off"?"revoked":mode,digest);
      return true;
    }).immediate();
  }

  /** Keep a reviewed configuration swap and its catalogue events in a single transaction. */
  withExtensionRevision<T>(id:string,expected:unknown,apply:()=>T):T {
    this.assertOpen();
    return this.db.transaction(()=>{
      const previous=this.getExtension(id);
      if((previous?.manifestHash??null)!==expected||previous?.activation==="enabled")
        throw new MonolithPersistenceError("stale-mission","Disable the current extension and refresh before changing versions.");
      return apply();
    }).immediate();
  }

  /** Insert or replace the lock row of one identity (install/update). */
  upsertExtension(entry: ExtensionLockEntry): void {
    this.assertOpen();
    try {
      this.db.run(
        `INSERT INTO extensions (
           extension_id, type, version, manifest_hash, content_root,
           manifest_json, activation, compatibility_json, installed_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(extension_id) DO UPDATE SET
           type = excluded.type,
           version = excluded.version,
           manifest_hash = excluded.manifest_hash,
           content_root = excluded.content_root,
           manifest_json = excluded.manifest_json,
           activation = excluded.activation,
           compatibility_json = excluded.compatibility_json,
           installed_at = excluded.installed_at`,
        entry.extensionId,
        entry.type,
        entry.version,
        entry.manifestHash,
        entry.contentRoot,
        JSON.stringify(entry.manifest),
        entry.activation,
        JSON.stringify(entry.compatibility),
        entry.installedAt,
      );
    } catch (error) {
      wrapStorageError(error, `Failed to persist extension ${entry.extensionId}`);
    }
  }

  setExtensionActivation(extensionId: string, activation: ExtensionActivation): void {
    this.assertOpen();
    try {
      this.db.run("UPDATE extensions SET activation = ? WHERE extension_id = ?", activation, extensionId);
    } catch (error) {
      wrapStorageError(error, `Failed to set activation of extension ${extensionId}`);
    }
  }

  deleteExtension(extensionId: string): void {
    this.assertOpen();
    try {
      this.db.run("DELETE FROM extensions WHERE extension_id = ?", extensionId);
    } catch (error) {
      wrapStorageError(error, `Failed to remove extension ${extensionId}`);
    }
  }

  /** Append one installation-lifecycle decision; returns the event with its sequence. */
  recordExtensionEvent(
    event: Omit<ExtensionEvent, "sequence">,
  ): ExtensionEvent {
    this.assertOpen();
    try {
      const result = this.db.run(
        `INSERT INTO extension_events (extension_id, action, decision, reason_code, reason, recorded_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        event.extensionId,
        event.action,
        event.decision,
        event.reasonCode,
        event.reason,
        event.recordedAt,
      );
      return { ...event, sequence: Number(result.lastInsertRowid) };
    } catch (error) {
      wrapStorageError(error, "Failed to record extension event");
    }
  }

  /** Lifecycle decisions, newest first. */
  listExtensionEvents(limit = 200): readonly ExtensionEvent[] {
    this.assertOpen();
    try {
      return this.db
        .query<ExtensionEventRow>(
          "SELECT * FROM extension_events ORDER BY sequence DESC LIMIT ?",
        )
        .all(limit)
        .map(mapExtensionEventRow);
    } catch (error) {
      wrapStorageError(error, "Failed to list extension events");
    }
  }

  // ----- M3.2B-3 operator review decisions (append-only, bound to a manifest hash) -----

  /** Appends an attributable review decision; the history of decisions is never rewritten. */
  recordExtensionReview(
    review: Omit<ExtensionReviewRecord, "sequence"> & { readonly sequence?: number },
  ): ExtensionReviewRecord {
    this.assertOpen();
    try {
      const result = this.db.run(
        `INSERT INTO extension_reviews (extension_id, manifest_hash, decision, reviewer, summary, limitations_json, recorded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        review.extensionId,
        review.manifestHash,
        review.decision,
        review.reviewer,
        review.summary,
        JSON.stringify(review.limitations),
        review.recordedAt,
      );
      return mapExtensionReviewRow({
        sequence: Number(result.lastInsertRowid),
        extension_id: review.extensionId,
        manifest_hash: review.manifestHash,
        decision: review.decision,
        reviewer: review.reviewer,
        summary: review.summary,
        limitations_json: JSON.stringify(review.limitations),
        recorded_at: review.recordedAt,
      });
    } catch (error) {
      wrapStorageError(error, `Failed to record the review of extension ${review.extensionId}`);
    }
  }

  /** The most recent review decision for one identity, or null when it was never reviewed. */
  getExtensionReview(extensionId: string): ExtensionReviewRecord | null {
    this.assertOpen();
    try {
      const row = this.db
        .query<ExtensionReviewRow>(
          "SELECT * FROM extension_reviews WHERE extension_id = ? ORDER BY sequence DESC LIMIT 1",
        )
        .get(extensionId);
      return row === null || row === undefined ? null : mapExtensionReviewRow(row);
    } catch (error) {
      wrapStorageError(error, `Failed to read the review of extension ${extensionId}`);
    }
  }

  /** Review history of one identity, oldest first. */
  listExtensionReviews(extensionId: string): readonly ExtensionReviewRecord[] {
    this.assertOpen();
    try {
      return this.db
        .query<ExtensionReviewRow>("SELECT * FROM extension_reviews WHERE extension_id = ? ORDER BY sequence ASC")
        .all(extensionId)
        .map(mapExtensionReviewRow);
    } catch (error) {
      wrapStorageError(error, `Failed to list the reviews of extension ${extensionId}`);
    }
  }

  // ----- Mission Surface & Exclusion Ledger (shared across Chat & Field-Web) -----

  /** Record an explicit operator or scope exclusion and retro-mark matching surface entries as `excluded`. */
  recordMissionExclusion(
    missionId: MissionId,
    input: MissionExclusionInput,
    now: IsoTimestamp = new Date().toISOString(),
  ): MissionExclusionRecord {
    this.assertOpen();
    const pattern = input.pattern.trim();
    const exclusionId = deriveStableId("excl", [missionId, input.kind, pattern.toLowerCase()]);
    try {
      this.db.run(
        `INSERT INTO mission_exclusions (exclusion_id, mission_id, kind, pattern, reason, source, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(mission_id, kind, pattern) DO UPDATE SET
           reason = excluded.reason,
           source = excluded.source`,
        exclusionId,
        missionId,
        input.kind,
        pattern,
        input.reason.slice(0, 400),
        input.source,
        now,
      );
      // Retroactively mark existing discovered entries matching this exclusion.
      const exclusions = this.listMissionExclusions(missionId);
      const entries = this.listSurfaceEntries(missionId);
      for (const entry of entries) {
        if (entry.status === "excluded") continue;
        if (matchesMissionExclusion(entry, exclusions)) {
          this.db.run(
            `UPDATE mission_surface_entries SET status = 'excluded', updated_at = ?
             WHERE mission_id = ? AND target_key = ?`,
            now,
            missionId,
            entry.targetKey,
          );
        }
      }
      return {
        exclusionId,
        missionId,
        kind: input.kind,
        pattern,
        reason: input.reason.slice(0, 400),
        source: input.source,
        createdAt: now,
      };
    } catch (error) {
      wrapStorageError(error, `Failed to record mission exclusion for ${missionId}`);
    }
  }

  /** List active operator/scope exclusions for one mission. */
  listMissionExclusions(missionId: MissionId): readonly MissionExclusionRecord[] {
    this.assertOpen();
    try {
      const rows = this.db
        .query<{
          exclusion_id: string;
          mission_id: string;
          kind: string;
          pattern: string;
          reason: string;
          source: string;
          created_at: string;
        }>(
          "SELECT exclusion_id, mission_id, kind, pattern, reason, source, created_at FROM mission_exclusions WHERE mission_id = ? ORDER BY created_at ASC",
        )
        .all(missionId);
      return rows.map((row) => ({
        exclusionId: row.exclusion_id,
        missionId: row.mission_id as MissionId,
        kind: row.kind as MissionExclusionKind,
        pattern: row.pattern,
        reason: row.reason,
        source: row.source as MissionExclusionRecord["source"],
        createdAt: row.created_at as IsoTimestamp,
      }));
    } catch (error) {
      wrapStorageError(error, `Failed to list mission exclusions for ${missionId}`);
    }
  }

  /**
   * Upsert discovered/tested/skipped surface entries in one atomic SQLite
   * transaction. Status precedence preserves progress:
   * - Matching any active mission exclusion always forces `excluded`.
   * - `tested` is never downgraded back to `discovered`.
   */
  upsertSurfaceEntries(
    missionId: MissionId,
    entries: readonly SurfaceEntryUpsert[],
    now: IsoTimestamp = new Date().toISOString(),
  ): { readonly inserted: number; readonly updated: number; readonly excluded: number } {
    this.assertOpen();
    if (entries.length === 0) return { inserted: 0, updated: 0, excluded: 0 };
    try {
      const exclusions = this.listMissionExclusions(missionId);
      let inserted = 0;
      let updated = 0;
      let excluded = 0;
      const selectExisting = this.db.query<{ status: string; evidence_id: string | null }>(
        "SELECT status, evidence_id FROM mission_surface_entries WHERE mission_id = ? AND target_key = ?",
      );
      const insertStmt = this.db.query(
        `INSERT INTO mission_surface_entries
           (mission_id, target_key, kind, origin, path, method, input_name, status, evidence_id, note, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const updateStmt = this.db.query(
        `UPDATE mission_surface_entries
           SET status = ?, evidence_id = COALESCE(?, evidence_id), note = COALESCE(?, note), updated_at = ?
         WHERE mission_id = ? AND target_key = ?`,
      );

      const tx = this.db.transaction(() => {
        for (const item of entries) {
          const origin = item.origin.trim().toLowerCase().replace(/\/+$/, "");
          const method = (item.method ?? "GET").trim().toUpperCase();
          const targetKey = buildSurfaceTargetKey({
            kind: item.kind,
            origin,
            path: item.path,
            method,
            inputName: item.inputName ?? null,
          });
          const matchedExcl = matchesMissionExclusion(item, exclusions);
          const effectiveStatus: SurfaceEntryStatus = matchedExcl ? "excluded" : item.status;
          if (matchedExcl) excluded++;

          const existing = selectExisting.get(missionId, targetKey);
          if (!existing) {
            insertStmt.run(
              missionId,
              targetKey,
              item.kind,
              origin,
              item.path.slice(0, 512),
              method,
              item.inputName ? item.inputName.slice(0, 128) : null,
              effectiveStatus,
              item.evidenceId ?? null,
              item.note ? item.note.slice(0, 240) : null,
              now,
            );
            inserted++;
          } else {
            // Preserve `tested` over `discovered`; always let `excluded` win.
            const nextStatus: SurfaceEntryStatus =
              effectiveStatus === "excluded"
                ? "excluded"
                : existing.status === "tested" && effectiveStatus === "discovered"
                  ? "tested"
                  : effectiveStatus;
            if (nextStatus !== existing.status || (item.evidenceId && item.evidenceId !== existing.evidence_id)) {
              updateStmt.run(
                nextStatus,
                item.evidenceId ?? null,
                item.note ? item.note.slice(0, 240) : null,
                now,
                missionId,
                targetKey,
              );
              updated++;
            }
          }
        }
      });
      tx();
      return { inserted, updated, excluded };
    } catch (error) {
      wrapStorageError(error, `Failed to upsert surface entries for ${missionId}`);
    }
  }

  /** List persisted surface entries for a mission (optionally filtered by status/kind). */
  listSurfaceEntries(
    missionId: MissionId,
    filter?: { readonly status?: SurfaceEntryStatus; readonly kind?: SurfaceEntryKind; readonly limit?: number },
  ): readonly SurfaceEntryRecord[] {
    this.assertOpen();
    try {
      const clauses = ["mission_id = ?"];
      const params: (string | number)[] = [missionId];
      if (filter?.status) {
        clauses.push("status = ?");
        params.push(filter.status);
      }
      if (filter?.kind) {
        clauses.push("kind = ?");
        params.push(filter.kind);
      }
      const limitClause = filter?.limit ? ` LIMIT ${Math.max(1, Math.min(2000, Math.floor(filter.limit)))}` : "";
      const rows = this.db
        .query<{
          mission_id: string;
          target_key: string;
          kind: string;
          origin: string;
          path: string;
          method: string;
          input_name: string | null;
          status: string;
          evidence_id: string | null;
          note: string | null;
          updated_at: string;
        }>(
          `SELECT mission_id, target_key, kind, origin, path, method, input_name, status, evidence_id, note, updated_at
           FROM mission_surface_entries WHERE ${clauses.join(" AND ")} ORDER BY updated_at ASC${limitClause}`,
        )
        .all(...params);
      return rows.map((row) => ({
        missionId: row.mission_id as MissionId,
        targetKey: row.target_key,
        kind: row.kind as SurfaceEntryKind,
        origin: row.origin,
        path: row.path,
        method: row.method,
        inputName: row.input_name,
        status: row.status as SurfaceEntryStatus,
        evidenceId: row.evidence_id,
        note: row.note,
        updatedAt: row.updated_at as IsoTimestamp,
      }));
    } catch (error) {
      wrapStorageError(error, `Failed to list surface entries for ${missionId}`);
    }
  }

  /** Build a compact AE-35 surface & exclusion summary for one mission. */
  summarizeMissionSurface(missionId: MissionId, maxNextUntested = 12): SurfaceLedgerSummary {
    const entries = this.listSurfaceEntries(missionId);
    const exclusions = this.listMissionExclusions(missionId);
    return summarizeSurfaceLedger(missionId, entries, exclusions, maxNextUntested);
  }

  // ----- Asynchronous SAL Verification Queue -----

  /** Enqueue one unverified finding or hypothesis for background SAL review (deduplicated per mission). */
  enqueueSalReviewItem(
    missionId: MissionId,
    input: SalQueueItemInput,
    now: IsoTimestamp = new Date().toISOString(),
  ): { readonly enqueued: boolean; readonly item: SalQueueItemRecord | null } {
    this.assertOpen();
    const itemKey = input.itemKey.trim().toLowerCase().slice(0, 160);
    const queueId = deriveStableId("salq", [missionId, itemKey]);
    try {
      const existing = this.db
        .query<{ queue_id: string; status: string }>(
          "SELECT queue_id, status FROM sal_review_queue WHERE mission_id = ? AND item_key = ?",
        )
        .get(missionId, itemKey);
      if (existing) {
        return { enqueued: false, item: this.getSalReviewItem(existing.queue_id) };
      }
      const pendingCount = this.db
        .query<{ cnt: number }>(
          "SELECT COUNT(*) AS cnt FROM sal_review_queue WHERE mission_id = ? AND status IN ('queued', 'running')",
        )
        .get(missionId)?.cnt ?? 0;
      if (pendingCount >= SAL_QUEUE_MAX_PENDING_PER_MISSION) {
        return { enqueued: false, item: null };
      }
      this.db.run(
        `INSERT INTO sal_review_queue (
           queue_id, mission_id, item_key, kind, title, claimed_severity,
           evidence_summary, evidence_ids_json, triage_reason, triage_posterior,
           cvss_vector, cvss_score, status, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?)`,
        queueId,
        missionId,
        itemKey,
        input.kind,
        input.title.slice(0, 200),
        input.claimedSeverity,
        input.evidenceSummary.slice(0, 1500),
        JSON.stringify(input.evidenceIds.slice(0, 12)),
        input.triageReason.slice(0, 400),
        input.triagePosterior,
        input.cvssVector,
        input.cvssScore,
        now,
        now,
      );
      return { enqueued: true, item: this.getSalReviewItem(queueId) };
    } catch (error) {
      wrapStorageError(error, `Failed to enqueue SAL review item for ${missionId}`);
    }
  }

  getSalReviewItem(queueId: string): SalQueueItemRecord | null {
    this.assertOpen();
    try {
      const row = this.db
        .query<Record<string, unknown>>("SELECT * FROM sal_review_queue WHERE queue_id = ?")
        .get(queueId);
      return row ? mapSalQueueRow(row) : null;
    } catch (error) {
      wrapStorageError(error, `Failed to read SAL queue item ${queueId}`);
    }
  }

  /** Atomically claim the oldest queued item (optionally scoped to one mission). */
  claimNextSalReviewItem(
    missionId?: MissionId,
    now: IsoTimestamp = new Date().toISOString(),
  ): SalQueueItemRecord | null {
    this.assertOpen();
    try {
      const tx = this.db.transaction(() => {
        const row = missionId
          ? this.db
              .query<{ queue_id: string }>(
                "SELECT queue_id FROM sal_review_queue WHERE mission_id = ? AND status = 'queued' ORDER BY created_at ASC LIMIT 1",
              )
              .get(missionId)
          : this.db
              .query<{ queue_id: string }>(
                "SELECT queue_id FROM sal_review_queue WHERE status = 'queued' ORDER BY created_at ASC LIMIT 1",
              )
              .get();
        if (!row) return null;
        this.db.run(
          "UPDATE sal_review_queue SET status = 'running', updated_at = ? WHERE queue_id = ? AND status = 'queued'",
          now,
          row.queue_id,
        );
        return this.getSalReviewItem(row.queue_id);
      });
      return tx();
    } catch (error) {
      wrapStorageError(error, "Failed to claim next SAL review item");
    }
  }

  completeSalReviewItem(
    queueId: string,
    completion: SalQueueCompletionInput,
    now: IsoTimestamp = new Date().toISOString(),
  ): SalQueueItemRecord | null {
    this.assertOpen();
    try {
      this.db.run(
        `UPDATE sal_review_queue
         SET status = 'completed', verdict = ?, recommended_severity = ?,
             sal_cvss_vector = ?, sal_cvss_score = ?, sal_rationale = ?,
             suggested_check = ?, updated_at = ?, completed_at = ?
         WHERE queue_id = ?`,
        completion.verdict,
        completion.recommendedSeverity,
        completion.salCvssVector,
        completion.salCvssScore,
        completion.salRationale.slice(0, 600),
        completion.suggestedCheck ? completion.suggestedCheck.slice(0, 240) : null,
        now,
        now,
        queueId,
      );
      return this.getSalReviewItem(queueId);
    } catch (error) {
      wrapStorageError(error, `Failed to complete SAL queue item ${queueId}`);
    }
  }

  failSalReviewItem(
    queueId: string,
    reason: string,
    requeue = false,
    now: IsoTimestamp = new Date().toISOString(),
  ): void {
    this.assertOpen();
    try {
      this.db.run(
        `UPDATE sal_review_queue
         SET status = ?, sal_rationale = ?, updated_at = ?
         WHERE queue_id = ?`,
        requeue ? "queued" : "failed",
        reason.slice(0, 400),
        now,
        queueId,
      );
    } catch (error) {
      wrapStorageError(error, `Failed to update SAL queue item ${queueId}`);
    }
  }

  listSalReviewQueue(
    missionId: MissionId,
    status?: SalQueueStatus,
  ): readonly SalQueueItemRecord[] {
    this.assertOpen();
    try {
      const rows = status
        ? this.db
            .query<Record<string, unknown>>(
              "SELECT * FROM sal_review_queue WHERE mission_id = ? AND status = ? ORDER BY created_at ASC",
            )
            .all(missionId, status)
        : this.db
            .query<Record<string, unknown>>(
              "SELECT * FROM sal_review_queue WHERE mission_id = ? ORDER BY created_at ASC",
            )
            .all(missionId);
      return rows.map(mapSalQueueRow);
    } catch (error) {
      wrapStorageError(error, `Failed to list SAL review queue for ${missionId}`);
    }
  }

  summarizeSalReviewQueue(missionId: MissionId): SalQueueSummary {
    return summarizeSalQueueItems(missionId, this.listSalReviewQueue(missionId));
  }
}

function mapSalQueueRow(row: Record<string, unknown>): SalQueueItemRecord {
  let evidenceIds: string[] = [];
  try {
    const parsed = JSON.parse(String(row["evidence_ids_json"] ?? "[]"));
    if (Array.isArray(parsed)) evidenceIds = parsed.filter((x): x is string => typeof x === "string");
  } catch {
    evidenceIds = [];
  }
  return {
    queueId: String(row["queue_id"]),
    missionId: String(row["mission_id"]) as MissionId,
    itemKey: String(row["item_key"]),
    kind: String(row["kind"]) as SalQueueItemKind,
    title: String(row["title"]),
    claimedSeverity: typeof row["claimed_severity"] === "string" ? row["claimed_severity"] : null,
    evidenceSummary: String(row["evidence_summary"] ?? ""),
    evidenceIds,
    triageReason: String(row["triage_reason"] ?? ""),
    triagePosterior: typeof row["triage_posterior"] === "number" ? row["triage_posterior"] : null,
    cvssVector: typeof row["cvss_vector"] === "string" ? row["cvss_vector"] : null,
    cvssScore: typeof row["cvss_score"] === "number" ? row["cvss_score"] : null,
    status: String(row["status"]) as SalQueueStatus,
    verdict: typeof row["verdict"] === "string" ? (row["verdict"] as SalQueueVerdict) : null,
    recommendedSeverity:
      typeof row["recommended_severity"] === "string" ? row["recommended_severity"] : null,
    salCvssVector: typeof row["sal_cvss_vector"] === "string" ? row["sal_cvss_vector"] : null,
    salCvssScore: typeof row["sal_cvss_score"] === "number" ? row["sal_cvss_score"] : null,
    salRationale: typeof row["sal_rationale"] === "string" ? row["sal_rationale"] : null,
    suggestedCheck: typeof row["suggested_check"] === "string" ? row["suggested_check"] : null,
    createdAt: String(row["created_at"]) as IsoTimestamp,
    updatedAt: String(row["updated_at"]) as IsoTimestamp,
    completedAt: typeof row["completed_at"] === "string" ? (row["completed_at"] as IsoTimestamp) : null,
  };
}

export type { ContextLimits };
