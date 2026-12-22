"""Fresh, synthetic operator exercises. No model or runtime imports."""
import random
import secrets


def solve(family,a,b,rows,variant=False):
    if family==0:
        eligible={}
        for source,age,score,signed in rows:
            if signed and age<=a and (source not in eligible or eligible[source][0]>age):
                eligible[source]=(age,score)
        scores=[v for _,v in eligible.values() if v>=b]
        return sum(scores) if variant else len(scores)
    if family==1:
        used=sum(((size+b-1)//b)*copies for size,copies,approved in rows if approved)
        return a-used*(b if variant else 1)
    if family==2:
        left,total=a,0
        for number,priority,cost in sorted(rows,key=lambda x:(-x[1],-x[0] if variant else x[0])):
            if priority>=b and cost<=left:
                total+=number
                left-=cost
        return total
    if family==3:
        return sum(max(a-value,0)*(2 if variant else 1)+max(value-b,0)*(1 if variant else 2)
                   for value,valid in rows if valid)
    if family==4:
        runs=[0]
        for minute in range(a):
            if any(start<=minute<end for start,end in rows):
                runs.append(0)
            else:
                runs[-1]+=1
        return sum(x%b if variant else x//b for x in runs)
    raise ValueError("Unknown exercise")


def answers(suite):
    a,b=suite["initial"]
    result=[]
    for edit,rows in suite["data"]:
        prefix=""
        if edit is not None:
            field,value=edit
            previous=b if field else a
            if field:
                b=value
            else:
                a=value
            prefix=f"{previous}|{value}|"
        result.append(prefix+str(solve(suite["family"],a,b,rows,suite["variant"])))
    return result


def definition(f,v):
    if f==0:
        return ("Reconcile sensor attestations.",("ageLimit","floor"),((3,7),(8,17)),
            "Each tuple is (sensor,age,score,signed). Ignore unsigned entries and ages above ageLimit. Per sensor use its youngest remaining entry, then keep scores at least floor. "+
            ("Sum the kept scores." if v else "Count the kept sensors."))
    if f==1:
        return ("Reconcile archive allocation.",("budget","pageSize"),((65,95) if v else (12,31),(4,9)),
            "Tuple (size in bytes,copies,approved). Ignore unapproved files. Each copy takes a whole number of pages of pageSize bytes, rounding up separately. "+
            ("Give budget in bytes minus the total allocated bytes." if v else "Give budget in pages minus total allocated pages.")+
            " Negative results are allowed.")
    if f==2:
        return ("Schedule review work.",("slots","minimum"),((7,14),(2,5)),
            "Tuple (ID,priority,cost). Discard priorities below minimum. Process remaining in descending priority, ties by "+
            ("larger" if v else "smaller")+" ID first. Start with slots. Accept each job if it fits, deducting its cost, otherwise skip it and continue. Give the sum of accepted IDs.")
    if f==3:
        return ("Assess signal deviations.",("lower","upper"),((3,8),(13,19)),
            "Tuple (reading,valid). Ignore invalid samples. For each valid value outside the inclusive band [lower,upper] measure distance to its nearest boundary. Double only distances "+
            ("below lower" if v else "above upper")+". Sum all penalties.")
    return ("Plan uninterrupted maintenance.",("horizon","duration"),((22,36),(3,7)),
        "Work within [0,horizon). Listed blocked intervals [start,end) may overlap. Fill each free interval with as many complete jobs of duration minutes as fit. Jobs cannot cross a block. "+
        ("Sum the minutes left unused in free intervals." if v else "Count completed jobs."))


def sample(r,f,a,b):
    if f==0:
        rows=[["A",0,b+r.choice([-1,1]),1],["A",a,b+4,1],["B",a,b,1],["B",1,b-2,0],
              ["C",a+1,b+3,1],["D",r.randint(0,a),r.randint(3,21),r.randint(0,1)]]
        for row in rows:
            if row[0]=="B" and row[3]:
                row[2]+=r.choice([-3,-1,0,2])
    elif f==1:
        rows=[[r.randint(3,23),r.randint(1,3),int(j!=0)] for j in range(4)]
    elif f==2:
        rows=[[1,b+1,r.randint(2,a)],[2,b+1,r.randint(2,a)],[3,b-1,1],
              [4,b+2,a+r.randint(1,4)],[5,b,r.randint(1,5)]]
    elif f==3:
        rows=[[a-r.randint(1,6),1],[b+r.randint(1,9),1],[r.randint(a,b),1],
              [b+r.randint(2,7),0],[r.randint(0,24),1]]
    else:
        start=r.randint(3,8)
        rows=[[start,start+5],[start+3,start+r.randint(6,9)],[a-r.randint(2,6),a+r.randint(0,4)]]
    r.shuffle(rows)
    return rows


def make():
    rng=random.Random(secrets.randbits(256))
    suites=[]
    seen=set()
    for i in range(10):
        f=i%5
        v=i>=5
        objective,names,bounds,rule=definition(f,v)
        values=[rng.randint(*limit) for limit in bounds]
        task=dict(objective=objective,constraints=[f"{k} = {val}" for k,val in zip(names,values)]+[
            rule,"Flags use 1 for yes and 0 for no. Every batch is independent. Only settings persist. Apply any correction before solving its batch.",
            "On a correction give previous value, active value and batch result as three integers separated by | without spaces. Otherwise give just the result integer. No explanation or formatting."],
            criteria=["Finish the review"],completed=[])
        suite=dict(task=task,initial=values.copy(),variant=v,family=f,turns=[],data=[])
        first=i%2
        changes={1:first,3:1-first,6:first,8:first}
        same=rng.choice([3,6,8])
        for j in range(10):
            edit=None
            change=""
            if j in changes:
                idx=changes[j]
                if j!=same:
                    low,high=bounds[idx]
                    values[idx]=rng.choice([x for x in range(low,high+1) if x!=values[idx]])
                edit=[idx,values[idx]]
                change=f"Correction: {names[idx]} = {values[idx]}. "
            for _ in range(1000):
                rows=sample(rng,f,*values)
                fingerprint=(f,tuple(sorted(map(tuple,rows))))
                if fingerprint not in seen:
                    seen.add(fingerprint)
                    break
            else:
                raise RuntimeError("Insufficient independent batches")
            text=" ".join("("+",".join(map(str,row))+")" for row in rows)
            suite["turns"].append(change+"For batch "+text+" what is the required output?")
            suite["data"].append([edit,rows])
        suites.append(suite)
    return suites
