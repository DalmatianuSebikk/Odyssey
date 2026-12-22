/** No live mode. Optional input is a single local case with recorded responses. */
import {readFileSync} from "node:fs";
import {reviewSheet} from "../src/evaluation/reading-support.ts";
import {ensure} from "./hotpot-common.ts";
import {parseCase,readingPlan,profiles,replayReading} from "./reading-trials.ts";

const args=process.argv.slice(2);
if(!args.length){
  const example={report:"The basket contains only pears.",question:"Which fruit is in the basket?",
    options:["A) Pear","B) Plum"]};
  for(const profile of profiles){
    const records=readingPlan(example,profile).map(({arm,hash,repeat,body})=>({
      arm,hash,repeat,reply:JSON.stringify({model:JSON.parse(body).model,choices:[{finish_reason:"stop",
        message:{role:"assistant",content:JSON.stringify({correct_answers:[repeat?"B":"A"]})}}]})
    }));
    const result=await replayReading(example,profile,records);
    ensure(result.summary.every(s=>s.usable===1 && s.disagreements===1) &&
      result.rows.every(r=>r.support?.status===(r.repeat?"contradicted":"supported")),"Control failed");
    console.log(profile,"scripted controls passed, zero provider calls");
  }
} else {
  ensure(args.length===1 && !args[0]!.startsWith("-"),"Expected one offline case file");
  let scenario;
  try { scenario=parseCase(readFileSync(args[0]!,"utf8")); }
  catch { throw new Error("Cannot read offline case"); }
  const {input,profile,records,reviews}=scenario;
  const result=records===undefined ? {mode:"offline-plan",profile,
    plan:readingPlan(input,profile).map(({arm,repeat,hash})=>({arm,repeat,hash})),sheet:reviewSheet(input)} :
    await replayReading(input,profile,records,reviews);
  console.log(JSON.stringify(result));
}
