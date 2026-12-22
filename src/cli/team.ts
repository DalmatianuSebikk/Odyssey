/** Offline signed collaboration. Only the trusted custodian runs init/submit against a private store.
 * A participant supplies a signed packet, never a path, policy, trust key or clock. */
import { Buffer } from "node:buffer";
import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, verify } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { canonicalJson, hashCanonicalValue, sha256Digest } from "../contracts/canonical.ts";
import { strictRecord } from "../contracts/engagement.ts";
import { strictJson, record } from "../extensions/defensive-import.ts";
import { MonolithStore } from "../monolith/index.ts";
import { OdysseyHarness } from "../harness/index.ts";
import { ChandraSupervisor, createDefaultM0Policy } from "../chandra/index.ts";
import { createDefaultDomainRegistry } from "../discovery/index.ts";
import type { MissionSnapshot } from "../knowledge/mission-dependencies.ts";
import { projectMission } from "../knowledge/mission-state.ts";
import { previewMission } from "../ae35/mission.ts";

const protocol = "odyssey-team-v1";
const roles = ["author","reviewer","recipient","curator","auditor"];
const deny = "Invalid or unauthorized team request.";
function requireTeam(condition:unknown):asserts condition {
  if (!condition) throw new Error(deny);
}
function name(value:unknown) {
  requireTeam(typeof value==="string" && /^[a-z][a-z0-9.-]{0,62}$/.test(value));
  return value;
}
function date(value:unknown) {
  requireTeam(typeof value==="string" && Number.isFinite(Date.parse(value)) && new Date(value).toISOString()===value);
  return value;
}
function read(path:string,max=2*1024*1024) {
  const stat=lstatSync(path);
  requireTeam(stat.isFile() && stat.size<=max);
  return strictJson(readFileSync(path,"utf8"),max);
}
function publicKey(value:unknown) {
  requireTeam(typeof value==="string" && value.length===60);
  const key=createPublicKey({key:Buffer.from(value,"base64"),format:"der",type:"spki"});
  requireTeam(key.asymmetricKeyType==="ed25519" && key.export({format:"der",type:"spki"}).toString("base64")===value);
  return key;
}
function parsePolicy(input:unknown,enroll=false) {
  const p=strictRecord(input,["tenant","missionId","retainUntil","members","signers",...(enroll?[]:["enrollment"])],"team policy");
  const tenant=name(p.tenant), missionId=name(p.missionId), retainUntil=date(p.retainUntil);
  requireTeam(missionId!=="general" && Array.isArray(p.members) && p.members.length<=128 &&
    Array.isArray(p.signers) && p.signers.length>0 && p.signers.length<=32);
  const ids=new Set<string>(), keys=new Set<string>();
  function identity(row:unknown,member:boolean) {
    const r=strictRecord(row,member?["id","publicKey","role"]:["id","publicKey"],"identity");
    const id=name(r.id), key=r.publicKey;
    requireTeam(typeof key==="string" && !ids.has(id) && !keys.has(key));
    publicKey(key);
    ids.add(id); keys.add(key);
    return {id,publicKey:key};
  }
  const members=p.members.map(value=>{
    const role=name(record(value).role);
    requireTeam(roles.includes(role));
    return {...identity(value,true),role};
  });
  requireTeam(roles.slice(0,4).every(role=>members.some(m=>m.role===role)));
  const signers=p.signers.map(value=>identity(value,false));
  const enrollment=enroll ? randomBytes(24).toString("hex") : p.enrollment;
  requireTeam(typeof enrollment==="string" && /^[a-f0-9]{48}$/.test(enrollment));
  return {tenant,missionId,retainUntil,members,signers,enrollment};
}
type Policy=ReturnType<typeof parsePolicy>;
// The external signer binds each package to this exact enrollment, even when local names repeat.
function scopedId(policy:Policy) { return "team-" + hashCanonicalValue(policy).slice(7,39); }
function wire(claim:unknown) { return Buffer.from(canonicalJson(claim)); }
function authenticate(p:Policy, packet:unknown, now:number) {
  const {claim,signature,payload}=strictRecord(packet,["claim","signature","payload"],"packet");
  const r=strictRecord(claim,["protocol","policy","actor","operation","nonce","expires","snapshotId","payloadDigest"],"claim");
  const actor=name(r.actor), operation=name(r.operation), nonce=r.nonce, snapshotId=r.snapshotId;
  const member=p.members.find(m=>m.id===actor);
  const expires=Date.parse(date(r.expires));
  requireTeam(member && r.protocol===protocol && r.policy===hashCanonicalValue(p) &&
    typeof nonce==="string" && /^[a-f0-9]{48}$/.test(nonce) &&
    (snapshotId===null || typeof snapshotId==="string" && /^sha256:[a-f0-9]{64}$/.test(snapshotId)) &&
    typeof signature==="string" && /^[a-zA-Z0-9+/]{86}==$/.test(signature) &&
    verify(null,wire(r),publicKey(member.publicKey),Buffer.from(signature,"base64")) &&
    expires>now && expires<=now+300000 && Date.parse(p.retainUntil)>now && hashCanonicalValue(payload)===r.payloadDigest);
  return {member,operation,nonce,snapshotId,payload:record(payload),claim:r,signature};
}

