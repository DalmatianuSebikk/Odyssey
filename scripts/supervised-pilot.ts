import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hashCanonicalValue } from "../src/contracts/canonical.ts";
import { strictJson } from "../src/extensions/defensive-import.ts";
import { pilotTemplate, scoreSupervisedPilot } from "../src/evaluation/assessment/supervised-pilot.ts";
import { OFFLINE_CONTROL_PILOT_REVIEW_KINDS, OFFLINE_CONTROL_RELEASE_REVIEW_KINDS } from "../src/evaluation/assessment/offline-control-release.ts";

const [action, path, ...extra] = process.argv.slice(2);
const read = (file:string) => strictJson(readFileSync(file,"utf8"), 2*1024*1024);
if (!path || extra.length) throw Error("Use init NEW_DIR, digest JSON_FILE or score DIR.");
if (action === "init") {
  mkdirSync(path,{mode:0o700});
  const files = { ...pilotTemplate(), checklist:{ before:OFFLINE_CONTROL_PILOT_REVIEW_KINDS, after:OFFLINE_CONTROL_RELEASE_REVIEW_KINDS } };
  for (const [name,value] of Object.entries(files))
    writeFileSync(join(path,name+".json"), JSON.stringify(value,null,2)+"\n",{flag:"wx",mode:0o600});
  console.log("Prepared blank paired review sheets. Keep labels separate. No authorization or measurements recorded.");
} else if (action === "digest") console.log(hashCanonicalValue(read(path)));
else if (action === "score") {
  const score = scoreSupervisedPilot(read(join(path,"plan.json")), read(join(path,"labels.json")), read(join(path,"capture.json")));
  console.log(JSON.stringify(score,null,2));
  if (score.stop) process.exitCode = 2;
} else throw Error("Unknown pilot action.");
