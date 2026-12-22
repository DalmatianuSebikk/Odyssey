import type {ChatArtifact,ConversationMessage} from "../contracts/types.ts";

type Kind=ChatArtifact["kind"];
interface Plan {
  kind:Kind;
  language:string;
  instruction:string;
  parent?:{messageId:string; artifact:ChatArtifact};
}
const edges='{"title":"…","edges":[{"from":"…","to":"…","label":"…"}]}';
const forms:Record<Kind,string>={
  chart:'{"title":"…","data":[{"label":"…","value":12}]}',
  timeline:'{"title":"…","events":[{"date":"…","label":"…","detail":"…"}]}',
  graph:edges, diagram:edges,
  html:"a single fenced html block with static semantic markup. No scripts, styles, forms or external resources",
  document:"a complete Markdown document beginning with a descriptive # heading",
  code:"a single complete file in a language-tagged fenced code block",
};

function requestedKind(q:string):Kind|null {
  if(/\b(?:report|brief|summary|notes|document) (?:about|on|covering|for)\b/i.test(q))return "document";
  if(/\bhtml\b/i.test(q))return "html";
  if(/\b(?:scripts?|code|program|configuration|config|python|javascript|typescript|json|yaml|toml|sql|css|\.py)\b/i.test(q))return "code";
  if(/\btimeline\b/i.test(q))return "timeline";
  if(/\b(?:diagram|flowchart|architecture|data[- ]flow)\b/i.test(q))return "diagram";
  if(/\b(?:relationship|network|dependency|knowledge|node|directed) graph\b/i.test(q))return "graph";
  if(/\b(?:chart|plot|graph|visualization)\b/i.test(q))return "chart";
  if(/\b(?:reports?|brief(?:ing)?|executive summary|investigation notes|summary document|checklist|document|memo|markdown|artifact|runbook|proposal)\b/i.test(q))return "document";
  return null;
}

export function keepInline(question:string){
  return /\b(?:do not|don't|never|without|no)\s+(?:\w+\s+){0,3}(?:generate|create|make|open|preview|artifact|chart|report)\b|\b(?:in chat only|inline only)\b/i.test(question.slice(0,512));
}

// Route the operator's request only. Never include request or answer text in trusted instructions.
export function planArtifact(question:string,previous?:ConversationMessage,distance=1):Plan|null {
  const q=question.trim().slice(0,512);
  if(keepInline(q))return null;
  const prior=previous?.role==="assistant" && !previous.attribution?.finding ? previous.attribution?.artifact : undefined;
  const revise=prior && /^(?:please\s+)?(?:revise|edit|refine|rewrite|update|change|shorten|expand|reformat|add|remove|replace|make (?:it|this|that))\b/i.test(q);
  const generate=/^(?:please\s+)?(?:(?:can|could|would|will) you\s+)?(?:please\s+)?(?:create|write|draft|build|make|produce|generate|draw|plot|render|prepare|show|give|provide|design|visualize|compose|output|return|format)\b/i.test(q);
  if(!revise && !generate)return null;
  const kind=revise?prior.kind:requestedKind(q);
  if(!kind)return null;
  const language=revise?prior.language:kind==="document"?"markdown":kind==="html"?"html":
    kind==="code"?q.match(/\b(python|javascript|typescript|json|yaml|toml|sql|css|ini|bash|xml)\b/i)?.[1]?.toLowerCase()??"text":"json";
  const format=["chart","timeline","graph","diagram"].includes(kind)
    ? "one JSON object using this shape with real supplied values, at most 32 entries: "+forms[kind] : forms[kind];
  const instruction="\nIf the requested deliverable is supported, "+(revise?"revise the answer "+distance+" assistant turn(s) back and ":"")+
    "return "+format+". Do not invent missing facts. If information is missing, ask in plain text.";
  return {kind,language,instruction,...(revise&&previous?{parent:{messageId:previous.messageId,artifact:prior}}:{})};
}

function visual(kind:Kind,body:string):boolean {
  try {
    const doc=JSON.parse(body);
    const text=(x:unknown)=>typeof x==="string" && x.trim().length>0 && x.length<=200;
    if(!doc||typeof doc!=="object" || (doc.title!==undefined&&!text(doc.title)))return false;
    const rows:unknown=kind==="chart"?doc.data:kind==="timeline"?doc.events:doc.edges;
    return Array.isArray(rows)&&rows.length>0&&rows.length<=32&&rows.every(row=>{
      if(!row||typeof row!=="object")return false;
      if(kind==="chart")return text(row.label)&&Number.isFinite(row.value);
      if(kind==="timeline")return text(row.date)&&text(row.label)&&(row.detail===undefined||text(row.detail));
      return text(row.from)&&text(row.to)&&(row.label===undefined||text(row.label));
    });
  }catch{return false;}
}

// Preserve the original reply verbatim. Offsets refer to its UTF-16 string, including CRLF.
export function describeArtifact(reply:string,id:string,plan:Plan|null):ChatArtifact|undefined {
  if(!reply.trim()||reply.length>64000||reply.startsWith("[SYNTHETIC MOCK"))return;
  const fences=[...reply.matchAll(/^[ \t]*\x60{3}([a-z0-9_+#.-]{0,24})[ \t]*\r?$/gim)];
  const open=fences[0],close=fences[1];
  if(open&&(!close||fences.length%2!==0||fences.at(-1)?.[1]))return;
  if(fences.length>2 && plan?.kind!=="document")return;
  const tag=open?.[1]?.toLowerCase()??"";
  const block=open&&close&&fences.length===2&&(plan?.kind!=="document"||tag==="markdown"||tag==="md");
  const start=block?open.index+open[0].length+1:reply.length-reply.trimStart().length;
  const end=block?close.index-(reply[close.index-2]==="\r"?2:1):reply.trimEnd().length;
  const content=reply.slice(start,end);
  if(!content.trim())return;
  let kind=plan?.kind;
  if(!kind) {
    if(block && (content.length>=160||content.split("\n").length>=8) && tag)
      kind=tag==="html"?"html":tag==="md"||tag==="markdown"?"document":"code";
    else if(!open&&content.length>=800&&/^# /.test(content)&&/^## /m.test(content))kind="document";
    else return;
  }
  const language=kind==="code"?tag||plan?.language||"text":kind==="html"?"html":kind==="document"?"markdown":"json";
  if(kind==="html"){
    if(!/^<(?:!doctype html|html|body|main|article|section|div|h[1-6]|p|table|header|ul|ol)\b/i.test(content))return;
  }else if(kind==="document"){
    if(!/^#{1,4}\s+\S/m.test(content)&&!/^[-*] /m.test(content)&&content.length<400)return;
  }else if(kind==="code"){
    if(language==="json"){
      try{JSON.parse(content);}catch{return;}
    }else if(!block&&!/^(?:[ \t]*(?:import |from |def |class |const |let |function |#!|\[.+\]|[a-z_][\w.-]*\s*[:=]))/im.test(content))return;
  }else if(!visual(kind,content))return;
  const parent=plan?.parent;
  return {kind,language,start,end,rootId:parent?.artifact.rootId??id,revision:(parent?.artifact.revision??0)+1,
    ...(parent?{previousId:parent.messageId}:{})};
}
