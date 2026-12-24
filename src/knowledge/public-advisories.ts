import { sha256Digest, type KnowledgeReferenceSource } from "../contracts/index.ts";
import { PUBLIC_ADVISORY_CAPABILITY, PUBLIC_ADVISORY_DATA_CLASS, PUBLIC_ADVISORY_SEARCH_DATA_CLASS } from "../chandra/policy.ts";
import type { ChandraSupervisor } from "../chandra/index.ts";
import type { MonolithStore } from "../monolith/index.ts";
import { createFetchHalTransport, readBoundedResponseText } from "../hal/provider/transport.ts";
import { strictJson } from "../extensions/defensive-import.ts";

export const advisoryIdPattern = /^CVE-\d{4}-\d{4,8}$/;
export const extractAdvisoryIds=(value:string)=>[...new Set([...value.matchAll(/\bCVE-\d{4}-\d{4,8}\b/g)].map(match=>match[0]))].slice(0,2);
export type AdvisorySource = "nvd" | "osv";
const MAX_BYTES = 512 * 1024;
const FRESH_MS = 24 * 60 * 60 * 1000;
type Dict = Record<string, unknown>;
const object=(value:unknown):Dict => value && typeof value==="object" && !Array.isArray(value)?value as Dict:{};
const array=(value:unknown):unknown[]=>Array.isArray(value)?value:[];
const text=(value:unknown,length=1000):string|null=>typeof value==="string"&&value.length?value.slice(0,length):null;
const endpoint=(id:string,source:AdvisorySource)=>source==="nvd"?`https://services.nvd.nist.gov/rest/json/cves/2.0?cveId=${id}`:`https://api.osv.dev/v1/vulns/${id}`;

/** Normalize only bounded public fields; the complete source bytes and their hash remain cached. */
export function projectPublicAdvisory(id:string,source:AdvisorySource,raw:string,stamp:string) {
  if(!advisoryIdPattern.test(id))throw Error("Expected a public CVE identifier.");
  const data=object(strictJson(raw,MAX_BYTES));
  if(source==="nvd"){
    const entries=array(data.vulnerabilities);
    if(entries.length!==1)throw Error("No exact NVD CVE record.");
    const record=object(object(entries[0]).cve);
    if(record.id!==id)throw Error("NVD identity mismatch.");
    const descriptions=array(record.descriptions).map(object);
    const metrics=object(record.metrics);
    const score=[...array(metrics.cvssMetricV40),...array(metrics.cvssMetricV31),...array(metrics.cvssMetricV30),...array(metrics.cvssMetricV2)].map(object)[0];
    const refs=array(record.references).map(object).map(row=>text(row.url,300)).filter(Boolean).slice(0,5);
    const affected=array(record.configurations).flatMap(configuration=>array(object(configuration).nodes)).flatMap(node=>array(object(node).cpeMatch)).map(object).slice(0,6).map(row=>({cpe:text(row.criteria,180),startIncluding:text(row.versionStartIncluding,80),startExcluding:text(row.versionStartExcluding,80),endIncluding:text(row.versionEndIncluding,80),endExcluding:text(row.versionEndExcluding,80),vulnerable:typeof row.vulnerable==="boolean"?row.vulnerable:null}));
    return {id,source,sourceUrl:endpoint(id,source),retrievedAt:stamp,digest:sha256Digest(raw),status:text(record.vulnStatus,80),published:text(record.published,40),modified:text(record.lastModified,40),description:text(descriptions.find(row=>row.lang==="en")?.value??descriptions[0]?.value,1100),severity:score?text(object(score.cvssData).baseSeverity??score.baseSeverity,40):null,score:score&&typeof object(score.cvssData).baseScore==="number"?object(score.cvssData).baseScore:null,kevAdded:text(record.cisaExploitAdd,40),affectedHints:affected,references:refs,limitation:"NVD record and bounded CPE hints. Confirm actual installed product, configuration and vendor build before deciding applicability."};
  }
  if(data.id!==id&&!array(data.aliases).includes(id))throw Error("OSV identity mismatch.");
  const packages=array(data.affected).map(object).slice(0,5).map(row=>({package:text(object(row.package).name,120),ecosystem:text(object(row.package).ecosystem,80),ranges:array(row.ranges).map(object).slice(0,3).map(range=>({type:text(range.type,30),events:array(range.events).map(object).slice(0,6).map(event=>({introduced:text(event.introduced,80),fixed:text(event.fixed,80),lastAffected:text(event.last_affected,80),limit:text(event.limit,80)}))}))}));
  return {id,source,sourceUrl:endpoint(id,source),retrievedAt:stamp,digest:sha256Digest(raw),recordId:text(data.id,100),published:text(data.published,40),modified:text(data.modified,40),withdrawn:text(data.withdrawn,40),description:text(data.summary??data.details,1100),affectedHints:packages,references:array(data.references).map(object).map(row=>text(row.url,300)).filter(Boolean).slice(0,5),limitation:"Bounded OSV package and range hints. Match the exact ecosystem, inventory and patch evidence independently."};
}
export type PublicAdvisory=ReturnType<typeof projectPublicAdvisory>;

