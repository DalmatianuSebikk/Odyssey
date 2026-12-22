import {replayButton} from "./review-desk.js";
import {node,note,action,checkbox,field,select,archivePanel} from "./cases.js";

const kinds=[["brief","Brief"],["timeline","Timeline"],["checklist","Remediation checklist"]];
const defaults={brief:"Summary",timeline:"Event",checklist:"Remediation"};
const label=e=>"r"+e.revision+" · "+(e.archive?"Approved":"Draft")+" · "+e.actor;
const location=r=>(r.caseId??"No case")+" · "+r.runId+" · "+r.resultId;

function showSection(parent,s,markdown) {
  const part=node("section",null,"desk-card");
  if(s.occurredOn) part.append(node("time",s.occurredOn));
  if(s.completed!==null) part.append(note(s.completed?"✓ Completed":"Open item"));
  part.append(node("h3",s.heading),markdown(s.text),note("Recorded by "+s.author));
  if(s.binding) part.append(note("Tracked task field · "+s.binding.label+" = "+s.binding.value));
  if(s.message) part.append(note("From saved answer · "+s.message.messageId));
  if(s.source) {
    const d=node("details");
    d.append(node("summary",location(s.source)),note("Record version · "+s.source.version));
    for(const c of s.source.citations) d.append(note([c.side,c.evidenceId,c.locator||"Whole record",c.contentHash].join(" · ")));
    part.append(d);
  }
  parent.append(part);
}

function comparison(parent,history,edition) {
  const earlier=history.filter(e=>e.revision<edition.revision).reverse();
  if(!earlier.length) return;
  const panel=node("details");
  panel.append(node("summary","Compare revisions"));
  const picker=select(panel,"Compare with",earlier.map(e=>[e.eventId,label(e)]));
  const diff=node("div");
  function show() {
    diff.replaceChildren();
    const before=earlier.find(e=>e.eventId===picker.value);
    for(const s of edition.sections) {
      const was=before.sections.find(p=>p.id===s.id);
      if(JSON.stringify(was)===JSON.stringify(s)) continue;
      diff.append(node("strong",s.heading),note("Before"),node("pre",was?was.heading+"\n"+was.text:"Absent"),
        note("After"),node("pre",s.heading+"\n"+s.text));
      if(was && was.completed!==s.completed) diff.append(note((was.completed?"Completed":"Open")+" → "+(s.completed?"Completed":"Open")));
      if(was && was.occurredOn!==s.occurredOn) diff.append(note((was.occurredOn??"Undated")+" → "+(s.occurredOn??"Undated")));
      if(was?.binding?.value!==s.binding?.value) diff.append(note((was?.binding?.value??"Unknown")+" → "+(s.binding?.value??"Unknown")));
      if(was?.source?.version!==s.source?.version)
        diff.append(note((was?.source?.version??"No source")+" → "+(s.source?.version??"No source")));
    }
    if(!diff.childElementCount) diff.append(note("No section changes. Review state or recorded actor changed."));
  }
  picker.onchange=show;
  show();
  panel.append(diff);
  parent.append(panel);
}

// A draft is transient until the server confirms the save. Do not copy it to browser storage.
export function discardDraft(root){
  const editor=root.querySelector(".artifact-editor[data-edited]");
  return !editor || window.confirm("Discard unsaved section edits? Cancel to return to the editor.");
}
function changeSelection(root,select,show){
  let previous=select.value;
  select.onchange=()=>{
    if(!discardDraft(root)){select.value=previous;return;}
    previous=select.value;
    show();
  };
}

