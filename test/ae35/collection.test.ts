import { expect, test } from "bun:test";
import * as ae from "../../src/ae35/index.ts";

const request = {
  today:"2028-02-29", partial:true, remaining:2, available:["schedule","files"] as const
};
const plan=(question:string)=>ae.planCollectionRead({...request,question});
test("a partial sample cannot establish a full-day count or gap between meetings",()=>{
  for(const question of ["How many events do I have today?", "Summarize my appointments on February 29th, 2028",
    "On 2028-02-29 how much time is there between my meetings?"]){
    expect(plan(question)).toEqual({kind:"schedule",day:"2028-02-29"});
  }
  expect(plan("How many meetings on February 30, 2028?")).toBeNull();
  expect(plan("How many meetings between 2028-03-01 and 2028-03-03?")).toBeNull();
  expect(plan("How many meetings today and tomorrow?")).toBeNull();
});
test("choose metadata over a repeated content search for size and sharing queries",()=>{
  expect(plan("Which document is smallest?")).toEqual({kind:"files",field:"bytes"});
  expect(plan("List files shared with our group")).toEqual({kind:"files",field:"sharing"});
  expect(plan("What did the file say about the largest meeting?")).toBeNull();
  expect(plan("Summarize the attached document")).toBeNull();
});
test("an index request requires a partial result, permission, and remaining budget",()=>{
  for(const options of [{partial:false},{remaining:0},{available:[]},{remaining:NaN}]){
    expect(ae.planCollectionRead({...request,question:"Which file is largest?",...options})).toBeNull();
  }
});
