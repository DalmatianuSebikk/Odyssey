/** Optional per-OS smoke test. Uses one fresh synthetic item only, without inference or user input. */
import {nativeKeyring,systemVault} from "../src/cli/keyring.ts";
import {randomUUID} from "node:crypto";

const name="test-only-"+randomUUID();
const value="synthetic-"+randomUUID();
if(await nativeKeyring.get(name)!==null)throw Error("Unexpected existing test ID");
try{
  await nativeKeyring.set(name,value);
  if(await nativeKeyring.get(name)!==value)throw Error("System store read failed");
  await nativeKeyring.set(name,value+"-2");
  if(await nativeKeyring.get(name)!==value+"-2")throw Error("System store rotation failed");
}finally{
  await nativeKeyring.remove(name);
}
if(await nativeKeyring.get(name)!==null)throw Error("System store deletion failed");
console.log(systemVault.name+" passed. Native prompt available: "+systemVault.available);
