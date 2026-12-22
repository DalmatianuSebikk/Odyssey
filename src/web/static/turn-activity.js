import {node} from "./cases.js";

const kinds={skill:"Skill",pack:"Knowledge pack",mcp:"MCP read",tool:"MCP function"};
const stages={included:"In context",reading:"Reading",approval:"Awaiting approval",running:"Running",
  completed:"Completed",blocked:"Blocked",failed:"Failed"};

// Keep the live nodes through rerenders. Nothing here enters history, model context or browser storage.
export function startTurnActivity(){
  const started=performance.now();
  const status=node("span",null,"turn-status");
  const phase=node("span","Thinking");
  phase.setAttribute("role","status");
  const clock=node("span","0s","mono");
  clock.setAttribute("aria-hidden","true");
  status.append(phase,clock);
  const timer=setInterval(()=>{clock.textContent=Math.floor((performance.now()-started)/1000)+"s";},1000);

  const panel=node("details",null,"turn-activity");
  const summary=node("summary","Activity");
  const list=node("ul");
  list.setAttribute("aria-live","polite");
  list.setAttribute("aria-label","Activity for this reply");
  panel.append(summary,list);
  panel.open=true;
  panel.hidden=true;
  const rows=new Map();
  function record({kind,name,state}){
    if(!Object.hasOwn(kinds,kind)||!Object.hasOwn(stages,state)||typeof name!=="string"||
       !/^[a-zA-Z0-9._-]{1,128}$/.test(name))return;
    const key=kind+":"+name;
    if(!rows.has(key)){
      const row=node("li");
      const label=node("span");
      row.append(node("span",kinds[kind]),node("code",name),label);
      rows.set(key,label);
      list.append(row);
    }
    const label=rows.get(key);
    label.textContent=stages[state];
    label.dataset.state=state;
    panel.hidden=false;
    summary.textContent="Activity · "+rows.size;
    phase.textContent=state==="approval"?"Awaiting approval":state==="running"?"Calling function":
      state==="reading"?"Reading resource":"Thinking";
  }
  function finish(metrics){
    clearInterval(timer);
    status.hidden=true;
    for(const label of rows.values()){
      if(["approval","reading","running"].includes(label.dataset.state)){
        label.dataset.state="interrupted";
        label.textContent="Unconfirmed";
      }
    }
    if(metrics){
      panel.append(node("pre",metrics,"mono"));
      panel.hidden=false;
    }
    panel.open=false;
    const seconds=(performance.now()-started)/1000;
    summary.textContent=(rows.size?"Activity · "+rows.size:"Response metrics")+" · "+(seconds<.1?"<0.1":seconds.toFixed(1))+"s";
    return panel.hidden?null:panel;
  }
  return {status,panel,record,finish,respond(){phase.textContent="Responding";}};
}
