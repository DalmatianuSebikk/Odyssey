import {MISSION_FAMILIES} from "../contracts/index.ts";
import {workflowGuidance,validateSkillPins,type WorkflowProposal} from "../harness/workflow-proposals.ts";
import type {WebDeps,WebRequest,WebMissionOptions,WebSettings} from "./api.ts";

function reply(status:number,body:object){return {status,body};}
function fail(status:number,message:string){return reply(status,{ok:false,error:message});}
const text=(value:unknown,max:number)=>typeof value==="string"&&value.trim().length>0&&value.length<=max&&!/[\x00-\x1f\x7f]/.test(value)?value.trim():null;

export interface WorkflowStreamKickoff {
  readonly proposal: WorkflowProposal;
  readonly missionId: string;
  readonly message: string;
  readonly tools: readonly string[];
  readonly guidance?: ReturnType<typeof workflowGuidance>;
  readonly result: NonNullable<WorkflowProposal["result"]>;
}

/** Operator approval is a browser-local action, separate from the model's tool call. Field surveys do not come
 * through here: the operator names their origins in the Start panel or the CLI (ADR 0086). */
export async function workflowProposalRequest(request:WebRequest,deps:WebDeps,body:Record<string,unknown>,contextOptions:(settings:WebSettings)=>Pick<WebMissionOptions,"limits"|"contextConfiguration"|"providerContextWindowTokens">,resolveFixtureDirectory:(directory:string,roots:readonly string[])=>string|null,generating:boolean,registerKickoff?:(kickoff:WorkflowStreamKickoff)=>string){
  const desk=deps.workflowDesk;if(!desk)return fail(503,"Workflow proposals are unavailable in this workstation.");
  if(request.method==="GET"){
    const mission=request.query.mission;if(!mission||!deps.store.getMission(mission))return fail(404,"Select a current mission.");
    return reply(200,{ok:true,proposals:desk.list(mission),missions:deps.store.listMissions().filter(m=>!deps.store.replayOnly(m.missionId)).map(m=>({id:m.missionId,title:m.title}))});
  }
  if(request.method!=="POST")return fail(405,"Choose a supported action.");
  if(request.headers.origin!==`http://${(request.headers.host??"").trim().toLowerCase()}`||body.confirm!==true||typeof body.approve!=="boolean"||!Object.keys(body).every(key=>["id","digest","originMission","approve","confirm","targetMissionId","fixtureDir","operator","localModel","streamInUi"].includes(key)))return fail(403,"Explicit same-origin operator confirmation is required.");
  let proposal:WorkflowProposal;
  try{proposal=desk.inspect(String(body.id??""),String(body.originMission??""),String(body.digest??""));}catch(error){return fail(409,error instanceof Error?error.message:"Proposal is stale.");}
  if(!body.approve){desk.decline(proposal);return reply(200,{ok:true,proposal});}
  if(generating||desk.busy)return fail(409,"Wait for the current model response or workflow to finish.");
  const target=proposal.plan.missionId??text(body.targetMissionId,128);
  if(!target||!/^[-A-Za-z0-9._:]{1,128}$/.test(target)||(body.targetMissionId!==undefined&&body.targetMissionId!==target))return fail(400,"Select the exact approved target mission.");
  const plan=proposal.plan;
  const result:NonNullable<WorkflowProposal["result"]>={missionId:target};
  let started=false;
  try{
    const isEngagement=plan.workflow.startsWith("lab-");
    const operator=text(body.operator,256),localModel=text(body.localModel,120);
    if(isEngagement&&(!deps.engagementDesk||!operator))return fail(400,"A reviewed engagement requires an operator identity.");
    if(localModel&&!/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$/.test(localModel))return fail(400,"Choose an installed local model ID.");
    const workerImage=desk.image();if((plan.workflow==="lab-python"||plan.workflow==="lab-web")&&!workerImage)return fail(400,"Qualified local worker unavailable.");
    const domain=deps.registry.get(plan.domainId),questionId=plan.questionId??domain?.declaration.implementedQuestionIds[0];
    let artifacts:ReturnType<WebDeps["planFixtureDir"]>|undefined;let fixtureDir:string|null=null;
    if(plan.workflow==="fixture"){
      fixtureDir=text(body.fixtureDir,200)??plan.fixtureDir;
      if(!domain||!questionId||!domain.declaration.implementedQuestionIds.includes(questionId)||!fixtureDir)return fail(400,"Select an implemented question and approved relative fixture directory.");
      const directory=resolveFixtureDirectory(fixtureDir,deps.allowedFixtureRoots);if(!directory)return fail(400,"Choose a folder inside an allowed fixture root.");
      artifacts=deps.planFixtureDir(directory);if(!artifacts.ok||!artifacts.artifacts.length)return fail(400,"The approved fixture directory has no readable artifacts.");
    }
    const guidance=plan.workflow==="chat"?workflowGuidance(deps.store,plan,target,proposal.id):undefined;
    if(plan.workflow==="fixture"&&plan.skills.length)workflowGuidance(deps.store,plan,target,proposal.id); // Preflight applicability; the run compiles the pinned references.
    desk.begin(proposal,target,{fixtureDir,operator,localModel});started=true;
    if(isEngagement){
      const engagement=deps.engagementDesk!;
      await engagement.create({missionId:target,operator:operator!,automation:"phase",...(localModel?{localModel}:{}),...(plan.workflow==="lab-python"||plan.workflow==="lab-web"?{workerImage:workerImage!}:{}),...(plan.workflow==="lab-web"?{webLab:true}:{})});
      result.engagementId="laboratory";
      const runId=deps.store.listRuns(target).at(-1)?.runId;if(runId)result.runId=runId;
      await engagement.advance(target,result.engagementId);
    }else{
      if(plan.missionMode==="create"){
        const now=new Date().toISOString();deps.store.createMission({missionId:target,title:plan.title,objective:plan.objective,...(plan.family&&MISSION_FAMILIES.includes(plan.family)?{missionFamily:plan.family}:{}),createdAt:now,updatedAt:now});
      }
      if(plan.workflow==="chat"){
        if(body.streamInUi===true && registerKickoff){
          const ticket=registerKickoff({proposal,missionId:target,message:plan.objective,tools:plan.tools,...(guidance?{guidance}:{}),result});
          return reply(200,{ok:true,proposal,result,streamKickoff:{ticket,missionId:target,message:plan.objective}});
        }
        const runtime=deps.openMission(target,{...contextOptions(deps.settingsStore.load()),sal:false,workflowToolNames:plan.tools});
        const outcome=await runtime.harness.chat({missionId:target,message:plan.objective,...(guidance?{workflowGuidance:guidance}:{}),...(request.signal?{signal:request.signal}:{})});
        if(outcome.conversation)result.conversationId=outcome.conversation.conversationId;
        if(!outcome.ok)throw Error(outcome.errorMessage??"The approved investigation could not complete its first turn.");
      }else if(plan.workflow==="fixture"){
        const runtime=deps.openMission(target,{...contextOptions(deps.settingsStore.load()),sal:false,knowledge:plan.skills.length>0,workflowSkillPins:plan.skills});
        const outcome=await runtime.harness.runAssessment({runId:`run-${proposal.id}`,missionId:target,objective:plan.objective,domainId:domain!.declaration.domainId,domainRevision:domain!.declaration.domainRevision,dcsVersion:domain!.declaration.dcsVersion,questionId:questionId!,artifacts:artifacts!.ok?artifacts!.artifacts:[],...(request.signal?{signal:request.signal}:{})});
        if(outcome.runId)result.runId=outcome.runId;if(!outcome.ok&&outcome.state!=="suspended")throw Error(outcome.failure?.message??"The approved fixture assessment did not complete.");
      }
    }
    desk.finish(proposal,result);return reply(200,{ok:true,proposal,result});
  }catch(error){const message=error instanceof Error?error.message:"Approved workflow could not complete.";if(started){if(proposal.state==="approved")desk.finish(proposal,result,message);return reply(409,{ok:false,error:message,proposal,result});}return fail(409,message);}
}
