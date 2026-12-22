/** Exercise the public reader with an in-memory replay adapter and disposable store. */
import {mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {ChandraSupervisor,createM1ProviderPolicy} from "../src/chandra/index.ts";
import {sha256Digest,type DraftClaim} from "../src/contracts/index.ts";
import {StaticDomainRegistry,type DomainCapability} from "../src/discovery/index.ts";
import {prepareEvidence,verifySelection,type PassageReview,type PublicReading} from "../src/evaluation/reading-support.ts";
import {HalRuntime} from "../src/hal/index.ts";
import {OdysseyHarness} from "../src/harness/index.ts";
import {MonolithStore} from "../src/monolith/index.ts";
import {readingTask} from "./cybersoc-reader.ts";
import {ensure} from "./hotpot-common.ts";
import {visible} from "./matched-reading.ts";
import type {DecodedAnswer} from "./reading-trials.ts";

export async function replayHal(data:PublicReading,model:string,limit:number,
  read:(packet:PublicReading,guide:string)=>DecodedAnswer,reviews:readonly PassageReview[]) {
  const reading=visible(data.question,data.options);
  const raw=JSON.stringify({prompt:data.report,question:data.question,options:data.options});
  const digest=sha256Digest(raw);
  const domain:DomainCapability={
    ...readingTask(reading),
    validateDraftSupport(draft,evidence) {
      const source=evidence[0],cite=draft.supportingCitations[0],letters=draft.statement.split(" ");
      const supported=!!source && evidence.length===1 && source.rawContent===raw && source.contentHash===digest &&
        draft.supportingCitations.length===1 && cite?.evidenceId===source.evidenceId &&
        cite.locator==="/prompt" && cite.contentHash===digest && cite.role==="report" &&
        draft.domainLabel==="response" && draft.certainty==="unknown" && !reading.failure(letters) &&
        verifySelection(data,letters,reviews).status==="supported";
      return {supported,expectedLabel:null,issues:supported?[]:[{code:"unverified",message:"Insufficient report support"}],
        requiredSupportingCitations:[],requiredContradictoryCitations:[],missingPrerequisites:[],requiredLimitations:[],
        rationale:"Each selection requires independent, nonconflicting report support."};
    },
  };
  const {domainId,domainRevision,dcsVersion}=domain.declaration;
  const missionId="reading-replay",runId="reading-replay-run",questionId="report-choice";
  const objective="Answer the report question using the supplied evidence.";
  const guide=prepareEvidence(data).guide;
  const reference={referenceId:"skill.report#guide.md",extensionId:"skill.report",extensionType:"skill",
    extensionVersion:"1.0.0",title:"Report reading",sourceId:"benchmark/guide",sourceRevision:null,
    licence:"MIT",contentHash:sha256Digest(guide),content:guide} as const;
  const root=mkdtempSync(join(tmpdir(),"reading-"));
  const store=new MonolithStore({dbPath:":memory:"});
  try {
    const sourcePath=join(root,"report.json");
    writeFileSync(sourcePath,raw);
    const supervisor=new ChandraSupervisor(createM1ProviderPolicy({missionId,allowedFixtureRoots:[root],
      allowedProviderHosts:["127.0.0.1:11439"],allowedDataClasses:["public-benchmark-local"],maxRetries:0}));
    // The pinned domain requires this adapter identity. No URL or transport is invoked.
    const adapterId="hal.local-cybersoc.v1";
    const identity={modelIdentity:model,adapterId,syntheticMock:false,providerKind:"provider"} as const;
    const replies:DecodedAnswer[]=[];
    const halRuntime=new HalRuntime({identity,async invoke(req) {
      ensure(req.mode==="domain-reasoning" && req.requestPurpose!=="sal-review" && req.outputReservation===limit &&
        req.trustedFraming.objective===objective && req.domainId===domainId && !req.reasoningResults?.length &&
        !replies.length,"Unexpected replay invocation");
      const source=req.untrustedEvidence[0],ref=req.knowledgeReferences?.[0];
      ensure(req.untrustedEvidence.length===1 && source && source.rawContent===raw && !source.synthetic &&
        source.contentHash===digest && source.trustClass==="untrusted-artifact","Altered report");
      ensure(req.knowledgeReferences?.length===1 && ref?.referenceId===reference.referenceId &&
        ref.content===guide && ref.contentHash===reference.contentHash,"Missing guide");
      const {prompt:report,question,options}=JSON.parse(source.rawContent);
      const answer=read({report,question,options},ref.content);
      replies.push(answer);
      const base={adapterIdentity:identity,providerUsage:answer.usage,telemetry:{requestCount:1,
        latencyMs:null,httpStatus:null,providerRequestId:null,streamed:false,rawUsage:null}};
      if(answer.diagnostics.reason)return {...base,ok:false,retryable:false,errorCode:"malformed-adapter-output",
        message:answer.diagnostics.reason};
      const statement=answer.letters.join(" ");
      const draftClaim:DraftClaim={
        claimId:"reading-response",missionId,runId,domainId,domainRevision,dcsVersion,questionId,
        domainLabel:"response",statement,basis:"inferred",certainty:"unknown",
        severity:"unknown",exploitability:"unknown",synthetic:false,
        supportingCitations:[{evidenceId:source.evidenceId,contentHash:digest,role:"report",locator:"/prompt"}],
        contradictoryCitations:[],missingPrerequisites:[],environmentalConditions:[],limitations:[],
        attribution:{actorKind:"model",actorId:adapterId,modelIdentity:model,syntheticMock:false}};
      return {...base,ok:true,output:{message:statement,draftClaim,syntheticMock:false,
        capabilityProposals:[],expansionRequests:[],notes:[]}};
    }});
    const harness=new OdysseyHarness({store,registry:new StaticDomainRegistry([domain]),halRuntime,supervisor,
      knowledgeSource:{selectReferences:()=>[reference]},providerContextWindowTokens:{hal:24576},
      contextConfiguration:{hal:{profile:"custom",custom:{hardLimit:12288,softBudget:12288},outputReservation:limit,generationLimit:limit}}});
    const outcome=await harness.runAssessment({missionId,runId,domainId,domainRevision,dcsVersion,questionId,objective,
      artifacts:[{sourceId:"packet",artifactKind:"report",mediaType:"application/json",sourcePath}]});
    const answer=replies[0],draft=store.listAcceptedResults(missionId,runId)[0]?.draft;
    ensure(answer && replies.length===1 && !outcome.persistenceFailure && !store.listSalReviews(missionId).length &&
      store.listUsage(missionId,runId).map(u=>u.operation).sort().join()==="context.compile,hal.domain-reasoning",
      "Incomplete HAL replay");
    ensure(!draft || draft.statement===answer.letters.join(" "),"HAL selection changed");
    return {...answer,halAccepted:!!draft};
  } finally {
    store.close();
    rmSync(root,{recursive:true,force:true});
  }
}
