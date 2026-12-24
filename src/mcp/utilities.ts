import {randomUUID} from "node:crypto";
import {hashCanonicalValue} from "../contracts/index.ts";
import type {MonolithStore} from "../monolith/index.ts";
import type {ChandraSupervisor} from "../chandra/index.ts";
import type {ProviderProfile} from "../hal/provider/profile.ts";
import type {HalModelRequest,ToolActivity} from "../hal/types.ts";
import {openReportSession,reportServer,tools} from "./report-server.ts";
import {requireDesk} from "./discovery.ts";
import {OperationalTools,OperationalTurn,operationalProviderProfile,summarizeToolInput,summarizeToolOutput,type ToolDefinition} from "./operational-tools.ts";

export const utilityCapability="mcp.report-calculations";
type Agent="hal"|"sal";
type SelectedProfile=ProviderProfile & {connectionId?:string};
export type Profiles=()=>Record<Agent,SelectedProfile|null>;
type Scope={mission:string;agent:Agent;name:string;digest:string;version:number;destination:string};
type Approval=Scope&{id:string;args:Record<string,unknown>;expires:number};
type Pending={entry:Approval;finish:(allow:boolean)=>void};
const modes=["off","ask","session","remember"];

function route(p:SelectedProfile|null){
  return p?{id:p.id,model:p.model,url:p.baseUrl,protocol:p.protocol,
    connection:p.connectionId??null,slot:p.apiKeyEnv,auth:p.authHeader??null,prefix:p.authPrefix??null}:null;
}

