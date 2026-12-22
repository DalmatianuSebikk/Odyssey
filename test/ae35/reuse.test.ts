import {expect,test} from "bun:test";
import {beginReuse,clearReuse} from "../../src/ae35/reuse.ts";
import {sha256Digest,type KnowledgeReferenceSource} from "../../src/contracts/index.ts";

const content="# Fruit\nStock record.";
const doc:KnowledgeReferenceSource={referenceId:"fruit",extensionId:"knowledge-pack.inventory",extensionType:"knowledge-pack",
  extensionVersion:"1.0.0",sourceId:"stock",sourceRevision:"v1",title:"Inventory",licence:"MIT",content,contentHash:sha256Digest(content)};

test("CTX-07 content, provenance, scope, revision and expiry govern reuse",()=>{
  const store={};
  const turn=(through:number,now=1,scope="task")=>beginReuse(store,"chat",scope,through,"local",false,false,now);
  const a=turn(0);
  a.index("verified",doc);
  const before=turn(0);
  before.index("verified",doc);
  expect(before.report.evidenceHits).toBe(0);
  a.publish();
  const b=turn(2,299999);
  b.index("verified",doc);
  b.index("changed",doc);
  b.index("verified",{...doc,sourceRevision:"v2"});
  b.index("verified",{...doc,limitations:["unconfirmed"]});
  b.index("verified",{...doc,content:"other",contentHash:sha256Digest("other")});
  b.index("verified",{...doc,content:"tampered"});
  b.index("verified",{...doc,extensionType:"mcp-server"});
  b.index("verified",{...doc,extensionId:"knowledge-pack.inline"});
  expect(b.report.evidenceHits).toBe(1);
  expect(b.report.evidenceBuilt).toBe(4);
  const foreign=turn(2,100,"other");
  foreign.index("verified",doc);
  expect(foreign.report.evidenceHits).toBe(0);
  b.publish();
  const expired=turn(4,300001);
  expired.index("verified",doc);
  expect(expired.report.expired).toBe(true);
  expect(expired.report.evidenceHits).toBe(0);
  clearReuse(store);
  const closed=turn(4);
  closed.index("verified",doc);
  expect(closed.report.evidenceHits).toBe(0);
});

test("CTX-07 oversized indexes and evicted records do not become reusable",()=>{
  const store={};
  const a=beginReuse(store,"chat","task",0,"local",false,false);
  const text="X".repeat(530000);
  const large={...doc,content:text,contentHash:sha256Digest(text)};
  a.index("catalogue",large);
  for(let i=0;i<34;i++)a.index(String(i),doc);
  a.publish();
  const b=beginReuse(store,"chat","task",2,"local",false,false);
  b.index("catalogue",large);
  b.index("0",doc);
  expect(b.report.evidenceHits).toBe(0);
  b.index("33",doc);
  expect(b.report.evidenceHits).toBe(1);
});

test("CTX-09 changed history, scope, store and sequence cannot hit prior generation",()=>{
  const store={};
  const message={messageId:"q",sequence:1,role:"operator" as const,content:"tea",conversationId:"chat",
    missionId:"m",createdAt:"2026-01-01T00:00:00Z",attribution:null,usageId:null};
  const start=(through:number,s=store)=>beginReuse(s,"chat","task",through,"prefix",true,false);
  const a=start(2);
  a.frame(message);
  a.publish();
  for(const b of [start(6),start(4,{}),beginReuse(store,"chat","task",4,"prefix",true,true)]){
    b.frame(message);
    expect(b.report.historyHits).toBe(0);
    expect(b.prefix).not.toBe(a.prefix);
  }
  const b=start(4);
  b.frame({...message,content:"changed"});
  b.frame({...message,role:"assistant"});
  b.frame({...message,sequence:3});
  expect(b.report.historyHits).toBe(0);
  b.frame(message);
  expect(b.report.historyHits).toBe(1);
});
