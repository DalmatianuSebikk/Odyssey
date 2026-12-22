import {node,action,note} from "./cases.js";

function method(review){
  return review.method==="local"?"Caveman passed through · local pass grouping":
    review.method==="mcp"?"Caveman · checked excerpt":"Original retained";
}
export function summary(review){
  const saved=review.before-review.after;
  return method(review)+" · "+saved.toLocaleString()+" estimated units saved ("+
    Math.round(100*saved/review.before)+"%) · "+review.omitted.toLocaleString()+" lines omitted";
}

export function previewLog(api,scope,target,attach){
  const dialog=node("dialog",null,"modal-dialog log-preview");
  dialog.setAttribute("aria-label","Command output");
  const controller=new AbortController();
  dialog.onclose=()=>{controller.abort();dialog.remove();};
  const intro=note("Paste a log or open a UTF-8 file up to 224 KiB. Preview runs the installed Caveman MCP locally. No commands from the log are executed. Remove sensitive information first.");
  const status=node("p","Checking local installation…","muted-note");
  status.setAttribute("role","status");
  const file=node("input");
  file.type="file";
  file.accept=".txt,.log,text/plain";
  file.setAttribute("aria-label","Open output file");
  const input=node("textarea");
  input.placeholder="Paste command output…";
  input.spellcheck=false;
  input.setAttribute("aria-label","Paste output");
  const code=node("input");
  code.type="number";
  code.placeholder="Exit code if known";
  code.setAttribute("aria-label","Exit code");
  const preview=node("section");
  const controls=node("div",null,"view-actions");
  let digest,original,revision=0;
  const reset=()=>{
    revision++;
    preview.replaceChildren();
    status.textContent=digest?"Ready to preview locally.":"Check the local installation.";
  };
  input.oninput=()=>{original=undefined;file.value="";reset();};
  code.oninput=reset;
  file.onchange=async()=>{
    const chosen=file.files[0];
    if(!chosen)return;
    original=undefined;
    input.value="";
    reset();
    const rev=revision;
    if(chosen.size>224*1024){status.textContent="File is too large. Select a smaller excerpt.";return;}
    try{
      const data=await chosen.arrayBuffer();
      if(revision!==rev)return;
      original=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(data);
      input.value=original;
    }catch{status.textContent="Choose a UTF-8 text file.";}
  };
  const submit=action("Preview with Caveman",async()=>{
    const text=original??input.value;
    const exitCode=code.value===""?null:Number(code.value);
    reset();
    if(!text.trim()||code.validity.badInput||exitCode!==null&&!Number.isSafeInteger(exitCode)){
      status.textContent="Enter text and a whole exit code or leave the code blank.";return;
    }
    const rev=revision;
    const body=JSON.stringify({...scope,text,exitCode,digest,confirm:true});
    if(new TextEncoder().encode(body).length>256*1024){
      status.textContent="Encoded output exceeds 256 KiB. Choose a smaller excerpt.";return;
    }
    submit.disabled=true;
    status.textContent="Compressing and verifying recovery…";
    try{
      const {ticket,review}=await api("/api/caveman/preview",{method:"POST",body,signal:controller.signal});
      if(rev!==revision || !dialog.open)return;
      status.textContent=summary(review);
      const originalDetails=node("details");
      originalDetails.append(node("summary","Original output"),node("pre",text));
      preview.append(node("h3","Output for HAL"),note(review.before.toLocaleString()+" → "+review.after.toLocaleString()+
        " estimated input units · exit "+(review.exitCode??"unknown")+" · "+review.version),
        node("pre",review.text),originalDetails,
        note("Sending your next message shares the displayed output and exit code with "+target+
          ". The reply may quote the log and will be saved. Review expires in 10 minutes."),
        action("Attach for one turn",()=>{
          if(revision!==rev)return;
          attach({ticket,review,original:text});
          dialog.close();
        },true));
      preview.scrollIntoView({block:"nearest"});
    }catch(error){if(rev===revision)status.textContent=error.message;}
    finally{submit.disabled=false;}
  },true);
  submit.disabled=true;
  const identity=note("");
  controls.append(submit,action("Close",()=>dialog.close()));
  dialog.append(node("h2","Command output"),intro,identity,file,input,code,controls,status,preview);
  document.body.append(dialog);
  dialog.showModal();
  input.focus();
  api("/api/caveman",{signal:controller.signal}).then(result=>{
    if(!result.digest)throw Error();
    digest=result.digest;
    identity.textContent="Local caveman-mcp · SHA-256 "+digest;
    submit.disabled=false;
    status.textContent="Ready to preview locally.";
  }).catch(()=>{status.textContent="Caveman MCP unavailable. Check your local .caveman/bin installation or workstation mode.";});
}