// Recheck signed mutations at the recorded acceptance time, before any projection or export.
// Only the local store retains the submitted data. Audit exports contain commitments.
function history(policy:Policy,source:MissionSnapshot,stored:unknown[]) {
  let cases=0,packages=0;
  let previous:unknown;
  const receipts=stored.map(raw=>{
    const {payload,...receipt}=record(raw);
    const claim=record(receipt.claim);
    if (claim.operation==="case" || claim.operation==="package") {
      const request=authenticate(policy,{claim,signature:receipt.signature,payload},Date.parse(date(receipt.at)));
      requireTeam(!previous || previous===request.snapshotId);
      if (request.operation==="case") {
        const event=source.caseEvents[cases++];
        requireTeam(event && event.recordedAt===receipt.at && event.actor===request.member.id &&
          event.caseId===request.payload.caseId && event.action===request.payload.action &&
          (event.action!=="approve" || event.disposition===request.payload.disposition && request.member.role==="reviewer") &&
          receipt.outputDigest===hashCanonicalValue({eventId:event.eventId,caseId:event.caseId,revision:event.revision,action:event.action}));
      } else {
        const event=source.packages.history[packages++];
        requireTeam(event && request.member.role==="curator" && event.reviewer===request.member.id &&
          event.action===request.payload.action && receipt.outputDigest===hashCanonicalValue({digest:event.digest,action:event.action}));
      }
      previous=receipt.snapshotId;
    }
    return receipt;
  });
  requireTeam(cases===source.caseEvents.length && packages===source.packages.history.length &&
    (!cases && !packages || previous===source.snapshotId));
  return receipts;
}

function dispatch(store:MonolithStore,p:Policy,packet:ReturnType<typeof authenticate>,at:string,prior:()=>unknown[]) {
  const missionId=scopedId(p);
  const {member:{role,id},payload,operation,snapshotId}=packet;
  const h=new OdysseyHarness({store,registry:createDefaultDomainRegistry(),now:()=>at,
    supervisor:new ChandraSupervisor(createDefaultM0Policy({missionId,allowedFixtureRoots:[]}))});
  const source=store.getMissionBriefSource(missionId);
  requireTeam(source && (snapshotId===source.snapshotId || snapshotId===null && ["queue","audit","context"].includes(operation)));
  const receipts=history(p,source,prior());
  if (operation==="audit") {
    requireTeam(role==="auditor");
    return {receipts};
  }
  if (operation==="context") {
    requireTeam(role==="author" || role==="reviewer");
    return {preview:previewMission(projectMission(source,Date.parse(at)))};
  }
  if (operation==="package") {
    requireTeam(role==="curator");
    strictRecord(payload,["action","reason","digest","envelope"],"package request");
    return h.recordPackageAction(missionId,{...payload,snapshotId,reviewer:id});
  }
  const desk=h.caseDesk(missionId);
  if (operation==="queue") {
    requireTeam(role!=="auditor");
    if (role==="curator") return {packages:source.packages.packages.map(({id,digest,review,active})=>({id,digest,review,active}))};
    const visible=desk.cases.filter(({head})=>role==="author" ? head.author===id :
      role==="reviewer" ? head.data.reviewer===id : head.data.owner===id && head.disposition==="retain");
    return {cases:visible.map(({head,status,hold})=>({caseId:head.caseId,eventId:head.eventId,status,hold,revision:head.revision})),
      ...(role==="author" ? {timelineSources:desk.timelineSources,findingSources:desk.findingSources} : {})};
  }
  const row=desk.cases.find(c=>c.head.caseId===payload.caseId);
  if (operation==="inspect") {
    requireTeam(row && (role==="author" && row.head.author===id || role==="reviewer" && row.head.data.reviewer===id));
    const pin=row.head.data.finding;
    if (!pin) return {row};
    const findingSource=row.stale ? null : desk.findingSources.find(item =>
      item.digest===pin.digest && item.rowId===pin.rowId && item.details.sourceDigest===pin.sourceDigest) ?? null;
    return {row,findingSource};
  }
  if (operation==="share") {
    requireTeam(role==="recipient" && row && row.head.data.owner===id && row.head.disposition==="retain" &&
      ["approved","closed"].includes(row.status) && row.head.eventId===payload.eventId && payload.reviewed===true);
    const approved=row.history.findLast(e=>e.action==="approve" && e.revision===row.head.revision);
    const format=payload.format;
    requireTeam(approved?.archive && (format==="clientMarkdown" || format==="clientPdf"));
    const content=approved.archive[format];
    requireTeam(content);
    return {format,content,digest:sha256Digest(content),approval:approved.eventId};
  }
  requireTeam(operation==="case" && !Object.hasOwn(payload,"actor") && !Object.hasOwn(payload,"snapshotId"));
  const action=payload.action;
  if (action==="approve" || action==="reject") {
    requireTeam(role==="reviewer" && row?.head.data.reviewer===id);
  } else if (action==="handoff") {
    requireTeam(role==="recipient" && row?.head.data.owner===id);
  } else {
    requireTeam(role==="author" && (!row || row.head.author===id));
    const data=record(payload.data);
    requireTeam(!row || (row.head.data.reviewer===data.reviewer && row.head.data.owner===data.owner));
    requireTeam(p.members.some(m=>m.role==="reviewer" && m.id===data.reviewer) &&
      p.members.some(m=>m.role==="recipient" && m.id===data.owner));
  }
  requireTeam(typeof payload.caseId==="string" && payload.caseId.trim()===payload.caseId);
  const event=h.recordCaseAction(missionId,{...payload,actor:id,snapshotId});
  return {eventId:event.eventId,caseId:event.caseId,revision:event.revision,action:event.action};
}

