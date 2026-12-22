import {test,expect} from "bun:test";
import {compileChatSources} from "../../src/ae35/chat-sources.ts";
import {sha256Digest} from "../../src/contracts/canonical.ts";
import {checkSourceReply} from "../../src/knowledge/scoped-records.ts";

function record(referenceId:string,content:string,title="Sable Rate") {
  return {referenceId,title,sourceId:referenceId,content,contentHash:sha256Digest(content),sourceRevision:null,
    licence:"NOASSERTION",extensionId:"local",extensionType:"knowledge-pack" as const,extensionVersion:"1"};
}
const ask=(operation="lookup")=>JSON.stringify({resolve:{subject:"Sable",region:"north",day:12,field:"Rate",operation}});
const table=(type:string,rows:string[][])=>JSON.stringify({type,rows});
const first=record("A","north, revision 10, effective day 2, signed: Rate = 7.");
const stale=record("B","north, revision 9, effective day 12, signed: Rate = 13.");
const future=record("C","north, revision 12, effective day 13, signed: Rate = 15.");
const docs=[future,first,stale,record("D","north, revision 20, effective day 8, draft: Rate = 11."),
  record("E","south, revision 15, effective day 9, signed: Rate = 2.")];
function compile(records=docs,task="lookup",available=8000,message=ask(task)){
  return compileChatSources({runId:"m",message,documents:records,notes:[],available,knowledge:7000,informational:1000,
    query:{domainId:"desk",missionFamily:null,questionId:"read",assessmentObjective:message,questionDescription:null,technologies:[]}});
}
const reply=(answer:string,...sources:string[])=>JSON.stringify({answer,sources});
test("day and scope apply before numeric precedence; stable bytes, provenance, estimates and top ties",()=>{
  const baseline=compile();
  expect(baseline.review?.scope?.winners).toEqual(["A"]);
  expect(baseline.review?.scope?.status).toBe("resolved");
  for(let n=0;n<docs.length;n++){
    const alt=compile([...docs.slice(n),...docs.slice(0,n)].reverse());
    expect(alt.text).toBe(baseline.text);
    expect(alt.trace).toEqual(baseline.trace);
  }
  expect(baseline.trace.included.reduce((t,r)=>t+r.units,0)).toBe(baseline.trace.units);
  expect(compile([first,record("F","north, revision 10, effective day 8, signed: Rate = 8.")]).review?.scope?.status).toBe("conflict");
  expect(compile([future]).review?.scope?.status).toBe("missing");
  expect(compile([first],undefined,30).comparisonBlocked).toBe(true);
  expect(compile([first],undefined,8000,"Review the Rate.").review?.scope).toBeNull();
});
test("structured review requires the active fact and the correct value, rejects invented IDs and duplicate fields",()=>{
  const {review}=compile();
  expect(checkSourceReply(review,reply("7","A")).ok).toBe(true);
  for(const answer of [reply("7","C"),reply("7","A","B"),reply("7","never"),reply("9","A"),
    reply("7","A","A"),'{"answer":"9","answer":"7","sources":["A"]}',"7"])
    expect(checkSourceReply(review,answer).ok).toBe(false);
  const tie=compile([first,record("Z","north, revision 10, effective day 4, signed: Rate = 5.")]);
  expect(checkSourceReply(tie.review,reply("conflict","A","Z")).ok).toBe(true);
  expect(checkSourceReply(tie.review,reply("7","A")).ok).toBe(false);
  expect(checkSourceReply(compile([future]).review,reply("unknown")).ok).toBe(true);
});
test("no support-free reversal, but a newly decisive revision and independently checked repairs may change answers",()=>{
  const prior={question:ask(),message:reply("7","A")};
  expect(checkSourceReply(compile().review,reply("15","C"),prior).ok).toBe(false);
  const replacement=record("G","north, revision 11, effective day 12, signed: Rate = 21.");
  expect(checkSourceReply(compile([...docs,replacement]).review,reply("21","G"),prior).ok).toBe(true);
  expect(checkSourceReply(compile().review,reply("7","A"),{...prior,message:reply("2","A")}).ok).toBe(true);
  const novel=compile(docs,"Find the published value after conversion.");
  expect(checkSourceReply(novel.review,reply("12","A"),{...prior,question:ask("Find the published value after conversion.")}).ok).toBe(false);
});
test("checked postings use exact integer arithmetic, voided entries, complete citations and fail closed on ambiguity",()=>{
  const rows=[record("L",table("opening",[["200"]]),"Sable Opening"),
    record("T",table("entries",[["Q1","30"],["Q2","-44"],["Q3","-17"]]),"Sable Journal"),
    record("V",table("voids",[["Q3"]]),"Sable Reversal")];
  const task="balance";
  const {review,text}=compile([...docs,...rows],task);
  expect(review?.level).toBe("multi-step");
  expect(text).not.toContain('"answer":"193"');
  expect(checkSourceReply(review,reply("193","A","L","T","V")).ok).toBe(true);
  expect(checkSourceReply(review,reply("176","A","L","T","V")).ok).toBe(false);
  expect(checkSourceReply(review,reply("193","A","L","T")).ok).toBe(false);
  const duplicate=compile([...docs,...rows,record("L2",table("opening",[["31"]]),"Sable Opening")],task);
  expect(checkSourceReply(duplicate.review,reply("193","A","L","T","V")).ok).toBe(false);
});
test("independent join checks require a complete path including the mapping",()=>{
  const rows=[record("M",table("links",[["7","Hall"],["8","Stage"]]),"Sable Map"),record("N",table("roster",[["Hall","Lee","Ore"],["Stage","Val","Eve"]]),"Sable Roster"),
    record("P",table("absent",[["Hall"]]),"Sable Leave")];
  const {review}=compile([...docs,...rows],"assignment");
  expect(checkSourceReply(review,reply("Ore","A","N","P")).ok).toBe(false);
  expect(checkSourceReply(review,reply("Lee","A","N","P","M")).ok).toBe(false);
  expect(checkSourceReply(review,reply("Ore","A","N","P","M")).ok).toBe(true);
});
test("threshold, eligibility, adjusted price and secondary sort are all enforced",()=>{
  const rows=[record("I",table("offers",[["AA","7","11"],["BB","8","13"],["CC","10","5"],["DD","6","1"]]),"Sable Offers"),
    record("J",table("excluded",[["CC"]]),"Sable Permits"),
    record("K",table("discounts",[["BB","2"]]),"Sable Discount")];
  const {review}=compile([...docs,...rows],"selection");
  for(const answer of ["AA","CC","DD"])expect(checkSourceReply(review,reply(answer,"A","I","J","K")).ok).toBe(false);
  expect(checkSourceReply(review,reply("BB","A","I","J","K")).ok).toBe(true);
});
test("time conversion respects equality and cancellation, and malformed inputs cannot prove a result",()=>{
  const rows=[record("X",table("timing",[["120","10"]]),"Sable Station"),
    record("Y",table("departures",[["XX","13:15"],["YY","13:16"],["ZZ","13:17"]]),"Sable Board"),
    record("Z",table("cancelled",[["YY"]]),"Sable Service")];
  const task="transfer";
  const get=(t:string)=>compile([record("A","north, revision 3, effective day 2, signed: Rate = "+t+" UTC."),...rows],task);
  for(const [t,value] of [["11:05","XX"],["11:06","ZZ"]] as const){
    const {review}=get(t);
    expect(checkSourceReply(review,reply(value,"A","X","Y","Z")).ok).toBe(true);
    expect(checkSourceReply(review,reply("YY","A","X","Y","Z")).ok).toBe(false);
  }
  expect(checkSourceReply(get("11:65").review,reply("ZZ","A","X","Y","Z")).ok).toBe(false);
});
test("simple references retain the lean path and still reject unsupported source IDs",()=>{
  const {review,text}=compile([first],undefined,3000,"Rate?");
  expect(review.level).toBe("basic");
  expect(text).not.toContain("revisionCheck");
  expect(checkSourceReply(review,"A normal reply").ok).toBe(true);
  expect(checkSourceReply(review,reply("OK","invented")).ok).toBe(false);
});

