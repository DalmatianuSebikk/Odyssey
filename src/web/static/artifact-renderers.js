import {node,action} from "./cases.js";
import {renderMarkdown} from "./markdown.js";

const token=/(#[^\n]*|\/\/[^\n]*|-- .*$)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|\b(def|from|import|return|class|async|await|function|const|let|var|if|else|elif|for|while|in|of|try|except|raise|new|true|false|null|None|True|False|select|where|as|and|or|not|with|export|yield)\b|(\b\d+(?:\.\d+)?\b)|(^\s*[\w.-]+(?=\s*[:=]))/gi;
export function highlight(text){
  const pre=node("pre",null,"artifact-code");
  const code=node("code");
  // Bound DOM work for minified or machine-generated files. The source remains intact.
  let budget=5000;
  const lines=text.split("\n");
  if(lines.length>2000){
    pre.textContent=text;
    pre.tabIndex=0;
    return pre;
  }
  for(const [index,line] of lines.entries()){
    const row=node("span",null,"source-line");
    let offset=0;
    if(index)code.append("\n");
    if(budget>0 && line.length<=2048){
      for(const match of line.matchAll(token)){
        if(--budget<0)break;
        const type=match[1]?"comment":match[2]?"string":match[3]?"keyword":match[4]?"number":"key";
        row.append(line.slice(offset,match.index),node("span",match[0],"syntax-"+type));
        offset=match.index+match[0].length;
      }
    }
    row.append(line.slice(offset));
    code.append(row);
  }
  pre.append(code);
  pre.tabIndex=0;
  return pre;
}

// Build a fresh, attribute-free static document. Never assign model HTML to the parent
// document or pass original tag strings to the frame. The sandbox has no permissions.
const safeTags=new Set("article section header footer main aside div span h1 h2 h3 h4 h5 h6 p br hr ul ol li dl dt dd b strong i em s small sub sup code pre blockquote table caption thead tbody tr th td tfoot details summary time mark".split(" "));
function htmlPreview(text){
  const iframe=node("iframe");
  iframe.title="Isolated HTML preview";
  iframe.setAttribute("sandbox","");
  iframe.referrerPolicy="no-referrer";
  const parts=['<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; base-uri \'none\'; form-action \'none\'">'];
  let blocked=null;
  for(const piece of text.split(/(<[^<>]*>)/g)){
    const match=/^<(\/?)([a-zA-Z0-9]+)(?:[\s/][^<>]*)?>$/.exec(piece);
    const name=match?.[2].toLowerCase();
    if(blocked){
      if(name===blocked&&match[1])blocked=null;
    }else if(name){
      if(!match[1]&&["style","script","title"].includes(name))blocked=name;
      if(safeTags.has(name))parts.push("<"+match[1]+name+">");
    }else parts.push(piece.replaceAll("<","&lt;").replaceAll(">","&gt;"));
  }
  iframe.srcdoc=parts.join("");
  const box=node("div",null,"html-preview");
  box.append(node("p","Static HTML · scripts, styles, external resources and actions are disabled."),iframe);
  return box;
}

function chart(data){
  const wrap=node("div",null,"preview-chart");
  const list=node("div",null,"chart-bars");
  const readout=node("p",null,"chart-readout");
  readout.setAttribute("role","status");
  const max=Math.max(...data.map(row=>Math.abs(row.value)))||1;
  let sorted=false;
  const sort=action("Sort by value",()=>{sorted=!sorted;draw();});
  function draw(){
    list.replaceChildren();
    sort.textContent=sorted?"Original order":"Sort by value";
    sort.setAttribute("aria-pressed",String(sorted));
    const rows=sorted?[...data].sort((a,b)=>b.value-a.value):data;
    rows.forEach(({label,value},i)=>{
      const button=action("",()=>{
        for(const row of list.children)row.setAttribute("aria-pressed",String(row===button));
        readout.textContent=label+" · "+value+" · "+(Math.abs(value)/max*100).toFixed(1)+"% of peak magnitude";
      });
      button.className="chart-row";
      button.setAttribute("aria-pressed","false");
      const track=node("span",null,"bar-track");
      const fill=node("span");
      fill.style.width=Math.abs(value)/max*100+"%";
      fill.dataset.color=value<0?"negative":String(i%4);
      track.append(fill);
      button.append(node("span",label),node("strong",String(value)),track);
      list.append(button);
    });
    readout.textContent="Select a bar to compare its magnitude with the largest value.";
  }
  draw();
  wrap.append(sort,list,readout);
  return wrap;
}

function timeline(events){
  const list=node("ol",null,"preview-timeline");
  for(const event of events){
    const row=node("li");
    const header=node(event.detail?"summary":"div");
    header.append(node("time",event.date),node("strong",event.label));
    if(event.detail){
      const details=node("details");
      details.append(header,node("p",event.detail));
      row.append(details);
    }else row.append(header);
    list.append(row);
  }
  return list;
}

function network(edges,flow){
  const wrap=node("div",null,"network");
  const board=node("div",null,"network-board");
  const labels=[...new Set(edges.flatMap(e=>[e.from,e.to]))];
  const height=Math.max(280,(labels.length-1)*76+78);
  board.style.height=height+"px";
  const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
  svg.setAttribute("aria-hidden","true");
  svg.setAttribute("viewBox","0 0 400 "+height);
  svg.setAttribute("preserveAspectRatio","none");
  const positions=new Map();
  const info=node("div",null,"connections");
  info.setAttribute("aria-live","polite");
  board.append(svg);
  labels.forEach((name,i)=>{
    const angle=Math.PI*2*i/labels.length-Math.PI/2;
    const ring=!flow && labels.length<=6;
    const x=ring?200+Math.cos(angle)*126:i%2?308:92;
    const y=ring?height/2+Math.sin(angle)*(height/2-39):39+i*(height-78)/Math.max(1,labels.length-1);
    const button=action(name,()=>select(name));
    button.className="network-node";
    button.title=name;
    button.style.left=x/4+"%";
    button.style.top=y/height*100+"%";
    positions.set(name,{x,y,button});
    board.append(button);
  });
  const paths=edges.map(({from,to})=>{
    const a=positions.get(from),b=positions.get(to);
    const line=document.createElementNS(svg.namespaceURI,"path");
    line.setAttribute("class","edge");
    const reverse=edges.some(e=>e.from===to&&e.to===from);
    const bend=(a.y+b.y)/2+(reverse?Math.sign(b.y-a.y)*8:0);
    const d=from===to?" c-90 -58 90 -58 0 0":flow?" V"+bend+" H"+b.x+" V"+b.y:
      " Q"+((a.x+b.x)/2+(a.y-b.y)*.13)+" "+((a.y+b.y)/2+(b.x-a.x)*.13)+" "+b.x+" "+b.y;
    line.setAttribute("d","M"+a.x+" "+a.y+d);
    const group=document.createElementNS(svg.namespaceURI,"g");
    group.append(line);
    svg.append(group);
    // Mark direction along the visible path, away from the node labels.
    const middle=line.getTotalLength()/2;
    const point=line.getPointAtLength(middle);
    const next=line.getPointAtLength(middle+1);
    const arrow=document.createElementNS(svg.namespaceURI,"path");
    arrow.setAttribute("class","edge");
    arrow.setAttribute("d","M-5 -5 L1 0 L-5 5");
    arrow.setAttribute("transform","translate("+point.x+" "+point.y+") rotate("+
      Math.atan2(next.y-point.y,next.x-point.x)*180/Math.PI+")");
    group.append(arrow);
    return group;
  });
  function select(name){
    for(const [key,p] of positions)p.button.setAttribute("aria-pressed",String(key===name));
    info.replaceChildren(node("strong",name||"All connections"));
    edges.forEach(({from,to,label},i)=>{
      const show=!name||name===from||name===to;
      paths[i].classList.toggle("selected",!!name&&show);
      if(show)info.append(node("p",from+" → "+to+(label?" · "+label:"")));
    });
  }
  select(null);
  wrap.append(board,action("Show all connections",()=>select(null)),info);
  return wrap;
}

export function previewContent(kind,source){
  if(kind==="code")return highlight(source);
  if(kind==="html")return htmlPreview(source);
  if(kind==="document")return renderMarkdown(source);
  const data=JSON.parse(source);
  const wrap=node("div");
  if(data.title)wrap.append(node("h2",data.title));
  if(kind==="chart")wrap.append(chart(data.data));
  else if(kind==="timeline")wrap.append(timeline(data.events));
  else wrap.append(network(data.edges,kind==="diagram"));
  return wrap;
}
