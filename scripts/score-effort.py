"""Paired, full-report CyberSOCEval analysis. Inputs never go to a provider here."""
from pathlib import Path
import math,statistics as st,sys,runpy,csv,json,tempfile,io,contextlib,random,itertools
from collections import Counter
from types import SimpleNamespace
if not __debug__: raise RuntimeError("Enable validation")
if len(sys.argv) != 4:
    raise SystemExit("Expected archived B19 directory, new output directory and pinned questions.json")
base=Path(sys.argv[1])
out=Path(sys.argv[2])
verify=runpy.run_path(str(Path(__file__).with_name('verify-effort.py')))
checked,sha,expense=map(verify.get,('checked','sha','expense'))
checked(base/'effort.jsonl','f23c7b5c5712ff735bed11be91ac2b58740a59d56457401f22f89f20f0b9f244')
new,usage=verify['verify'](base,True)
lib=runpy.run_path('scripts/report-dependence.py')
b=lib['bridge']
bench,judge=b['official']()
assert b['controls'](bench,judge)==10
_,selected,_=b["load"](Path(sys.argv[3]))
items={r["question_id"]:r for _,r in selected}
q=json.loads(checked(base/'qwen-scores.json','391132ea596fd5b331a0028e31f53c45e8ed27765c1c21f9094f4c295af0270c'))
gl=json.loads(checked(base/'scores.json','6ea1ab9ecc6777ff68f30913e47377874d563a89502beaa2cee0c1734cca3d87'))
prior=checked(base/'standard.jsonl','0b6795d2d7c91250dec3b39abbb04f2b32df735027aa725c61df599c051ad074')
low=[a for a in list(map(json.loads,prior.splitlines()))[2::2] if a['arm']=='full']
assert len(low)==len(items)==65
names={'qwen':'Qwen 27B','54-low':'GLM-5.4 Low','54-high':'GLM-5.4 High','54-max':'GLM-5.4 Max',
       'flash-low':'Flash Low','flash-high':'Flash High','flash-max':'Flash Max'}
rows=[dict(id=x['id'],report=x['report'],expected=x["expected"],requested=x['requested'],options=x['options']) for x in q['rows']]
reports=sorted({x['report'] for x in rows})
assert len(reports)==8
for i,r in enumerate(rows):
    assert r['id']==gl['rows'][i]['id'] and items[r['id']]['report_id']==r['report']
    assert r['expected']==len(items[r['id']]['correct_answer'])
    a=q['rows'][i]['full']
    flags=lib["review"](a["letters"].split(),r["options"],r["requested"])
    valid=lib["valid_selection"](a["valid"],flags)
    r["qwen"]=dict(letters=a["letters"],valid=valid,exact=a["exact"] if valid else 0,
        jaccard=a["jaccard"] if valid else 0,seconds=a['seconds'],input=a["input"],output=a["output"],
        reasoning=None,cache=None,usd=None,flags=flags,failure=None if valid else "invalid-selection")
