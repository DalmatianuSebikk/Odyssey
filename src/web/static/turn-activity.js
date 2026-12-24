import {node} from "./cases.js";

const kinds={skill:"Skill",pack:"Knowledge pack",mcp:"MCP read",tool:"Tool"};
const stages={included:"In context",reading:"Reading",approval:"Awaiting approval",running:"Running",
  completed:"Completed",blocked:"Blocked",failed:"Failed"};

// Keep the live nodes through rerenders. Nothing here enters history, model context or browser storage.
export function startTurnActivity(){
  const started=performance.now();
  const status=node("span",null,"turn-status");
  status.dataset.phase="thinking";
  const dot=node("span",null,"turn-dot");
  dot.setAttribute("aria-hidden","true");
  const phase=node("span","Thinking");
  phase.setAttribute("role","status");
  const clock=node("span","0s","mono");
  clock.setAttribute("aria-hidden","true");
  status.append(dot,phase,clock);
  const timer=setInterval(()=>{clock.textContent=Math.floor((performance.now()-started)/1000)+"s";},1000);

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

  function setPhase(kind,text){
    status.dataset.phase=kind;
    phase.textContent=text;
  }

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
    setPhase("thinking","Thinking");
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
    if(state==="approval")setPhase("waiting","Awaiting approval");
    else if(state==="running")setPhase("tool",`Running ${name}`);
    else if(state==="reading")setPhase("tool",`Reading ${name}`);
    else setPhase("thinking","Thinking");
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
    think: appendThinking,
    finish,
    respond(){
      closeThinking();
      setPhase("responding","Responding");
    },
  };
}
