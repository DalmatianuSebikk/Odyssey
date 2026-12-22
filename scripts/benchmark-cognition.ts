import { readFileSync, statSync } from "node:fs";
import { strictJson } from "../src/extensions/defensive-import.ts";
import { cognitionEffectiveness } from "../src/evaluation/assessment/cognition-effectiveness.ts";

const [path,...extra] = process.argv.slice(2);
const maximum = 1024*1024;
if (!path || extra.length || !statSync(path).isFile() || statSync(path).size > maximum)
  throw new Error("Supply one local controlled --admissible-only receipt, maximum 1 MiB.");
console.log(JSON.stringify(cognitionEffectiveness(strictJson(readFileSync(path,"utf8"),maximum)),null,2));
