import { assignment } from "../contracts/active-constraints.ts";
import { contextView, type WorkingCheckpoint } from "../contracts/working-context.ts";
import type { FieldBinding } from "../contracts/work-products.ts";
import { randomUUID } from "node:crypto";
import { hashCanonicalValue } from "../contracts/index.ts";
import type { ArtifactEdition, ArtifactSection, SectionSource } from "../contracts/work-products.ts";
import { summaryPdf } from "../views/summary-pdf.ts";
import { lookup, requireWork, type FindingIndex } from "./finding-focus.ts";

function text(v:unknown,limit:number) {
  requireWork(typeof v==="string" && v.trim() && v.length<=limit && !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(v),
    "Fill in each field within its length limit.");
  return v.trim();
}
function changes(old:SectionSource,index:FindingIndex) {
  const now=lookup(index,old)?.source;
  if (!now) return [{field:"Record",before:old.resultId,after:"Link unavailable or case selection required"}];
  const fields=new Set([...Object.keys(old.values),...Object.keys(now.values)]);
  const diff=[...fields].filter(k=>old.values[k]!==now.values[k]).map(field=>({
    field,before:old.values[field]??"Unknown",after:now.values[field]??"Unknown"}));
  if(!diff.length && now.version!==old.version) diff.push({field:"Review or evidence version",before:old.version,after:now.version});
  if(now.blocked) diff.push({field:"Approval required",before:old.blocked?"Held":"Available",after:"Check case and evidence"});
  return diff;
}

// Redacted exports come exclusively from a closed vocabulary. Authored content
// and private dependency snapshots remain in the local edition.
export function receipt(kind:ArtifactEdition["kind"],revision:number,sections:ArtifactSection[]) {
  const names={brief:"Brief",timeline:"Timeline",checklist:"Remediation checklist"};
  return ["# Reviewed "+names[kind]+" - revision "+revision,"Redacted local edition",
    "Private text and record identifiers omitted.","",...sections.map((s,i)=>{
      const refs=s.source?.citations??[];
      const prefix=kind==="checklist"?(s.completed?"[x] ":"[ ] "):kind==="timeline"?(s.occurredOn??"Undated")+" ":"";
      return prefix+"Section "+(i+1)+" - "+(s.source?
        refs.filter(c=>c.side==="support").length+" support, "+refs.filter(c=>c.side==="contradiction").length+
          " disputed. "+(s.source.values.classification??""):"Editorial note");
    })].join("\n");
}

// Only an explicitly chosen, unambiguous field in the answer's own active
// task can affect a section. Unrelated chat turns cannot invalidate a draft.
export function taskFields(read:(id:string)=>WorkingCheckpoint|null) {
  const versions=new Map<string,number>();
  const cache=new Map<string,WorkingCheckpoint|null>();
  function find(id:string,query:{key:string}|{text:string}):FieldBinding|null {
    if(!cache.has(id)) cache.set(id,read(id));
    const cp=cache.get(id);
    versions.set(id,cp?.through??0);
    if(!cp?.task) return null;
    const constraints=contextView(cp).effectiveConstraints??cp.task.constraints;
    const fields=constraints.map(assignment);
    const field="key" in query?fields.find(f=>f?.key===query.key):fields[constraints.indexOf(query.text)];
    if(!field || fields.filter(f=>f?.key===field.key).length!==1) return null;
    return {conversationId:id,key:field.key,label:field.label,value:field.value,objective:hashCanonicalValue(cp.task.objective)};
  }
  return {find,versions};
}
type Fields=ReturnType<typeof taskFields>;

