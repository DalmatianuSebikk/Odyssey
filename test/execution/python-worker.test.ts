import { describe, expect, test } from "bun:test";
import { sha256Digest } from "../../src/contracts/canonical.ts";
import { encodePythonWorkerJob, pythonWorkerContainerArguments, validatePythonWorkerInspection } from "../../src/execution/python-worker.ts";

const imageId = `sha256:${"a".repeat(64)}` as const;
const scriptDigest = `sha256:${"b".repeat(64)}` as const;
const token = "0123456789abcdef0123456789abcdef";
const jobId = "action-test-1";
const source = "import json,sys\nprint(len(json.load(sys.stdin)))";
const rawContent = '{"sample":"data"}';
const job = { jobId,scriptDigest,sourceDigest:sha256Digest(source),source,
  inputs:[{evidenceId:"ev-test",contentHash:sha256Digest(rawContent),rawContent}],timeoutMs:1000,maxOutputBytes:4096 };

function inspection(){
  const args=pythonWorkerContainerArguments(imageId,jobId,token);
  return {
    Id:"c".repeat(64), Image:imageId, Name:`/${args.name}`, Path:"/usr/local/bin/python3", Args:args.command,
    State:{Status:"created",Running:false}, Mounts:[], NetworkSettings:{Networks:{none:{}}},
    Config:{User:"65534:65534",OpenStdin:true,Tty:false,WorkingDir:"/tmp",Labels:args.labels,Volumes:null,Env:["HOME=/tmp"]},
    HostConfig:{NetworkMode:"none",ReadonlyRootfs:true,Privileged:false,CapAdd:null,CapDrop:["ALL"],
      SecurityOpt:["no-new-privileges=true"],Binds:null,Mounts:null,VolumesFrom:null,Devices:[],DeviceRequests:null,
      DeviceCgroupRules:null,GroupAdd:null,PortBindings:{},PublishAllPorts:false,IpcMode:"none",PidMode:"",UTSMode:"",
      CgroupnsMode:"private",Runtime:"runc",PidsLimit:64,Memory:536870912,MemorySwap:536870912,NanoCpus:1000000000,
      Tmpfs:{"/tmp":"rw,noexec,nosuid,nodev,size=64m,mode=1777"},LogConfig:{Type:"none",Config:{}},
      RestartPolicy:{Name:"no",MaximumRetryCount:0},AutoRemove:true,
      Ulimits:[{Name:"core",Soft:0,Hard:0},{Name:"nofile",Soft:256,Hard:256}],
      MaskedPaths:["/proc/kcore"],ReadonlyPaths:["/proc/sys"]}
  };
}

describe("ENG-02 isolated Python worker",()=>{
  test("accepts only pinned source and evidence; sends exact JSON input array through the controlled payload",()=>{
    const encoded=JSON.parse(encodePythonWorkerJob(job));
    expect(encoded).toEqual({source,inputs:job.inputs,timeoutMs:job.timeoutMs});
    expect(()=>encodePythonWorkerJob({...job,source:"print(2)"})).toThrow();
    expect(()=>encodePythonWorkerJob({...job,inputs:[{...job.inputs[0]!,rawContent:"different"}]})).toThrow();
    expect(()=>encodePythonWorkerJob({...job,inputs:[job.inputs[0]!,job.inputs[0]!]})).toThrow();
    expect(()=>encodePythonWorkerJob({...job,timeoutMs:90000})).toThrow();
    expect(()=>encodePythonWorkerJob({...job,maxOutputBytes:262145})).toThrow();
    expect(()=>encodePythonWorkerJob({...job,source:"x".repeat(65537),sourceDigest:sha256Digest("x".repeat(65537))})).toThrow();
    expect(()=>encodePythonWorkerJob({...job,jobId:"../../host"})).toThrow();
    const hostile={...job,hostPath:"/Users/user"};
    expect(()=>encodePythonWorkerJob(hostile)).toThrow();
  });

  test("uses a pinned image and closed container options; generated code is absent from arguments",()=>{
    const args=pythonWorkerContainerArguments(imageId,jobId,token);
    expect(args.argv).toContain(imageId);
    expect(args.argv).toContain("--pull=never");
    expect(args.argv).toContain("--network=none");
    expect(args.argv).toContain("--read-only");
    expect(args.argv).toContain("--cap-drop=ALL");
    expect(args.argv).toContain("--user=65534:65534");
    expect(args.argv).not.toContain(source);
    expect(args.argv.some(a=>a.includes("--privileged")||a.startsWith("--mount")||a.startsWith("--volume"))).toBe(false);
    expect(()=>pythonWorkerContainerArguments("python:latest" as typeof imageId,jobId,token)).toThrow();
  });

  test("checks actual configuration before execution and fails closed on drift",()=>{
    const expected=pythonWorkerContainerArguments(imageId,jobId,token);
    const valid=inspection();
    expect(()=>validatePythonWorkerInspection(valid,expected,imageId)).not.toThrow();
    for(const hostConfig of [
      {...valid.HostConfig,NetworkMode:"bridge"}, {...valid.HostConfig,ReadonlyRootfs:false},
      {...valid.HostConfig,Privileged:true}, {...valid.HostConfig,CapAdd:["SYS_ADMIN"]},
      {...valid.HostConfig,Binds:["/Users:/host"]}, {...valid.HostConfig,PidsLimit:0},
      {...valid.HostConfig,Memory:0}, {...valid.HostConfig,SecurityOpt:["seccomp=unconfined"]},
      {...valid.HostConfig,PidMode:"host"}, {...valid.HostConfig,Tmpfs:{"/tmp":"rw"}},
    ]) expect(()=>validatePythonWorkerInspection({...valid,HostConfig:hostConfig},expected,imageId)).toThrow();
    expect(()=>validatePythonWorkerInspection({...valid,Mounts:[{Type:"bind"}]},expected,imageId)).toThrow();
    expect(()=>validatePythonWorkerInspection({...valid,Config:{...valid.Config,User:"root"}},expected,imageId)).toThrow();
    expect(()=>validatePythonWorkerInspection({...valid,Args:["-c","print(1)"]},expected,imageId)).toThrow();
    expect(()=>validatePythonWorkerInspection({...valid,State:{Status:"running",Running:true}},expected,imageId)).toThrow();
  });
});
