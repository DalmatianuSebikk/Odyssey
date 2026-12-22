/** Validate GLM request formatting against the frozen HAL prompts entirely offline. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sha256Digest } from "../src/contracts/index.ts";
import type { ReadingPacket } from "../src/evaluation/report-reading.ts";
import { ensure } from "./hotpot-common.ts";
import { assessReport } from "./cybersoc-reader.ts";
import { glmModel, maxOutput, previewGlm, readGlm } from "./glm-format.ts";

type Packet = ReadingPacket & {id:string; report:string; arm:"full"|"control"};
const reference="sha256:6bfc927d8f451b27a8e4bca7d78b79f42e960b073b7330b39d57425baaa1fbdb";

async function main(){
  const [data,dir,baseline,out]=process.argv.slice(2);
  ensure(data && dir && baseline && out && process.argv.length===6 && !data.startsWith("--"),
    "Usage: bun run preflight:glm questions.json text b17-guarded-pairs.json new-output.json");
  const raw=readFileSync(baseline,"utf8");
  ensure(sha256Digest(raw)===reference,"Unexpected reference preflight");
  const {plan}=JSON.parse(raw);
  ensure(!plan.live && !plan.sal && !plan.knowledge && plan.schedule.length===130,"Wrong baseline");
  for(const [name,sha] of Object.entries(plan.files)){
    ensure(sha256Digest(readFileSync(name,"utf8"))===sha,"Reference code changed");
  }
  const input=Bun.spawnSync({cmd:["python3","-I","-S","-B","scripts/report-input.py",data,dir,"paired"],
    env:{PATH:process.env.PATH??""},stdout:"pipe",stderr:"pipe"});
  ensure(input.exitCode===0,"Unverified corpus or projection");
  const packets:Packet[]=JSON.parse(input.stdout.toString());
  ensure(packets.length===130,"Expected 65 complete pairs");
  const root=mkdtempSync(join(tmpdir(),"odyssey-glm-offline-"));
  const rows=[];
  const settings=new Set<string>();
  try {
    for(const [index,p] of packets.entries()){
      const ref=plan.schedule[index];
      ensure(ref.id===p.id && ref.arm===p.arm && ref.report===p.report && ref.index===index &&
        ref.promptHash===sha256Digest(p.prompt) && (p.arm==="full")===!!p.reportSource,"Report mismatch");
      let preview="";
      const result=await assessReport(root,p,index,async req=>{
        ensure(req.body && sha256Digest(req.body)===ref.wireHash,"Guarded request changed");
        const local=JSON.parse(req.body);
        preview=previewGlm(local.messages);
        const body=JSON.parse(preview);
        ensure(JSON.stringify(body.messages)===JSON.stringify(local.messages) &&
          body.messages[1].content===p.prompt,"Prompt drift");
        body.messages[1].content="";
        settings.add(sha256Digest(JSON.stringify(body)));
        // A structural fixture only. No supplier response or grade is invented or saved.
        const count=local.response_format.json_schema.schema.properties.correct_answers.minItems;
        const fixture=JSON.stringify({correct_answers:p.options.slice(0,count).map(x=>x[0])});
        const parsed=readGlm(JSON.stringify({model:glmModel,choices:[{finish_reason:"stop",
          message:{role:"assistant",content:fixture}}]}));
        return {ok:true,latencyMs:0,response:{status:200,headers:{},body:null,
          textBody:JSON.stringify({model:local.model,choices:[{finish_reason:parsed.finishReason,
            message:{role:"assistant",content:parsed.text}}]})}};
      },true);
      ensure(result.accepted && result.calls===1 && result.salReviews===0 && result.references.length===0 &&
        result.operations.join()==="context.compile,hal.domain-reasoning" && preview,"Invalid fixture replay");
      rows.push({index,id:p.id,report:p.report,arm:p.arm,promptHash:ref.promptHash,
        proposedBodyHash:sha256Digest(preview),bodyBytes:new TextEncoder().encode(preview).length});
    }
    ensure(settings.size===1 && new Set(rows.map(r=>r.id)).size===65 &&
      new Set(rows.map(r=>r.proposedBodyHash)).size===130,"Unpaired settings");
    const result={mode:"offline-format-check",model:glmModel,reference,providerCalls:0,measurements:null,
      sal:false,knowledge:false,retries:0,responseFormat:"json_object",reasoning:"low",maxOutput,
      settings:[...settings][0],rows};
    writeFileSync(out,JSON.stringify(result,null,2)+"\n",{flag:"wx"});
    console.log("130 HAL projections verified. 65 pairs. Zero provider calls. No GLM scores.");
  } finally { rmSync(root,{recursive:true,force:true}); }
}
main().catch(e=>{ console.error(String(e)); process.exitCode=1; });
