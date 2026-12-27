import {node} from "./cases.js";
import {createCopyButton} from "/markdown.js";

const kinds={skill:"Skill",pack:"Knowledge pack",mcp:"MCP read",tool:"Tool"};
const stages={included:"In context",reading:"Reading",approval:"Awaiting approval",running:"Running",
  completed:"Done",blocked:"Blocked",failed:"Failed"};

const TOOL_META={
  odyssey_python:{badge:"PYTHON",label:"Python Script",lang:"py"},
  odyssey_worker_python:{badge:"PYTHON",label:"Python Script",lang:"py"},
  odyssey_command:{badge:"SHELL",label:"Shell Command",lang:"sh"},
  odyssey_worker_command:{badge:"SHELL",label:"Shell Command",lang:"sh"},
  odyssey_mcp_call:{badge:"MCP",label:"MCP Tool",lang:"mcp"},
  odyssey_mcp_list:{badge:"MCP",label:"MCP Catalog",lang:"mcp"},
  odyssey_cve_lookup:{badge:"CVE",label:"CVE Lookup",lang:""},
  odyssey_advisory_search:{badge:"ADVISORY",label:"Advisory Search",lang:""},
  odyssey_harness_status:{badge:"STATUS",label:"Workspace Status",lang:""},
  odyssey_verify_detection:{badge:"VERIFY",label:"Detection Check",lang:""},
  odyssey_propose_workflow:{badge:"PLAN",label:"Workflow Proposal",lang:""},
};

function toolPresentation(kind,name){
  const mapped=TOOL_META[name];
  if(mapped)return mapped;
  return {badge:(kinds[kind]||"Tool").toUpperCase(),label:name,lang:""};
}

function formatLineCount(text){
  const lines=text.split("\n").length;
  return lines===1?"1 line":`${lines} lines`;
}

