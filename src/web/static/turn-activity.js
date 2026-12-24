import {node} from "./cases.js";

const kinds={skill:"Skill",pack:"Knowledge pack",mcp:"MCP read",tool:"Tool"};
const stages={included:"In context",reading:"Reading",approval:"Awaiting approval",running:"Running",
  completed:"Completed",blocked:"Blocked",failed:"Failed"};

// Keep the live nodes through rerenders. Nothing here enters history, model context or browser storage.
export function startTurnActivity(){
  const started=performance.now();
  const status=node("span",null,"turn-status");
  status.dataset.phase="waiting";
  const dot=node("span",null,"turn-dot");
  dot.setAttribute("aria-hidden","true");
  const phase=node("span","Waiting for provider…");
  phase.setAttribute("role","status");
  const clock=node("span","0s","mono");
  clock.setAttribute("aria-hidden","true");
  status.append(dot,phase,clock);

  let livePhase="waiting";
  let liveToolName="";
  let liveLabel="";
  let lastTokenAt=0;
  let liveThinkingChars=0;
  let liveToolChars=0;
  let liveTextChars=0;

  function formatChars(n){
    if(n>=1000)return `${(n/1000).toFixed(1)}k`;
    return `${n}`;
  }

  function renderLiveStatus(){
    if(livePhase==="tool"||livePhase==="approval"){
      status.dataset.phase=livePhase==="approval"?"waiting":"tool";
      phase.textContent=liveLabel;
      return;
    }
    const now=performance.now();
    const idleSecs=lastTokenAt>0?Math.floor((now-lastTokenAt)/1000):null;
    if(livePhase==="waiting"){
      status.dataset.phase="waiting";
      phase.textContent="Waiting for provider…";
      return;
    }
    if(idleSecs!==null&&idleSecs>=10){
      status.dataset.phase="stalled";
      if(livePhase==="thinking")phase.textContent=`Thinking · waiting for next token (${idleSecs}s idle)`;
      else if(livePhase==="tool-call")phase.textContent=`Preparing ${liveToolName||"tool"} · waiting (${idleSecs}s idle)`;
      else phase.textContent=`Responding · waiting for next token (${idleSecs}s idle)`;
      return;
    }
    if(livePhase==="thinking"){
      status.dataset.phase="thinking";
      phase.textContent=liveThinkingChars>0?`Thinking · live (${formatChars(liveThinkingChars)})`:"Thinking · live";
    }else if(livePhase==="tool-call"){
      status.dataset.phase="tool-call";
      const target=liveToolName||"tool call";
      phase.textContent=liveToolChars>0?`Preparing ${target} · live (${formatChars(liveToolChars)})`:`Preparing ${target} · live`;
    }else{
      status.dataset.phase="responding";
      phase.textContent=liveTextChars>0?`Responding · live (${formatChars(liveTextChars)})`:"Responding · live";
    }
  }

  const timer=setInterval(()=>{
    clock.textContent=Math.floor((performance.now()-started)/1000)+"s";
    renderLiveStatus();
  },1000);

  const panel=node("details",null,"turn-activity");
  const summary=node("summary","Activity");

  // Live collapsible Thinking block (populated by SSE `thinking` frames or inline <think> tags).
  const thinkingBox=node("details",null,"turn-thinking");
  const thinkingSummary=node("summary","Thinking…");
  const thinkingPre=node("pre",null,"mono");
  thinkingBox.append(thinkingSummary,thinkingPre);
  thinkingBox.open=true;
  thinkingBox.hidden=true;
  let thinkingText="";
  let thinkingOpen=false;
  let thinkingPhaseStart=null;
  let thinkingAccumulatedMs=0;
  let thinkingCharsRendered=0;

  const list=node("ul");
  list.setAttribute("aria-live","polite");
  list.setAttribute("aria-label","Activity for this reply");
  panel.append(summary,thinkingBox,list);
  panel.open=true;
  panel.hidden=true;
  const rows=new Map();

  function appendThinking(chunk){
    if(typeof chunk!=="string"||!chunk)return;
    if(!thinkingOpen){
      thinkingOpen=true;
      thinkingPhaseStart=performance.now();
      thinkingBox.open=true;
    }
    thinkingText+=chunk;
    if(thinkingText.length>65536){
      thinkingText=thinkingText.slice(-65536);
      thinkingPre.textContent="…\n"+thinkingText;
      thinkingCharsRendered=thinkingText.length;
    }else{
      thinkingPre.append(chunk);
      thinkingCharsRendered+=chunk.length;
    }
    thinkingPre.scrollTop=thinkingPre.scrollHeight;
    thinkingBox.hidden=false;
    panel.hidden=false;
    const totalMs=thinkingAccumulatedMs+(thinkingPhaseStart!==null?performance.now()-thinkingPhaseStart:0);
    thinkingSummary.textContent=`Thinking… (${(totalMs/1000).toFixed(1)}s)`;
    livePhase="thinking";
    liveThinkingChars=Math.max(liveThinkingChars,thinkingCharsRendered);
    lastTokenAt=performance.now();
    renderLiveStatus();
  }

  function recordProgress(payload){
    if(!payload||typeof payload!=="object")return;
    const p=payload.phase;
    if(p!=="waiting"&&p!=="thinking"&&p!=="tool-call"&&p!=="responding")return;
    if(typeof payload.toolName==="string"&&/^[a-zA-Z0-9._-]{1,128}$/.test(payload.toolName)){
      liveToolName=payload.toolName;
    }
    if(typeof payload.thinkingChars==="number"&&Number.isFinite(payload.thinkingChars)){
      liveThinkingChars=Math.max(0,payload.thinkingChars);
    }
    if(typeof payload.toolChars==="number"&&Number.isFinite(payload.toolChars)){
      liveToolChars=Math.max(0,payload.toolChars);
    }
    if(typeof payload.textChars==="number"&&Number.isFinite(payload.textChars)){
      liveTextChars=Math.max(0,payload.textChars);
    }
    if(p==="waiting"){
      livePhase="waiting";
      liveToolName="";
      lastTokenAt=0;
      liveThinkingChars=0;
      liveToolChars=0;
      liveTextChars=0;
    }else{
      if(p==="tool-call")closeThinking();
      livePhase=p;
      if(typeof payload.tokenEvents==="number"&&payload.tokenEvents>0){
        lastTokenAt=performance.now();
      }
    }
    renderLiveStatus();
  }

  function closeThinking(){
    if(thinkingOpen){
      if(thinkingPhaseStart!==null)thinkingAccumulatedMs+=performance.now()-thinkingPhaseStart;
      thinkingPhaseStart=null;
      thinkingOpen=false;
      thinkingSummary.textContent=`Thought for ${(thinkingAccumulatedMs/1000).toFixed(1)}s`;
      thinkingBox.open=false;
    }
  }

  function record({kind,name,state,callId,detail,output,durationMs}){
    if(!Object.hasOwn(kinds,kind)||!Object.hasOwn(stages,state)||typeof name!=="string"||
       !/^[a-zA-Z0-9._-]{1,128}$/.test(name))return;
    const key=typeof callId==="string"&&callId?callId:kind+":"+name;
    let entry=rows.get(key);
    if(!entry){
      const row=node("li");
      const head=node("div",null,"turn-tool-head");
      const label=node("span");
      head.append(node("span",kinds[kind],"turn-tool-kind"),node("code",name),label);
      row.append(head);
      entry={row,label,detailEl:null,outputEl:null};
      rows.set(key,entry);
      list.append(row);
    }
    if(typeof detail==="string"&&detail){
      if(!entry.detailEl){
        entry.detailEl=node("code",detail,"turn-tool-detail");
        entry.row.append(entry.detailEl);
      }else{
        entry.detailEl.textContent=detail;
      }
    }
    if(typeof output==="string"&&output){
      if(!entry.outputEl){
        const outDetails=node("details",null,"turn-tool-output");
        outDetails.append(node("summary","Output"),node("pre",output,"mono"));
        entry.outputEl=outDetails;
        entry.row.append(outDetails);
      }else{
        const pre=entry.outputEl.querySelector("pre");
        if(pre)pre.textContent=output;
      }
    }
    const durSuffix=typeof durationMs==="number"&&Number.isFinite(durationMs)
      ? ` · ${durationMs<1000?`${Math.round(durationMs)}ms`:`${(durationMs/1000).toFixed(1)}s`}` : "";
    entry.label.textContent=stages[state]+durSuffix;
    entry.label.dataset.state=state;
    panel.hidden=false;
    summary.textContent="Activity · "+rows.size;
    if(state==="approval"){
      livePhase="approval";
      liveLabel="Awaiting approval";
      renderLiveStatus();
    }else if(state==="running"){
      livePhase="tool";
      liveLabel=`Running ${name}`;
      renderLiveStatus();
    }else if(state==="reading"){
      livePhase="tool";
      liveLabel=`Reading ${name}`;
      renderLiveStatus();
    }else{
      livePhase="waiting";
      lastTokenAt=0;
      renderLiveStatus();
    }
  }

  function finish(metrics){
    clearInterval(timer);
    closeThinking();
    status.hidden=true;
    for(const entry of rows.values()){
      if(["approval","reading","running"].includes(entry.label.dataset.state)){
        entry.label.dataset.state="interrupted";
        entry.label.textContent="Unconfirmed";
      }
    }
    if(metrics){
      panel.append(node("pre",metrics,"mono"));
      panel.hidden=false;
    }
    panel.open=false;
    const seconds=(performance.now()-started)/1000;
    const parts=[];
    if(thinkingText)parts.push("Thought");
    if(rows.size)parts.push(`${rows.size} tool${rows.size===1?"":"s"}`);
    const heading=parts.length?parts.join(" · "):"Response metrics";
    summary.textContent=`${heading} · ${seconds<.1?"<0.1":seconds.toFixed(1)}s`;
    return panel.hidden?null:panel;
  }

  return {
    status,
    panel,
    record,
    progress: recordProgress,
    think: appendThinking,
    markDelta(chars){
      livePhase="responding";
      if(typeof chars==="number"&&chars>0)liveTextChars+=chars;
      lastTokenAt=performance.now();
      renderLiveStatus();
    },
    finish,
    respond(){
      closeThinking();
      livePhase="responding";
      lastTokenAt=performance.now();
      renderLiveStatus();
    },
  };
}
