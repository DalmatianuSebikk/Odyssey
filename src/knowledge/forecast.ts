/** Binary decision policy supplied by the host. Costs must share a unit.
 * A forecast is a model estimate. It is never independent evidence. */
export interface ForecastPolicy {
  readonly event:string;
  readonly temperature:number;
  readonly readCost:number;
  readonly falseAlarmCost?:number;
  readonly missCost?:number;
}
export interface ForecastReceipt {
  readonly raw:number;
  readonly probability:number;
  readonly risk:number;
  readonly reason:"required"|"uncertain"|"decide";
  readonly policyDigest:string;
}
const finiteCost=(n:number)=>Number.isFinite(n) && n>=1e-6 && n<=1e6;
export function validForecast(f:ForecastPolicy,choices:readonly string[]) {
  return !!f && choices.length===2 && choices.includes(f.event) &&
    Number.isFinite(f.temperature) && f.temperature>=0.5 && f.temperature<=3 &&
    Number.isFinite(f.readCost) && f.readCost>=0 && f.readCost<=1e6 &&
    (f.falseAlarmCost===undefined || finiteCost(f.falseAlarmCost)) &&
    (f.missCost===undefined || finiteCost(f.missCost)) &&
    Object.keys(f).every(k=>["event","temperature","readCost","falseAlarmCost","missCost"].includes(k));
}
const percentage=(x:unknown):x is number=>typeof x==="number" && Number.isInteger(x) && x>=0 && x<=100;
// Half a percentage point of clipping keeps log odds finite at the endpoints.
const logit=(n:number)=>Math.log(Math.max(.5,Math.min(99.5,n))/Math.max(.5,Math.min(99.5,100-n)));
const sigmoid=(x:number)=>1/(1+Math.exp(-x));

/** Minimize log loss by bisection on inverse temperature. Use separate,
 * independently adjudicated outcomes only. Never fit during a chat turn. */
export function fitDecisionTemperature(history:readonly {raw:number;occurred:boolean}[]) {
  if (!Array.isArray(history) || history.length<32 || history.length>100000 ||
      history.some(x=>!x || !percentage(x.raw) || typeof x.occurred!=="boolean") ||
      !history.some(x=>x.occurred) || !history.some(x=>!x.occurred))
    throw new Error("Provide 32 to 100000 adjudicated forecasts covering both outcomes.");
  const data=Array.from(history,x=>({z:logit(x.raw),y:Number(x.occurred)}));
  if (data.every(x=>x.z===0)) return 1;
  let lo=1/3,hi=2;
  for(let i=0;i<48;i++){
    const mid=(lo+hi)/2;
    const gradient=data.reduce((sum,{z,y})=>sum+z*(sigmoid(z*mid)-y),0);
    if(gradient<0)lo=mid;
    else hi=mid;
  }
  return 2/(lo+hi);
}

export function weighForecast(f:ForecastPolicy,raw:unknown,choices:readonly string[]) {
  if(!percentage(raw))return null;
  const probability=sigmoid(logit(raw)/f.temperature);
  const eventLoss=(1-probability)*(f.falseAlarmCost??1);
  const otherLoss=probability*(f.missCost??1);
  const risk=Math.min(eventLoss,otherLoss);
  const tie=Math.abs(eventLoss-otherLoss)<=1e-12*Math.max(eventLoss,otherLoss);
  const choice=tie?null:eventLoss<otherLoss?f.event:choices.find(x=>x!==f.event)!;
  // Perfect information cannot save more than current expected loss.
  // Crossing this bound permits one proposal, not proof the read will help.
  return {raw,probability,risk,choice,worthReading:risk>=f.readCost*(1-1e-12)};
}
