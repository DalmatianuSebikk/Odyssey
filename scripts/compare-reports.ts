/** Frozen two-condition local HAL reader. Group requests by report to preserve prefix reuse. */
import type { ReadingPacket } from "../src/evaluation/report-reading.ts";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sha256Digest } from "../src/contracts/index.ts";
import { createFetchHalTransport } from "../src/hal/index.ts";
import { ensure } from "./hotpot-common.ts";
import { checkLocalModel, decoding, endpoint, largeModel, pins } from "./hotpot-reader.ts";
import { assessReport } from "./cybersoc-reader.ts";

type Packet = ReadingPacket & {id:string; report:string; arm:"full"|"control"; prompt:string};
const priorDigest = "sha256:d3c9451a974df6426e391978ec21616226544a7db7a061820aabf6667e641b81";

async function main() {
  const args=process.argv.slice(2);
  const [data, reports, priorPath, out, mode]=args;
  ensure(args.length===5 && data && reports && priorPath && out &&
    (mode==="--dry-run" || mode==="--confirm-local-inference"),
    "Usage: bun run compare:reports questions.json text b15-preflight.json out.json (--dry-run | --confirm-local-inference)");
  const live=mode==="--confirm-local-inference", journal=out+".jsonl";
  ensure(!existsSync(out)&&!existsSync(journal),"Choose fresh output paths");
  const baseline=readFileSync(priorPath,"utf8");
  ensure(sha256Digest(baseline)===priorDigest,"Wrong reference preflight");
  const prior=JSON.parse(baseline);
  const bridge=Bun.spawnSync({cmd:["python3","-I","-S","-B","scripts/report-input.py",data,reports,"paired"],
    env:{PATH:process.env.PATH??""}, stdout:"pipe", stderr:"pipe"});
  ensure(bridge.exitCode===0,"Report pair preflight failed. Check pinned inputs.");
  const packets:Packet[]=JSON.parse(bridge.stdout.toString());
  ensure(packets.length===130,"Expected 65 pairs");
  const root=mkdtempSync(join(tmpdir(),"odyssey-reads-"));
  try {
    const schedule=[];
    const settings=new Set<string>();
    const schemas=new Map<string,string>();
    for(const [index,p] of packets.entries()){
      const result=await assessReport(root,p,index,async req=>{
        const body=JSON.parse(req.body!);
        ensure(body.model===largeModel && body.response_format?.type==="json_schema" &&
          body.messages.length===2 && body.messages[1].content===p.prompt,"Unexpected input");
        const shape=body.response_format.json_schema.schema.properties;
        const contract=JSON.stringify(shape.correct_answers);
        ensure(!schemas.has(p.id) || schemas.get(p.id)===contract,"Different constraints within pair");
        schemas.set(p.id,contract);
        const answer=p.options.slice(0,shape.correct_answers.minItems).map(v=>v[0]);
        // Recreate the historical wire body only for baseline verification. Never send this version.
        shape.correct_answers={type:"array",items:{type:"string",enum:["A","B","C","D","E","F"]}};
        const old=prior.checks[prior.plan.ids.indexOf(p.id)];
        ensure(old && (sha256Digest(JSON.stringify(body))===old)===(p.arm==="full"),"Report content drift");
        body.messages[1].content="";
        settings.add(sha256Digest(JSON.stringify(body)));
        return {ok:true,latencyMs:1,response:{status:200,headers:{},body:null,
          textBody:JSON.stringify({model:largeModel,choices:[{finish_reason:"stop",message:{role:"assistant",
            content:JSON.stringify({correct_answers:answer})}}]})}};
      },true);
      ensure(result.accepted && result.calls===1 && result.wireHash && !result.references.length && !result.salReviews &&
        result.operations.join()==="context.compile,hal.domain-reasoning","Invalid preflight");
      schedule.push({index,id:p.id,report:p.report,arm:p.arm,promptHash:result.promptHash,wireHash:result.wireHash});
    }
    ensure(schemas.size===65 && settings.size===1 && new Set(schedule.map(p=>p.wireHash)).size===130,"Unpaired settings or duplicate requests");
    const files=["scripts/report-input.py","evaluation/cybersoc/pages.json","src/evaluation/report-reading.ts","scripts/compare-reports.ts","scripts/cybersoc-pairs.py",...Object.keys(prior.plan.files)];
    const plan={live,model:largeModel,digest:pins[largeModel],endpoint,decoding,reasoning:"none",context:8192,
      retries:0,sal:false,knowledge:false,constrained:true,priorDigest,settings:[...settings][0],schedule,
      files:Object.fromEntries(files.map(f=>[f,sha256Digest(readFileSync(f,"utf8"))]))};
    console.log("Verified 130 inputs, 65 baseline projections, matched per-pair schemas, common model settings and scorer controls.");
    if(!live){
      writeFileSync(out,JSON.stringify({plan,calls:0}),{flag:"wx"});
      return;
    }
    await checkLocalModel(largeModel);
    writeFileSync(journal,JSON.stringify(plan)+"\n",{flag:"wx"});
    const started=Date.now(),attempts=[];
    let calls=0;
    for(const [index,p] of packets.entries()){
      const entry=schedule[index]!;
      const transport=createFetchHalTransport({authorizeEgress:req=>{
        const allowed=calls===index && calls<130 && req.url===endpoint && req.method==="POST" &&
          req.metadata.model===largeModel && req.metadata.operation==="hal.domain-reasoning" &&
          req.metadata.dataClass==="public-benchmark-local" && !!req.body && sha256Digest(req.body)===entry.wireHash;
        if(allowed) calls++;
        return {allowed,canonicalEndpoint:allowed?endpoint:null,reasonCode:"local-comparison",
          reason:"One pinned local reader request"};
      }});
      const result=await assessReport(root,p,index,transport,true);
      const attempt={index,id:p.id,report:p.report,arm:p.arm,...result};
      appendFileSync(journal,JSON.stringify(attempt)+"\n");
      console.log(index+1,p.report,p.arm,result.failure??"ok",result.durationMs,result.inputTokens,result.outputTokens);
      ensure(calls===index+1 && result.calls===1 && result.httpStatus===200 &&
        result.wireHash===entry.wireHash && result.promptHash===entry.promptHash &&
        result.operations.join()==="context.compile,hal.domain-reasoning" && !result.references.length &&
        !result.salReviews && result.inputTokens && result.outputTokens &&
        result.inputTokens+result.outputTokens<=plan.context,"Invalid request, journal retained. No retry.");
      attempts.push(attempt);
    }
    const durationMs=Date.now()-started;
    await checkLocalModel(largeModel);
    writeFileSync(out,JSON.stringify({plan,started,durationMs,calls,attempts},null,2)+"\n",{flag:"wx"});
    console.log("Finished",calls,durationMs,"ms");
  } finally { rmSync(root,{recursive:true,force:true}); }
}
main().catch(e=>{console.error(String(e));process.exitCode=1;});
