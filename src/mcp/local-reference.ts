/** Offline compatibility check for one explicit, non-executable reference. */
import { closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { ODYSSEY_EXTENSION_INTERFACE_VERSION, sha256Digest, type ExtensionLockEntry, type ExtensionManifest } from "../contracts/index.ts";
import { strictRecord } from "../contracts/engagement.ts";
import { createDefaultDomainRegistry } from "../discovery/index.ts";
import { createExtensionCatalogue, OPERATOR_EXTENSION_ROOT } from "../extensions/catalogue.ts";
import { field, record, strictJson } from "../extensions/defensive-import.ts";
import { canonicalManifestHash, parseExtensionManifestText } from "../extensions/manifest.ts";
import { candidate, requireDesk } from "./discovery.ts";
import { checkedUris, McpVersions } from "./versions.ts";
import type { MonolithStore } from "../monolith/index.ts";
import { verifyExtensionIntegrity } from "../extensions/verify.ts";

export function readInput(path: string) {
  const max = 64 * 1024;
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    requireDesk(stat.isFile() && stat.size > 0 && stat.size <= max, "Select a regular file of 1–65536 bytes.");
    const bytes = new Uint8Array(stat.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const n = readSync(fd, bytes, offset, bytes.length - offset, null);
      if (!n) break;
      offset += n;
    }
    requireDesk(offset === stat.size, "File size changed. Preview again.");
    return new TextDecoder("utf-8", {fatal:true}).decode(bytes.subarray(0,offset));
  } finally { closeSync(fd); }
}

const source = "Local JSON";
function mcpReference(name: string, text: string, resources: readonly string[]) {
  const root = record(strictJson(text));
  const keys = ["mcpServers","servers","mcp","mcp_servers"].filter(k => Object.hasOwn(root,k));
  requireDesk(keys.length === 1, "Use a JSON configuration with one supported server map.");
  const entries = record(root[keys[0]!]);
  requireDesk(Object.keys(entries).length <= 100, "Select a file with at most 100 entries.");
  requireDesk(Object.hasOwn(entries,name), "No entry with this exact name.");
  const entry = strictRecord(entries[name],["url","serverUrl","type","transport","enabled","disabled"],"Server entry");
  requireDesk(("url" in entry) !== ("serverUrl" in entry) && !("type" in entry && "transport" in entry) &&
    (!("enabled" in entry) || entry.enabled === true) && (!("disabled" in entry) || entry.disabled === false) &&
    (!("type" in entry) || typeof entry.type === "string") && (!("transport" in entry) || typeof entry.transport === "string"),
    "Expected one active HTTP URL and an unambiguous transport.");
  const item = candidate(source,name,entry);
  const {id,url} = item;
  requireDesk(item.status === "discovered" && url, item.reason);
  requireDesk(item.name === name, "Select a short, public server name without secrets.");
  const uris = checkedUris(resources);
  return {
    preview:{id,name,url,approvedResourceUris:uris,access:"informational resources only",availability:"unverified"},
    install:(store: MonolithStore, runtime: string) => new McpVersions(runtime,store).install(id,null,url,uris,"reference",source,null),
  };
}

