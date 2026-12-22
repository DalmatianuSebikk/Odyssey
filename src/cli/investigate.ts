import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import { strictJson } from "../extensions/defensive-import.ts";
import { investigationOperations, type InvestigationOperation } from "../reasoning/investigation-checks.ts";

const MAX_RECORD_FILE_BYTES = 128 * 1024;

/** Read only the explicitly named local input, with a byte bound before parsing. */
export function readInvestigationInput(operation: string, path: string) {
  if (!investigationOperations.includes(operation as InvestigationOperation)) throw new Error("Unknown investigation operation.");
  const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
  let data: unknown;
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.size > MAX_RECORD_FILE_BYTES) throw new Error("Investigation input must be a regular JSON file up to 128 KiB.");
    const bytes = new Uint8Array(MAX_RECORD_FILE_BYTES + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const count = readSync(fd, bytes, offset, bytes.length - offset, null);
      if (!count) break;
      offset += count;
    }
    if (offset > MAX_RECORD_FILE_BYTES) throw new Error("Investigation input exceeds 128 KiB.");
    data = strictJson(new TextDecoder("utf-8", {fatal:true}).decode(bytes.subarray(0, offset)));
  } finally { closeSync(fd); }
  if (!Array.isArray(data) || !data.length || data.length > 128) throw new Error("Supply one to 128 investigation records.");
  const inlineRecords = data.map(row => {
    if (!row || typeof row !== "object" || Array.isArray(row) || Object.keys(row).length !== 3 || typeof row.id !== "string" || typeof row.title !== "string" || !row.content || typeof row.content !== "object" || Array.isArray(row.content)) throw new Error("Each record requires id, title and a content JSON object.");
    return {id:row.id,title:row.title,content:JSON.stringify(row.content)};
  });
  return {message:JSON.stringify({investigate:{operation}}),inlineRecords};
}