// Keep the live nodes through rerenders. Nothing here enters history, model context or browser storage.
export function startTurnActivity(){
  const started=performance.now();
  const status=node("span",null,"turn-status");
  status.dataset.phase="waiting";
  const dot=node("span",null,"turn-dot");
  dot.setAttribute("aria-hidden","true");
  const phase=node("span","Waiting for model…");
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
      phase.textContent="Waiting for model…";
      return;
    }
    if(idleSecs!==null&&idleSecs>=10){
      status.dataset.phase="stalled";
      if(livePhase==="thinking")phase.textContent=`Reasoning · waiting (${idleSecs}s idle)`;
      else if(livePhase==="tool-call"){
        const meta=liveToolName?toolPresentation("tool",liveToolName):null;
        phase.textContent=`Preparing ${meta?meta.label:"tool"} · waiting (${idleSecs}s idle)`;
      }else phase.textContent=`Writing reply · waiting (${idleSecs}s idle)`;
      return;
    }
    if(livePhase==="thinking"){
      status.dataset.phase="thinking";
      phase.textContent=liveThinkingChars>0?`Reasoning · ${formatChars(liveThinkingChars)} chars`:"Reasoning…";
    }else if(livePhase==="tool-call"){
      status.dataset.phase="tool-call";
      const meta=liveToolName?toolPresentation("tool",liveToolName):null;
      const target=meta?meta.label:"tool call";
      phase.textContent=liveToolChars>0?`Preparing ${target} · ${formatChars(liveToolChars)} chars`:`Preparing ${target}…`;
    }else{
      status.dataset.phase="responding";
      phase.textContent=liveTextChars>0?`Writing reply · ${formatChars(liveTextChars)} chars`:"Writing reply…";
    }
  }

  const timer=setInterval(()=>{
    clock.textContent=Math.floor((performance.now()-started)/1000)+"s";
    renderLiveStatus();
  },1000);

  const panel=node("details",null,"turn-activity");
  const summary=node("summary","Activity");

  // Polished live collapsible Thinking block with pulsing orb & shimmer label.
  const thinkingBox=node("details",null,"turn-thinking");
  thinkingBox.dataset.active="false";
  const thinkingSummary=node("summary",null,"turn-thinking-summary");
  const thinkOrb=node("span",null,"turn-think-orb");
  thinkOrb.setAttribute("aria-hidden","true");
  const thinkLabel=node("span","Thinking…","turn-think-label");
  thinkingSummary.append(thinkOrb,thinkLabel);
  const thinkingPre=node("pre",null,"turn-thinking-body");
  thinkingBox.append(thinkingSummary,thinkingPre);
  thinkingBox.open=true;
  thinkingBox.hidden=true;
  let thinkingText="";
  let thinkingOpen=false;
  let thinkingPhaseStart=null;
  let thinkingAccumulatedMs=0;
  let thinkingCharsRendered=0;

  const list=node("ul",null,"turn-tool-list");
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
      thinkingBox.dataset.active="true";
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
    thinkLabel.textContent=`Thinking… ${(totalMs/1000).toFixed(1)}s`;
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
      thinkingBox.dataset.active="false";
      thinkLabel.textContent=`Thought for ${(thinkingAccumulatedMs/1000).toFixed(1)}s`;
      thinkingBox.open=false;
    }
  }

  function record({kind,name,state,callId,detail,output,durationMs}){
    if(!Object.hasOwn(kinds,kind)||!Object.hasOwn(stages,state)||typeof name!=="string"||
       !/^[a-zA-Z0-9._-]{1,128}$/.test(name))return;
    const key=typeof callId==="string"&&callId?callId:kind+":"+name;
    const meta=toolPresentation(kind,name);
    let entry=rows.get(key);
    if(!entry){
      const row=node("li",null,"turn-tool-card");
      const head=node("div",null,"turn-tool-head");
      const badge=node("span",meta.badge,"turn-tool-badge mono");
      if(meta.lang)badge.dataset.lang=meta.lang;
      const title=node("span",meta.label,"turn-tool-title");
      title.title=name;
      const statusWrap=node("span",null,"turn-tool-state");
      const stateDot=node("span",null,"turn-tool-dot");
      stateDot.setAttribute("aria-hidden","true");
      const stateText=node("span");
      statusWrap.append(stateDot,stateText);
      head.append(badge,title,statusWrap);
      row.append(head);
      entry={row,label:statusWrap,stateText,detailPre:null,detailWrap:null,outputEl:null,outputSummary:null};
      rows.set(key,entry);
      list.append(row);
    }
    if(typeof detail==="string"&&detail){
      if(!entry.detailWrap){
        const wrap=node("div",null,"turn-tool-code-wrap");
        const bar=node("div",null,"turn-tool-code-bar");
        const caption=node("span",meta.lang==="py"?"Python":meta.lang==="sh"?"Command":"Input","mono");
        const pre=node("pre",detail,"turn-tool-code mono");
        bar.append(caption,createCopyButton(()=>pre.textContent||"","Copy"));
        wrap.append(bar,pre);
        entry.detailWrap=wrap;
        entry.detailPre=pre;
        entry.row.append(wrap);
      }else{
        entry.detailPre.textContent=detail;
      }
    }
    if(typeof output==="string"&&output){
      if(!entry.outputEl){
        const outDetails=node("details",null,"turn-tool-output");
        const outSum=node("summary",`Output · ${formatLineCount(output)}`);
        const outBar=node("div",null,"turn-tool-out-bar");
        const outPre=node("pre",output,"mono");
        outBar.append(createCopyButton(()=>outPre.textContent||"","Copy output"));
        outDetails.append(outSum,outBar,outPre);
        entry.outputEl=outDetails;
        entry.outputSummary=outSum;
        entry.row.append(outDetails);
      }else{
        const pre=entry.outputEl.querySelector("pre");
        if(pre)pre.textContent=output;
        if(entry.outputSummary)entry.outputSummary.textContent=`Output · ${formatLineCount(output)}`;
      }
    }
    const durSuffix=typeof durationMs==="number"&&Number.isFinite(durationMs)
      ? ` · ${durationMs<1000?`${Math.round(durationMs)}ms`:`${(durationMs/1000).toFixed(1)}s`}` : "";
    entry.stateText.textContent=stages[state]+durSuffix;
    entry.label.dataset.state=state;
    entry.row.dataset.state=state;
    panel.hidden=false;
    summary.textContent=`Activity · ${rows.size} step${rows.size===1?"":"s"}`;
    if(state==="approval"){
      livePhase="approval";
      liveLabel="Awaiting approval";
      renderLiveStatus();
    }else if(state==="running"){
      livePhase="tool";
      liveLabel=`Running ${meta.label}…`;
      renderLiveStatus();
    }else if(state==="reading"){
      livePhase="tool";
      liveLabel=`Reading ${meta.label}…`;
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
        entry.row.dataset.state="interrupted";
        entry.stateText.textContent="Unconfirmed";
      }
    }
    if(metrics){
      panel.append(node("pre",metrics,"mono turn-metrics"));
      panel.hidden=false;
    }
    panel.open=false;
    const seconds=(performance.now()-started)/1000;
    const parts=[];
    if(thinkingText)parts.push("Thought");
    if(rows.size)parts.push(`${rows.size} step${rows.size===1?"":"s"}`);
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