export class UtilityDesk{
  get count(){return tools.length+(this.operations?.definitions().length??0);}
  private readonly session=randomUUID();
  private readonly pending=new Map<string,Pending>();
  constructor(private store:MonolithStore,private locked:boolean,private profiles:Profiles=()=>({hal:null,sal:null}),readonly operations?:OperationalTools){}
  private rules(mission:string){
    const roles=this.profiles(),stored=this.store.utilityRules(mission);
    return (["hal","sal"] as const).flatMap(agent=>[...tools,...(agent==="hal"?this.operations?.definitions()??[]:[])].map(tool=>{
      const profile=roles[agent];
      const destination=profile?new URL(profile.baseUrl).host+" · "+profile.model:"Offline preview";
      const operational=this.operations?.definitions().some(item=>item.name===tool.name)??false;
      const digest=hashCanonicalValue({revision:1,reportServer,tool,agent,mission,route:route(profile),...(operational?{operational:this.operations!.fingerprint(tool.name)}:{})});
      const previous=stored.find(r=>r.agent===agent&&r.name===tool.name);
      const expired=previous?.mode==="session"&&previous.session!==this.session;
      const changed=!!previous&&previous.mode!=="off"&&!expired&&previous.digest!==digest;
      const readOnly=operational&&(("readOnly" in tool&&tool.readOnly===true)||("draftOnly" in tool&&tool.draftOnly===true));
      // Read-only, drafting and isolated-worker tools are granted for the session by default; the
      // operator can still ask per call. A tool that reaches beyond the worker asks every time.
      const unattended=readOnly||("isolated" in tool&&tool.isolated===true);
      const defaultMode=!previous&&!this.locked&&operational&&operationalProviderProfile(profile)&&(this.operations?.options.defaultAsk||readOnly)?(unattended?"session":"ask"):"off";
      const mode=previous&&!this.locked&&!changed&&!expired&&(!operational||operationalProviderProfile(profile))&&modes.includes(previous.mode)?previous.mode:defaultMode;
      return {...tool,mission,agent,digest,destination,mode,changed,expired,version:previous?.version??0,operational,
        previous:changed?previous?.destination:null};
    }));
  }
  operationalMode(mission:string,name:string){
    return this.rules(mission).find(rule=>rule.agent==="hal"&&rule.operational&&rule.name===name)?.mode??"off";
  }
  view(mission:string){
    requireDesk(!this.locked&&this.store.getMission(mission)&&!this.store.replayOnly(mission),"Select a writable mission.");
    return {capability:utilityCapability,rules:this.rules(mission),events:this.store.utilityActivity(mission)};
  }
  inbox(){return [...this.pending.values()].map(p=>p.entry);}
  change(data:Record<string,unknown>){
    requireDesk(!this.locked&&data.confirm===true);
    if(data.action==="decision"){
      requireDesk(Object.keys(data).every(k=>["action","confirm","id","allow"].includes(k)));
      const pending=typeof data.id==="string"?this.pending.get(data.id):null;
      requireDesk(pending&&Date.now()<pending.entry.expires&&typeof data.allow==="boolean","Request expired or resolved.");
      pending.finish(data.allow);
      return {accepted:true};
    }
    const {mission,agent,name,digest,mode,version}=data;
    requireDesk(data.action==="permission"&&Object.keys(data).every(k=>["action","confirm","mission","agent","name","mode","digest","version"].includes(k)));
    requireDesk(typeof mission==="string"&&typeof mode==="string"&&modes.includes(mode));
    const rule=this.view(mission).rules.find(r=>r.agent===agent&&r.name===name);
    requireDesk(rule&&rule.version===version&&rule.digest===digest,"Permissions changed. Refresh and review the current definition.");
    requireDesk(!rule.operational||mode==="off"||operationalProviderProfile(this.profiles().hal),"Operational tools require a supported model route.");
    requireDesk(this.store.changeUtility({...rule,mode,session:mode==="session"?this.session:null}),"Refresh this permission.");
    for(const {entry,finish} of this.pending.values()){
      if(entry.mission===mission&&entry.agent===agent&&entry.name===name)finish(false);
    }
    return {saved:true};
  }
  private approval(rule:Scope,args:Record<string,unknown>,signal?:AbortSignal){
    requireDesk(this.pending.size<8&&!signal?.aborted);
    const id=randomUUID(),lifetime=90000;
    const {mission,agent,name,version,digest,destination}=rule;
    return new Promise<boolean>(resolve=>{
      const abort=()=>finish(false);
      const timer=setTimeout(abort,lifetime);
      const finish=(allow:boolean)=>{
        this.pending.delete(id);
        clearTimeout(timer);
        signal?.removeEventListener("abort",abort);
        resolve(allow);
      };
      this.pending.set(id,{entry:{mission,agent,name,version,digest,destination,id,args,expires:Date.now()+lifetime},finish});
      signal?.addEventListener("abort",abort,{once:true});
    });
  }
  available(mission:string){
    return !this.locked&&!!this.store.getMission(mission)&&!this.store.replayOnly(mission)&&this.rules(mission).some(r=>r.mode!=="off");
  }
  bind(mission:string,agent:Agent,profile:SelectedProfile,supervisor:ChandraSupervisor){
    const active=()=>this.available(mission)&&hashCanonicalValue(route(this.profiles()[agent]))===hashCanonicalValue(route(profile));
    return (request:HalModelRequest):UtilityOffer|null=>{
      if(request.missionId!==mission||!active()||request.allowedCapabilities&&!request.allowedCapabilities.includes(utilityCapability))return null;
      if((request.mode==="domain-reasoning"&&request.requestPurpose==="sal-review")!==(agent==="sal"))return null;
      const plan=this.operations?.permitted(request,profile,agent)?this.operations.plan(request):null;
      const eligible=this.rules(mission).filter(r=>r.agent===agent&&r.mode!=="off"&&(!r.operational||plan?.definitions.some(tool=>tool.name===r.name)));
      const operational=eligible.filter(r=>r.operational);
      const allowed=eligible;
      if(!allowed.length)return null;
      const session=openReportSession(allowed.filter(r=>!r.operational).map(r=>r.name));
      const turn=operational.length?new OperationalTurn(plan!.steps,this.operations?.options.maxRepairs):null;
      let operationalPin:string|null=null;
      let callSeq=0;
      return {
        definitions:[...session.list({jsonrpc:"2.0",id:2,method:"tools/list"}).result.tools,...allowed.filter(r=>r.operational).map(({name,description,inputSchema})=>({name,description,inputSchema}))],
        maxArgumentBytes:allowed.some(r=>r.operational)?262144:256,
        ...(turn&&this.operations?{operational:true as const,maxToolSteps:turn.steps,maxRepairs:turn.maxRepairs,remainingToolSteps:()=>turn.remaining(),preflight:async(signal?:AbortSignal)=>{operationalPin=await this.operations!.pinProvider(profile,supervisor,mission,signal);}}:{}),
        call:async(name:string,input:unknown,signal?:AbortSignal,onTool?:(event:ToolActivity)=>void)=>{
          requireDesk(!signal?.aborted);
          const rule=allowed.find(r=>r.name===name);
          requireDesk(rule,"Unavailable utility.");
          const callId=`${rule.name}#${++callSeq}`;
          const startedAt=Date.now();
          let detail:string|undefined;
          const notify=(state:ToolActivity["state"],output?:string,withDuration=false)=>{
            try {
              if(!rule.operational){
                onTool?.({kind:"tool",name:rule.name,state});
                return;
              }
              const durationMs=withDuration?Date.now()-startedAt:undefined;
              onTool?.({
                kind:"tool",
                name:rule.name,
                state,
                callId,
                ...(detail?{detail}:{}),
                ...(output?{output}:{}),
                ...(durationMs!==undefined?{durationMs}:{}),
              });
            } catch { /* Display only. */ }
          };
          const log=(outcome:string)=>this.store.recordUtility(mission,agent,name,outcome,rule.digest);
          const current=()=>!signal?.aborted&&active()&&this.rules(mission).some(r=>r.digest===rule.digest&&r.version===rule.version&&r.mode===rule.mode);
          try{
            turn?.begin(name);
            if(rule.operational&&this.operations){
              requireDesk(operationalPin&&current());
              requireDesk(turn);
              let args:Record<string,unknown>;
              try{args=this.operations.validate(name,input);}catch{log("blocked");notify("blocked","Invalid arguments",true);return turn.finish(name,{result:{status:"invalid-arguments",message:"Repair the tool call using the exact schema. For Python, choose analyze(data) or a script reading JSON stdin."},current,retry:true,unverified:true});}
              detail=summarizeToolInput(name,args);
              requireDesk(current());
              if(rule.mode==="ask"){log("requested");notify("approval");requireDesk(await this.approval(rule,args,signal),"One-time approval declined or expired.");}
              requireDesk(current());notify("running");
              const result=await this.operations.call(name,args,request,profile,supervisor,current,signal,operationalPin,toolName=>this.operationalMode(mission,toolName));
              log("used");
              notify(result.unverified?"blocked":"completed",summarizeToolOutput(result.result),true);
              return turn.finish(name,result);
            }
            const method="tools/call";
            const reply=await session.call({jsonrpc:"2.0",id:3,method,params:{name,arguments:input}},async(_,args)=>{
              requireDesk(current());
              if(rule.mode==="ask"){
                log("requested");
                notify("approval");
                requireDesk(await this.approval(rule,args,signal),"One-time approval declined or expired.");
              }
              requireDesk(current());
              const gate=supervisor.authorizeCapability({missionId:mission,runId:request.runId,capability:utilityCapability,now:new Date().toISOString()});
              this.store.recordAudit({...gate.audit,auditId:randomUUID(),metadata:{...gate.audit.metadata,agent,name,method,digest:rule.digest}});
              requireDesk(gate.allowed);
              notify("running");
              return current;
            });
            const result=reply.result.structuredContent;
            log("used");
            notify("completed",undefined,true);
            const response={result,current};
            return turn?turn.finish(name,{...response,retry:false}):response;
          }catch(error){log("blocked");notify("blocked",error instanceof Error?error.message.slice(0,400):undefined,true);throw error;}
        }
      };
    };
  }
}
export interface UtilityOffer {
  readonly definitions:readonly Pick<ToolDefinition,"name"|"description"|"inputSchema">[];
  readonly maxArgumentBytes?:number;
  readonly operational?:true;
  readonly maxToolSteps?:number;
  readonly maxRepairs?:number;
  readonly remainingToolSteps?:()=>number;
  readonly preflight?:(signal?:AbortSignal)=>Promise<void>;
  call(name:string,input:unknown,signal?:AbortSignal,onTool?:(event:ToolActivity)=>void):Promise<{result:unknown;current:()=>boolean;retry?:boolean;repairTools?:readonly string[];directReply?:string;directNote?:string;unverified?:boolean}>;
}
export type UtilitySelector=(request:HalModelRequest)=>UtilityOffer|null;
