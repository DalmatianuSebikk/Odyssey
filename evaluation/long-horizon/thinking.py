"""Model-specific evaluation code only. Discard reasoning before handing results to any arm."""
import hashlib
import re
import time

LEVELS={"off":512,"low":2048,"high":4096,"xhigh":8192}


def render(tok, template, messages, effort):
    if effort not in LEVELS:
        raise ValueError("Unsupported Qwen4 effort")
    prompt=tok.apply_chat_template(messages,chat_template=template,add_generation_prompt=True,
        tokenize=False,enable_thinking=effort!="off",reasoning_effort=effort)
    head="<|im_start|>system\nReasoning effort is set to "+effort+".<|im_end|>"
    end="<|im_start|>assistant\n<think>"+("</think>" if effort=="off" else "")
    if not prompt.startswith(head) or not prompt.endswith(end):
        raise ValueError("Thinking template mismatch")
    size=len(tok.encode(prompt,add_special_tokens=False))
    if size+LEVELS[effort]>16384:
        raise ValueError("Would exceed evaluation context, refusing to shorten")
    return prompt,size,LEVELS[effort]


def split(tok, ids, finish, effort, eos):
    close,=tok.encode("</think>",add_special_tokens=False)
    opening,=tok.encode("<think>",add_special_tokens=False)
    stop=finish=="stop"
    if finish not in ("stop","length") or stop!=bool(ids and ids[-1] in eos):
        raise ValueError("Inconsistent terminal state")
    body=ids[:-1] if stop else ids
    active=effort!="off"
    count=body.count(close)
    reasoning=(body.index(close) if count else len(body)) if active else 0
    boundary=reasoning+int(active and count>0)
    invalid=count!=int(active) or opening in body or any(x in eos for x in body)
    text=""
    if stop and not invalid:
        text=tok.decode(body[boundary:],skip_special_tokens=False).strip()
        if "<think>" in text or "</think>" in text:
            invalid=True
            text=""
    return dict(text=text,reasoning=reasoning,visible=len(body)-boundary,control=len(ids)-len(body)+boundary-reasoning,
                status="length" if not stop else "invalid" if invalid else "empty" if not text else "ok")


def match(answer, expected, relaxed=False):
    if not answer:
        return False
    value=answer.strip()
    if relaxed:
        wrapped=re.fullmatch(r"(\*\*|`)([^\n`*]+)\1",value)
        if wrapped:
            value=wrapped[2].strip()
    return value==expected


def engine(path):
    import json, os
    if os.environ.get("HF_HUB_OFFLINE")!="1":
        raise RuntimeError("Enable offline mode")
    import mlx.core as mx
    from mlx_vlm import load,generate
    if not mx.metal.is_available():
        raise RuntimeError("Metal unavailable")
    mx.set_cache_limit(256*1024**2)
    model,processor=load(str(path),trust_remote_code=False,lazy=False)
    tok=getattr(processor,"tokenizer",processor)
    template=(path/"chat_template.jinja").read_text()
    eos=set(json.loads((path/"generation_config.json").read_text())["eos_token_id"])
    def local(messages,effort,seed):
        prompt,size,cap=render(tok,template,messages,effort)
        mx.random.seed(seed)
        mx.synchronize()
        mx.reset_peak_memory()
        begin=time.perf_counter()
        x=generate(model,processor,prompt=prompt,verbose=False,temperature=0,top_p=1,top_k=0,
                   repetition_penalty=1,presence_penalty=0,prefill_step_size=256,max_tokens=cap)
        mx.synchronize()
        secs=time.perf_counter()-begin
        if x.prompt_tokens!=size or x.cached_tokens or not x.token_ids or len(x.token_ids)!=x.generation_tokens or x.generation_tokens>cap:
            raise ValueError("Generation counter mismatch")
        if x.finish_reason=="length" and x.generation_tokens!=cap:
            raise ValueError("Unexpected generation ceiling")
        parts=split(tok,x.token_ids,x.finish_reason,effort,eos)
        return dict(**parts,finish=x.finish_reason,input=size,cached=0,output=x.generation_tokens,cap=cap,
                    seconds=secs,seed=seed,peakGB=x.peak_memory,hash=hashlib.sha256(prompt.encode()).hexdigest())
    return local
