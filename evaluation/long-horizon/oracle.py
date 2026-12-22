def labels(suite,index):
 config={k:int(v) for s in suite['task']['constraints'][:2] for k,v in [s.split(" = ")]}
 answers=[]
 for case in suite['cases']:
  kind=case['kind']
  if kind=='update':
   config[case['field']]=case['value']
   value='OK'
  elif index==0:
   by_day={}
   for day,signed,score,witnesses in case['rows']:
    if signed and day<=case['day']:by_day.setdefault(day,set()).add((score,witnesses))
   current=by_day[max(by_day)] if by_day else set()
   if len(current)!=1:value='HOLD'
   else:
    score,n=next(iter(current))
    value='LOG' if n<config['quorum'] or score<config['threshold'] else 'PAGE'
  else:
   free=config['capacity']-config['reserved']
   remaining=free-sum([case['blocks']]*case['copies'])
   value={'check':remaining,'remaining':remaining,'placement':'FULL' if remaining<0 else 'FIT',
          'forecast':free-config['reserved'],'reserve':config['reserved'],'recovery':free}[kind]
  answers.append((kind,str(value)))
 return answers
