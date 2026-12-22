import {hashCanonicalValue,resolveEvaluationEligibility,type KnowledgeLedgerRecord,type UsageRecord,type VerifiedOutcomeRecord} from "../contracts/index.ts";
import type {MonolithStore} from "../monolith/index.ts";
import {scoreItem} from "../reasoning/statistical-loss.ts";
import {participation} from "../views/participation.ts";
import {assessmentDecisionLearning,measureCorrections} from "./mission-decisions.ts";
import {fitDecisionTemperature,weighForecast} from "./forecast.ts";

type Row={id:string;target:string;outcome:string;at:number;resolved:number;p:number;y:number};
const mean=(xs:number[])=>xs.length?xs.reduce((a,b)=>a+b,0)/xs.length:null;
const ratio=(a:number,b:number)=>b?a/b:null;
function loss(r:Row){
  const item=scoreItem({prediction:r.p,outcome:r.y?"positive":"negative"},"Learning");
  if(item.kind!=="resolved")throw Error("Invalid forecast");
  return {brier:item.brier,logLoss:item.logLoss.kind==="finite"?item.logLoss.value:"infinity" as const};
}
function summary(rows:Row[]){
  let tp=0,tn=0,fp=0,fn=0,ties=0;
  const losses=rows.map(r=>{
    if(r.p===.5)ties++;
    else if(r.p>.5)r.y?tp++:fp++;
    else r.y?fn++:tn++;
    return loss(r);
  });
  const n=rows.length;
  return {n,tp,tn,fp,fn,ties,accuracy:ratio(tp+tn,n-ties),coverage:ratio(n-ties,n),
    fpr:ratio(fp,tn+fp),fnr:ratio(fn,tp+fn),brier:mean(losses.map(l=>l.brier)),
    logLoss:losses.some(l=>l.logLoss==="infinity")?"infinity" as const:mean(losses.map(l=>Number(l.logLoss)))};
}
function compareLog(x:number|string|null){return x==="infinity"?Infinity:Number(x);}
function calibration(rows:Row[]){
  // One latest eligible prediction per target. The test period starts after every fit outcome.
  const unique=[...new Map(rows.map(r=>[r.target,r])).values()].sort((a,b)=>a.at-b.at);
  const split=Math.floor(unique.length*.8);
  const train=unique.slice(0,split),test=unique.slice(split);
  if(train.length<32||train.length>100000||test.length<8||
    train.some(r=>r.resolved>=test[0]!.at)||[train,test].some(set=>new Set(set.map(r=>r.y)).size<2))return null;
  const temperature=fitDecisionTemperature(train.map(r=>({raw:Math.round(r.p*100),occurred:r.y===1})));
  const adjusted=test.map(r=>({...r,p:weighForecast({event:"yes",readCost:0,temperature},
    Math.round(r.p*100),["yes","no"])!.probability}));
  const before=summary(test),after=summary(adjusted);
  const worse=after.brier!>before.brier!+1e-12||compareLog(after.logLoss)>compareLog(before.logLoss)+1e-12;
  const verdict=worse?"regression":after.brier!<before.brier!-1e-12?"improved":"unchanged";
  return {temperature,fit:train.length,test:test.length,cutoff:test[0]!.at,before,after,verdict,
    fitIds:train.map(r=>r.id),testIds:test.map(r=>r.id),adjusted:adjusted.map(r=>r.p)};
}
export function forecastStudy(input:Row[]){
  const rows=[...input].sort((a,b)=>a.at-b.at||a.id.localeCompare(b.id));
  const groups=new Map<string,Row[]>();
  for(const r of rows){
    const period=new Date(r.at).toISOString().slice(0,7);
    if(!groups.has(period))groups.set(period,[]);
    groups.get(period)!.push(r);
  }
  const trend=[...groups].map(([period,items])=>({period,...summary(items)}));
  const bins=Array.from({length:5},(_,i)=>{
    const items=rows.filter(r=>Math.min(4,Math.floor(r.p*5))===i);
    return {start:i/5,end:(i+1)/5,n:items.length,expected:mean(items.map(r=>r.p)),actual:mean(items.map(r=>r.y))};
  });
  const gap=ratio(bins.reduce((n,b)=>n+b.n*Math.abs((b.expected??0)-(b.actual??0)),0),rows.length);
  return {raw:summary(rows),trend,bins,gap,rows:rows.map(r=>({...r,...loss(r)})),candidate:calibration(rows)};
}