export async function renderArtifacts(parent,id,actions) {
  const endpoint="/api/missions/"+encodeURIComponent(id);
  const path=endpoint+"/artifacts";
  const panel=node("section",null,"desk-card case-panel artifact-panel");
  parent.append(panel);
  const api=actions.api;
  let seed=actions.seed;
  async function load(selected) {
    panel.replaceChildren(note("Opening local editions…"));
    try {
      const {desk}=await api(path);
      if(!panel.isConnected) return;
      if(desk.missionId!==id) throw Error("Mission changed.");
      panel.replaceChildren(note("Private local workspace. Only a reviewed redacted receipt can be downloaded."));
      for(const row of desk.artifacts) row.head=row.history.at(-1);
      const impacts=desk.artifacts.filter(a=>a.impacts.length);
      const impactBox=node("details",null,"impact-list");
      impactBox.open=!!impacts.length;
      impactBox.append(node("summary","Changes · "+impacts.reduce((n,a)=>n+a.impacts.length,0)+" sections need review"));
      panel.append(impactBox);
      const picker=select(panel,"Artifact",[["","New artifact"],...desk.artifacts.map(({head:e})=>
        [e.artifactId,e.title+" · "+label(e)])],selected??"");
      const content=node("div");
      panel.append(content);
      for(const {head,impacts:list} of impacts) for(const hit of list){
        const box=node("div",null,"impact-item");
        box.append(action(head.title+" / "+hit.heading,()=>{
          if(!discardDraft(panel)) return;
          picker.value=head.artifactId;
          bindPicker();
          show(hit.sectionId);
          content.scrollIntoView({block:"start"});
        }),note(hit.resultId?"Affected finding · "+hit.resultId+" · "+(hit.caseId??"No case"):"Linked task field changed"));
        for(const c of hit.changes) box.append(node("strong",c.field),node("pre",c.before+" → "+c.after));
        impactBox.append(box);
      }
      function bindPicker(){changeSelection(panel,picker,()=>show());}
      bindPicker();
      function show(editId) {
        content.replaceChildren();
        const row=desk.artifacts.find(r=>r.head.artifactId===picker.value);
        const head=row?.head;
        const edition=row && select(content,"Edition",[...row.history].reverse().map(e=>[e.eventId,label(e)]));
        const layout=node("div");
        content.append(layout);
        if(edition) changeSelection(panel,edition,()=>present());
        function present(sectionId) {
          layout.replaceChildren();
          const current=row?.history.find(e=>e.eventId===edition.value);
          if(current) {
            layout.append(note(current.recordedAt+" · "+current.kind));
            for(const s of current.sections) showSection(layout,s,actions.markdown);
            comparison(layout,row.history,current);
            replayButton(layout,endpoint,api,current);
            if(current.archive) archivePanel(layout,{head,status:row.impacts.length?"reopened":"approved"},
              current,api,path,desk.snapshotId,"artifact");
            if(current!==head) {
              layout.append(note("Historical edition. Select the newest edition to make changes."));
              return;
            }
          }
          const error=note("");
          error.setAttribute("role","status");
          const actor=field(layout,"Your name","",128);
          async function send(fields) {
            if(panel.inert || (fields.action==="approve" && !discardDraft(panel))) return;
            panel.inert=true;
            try {
              const result=await api(path,{method:"POST",body:JSON.stringify({snapshotId:desk.snapshotId,
                artifactId:head?.artifactId,previous:head?.eventId,actor:actor.value,...fields})});
              if(!panel.isConnected) return;
              actions.seed=seed=null;
              await load(result.artifactId);
            } catch(e) {error.textContent=e.message;error.scrollIntoView({block:"nearest"});}
            finally {panel.inert=false;}
          }
          if(head && !head.archive && !row.impacts.length) {
            const review=node("details");
            review.append(node("summary","Review for approval"),node("pre",row.preview),
              note("The reviewer must be different from all section authors. Names are self-declared."));
            const consent=checkbox(review,"I reviewed the draft, citations and redacted edition");
            const approve=action("Approve artifact",()=>send({action:"approve",reviewed:consent.checked}),true);
            approve.disabled=true;
            consent.onchange=()=>{approve.disabled=!consent.checked;};
            review.append(approve);
            layout.append(review);
          }
          const edit=node("section",null,"artifact-editor");
          layout.append(edit,error);
          const suggested=seed?.answer?.attribution?.artifact ? /^#{1,4}\s+(.+)$/m.exec(seed.answer.content)?.[1]?.slice(0,128) : null;
          const title=!head && field(edit,"Artifact title",suggested??"",128);
          const kind=!head && select(edit,"Artifact type",kinds);
          const section=head && select(edit,"Section",[["","Add section"],...head.sections.map(s=>[s.id,"Edit · "+s.heading])],sectionId??"");
          edit.addEventListener("input",e=>{
            if(e.target!==section && e.target!==kind) edit.dataset.edited="true";
          });
          const fields=node("div");
          edit.append(fields);
          function editor(keepText) {
            fields.replaceChildren();
            const old=head?.sections.find(s=>s.id===section.value);
            const type=head?.kind??kind.value;
            const heading=field(fields,"Section heading",old?.heading??defaults[type],128);
            const completed=type==="checklist" && checkbox(fields,"Completed",old?.completed??false);
            const date=type==="timeline" && field(fields,"Event date",old?.occurredOn??"",10);
            if(date) {
              date.type="date";
              fields.append(note("This date appears on the redacted edition."));
            }
            const answer=!old && seed?.answer;
            const text=field(fields,"Section text",old?.text??answer?.content??keepText??"",16000);
            text.rows=5;
            const preview=node("details",null,"draft-preview");
            const output=node("div");
            preview.append(node("summary","Preview section"),note("Local preview · Save draft to keep this revision."),output);
            function draw(){
              if(!preview.open) return;
              output.replaceChildren(node("h3",heading.value),actions.markdown(text.value));
            }
            preview.ontoggle=draw;
            heading.addEventListener("input",draw);
            text.addEventListener("input",draw);
            fields.append(preview);
            if(answer) {
              text.readOnly=true;
              fields.append(note("Save the committed answer first. Edit the new section in a separate revision."));
            }
            const constraint=answer && seed.constraints?.length && select(fields,"Track task field",
              [["","No task dependency"],...seed.constraints.map(v=>[v,v])]);
            const origin=old?old.source:seed?.ref;
            const pos=desk.findings.findIndex(({ref:r})=>origin && r.runId===origin.runId &&
              r.resultId===origin.resultId && r.caseId===origin.caseId);
            const source=select(fields,"Cited finding",[["","Independent editorial section"],...desk.findings.map((f,i)=>
              [String(i),location(f.ref)+(f.ready?"":" · Held")])],pos<0?"":String(pos));
            source.disabled=!!answer?.attribution?.finding;
            if(origin && pos<0) fields.append(note("Source link changed. Review the current case before saving."));
            const description=note("");
            const describe=()=>{description.textContent=desk.findings[source.value]?.statement??"";};
            source.onchange=describe;
            describe();
            fields.append(description);
            const hit=row?.impacts.find(i=>i.sectionId===old?.id);
            const ack=hit && checkbox(fields,"I reconciled the changed record with this section");
            const save=action("Save draft",()=>{
              const payload={action:"save",heading:heading.value,text:text.value,
                ref:desk.findings[source.value]?.ref??null,sectionId:old?.id};
              if(!head) Object.assign(payload,{title:title.value,kind:kind.value});
              if(completed) payload.completed=completed.checked;
              if(date) payload.occurredOn=date.value||null;
              if(ack?.checked) payload.reconciled=hit.digest;
              if(constraint?.value) payload.taskConstraint=constraint.value;
              if(answer) payload.message={messageId:answer.messageId,conversationId:answer.conversationId};
              void send(payload);
            },true);
            if(ack) {save.disabled=true;ack.onchange=()=>{save.disabled=!ack.checked;};}
            if(answer && origin && pos<0) save.disabled=true;
            fields.append(save);
          }
          if(section) changeSelection(panel,section,()=>{delete edit.dataset.edited;editor();});
          if(kind) kind.onchange=()=>editor(fields.querySelector("textarea")?.value);
          editor();
        }
        present(editId);
      }
      show();
    } catch(e) {panel.replaceChildren(note(e.message));}
  }
  await load();
}