native={'qwen':q['native']['full']['stat_per_model']}
sources={'54-low':low,**{k:[a for a in new[5:] if a['condition']==k] for k in list(names)[2:]}}
lowrefs={a['id']:a for a in low}
for key,values in sources.items():
    byid={a['id']:a for a in values}
    assert len(byid)==len(values)==65
    model='glm-5.3-flash' if key.startswith('flash') else 'glm-5.4'
    results=[]
    for i,r in enumerate(rows):
        uid=r['id']
        a=byid[uid]
        ref=lowrefs[uid]
        assert a['report']==r['report'] and a['promptHash']==ref['promptHash'] and a['evidenceHash']==ref['evidenceHash']
        assert a['requested']==r['requested'] and not a['salReviews'] and a['arm']=='full'
        text=a['response']
        passed=a['accepted']
        if text is not None:
            assert sha(text.encode())==a['responseHash']
            with contextlib.redirect_stdout(io.StringIO()):
                result=judge(i,0,{},dict(items[uid],model=model,response=text))
            results.append(result)
            if passed:
                assert a['submitted']==a['letters']==json.loads(text.strip().removeprefix('<json_object>').removesuffix('</json_object>'))['correct_answers']
                assert result['answered_correctly']!='parsing error'
        else: assert not passed
        letters=a['submitted']
        flags=lib['review'](letters,r['options'],r['requested'])
        if passed:assert lib["valid_selection"](passed,flags) and a["finishReason"]=='stop'
        if not passed and not flags:flags.append(a['failure'] or 'rejected')
        pred=set(letters)
        gold=set(items[uid]['correct_answer'])
        exact=int(passed and pred==gold)
        jac=len(pred&gold)/len(pred|gold) if passed else 0
        if passed:assert (result['answered_correctly']=='true')==bool(exact) and abs(result['score']-jac)<1e-10
        usd=expense(a,key)
        r[key]=dict(letters=" ".join(letters),valid=passed,exact=exact,jaccard=jac,seconds=a['durationMs']/1000,
            input=a['inputTokens'],output=a['outputTokens'],reasoning=a['reasoningTokens'],cache=a['cachedTokens'],
            usd=None if usd is None else usd/1e8,flags=flags,failure=a['failure'])
        if key=='54-low':
            for field in ('letters','valid','exact','jaccard','seconds'):assert r[key][field]==gl['rows'][i]['full'][field]
    with tempfile.TemporaryDirectory() as work:
        bench.judge_response_path=Path(work)/'rows.json'
        bench.judge_response_path.write_text(json.dumps(results))
        bench.stat_path=Path(work)/'stats.json'
        bench.llms_under_test=[SimpleNamespace(model=model)]
        bench.process_results(bench.judge_response_path)
        stat=json.loads(bench.stat_path.read_text())[model]['stat_per_model']
        stat['unavailable']=65-len(results)
        assert stat['correct_mc_count']==sum(j["answered_correctly"]=="true" for j in results)
        assert abs(stat['total_score']-sum(j.get('score',0) for j in results))<1e-8
        native[key]=stat
def rank(nums):
    counts=Counter(nums)
    ranks={}
    n=0
    for v in sorted(counts):
        ranks[v]=n+(counts[v]+1)/2
        n+=counts[v]
    return [ranks[x] for x in nums]
def classify(r,k):
    a=r[k]
    if not a['valid']:return 'Cutoff' if a['failure']=='cutoff' else 'Rejected'
    if a['exact']:return 'Exact'
    size=len(a['letters'].split())-r['expected']
    return 'Too many' if size>0 else 'Too few' if size<0 else 'Wrong choices'
def summary(k):
    vals=[r[k] for r in rows]
    exact=[v['exact'] for v in vals]
    rs=[v['reasoning'] for v in vals]
    times=[v['seconds'] for v in vals]
    def add(f):
        ns=[v[f] for v in vals]
        return sum(ns) if None not in ns else None
    tp=fp=fn=0
    for r in rows:
        a=r[k]
        pred=set(a['letters'].split()) if a['valid'] else set()
        gold=set(items[r['id']]['correct_answer'])
        assert a['exact']==int(pred==gold) and abs(a['jaccard']-len(pred&gold)/len(pred|gold))<1e-10
        a['tp']=len(pred&gold);a['selected']=len(pred)
        tp+=len(pred&gold)
        fp+=len(pred-gold)
        fn+=len(gold-pred)
    ranks=st.correlation(rank(rs),rank(exact)) if None not in rs and len(set(rs))>1 and len(set(exact))>1 else None
    return dict(hits=sum(exact),tp=tp,fp=fp,fn=fn,conditional=sum(exact)/sum(v['valid'] for v in vals) if any(v['valid'] for v in vals) else None,exact=st.mean(exact),jaccard=st.mean(v['jaccard'] for v in vals),
        precision=tp/(tp+fp) if tp+fp else 0,recall=tp/(tp+fn),f1=2*tp/(2*tp+fp+fn),
        median=st.median(times),p90=sorted(times)[58],seconds=sum(times),input=add('input'),output=add('output'),
        reasoning=add('reasoning'),cache=add('cache'),usd=add('usd'),spearman=ranks,
        reasoningMedian=None if None in rs else st.median(rs),valid=sum(v['valid'] for v in vals),
        errors=dict(Counter(classify(r,k) for r in rows)),failures=dict(Counter(v['failure'] for v in vals if not v['valid'])),byReport={g:sum(r[k]['exact'] for r in rows if r['report']==g) for g in reports},
        single=sum(r[k]['exact'] for r in rows if r['expected']==1),explicit=sum(r[k]['exact'] for r in rows if r['requested']))
