/** Create a separate synthetic usability session. Never overwrite an existing DB. */
import {closeSync,mkdtempSync,openSync} from "node:fs";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {ChandraSupervisor,createDefaultM0Policy} from "../src/chandra/index.ts";
import {createDefaultDomainRegistry} from "../src/discovery/index.ts";
import {OdysseyHarness} from "../src/harness/index.ts";
import {MonolithStore} from "../src/monolith/index.ts";
import {runCli} from "../src/cli/main.ts";

export async function prepareTrial(dbPath:string) {
  closeSync(openSync(dbPath,"wx",0o600));
  const store=new MonolithStore({dbPath});
  try {
    const missionId="review-pilot";
    const root=resolve("fixtures/m0-cve");
    const registry=createDefaultDomainRegistry();
    const supervisor=new ChandraSupervisor(createDefaultM0Policy({missionId,allowedFixtureRoots:[root]}));
    const harness=new OdysseyHarness({store,supervisor,registry});
    const {domainId,domainRevision,dcsVersion}=registry.get("cve-research-applicability")!.declaration;
    const outcome=await harness.runAssessment({
      missionId,runId:"synthetic-records",domainId,domainRevision,dcsVersion,questionId:"applicability",
      objective:"Check the acquisition register and revise a handoff without changing the case.",
      artifacts:["inventory","advisory"].map(role=>({sourceId:role+".json",artifactKind:role,mediaType:"application/json",
        sourcePath:join(root,"case-02-unaffected",role+".json")})),
    });
    if(!outcome.ok || !outcome.acceptedResult?.syntheticMock) throw Error("The offline fixture failed.");
    harness.setRequestAllowance(missionId,{limit:0,version:0});
    const snapshot=()=>store.getMissionBriefSource(missionId)!;
    const rows=snapshot().acquisitions.map(({runId,evidenceId,contentHash})=>({runId,evidenceId,contentHash}));
    if(rows.length!==2) throw Error("Unexpected fixture acquisition count.");
    for(const [caseId,count] of [["Aurora",1],["Vega",2]] as const) {
      harness.recordCaseAction(missionId,{action:"open",caseId,snapshotId:snapshot().snapshotId,
        actor:"Fixture author",reason:"Synthetic review exercise",data:{
          track:"incident",scope:"Training records only",owner:"Fixture custodian",
          uncertainty:"No operational conclusions",limitations:"Only the attached acquisitions count.",
          evidence:rows.slice(0,count),fields:{incident:"Sample handoff",disposition:"Training only",shift:"Check the register."},
        }});
      harness.recordCaseAction(missionId,{caseId,action:"approve",snapshotId:snapshot().snapshotId,
        actor:"Fixture reviewer",reviewed:true,disposition:"retain",reason:"Prepared synthetic record"});
    }
    if(harness.trialDesk(missionId).records.length!==2) throw Error("Missing trial cases.");
  } finally {store.close();}
}
if(import.meta.main) {
  const dbPath=join(mkdtempSync(join(tmpdir(),"odyssey-review-")),"pilot.sqlite");
  await prepareTrial(dbPath);
  console.log("New synthetic review session. Keep the local link private. Database in temporary storage",dbPath);
  process.exitCode=(await runCli(["serve","--db",dbPath,"--port","0","--allow-root",resolve("fixtures"),"--hal-profile","mock"])).exitCode;
}