export function eligibleRows(ledger:readonly KnowledgeLedgerRecord[]){
  const groups=new Map<string,VerifiedOutcomeRecord[]>();
  for(const o of ledger)if(o.kind==="verified-outcome"){
    if(!groups.has(o.targetId))groups.set(o.targetId,[]);
    groups.get(o.targetId)!.push(o);
  }
  const rows:Row[]=[],excluded:{id:string;reasons:string[]}[]=[];
  for(const p of ledger){
    if(p.kind!=="prediction-record")continue;
    const outcomes=groups.get(p.targetId)??[];
    const eligibility=resolveEvaluationEligibility({prediction:p,outcomes});
    const o=outcomes.find(v=>v.outcomeId===eligibility.effectiveOutcomeId);
    const at=Date.parse(p.recordedAt);
    const reasons:string[]=[...eligibility.exclusionReasons];
    if(p.modelVersion?.version==="assessment-forecast-v1"&&p.modelVersion.modelId==="synthetic-mock")reasons.push("synthetic-mock-assessment-forecast");
    const value="probability" in p.uncertainty?p.uncertainty.probability:null;
    if(outcomes.some(x=>![x.recordedAt,...(x.observedAt===null?[]:[x.observedAt])].every(t=>Date.parse(t)>at)))
      reasons.push("outcome-known-or-undated");
    if(value===null||!Number.isFinite(value)||value<0||value>1)reasons.push("invalid-probability");
    if(!o||eligibility.prospectiveEvaluation!=="eligible"||reasons.length||value===null){
      excluded.push({id:p.predictionId,reasons});continue;
    }
    rows.push({id:p.predictionId,target:p.targetId,outcome:o.outcomeId,at,p:value,y:Number(o.outcomeStatus==="verified-positive"),
      resolved:Math.max(Date.parse(o.recordedAt),Date.parse(o.observedAt??o.recordedAt))});
  }
  return {rows,excluded};
}

type ModelUse=Pick<UsageRecord,"operation"|"modelIdentity"|"syntheticMock"|"adapterId"|"providerTokens"|"telemetry">;
export function modelMetrics(usage:readonly ModelUse[]){
  const groups=new Map<string,ModelUse[]>();
  for(const u of usage){
    if(!["hal.conversation","hal.domain-reasoning","hal.assessment-step","sal.review","sal.post-review"].includes(u.operation))continue;
    const key=JSON.stringify([u.operation.split(".")[0],u.modelIdentity,u.syntheticMock,u.adapterId]);
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key)!.push(u);
  }
  return [...groups.values()].map(list=>{
    const first=list[0]!,n=list.length;
    const completed=list.filter(u=>u.telemetry&&!u.telemetry.usagePartial&&u.telemetry.httpStatus!==null&&
      u.telemetry.httpStatus>=200&&u.telemetry.httpStatus<300).length;
    function total(key:"input"|"output"|"reasoning"|"uncachedInput"|"cacheRead"|"cacheWrite"){
      if(first.syntheticMock||list.some(u=>u.telemetry?.usagePartial||u.providerTokens[key]==null))return null;
      return list.reduce((sum,u)=>sum+u.providerTokens[key]!,0);
    }
    const input=total("input"),output=total("output");
    return {role:first.operation.startsWith("hal.")?"HAL":"SAL",model:first.modelIdentity,adapter:first.adapterId,mock:first.syntheticMock,
      n,completed,rate:first.syntheticMock||list.some(u=>u.telemetry?.httpStatus==null)?null:completed/n,
      input,output,reasoning:total("reasoning"),uncached:total("uncachedInput"),cacheRead:total("cacheRead"),cacheWrite:total("cacheWrite"),
      meanInput:input===null?null:input/n,meanOutput:output===null?null:output/n};
  });
}

export type LearningReview={mission:string;previous:string|null;action:"approve"|"reject"|"rollback";
  reviewer:string;reason:string;when:string;dataset:string;temperature:number;fit:number;test:number;
  before:number;after:number};