test("equivalent typed requests can use non-English subjects without relying on question phrasing",()=>{
  const question=JSON.stringify({resolve:{subject:"Dépôt 17",region:"east",day:7,field:"Quota",operation:"lookup"}});
  const result=compile([record("q","east, revision 101, effective day 6, signed: Quota = 34.","Dépôt 17 Quota")],"",3000,question);
  expect(result.review.scope?.value).toBe("34");
  expect(checkSourceReply(result.review,reply("44","q")).ok).toBe(false);
  expect(checkSourceReply(result.review,reply("34","q")).ok).toBe(true);
});

test("incomplete or malformed revisions are not sent as verified facts",()=>{
  const broken=record("x","north, revision ?, effective day 2, signed: Rate = 90.");
  expect(compile([first,broken]).comparisonBlocked).toBe(true);
  expect(compile([first,{...future,content:"changed"}]).comparisonBlocked).toBe(true);
  expect(compile([record("other","Misc","Sable Terms")]).comparisonBlocked).toBe(true);
  const tie=compile([first,record("F","north, revision 10, effective day 8, signed: Rate = 7.")]);
  expect(tie.review.scope?.status).toBe("resolved");
  expect(tie.review.scope?.winners).toEqual(["A","F"]);
});

test("same ordinary question cannot be reversed with unchanged citations, including a reordered list",()=>{
  const {review}=compile([first,stale],undefined,3000,"Rate?");
  const old={question:"Rate?",message:reply("7","A","B")};
  expect(checkSourceReply(review,reply("13","B","A"),old).ok).toBe(false);
  expect(checkSourceReply(review,reply("7","B","A"),old).ok).toBe(true);
  expect(checkSourceReply(review,reply("13","B"),{...old,question:"Which rate was listed previously?"}).ok).toBe(true);
});