export function cachedAdvisories(store:MonolithStore,id:string):PublicAdvisory[] {
  if(!advisoryIdPattern.test(id))return [];
  return store.publicAdvisories(id).flatMap(row=>{
    if((row.source!=="nvd"&&row.source!=="osv")||sha256Digest(row.body)!==row.digest)return [];
    try{return [projectPublicAdvisory(id,row.source,row.body,row.stamp)];}catch{return [];}
  });
}

export function publicAdvisoryReferences(store:MonolithStore,ids:readonly string[]):KnowledgeReferenceSource[]{
  return [...new Set(ids.filter(id=>advisoryIdPattern.test(id)))].slice(0,2).flatMap(id=>cachedAdvisories(store,id).map(record=>{
    const content=JSON.stringify({id:record.id,source:record.source,retrievedAt:record.retrievedAt,sourceRevision:record.digest,modified:record.modified,description:record.description?.slice(0,600),affectedHints:record.affectedHints.slice(0,2),limitation:record.limitation});
    return {referenceId:`public-advisory:${record.source}:${id}`,extensionId:"knowledge-pack.odyssey-public-advisory-cache",extensionType:"knowledge-pack",extensionVersion:"1.0.0",sourceId:record.sourceUrl,sourceRevision:record.digest,licence:"NOASSERTION",title:`${record.source.toUpperCase()} ${id}`,content,contentHash:sha256Digest(content),categories:["method-cve-advisory"],priority:5,limitations:[record.limitation]};
  }));
}

