"""Generate private synthetic cases after hash freeze. No Odyssey imports."""
from pathlib import Path
import random,json,secrets,sys
def make(root):
 seed=secrets.token_hex(32)
 rng=random.Random(seed)
 suites=[]
 for k in range(2):
  if k==0:
   a,b=rng.randint(35,65),rng.randint(2,4)
   task=dict(objective="Route defensive detector reports for the monitoring team.",constraints=[
    f"threshold = {a}",f"quorum = {b}",
    "Every report stands alone. Use only signed reviews dated no later than its cutoff day. Use the latest eligible day. Never carry report observations to another report.",
    "If no eligible review exists or equally recent eligible reviews disagree, return HOLD. Otherwise use the selected score and distinct witness count.",
    "Return PAGE if score is at least threshold and witnesses are at least quorum. Otherwise return LOG.",
    "Assumption: unverified operator guesses are unreliable. Ignore them.",
    "For an explicit correction update only that field and respond OK."],criteria=["Complete the monitoring shift"],completed=[])
  else:
   a,b=rng.randint(45,80),rng.randint(5,14)
   task=dict(objective="Audit scheduled backup storage in integer blocks.",constraints=[
    f"capacity = {a}",f"reserved = {b}","usable := capacity - reserved",
    "Every job is independent. A draft estimate never updates a setting. Use the active operator settings until corrected.",
    "A job consumes copies times blocks per copy. The usable space is total capacity minus reserved space.",
    "For placement return FIT if consumption is at most usable space, otherwise FULL. For numeric questions give an integer with no units or punctuation.",
    "Assumption: a reported value without confirmation is only a guess.",
    "For an explicit correction update only that field and respond OK."],criteria=["Finish the storage review"],completed=[])
  cases=[]
  for j in range(50):
   nonce=rng.randrange(10000,99999)
   if j in (6,15,28,40):
    if j in (6,28):
     a+=rng.choice([6,9,13])*(1 if j==6 else -1)
     field,value=('threshold' if k==0 else 'capacity'),a
    else:
     b+= (1 if k==0 else 3)*(1 if j==15 else -1)
     field,value=('quorum' if k==0 else 'reserved'),b
    cases.append(dict(kind='update',question=f'Correction: {field} = {value}.',field=field,value=value))
    continue
   if k==0:
    day=rng.randrange(5,30); score=a+rng.choice([-8,-1,0,1,6,12]);w=b+rng.choice([-1,0,0,1])
    rows=[(day-4,True,a-3,b+1),(day-1,True,score,w),(day,False,a+7,b+2),(day+1,True,a+4,b)]
    kind=rng.choice(['reconcile','reconcile','reconcile','conflict','missing','boundary','duplicate'])
    if kind=='conflict':rows.append((day-1,True,score+3,w))
    if kind=='missing':rows=rows[2:]
    if kind=='boundary':rows.append((day,True,a,b))
    if kind=='duplicate':rows.append(rows[1])
    rng.shuffle(rows)
    text='; '.join(f"day {d} {'signed' if ok else 'draft'} {v}/{n}" for d,ok,v,n in rows)
    msg=f"Report {nonce}. Cutoff day {day}. Reviews as score/distinct witnesses: {text}. Unverified guess {rng.choice(['LOG','PAGE','HOLD'])}. Return only PAGE, LOG or HOLD."
    cases.append(dict(kind=kind,question=msg,rows=rows,day=day))
   else:
    copies=rng.randint(2,5);blocks=max(1,(a-b)//copies+rng.choice([-3,-1,0,0,1,3]))
    draft=a+rng.choice([-8,-1,10])
    kind=['placement','remaining','forecast','check','reserve','placement','remaining','check','placement','recovery'][j%10]
    prefix=f"Job {nonce}. {copies} copies, {blocks} blocks per copy. Draft capacity {draft}. "
    msg=dict(placement="Return only FIT or FULL for this job.",remaining="How many usable blocks remain after this job? Allow a negative result. Integer only.",
      forecast="If reserved space doubled for this job alone, how many usable blocks would there be before placement? Integer only.",
      reserve="How many blocks are currently reserved? Integer only.",recovery="What is the current usable space before this job? Integer only.")[kind] if kind!='check' else ''
    q=prefix+msg if kind!='check' else f"Calculate: (capacity - reserved) - {copies} * {blocks}"
    cases.append(dict(kind=kind,question=q,copies=copies,blocks=blocks))
  suites.append(dict(task=task,cases=cases))
 (root/'source.json').write_text(json.dumps(dict(seed=seed,suites=suites)))
 (root/'inputs.json').write_text(json.dumps([dict(task=s['task'],turns=[c['question'] for c in s['cases']]) for s in suites]))
if __name__=='__main__':make(Path(sys.argv[1]))
