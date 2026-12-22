import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from "node:fs";
import { attestAssessmentQualification, previewAssessmentQualification } from "../chandra/assessment-qualification.ts";
import { engagementHash, engagementId } from "../contracts/engagement.ts";
import { MonolithStore } from "../monolith/index.ts";
import { defaultDatabasePath, prepareDefaultDatabase } from "./database.ts";
import { strictJson } from "../extensions/defensive-import.ts";
import type { CliIo, ParsedArgs, CliExecutionResult } from "./main.ts";

const MAX_SCOPE_BYTES = 64 * 1024;

/** Read only the operator-selected metadata document, never any of its declared artifacts. */
function readScopeFile(path: string): unknown {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size < 1 || stat.size > MAX_SCOPE_BYTES) throw new Error("Qualification scope must be a bounded regular JSON file.");
    const bytes = new Uint8Array(MAX_SCOPE_BYTES + 1);
    let offset = 0;
    while (offset < bytes.byteLength) {
      const count = readSync(fd, bytes, offset, bytes.byteLength - offset, null);
      if (!count) break;
      offset += count;
    }
    if (offset > MAX_SCOPE_BYTES || offset !== stat.size) throw new Error("Qualification scope changed or exceeds its byte limit.");
    return strictJson(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, offset)));
  } finally { closeSync(fd); }
}

const commandFlags: Readonly<Record<string, readonly string[]>> = {
  preflight: ["scope-file", "db"],
  qualify: ["scope-file", "scope-digest", "operator", "db"],
  "qualification-status": ["qualification", "db"],
  "revoke-qualification": ["qualification", "receipt-digest", "operator", "db"],
};

export function isQualificationCommand(command: string | null): boolean {
  return command !== null && Object.hasOwn(commandFlags, command);
}

export function hasQualificationOptions(parsed: ParsedArgs): boolean {
  return parsed.booleans.has("confirm-scope") || ["scope-file", "scope-digest", "qualification", "receipt-digest"].some(flag => parsed.flags.has(flag));
}

export function runQualificationCommand(parsed: ParsedArgs, io: CliIo, now: () => string): CliExecutionResult {
  try {
    const command = parsed.subcommand!;
    const accepted = commandFlags[command]!;
    if (parsed.operand || [...parsed.booleans].some(flag => flag !== "json" && !(command === "qualify" && flag === "confirm-scope")) ||
        [...parsed.flags].some(([flag, values]) => !accepted.includes(flag) || values.length !== 1)) throw new Error("Unexpected qualification option.");
    const get = (flag: string) => parsed.flags.get(flag)?.at(-1);
    const scopePath = get("scope-file");
    if (command === "preflight" || command === "qualify") {
      if (!scopePath) throw new Error("Provide an operator-selected --scope-file.");
      const input = readScopeFile(scopePath);
      if (command === "preflight") {
        io.stdout(JSON.stringify(previewAssessmentQualification(input, now()), null, 2));
        return { exitCode: 0 };
      }
      const digest = get("scope-digest"), operator = get("operator"), confirmed = parsed.booleans.has("confirm-scope");
      attestAssessmentQualification(input, digest, operator, confirmed, now());
      const store = new MonolithStore({ dbPath: get("db") ?? prepareDefaultDatabase() });
      try { io.stdout(JSON.stringify(store.engagements.qualifications.record(input, digest, operator, confirmed, now), null, 2)); }
      finally { store.close(); }
      return { exitCode: 0 };
    }
    const id = engagementId(get("qualification"), "qualification ID");
    const databasePath = get("db") ?? defaultDatabasePath();
    if (command === "revoke-qualification") {
      engagementHash(get("receipt-digest"), "qualification receipt digest");
      engagementId(get("operator"), "revoking operator");
    }
    if (!lstatSync(databasePath).isFile()) throw new Error("An existing regular qualification database is required.");
    const store = new MonolithStore({ dbPath: databasePath });
    try {
      const result = command === "qualification-status" ? store.engagements.qualifications.status(id, now()) :
        store.engagements.qualifications.revoke(id, get("receipt-digest"), get("operator"), now);
      io.stdout(JSON.stringify(result, null, 2));
    } finally { store.close(); }
    return { exitCode: 0 };
  } catch (error) {
    io.stderr(error instanceof Error ? error.message : String(error));
    return { exitCode: 1 };
  }
}
