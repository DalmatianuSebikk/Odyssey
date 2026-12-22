import {expect,test} from "bun:test";
import {reasoningState} from "../../src/ae35/reasoning-state.ts";
import {evaluateExpression,exactText} from "../../src/reasoning/checked-expression.ts";
const calc=(s:string)=>exactText(evaluateExpression(s,()=>{throw Error("unbound")}));

test("bounded rational arithmetic respects signs, order, precision and non-terminating fractions",()=>{
 for(const [expr,result] of [
   ["0.1+0.2","0.3"],["-0.1 * (1 + 2.5)","-0.35"],["1 / (3 / 2)","2/3"],
   ["1/3*3","1"],["0001.20+0.8","2"],["9007199254740993 + 2","9007199254740995"],
   ["6/2/3","1"],["7-2*3+1","2"],["5- -3","8"],["0 / (-1)","0"],
 ] as const)expect(calc(expr)).toBe(result);
 for(const expr of ["","2%3","1..2","1.2.3","1.2 x","1 2","(3","5)","4 / (2-2)","7 *",
   "1".repeat(49),"1234+".repeat(70)+"1","1".repeat(48)+"*"+"9".repeat(48)+"*100"]){
   expect(()=>calc(expr)).toThrow();
 }
});

test("derivation graph rejects blocked dependencies and exposes no secret fields in the receipt",()=>{
 const constraints=["A = 5","B := A * A","C := B + A","J := L","L := J","K := Missing + A","Assumption: Missing = 5"];
 const state=reasoningState(constraints,"Calculate: C + B",false,false);
 expect(state.answer).toBe("55");
 expect(state.receipt.dependencies).toEqual([0,1,2]);
 expect(state.receipt.blocked).toBe(3);
 expect(JSON.stringify(state.receipt)).not.toContain("Missing");
 expect(state.labels?.unresolved).toEqual(["J","L","K"]);
 expect(reasoningState(constraints,"Calculate: C",false,true).answer).toBeUndefined();
 expect(reasoningState(constraints,"Calculate: C",true,false).answer).toBeUndefined();
 expect(reasoningState(["D = 4","D = 7","E := D * 4"],"Calculate: E",false,false).receipt.conflicts).toBe(1);
});

test("named calculations agree with direct integer arithmetic for mixed signed inputs",()=>{
 for(let i=-16;i<=16;i++)for(let j=-5;j<=5;j++){
   const answer=reasoningState(["u = "+i,"v = "+j,"z := (u+v) * (u-v)"],"Calculate: z",false,false).answer;
   expect(answer).toBe(String(i*i-j*j));
 }
});