/** A public-ID read, independent of provider and assessment-target egress. */
export async function lookupPublicAdvisory(input:{store:MonolithStore;supervisor:ChandraSupervisor;missionId:string;id:string;source:AdvisorySource;online:boolean;force?:boolean;signal?:AbortSignal;current?:()=>boolean;fetchImpl?:typeof fetch}) {
  const {store,supervisor,id,source,online,missionId}=input;
  if(!advisoryIdPattern.test(id)||(!["nvd","osv"].includes(source)))throw Error("Invalid public CVE lookup.");
  const cached=cachedAdvisories(store,id).find(row=>row.source===source);
  const stale=!cached||!Number.isFinite(Date.parse(cached.retrievedAt))||Date.now()-Date.parse(cached.retrievedAt)>FRESH_MS;
  if(!online||(!stale&&!input.force))return {status:cached?"cached":"unavailable",stale,record:cached??null};
  if(input.signal?.aborted||input.current?.()===false)throw Error("Advisory request cancelled.");
  const url=endpoint(id,source);
  const transport=createFetchHalTransport({...(input.fetchImpl?{fetchImpl:input.fetchImpl}:{}),authorizeEgress:request=>{
    const gate=supervisor.authorizeProviderEgress({missionId,runId:null,endpoint:request.url,dataClass:PUBLIC_ADVISORY_DATA_CLASS,model:"public-advisory",capability:PUBLIC_ADVISORY_CAPABILITY,now:new Date().toISOString()});
    store.recordAudit(gate.audit);
    if(request.method!=="GET"||request.body!==null||request.url!==url||input.current?.()===false)return {allowed:false,canonicalEndpoint:null,reasonCode:"public-advisory-request-denied",reason:"Exact public advisory read required."};
    return gate;
  }});
  const reply=await transport({url,method:"GET",headers:{accept:"application/json"},body:null,timeoutMs:10000,metadata:{missionId,runId:null,conversationId:null,operation:"public-advisory",dataClass:PUBLIC_ADVISORY_DATA_CLASS,model:"public-advisory"},...(input.signal?{signal:input.signal}:{})});
  if(!reply.ok||reply.response.status!==200){if(reply.ok)await reply.response.body?.cancel().catch(()=>{});return {status:cached?"stale-cache":"unavailable",stale:true,record:cached??null};}
  try{
    const raw=await readBoundedResponseText(reply.response,MAX_BYTES);const stamp=new Date().toISOString();
    const record=projectPublicAdvisory(id,source,raw,stamp);
    if(input.signal?.aborted||input.current?.()===false)throw Error("Advisory request cancelled.");
    store.savePublicAdvisory(id,source,stamp,record.digest,raw);
    return {status:"refreshed",stale:false,record};
  }catch{return {status:cached?"stale-cache":"unavailable",stale:true,record:cached??null};}
}
/** Keyword and package searches on the same fixed public endpoints (ADR 0096). Only a name the operator or the model wrote leaves the machine. */
export type AdvisorySearchKind = "keyword" | "product";
export const ADVISORY_ECOSYSTEMS = ["npm", "PyPI", "Go", "crates.io", "Maven", "RubyGems", "NuGet", "Packagist", "Hex", "Pub", "ConanCenter", "Debian", "Alpine"] as const;
export const ADVISORY_SEARCH_RESULTS = 20;
export const advisoryKeywordPattern = /^[A-Za-z0-9][A-Za-z0-9 .,:;_+@#()/&'\-]{1,159}$/;
export const advisoryPackageNamePattern = /^[A-Za-z0-9@_][A-Za-z0-9@_./\-]{0,119}$/;

/** The one request a search may send: a keyword reaches the NVD search form of the CVE endpoint, a package reaches the OSV query endpoint. */
export function advisorySearchRequest(kind:AdvisorySearchKind,query:string,ecosystem?:string):{url:string;method:"GET"|"POST";body:string|null} {
  if(kind==="keyword"){
    if(!advisoryKeywordPattern.test(query))throw Error("A keyword search is two to one hundred sixty characters of product or vulnerability text.");
    return {url:`https://services.nvd.nist.gov/rest/json/cves/2.0?keywordSearch=${encodeURIComponent(query)}&resultsPerPage=${ADVISORY_SEARCH_RESULTS}`,method:"GET",body:null};
  }
  if(!advisoryPackageNamePattern.test(query)||(ecosystem!==undefined&&!(ADVISORY_ECOSYSTEMS as readonly string[]).includes(ecosystem)))throw Error("A product search names a package and a known ecosystem.");
  return {url:"https://api.osv.dev/v1/query",method:"POST",body:JSON.stringify(ecosystem===undefined?{package:{name:query}}:{package:{name:query,ecosystem}})};
}

/** Bounded public fields only: ids, a short summary and, for a package, the versions that fix each record. */
export function projectAdvisorySearch(kind:AdvisorySearchKind,raw:string) {
  const data=object(strictJson(raw,MAX_BYTES));
  if(kind==="keyword"){
    const rows=array(data.vulnerabilities).map(object).map(row=>object(row.cve));
    const total=typeof data.totalResults==="number"?data.totalResults:rows.length;
    const descriptions=(record:Dict)=>array(record.descriptions).map(object);
    return {kind,total,truncated:total>rows.length,results:rows.slice(0,ADVISORY_SEARCH_RESULTS).flatMap(record=>{
      const metrics=object(record.metrics);
      const score=[...array(metrics.cvssMetricV40),...array(metrics.cvssMetricV31),...array(metrics.cvssMetricV30),...array(metrics.cvssMetricV2)].map(object)[0];
      const id=text(record.id,32);
      return id?[{id,severity:score?text(object(score.cvssData).baseSeverity??score.baseSeverity,40):null,score:score&&typeof object(score.cvssData).baseScore==="number"?object(score.cvssData).baseScore:null,published:text(record.published,40),summary:text(descriptions(record).find(row=>row.lang==="en")?.value??descriptions(record)[0]?.value,300)}]:[];
    })};
  }
  const vulns=array(data.vulns).map(object);
  return {kind,total:vulns.length,truncated:typeof data.nextPageToken==="string"&&data.nextPageToken.length>0,results:vulns.slice(0,ADVISORY_SEARCH_RESULTS).flatMap(vuln=>{
    const aliases=array(vuln.aliases).filter((value):value is string=>typeof value==="string"&&value.startsWith("CVE-"));
    const id=text(vuln.id,100)??aliases[0];
    return id?[{id,aliases:aliases.slice(0,3),summary:text(vuln.summary??vuln.details,300),fixed:[...new Set(array(vuln.affected).map(object).flatMap(row=>array(row.ranges)).map(object).flatMap(range=>array(range.events)).map(object).flatMap(event=>typeof event.fixed==="string"?[event.fixed]:[]))].slice(0,6)}]:[];
  })};
}
export type AdvisorySearch=ReturnType<typeof projectAdvisorySearch>;

/** A public search read through the advisory egress route; each request is authorized and audited. */
export async function searchPublicAdvisories(input:{store:MonolithStore;supervisor:ChandraSupervisor;missionId:string;kind:AdvisorySearchKind;query:string;ecosystem?:string;signal?:AbortSignal;current?:()=>boolean;fetchImpl?:typeof fetch}):Promise<AdvisorySearch|null> {
  const {store,supervisor,missionId}=input;
  const plan=advisorySearchRequest(input.kind,input.query,input.ecosystem);
  if(input.signal?.aborted||input.current?.()===false)throw Error("Advisory request cancelled.");
  const transport=createFetchHalTransport({...(input.fetchImpl?{fetchImpl:input.fetchImpl}:{}),authorizeEgress:request=>{
    const gate=supervisor.authorizeProviderEgress({missionId,runId:null,endpoint:request.url,dataClass:PUBLIC_ADVISORY_SEARCH_DATA_CLASS,model:"public-advisory",capability:PUBLIC_ADVISORY_CAPABILITY,now:new Date().toISOString()});
    store.recordAudit(gate.audit);
    if(request.method!==plan.method||request.body!==plan.body||request.url!==plan.url||input.current?.()===false)return {allowed:false,canonicalEndpoint:null,reasonCode:"public-advisory-request-denied",reason:"Exact public advisory search request required."};
    return gate;
  }});
  const reply=await transport({url:plan.url,method:plan.method,headers:plan.body===null?{accept:"application/json"}:{"content-type":"application/json",accept:"application/json"},body:plan.body,timeoutMs:15000,metadata:{missionId,runId:null,conversationId:null,operation:"public-advisory-search",dataClass:PUBLIC_ADVISORY_SEARCH_DATA_CLASS,model:"public-advisory"},...(input.signal?{signal:input.signal}:{})});
  if(!reply.ok||reply.response.status!==200){if(reply.ok)await reply.response.body?.cancel().catch(()=>{});return null;}
  try{return projectAdvisorySearch(input.kind,await readBoundedResponseText(reply.response,MAX_BYTES));}catch{return null;}
}

