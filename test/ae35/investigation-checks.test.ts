import { expect, test } from "bun:test";
import { compileChatSources } from "../../src/ae35/chat-sources.ts";
import { checkInvestigationRecords } from "../../src/reasoning/investigation-checks.ts";
import { checkSourceReply } from "../../src/knowledge/scoped-records.ts";
import { sha256Digest, type KnowledgeReferenceSource } from "../../src/contracts/index.ts";

const record = (id: string, value: unknown) => ({ id, content: JSON.stringify(value) });
const event = (id: string, eventId: string, occurredAt: string, copyOf: string | null) => record(id,{kind:"event",eventId,occurredAt,copyOf});
const source = (id: string, origin: string, controller: string|null, subject="asset") => record(id,{kind:"source",subject,origin,controller});
const timeline = [event("A","start","2026-03-01T08:15:00+02:00",null),event("B","open","2026-03-01T06:12:00Z",null),event("C","start","2026-03-01T06:15:00Z","A")];
const sources = [source("S1","S1",null),source("S2","S1",null),source("S3","S1",null)];
const compile = (operation: string, records: readonly {id:string;content:string}[], available=1200) => {
  const message = JSON.stringify({investigate:{operation}});
  const documents:KnowledgeReferenceSource[] = records.map(({id,content})=>({referenceId:id,extensionId:"knowledge-pack.inline",extensionType:"knowledge-pack",extensionVersion:"1.0.0",sourceId:id,sourceRevision:null,licence:"NOASSERTION",title:id,contentHash:sha256Digest(content),content}));
  return compileChatSources({runId:"r",message,documents,notes:[],available,knowledge:available,informational:0,includeBackground:true,
    query:{domainId:"archive",missionFamily:null,questionId:"read",assessmentObjective:message,questionDescription:null,technologies:[]}});
};
test("typed timeline sorts UTC, counts events once, and rejects inconsistent lineage or dates",()=>{
  expect(checkInvestigationRecords("earliest-event",timeline)).toEqual({answer:"B",sources:["A","B","C"]});
  expect(checkInvestigationRecords("event-count",timeline)?.answer).toBe("2");
  expect(checkInvestigationRecords("event-count",timeline.slice(1))).toBeNull();
  expect(checkInvestigationRecords("event-count",[...timeline,event("X","start","2026-03-01T06:20:00Z","A")])).toBeNull();
  expect(checkInvestigationRecords("event-count",[event("X","one","2026-02-31T12:00:00Z",null)])).toBeNull();
  expect(checkInvestigationRecords("earliest-event",[...timeline,event("D","same","2026-03-01T06:12:00Z",null)])?.answer).toBe("unknown");
});
test("typed source checks do not count copies or infer identities, and preserve conflicts",()=>{
  expect(checkInvestigationRecords("independent-sources",sources)?.answer).toBe("1");
  expect(checkInvestigationRecords("controller-attribution",sources)?.answer).toBe("unknown");
  expect(checkInvestigationRecords("independent-sources",sources.slice(1))).toBeNull();
  expect(checkInvestigationRecords("controller-attribution",[source("S1","S1","A"),source("S2","S2","B")])?.answer).toBe("conflict");
  expect(checkInvestigationRecords("controller-attribution",[source("S1","S1","A"),source("S2","S1","B")])).toBeNull();
  expect(checkInvestigationRecords("controller-attribution",[source("S1","S1","A"),source("S2","S2","A","different")])).toBeNull();
});
test("inline checked investigation includes exact labels, validates the answer and withholds incomplete results",()=>{
  const result=compile("earliest-event",timeline);
  expect(result.comparisonBlocked).toBe(false);
  expect(result.text).toContain('"checkedInvestigation":{"answer":"B","sources":["A","B","C"]}');
  expect(checkSourceReply(result.review,'{"answer":"B","sources":["A","B","C"]}').ok).toBe(true);
  expect(checkSourceReply(result.review,'{"answer":"B","sources":["B"]}').ok).toBe(false);
  expect(checkSourceReply(result.review,'{"answer":"A","sources":["A","B","C"]}').ok).toBe(false);
  const blocked=compile("earliest-event",timeline,10);
  expect(blocked.comparisonBlocked).toBe(true); expect(blocked.text).not.toContain("checkedInvestigation");
  const unique=compile("unique-values",[record("r1",{kind:"record",value:"A"}),record("r2",{kind:"record",value:"A"}),record("r3",{kind:"record",value:"B"})]);
  expect(unique.review.investigation?.result).toEqual({answer:"2",sources:["r1","r2","r3"]});
  expect(unique.trace.included).toHaveLength(3);
});

const advisory=record("V1",{kind:"cve-advisory",cve:"CVE-2026-1234",product:"widget",versionSemantics:"semver-m0-v1",comparators:[{op:"<",version:"1.5.0"}]});
const inventory=(distribution:string,build:string,version:string,versionSemantics="semver-m0-v1")=>record("V2",{kind:"cve-inventory",product:"widget",distribution,build,version,versionSemantics});
const patch=(id:string,build:string,status:string)=>record(id,{kind:"cve-build-status",cve:"CVE-2026-1234",product:"widget",build,status,source:"vendor"});
test("CVE applicability uses exact build evidence and refuses to infer downstream patch status from version",()=>{
  const downstream=inventory("downstream","vendor-r7","1.4-r7","vendor");
  expect(checkInvestigationRecords("cve-applicability",[advisory,downstream,patch("V3","vendor-r7","unaffected")])).toEqual({answer:"unaffected",sources:["V1","V2","V3"]});
  expect(checkInvestigationRecords("cve-applicability",[advisory,downstream,patch("V3","vendor-r8","unaffected")])?.answer).toBe("unknown");
  expect(checkInvestigationRecords("cve-applicability",[advisory,downstream])?.answer).toBe("unknown");
  expect(checkInvestigationRecords("cve-applicability",[advisory,downstream,patch("V3","vendor-r7","unaffected"),patch("V4","vendor-r7","affected")])?.answer).toBe("conflict");
  expect(checkInvestigationRecords("cve-applicability",[advisory,inventory("upstream","r1","1.4.0")])?.answer).toBe("affected");
  expect(checkInvestigationRecords("cve-applicability",[advisory,inventory("upstream","r1","1.5.0")])?.answer).toBe("unaffected");
  expect(checkInvestigationRecords("cve-applicability",[advisory,inventory("upstream","r1","1.4-r1","unknown")])?.answer).toBe("unknown");
  expect(checkInvestigationRecords("cve-applicability",[advisory,inventory("upstream","r1","1.4.0"),patch("V3","r1","unaffected")])?.answer).toBe("conflict");
  expect(checkInvestigationRecords("cve-applicability",[advisory])?.answer).toBeUndefined();
  const checked=compile("cve-applicability",[advisory,downstream,patch("V3","vendor-r7","unaffected")]);
  expect(checkSourceReply(checked.review,'{"answer":"unaffected","sources":["V1","V2","V3"]}').ok).toBe(true);
  expect(checkSourceReply(checked.review,'{"answer":"affected","sources":["V1","V2","V3"]}').ok).toBe(false);
});
