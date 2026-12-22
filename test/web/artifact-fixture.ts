// Only the model is a fixture. The loopback server, compiler, persistence and streaming routes are real.
import {createDefaultM0Policy,ChandraSupervisor} from "../../src/chandra/index.ts";
import {createDefaultDomainRegistry} from "../../src/discovery/index.ts";
import {MonolithStore} from "../../src/monolith/index.ts";
import {HalRuntime} from "../../src/hal/runtime.ts";
import {OdysseyHarness} from "../../src/harness/index.ts";
import {startOdysseyWeb} from "../../src/web/server.ts";

const store=new MonolithStore({dbPath:":memory:"});
const now=new Date().toISOString();
store.createMission({missionId:"demo",title:"Operations",objective:"Local fixture",createdAt:now,updatedAt:now});
const registry=createDefaultDomainRegistry();
const identity={adapterId:"artifact-fixture",providerKind:"mock" as const,modelIdentity:"offline",syntheticMock:true};
function reply(text:string){
  const fence=(tag:string,s:string)=>"\x60\x60\x60"+tag+"\n"+s+"\n\x60\x60\x60";
  if(text.includes("HTML"))return fence("html",'<h1>Review queue</h1><p>Ready to review</p><script>window.bad=true</script><img src="https://invalid.example/x"><a href="/out">link</a><form><input></form><meta http-equiv="refresh" content="0;url=/out"><style>body{display:none}</style>');
  if(text.includes("Python"))return fence("python","def total(items):\n    # Local example\n    return sum(items)\n\nprint(total([24, 19, 12]))");
  if(text.includes("chart")||text.startsWith("Revise"))return JSON.stringify({title:"Weekly review queue",data:[
    {label:"Reviewed",value:text.startsWith("Revise")?36:32},{label:"In progress",value:14},{label:"Awaiting review",value:9},{label:"Deferred",value:3}]},null,2);
  if(text.includes("timeline"))return JSON.stringify({title:"Review history",events:[{date:"09:30",label:"Opened"},{date:"11:45",label:"Reviewed",detail:"Second reviewer signed off"}]});
  if(/graph|diagram/.test(text))return JSON.stringify({title:"Document lifecycle",edges:[{from:"Intake",to:"Draft",label:"write"},{from:"Draft",to:"Review",label:"submit"},{from:"Review",to:"Archive",label:"approve"},{from:"Review",to:"Draft",label:"return"}]});
  if(text.includes("report"))return "# Weekly operations report\n\n## Overview\n\nThe team reviewed **32 requests**. Nine are waiting for review.\n\n## Next steps\n\n- Assign a reviewer to each open request.\n- Revisit deferred items on Friday.";
  return "Ready for your next question.";
}
const halRuntime=new HalRuntime({identity,async invoke(request){
  if(request.mode!=="conversation")throw Error("Conversation fixture only");
  return {ok:true,adapterIdentity:identity,providerUsage:null,output:{message:reply(request.messages.at(-1)!.content),
    syntheticMock:true,draftClaim:null,notes:[],capabilityProposals:[],expansionRequests:[]}};
}});
await startOdysseyWeb({store,registry,staticRoot:"src/web/static",allowedFixtureRoots:[],
  settingsStore:{load:()=>({limits:null,defaultSal:false}),save:()=>{}},
  planFixtureDir:()=>({ok:false,error:"No fixture inputs"}),
  openMission:missionId=>({harness:new OdysseyHarness({store,registry,halRuntime,
    supervisor:new ChandraSupervisor(createDefaultM0Policy({missionId,allowedFixtureRoots:[]}))}),
    halModel:"offline",halIsMock:true,salAvailable:false})});
