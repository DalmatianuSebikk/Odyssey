import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {expect, test} from "bun:test";
import {prepareMatchedReading, readMatchedAnswer} from "../../scripts/matched-reading.ts";

const item = {id:"fruit",report:"Cherries and apples.",question:"Pick 2 fruits.",
  options:["A) Apple","B) Berry","C) Cherry"],correct_answer:["NO_KEY"]};

test("matched preflight balances position, hides keys, and uses the same answer contract",()=>{
  const plan=prepareMatchedReading(item);
  expect(plan).toHaveLength(6);
  expect(plan).toEqual(prepareMatchedReading(item));
  for (const arm of ["full","control"]) {
    const rows=plan.filter(row=>row.arm===arm);
    expect(rows).toHaveLength(3);
    for(const i of [0,1,2]) expect(new Set(rows.map(r=>r.order[i])).size).toBe(3);
    for (const row of rows) {
      const {local,glm}=row;
      expect(local.messages).toEqual(glm.messages);
      expect(local.response_format).toEqual({type:"json_object"});
      expect(glm.response_format).toEqual(local.response_format);
      expect(glm.max_tokens).toBe(local.max_tokens);
      expect(glm.thinking.type).toBe("disabled");
      expect(local.reasoning_effort).toBe("none");
      const text=JSON.stringify(glm.messages);
      expect(text.includes(item.report)).toBe(arm==="full");
      expect(text).not.toContain("NO_KEY");
      expect(text).not.toContain("<json_object>");
      expect(readMatchedAnswer(row,'<json_object>{"correct_answers":["A","C"]}</json_object>',"stop").failure).toBe("invalid-json");
      const mapped=row.order.flatMap((original,i)=>original==="B"?[]:["ABC"[i]]);
      expect(readMatchedAnswer(row,JSON.stringify({correct_answers:mapped}),"stop")).toEqual({failure:null,letters:["A","C"]});
      expect(readMatchedAnswer(row,'{"correct_answers":["C"]}',"stop").failure).toBe("count-mismatch");
      expect(readMatchedAnswer(row,'{"correct_answers":["D","B"]}',"stop").failure).toBe("unavailable-option");
      expect(readMatchedAnswer(row,'{"correct_answers":["B","B"]}',"stop").failure).toBe("invalid-options");
      expect(readMatchedAnswer(row,'{"correct_answers":["A","C"]}',"length")).toEqual({failure:"cutoff",letters:[]});
    }
  }
});

test("position-dependent wording cannot enter the rotation study",()=>{
  expect(()=>prepareMatchedReading({...item,options:["A) Apple","B) All of the above"]})).toThrow(/position/);
  for (const text of ["A and B","A & B","The first two options","Both A and B","All above"]) {
    expect(()=>prepareMatchedReading({...item,options:["A) Apple","B) Berry","C) "+text]})).toThrow(/position/);
  }
  expect(()=>prepareMatchedReading({...item,question:"Which of options A and B?"})).toThrow(/position/);
});

test("matched preflight has no live mode",()=>{
  const r=Bun.spawnSync({cmd:["bun","run","preflight:matched","--confirm-live"],stdout:"pipe",stderr:"pipe"});
  expect(r.exitCode).toBe(1);
  expect(r.stderr.toString()).toContain("Usage: bun run preflight:matched");
});

test("matched count enforces exactly and spelled-out selection counts", () => {
  for (const question of ["Select exactly 2 fruits.", "Choose two fruits.", "Pick exactly two."]) {
    const [row] = prepareMatchedReading({...item,question});
    expect(row!.question).toBe(question);
    expect(readMatchedAnswer(row!, '{"correct_answers":["A"]}', "stop").failure).toBe("count-mismatch");
    expect(readMatchedAnswer(row!, '{"correct_answers":["A","B"]}', "stop").failure).toBeNull();
  }
});

for (const question of ["Pick 1 or 2 fruits", "Select 1–2", "Choose at most 2", "Pick two or three", "Select two or more", "Pick 1.5", "Choose exactly 4"]) {
  test("matched count rejects ambiguous or impossible instructions " + question, () => {
    expect(() => prepareMatchedReading({...item,question})).toThrow(/count/);
  });
}

