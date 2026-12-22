import { DockerPythonWorker } from "../src/execution/python-worker.ts";
import { evaluateAnalytics } from "../src/evaluation/assessment/python-analytics.ts";
import { ChandraSupervisor, createM1ProviderPolicy } from "../src/chandra/index.ts";
import type { Sha256Digest } from "../src/contracts/types.ts";
import { createGatedHalTransport } from "../src/harness/provider.ts";
import { readBoundedResponseText } from "../src/hal/provider/transport.ts";
import { strictJson } from "../src/extensions/defensive-import.ts";
import { OFFLINE_CONTROL_LOCAL_ENDPOINT } from "../src/harness/offline-control-cognition.ts";

const [image,model,pinnedDigest,confirm,...extra] = process.argv.slice(2);
const pin = /^sha256:[0-9a-f]{64}$/;
if (!model || !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(model) || /cloud/i.test(model) || !image || !pin.test(image) ||
  !pinnedDigest || !pin.test(pinnedDigest) || confirm !== "--confirm-synthetic-worker" || extra.length > 1 || (extra.length && !["--standalone","--repair-drill"].includes(extra[0]!))) throw new Error("Expected installed image digest, local model, model digest and --confirm-synthetic-worker.");
const identity = { name:model, digest:pinnedDigest as Sha256Digest };
const missionId = "python-analytics-controlled-v1", limits = { softBudget: 6000, hardLimit: 12000, modelContextCapacity: 16000 };
const supervisor = new ChandraSupervisor(createM1ProviderPolicy({ missionId, allowedFixtureRoots: [], allowedProviderHosts: ["127.0.0.1:11434"], allowedDataClasses: ["synthetic-evidence"], limits, maxRetries: 0 }));
let reserved = 0, inventoryChecks = 0;
const transport = createGatedHalTransport({supervisor, reserve: () => ++reserved <= 16, onAudit: () => {}});
async function verifyModel(runId: string) {
  const inventory = await transport({ url: "http://127.0.0.1:11434/api/tags", method: "GET", headers: {}, body: null, timeoutMs: 10000,
    metadata: { missionId, runId, conversationId: null, dataClass: "synthetic-evidence", model: identity.name, operation: "offline-control-controlled-inventory" } });
  if (!inventory.ok || inventory.response.status !== 200) throw new Error("Local model inventory unavailable.");
  const value = strictJson(await readBoundedResponseText(inventory.response, 128 * 1024));
  const parsed = value as { models?: unknown[] };
  const entry = Array.isArray(parsed?.models) && parsed.models.find((m: unknown) => {
    if (!m || typeof m !== "object" || Array.isArray(m)) return false;
    const item = m as Record<string, unknown>;
    return item.name === identity.name && (item.model === undefined || item.model === identity.name) && `sha256:${item.digest}` === identity.digest &&
      typeof item.size === "number" && Number.isSafeInteger(item.size) && item.size > 0 && !item.remote_model && !item.remote_host;
  });
  if (!entry) throw new Error("Installed local model missing or digest changed.");
  inventoryChecks++;
}
function tokens(value:unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}
const worker = await DockerPythonWorker.qualify(image as Sha256Digest);
const started = Date.now();
const report = await evaluateAnalytics(worker, async prompt => {
  const runId = "analytics-" + inventoryChecks;
  await verifyModel(runId);
  const schema = {type:"object",properties:{source:{type:"string"}},required:["source"],additionalProperties:false};
  const body = JSON.stringify({model,stream:false,temperature:0,max_tokens:640,messages:[{role:"user",content:prompt}],
    response_format:{type:"json_schema",json_schema:{name:"analysis",schema}}});
  const result = await transport({url:OFFLINE_CONTROL_LOCAL_ENDPOINT, method:"POST", headers:{"Content-Type":"application/json"}, body, timeoutMs:120000,
    metadata:{missionId,runId,conversationId:null,dataClass:"synthetic-evidence",model:identity.name,operation:"python-analytics"}});
  if (!result.ok || result.response.status !== 200) throw new Error("Local model unavailable.");
  const envelope = strictJson(await readBoundedResponseText(result.response,128*1024)) as {
    model:string; choices:{message:{content:string};finish_reason:string}[];usage?:{prompt_tokens:number;completion_tokens:number}};
  if (envelope.model !== model || envelope.choices?.length !== 1) throw new Error("Unexpected model response.");
  let source = "";
  const choice = envelope.choices[0]!;
  if (choice.finish_reason === "stop") {
    try {
      const data = strictJson(choice.message.content) as {source:string};
      if (typeof data.source === "string" && Object.keys(data).length === 1) source = data.source;
    } catch { /* score malformed output */ }
  }
  console.error(runId, "generated", source.length, "characters");
  return {source,latencyMs:result.latencyMs,inputTokens:tokens(envelope.usage?.prompt_tokens),outputTokens:tokens(envelope.usage?.completion_tokens)};
}, extra[0] === "--repair-drill" ? "repair-drill" : extra.length ? "standalone" : "function");
console.log(JSON.stringify({...report,identity,worker:worker.qualification,inventoryChecks,reserved,elapsedMs:Date.now()-started},null,2));
