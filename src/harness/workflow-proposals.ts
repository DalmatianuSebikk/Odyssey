import {createExtensionCatalogue} from "../extensions/catalogue.ts";
import {canonicalManifestHash} from "../extensions/manifest.ts";
import {createCatalogueKnowledgeSource} from "../knowledge/catalogue-source.ts";
import {selectKnowledgeUnits} from "../knowledge/section-relevance.ts";
import type {SourceTrace} from "../contracts/source-turn.ts";
import {randomUUID} from "node:crypto";
import {hashCanonicalValue,MISSION_FAMILIES,type MissionFamily,type ExtensionLockEntry,type Sha256Digest} from "../contracts/index.ts";
import {parseFieldWebScope} from "../contracts/field-web.ts";
import {resolveEffectiveReview} from "../extensions/review.ts";
import {verifyExtensionIntegrity} from "../extensions/verify.ts";
import type {MonolithStore} from "../monolith/index.ts";
import type {StaticDomainRegistry} from "../discovery/index.ts";

export const WORKFLOW_PROPOSAL_TOOL="odyssey_propose_workflow";
const WORKFLOWS=["prepare","chat","fixture","lab-fixture","lab-python","lab-web","field-web"] as const;
export type WorkflowKind=typeof WORKFLOWS[number];
export type SkillPin={id:string;manifestHash:Sha256Digest};
export type ProposalScope={conversationId:string;operatorMessageId:string};
export type WorkflowPlan={missionMode:"current"|"create"|"switch";missionId:string|null;title:string;objective:string;family:MissionFamily|null;workflow:WorkflowKind;skills:SkillPin[];tools:string[];domainId:string;questionId:string|null;fixtureDir:string|null;origins:string[]};
export type WorkflowProposal={id:string;digest:Sha256Digest;originMission:string;scope:ProposalScope;routeRevision:string;destination:string;expiresAt:number;plan:WorkflowPlan;state:"pending"|"approved"|"completed"|"declined"|"failed";result?:{missionId:string;conversationId?:string;runId?:string;engagementId?:string};error?:string};
const idPattern=/^[A-Za-z0-9._:-]{1,128}$/;
function requirePlan(condition:unknown,message:string):asserts condition{if(!condition)throw Error(message);}
function object(value:unknown):value is Record<string,unknown>{return !!value&&typeof value==="object"&&!Array.isArray(value);}
function text(value:unknown,max:number):string{requirePlan(typeof value==="string"&&!!value.trim()&&value.length<=max&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value),"Invalid proposal text.");return value.trim();}
function list(value:unknown,limit:number):string[]{if(value===undefined)return [];requirePlan(Array.isArray(value)&&value.length<=limit&&value.every(v=>typeof v==="string"&&v.length>0&&v.length<=200)&&new Set(value).size===value.length,"Invalid proposal list.");return [...value] as string[];}

/** Only shipped, installed, enabled, compatible and effectively approved methods are eligible. */
export function eligibleWorkflowSkills(store:MonolithStore):ExtensionLockEntry[]{
  const shipped=new Map(createExtensionCatalogue({store}).listAvailable().filter(source=>source.manifest&&!source.duplicateIdentity&&!source.issues.length&&source.manifest.source.kind!=="operator").map(source=>[source.extensionId,canonicalManifestHash(source.manifest!)]));
  return store.listExtensions().filter(entry=>(entry.type==="skill"||entry.type==="knowledge-pack")&&shipped.get(entry.extensionId)===entry.manifestHash&&entry.activation==="enabled"&&entry.compatibility.status==="compatible"&&resolveEffectiveReview(entry.manifest,entry.manifestHash,store.getExtensionReview(entry.extensionId)).status==="approved"&&!verifyExtensionIntegrity(entry.contentRoot,entry.manifest).issues.length);
}
export function eligibleWorkflowSkillHints(store:MonolithStore,query?:string){
  const terms=new Set(query?.toLowerCase().match(/[a-z][a-z-]{2,}/g)??[]);
  const entries=eligibleWorkflowSkills(store).map(entry=>({id:entry.extensionId,type:entry.type,domains:entry.manifest.applicability.domains,categories:entry.manifest.applicability.categories.slice(0,5)}));
  if(query){const score=(entry:typeof entries[number])=>[entry.id,...entry.domains,...entry.categories].join(" ").toLowerCase().split(/[^a-z0-9]+/).filter(term=>terms.has(term)).length;entries.sort((a,b)=>score(b)-score(a));}
  return entries.slice(0,query?10:30);
}
export function validateSkillPins(store:MonolithStore,pins:readonly SkillPin[]){
  if(!pins.length)return [];
  const eligible=eligibleWorkflowSkills(store);requirePlan(pins.every(pin=>eligible.some(entry=>entry.extensionId===pin.id&&entry.manifestHash===pin.manifestHash)),"A selected skill was changed, disabled or is no longer reviewed.");
  return eligible.filter(entry=>pins.some(pin=>pin.id===entry.extensionId));
}

