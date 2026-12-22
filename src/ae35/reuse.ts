import {randomUUID} from "node:crypto";
import {hashCanonicalValue,sha256Digest} from "../contracts/canonical.ts";
import type {ConversationMessage,KnowledgeReferenceSource} from "../contracts/index.ts";
import type {ReuseMode,ReuseReport} from "../contracts/working-context.ts";
import {indexMarkdownSections} from "../knowledge/markdown-sections.ts";
import {estimateStructuredUnits} from "./estimator.ts";

type Index=ReturnType<typeof indexMarkdownSections>;
type Frame={units:number;digest:string};
interface Session {
  scope:string;
  through:number;
  expires:number;
  prefix:string|null;
  frames:Map<string,Frame>;
  indexes:Map<string,{value:Index;bytes:number}>;
}
const stores=new WeakMap<object,Map<string,Session>>();
export function clearReuse(store:object){stores.delete(store)}
const lifetime=300_000;
const maxBytes=512*1024;

// Cache derived values only. A transaction reads the preceding committed
// generation, builds a private successor and publishes after SQLite CAS.
export function beginReuse(store:object,id:string,scope:string,through:number,mode:ReuseMode,
    prefixEligible:boolean,reset:boolean,now=Date.now()) {
  const sessions=stores.get(store)??new Map<string,Session>();
  stores.set(store,sessions);
  const last=sessions.get(id);
  const expired=!!last && (last.expires<=now||now<last.expires-lifetime);
  const enabled=mode!=="off";
  const old=enabled&&!reset&&!expired&&last?.through===through&&last.scope===scope?last:null;
  const requested=mode==="prefix"||mode==="verify";
  const prefix=requested&&prefixEligible ? old?.prefix??randomUUID() : null;
  const report:ReuseReport={mode,expired,
    invalidation:!enabled?"Disabled":reset?"Task or correction boundary":expired?"Time limit":!last?"Cold start":
      last.scope!==scope?"Configuration or scope changed":last.through!==through?"Sequence changed":"None",historyHits:0,historyBuilt:0,evidenceHits:0,evidenceBuilt:0,
    verified:false,prefix:!requested?"off":prefix?"unsupported":"excluded"};
  const frames:Session["frames"]=new Map();
  const indexes=new Map(old?.indexes);
  let bytes=[...indexes.values()].reduce((sum,item)=>sum+item.bytes,0);
  function frame(m:ConversationMessage){
    const digest=hashCanonicalValue([m.role,m.content]);
    const key=hashCanonicalValue([m.sequence,m.messageId,digest]);
    const present=frames.get(key);
    if(present)return present;
    const prior=old?.frames.get(key);
    if(prior)report.historyHits++; else report.historyBuilt++;
    const value=prior??{digest,units:estimateStructuredUnits({role:m.role,content:m.content})};
    frames.set(key,value);
    return value;
  }
  function index(dependencies:string,d:KnowledgeReferenceSource):Index {
    if(!enabled || d.extensionType==="mcp-server" || d.extensionId==="knowledge-pack.inline" ||
        d.contentHash!==sha256Digest(d.content))return indexMarkdownSections(d);
    const key=hashCanonicalValue([dependencies,d]);
    const prior=indexes.get(key);
    if(prior){
      indexes.delete(key);indexes.set(key,prior);
      report.evidenceHits++;
      return prior.value;
    }
    const value=indexMarkdownSections(d);
    report.evidenceBuilt++;
    const size=new TextEncoder().encode(JSON.stringify(value)).length;
    if(size<=maxBytes){
      while(indexes.size>=32||bytes+size>maxBytes){
        const oldest=indexes.keys().next().value!;
        bytes-=indexes.get(oldest)!.bytes;
        indexes.delete(oldest);
      }
      indexes.set(key,{value,bytes:size});
      bytes+=size;
    }
    return value;
  }
  function publish(){
    sessions.delete(id);
    if(!enabled)return;
    if(sessions.size>=16)sessions.delete(sessions.keys().next().value!);
    sessions.set(id,{through:through+2,scope,frames,indexes,prefix,expires:old?.expires??now+lifetime});
  }
  return {frame,index,report,prefix,publish};
}
