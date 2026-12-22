import { test,expect } from "bun:test";
import { compileChatSources } from "../../src/ae35/chat-sources.ts";
import { sha256Digest } from "../../src/contracts/canonical.ts";

test("M5.13 scoped selection keeps competing records and omits unrelated generic material",()=>{
  function doc(id:string,title:string,content:string) {
    return {referenceId:id, extensionId:"skill."+id,extensionType:"skill" as const,extensionVersion:"1.0.0",title,
      sourceId:id,sourceRevision:null,licence:"MIT",contentHash:sha256Digest(content),content};
  }
  const question="What is the handover deadline?";
  const docs=[doc("a","Handover","Tuesday"),doc("b","Handover","Friday"),doc("c","Kitchen guide","Replace the filter")];
  const result=compileChatSources({runId:"r",message:question,documents:docs,notes:[],available:2000,
    knowledge:2000,informational:200,query:{domainId:"desk",questionId:"lookup",missionFamily:null,
      assessmentObjective:question,questionDescription:null,technologies:[]}});
  expect(result.trace.included.map(r=>r.referenceId)).toEqual(["a","b"]);
  expect(result.text).not.toContain("Replace the filter");
  expect(result.trace.omitted[0]?.reason).toContain("topic");
});

test("M5.16–19 dry plan compares identical cases and leaves model claims unmeasured",async()=>{
  const {interop}=await import("../../scripts/verify-interoperability.ts");
  const a=await interop([]);
  const b=await interop([]);
  expect(a).toEqual(b);
  expect(a.scheduled).toBe(96);
  expect(a.hostedCalls).toBe(0);
  expect(a.localCalls).toBe(0);
  expect(a.quality).toBeNull();
  expect(a.selection.relevant).toBeGreaterThan(0);
  expect(a.selection.excluded).toBeGreaterThan(0);
  expect(a.selection.estimatedUnitReduction).toBeGreaterThan(0);
  expect(a.rows.every(r=>r.inputTokens===null && r.reasoningTokens===null)).toBe(true);
  expect(new Set(a.rows.slice(0,6).map(r=>r.arm)).size).toBe(6);
  expect(new Set(a.rows.slice(0,6).map(r=>r.caseHash)).size).toBe(1);
  expect(a.rows[0]!.arm).not.toBe(a.rows[48]!.arm);
  await expect(interop(["--confirm-provider-calls"])).rejects.toThrow();
  await expect(interop(["--confirm-local","--extra"])).rejects.toThrow();
});

test("M5.16 answers are scored pairwise and missing responses count against the scheduled arm",async()=>{
  const {interop,gradeAnswer}=await import("../../scripts/verify-interoperability.ts");
  expect(gradeAnswer('{"answer":"six","answer":"six"}',"stop","six")).toBe(false);
  expect(gradeAnswer('{"answer":"six"}',"length","six")).toBe(false);
  expect(gradeAnswer('{"answer":"six"}',"stop","six")).toBe(true);
  const seen:string[]=[];
  const result=await interop([],async body=>{
    seen.push(body);
    return {text:'{"answer":"unknown"}',finish:"stop",input:10,output:4,reasoning:null};
  });
  expect(seen).toHaveLength(96);
  expect(result.quality?.direct.paired).toBe(16);
  expect(result.quality?.direct.gains).toBe(0);
  expect(result.quality?.direct.losses).toBe(0);
  expect(result.quality?.direct.inputDelta).toBe(0);
  expect(result.quality?.direct.reasoningDelta).toBeNull();
  expect(result.mode).toBe("scripted");
  expect(seen.some(s=>s.includes("expectedAnswer")||s.includes("rubric"))).toBe(false);
});

test("M5.17 compact prompts preserve reference identity, type and limitations without copying audit-only fields",()=>{
  const text="Use the current handoff register.";
  const doc={referenceId:"handoff",extensionId:"skill.notes",extensionType:"skill" as const,extensionVersion:"1.2.3",
    title:"Handoff",sourceId:"archive-only",sourceRevision:"2026",licence:"MIT",contentHash:sha256Digest(text),
    limitations:["Draft only"],content:text};
  const result=compileChatSources({runId:"desk",message:"Handoff?",documents:[doc],notes:[],available:2000,
    knowledge:1900,informational:100,query:{domainId:"desk",questionId:"read",missionFamily:null,
      assessmentObjective:"Handoff?",questionDescription:null,technologies:[]}});
  expect(result.text).toContain("Draft only");
  expect(result.text).toContain("handoff");
  expect(result.text).toContain("skill");
  expect(result.text).not.toContain(doc.contentHash);
  expect(result.text).not.toContain(doc.sourceId);
  expect(result.trace.included[0]).toMatchObject({hash:doc.contentHash,version:"1.2.3",sourceRevision:"2026"});
});