function initialize(root:string,policy:Policy) {
  const policyDigest=hashCanonicalValue(policy);
  const now=new Date().toISOString();
  requireTeam(policy.retainUntil>now);
  mkdirSync(root,{mode:0o700});
  writeFileSync(join(root,"policy.json"),canonicalJson(policy),{flag:"wx",mode:0o600});
  const store=new MonolithStore({dbPath:join(root,"team.sqlite"),team:{policyDigest,initialize:true},packageTrust:[]});
  try {
    store.createMission({missionId:scopedId(policy),title:"Team records",objective:"Local evidence review",createdAt:now,updatedAt:now});
    return {policy:policyDigest,missionId:scopedId(policy),tenant:policy.tenant,retainUntil:policy.retainUntil};
  } finally {store.close();}
}
function submit(root:string,raw:unknown) {
  requireTeam(lstatSync(root).isDirectory());
  const policy=parsePolicy(read(join(root,"policy.json"),65536));
  const packet=authenticate(policy,raw,Date.now());
  const policyDigest=hashCanonicalValue(policy),dbPath=join(root,"team.sqlite");
  requireTeam(lstatSync(dbPath).isFile());
  const store=new MonolithStore({dbPath,team:{policyDigest},
    packageTrust:policy.signers.map(s=>({missionId:scopedId(policy),signer:s.id,publicKey:s.publicKey}))});
  try {
    return store.teamTransaction(policyDigest,packet.nonce,prior=>{
      const at=new Date().toISOString();
      authenticate(policy,raw,Date.parse(at));
      const data=dispatch(store,policy,packet,at,prior);
      const snapshotId=store.getMissionBriefSource(scopedId(policy))!.snapshotId;
      const receipt={claim:packet.claim,signature:packet.signature,at,snapshotId,outputDigest:hashCanonicalValue(data)};
      requireTeam(Date.now()<Math.min(Date.parse(policy.retainUntil),Date.parse(date(packet.claim.expires))));
      const mutation=packet.operation==="package" || packet.operation==="case";
      return {result:{receipt,data},receipt:mutation ? {...receipt,payload:packet.payload} : receipt};
    });
  } finally {store.close();}
}
export function teamCommand(args:readonly string[]) {
  const [command,path,file]=args;
  requireTeam(path && args.length===(command==="keygen"?2:3));
  if (command==="keygen") {
    const keys=generateKeyPairSync("ed25519");
    writeFileSync(path,keys.privateKey.export({format:"der",type:"pkcs8"}),{mode:0o600,flag:"wx"});
    return {publicKey:keys.publicKey.export({format:"der",type:"spki"}).toString("base64")};
  }
  requireTeam(file);
  if (command==="init") return initialize(path,parsePolicy(read(file,65536),true));
  if (command==="submit") return submit(path,read(file));
  requireTeam(command==="sign");
  const {policy,actor,operation,snapshotId,payload}=strictRecord(read(file),["policy","actor","operation","snapshotId","payload"],"draft");
  requireTeam(typeof policy==="string" && /^sha256:[a-f0-9]{64}$/.test(policy) && lstatSync(path).isFile());
  const claim={protocol,policy,actor:name(actor),operation:name(operation),snapshotId:snapshotId??null,
    nonce:randomBytes(24).toString("hex"),expires:new Date(Date.now()+300000).toISOString(),payloadDigest:hashCanonicalValue(record(payload))};
  const key=createPrivateKey({key:readFileSync(path),format:"der",type:"pkcs8"});
  return {claim,payload,signature:sign(null,wire(claim),key).toString("base64")};
}