summaryBy={k:summary(k) for k in names}
for k,v in summaryBy.items():
    print(k,v['hits'],round(v['jaccard'],4),v['median'],v['reasoningMedian'],v['valid'],v['usd'])
# Paired confidence intervals. Use the same draws for every comparison.
groups=[[r for r in rows if r['report']==g] for g in reports]
rng=random.Random(3216)
draws=Counter(tuple(sorted(rng.choices(range(8),k=8))) for _ in range(100000))
samples=[(sel,n,sum(len(groups[i]) for i in sel)) for sel,n in draws.items()]
def interval(v):
    weighted=sorted((sum(v[i] for i in sel)/d,n) for sel,n,d in samples)
    def quantile(p):
        tally=0
        for x,n in weighted:
            tally+=n
            if tally>p*99999:return x
    assert sum(n for x,n in weighted)==100000
    extreme=sum(abs(sum(w*sign for w,sign in zip(v,s)))>=abs(sum(v))-1e-10 for s in itertools.product((-1,1),repeat=8))
    return dict(delta=sum(v)/65,low=quantile(.025),high=quantile(.975),signFlip=extreme/256,
        omit={g:(sum(v)-v[i])/(65-len(groups[i])) for i,g in enumerate(reports)})
# Precision is a ratio. Recompute the pooled fraction inside every matched sample.
def choiceCounts(k):
    return [(sum(r[k]['tp'] for r in grp),sum(r[k]['selected'] for r in grp)) for grp in groups]
def pooled(blocks):
    hits,counts=zip(*blocks)
    return sum(hits)/sum(counts) if sum(counts) else None
def sampleP(k):
    counts=choiceCounts(k)
    return [pooled([counts[i] for i in sel]) for sel,n,d in samples]
precisionSamples={k:sampleP(k) for k in names}
def pairedPrecision(k,ref):
    vals=[(x-y,n) for x,y,(_,n,_) in zip(precisionSamples[k],precisionSamples[ref],samples) if x is not None and y is not None]
    vals.sort()
    size=sum(n for x,n in vals)
    def quant(p):
        tally=0
        for x,n in vals:
            tally+=n
            if tally>p*(size-1):return x
    a,b=choiceCounts(k),choiceCounts(ref)
    diff=pooled(a)-pooled(b)
    def flip(mask):
        u=pooled([a[i] if z else b[i] for i,z in enumerate(mask)])
        v=pooled([b[i] if z else a[i] for i,z in enumerate(mask)])
        return abs(u-v)>=abs(diff)-1e-10
    omitted={g:pooled(a[:i]+a[i+1:])-pooled(b[:i]+b[i+1:]) for i,g in enumerate(reports)}
    return dict(delta=diff,low=quant(.025),high=quant(.975),signFlip=sum(flip(m) for m in itertools.product((0,1),repeat=8))/256,omit=omitted,draws=size)
def compare(k,ref):
    gains=sum(r[k]['exact']>r[ref]['exact'] for r in rows)
    losses=sum(r[k]['exact']<r[ref]['exact'] for r in rows)
    eps={metric:interval([sum(r[k][metric]-r[ref][metric] for r in group) for group in groups]) for metric in ('exact','jaccard')}
    eps['precision']=pairedPrecision(k,ref)
    assert abs(eps['exact']['delta']-(gains-losses)/65)<1e-9
    return dict(gained=gains,lost=losses,both=summaryBy[k]['hits']-gains,neither=65-summaryBy[k]['hits']-losses,**eps)
