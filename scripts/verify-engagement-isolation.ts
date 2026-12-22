import { randomUUID } from "node:crypto";
import { sha256Digest } from "../src/contracts/canonical.ts";
import type { Sha256Digest } from "../src/contracts/types.ts";
import { DockerPythonWorker } from "../src/execution/python-worker.ts";

// Deliberate, opt-in real local isolation qualification. The supplied ID must
// already be installed. The worker never pulls an image or executes host Python.
const imageId=process.argv[2];
if(typeof imageId!=="string"||!/^sha256:[0-9a-f]{64}$/.test(imageId)) {
  console.error("Usage: bun run scripts/verify-engagement-isolation.ts sha256:<64 hex local image ID>");
  process.exitCode=2;
} else {
  try{
    const worker=await DockerPythonWorker.qualify(imageId as Sha256Digest);
    const rawContent='{"kind":"synthetic","value":41}';
    const source="import json,sys\nrows=json.load(sys.stdin)\nprint(json.dumps({'result':json.loads(rows[0]['rawContent'])['value']+1}))";
    const digest=sha256Digest(source);
    const jobId=`verification-${randomUUID()}`;
    const result=await worker.execute({jobId,scriptDigest:digest,sourceDigest:digest,source,
      inputs:[{evidenceId:"ev-isolation-verification",contentHash:sha256Digest(rawContent),rawContent}],timeoutMs:5000,maxOutputBytes:4096});
    if(result.status!=="succeeded"||result.exitCode!==0||!result.cleanupVerified||JSON.parse(result.stdout).result!==42||
      !(await worker.recover(jobId)))throw new Error("Synthetic isolated execution failed.");
    console.log(JSON.stringify({ok:true,qualification:worker.qualification,syntheticExecution:{status:result.status,
      exitCode:result.exitCode,cleanupVerified:result.cleanupVerified,result:42}},null,2));
  }catch(error){
    console.error(error instanceof Error?error.message:"Python worker isolation qualification failed.");
    process.exitCode=1;
  }
}
