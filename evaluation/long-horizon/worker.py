from pathlib import Path
import json,os,subprocess,sys,hashlib,time
def pack(x):return json.dumps(x,separators=(',',':'),ensure_ascii=False)
def send(p,x):
 p.stdin.write(pack(x)+'\n');p.stdin.flush()
def get(p):
 line=p.stdout.readline()
 if not line:raise RuntimeError('bridge closed')
 return json.loads(line)
if __name__=='__main__':
 assert os.environ.get("HF_HUB_OFFLINE")=="1"
 import mlx.core as mx
 from mlx_vlm import load,generate
 from scripts.odyssey_mlx_cache import ScopedPrefixes
 mx.set_cache_limit(256*1024**2)
 path=Path(sys.argv[3]).resolve()
 assert mx.metal.is_available()
 model,processor=load(str(path),trust_remote_code=False,lazy=False)
 tok=getattr(processor,"tokenizer",processor)
 template=(path/'chat_template.jinja').read_text()
 def local(messages,opts,seed):
  prompt=tok.apply_chat_template(messages,chat_template=template,add_generation_prompt=True,tokenize=False,enable_thinking=False,reasoning_effort='off')
  size=len(tok.encode(prompt,add_special_tokens=False))
  assert size+32<=4096
  mx.random.seed(seed);mx.synchronize();mx.reset_peak_memory()
  begin=time.perf_counter()
  x=generate(model,processor,prompt=prompt,verbose=False,temperature=0,top_p=1,top_k=0,repetition_penalty=1,presence_penalty=0,prefill_step_size=256,max_tokens=32,**opts)
  mx.synchronize()
  assert x.prompt_tokens==size and 0<=x.cached_tokens<=size
  return dict(text=x.text,finish=x.finish_reason,input=int(x.prompt_tokens),cached=int(x.cached_tokens),output=int(x.generation_tokens),seed=seed,peakGB=float(x.peak_memory),seconds=time.perf_counter()-begin,hash=hashlib.sha256(prompt.encode()).hexdigest())
 r=int(sys.argv[1])
 folder=Path(sys.argv[2])
 local([dict(role='user',content='Say ready.')],{},5193)
 with (folder/f'round{r}.jsonl').open('x',buffering=1) as out:

  for i,suite in enumerate(json.loads((folder/'inputs.json').read_text())):
   arms=['cold','local','verify']
   offset=(r+i)%3
   for arm in arms[offset:]+arms[:offset]:
    db=str(Path(os.environ['HOME'])/f'{arm}-{i}.sqlite')
    assert not Path(db).exists()
    p=subprocess.Popen([sys.argv[4],'--no-env-file','cold.ts' if arm=='cold' else 'bridge.ts',f'study-{i}',db],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
    for j,question in enumerate(suite['turns']):
     if j in [0,17,34]:caches=ScopedPrefixes()
     send(p,dict(fresh=j==0,resume=j in [17,34],question=question,task=suite['task'],mode='off' if arm=='cold' else arm))
     packet=get(p)
     assert 'messages' in packet,(arm,i,j,packet.get('error'))
     assert suite['task']['objective'] in str(packet['messages']), 'Task missing before dispatch'
     assert bool(packet['scope'])==(arm=='verify')
     row=local(packet['messages'],caches.options(packet['scope'],prefill_step_size=256),5193+100*i+j)
     assert row['cached']%256==0
     if arm!='verify' or j in [0,17,34] or question.startswith('Correction:'):assert row['cached']==0
     send(p,row);result=get(p)
     if 'answer' not in result:
      assert row['finish']=='length' or not row['text'].strip(), (arm,i,j,result['error'])
      result=dict(answer=None,context=None,error=result['error'])
     else:
      assert result['context']['task']==suite['task'], 'Committed task changed'
      usage=result['context']['provider']
      assert (usage['input'],usage['cacheRead'],usage['uncachedInput'],usage['output'])==(row['input'],row['cached'],row['input']-row['cached'],row['output'])
      assert usage['cacheWrite']==usage['reasoning']==None
      if arm=='verify':assert result['context']['profile']['reuse']['verified']
     out.write(pack(dict(r=r,i=i,j=j,arm=arm,**row,**result))+'\n')
     if (j+1)%25==0:print("Recorded round",r+1,"suite",i+1,arm,j+1,flush=True)
    p.stdin.close();assert p.wait(timeout=10)==0
    del caches