for (const question of ["Select only the two fruits.", "Select the two fruits.", "Choose only two.", "Pick any 2 fruits.",
  "Which two are fruits?", "Choose the best two options."]) {
  test("matched count honors " + question, () => {
    const [row] = prepareMatchedReading({...item,question});
    expect(row!.question).toBe(question);
    expect(readMatchedAnswer(row!, '{"correct_answers":["C"]}', "stop").failure).toBe("count-mismatch");
    expect(readMatchedAnswer(row!, '{"correct_answers":["A","C"]}', "stop").failure).toBeNull();
  });
}

for (const question of ["Choose either one or two.", "Select at  least two.", "Pick one or both", "Select 2+", "Choose 1, 2 or 3",
  "Choose no more than two", "Pick one or multiple", "Select -1", "Select two (or more)"]) {
  test("matched preflight excludes uncertain counts in " + question, () => {
    expect(() => prepareMatchedReading({...item,question})).toThrow(/count/);
  });
}

for (const text of ["All but A", "All except C", "All of the preceding", "The first and third", "Both (A) and (B)", "Only B", "B only", "None of these options",
  "Option (A)", "The above two answers"]) {
  test("matched preflight excludes position references in " + text, () => {
    expect(() => prepareMatchedReading({...item,options:["A) Apple","B) Berry","C) "+text]})).toThrow(/position/);
  });
}

test("a number in a compound adjective does not set an answer count", () => {
  const [row] = prepareMatchedReading({...item,question:"Which two-year period was the warmest?",
    options:["A) 2018–19","B) 2020–21","C) 2022–23"]});
  expect(readMatchedAnswer(row!, '{"correct_answers":["C"]}', "stop").failure).toBeNull();
});

test("single-item rotations give each arm a turn going first", () => {
  const starts = prepareMatchedReading(item).filter((_,i)=>i%2===0);
  expect(new Set(starts.map(row=>row.arm)).size).toBe(2);
});

test("offline arm order balances adjacent rotations per item and across unequal option counts", () => {
  const root = mkdtempSync(join(tmpdir(), "odyssey-matched-"));
  const items = [item, {...item,id:"four",options:[...item.options,"D) Date"]},
    {...item,id:"five",options:[...item.options,"D) Date","E) Elderberry"]}];
  function plan(name: string, inputs: typeof items) {
    const input=join(root,"items.json"), output=join(root,name);
    writeFileSync(input, JSON.stringify(inputs));
    const r=Bun.spawnSync({cmd:["bun","run","preflight:matched",input,output],stdout:"pipe",stderr:"pipe"});
    expect(r.exitCode).toBe(0);
    const result=JSON.parse(readFileSync(output,"utf8"));
    expect(result.providerCalls).toBe(0);
    return result.schedule as {id:string; arm:string; rotation:number; order:string[]}[];
  }
  try {
    const rows = plan("schedule.json",items);
    expect(plan("other.json",items.map(input=>({...input,correct_answer:["B"]})))).toEqual(rows);
    expect(rows).toHaveLength(24);
    let at = 0, balance = 0;
    for (const input of items) {
      let within = 0;
      for (let rotation = 0; rotation<input.options.length; rotation++) {
        const first=rows[at++]!, second=rows[at++]!;
        expect(first).toMatchObject({id:input.id,rotation});
        expect(second).toMatchObject({id:input.id,rotation,order:first.order});
        expect([first.arm,second.arm].sort()).toEqual(["control","full"]);
        within += first.arm==="full" ? 1 : -1;
      }
      expect(Math.abs(within)).toBeLessThanOrEqual(1);
      balance+=within;
    }
    expect(balance).toBe(0);
    // Pinned for the strict uppercase, single-key contract. Scheduling must preserve both requests.
    expect(rows.slice(0,2).find(row=>row.arm==="control")).toMatchObject({
      order:["C","A","B"],
      localHash:"sha256:91a446895a74b36f5facf68147d2bc5c1724358ed3b471e34b5d80d0ea400b01",
      glmHash:"sha256:4ebbedf39d3e028a7ce03cf6b1b426d890da30da5b1dcf91698b07597ca59f44",
    });
  } finally { rmSync(root,{recursive:true,force:true}); }
});
