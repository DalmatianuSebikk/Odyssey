/** Deterministic checks on explicitly typed records. Never select an operation from prose. */
import { strictJson } from "../extensions/defensive-import.ts";

export interface TableRecord { id:string; content:string }
export interface Derivation {
  readonly value:string;
  readonly inputs:readonly string[];
}
export const operations=["lookup","balance","transfer","selection","assignment"] as const;
export type Operation=typeof operations[number];
const integer=(s:string)=>/^[+-]?\d{1,30}$/.test(s)?BigInt(s):null;
const time=(s:string)=>{
  const t=/^([01]\d|2[0-3]):([0-5]\d)$/.exec(s);
  return t?Number(t[1])*60+Number(t[2]):null;
};
type Table={id:string;rows:string[][]};
function tables(records:readonly TableRecord[]){
  const result=new Map<string,Table>();
  for (const {id,content} of records) {
    try {
      const row=strictJson(content) as {type:unknown;rows:unknown};
      if (!row || typeof row.type!=="string" || result.has(row.type) || Object.keys(row).length!==2 ||
          !Array.isArray(row.rows) || row.rows.length>256 ||
          !row.rows.every(cells=>Array.isArray(cells) && cells.length>0 &&
            cells.every(v=>typeof v==="string" && v.trim() && v.trim()===v)) ||
          new Set(row.rows.map(r=>r[0])).size!==row.rows.length) return null;
      result.set(row.type,{id,rows:row.rows});
    } catch {return null;}
  }
  return result;
}

export function checkTables(operation:Operation,fieldValue:string,records:readonly TableRecord[]):Derivation|null {
  if(records.length>128 || records.some(r=>r.content.length>8192) ||
      new Set(records.map(r=>r.id)).size!==records.length) return null;
  const data=tables(records);
  if(!data || data.size!==3) return null;
  const inputs=records.map(r=>r.id).sort();
  const rows=(key:string,width:number)=>{
    const table=data.get(key);
    return table?.rows.every(row=>row.length===width) ? table.rows : null;
  };
  if(operation==="balance") {
    const opening=rows("opening",1),entries=rows("entries",2),voids=rows("voids",1);
    const adjustment=integer(fieldValue);
    if(opening?.length!==1 || !entries || !voids || adjustment===null) return null;
    const initial=integer(opening[0]![0]!);
    if(initial===null || voids.some(v=>!entries.some(e=>e[0]===v[0])))return null;
    let total=initial+adjustment;
    for(const entry of entries){
      const amount=integer(entry[1]!);
      if(amount===null)return null;
      if(!voids.some(v=>v[0]===entry[0]))total+=amount;
    }
    return {value:String(total),inputs};
  }
  if(operation==="transfer"){
    const timing=rows("timing",2),departures=rows("departures",2),cancelled=rows("cancelled",1);
    const start=fieldValue.endsWith(" UTC") ? time(fieldValue.slice(0,-4)):null;
    if(timing?.length!==1 || !departures || !cancelled || start===null ||
       cancelled.some(c=>!departures.some(d=>d[0]===c[0])))return null;
    const offset=integer(timing[0]![0]!),wait=integer(timing[0]![1]!);
    if(offset===null || offset < -840n || offset>840n || wait===null || wait<0n || wait>=1440n)return null;
    const earliest=start+Number(offset+wait);
    if(start+Number(offset)<0 || earliest>=1440 || departures.some(row=>time(row[1]!)===null))return null;
    const choices=departures.filter(row=>time(row[1]!)!>=earliest && !cancelled.some(c=>c[0]===row[0]))
      .sort((a,b)=>time(a[1]!)!-time(b[1]!)!);
    if(!choices.length || choices[0]![1]===choices[1]?.[1])return null;
    return {value:choices[0]![0]!,inputs};
  }
  if(operation==="selection"){
    const offers=rows("offers",3),excluded=rows("excluded",1),discounts=rows("discounts",2);
    const minimum=integer(fieldValue);
    if(!offers || !excluded || !discounts || minimum===null || minimum<0n ||
      [...excluded,...discounts].some(d=>!offers.some(o=>o[0]===d[0])))return null;
    const choices:{id:string;price:bigint;capacity:bigint}[]=[];
    for(const row of offers) {
      const capacity=integer(row[1]!),fee=integer(row[2]!);
      const reduction=integer(discounts.find(d=>d[0]===row[0])?.[1]??"0");
      if(capacity===null || capacity<0n || fee===null || reduction===null || reduction<0n || fee<reduction)return null;
      if(capacity>=minimum && !excluded.some(e=>e[0]===row[0]))
        choices.push({id:row[0]!,price:fee-reduction,capacity});
    }
    choices.sort((a,b)=>a.price!==b.price ? (a.price<b.price?-1:1) :
      a.capacity===b.capacity ? 0 : a.capacity>b.capacity ? -1 : 1);
    const [first,second]=choices;
    if(!first || (first.price===second?.price && first.capacity===second.capacity))return null;
    return {value:first.id,inputs};
  }
  if(operation==="assignment"){
    const links=rows("links",2),roster=rows("roster",3),absent=rows("absent",1);
    if(!links || !roster || !absent || absent.some(a=>!roster.some(r=>r[0]===a[0])))return null;
    const key=links.find(r=>r[0]===fieldValue)?.[1];
    const pair=roster.find(r=>r[0]===key);
    return pair ? {value:pair[absent.some(r=>r[0]===key)?2:1]!,inputs} : null;
  }
  return null;
}