export const methods={
  scores:"Brier is mean squared error (p − y)². Log loss is the mean negative natural log of the probability assigned to the observed result. Lower is better. A certain wrong answer has infinite log loss. Each eligible prospective forecast counts once. Outcome verification provenance is retained; synthetic mock assessment forecasts are excluded from calibration.",
  classification:"Above 50% predicts positive. Below 50% predicts negative. A false positive is a positive prediction for a negative result. A false negative is the reverse. Correct predictions are true positives or true negatives. Accuracy divides correct predictions by all non-ties. Ties are excluded from accuracy and error rates. Coverage divides non-ties by all scored forecasts. False positive rate = FP / (FP + TN). False negative rate = FN / (FN + TP).",
  calibration:"Compare average forecast probability with the observed positive fraction in five equal-width bins. A boundary belongs to the higher bin and 100% belongs to the final bin. The absolute gap is weighted by bin count. Months are UTC prediction months. Small groups give unstable estimates.",
  monthly:"Group scored forecasts by UTC prediction month. Divide correct calls by non-ties for accuracy. Brier and log loss average all eligible forecasts including ties. Use the score worksheets to check individual rows. A trend can reflect changes in the mix of questions.",
  review:"Each target contributes its latest eligible forecast. Fit a temperature on the earliest 80% using whole percentages, with endpoints clipped to 0.5% and 99.5%. Choose T between 0.5 and 3 to minimize fit log loss. Adjust a rounded and clipped probability q using 1 / (1 + ((1 − q) / q)^(1/T)). Test on later targets only. Require at least 32 fit and 8 test targets, both classes in each, and all fit outcomes known before testing. Compare with untouched probabilities. Lower Brier and no higher log loss are required.",
  corrections:"Helpful revisions changed a wrong binary judgment to the later verified label. Harmful revisions did the reverse. Net equals helpful minus harmful. Only prior approved revisions with explicit target links qualify. A SAL disagreement alone cannot establish a correction.",
  reviewers:"Compare SAL’s independent label with the accepted HAL label. Agreement requires a supported match. A different label counts as disagreement, even if unsupported. Divide differences by agreements plus differences. Unpaired reviews lack a definitive comparison. Post-draft changes track wording separately. Agreement does not establish accuracy.",
  models:"HTTP completion counts recorded operations with a 2xx response and complete telemetry, divided by all recorded operations. Missing token counts and simulations show a dash. Cache reads reuse existing input. Cache writes store input for later. Missing status prevents a rate. Token means divide totals by operations. Reasoning may overlap output. Never add them. Operator forecasts cannot measure model accuracy.",
  integrations:"Count inclusions by consumer, reads and failures per integration. Read success divides allowed reads by allowed plus failed reads. Matched inclusions count items in successful HAL or SAL requests. Context units are estimates. Omitted entries were left out of the request. Inclusions and successful requests are evidence of participation only. They cannot establish an accuracy improvement."
};
export const capabilities=[
  {id:"statistical-calibration",label:"Calibration review",note:"Learning shows reliability bins and a reviewable held-out comparison when enough dated outcomes exist."},
  {id:"brier-score-monitoring",label:"Prediction scores",note:"Learning recomputes Brier and log loss for eligible forecasts from current outcome records."}
];