test("interop keeps strict formatting separate from exact numeric answers",async()=>{
  const {interop}=await import("../../scripts/verify-interoperability.ts");
  const check=async(text:string,finish="stop")=>{
    const report=await interop([],async()=>({text,finish,input:null,output:null,reasoning:null}));
    const row=report.rows.find(r=>r.index===1 && r.arm==="direct")!;
    expect(row.correct).toBe(false);
    return row.answerCorrect;
  };
  expect(await check('{"answer":14}')).toBe(true);
  for(const body of ['{"answer":14.1}','{"answer":14,"answer":14}', '{"answer":14,"extra":0}',
    '{"answer":1.4e1}','{"answer":"14 days"}','{"answer":true}']) expect(await check(body)).toBe(false);
  expect(await check('{"answer":14}',"length")).toBe(false);
});

test("differing same-topic references call for comparison without deciding the answer by title",()=>{
  const docs=["The rota assigns Mo to Wednesday.","The rota assigns Mo to Thursday."].map((content,index)=>({
    referenceId:"r"+index,extensionId:"skill.notes",extensionType:"skill" as const,extensionVersion:"1.0",title:"Rota",
    sourceId:"s"+index,sourceRevision:null,licence:"MIT",contentHash:sha256Digest(content),content}));
  const compile=(available:number,documents:Parameters<typeof compileChatSources>[0]["documents"]=docs)=>compileChatSources({runId:"desk",message:"Which day is Mo on the rota?",
    documents,notes:[],available,knowledge:2000,informational:200,query:{domainId:"calendar",questionId:"read",missionFamily:null,
      assessmentObjective:"rota",questionDescription:null,technologies:[]}});
  const full=compile(2000);
  expect(full.text).toContain("incompatible");
  const aside="The snack cupboard is open.";
  const mixed=compile(2000,[...docs,{...docs[0]!,referenceId:"food",sourceId:"food",title:"Kitchen",
    extensionType:"mcp-server",content:aside,contentHash:sha256Digest(aside)}]);
  const data=JSON.parse(mixed.text.split("\n")[1]!);
  expect(data.references.map((r:{id:string})=>r.id)).toEqual(["r0","r1"]);
  expect(data.additionalReferences[0].content).toBe(aside);
  expect(full.text).toContain("Wednesday");
  expect(full.text).toContain("Thursday");
  expect(full.text).not.toContain("answer is");
  expect(compile(2000,docs.slice(0,1)).text).not.toContain("incompatible");
  const small=compile(full.trace.units-1);
  expect(small.trace.included).toHaveLength(0);
  expect(small.trace.omitted).toHaveLength(2);
  expect(small.trace.notes.join()).toContain("comparison");
});

test("transfer controls use fresh cases, preserve the direct records and reverse the conflicting pair",async()=>{
  const {interop}=await import("../../scripts/verify-interoperability.ts");
  const direct:string[][]=[];
  const base=await interop([]);
  const transfer=await interop(["--transfer"],async body=>{
    const data=JSON.parse(JSON.parse(body).messages[1].content.split("\n").at(-1));
    if(data.records) direct.push(data.records.map((r:{content:string})=>r.content));
    return {text:'{"answer":"conflict"}',finish:"stop",input:null,output:null,reasoning:null};
  });
  expect(transfer.rows.every(r=>base.rows.every(b=>b.caseHash!==r.caseHash))).toBe(true);
  expect(transfer.quality?.direct.selected).toBe(4);
  expect(transfer.selection.recall).toBe(1);
  expect(direct[0]).toEqual([...direct[7]!].reverse());
  expect(transfer.localCalls).toBe(0);
  await expect(interop(["--transfer","--confirm-local","extra"])).rejects.toThrow();
});

test("duplicate copies do not suppress a complete pair and a missing side blocks a topical comparison",()=>{
  const docs=["The rota assigns Mo to Wednesday.","The rota assigns Mo to Thursday.","The rota assigns Mo to Thursday."].map((content,index)=>({
    referenceId:"r"+index,extensionId:"skill.notes",extensionType:"skill" as const,extensionVersion:"1.0",title:"Rota",
    sourceId:"s"+index,sourceRevision:null,licence:"MIT",contentHash:sha256Digest(content),content}));
  const compile=(knowledge:number)=>compileChatSources({runId:"desk",message:"Which day is Mo on the rota?",
    documents:docs,notes:[],available:2000,knowledge,informational:200,query:{domainId:"calendar",questionId:"read",missionFamily:null,
      assessmentObjective:"rota",questionDescription:null,technologies:[]}});
  const full=compile(2000);
  expect(full.trace.included).toHaveLength(2);
  expect(full.comparisonBlocked).toBe(false);
  expect(compile(1).comparisonBlocked).toBe(true);
});
