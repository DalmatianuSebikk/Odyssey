/** Offline revalidation of the immutable M3.2B-16 submissions. Never imports a model transport. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sha256Digest } from "../src/contracts/index.ts";
import { type ReadingPacket, type ReviewEntry, verifyTraces, verifyReview } from "../src/evaluation/report-reading.ts";
import { ensure } from "./hotpot-common.ts";
import { largeModel } from "./hotpot-reader.ts";
import { assessReport } from "./cybersoc-reader.ts";

type Packet = ReadingPacket & {id:string; report:string; arm:"full"|"control"};
const recorded = "sha256:93560dffe7b4cd5c2082b88f7af4f4b4a1fecf07b42f0f01c2973b462d54c523";

async function main(){
  const [data,dir,audit,dest,reviewPath]=process.argv.slice(2);
  ensure(data && dir && audit && dest && (process.argv.length===6 || process.argv.length===7),
    "Usage: bun run verify:reading questions.json text b16-paired.json new-output.json [reviews.json]");
  const raw=readFileSync(audit,"utf8");
  ensure(sha256Digest(raw)===recorded,"Unexpected paired audit");
  const reviews:(ReviewEntry & {id:string})[]=reviewPath ? JSON.parse(readFileSync(reviewPath,"utf8")) : [];
  ensure(Array.isArray(reviews) && new Set(reviews.map(r=>r.id+"-"+r.letter)).size===reviews.length,
    "Duplicate or malformed review");
  let attached=0;
  const previous=JSON.parse(raw);
  const input=Bun.spawnSync({cmd:["python3","-I","-S","-B","scripts/report-input.py",data,dir,"paired"],
    env:{PATH:process.env.PATH??""},stdout:"pipe",stderr:"pipe"});
  ensure(input.exitCode===0,"Input verification failed");
  const packets:Packet[]=JSON.parse(input.stdout.toString());
  ensure(packets.length===previous.calls && packets.length===130,"Incomplete paired data");
  const root=mkdtempSync(join(tmpdir(),"odyssey-verify-reading-"));
  const rows=[];
  try {
    for(const [index,p] of packets.entries()){
      const old=previous.attempts[index];
      ensure(old.id===p.id && old.report===p.report && old.arm===p.arm &&
        old.promptHash===sha256Digest(p.prompt) && (p.arm==="full")===!!p.reportSource,"Incorrect projection");
      const a=await assessReport(root,p,index,async req=>{
        const body=JSON.parse(req.body!);
        ensure(body.model===largeModel && body.messages.length===2 && body.messages[1].content===p.prompt,
          "Changed model or prompt");
        return {ok:true,latencyMs:0,response:{status:200,headers:{},body:null,
          textBody:JSON.stringify({model:largeModel,choices:[{finish_reason:old.finishReason,
            message:{role:"assistant",content:old.response}}]})}};
      },true);
      ensure(a.response===old.response && a.submitted.join()===old.letters.join() &&
        a.calls===1 && a.salReviews===0 && a.operations.join()==="context.compile,hal.domain-reasoning" &&
        !a.references.length && !a.issues.length && (a.accepted ? a.certainty==="unknown" &&
          a.letters.join()===a.submitted.join() && a.locators.length===a.letters.length :
          a.failure==="count-mismatch" && a.locators.length===0), "Replay inconsistency at "+index);
      verifyTraces(p,a.submitted,a.traces);
      const annotations=p.arm==="full" ? reviews.filter(e=>e.id===p.id).map(e=>verifyReview(p,a.submitted,e)) : [];
      attached+=annotations.length;
      rows.push({annotations,qualifiers:a.qualifiers,index,id:p.id,report:p.report,arm:p.arm,promptHash:a.promptHash,sourceReplyHash:old.replyHash,
        evidenceHash:a.evidenceHash,wireHash:a.wireHash,submitted:a.submitted,accepted:a.accepted,
        failure:a.failure,review:a.review,requested:a.requested,available:a.available,certainty:a.certainty,
        locators:a.locators,inputQuality:a.inputQuality,traces:a.traces});
    }
    ensure(attached===reviews.length,"Unmatched review");
    writeFileSync(dest,JSON.stringify({recorded,providerCalls:0,salReviews:0,rows},null,2)+"\n",{flag:"wx"});
    for(const arm of ["full","control"]){
      const group=rows.filter(r=>r.arm===arm);
      const traces=group.flatMap(r=>r.traces);
      console.log(arm,group.length,"accepted",group.filter(r=>r.accepted).length,"review",
        group.filter(r=>r.review.length).length,"traces",traces.length,"candidates",
        traces.filter(t=>t.status==="candidate").length);
    }
    console.log("Verified all saved replies with zero new inference calls");
  } finally { rmSync(root,{recursive:true,force:true}); }
}
main().catch(e=>{ console.error(String(e)); process.exitCode=1; });
