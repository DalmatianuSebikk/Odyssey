/** Exact, bounded arithmetic for explicit operator expressions. No host evaluator. */
export type Fraction=readonly [bigint,bigint];
function fraction(n:bigint,d=1n):Fraction {
  if(!d)throw Error("zero denominator");
  if(d<0n){n=-n;d=-d}
  let a=n<0n?-n:n,b=d;
  while(b){[a,b]=[b,a%b]}
  n/=a;d/=a;
  if(n.toString().length>96||d.toString().length>96)throw Error("result too large");
  return [n,d];
}

export function exactText([n,d]:Fraction):string {
  const sign=n<0n?"-":"", abs=n<0n?-n:n;
  let remainder=abs%d;
  if(!remainder)return String(n/d);
  let digits="";
  while(remainder && digits.length<32){
    remainder*=10n;
    digits+=String(remainder/d);
    remainder%=d;
  }
  return remainder?n+"/"+d:sign+String(abs/d)+"."+digits;
}

/** Callers resolve identifiers only against current operator bindings. */
export function evaluateExpression(source:string,resolve:(name:string)=>Fraction):Fraction {
  if(source.length>512)throw Error("expression too long");
  const tokens=source.match(/[A-Za-z_][A-Za-z_0-9]*|\d+(?:\.\d+)?|\S/gu)??[];
  if(tokens.length>96)throw Error("too many tokens");
  let i=0;
  function atom(depth:number):Fraction {
    if(depth>16)throw Error("nested expression");
    const t=tokens[i++];
    if(!t)throw Error("operand expected");
    if(t==="+"||t==="-"){
      const [n,d]=atom(depth+1);
      return [t==="-"?-n:n,d];
    }
    if(t==="("){
      const x=sum(depth+1);
      if(tokens[i++]!==")")throw Error("unclosed group");
      return x;
    }
    if(/^[A-Za-z_]/.test(t))return resolve(t);
    if(!/^\d/.test(t)||t.length>48)throw Error("invalid literal");
    const decimals=t.split(".")[1]?.length??0;
    return fraction(BigInt(t.replace(".","")),10n**BigInt(decimals));
  }
  function product(depth:number):Fraction {
    let v=atom(depth);
    while(tokens[i]==="*"||tokens[i]==="/"){
      const op=tokens[i++],[n,d]=atom(depth);
      v=op==="*"?fraction(v[0]*n,v[1]*d):fraction(v[0]*d,v[1]*n);
    }
    return v;
  }
  function sum(depth:number):Fraction {
    let v=product(depth);
    while(tokens[i]==="+"||tokens[i]==="-"){
      const op=tokens[i++],[n,d]=product(depth);
      v=fraction(v[0]*d+(op==="+"?n:-n)*v[1],v[1]*d);
    }
    return v;
  }
  const value=sum(0);
  if(i!==tokens.length)throw Error("trailing data");
  return value;
}
