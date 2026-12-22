// Offline development measurement. Run explicitly with an already installed local Caveman.
import {Caveman} from "../src/mcp/caveman.ts";
import {selfTestReport} from "../src/views/diagnostics.ts";
import {estimateStructuredUnits} from "../src/ae35/estimator.ts";
import {diagnosticHint} from "../src/contracts/diagnostics.ts";

const engine=new Caveman();
const digest=engine.status().digest;
if(!digest)throw Error("Local Caveman unavailable");
const samples=[
  ["short","Application available\nMessages · 2"],
  ["passes","Suite\n"+"(pass) check [1ms]\n".repeat(240)+"Finished"],
  ["warnings","WARN partial counters\n".repeat(100)+"Ready"],
  ["errors","Error: test failed at sample.ts:21\n".repeat(100)+"Exit 1"],
  ["mixed",selfTestReport()],
  ["unicode","Ω 統計 • café 🌙\n".repeat(50)+"調査"],
  ["unique",Array.from({length:180},(_,i)=>"Measurement "+i+" · "+i*i).join("\n")],
  ["metadata","[diagnostic] compiled · local\n".repeat(220)+"Complete"],
  ["progress","Beginning\n"+"building...\n".repeat(200)+"WARN last row"],
] as const;
const bytes=(text:string)=>new TextEncoder().encode(text).length;
const rows=[];
for(const [id,text] of samples){
  const start=performance.now();
  const review=await engine.preview(text,null,digest);
  const duration=Math.round(performance.now()-start);
  const required=text.split("\n").filter(line=>!line.startsWith("(pass)")&&line!=="building...");
  const preserved=required.every(line=>review.text.includes(line)) &&
    (review.omitted===0?text===review.text:review.text.split("\n").filter(line=>!/^\[\d+ .+ omitted\]$/.test(line)&&
      !line.startsWith("(pass)")&&line!=="building...").join("\n")===required.join("\n"));
  if(!preserved)throw Error("Integrity failure: "+id);
  rows.push({id,bytes:bytes(text),compact:bytes(review.text),before:review.before,after:review.after,
    percent:+(100*(1-review.after/review.before)).toFixed(1),method:review.method,preserved,ms:duration});
}
const before=rows.reduce((n,x)=>n+x.before,0),after=rows.reduce((n,x)=>n+x.after,0);
const sorted=rows.map(r=>r.percent).sort((a,b)=>a-b);
const start=performance.now();
const input="Please summarize these public release notes.";
for(let i=0;i<10000;i++)if(diagnosticHint(input)!=="")throw Error("Unexpected framing.");
const messages=(extra:string)=>[{role:"system",content:"Assistant"+extra},{role:"operator",content:input}];
console.log(JSON.stringify({digest,rows,before,after,weighted:100*(1-after/before),median:sorted[4],
  unusedMicroseconds:(performance.now()-start)/10,
  unusedPromptDelta:estimateStructuredUnits(messages(diagnosticHint(input)))-estimateStructuredUnits(messages(""))},null,2));
