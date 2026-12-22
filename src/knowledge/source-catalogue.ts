import { hashCanonicalValue, type ExtensionLockEntry } from "../contracts/index.ts";
import { loadMcpServerConfig } from "../mcp/client.ts";
import { verifyExtensionIntegrity } from "../extensions/verify.ts";

export function sourceCatalogue(installed:readonly ExtensionLockEntry[]) {
  const components = installed.map(entry => {
    const {extensionId:id, type, activation, manifestHash, version} = entry;
    const compatible = entry.compatibility.status === "compatible";
    let intact = true;
    if (compatible && activation === "enabled") {
      try { intact = !verifyExtensionIntegrity(entry.contentRoot,entry.manifest).issues.length; }
      catch { intact = false; }
    }
    const status = !compatible ? "incompatible" : !intact ? "changed" : activation !== "enabled" ? "disabled" :
      type === "plugin" || type === "math-extension" ? "metadata" : "enabled";
    const resources = type === "mcp-server" && status === "enabled"
      ? loadMcpServerConfig(entry)?.approvedResourceUris ?? [] : [];
    return {id,type,status,manifestHash,version,resources};
  }).sort((a,b)=>a.id.localeCompare(b.id));
  return {digest:hashCanonicalValue(components),components};
}