export function learningReport(store:MonolithStore,mission:string){
  const data=store.getWorkstationSource(mission);
  if(!data)throw Error("Unknown mission.");
  const {snapshot,usage,views}=data;
  const {rows,excluded}=eligibleRows(snapshot.ledger);
  const study=forecastStudy(rows),candidate=study.candidate;
  const dataset=hashCanonicalValue({method:"chronological-v1",mission,rows:study.rows,excluded});
  const history=store.learningHistory(mission),last=history.at(-1);
  const version=hashCanonicalValue({dataset,head:last?.id??null});
  const active=!!candidate&&last?.action==="approve"&&last.dataset===dataset&&last.temperature===candidate.temperature&&candidate.verdict==="improved";
  const stale=last?.action==="approve"&&!active;
  const display=active&&candidate?candidate.after:study.raw;
  const corrections=measureCorrections(snapshot);
  const assessmentCognition = store.engagements.currentEngagement(mission, "laboratory")?.cognitiveMode ?
    views.flatMap(({ run }) => {
      const decisions = store.engagements.listSteps(mission, run.runId).flatMap(step => step.cognitionDecision ? [step.cognitionDecision] : []);
      if (!decisions.length) return [];
      return [{ runId: run.runId, ...assessmentDecisionLearning(decisions, snapshot.ledger.filter(item => item.runId === run.runId)) }];
    }) : [];

  const comparisons=views.flatMap(({review,run,accepted,rejectedPost})=>{
    const post=accepted?.postReview??rejectedPost;
    if(!review&&!post)return [];
    return [{run:run.runId,status:review?.status??"unavailable",
      agreement:review?.status==="reviewed"?review.agreement:null,post:post?.status??null,
      changed:post?.status==="reviewed"&&post.original!==post.finalWording}];
  });
  const agrees=comparisons.filter(r=>r.agreement==="agrees").length;
  const differs=comparisons.filter(r=>r.agreement==="differs").length;
  const reviewers={agrees,differs,rate:ratio(differs,agrees+differs),unpaired:comparisons.length-agrees-differs,
    changed:comparisons.filter(r=>r.changed).length,post:comparisons.filter(r=>r.post==="reviewed").length};
  const models=modelMetrics(usage);
  const integrations=participation(data).components.filter(c=>c.hal+c.sal+c.chat+c.reads+c.failed+c.omitted>0)
    .map(({id,type,hal,sal,chat,reads,failed,successfulRequestUnits,omitted,units})=>({
      id,type,hal,sal,chat,reads,failed,successfulRequestUnits,omitted,units,success:ratio(reads,reads+failed)}));
  const utilities=store.utilityTotals(mission);
  const evidence=study.rows.map(({at,p,y,brier,logLoss})=>[new Date(at).toISOString().slice(0,7),p,y,brier,logLoss]);
  const {attribution,...effects}=corrections;
  const scoreSummary={...study.raw,excluded:excluded.length,distinctTargets:new Set(rows.map(r=>r.target)).size,
    brierSum:study.rows.reduce((sum,r)=>sum+r.brier,0),
    logLossSum:study.raw.logLoss==="infinity"?"infinity":study.rows.reduce((sum,r)=>sum+Number(r.logLoss),0)};
  const fit=new Set(candidate?.fitIds),test=new Map(candidate?.testIds.map((id,i)=>[id,candidate.adjusted[i]]));
  const audit=hashCanonicalValue({mission,snapshot:snapshot.snapshotId,version,comparisons,models,integrations,utilities,
    usage:usage.map(u=>u.usageId)});
  // Allowlisted data only. No raw records, analyst comments, labels tied to identities, or user-provided instructions.
  const packets:{topic:keyof typeof methods;pin:{digest:string};text:string}[]=[];
  function packet(topic:keyof typeof methods,totals:unknown,items:unknown[],columns:string){
    const size=20;
    for(let i=0;i<Math.max(items.length,1);i+=size){
      const page={method:methods[topic],totals,columns,offset:i,totalRows:items.length,rows:items.slice(i,i+size)};
      const text=JSON.stringify(page);
      packets.push({topic,pin:{digest:hashCanonicalValue({audit,topic,text})},text});
    }
  }
  packet("scores",scoreSummary,evidence,"UTC month, probability, observed 0/1, Brier, log loss");
  packet("classification",scoreSummary,evidence,"UTC month, probability, observed 0/1, Brier, log loss");
  packet("calibration",{gap:study.gap,bins:study.bins},evidence,"UTC month, probability, observed 0/1, Brier, log loss");
  packet("monthly",{months:study.trend.length},study.trend.map(t=>[t.period,t.n,t.tp+t.tn,t.n-t.ties,t.accuracy,t.brier,t.logLoss]),"UTC month, scored, correct, non-ties, accuracy, Brier, log loss");
  packet("review",candidate?{fit:candidate.fit,test:candidate.test,temperature:candidate.temperature,before:candidate.before,after:candidate.after,verdict:candidate.verdict,active}:null,
    study.rows.flatMap(r=>fit.has(r.id)||test.has(r.id)?[[fit.has(r.id)?"fit":"test",r.p,r.y,test.get(r.id)??null]]:[]),"partition, original probability, observed 0/1, adjusted test probability");
  packet("corrections",effects,attribution.map(a=>a.effect),"effect");
  packet("reviewers",reviewers,comparisons.map(({agreement,changed})=>[agreement,changed]),"agreement, wording changed");
  packet("models",{groups:models.length},models.map(({adapter,model,...counts})=>counts),"anonymous model and role groups in display order");
  packet("integrations",{groups:integrations.length},[...integrations.map(({id,type,...counts})=>counts),
    ...utilities.map(({agent,outcome,total})=>({
      agent:["hal","sal"].includes(agent)?agent:null,
      outcome:["ask","remember","session","revoked","requested","used","blocked"].includes(outcome)?outcome:null,total}))],"participation counts followed by local utility activity");
  return {version,snapshot:snapshot.snapshotId,dataset,study,display,excluded,active,stale,history,corrections,distinctTargets:scoreSummary.distinctTargets,
    reviewers,comparisons,models,integrations,utilities,packets,methods,assessmentCognition,frozen:store.replayOnly(mission)};
}