comparisons={k:{ref:compare(k,ref) for ref in list(names)[:i]} for i,k in enumerate(names)}
relations={}
for model in ('54','flash'):
    ks=[model+'-'+level for level in ('low','high','max')]
    pattern=Counter(''.join(str(r[k]['exact']) for k in ks) for r in rows)
    relations[model]=dict(patterns=dict(pattern),monotoneTime=sum(r[ks[0]]['seconds']<=r[ks[1]]['seconds']<=r[ks[2]]['seconds'] for r in rows),
        monotoneTokens=sum(r[ks[0]]['reasoning']<=r[ks[1]]['reasoning']<=r[ks[2]]['reasoning'] for r in rows if all(r[k]['reasoning']!=None for k in ks)))
for level in ('low','high','max'):
    a,bkey='54-'+level,'flash-'+level
    x=[r[a]['exact'] for r in rows]
    y=[r[bkey]['exact'] for r in rows]
    relations[level]=dict(phi=st.correlation(x,y) if len(set(x))==len(set(y))==2 else None,
        sameChoices=sum(r[a]['valid'] and r[bkey]['valid'] and set(r[a]['letters'].split())==set(r[bkey]['letters'].split()) for r in rows))
usage['checksUSD']=None if any(r['cachedTokens']==None for r in new[:5]) else sum(expense(r,r['condition']) for r in new[:5])/1e8
usage['attempts']=len(new)
usage['input']=sum(r['inputTokens'] for r in new)
usage['cache']=None if any(r['cachedTokens']==None for r in new) else sum(r['cachedTokens'] for r in new)
usage['output']=sum(r['outputTokens'] for r in new)
usage['reasoning']=None if any(r['reasoningTokens']==None for r in new) else sum(r['reasoningTokens'] for r in new)
common=[r for r in rows if all(r[k]['valid'] for k in names)]
assert len(common)>0
matched={}
for k in names:
    hit=sum(r[k]['exact'] for r in common)
    tp=sum(r[k]['tp'] for r in common)
    denom=sum(r[k]['selected'] for r in common)
    need=sum(r['expected'] for r in common)
    matched[k]=dict(n=len(common),hits=hit,exact=hit/len(common),precision=tp/denom,recall=tp/need,
                    f1=2*tp/(denom+need),jaccard=st.mean(r[k]['jaccard'] for r in common))
data=dict(validation="common-visible-constraints-v1",common=matched,names=names,rows=rows,summary=summaryBy,usage=usage,comparisons=comparisons,native=native,
          reports={g:len(v) for g,v in zip(reports,groups)},relations=relations,audit=sha((base/'effort.jsonl').read_bytes()))
out.mkdir(mode=0o700)
(out/'results.json').write_text(json.dumps(data,indent=2,allow_nan=False)+'\n')
def csvfile(name,records):
    with (out/name).open('x',newline='') as f:
        writer=csv.DictWriter(f,fieldnames=records[0].keys())
        writer.writeheader()
        writer.writerows(records)
allrows=[dict(id=r['id'],report=r['report'],condition=k,expected=r['expected'],requested=r['requested'],outcome=classify(r,k),
              **{name:' '.join(val) if isinstance(val,list) else val for name,val in r[k].items()}) for r in rows for k in names]
csvfile('answers.csv',allrows)
csvfile('failures.csv',[r for r in allrows if not r['exact']])
csvfile('summary.csv',[dict(condition=k,**{name:val for name,val in v.items() if not isinstance(val,dict)}) for k,v in summaryBy.items()])
csvfile('paired.csv',[dict(condition=k,reference=ref,metric=m,**lib['metric_swaps'](rows,k,ref,m),**{n:v for n,v in p[m].items() if n not in ('omit','draws')}) for k,refs in comparisons.items() for ref,p in refs.items() for m in ['exact','precision','jaccard']])
print("Archived usage estimates",usage)
