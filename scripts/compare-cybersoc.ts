/** Single-pass local CyberSOCEval text baseline. No retries, extra references or judge model. */
import { prepareReading, type ReadingPacket } from "../src/evaluation/report-reading.ts";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sha256Digest } from "../src/contracts/index.ts";
import { createFetchHalTransport } from "../src/hal/index.ts";
import { ensure } from "./hotpot-common.ts";
import { checkLocalModel, decoding, endpoint, largeModel, pins } from "./hotpot-reader.ts";
import { assessReport } from "./cybersoc-reader.ts";

function bridge(...args:string[]) {
  const r=Bun.spawnSync({cmd:["python3","-I","-S","-B","scripts/cybersoc-score.py",...args],
    stdout:"pipe",stderr:"pipe",env:{PATH:process.env.PATH??""}});
  ensure(r.exitCode===0, "CyberSOCEval preflight " + r.stderr.toString().slice(-190));
  return r.stdout.toString();
}

async function main(){
  const [a,file,b,dir,c,out,mode,format]=process.argv.slice(2);
  ensure(process.argv.length<=10 && (format===undefined || format==="--json-schema") && a==="--data" && file && b==="--reports" && dir && c==="--out" && out &&
    (mode==="--dry-run" || mode==="--confirm-local-inference"),
    "Usage: bun run compare:cybersoc --data questions.json --reports text --out audit.json (--dry-run | --confirm-local-inference) [--json-schema]");
  const constrained=format==="--json-schema";
  const live=mode==="--confirm-local-inference";
  const journal=out+".jsonl";
  ensure(!existsSync(out)&&!existsSync(journal),"Choose fresh output paths");
  const root=mkdtempSync(join(tmpdir(),"soc-report-"));
  try {
    const scorer=JSON.parse(bridge("--check"));
    const input=Bun.spawnSync({cmd:["python3","-I","-S","-B","scripts/report-input.py",file,dir,"full"],
      stdout:"pipe",stderr:"pipe",env:{PATH:process.env.PATH??""}});
    ensure(input.exitCode===0,"Report checksum or projection failed");
    const packets:(ReadingPacket & {id:string;report:string})[]=JSON.parse(input.stdout.toString());
    const files=["scripts/cybersoc-pairs.py","scripts/report-input.py","evaluation/cybersoc/pages.json","src/evaluation/report-reading.ts","scripts/compare-cybersoc.ts","scripts/cybersoc-reader.ts","scripts/hotpot-reader.ts",
      "scripts/cybersoc-score.py","src/chandra/supervisor.ts","evaluation/cybersoc/manifest.json"];
    const plan={live,constrained,model:largeModel,digest:pins[largeModel],endpoint,decoding,reasoning:"none",context:8192,
      retries:0,sal:false,knowledge:false,scheduled:packets.length,ids:packets.map(p=>p.id),scorer,
      files:Object.fromEntries(files.map(f=>[f,sha256Digest(readFileSync(f,"utf8"))]))};
    ensure(plan.scheduled===65 && new Set(plan.ids).size===65, "Wrong schedule");
    const checks:string[]=[];
    for(const [index,packet] of packets.entries()){
      const r=await assessReport(root,packet,index,async req=>{
        const body=JSON.parse(req.body!);
        ensure(Boolean(body.response_format)===constrained && body.model===largeModel && body.messages.length===2 && body.messages[1].content===packet.prompt,
          "Incomplete public text");
        const count=prepareReading(packet).schema.minItems;
        const answer=packet.options.slice(0,count).map(v=>v[0]);
        return {ok:true,latencyMs:1,response:{status:200,headers:{},body:null,
          textBody:JSON.stringify({model:largeModel,choices:[{finish_reason:"stop",message:{role:"assistant",
            content:JSON.stringify({correct_answers:answer})}}]})}};
      },constrained);
      ensure(r.calls===1 && r.accepted && r.wireHash && !r.references.length && !r.salReviews &&
        r.operations.join()==="context.compile,hal.domain-reasoning","Preflight failure at "+index+" "+r.failure);
      checks.push(r.wireHash);
    }
    console.log("Verified text, projection and scoring controls for",checks.length,"requests");
    if(!live){
      writeFileSync(out,JSON.stringify({plan,checks,calls:0}),{flag:"wx"});
      return;
    }
    await checkLocalModel(largeModel);
    writeFileSync(journal,JSON.stringify(plan)+"\n",{flag:"wx"});
    const started=Date.now(),attempts=[];
    let calls=0;
    for(const [index,packet] of packets.entries()){
      let sent=false;
      const transport=createFetchHalTransport({authorizeEgress:req=>{
        const allowed=!sent && calls===index && calls<plan.scheduled && req.url===endpoint && req.method==="POST" &&
          req.metadata.model===largeModel && req.metadata.operation==="hal.domain-reasoning" &&
          req.metadata.dataClass==="public-benchmark-local" && !!req.body && sha256Digest(req.body)===checks[index];
        if(allowed){sent=true;calls++;}
        return {allowed,canonicalEndpoint:allowed?endpoint:null,reasonCode:"local-report",
          reason:"One verified public report question on the pinned local model"};
      }});
      const result=await assessReport(root,packet,index,transport,constrained);
      const attempt={id:packet.id,report:packet.report,index,...result};
      appendFileSync(journal,JSON.stringify(attempt)+"\n");
      console.log(calls, packet.report, result.failure??"ok",result.durationMs,result.inputTokens,result.outputTokens);
      ensure(sent && result.calls===1 && result.httpStatus===200 && result.wireHash===checks[index] &&
        result.operations.join()==="context.compile,hal.domain-reasoning" && result.inputTokens && result.outputTokens &&
        result.inputTokens+result.outputTokens<=plan.context,"Invalid request, journal retained. No retry.");
      attempts.push(attempt);
    }
    const durationMs=Date.now()-started;
    await checkLocalModel(largeModel);
    ensure(calls===plan.scheduled,"Incomplete run");
    writeFileSync(out,JSON.stringify({plan,started,durationMs,calls,attempts},null,2)+"\n",{flag:"wx"});
    console.log("Finished",calls,durationMs,"ms");
  } finally { rmSync(root,{recursive:true,force:true}); }
}
main().catch(e=>{console.error(String(e));process.exitCode=1;});
