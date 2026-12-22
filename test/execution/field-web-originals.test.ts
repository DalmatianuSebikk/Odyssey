import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sha256Digest } from "../../src/contracts/canonical.ts";
import { fileFieldOriginalStore } from "../../src/execution/field-web-originals.ts";

interface FileStats {
  isFile(): boolean;
  mode?: number;
  mtimeMs?: number;
}

function freshDirectory(): string {
  return mkdtempSync(join(tmpdir(), "odyssey-field-originals-"));
}

function modified(path: string): number {
  return (statSync(path) as unknown as FileStats).mtimeMs!;
}

function mode(path: string): number {
  return (statSync(path) as unknown as FileStats).mode! & 0o777;
}

describe("field web original store", () => {
  test("writes the exact bytes under the mission directory with owner-only permissions", async () => {
    const directory = freshDirectory();
    try {
      const bytes = new TextEncoder().encode("<html>original target bytes</html>");
      const digest = sha256Digest(bytes);
      const result = await fileFieldOriginalStore(directory)("mission-1", { bytes, digest });
      const expected = join(directory, "mission-1", digest.slice("sha256:".length) + ".bin");
      expect(result.path).toBe(expected);
      expect(sha256Digest(readFileSync(expected))).toBe(digest);
      expect(mode(expected)).toBe(0o600);
      expect(mode(join(directory, "mission-1"))).toBe(0o700);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test("returns the existing identical file instead of rewriting it", async () => {
    const directory = freshDirectory();
    try {
      const bytes = new TextEncoder().encode("same response twice");
      const original = { bytes, digest: sha256Digest(bytes) };
      const store = fileFieldOriginalStore(directory);
      const first = await store("mission-1", original);
      const before = modified(first.path!);
      const second = await store("mission-1", original);
      expect(second.path).toBe(first.path);
      expect(modified(first.path!)).toBe(before);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test("never overwrites different content that already occupies the digest path", async () => {
    const directory = freshDirectory();
    try {
      const bytes = new TextEncoder().encode("declared content");
      const digest = sha256Digest(bytes);
      const missionDirectory = join(directory, "mission-1");
      mkdirSync(missionDirectory, { recursive: true });
      const path = join(missionDirectory, digest.slice("sha256:".length) + ".bin");
      writeFileSync(path, "other content");
      await expect(fileFieldOriginalStore(directory)("mission-1", { bytes, digest })).rejects.toThrow(
        "Original storage already holds different content for this digest.",
      );
      expect(readFileSync(path, "utf8")).toBe("other content");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test("refuses content that does not match its digest and writes nothing", async () => {
    const directory = freshDirectory();
    try {
      const bytes = new TextEncoder().encode("content");
      await expect(
        fileFieldOriginalStore(directory)("mission-1", { bytes, digest: sha256Digest("something else") }),
      ).rejects.toThrow("Original content does not match its digest.");
      expect(existsSync(join(directory, "mission-1"))).toBe(false);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test("refuses mission ids that are not plain identifiers and relative directories", async () => {
    const directory = freshDirectory();
    try {
      const bytes = new TextEncoder().encode("content");
      const original = { bytes, digest: sha256Digest(bytes) };
      const store = fileFieldOriginalStore(directory);
      for (const missionId of ["../escape", "", "a/b", ".hidden", "id with spaces"]) {
        await expect(store(missionId, original)).rejects.toThrow("Invalid mission id for original storage.");
      }
      expect(() => fileFieldOriginalStore("relative/dir")).toThrow("Original storage requires an absolute directory.");
      expect(() => fileFieldOriginalStore("")).toThrow("Original storage requires an absolute directory.");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
