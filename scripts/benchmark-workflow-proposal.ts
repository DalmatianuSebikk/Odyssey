import {writeFileSync} from "node:fs";
import {ConnectionDesk} from "../src/cli/connections.ts";
import {MonolithStore} from "../src/monolith/index.ts";
import {createDefaultDomainRegistry} from "../src/discovery/index.ts";
import {OdysseyHarness} from "../src/harness/index.ts";
import {OperationalTools} from "../src/mcp/operational-tools.ts";
import {WorkflowProposalDesk} from "../src/harness/workflow-proposals.ts";
import {createExtensionCatalogue} from "../src/extensions/catalogue.ts";
import {buildEffectiveProviderSnapshot} from "../src/hal/index.ts";
import {buildPolicyAndRuntime} from "../src/cli/main.ts";
import {workflowProposalRequest} from "../src/web/workflow-proposal.ts";
import {contextOptions,resolveFixtureDirectory,type WebDeps,type WebMissionOptions,type WebRequest} from "../src/web/api.ts";

const [confirmation,connectionFile,output]=process.argv.slice(2);
if(confirmation!=="--live-synthetic"||!connectionFile||!output)throw Error("Usage: benchmark-workflow-proposal.ts --live-synthetic <existing connection database> <result path>");
const connections=new ConnectionDesk({file:connectionFile,locked:false,env:process.env,hosts:["api.z.ai"]});
const store=new MonolithStore({dbPath:":memory:"});
try{
  const connectionState=connections.state();
  const connection=connectionState.connections.find(row=>row.profile==="zai-coding"&&row.source==="vault")??connectionState.connections.find(row=>row.profile==="zai-coding"&&row.ready);
  if(!connection)throw Error("No configured Z.AI Coding Plan connection.");
  await connections.change({action:"apply",revision:connectionState.revision,confirm:true,route:{hal:connection.id,model:"glm-5.4",effort:"low",sal:"off",salModel:"",salEffort:"default"}});
  const binding=connections.resolve().hal!;const profile={...binding.profile,extraBody:{...binding.profile.extraBody,temperature:0.1,max_tokens:2048}};
  const registry=createDefaultDomainRegistry();const missionId="synthetic-proposal-origin",now=new Date().toISOString();
  store.createMission({missionId,title:"Synthetic benchmark",objective:"Approval workflow qualification",createdAt:now,updatedAt:now});
  const catalogue=createExtensionCatalogue({store});
  for(const id of ["skill.trailofbits-fp-check","skill.owasp-security-terminology"]){if(!catalogue.install(id).ok||!catalogue.enable(id).ok)throw Error("Could not load the reviewed synthetic benchmark skills.");}
  const tools=["odyssey_verify_detection"];
  const proposals=new WorkflowProposalDesk(store,registry,()=>connections.state().revision,()=>tools,()=>undefined);
  const ops=new OperationalTools(store,{online:false,proposals});
  const runtimeFor=(target:string,options:WebMissionOptions,proposal=false)=>{
    const selected=proposal?ops:new OperationalTools(store,{online:false,approvedToolNames:options.workflowToolNames??[]});
    const runtime=buildPolicyAndRuntime({missionId:target,store,allowedFixtureRoots:[],operations:selected,selection:{mode:"provider",config:null,configPath:null,profile,snapshot:buildEffectiveProviderSnapshot(profile),allowedProviderHosts:[binding.host]},bindings:{hal:{...binding,profile},sal:null}});
    return {harness:new OdysseyHarness({store,supervisor:runtime.supervisor,halRuntime:runtime.halRuntime!,operationalStatus:runtime.operationalStatus,registry})};
  };
  const initial=runtimeFor(missionId,{limits:null,sal:false},true);
  const draft=await initial.harness.chat({missionId,message:"/plan Create a blue-teaming mission for a synthetic detection investigation named Detection workflow demo. Choose an appropriate reviewed false-positive/validation skill from available skills and odyssey_verify_detection. Propose a chat investigation whose objective includes these exact expected/observed cases A true/true, B false/true, C true/false, D false/false. The kickoff should verify the confusion counts and missed labels. Prepare the proposal for my approval."});
  const pending=proposals.list(missionId).find(p=>p.state==="pending");
  const before=store.listMissions().map(m=>m.missionId);
  const report:Record<string,unknown>={model:profile.model,synthetic:true,draftOk:draft.ok,draftError:draft.errorMessage,draftUsage:draft.result?.providerUsage??null,draftRequests:draft.result?.telemetry?.requestCount??null,proposal:pending??null,missionsBeforeApproval:before,initialReceiptCount:store.listAudit(missionId).filter(x=>x.action==="chat.operational-result").length};
  const save=()=>writeFileSync(output!,JSON.stringify(report,null,2)+"\n");save();
  if(!pending||!draft.ok||pending.plan.missionMode!=="create"||pending.plan.workflow!=="chat"||!pending.plan.tools.includes("odyssey_verify_detection"))throw Error("Model did not produce the expected committed synthetic proposal.");
  const deps={store,registry,workflowDesk:proposals,settingsStore:{load:()=>({limits:null,defaultSal:false})},openMission:(target:string,options:WebMissionOptions)=>runtimeFor(target,options)} as unknown as WebDeps;
  const approval={id:pending.id,digest:pending.digest,originMission:missionId,approve:true,confirm:true};
  const request:WebRequest={method:"POST",path:"/api/workflow-proposals",query:{},headers:{host:"127.0.0.1:1234",origin:"http://127.0.0.1:1234","content-type":"application/json"},body:JSON.stringify(approval)};
  const result=await workflowProposalRequest(request,deps,approval,contextOptions,resolveFixtureDirectory,false);
  const target=pending.result?.missionId;const conversationId=pending.result?.conversationId;
  report.approvalStatus=result.status;report.approvedResult=pending.result??null;report.proposalState=pending.state;report.error=pending.error??null;
  if(target){report.missionsAfterApproval=store.listMissions().map(m=>m.missionId);report.kickoffReceipts=store.listAudit(target).filter(x=>x.action==="chat.operational-result").map(x=>x.metadata);report.kickoffUsage=store.listUsage(target).map(row=>({operation:row.operation,providerTokens:row.providerTokens,context:row.conversationLayers?.sources}));if(conversationId)report.answer=store.listConversationMessages(target,conversationId).at(-1)?.content??null;}
  save();console.log(JSON.stringify({draftOk:draft.ok,approvalStatus:result.status,proposalState:pending.state,skills:pending.plan.skills.map(s=>s.id),tools:pending.plan.tools,receiptCount:Array.isArray(report.kickoffReceipts)?report.kickoffReceipts.length:0}));
}finally{store.close();connections.close();}
