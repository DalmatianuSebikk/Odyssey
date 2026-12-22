import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { largeModel } from "../../scripts/hotpot-reader.ts";
import * as reader from "../../scripts/cybersoc-reader.ts";

test("CyberSOCEval verifies Meta parser, Jaccard, malformed cases and denominator before inference", () => {
  const r=Bun.spawnSync({cmd:["python3","-I","-S","-B","scripts/cybersoc-score.py","--check"],stdout:"pipe",stderr:"pipe"});
  expect(r.exitCode).toBe(0);
  expect(JSON.parse(r.stdout.toString()).controls).toBeGreaterThanOrEqual(8);
});

test("CyberSOCEval sends exactly the projected report prompt through HAL without other context", async () => {
  const root=mkdtempSync(join(tmpdir(),"soc-test-"));
  const text='FULL REPORT and public options only A) Apple B) Berry C) Cherry';
  const projected={prompt:text,question:"FULL REPORT",options:["A) Apple","B) Berry","C) Cherry"],correct_answer:["NO_GOLD"],source:"NO_SOURCE"};
  try {
    let calls=0;
    const r=await reader.assessReport(root,projected,1,async req=>{
      calls++;
      const body=JSON.parse(req.body!);
      expect(body.model).toBe(largeModel);
      expect(body.messages[1].content).toBe(text);
      expect(req.body!).not.toContain("NO_");
      return {ok:true,latencyMs:1,response:{status:200,headers:{},body:null,textBody:JSON.stringify({model:largeModel,
        choices:[{finish_reason:"stop",message:{role:"assistant",content:'<json_object>{"correct_answers":["A","C"]}</json_object>'}}]})}};
    });
    expect(r.calls).toBe(1);
    expect(calls).toBe(1);
    expect(r.operations).toEqual(["context.compile","hal.domain-reasoning"]);
    expect(r.salReviews).toBe(0);
    expect(r.references).toHaveLength(0);
    expect(r.accepted).toBe(true);
    expect(r.response).toContain("correct_answers");
  } finally { rmSync(root,{recursive:true,force:true}); }
});

test("CyberSOCEval refuses unpinned corpus and requires explicit inference mode", () => {
  for(const [args,msg] of [[[],"Usage"],[["--data","package.json","--reports","missing","--out","unused","--confirm-local-inference"],"checksum"]] as const){
    const r=Bun.spawnSync({cmd:["bun","run","compare:cybersoc",...args],stdout:"pipe",stderr:"pipe"});
    expect(r.exitCode).toBe(1);
    expect(r.stderr.toString()).toContain(msg);
  }
});

test("CyberSOCEval JSON control only adds a schema and uses identical report messages", async () => {
  const root=mkdtempSync(join(tmpdir(),"soc-format-"));
  const sent:string[]=[];
  try {
    for (const constrained of [false,true]) {
      const row=await reader.assessReport(root,{prompt:"Entire example. A) Apple B) Berry C) Cherry",question:"Entire example.",options:["A) Apple","B) Berry","C) Cherry"]},0,async req=>{
        sent.push(req.body!);
        return {ok:true,latencyMs:1,response:{status:200,headers:{},body:null,textBody:JSON.stringify({model:largeModel,
          choices:[{finish_reason:"stop",message:{role:"assistant",content:'{"correct_answers":["C"]}'}}]})}};
      },constrained);
      expect(row.accepted).toBe(true);
    }
    const original=JSON.parse(sent[0]!);
    const {response_format,...rest}=JSON.parse(sent[1]!);
    expect(response_format.type).toBe("json_schema");
    expect(rest).toEqual(original);
    expect(reader.parseChoice("unfinished","length").failure).toBe("cutoff");
    expect(reader.parseChoice('{"correct_answers":["A","A"]}',"stop").failure).toBe("invalid-options");
  } finally { rmSync(root,{recursive:true,force:true}); }
});

test("CyberSOCEval groups uncertainty by whole report and checks missing and extra choices", () => {
  const script = `
import runpy
r = runpy.run_path("scripts/report-cybersoc.py")
rows = [dict(report=k, parsed=True, exact=x, strictExact=x, jaccard=x, strictJaccard=x)
        for k, x in [('a', 1), ('a', 1), ('b', 0)]]
c = r['intervals'](rows, 500)['exact']
assert c['point']==2/3 and c['lo']==0 and c['hi']==1
assert c['omit']=={'a':0, 'b':1}
rows[-1]['parsed']=False
c = r['intervals'](rows, 500)
assert c['exact']['point']==1 and c['strictExact']['point']==2/3
assert c['exact']['omit']['a'] is None
assert r['reason'](dict(valid=True, missing=1, extra=1))=='mixed'
assert r['reason'](dict(valid=True, missing=0, extra=2))=='extra'
assert r['reason'](dict(valid=False))=='invalid'
`;
  const result=Bun.spawnSync({cmd:["python3","-I","-S","-B","-c",script],stdout:"pipe",stderr:"pipe"});
  expect(result.exitCode).toBe(0);
});
