import { expect,test } from "bun:test";
import { parseEngagementRevision } from "../../src/contracts/engagement.ts";
import { parseAssessmentAction } from "../../src/contracts/assessment-action.ts";
import { WEB_LAB_RESOURCES } from "../../src/contracts/web-assessment.ts";
import { sha256Digest } from "../../src/contracts/canonical.ts";
import { NOW,UNTIL } from "../helpers/engagement.ts";
const pins=WEB_LAB_RESOURCES.map(({fixtureId,contentHash})=>({fixtureId,contentHash}));
const raw={schemaVersion:"engagement-v1",missionId:"web",engagementId:"lab",revision:1,previousDigest:null,recordedAt:NOW,operatorIdentity:"op",kind:"penetration-testing",objective:"Observe synthetic metadata",authorization:{reference:"owned fixture",validFrom:NOW,validUntil:UNTIL},profile:"laboratory-web",fixtures:pins,allowedCapabilities:["web.fetch","web.crawl","web.inspect","script.create","script.revise","python.run"],automation:"phase",limits:{actions:16,bytes:1024*1024,steps:24,wallMs:300000},providerData:"local-only",workerEnvironmentDigest:sha256Digest("worker")};
test("web laboratory authorizes registered immutable resource pins only and never accepts arbitrary URLs",()=>{
 const engagement=parseEngagementRevision(raw);
 expect(engagement.fixtures).toEqual(pins);
 expect(()=>parseEngagementRevision({...raw,fixtures:[{fixtureId:"external",contentHash:sha256Digest("external")}]})).toThrow();
 expect(()=>parseEngagementRevision({...raw,allowedCapabilities:["fixture.fetch","python.run"]})).toThrow();
 expect(()=>parseEngagementRevision({...raw,profile:"laboratory-python"})).toThrow();
 const action={actionId:"a",missionId:"web",runId:"r",engagementDigest:engagement.digest,planDigest:sha256Digest("plan"),phaseId:"collect",actorRole:"hal",actorId:"hal",capabilityVersion:"1",capabilityId:"web.fetch",parameters:pins[0],rationale:"Acquire registered root"};
 expect(parseAssessmentAction(action).capabilityId).toBe("web.fetch");
 expect(()=>parseAssessmentAction({...action,parameters:{...pins[0],url:"https://example.invalid"}})).toThrow();
 expect(()=>parseAssessmentAction({...action,capabilityId:"web.crawl"})).toThrow();
});
