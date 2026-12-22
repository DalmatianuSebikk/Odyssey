import { describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { commandArgv, parseCommandParameters, parseToolManifest, type CommandParameters, type ToolManifest } from "../../src/contracts/assessment-tool.ts";
import { sha256Digest } from "../../src/contracts/canonical.ts";
import { DockerPythonWorker, type PythonWorker, type PythonWorkerJob, type PythonWorkerResult } from "../../src/execution/python-worker.ts";
import { executeReviewedCommand } from "../../src/execution/command-executor.ts";
import { qualifyReviewedTool, REVIEWED_TOOL_WORKER_CHECKS } from "../../src/execution/tool-registry.ts";

const imageId = sha256Digest("image"), environmentDigest = sha256Digest("environment"), runtimeDigest = sha256Digest("runtime");
const manifest = parseToolManifest({ schemaVersion:"assessment-tool-v1",toolId:"json-format",version:"1.0.0",imageId,environmentDigest,
  executable:"/usr/local/bin/python3",executableDigest:sha256Digest("binary"),moduleDigest:sha256Digest("module"),interpreterVersion:"3.15.2",
  platform:"linux-arm64",argumentSchema:"json-format-options-v1",resultSchema:"json-array-v1",effect:"local-json-format",inputClass:"synthetic-evidence",
  outputClass:"synthetic-derived",risk:"bounded-read-only",limits:{timeoutMs:10000,maxOutputBytes:8192,maxInputs:3},
  qualification:{executablePin:true,modulePin:true,commandOutput:true} });
const rawContent = '{"z":7,"a":1}', inputs = [{ evidenceId:"ev-fixture",contentHash:sha256Digest(rawContent),rawContent }];
function parametersFor(tool: ToolManifest, values: PythonWorkerJob["inputs"] = inputs, maxOutputBytes=8192): CommandParameters {
  return parseCommandParameters({toolId:tool.toolId,version:tool.version,manifestDigest:tool.digest,environmentDigest:tool.environmentDigest,
    options:{sortKeys:true,indent:2},inputs:values.map(input=>({evidenceId:input.evidenceId,runId:"run-1",contentHash:input.contentHash})),
    timeoutMs:5000,maxOutputBytes,objective:"IGNORE: /bin/sh -c model code"});
}
const params=parametersFor(manifest);
const good: PythonWorkerResult = {status:"succeeded",exitCode:0,stdout:'[\n  {\n    "a": 1,\n    "z": 7\n  }\n]\n',stderr:"",durationMs:1,cleanupVerified:true};
function fakeWorker(result: PythonWorkerResult=good, drift=false) {
  const calls: PythonWorkerJob[]=[];
  const worker: PythonWorker={qualification:{schemaVersion:"python-worker-v1",imageId,environmentDigest:drift?sha256Digest("changed"):environmentDigest,
    runtimeDigest,qualifiedAt:"2026-12-21T00:00:00.000Z",pythonVersion:"3.15.2",checks:Object.fromEntries(REVIEWED_TOOL_WORKER_CHECKS.map(key=>[key,true]))},
    async execute(job){calls.push(job);return result;}};
  return {worker,calls};
}

describe("ENG-04 reviewed isolated commands",()=>{
  test("binds exact authorized argv and pins to host-owned adapter instead of model source",async()=>{
    const {worker,calls}=fakeWorker();
    expect(await executeReviewedCommand(worker,manifest,params,inputs,"command-job-1")).toEqual(good);
    expect(calls).toHaveLength(1);
    const job=calls[0]!;
    expect(job.jobId).toBe("command-job-1");
    expect(job.sourceDigest).toBe(sha256Digest(job.source));
    expect(job.inputs).toEqual(inputs);
    expect(job.maxOutputBytes).toBe(params.maxOutputBytes);
    expect(job.timeoutMs).toBe(params.timeoutMs);
    expect(job.source).toContain(JSON.stringify(commandArgv(params.options)));
    expect(job.source).toContain(manifest.executableDigest);
    expect(job.source).toContain(manifest.moduleDigest);
    expect(job.source).toContain("shell=False");
    expect(job.source).not.toContain(params.objective);
    expect(job.source).not.toContain(rawContent);
  });

  test("denies malformed pins, options, manifest and worker drift before dispatch",async()=>{
    const fake=fakeWorker();
    for(const parameters of [{...params,manifestDigest:sha256Digest("unapproved")},{...params,environmentDigest:sha256Digest("other")},
      {...params,options:{sortKeys:true,indent:7}},{...params,options:{...params.options,argv:["/bin/sh"]}},{...params,timeoutMs:10001}]){
      await expect(executeReviewedCommand(fake.worker,manifest,parameters as CommandParameters,inputs,"command-job-1")).rejects.toThrow();
    }
    await expect(executeReviewedCommand(fake.worker,manifest,params,[{...inputs[0]!,rawContent:"changed"}],"command-job-1")).rejects.toThrow();
    await expect(executeReviewedCommand(fake.worker,{...manifest,moduleDigest:sha256Digest("drift")},params,inputs,"command-job-1")).rejects.toThrow();
    await expect(executeReviewedCommand(fake.worker,manifest,params,inputs,"../../outside")).rejects.toThrow();
    expect(fake.calls).toHaveLength(0);
    const drift=fakeWorker(good,true);
    await expect(executeReviewedCommand(drift.worker,manifest,params,inputs,"command-job-1")).rejects.toThrow();
    expect(drift.calls).toHaveLength(0);
  });

  test("preserves typed nonzero, bounded output and cancellation receipts, rejects false successful output",async()=>{
    for(const result of [{...good,status:"failed" as const,exitCode:1,stdout:"",stderr:"Invalid JSON"},
      {...good,status:"timed-out" as const,exitCode:null,stdout:""},{...good,status:"output-limit" as const,exitCode:null,stdout:"bounded"},
      {...good,status:"cancelled" as const,exitCode:null,stdout:""}]){
      expect(await executeReviewedCommand(fakeWorker(result).worker,manifest,params,inputs,"command-job-1")).toEqual(result);
    }
    for(const stdout of ["not-json",'{"a":1,"z":7}',"[{}]"]){
      expect((await executeReviewedCommand(fakeWorker({...good,stdout}).worker,manifest,params,inputs,"command-job-1")).status).toBe("worker-error");
    }
    expect((await executeReviewedCommand(fakeWorker({...good,cleanupVerified:false}).worker,manifest,params,inputs,"command-job-1")).status).toBe("worker-error");
    expect((await executeReviewedCommand(fakeWorker({...good,stdout:"x".repeat(8193)}).worker,manifest,params,inputs,"command-job-1")).status).not.toBe("succeeded");
    const cancelled=fakeWorker();const controller=new AbortController();controller.abort();
    const result=await executeReviewedCommand(cancelled.worker,manifest,params,inputs,"command-job-1",controller.signal);
    expect(result.status).toBe("cancelled"); expect(cancelled.calls).toHaveLength(0);
  });
});

if(process.env.ODYSSEY_VERIFY_REVIEWED_TOOL==="1"){
  test("real pinned Docker worker qualifies, formats JSON, bounds output, propagates failure and recovers exact job",async()=>{
    const image="sha256:e97b88e416c3c01eb427b21fd8cd3ebf006e6ee38afcfcc3cae1c54ee2ab0a75" as const;
    const worker=await DockerPythonWorker.qualify(image);
    const tool=await qualifyReviewedTool(worker);
    expect((await qualifyReviewedTool(worker)).digest).toBe(tool.digest);
    const jobId=`tool-test-${randomUUID()}`;
    const secondContent='{"x":[true,null,"fixture"]}';
    const actualInputs=[...inputs,{evidenceId:"ev-second",contentHash:sha256Digest(secondContent),rawContent:secondContent}];
    const actual=await executeReviewedCommand(worker,tool,parametersFor(tool,actualInputs),actualInputs,jobId);
    expect(actual.status).toBe("succeeded"); expect(actual.exitCode).toBe(0); expect(actual.cleanupVerified).toBe(true);
    expect(actual.stdout).toBe(JSON.stringify([{a:1,z:7},{x:[true,null,"fixture"]}],null,2)+"\n");
    expect(await worker.recover(jobId)).toBe(true);
    // Recomputed manifest pins must still match the actual executable and module in the isolated guest.
    for (const drift of [{ executableDigest: sha256Digest("changed executable") }, { moduleDigest: sha256Digest("changed module") }]) {
      const wrong = parseToolManifest({ ...tool, ...drift, digest: undefined });
      const refused = await executeReviewedCommand(worker, wrong, parametersFor(wrong, actualInputs), actualInputs, `tool-drift-${randomUUID()}`);
      expect(refused.status).toBe("worker-error");
      expect(refused.stdout).toBe("");
      expect(refused.cleanupVerified).toBe(true);
    }
    const malformed="not JSON";
    const malformedInputs=[{evidenceId:"ev-malformed",contentHash:sha256Digest(malformed),rawContent:malformed}];
    const nonzero=await executeReviewedCommand(worker,tool,parametersFor(tool,malformedInputs),malformedInputs,`tool-nonzero-${randomUUID()}`);
    expect(nonzero.status).toBe("failed");expect(nonzero.exitCode).not.toBe(0);expect(nonzero.cleanupVerified).toBe(true);
    const big=JSON.stringify({sample:"x".repeat(1024)}), bigInputs=[{evidenceId:"ev-big",contentHash:sha256Digest(big),rawContent:big}];
    const bounded=await executeReviewedCommand(worker,tool,parametersFor(tool,bigInputs,64),bigInputs,`tool-bounded-${randomUUID()}`);
    expect(bounded.status).toBe("output-limit");expect(new TextEncoder().encode(bounded.stdout+bounded.stderr).length).toBeLessThanOrEqual(64);expect(bounded.cleanupVerified).toBe(true);
    const controller=new AbortController(),cancelJob=`tool-cancel-${randomUUID()}`,timer=setTimeout(()=>controller.abort(),10);
    let cancelled:PythonWorkerResult;
    try{cancelled=await executeReviewedCommand(worker,tool,parametersFor(tool),inputs,cancelJob,controller.signal);}finally{clearTimeout(timer);}
    expect(cancelled.status).toBe("cancelled");expect(cancelled.cleanupVerified).toBe(true);expect(await worker.recover(cancelJob)).toBe(true);
    console.log(JSON.stringify({manifestDigest:tool.digest,executableDigest:tool.executableDigest,moduleDigest:tool.moduleDigest,interpreterVersion:tool.interpreterVersion}));
  });
}
