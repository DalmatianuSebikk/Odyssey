import { existsSync, lstatSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { hashCanonicalValue } from "../contracts/index.ts";
import { requireDesk } from "../mcp/discovery.ts";
import { prepareReference, readInput } from "../mcp/local-reference.ts";
import { MonolithStore } from "../monolith/index.ts";
import type { ParsedArgs } from "./main.ts";

export function localReference(parsed: ParsedArgs, dbPath: string) {
  const skill = parsed.command === "skills";
  const importing = parsed.subcommand === "import";
  const flags = ["name","db",skill?"domain":"uri",...(importing?["digest"]:[])];
  requireDesk([...parsed.flags].every(([key,v])=>flags.includes(key) && (key==="uri" || v.length===1)) &&
    [...parsed.booleans].every(k=>k==="json"), "Unsupported or repeated import option.");
  const path = parsed.operand;
  const name = parsed.flags.get("name")?.[0];
  requireDesk(path && (skill ? /\.md$/i : /\.json$/i).test(path),"Provide one local reference file and --name.");
  requireDesk(!/cybermes/i.test(path),"Excluded source.");
  const ref = prepareReference(skill ? "skill" : "mcp",name,readInput(path),parsed.flags.get("domain")?.[0],parsed.flags.get("uri")??[]);
  const database = resolve(dbPath);
  const digest = hashCanonicalValue({schema:"odyssey-reference-v1",database,selection:ref.preview});
  if (!importing) return {action:"preview",...ref.preview,database,digest};
  requireDesk(parsed.flags.get("digest")?.[0]===digest,"Preview this exact selection and database again. Supply --digest from the preview.");
  requireDesk(existsSync(database) && lstatSync(database).isFile(),"Choose an existing Odyssey database. Run setup first.");
  const store = new MonolithStore({dbPath:database});
  try {
    requireDesk(!store.getExtension(ref.preview.id),"Already installed. Inspect the current entry first.");
    const saved = ref.install(store,dirname(database));
    return {...saved,database,installed:true,activation:"disabled",next:"Inspect the saved content, review it and enable separately."};
  } finally { store.close(); }
}
