export type MonolithErrorCode =
  | "mission-not-found"
  | "mission-already-exists"
  | "run-not-found"
  | "run-already-exists"
  | "conversation-not-found"
  | "conversation-already-exists"
  | "scope-mismatch"
  | "invalid-transition"
  | "stale-run-state"
  | "stale-mission"
  | "stale-conversation"
  | "terminal-run-immutable"
  | "integrity-violation"
  | "evidence-hash-conflict"
  | "reasoning-record-conflict"
  | "knowledge-record-conflict"
  | "storage-failure";

export class MonolithPersistenceError extends Error {
  readonly code: MonolithErrorCode;
  readonly detailCause?: unknown;

  constructor(code: MonolithErrorCode, message: string, cause?: unknown) {
    super(message);
    this.name = "MonolithPersistenceError";
    this.code = code;
    this.detailCause = cause;
  }
}
