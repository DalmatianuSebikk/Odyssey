import { test, expect } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ChandraSupervisor, createM1ProviderPolicy } from "../../src/chandra/index.ts";
import { runReader, selectRows } from "../../scripts/hotpot-reader.ts";

test("public evidence is denied to external hosts even with explicit host and data class opt-in", () => {
  const supervisor = new ChandraSupervisor(createM1ProviderPolicy({ missionId: "qa",
    allowedFixtureRoots: [], allowedProviderHosts: ["example.org"], allowedDataClasses: ["public-benchmark-local"] }));
  const result = supervisor.authorizeProviderEgress({ missionId: "qa", runId: "r", conversationId: null,
    endpoint: "https://example.org/v1/chat/completions", model: "test", now: new Date().toISOString(),
    dataClass: "public-benchmark-local" });
  expect(result.allowed).toBe(false);
});

test("sample is independent of file order and includes exactly thirty distinct IDs", () => {
  const rows = Array.from({ length: 60 }, (_, i) => ({ _id: String(i) }));
  const ids = selectRows(rows).map(row => row._id);
  expect(new Set(ids).size).toBe(30);
  expect(selectRows(rows.reverse()).map(row => row._id)).toEqual(ids);
});

async function example(reply: string) {
  const root = mkdtempSync(join(tmpdir(), "qa-test-"));
  const calls: string[] = [];
  const row = { _id: "PRIVATE_ID", answer: "PRIVATE_GOLD", supporting_facts: [], question: "Which city?",
    context: [["Article A", ["See city."]], ["Article B", ["Paris."]]] };
  try {
    const report = await runReader(root, row, 0, async request => {
      calls.push(request.body ?? "");
      return { ok: true, latencyMs: 1, response: { status: 200, headers: {}, body: null,
        textBody: JSON.stringify({ model: "qwen2.5:7b-instruct-q4_K_M",
          choices: [{ message: { role: "assistant", content: reply }, finish_reason: "stop" }],
          usage: { prompt_tokens: 100, completion_tokens: 21 } }) } };
    });
    expect(calls.length).toBe(1);
    expect(calls[0]).toContain("Which city?");
    expect(calls[0]).toContain("finding-support-discipline.md");
    expect(calls[0]).toContain("Security_Terminology_Cheat_Sheet.md");
    expect(calls[0]).not.toContain("PRIVATE_");
    expect(report.salReviews).toBe(0);
    expect(report.synthetic).toBe(false);
    expect(report.inputTokens).toBe(100);
    return report;
  } finally { rmSync(root, { recursive: true, force: true }); }
}

test("HAL with knowledge exports only the model's answer and sentence choices", async () => {
  const result = await example('{"answer":"Paris","sp":[[1,0]]}');
  expect(result.prediction).toEqual({ answer: "Paris", sp: [["Article B", 0]] });
});
test("no repairs or retries for malformed JSON or a nonexistent supporting sentence", async () => {
  expect((await example("no")).prediction).toBeNull();
  expect((await example('{"answer":"Paris","sp":[[1,99]]}')).status).toBe("rejected");
});

test("pilot CLI requires explicit opt-in and rejects unpinned input before transport", () => {
  for (const [args, expected] of [
    [[], "Usage:"],
    [["--dev", "package.json", "--out", "never-used", "--confirm-local-inference"], "checksum mismatch"],
  ] as const) {
    const run = Bun.spawnSync({ cmd: ["bun", "run", "pilot:hotpot", ...args],
      env: { PATH: process.env.PATH ?? "" }, stdout: "pipe", stderr: "pipe" });
    expect(run.exitCode).toBe(1);
    expect(run.stderr.toString()).toContain(expected);
  }
});
