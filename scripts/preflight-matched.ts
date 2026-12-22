/** Build and check unsent pairs. Only hashes and selection order leave this process. */
import { readFileSync, writeFileSync } from "node:fs";
import { sha256Digest } from "../src/contracts/index.ts";
import { ensure } from "./hotpot-common.ts";
import { prepareMatchedSchedule, readMatchedAnswer, type MatchedInput } from "./matched-reading.ts";

const [input, output] = process.argv.slice(2);
ensure(process.argv.length===4 && input && !input.startsWith("--") && output && !output.startsWith("--"),
  "Usage: bun run preflight:matched public-inputs.json new-plan.json");
const items: MatchedInput[] = JSON.parse(readFileSync(input,"utf8"));
ensure(Array.isArray(items) && items.length && new Set(items.map(item=>item.id)).size===items.length,
  "Expected unique public examples");
const schedule = prepareMatchedSchedule(items).map(row=>{
  const {id, arm, rotation, order, local, glm} = row;
  ensure(JSON.stringify(local.messages)===JSON.stringify(glm.messages) &&
    JSON.stringify(local.response_format)===JSON.stringify(glm.response_format) &&
    local.max_tokens===glm.max_tokens, "Mismatched reader settings");
  ensure(readMatchedAnswer(row,"","length").failure==="cutoff","Cutoff control failed");
  return {id,arm,rotation,order,localHash:sha256Digest(JSON.stringify(local)),glmHash:sha256Digest(JSON.stringify(glm))};
});
writeFileSync(output, JSON.stringify({mode:"offline",providerCalls:0,schedule},null,2)+"\n",{flag:"wx"});
console.log(schedule.length,"matched pairs checked. No inference.");
