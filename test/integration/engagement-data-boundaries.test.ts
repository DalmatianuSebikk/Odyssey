import { expect,test } from "bun:test";
import { ChandraSupervisor,createM1ProviderPolicy } from "../../src/chandra/index.ts";
import { HalRuntime, ProviderHalAdapter, resolveProviderProfile, type HalDomainReasoningRequest } from "../../src/hal/index.ts";
import { sha256Digest } from "../../src/contracts/index.ts";
const now="2026-12-21T11:00:00.000Z";
test("unqualified actual target originals cannot reach even a local model assessment transport",async()=>{
 const supervisor=new ChandraSupervisor(createM1ProviderPolicy({missionId:"web-mission",allowedFixtureRoots:[],allowedProviderHosts:["127.0.0.1:11434"],allowedDataClasses:["synthetic-evidence"]}));
 const denial=supervisor.authorizeProviderEgress({missionId:"web-mission",runId:"web-run",conversationId:null,endpoint:"http://127.0.0.1:11434/v1/chat/completions",dataClass:"non-synthetic-evidence",model:"local",now});
 expect(denial.allowed).toBe(false);expect(denial.reasonCode).toBe("egress-sensitive-data-denied");
 let calls=0;const runtime=new HalRuntime(new ProviderHalAdapter({profile:resolveProviderProfile({profileId:"local-openai"}),env:{},transport:async()=>{calls++;throw new Error("must never dispatch")}}));
 const pins={domainId:"web-engagement",domainRevision:"0.1",dcsVersion:"0.1",questionId:"config-metadata"};
 const sentinel="PRIVATE-ACTUAL-TARGET-DATA";
 const req:HalDomainReasoningRequest={mode:"domain-reasoning",missionId:"web-mission",runId:"web-run",...pins,trustedFraming:{...pins,objective:"Observe configuration",questionDescription:"Synthetic scope",nonGoals:[],allowedLabels:null,requiredEvidenceRoles:["response"],rulesSummary:[],dataBoundaryNotice:"Synthetic only"},untrustedEvidence:[{evidenceId:"actual",artifactKind:"response",mediaType:"application/json",sourceId:"source",sourceRevision:null,contentHash:sha256Digest(sentinel),basis:"observed",synthetic:false,trustClass:"untrusted-artifact",rawContent:sentinel}],omissions:[],allowedCapabilities:[],assessmentStep:{step:1,phaseId:"collect",state:"{}"}};
 expect((await runtime.execute(req)).ok).toBe(false);expect(calls).toBe(0);
});