function skillReference(name: string, text: string, domain: string | undefined) {
  const domains = createDefaultDomainRegistry().listDomainIds();
  requireDesk(domain && domains.includes(domain), "Choose --domain from " + domains.join(", "));
  requireDesk(/^[a-z][a-z0-9-]{0,40}$/.test(name), "Use a lowercase skill name with letters, digits and hyphens.");
  field(text,65536);
  // Treat name and description as inert text. Never interpret YAML, load linked files or register hooks.
  if (text.trimStart().startsWith("---")) {
    const lines = text.trimStart().split(/\r?\n/);
    const end = lines.indexOf("---",1);
    requireDesk(end > 1 && end <= 3 && lines.slice(1,end).every(l=>/^(name|description): +\S/.test(l)) &&
      lines.slice(end+1).join("").trim(), "Only simple name and description headers are supported.");
  }
  requireDesk(!/(?:-----BEGIN [\w ]*PRIVATE KEY-----|authorization:\s*(?:bearer|basic)\s+\S+|(?:api[_-]?key|password|token)\s*[:=]\s*\S+)/i.test(text),
    "Remove sensitive fields before importing a reference.");
  const id = "skill.local-" + name;
  const file = {path:"SKILL.md",bytes:new TextEncoder().encode(text).length,sha256:sha256Digest(text)};
  const limitations = ["Operator-supplied reference only. Treat as untrusted text. No execution or permission grants."];
  const manifest: ExtensionManifest = {
    extensionId:id,type:"skill",version:"1.0.0",requiredInterfaceVersion:ODYSSEY_EXTENSION_INTERFACE_VERSION,
    runtime:{platforms:[],minBunVersion:null},dependencies:[],capabilities:[],execution:"none",boundedInterface:null,
    source:{kind:"operator",repository:"Local reference",url:null,revision:file.sha256,
      licence:{spdx:"LicenseRef-OperatorLocal",noticeFile:null,attribution:"Private operator copy. No redistribution rights asserted."}},
    files:[file],references:[{referenceId:id+"#SKILL.md",path:file.path,title:name,priority:40,
      categories:["reference"],technologies:[],limitations}],
    review:{status:"pending",reviewer:"",reviewedAt:"",summary:"Requires local content review.",limitations},
    applicability:{domains:[domain],missionFamilies:"all",categories:["reference"],technologies:[]},
  };
  const encoded = JSON.stringify(manifest,null,2)+"\n";
  const parsed = parseExtensionManifestText(encoded);
  requireDesk(parsed.ok,"Invalid reference metadata.");
  const hash = canonicalManifestHash(parsed.manifest);
  return {
    preview:{id,name,domain,access:"Markdown reference only",file,manifestHash:hash},
    install:(store:MonolithStore,runtime:string) => store.withExtensionRevision(id,null,()=>{
      const root = join(runtime,OPERATOR_EXTENSION_ROOT);
      if (!existsSync(root)) mkdirSync(root,{mode:0o700});
      requireDesk(lstatSync(root).isDirectory(),"Invalid extension directory.");
      const path = join(root,id);
      // A new directory only. Never write into a previous import or replace a local file.
      requireDesk(!existsSync(path),"This name is in use. Choose a new reference name.");
      const catalogue = createExtensionCatalogue({store,sourceRoots:[root]});
      requireDesk(!catalogue.listAvailable().some(entry=>entry.extensionId===id),"Reference identity in use.");
      const stage = mkdtempSync(join(runtime,".skill-"));
      try {
        writeFileSync(join(stage,file.path),text,{flag:"wx",mode:0o600});
        writeFileSync(join(stage,"manifest.json"),encoded,{flag:"wx",mode:0o600});
        renameSync(stage,path);
      } finally {
        if (existsSync(stage)) rmSync(stage,{recursive:true,force:true});
      }
      const result = catalogue.install(id);
      requireDesk(result.ok && result.entry?.manifestHash === hash && result.entry.activation === "disabled",
        "Reference verification failed. Inspect the local catalogue.");
      return {id,hash,version:manifest.version};
    }),
  };
}

/** Both entry points validate bytes and metadata here. Web requests never provide a filesystem path. */
export function prepareReference(kind:unknown, name:unknown, text:unknown, domain:unknown, uris:unknown) {
  requireDesk(kind==="skill" || kind==="mcp","Choose a Markdown skill or an MCP configuration.");
  requireDesk(typeof name==="string" && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,40}$/.test(name) &&
    !/(?:token|secret|sk-|password)/i.test(name),"Use a short public reference name.");
  requireDesk(typeof text==="string" && text.length>0 && new TextEncoder().encode(text).length<=65536,
    "Choose a nonempty UTF-8 file up to 64 KiB.");
  requireDesk(!/cybermes/i.test(name) && !(kind==="skill" && /cybermes/i.test(text)), "Excluded source.");
  if(kind==="skill"){
    requireDesk(typeof domain==="string" && Array.isArray(uris) && !uris.length);
    return skillReference(name,text,domain);
  }
  requireDesk(domain===undefined && Array.isArray(uris));
  return mcpReference(name,text,uris);
}

export function localSkill(entry: ExtensionLockEntry) {
  return entry.type==="skill" && /^skill\.local-[a-z][a-z0-9-]{0,40}$/.test(entry.extensionId) &&
    entry.manifest.source.kind==="operator" && entry.manifest.source.repository==="Local reference";
}

/** Display only the verified operator copy. Do not follow a client path or a manifest-provided filename. */
export function inspectLocalSkill(runtime:string, entry:ExtensionLockEntry) {
  const root=resolve(runtime,OPERATOR_EXTENSION_ROOT);
  const dir=join(root,entry.extensionId);
  requireDesk(localSkill(entry) && resolve(entry.contentRoot)===dir && lstatSync(root).isDirectory() &&
    lstatSync(dir).isDirectory() && !verifyExtensionIntegrity(dir,entry.manifest).issues.length,
    "Skill integrity check failed. Review the installed copy.");
  const text=readInput(join(dir,"SKILL.md"));
  const ref=skillReference(entry.extensionId.slice("skill.local-".length),text,entry.manifest.applicability.domains[0]);
  requireDesk(ref.preview.manifestHash===entry.manifestHash,"The skill has changed. Refresh and verify.");
  return text;
}