export function projectArtifacts(events:ArtifactEdition[],index:FindingIndex,fields:Fields) {
  const groups=new Map<string,ArtifactEdition[]>();
  for (const e of events) {
    const history=groups.get(e.artifactId)??[];
    history.push(e);
    groups.set(e.artifactId,history);
  }
  return [...groups.values()].map(history=>{
    const head=history.at(-1)!;
    const impacts=head.sections.flatMap(section=>{
      const delta=section.source?changes(section.source,index):[];
      const old=section.binding;
      if(old) {
        const current=fields.find(old.conversationId,old);
        if(!current || current.objective!==old.objective || current.value!==old.value)
          delta.push({field:old.label,before:old.value,after:!current?"Unavailable or ambiguous":
            current.objective!==old.objective?"Task replaced":current.value});
      }
      return delta.length?[{sectionId:section.id,heading:section.heading,resultId:section.source?.resultId??null,
        caseId:section.source?.caseId??null,changes:delta,digest:hashCanonicalValue([section.id,delta])}]:[];
    });
    return {head,history,impacts,preview:receipt(head.kind,head.revision+1,head.sections)};
  });
}
export function nextArtifact(missionId:string,at:string,index:FindingIndex,events:ArtifactEdition[],
  input:Record<string,unknown>,message:ArtifactSection["message"],fields:Fields):ArtifactEdition {
  const {action,artifactId,previous,sectionId}=input;
  const row=projectArtifacts(events,index,fields).find(r=>r.head.artifactId===artifactId);
  const old=row?.head;
  requireWork((old && old.eventId===previous) || (artifactId===undefined && previous===undefined && action==="save"),
    "Edition changed. Reopen the current draft.");
  const actor=text(input.actor,128), kind=old?.kind??input.kind, title=old?.title??text(input.title,160);
  requireWork(kind==="brief" || kind==="timeline" || kind==="checklist","Choose an artifact type.");
  const revision=(old?.revision??0)+1;
  const sections=[...old?.sections??[]];
  let archive=null;
  if(action==="approve"){
    requireWork(row && old?.action==="save" && !row.impacts.length && input.reviewed===true &&
      Object.keys(input).every(k=>["snapshotId","action","artifactId","previous","actor","reviewed"].includes(k)),
      "Review the current draft and resolve changed records first.");
    const normalize=(v:string)=>v.normalize("NFKC").toLowerCase();
    requireWork(!sections.some(s=>normalize(s.author)===normalize(actor)),"Choose a reviewer independent of every section author.");
    const markdown=receipt(kind,revision,sections);
    archive={markdown,pdf:summaryPdf(markdown)};
  } else {
    requireWork(action==="save" && Object.keys(input).every(k=>["snapshotId","action","actor","artifactId","previous",
      "heading","text","ref","sectionId","message","taskConstraint","reconciled",
      ...(kind==="timeline"?["occurredOn"]:kind==="checklist"?["completed"]:[]),...(old?[]:["title","kind"])].includes(k)),"Unknown edit.");
    const pos=sections.findIndex(s=>s.id===sectionId);
    requireWork(sectionId===undefined?sections.length<32:pos>=0,"Select a current section or stay within 32 sections.");
    const source=lookup(index,input.ref)?.source??null;
    requireWork(input.ref===null || source,"Verify the finding and case selection.");
    const prior=sections[pos];
    requireWork(!prior || !message,"Append saved answers as new sections.");
    requireWork(!prior?.source || source,"A cited section must retain its evidence link.");
    const impact=row?.impacts.find(hit=>hit.sectionId===prior?.id);
    requireWork(!impact || input.reconciled===impact.digest,"Review the current before and after values before saving.");
    let binding:FieldBinding|null=null;
    if(input.taskConstraint!==undefined) {
      requireWork(!prior && message && typeof input.taskConstraint==="string","Select a task field on the saved answer.");
      binding=fields.find(message.conversationId,{text:input.taskConstraint});
      requireWork(binding,"Task field unavailable or ambiguous. Review the current task.");
    } else if(prior?.binding) {
      binding=fields.find(prior.binding.conversationId,prior.binding);
      requireWork(binding && binding.objective===prior.binding.objective,"The task was replaced. Start a new draft.");
    }
    if (prior?.source && (source?.version!==prior.source.version || prior.source.blocked))
      requireWork(source && !source.blocked,"Review and refresh the linked record before revising this section.");
    const completed=kind==="checklist"?(input.completed===undefined?prior?.completed??false:input.completed):null;
    const occurredOn=kind==="timeline"?(input.occurredOn===undefined?prior?.occurredOn??null:input.occurredOn):null;
    requireWork((kind!=="checklist" && completed===null) || typeof completed==="boolean","Choose a checklist state.");
    requireWork(occurredOn===null || (typeof occurredOn==="string" && /^\d{4}-\d{2}-\d{2}$/.test(occurredOn) &&
      Number.isFinite(Date.parse(occurredOn)) && new Date(occurredOn).toISOString().slice(0,10)===occurredOn),
      "Choose a valid timeline date.");
    const section={completed,occurredOn,binding,id:prior?.id??randomUUID(),heading:text(input.heading,160),text:text(input.text,16000),
      author:actor,source,message:message??prior?.message??null};
    if(prior) sections[pos]=section;
    else sections.push(section);
    if(kind==="timeline") sections.sort((a,b)=>(a.occurredOn??"~")<(b.occurredOn??"~")?-1:
      (a.occurredOn??"~")>(b.occurredOn??"~")?1:0);
  }
  const body:Omit<ArtifactEdition,"eventId">={missionId,artifactId:old?.artifactId??randomUUID(),revision,
    previous:old?.eventId??null,recordedAt:at,title,kind,action,actor,sections,archive};
  return {...body,eventId:hashCanonicalValue(body)};
}