test("an explicit subject excludes incidental word matches while retaining source checks",()=>{
  const noisy=compile([...docs,record("noise","Rate revisions are displayed every other day.","Other Region")]);
  expect(noisy.trace.included.some(r=>r.referenceId==="noise")).toBe(false);
  expect(noisy.trace.omitted.some(r=>r.referenceId==="noise")).toBe(true);
  expect(noisy.text).not.toContain("Other Region");
  expect(noisy.text).toContain("revisionCheck");
});

test("exercise wording in ordinary prose cannot enable a hidden calculation or select a revision",()=>{
  const prose="For Sable, north on day 12, determine Rate first. Only signed north entries effective on or before that day qualify. Highest revision wins. Give the Rate.";
  const ordinary=compile(docs,undefined,8000,prose);
  expect(ordinary.review.scope).toBeNull();
  expect(ordinary.text).not.toContain("revisionCheck");
});
test("a resolver cannot pass its independently calculated value or active IDs into the prompt",()=>{
  const question=JSON.stringify({resolve:{subject:"Sable",region:"north",day:12,field:"Rate",operation:"lookup"}});
  const result=compile(docs,undefined,8000,question);
  expect(result.review.scope?.value).toBe("7");
  expect(result.text).not.toContain('"active":["A"]');
  expect(result.text).not.toContain('"value":"7"');
});
test("the verification path does not single out correct evidence in the question",()=>{
  const question=ask();
  const result=compile(docs,undefined,8000,question);
  expect(result.text).not.toContain("additionalReferences");
  expect(result.text).not.toContain('"exclude":');
  expect(result.text).not.toContain('"status":"resolved"');
});
test("duplicate keys cannot override a requested operation or define a table",()=>{
  const question=ask().replace('"operation":','"operation":"selection","operation":');
  expect(compile(docs,undefined,8000,question).review.scope).toBeNull();
  const rows=[record("L",'{"type":"opening","type":"opening","rows":[["12"]]}',"Sable Opening"),
    record("T",table("entries",[["Z","21"]]),"Sable Transactions"),
    record("V",table("voids",[["Z"]]),"Sable Voids")];
  expect(compile([...docs,...rows],"balance").review.scope?.calculation).toBeNull();
});