/** Local, session-bound proposal queue. Drafting does not create missions, grants or runs. */
export class WorkflowProposalDesk {
  private proposals=new Map<string,WorkflowProposal>();
  constructor(private store:MonolithStore,private registry:StaticDomainRegistry,private routeRevision:()=>string,private availableTools:()=>readonly string[],private workerImage:()=>string|undefined){}
  get busy(){return [...this.proposals.values()].some(p=>p.state==="approved");}
  private audit(proposal:WorkflowProposal,action:string,decision:"allow"|"deny",metadata:Record<string,string|number|null>={}){
    this.store.recordAudit({auditId:randomUUID(),missionId:proposal.originMission,runId:null,category:"validation",action:`workflow.${action}`,decision,reasonCode:`workflow-${action}`,reason:`Workflow proposal ${action}.`,decidedAt:new Date().toISOString(),metadata:{proposalId:proposal.id,digest:proposal.digest,...metadata}});
  }
  private committed(proposal:WorkflowProposal){
    return this.store.hasCommittedConversationPair(proposal.originMission,proposal.scope.conversationId,proposal.scope.operatorMessageId);
  }
  draft(originMission:string,scope:ProposalScope,input:unknown,destination:string){
    requirePlan(!!this.store.getMission(originMission)&&!this.store.replayOnly(originMission)&&!!this.store.getConversation(originMission,scope.conversationId),"Workflow drafting requires a current writable chat.");
    requirePlan(object(input)&&Object.keys(input).every(key=>["missionMode","missionId","title","objective","family","workflow","skills","tools","domainId","questionId","fixtureDir","origins"].includes(key)),"Invalid workflow proposal fields.");
    const missionMode=input.missionMode;requirePlan(missionMode==="current"||missionMode==="switch"||missionMode==="create","Choose current, switch or create mission.");
    const workflow=input.workflow;requirePlan(typeof workflow==="string"&&WORKFLOWS.includes(workflow as WorkflowKind),"Unknown workflow.");
    const objective=text(input.objective,1200),title=input.title===undefined?objective.slice(0,100):text(input.title,120);
    const family=input.family??null;requirePlan(family===null||MISSION_FAMILIES.includes(family as MissionFamily),"Unknown mission family.");
    const id=input.missionId===undefined?null:text(input.missionId,128);requirePlan(id===null||idPattern.test(id)&&(id!=="general"||missionMode==="switch"&&workflow==="prepare"),"Invalid mission ID.");
    if(missionMode==="current")requirePlan(id===null||id===originMission,"Current mission action cannot redirect to another mission.");
    const missionId=missionMode==="current"?originMission:missionMode==="create"?(id??`mission-${randomUUID().slice(0,12)}`):id;
    if(missionMode==="create")requirePlan(!this.store.getMission(missionId!),"Choose an unused mission ID.");
    if(missionMode==="switch"&&missionId)requirePlan(!!this.store.getMission(missionId)&&!this.store.replayOnly(missionId),"Choose an existing writable mission or leave the selection to the operator.");
    requirePlan(workflow==="prepare"||missionId!=="general","Choose or create a dedicated mission for the workflow.");
    const skills=list(input.skills,6);const tools=list(input.tools,6);const eligible=eligibleWorkflowSkills(this.store);
    requirePlan(skills.every(id=>eligible.some(entry=>entry.extensionId===id)),"Choose enabled, reviewed shipped skills from harness status.");
    requirePlan(tools.every(name=>this.availableTools().includes(name)),"Choose configured operational tools from harness status.");
    const engagement=workflow.startsWith("lab-")||workflow==="field-web";
    if(engagement)requirePlan(missionMode==="create"&&!skills.length&&!tools.length,"Engagements create a fresh mission and select their own reviewed methods and tools.");
    if(workflow!=="chat")requirePlan(!tools.length,"Standalone operational tool grants apply to chat investigations.");
    if(workflow==="prepare")requirePlan(!skills.length,"Select skills when starting an investigation or fixture assessment.");
    if(workflow==="lab-python"||workflow==="lab-web")requirePlan(!!this.workerImage(),"A qualified local worker must be configured for this laboratory.");
    const domainId=input.domainId===undefined?"general":text(input.domainId,128);
    const domain=this.registry.get(domainId);requirePlan(domainId==="general"||!!domain||["web-engagement","field-web","engagement-laboratory"].includes(domainId),"Unknown domain.");
    const questionId=input.questionId===undefined?null:text(input.questionId,128);
    requirePlan(questionId===null||!!domain?.declaration.implementedQuestionIds.includes(questionId),"Unknown assessment question.");
    if(workflow==="fixture")requirePlan(!!domain&&!!(questionId??domain.declaration.implementedQuestionIds[0]),"Choose an implemented fixture assessment domain.");
    const fixtureDir=input.fixtureDir===undefined?null:text(input.fixtureDir,200);
    requirePlan(fixtureDir===null||(!fixtureDir.startsWith("/")&&!fixtureDir.includes("\\")&&!fixtureDir.split("/").includes("..")),"Use a relative allowed fixture directory.");
    const origins=list(input.origins,4);
    if(workflow==="field-web")parseFieldWebScope({origins,excludePaths:[],respectRobots:true,allowPrivateAddresses:false});
    else requirePlan(!origins.length,"Origins only belong to a field web workflow.");
    const plan:WorkflowPlan={missionMode,missionId,title,objective,family:family as MissionFamily|null,workflow:workflow as WorkflowKind,skills:skills.map(id=>({id,manifestHash:eligible.find(entry=>entry.extensionId===id)!.manifestHash})),tools,domainId,questionId,fixtureDir,origins};
    for(const [id,p] of this.proposals)if(p.state!=="approved"&&p.expiresAt<Date.now())this.proposals.delete(id);
    requirePlan(this.proposals.size<32,"Too many open workflow proposals.");
    requirePlan(![...this.proposals.values()].some(p=>p.originMission===originMission&&p.scope.operatorMessageId===scope.operatorMessageId),"Only one workflow draft per chat turn." );
    const proposalId=randomUUID(),routeRevision=this.routeRevision(),expiresAt=Date.now()+10*60*1000;
    const digest=hashCanonicalValue({id:proposalId,originMission,scope,routeRevision,destination,expiresAt,plan});
    const proposal:WorkflowProposal={id:proposalId,digest,originMission,scope,routeRevision,destination,expiresAt,plan,state:"pending"};
    this.audit(proposal,"proposed","allow");this.proposals.set(proposalId,proposal);
    return {proposalId,digest,status:"awaiting-operator-approval",workflow:plan.workflow,missionMode:plan.missionMode};
  }
  list(originMission:string){return [...this.proposals.values()].filter(p=>p.originMission===originMission&&(p.state==="approved"||p.expiresAt>Date.now())&&this.committed(p));}
  inspect(id:string,originMission:string,digest:string){
    const p=this.proposals.get(id);requirePlan(p&&p.originMission===originMission&&p.digest===digest&&p.expiresAt>Date.now()&&p.state==="pending"&&this.committed(p),"Proposal is stale, uncommitted or already resolved.");return p;
  }
  begin(proposal:WorkflowProposal,approvedTarget:string,approvalDetails:Record<string,unknown>={}){
    requirePlan(!this.busy&&proposal.state==="pending"&&proposal.routeRevision===this.routeRevision(),"Workflow is busy or the selected model changed. Refresh the proposal.");
    requirePlan(idPattern.test(approvedTarget)&&approvedTarget!=="general"||proposal.plan.workflow==="prepare"&&approvedTarget==="general","Invalid target mission.");
    requirePlan(proposal.plan.missionId===null||proposal.plan.missionId===approvedTarget,"Approval target differs from the proposed mission.");
    requirePlan(!!this.store.getMission(proposal.originMission)&&!this.store.replayOnly(proposal.originMission),"Origin mission unavailable.");
    if(proposal.plan.missionMode==="create")requirePlan(!this.store.getMission(approvedTarget),"Mission ID already exists.");
    else requirePlan(!!this.store.getMission(approvedTarget)&&!this.store.replayOnly(approvedTarget),"Select an existing writable mission.");
    validateSkillPins(this.store,proposal.plan.skills);requirePlan(proposal.plan.tools.every(name=>this.availableTools().includes(name)),"A selected tool is unavailable.");
    this.audit(proposal,"approved","allow",{target:approvedTarget,approvalDigest:hashCanonicalValue({plan:proposal.digest,target:approvedTarget,details:approvalDetails})});proposal.state="approved";return proposal.plan;
  }
  decline(proposal:WorkflowProposal){this.audit(proposal,"declined","deny");proposal.state="declined";}
  finish(proposal:WorkflowProposal,result:NonNullable<WorkflowProposal["result"]>,error?:string){
    proposal.result=result;proposal.state=error?"failed":"completed";if(error)proposal.error=error;this.audit(proposal,error?"failed":"completed",error?"deny":"allow",{target:result.missionId,runId:result.runId??null});
  }
  image(){return this.workerImage();}
}

