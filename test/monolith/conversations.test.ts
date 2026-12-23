import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createUsageRecord } from "../../src/ae35/index.ts";
import { MonolithStore } from "../../src/monolith/index.ts";

describe("MONOLITH M1 conversations & legacy M0 migration", () => {
  test("copy rebases local artifact revisions and deletion persists across reopen", () => {
    const dir=mkdtempSync(join(tmpdir(),"odyssey-chat-actions-")), dbPath=join(dir,"store.sqlite");
    const now="2026-12-23T12:00:00Z";
    try {
      const store=new MonolithStore({dbPath});
      try {
        for(const missionId of ["general","review"]) store.createMission({missionId,title:missionId,objective:"Chat review",createdAt:now,updatedAt:now});
        store.createConversation({missionId:"general",conversationId:"general-chat",title:"Draft",createdAt:now});
        for(let i=0;i<2;i++){
          const messageId=`answer-${i}`;
          store.commitConversationTurn({missionId:"general",conversationId:"general-chat",expectedLastSequence:i*2,
            operatorMessage:{messageId:`question-${i}`,content:"Draft the report",createdAt:now},
            assistantMessage:{messageId,content:"# Report",createdAt:now,usageId:null,attribution:{adapterId:"mock",modelIdentity:"mock",syntheticMock:true,
              artifact:{kind:"document",language:"markdown",start:0,end:8,rootId:"answer-0",revision:i+1,...(i?{previousId:"answer-0"}:{})}}}});
        }
        const copy=store.addConversationToMission("general","general-chat","review","mission-chat",now);
        expect(copy.missionId).toBe("review");
        const messages=store.listConversationMessages("review","mission-chat");
        const root=messages[1]!, revision=messages[3]!;
        expect(root.messageId).not.toBe("answer-0");
        expect(root.attribution?.artifact?.rootId).toBe(root.messageId);
        expect(revision.attribution?.artifact?.rootId).toBe(root.messageId);
        expect(revision.attribution?.artifact?.previousId).toBe(root.messageId);
        store.deleteConversation("general","general-chat",now);
      }finally{store.close();}
      const reopened=new MonolithStore({dbPath});
      try {
        expect(reopened.getConversation("general","general-chat")).toBeNull();
        expect(reopened.listConversationMessages("general","general-chat")).toEqual([]);
        expect(reopened.listConversationMessages("review","mission-chat")).toHaveLength(4);
        expect(()=>reopened.createConversation({missionId:"general",conversationId:"general-chat",title:"Stale tab",createdAt:now})).toThrow(/deleted/i);
      }finally{reopened.close();}
    }finally{rmSync(dir,{recursive:true,force:true});}
  });
  test("migrates legacy M0 usage_records (NOT NULL run_id) without losing existing usage rows", () => {
    const dir = mkdtempSync(join(tmpdir(), "odyssey-m0-migrate-"));
    const dbPath = join(dir, "legacy.sqlite");
    try {
      // Seed an exact legacy M0 SQLite database
      const rawDb = new Database(dbPath, { create: true });
      rawDb.exec(`
        PRAGMA foreign_keys = ON;
        CREATE TABLE missions (
          mission_id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          objective TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE TABLE runs (
          run_id TEXT PRIMARY KEY,
          mission_id TEXT NOT NULL REFERENCES missions(mission_id),
          parent_run_id TEXT,
          state TEXT NOT NULL,
          pinned_json TEXT NOT NULL,
          cancellation_requested_at TEXT,
          failure_json TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE usage_records (
          usage_id TEXT PRIMARY KEY,
          mission_id TEXT NOT NULL REFERENCES missions(mission_id),
          run_id TEXT NOT NULL REFERENCES runs(run_id),
          payload_json TEXT NOT NULL,
          recorded_at TEXT NOT NULL
        );
      `);
      rawDb
        .query("INSERT INTO missions VALUES (?, ?, ?, ?)")
        .run("m-legacy", "Legacy Mission", "Test migration", "2026-12-12T00:00:00Z");
      rawDb
        .query("INSERT INTO runs VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .run(
          "run-legacy",
          "m-legacy",
          null,
          "completed",
          JSON.stringify({
            domainId: "cve-research-applicability",
            domainRevision: "0.2",
            dcsVersion: "0.1",
            questionId: "applicability",
            limits: { softBudget: 4000, hardLimit: 8000, modelContextCapacity: 16000 },
            allowedCapabilities: ["fixture.read", "persistence.local"],
            effectiveSettingsHash: "sha256:" + "0".repeat(64),
          }),
          null,
          null,
          "2026-12-12T00:00:00Z",
          "2026-12-12T00:00:01Z",
        );
      rawDb
        .query("INSERT INTO usage_records VALUES (?, ?, ?, ?, ?)")
        .run(
          "usg_legacy_1",
          "m-legacy",
          "run-legacy",
          JSON.stringify({
            usageId: "usg_legacy_1",
            missionId: "m-legacy",
            runId: "run-legacy",
            operation: "ae35.context-compile",
            rawSource: "ae35-estimator",
            adapterId: "ae35",
            modelIdentity: null,
            syntheticMock: true,
            estimatorId: "utf8-bytes-div4-ceil-v1",
            estimatedInputUnits: 123,
            estimatedOutputUnits: null,
            providerTokens: {
              input: null,
              uncachedInput: null,
              cacheRead: null,
              cacheWrite: null,
              output: null,
              reasoning: null,
              overlapSemantics: "unknown-no-provider-tokens-reported",
            },
            recordedAt: "2026-12-12T00:00:01Z",
          }),
          "2026-12-12T00:00:01Z",
        );
      rawDb.close();

      // Open with M1 MonolithStore — should auto-migrate seamlessly!
      const store = new MonolithStore({ dbPath });
      try {
        const legacyUsage = store.listUsage("m-legacy");
        expect(legacyUsage).toHaveLength(1);
        expect(legacyUsage[0]!.usageId).toBe("usg_legacy_1");
        expect(legacyUsage[0]!.runId).toBe("run-legacy");
        expect(legacyUsage[0]!.conversationId).toBeNull();
        expect(legacyUsage[0]!.telemetry).toBeNull();

        // Now persist a conversation and conversation-scoped usage (runId: null)
        const conv = store.createConversation({
          conversationId: "conv_after_migrate",
          missionId: "m-legacy",
          title: "Follow-up chat",
          linkedRunId: "run-legacy",
          createdAt: "2026-12-12T00:05:00Z",
        });
        expect(conv.linkedRunId).toBe("run-legacy");

        const chatUsage = createUsageRecord({
          missionId: "m-legacy",
          runId: null,
          conversationId: "conv_after_migrate",
          operation: "hal.conversation",
          rawSource: "hal-provider",
          adapterId: "hal-provider:openai-compatible:zai-coding",
          modelIdentity: "glm-5.4",
          syntheticMock: false,
          estimatedInputUnits: 20,
          estimatedOutputUnits: 10,
          providerUsage: {
            input: 45,
            output: 12,
            overlapSemantics: "openai: input includes cacheRead; output includes reasoning",
          },
          recordedAt: "2026-12-12T00:05:01Z",
        });
        store.recordUsage("m-legacy", null, chatUsage);

        expect(store.listUsage("m-legacy")).toHaveLength(2);
        expect(store.listUsage("m-legacy", { runId: "run-legacy" })).toHaveLength(1);
        expect(
          store.listUsage("m-legacy", { conversationId: "conv_after_migrate" }),
        ).toHaveLength(1);
      } finally {
        store.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("commits conversation turns atomically, enforces mission isolation and survives fresh reopen", () => {
    const dir = mkdtempSync(join(tmpdir(), "odyssey-conv-persist-"));
    const dbPath = join(dir, "conv.sqlite");
    try {
      const store1 = new MonolithStore({ dbPath });
      try {
        store1.createMission({
          missionId: "m-alpha",
          title: "Alpha",
          objective: "Alpha work",
          createdAt: "2026-12-12T10:00:00Z",
          updatedAt: "2026-12-12T10:00:00Z",
        });
        store1.createMission({
          missionId: "m-beta",
          title: "Beta",
          objective: "Beta work",
          createdAt: "2026-12-12T10:00:00Z",
          updatedAt: "2026-12-12T10:00:00Z",
        });

        store1.createConversation({
          conversationId: "conv_alpha_1",
          missionId: "m-alpha",
          title: "Alpha Chat",
          linkedRunId: null,
          createdAt: "2026-12-12T10:01:00Z",
        });

        const turnUsage = createUsageRecord({
          missionId: "m-alpha",
          runId: null,
          conversationId: "conv_alpha_1",
          operation: "hal.conversation",
          rawSource: "hal-provider",
          adapterId: "hal-provider:openai-compatible:zai-coding",
          modelIdentity: "glm-5.4",
          syntheticMock: false,
          estimatedInputUnits: 12,
          estimatedOutputUnits: 8,
          providerUsage: {
            input: 25,
            output: 14,
            overlapSemantics: "openai: input includes cacheRead; output includes reasoning",
          },
          recordedAt: "2026-12-12T10:01:02Z",
        });

        const committed = store1.commitConversationTurn({
          expectedLastSequence: 0,
          missionId: "m-alpha",
          conversationId: "conv_alpha_1",
          operatorMessage: {
            messageId: "msg_op_1",
            content: "Summarize M0 boundaries.",
            createdAt: "2026-12-12T10:01:01Z",
          },
          assistantMessage: {
            messageId: "msg_asst_1",
            content: "M0 is strictly offline with CHANDRA-gated reads.",
            attribution: {
              adapterId: "hal-provider:openai-compatible:zai-coding",
              modelIdentity: "glm-5.4",
              syntheticMock: false,
            },
            usageId: turnUsage.usageId,
            createdAt: "2026-12-12T10:01:02Z",
          },
          usageRecords: [turnUsage],
        });

        expect(committed.operatorMessage.sequence).toBe(1);
        expect(committed.assistantMessage).not.toBeNull();
        expect(committed.assistantMessage!.sequence).toBe(2);
        expect(committed.assistantMessage!.usageId).toBe(turnUsage.usageId);

        // Strict mission isolation: m-beta cannot see m-alpha's conversation
        expect(store1.getConversation("m-beta", "conv_alpha_1")).toBeNull();
        expect(store1.listConversationMessages("m-beta", "conv_alpha_1")).toEqual([]);
        expect(store1.listConversations("m-beta")).toEqual([]);
      } finally {
        store1.close();
      }

      // Reopen fresh connection and verify full durability
      const store2 = new MonolithStore({ dbPath });
      try {
        const conv = store2.getConversation("m-alpha", "conv_alpha_1");
        expect(conv).not.toBeNull();
        const msgs = store2.listConversationMessages("m-alpha", "conv_alpha_1");
        expect(msgs).toHaveLength(2);
        expect(msgs[0]!.role).toBe("operator");
        expect(msgs[1]!.role).toBe("assistant");
        expect(msgs[1]!.attribution?.modelIdentity).toBe("glm-5.4");
        expect(
          store2.listUsage("m-alpha", { conversationId: "conv_alpha_1" }),
        ).toHaveLength(1);
      } finally {
        store2.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
