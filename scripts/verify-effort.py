"""Validate each paid turn against the frozen request schedule and usage accounting."""
import hashlib,json,sys
from pathlib import Path
from collections import Counter
if not __debug__: raise RuntimeError("Enable validation")
def sha(data):return "sha256:"+hashlib.sha256(data).hexdigest()
def read(a):return json.loads(Path(a).read_bytes())
def checked(path,h):
    data=path.read_bytes()
    assert sha(data)=="sha256:"+h, path.name
    return data
def expense(row,label,discount=True):
    tier=label.startswith("flash")
    uncached,cache,output=(15,3,50) if tier else (140,26,440)
    i,o=row['inputTokens'],row['outputTokens']
    c=row['cachedTokens'] if discount else 0
    assert (c is None or 0<=c<=i) and 0<o<=4096 and i>0
    assert row['reasoningTokens'] is None or 0<=row['reasoningTokens']<=o
    if c is None: return None
    return (uncached*(i-c)+cache*c+output*o)
def verify(base,final):
    refs=json.loads(checked(base/'schedule.json','f5d15c8875524a292d9b051b2b24dd8b7d5c222c53796540c4828dfb80a95786'))
    assert len(refs)==330 and len({r['bodyHash'] for r in refs})==330
    data=(base/'effort.jsonl').read_bytes()
    if not final:data=data[:data.rfind(b'\n')+1]
    plan,*events=map(json.loads,data.splitlines())
    assert plan['live'] and not plan['sal'] and not plan['knowledge'] and plan['count']==330 and plan['retries']==0
    assert plan['capUSD']==4.5 and plan['maxOutput']==4096 and plan['endpoint']=='https://api.z.ai/api/paas/v4/chat/completions'
    if final:assert len(events)==660
    done=events[1::2]
    total=0
    for i,r in enumerate(done):
        ref=refs[i]
        p=events[i*2]
        assert p['pending']==r['index']==i and p['condition']==r['condition']
        assert r['wireHash']==p['hash']==ref['bodyHash'] and r['promptHash']==ref['promptHash']
        assert all(r[k]==ref[k] for k in ('id','model','effort','report','arm','condition'))
        assert r['httpStatus']==200 and r['calls']==1 and r['salReviews']==0 and not r['references']
        assert r['operations']==['context.compile','hal.domain-reasoning'] and r['durationMs']>0
        assert r['inputTokens']<=ref['bodyBytes']+2048
        if r['response'] is not None:assert sha(r['response'].encode())==r['responseHash']
        if r['accepted']:
            assert r['finishReason']=='stop' and not r['failure'] and r['letters']==r['submitted']
            assert len(r['letters'])==len(set(r['letters']))==len(r['locators'])==len(r['traces'])>0
        else: assert r['failure'] and not r['letters']
        if i<5: assert r['arm']=='smoke' and r['accepted'] and r['letters']==['B']
        else: assert r['arm']=='full'
        total+=expense(r,r['condition'],False)
        assert total<=450_000_000 and abs(total/1e8-r['usdUpper'])<1e-8, (i,total/1e8,r['usdUpper'])
    estimates=[expense(r,r['condition']) for r in done]
    usd=None if None in estimates else sum(estimates)/1e8
    print(len(done),'archived requests,',dict(Counter(r['condition'] for r in done[5:])), 'USD',usd,'uncached',total/1e8,
          'failures',dict(Counter(r['failure'] for r in done if not r['accepted'])), 'pending',events[-1].get("pending") if events else None)
    if done:print('elapsed seconds',round((events[2*len(done)-2]['started']-plan['started']+done[-1]['durationMs'])/1000,1))
    return done,dict(usd=usd,uncached=total/1e8,seconds=(events[-2]['started']-plan['started']+done[-1]['durationMs'])/1000 if final else None)
if __name__=="__main__":
    base=Path(sys.argv[1])
    if (base/'effort.jsonl').exists():verify(base,False)
    else:print("Waiting for Terminal")