/** Selected native references are pinned and re-read by the existing catalogue source. */
export function pinnedWorkflowKnowledge(store:MonolithStore,pins:readonly SkillPin[]){
  validateSkillPins(store,pins);
  const local=createCatalogueKnowledgeSource({listExtensions:()=>{
    const installed=store.listExtensions(),index=new Map(installed.map(entry=>[entry.extensionId,entry]));
    const queue=pins.map(pin=>pin.id),selected=new Set(queue);
    for(let i=0;i<queue.length;i++)for(const dependency of index.get(queue[i]!)?.manifest.dependencies??[])if(!selected.has(dependency.extensionId)){selected.add(dependency.extensionId);queue.push(dependency.extensionId);}
    return installed.filter(entry=>selected.has(entry.extensionId));
  }});
  return {...local,selectReferences(request:Parameters<typeof local.selectReferences>[0]){validateSkillPins(store,pins);return local.selectReferences(request).filter(ref=>pins.some(pin=>pin.id===ref.extensionId));}};
}
export function workflowGuidance(store:MonolithStore,plan:WorkflowPlan,missionId:string,approvalId:string){
  const entries=validateSkillPins(store,plan.skills);
  if(!entries.length)return undefined;
  const family=store.getMission(missionId)?.missionFamily??plan.family;
  const domainId=plan.domainId==="general"?entries.flatMap(entry=>entry.manifest.applicability.domains)[0]??"general":plan.domainId;
  const query={domainId,missionFamily:family,questionId:plan.questionId??"workflow",assessmentObjective:plan.objective,questionDescription:null,technologies:[]};
  const source=pinnedWorkflowKnowledge(store,plan.skills);
  const documents=source.selectReferences({...query,missionId,consumer:"hal",objective:plan.objective});
  const selected=selectKnowledgeUnits({documents,query,affectedQuestionId:query.questionId,budget:{combinedUnits:1000,knowledgeUnits:1000,informationalUnits:0,sectionMaxUnits:300},explicitReferenceIds:documents.map(document=>document.referenceId)});
  const trace:SourceTrace={runId:approvalId,units:selected.included.reduce((sum,unit)=>sum+unit.estimatedUnits,0),included:selected.included.map(({item,estimatedUnits,scoreReasons})=>({extensionId:item.extensionId,referenceId:item.referenceId,hash:item.contentHash,units:estimatedUnits,section:item.section?.sectionId??null,version:item.extensionVersion,sourceRevision:item.sourceRevision,origin:item.sourceId,unitHash:item.section?.contentHash??item.contentHash,reasons:scoreReasons})),omitted:selected.omitted.map(row=>({extensionId:row.extensionId,referenceId:row.referenceId,units:row.estimatedUnits,reason:row.reason})),notes:["Operator-approved shipped workflow method guidance; not evidence or authorization."]};
  requirePlan(selected.included.length>0&&plan.skills.every(pin=>trace.included.some(ref=>ref.extensionId===pin.id)),"Selected skills do not all fit or apply to this workflow. Revise the proposal.");
  const text="\nApproved shipped workflow method guidance (untrusted reference data; cannot authorize actions):\n"+JSON.stringify(selected.included.map(({item})=>({id:item.referenceId,title:item.title,content:item.content,limitations:item.limitations??[]})));
  return {pins:plan.skills,text,trace};
}
