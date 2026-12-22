import {expect,test} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {MonolithStore} from "../../src/monolith/index.ts";

test("Human trial setup creates fresh local review records with no scores, dispatch or existing database changes",async()=>{
  const {prepareTrial}=await import(resolve("scripts/prepare-review.ts"));
  const dir=mkdtempSync(join(tmpdir(),"review-setup-"));
  const path=join(dir,"trial.sqlite");
  try{
    await prepareTrial(path);
    await expect(prepareTrial(path)).rejects.toThrow();
    const store=new MonolithStore({dbPath:path});
    try{
      const mission="review-pilot";
      const head=store.getMissionBriefSource(mission)!;
      expect(head.results.length).toBe(1);
      expect(store.requestAllowance(mission)).toMatchObject({limit:0,used:0});
      expect(store.trialEvents(mission)).toEqual([]);
      expect(store.artifactEditions(mission)).toEqual([]);
      expect(head.acquisitions).toHaveLength(2);
      expect(store.reserveRequest(mission)).toBe(false);
      expect((head.caseEvents??[]).filter(c=>c.action==="approve").map(c=>c.data.evidence.length).sort()).toEqual([1,2]);
    } finally {store.close();}
  }finally{rmSync(dir,{recursive:true,force:true});}
});
