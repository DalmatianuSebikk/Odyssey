import {Database} from "bun:sqlite";
import {randomUUID,createHash} from "node:crypto";
import {BUILTIN_PROVIDER_PROFILES,extractProviderHost,validateProviderProfile,type ProviderProfile} from "../hal/index.ts";
import {nativeKeyring,systemVault,type Keyring} from "./keyring.ts";

type Role="hal"|"sal";
type Route={hal:string;model:string;effort:string;sal:string;salModel:string;salEffort:string};
type Stored={id:string;name:string;profile:string;binding:string};
type Connection=Stored & {source:"environment"|"local"|"vault";host:string;ready:boolean};
type Limits={host:string;requests:number|null;cents:number|null;perCall:number|null;hal:number;sal:number;reserved:number};
export type ProviderBinding={connectionId?:string;profile:ProviderProfile;credential?:()=>Promise<string|null>;reserve:()=>boolean;ready:boolean;host:string};
interface Options{
  file:string;locked:boolean;env:Readonly<Record<string,string|undefined>>;hosts:readonly string[];
  testConnection?:(binding:ProviderBinding)=>Promise<boolean>;
  vault?:Keyring;startup?:ProviderProfile;profiles?:readonly ProviderProfile[];
}
const defaults:Route={hal:"mock",model:"",effort:"default",sal:"off",salModel:"",salEffort:"default"};
const standard:ProviderProfile={...BUILTIN_PROVIDER_PROFILES["zai-coding"]!,id:"zai-standard",label:"Z.AI · Standard",
  baseUrl:"https://api.z.ai/api/paas/v4",notes:"Standard API"};
function binding(p:ProviderProfile){
  return createHash("sha256").update(JSON.stringify([p.id,p.baseUrl,p.protocol,p.authHeader,p.authPrefix,p.apiKeyEnv])).digest("hex");
}
export class ConnectionError extends Error {}
function check(ok:unknown,message="Invalid connection setting."):asserts ok {
  if(!ok) throw new ConnectionError(message);
}
function fields(data:Record<string,unknown>,names:string[]){
  check(Object.keys(data).every(key=>names.includes(key)),"Use the system dialog for API keys. Only connection settings are accepted.");
}
function label(value:unknown){
  check(typeof value==="string" && /^[\p{L}\d][\p{L}\d _().-]{0,47}$/u.test(value) && !/^(sk-|Bearer )/i.test(value),"Choose a short display name.");
  return value.trim();
}
function numberOrNull(x:unknown){
  check(x===null || (typeof x==="number" && Number.isSafeInteger(x) && x>=0 && x<=1e9),"Use a nonnegative whole number.");
  return x;
}
function route(value:unknown):Route{
  check(value && typeof value==="object" && !Array.isArray(value));
  const obj=value as Record<string,unknown>;
  fields(obj,Object.keys(defaults));
  for(const key of Object.keys(defaults)) check(typeof obj[key]==="string");
  const r=value as Route;
  for(const model of [r.model,r.salModel])check(!model || (/^[\w][\w./:+-]{0,119}$/.test(model) && !model.includes("://") && !/^sk-/i.test(model)),"Invalid model ID.");
  for(const effort of [r.effort,r.salEffort])check(["default","low","medium","high","xhigh","max","enabled","disabled"].includes(effort));
  return {...r};
}

export class ConnectionDesk{
  private readonly db:Database;
  private readonly profiles=new Map<string,ProviderProfile>();
  private readonly vault:Keyring;
  private readonly initial:Route;
  private active:Route;
  private readonly health=new Map<string,string>();
  private busy=false;
  private revision:string=randomUUID();
  private readonly verified=new Map<string,boolean>();
  constructor(private readonly options:Options){
    this.vault=options.vault??nativeKeyring;
    this.db=new Database(options.file,{create:true,strict:true});
    this.db.exec(`PRAGMA busy_timeout=1000;
      CREATE TABLE IF NOT EXISTS connections(id TEXT PRIMARY KEY,name TEXT UNIQUE COLLATE NOCASE,profile TEXT,binding TEXT);
      CREATE TABLE IF NOT EXISTS custom_profiles(id TEXT PRIMARY KEY,profile TEXT);
      CREATE TABLE IF NOT EXISTS presets(name TEXT PRIMARY KEY COLLATE NOCASE,route TEXT);
      CREATE TABLE IF NOT EXISTS limits(host TEXT PRIMARY KEY,requests INTEGER,cents INTEGER,perCall INTEGER,
        hal INTEGER DEFAULT 0,sal INTEGER DEFAULT 0,reserved INTEGER DEFAULT 0);`);
    for(const p of [standard,...(options.profiles??Object.values(BUILTIN_PROVIDER_PROFILES)),...(options.startup?[options.startup]:[])]){
      const host=extractProviderHost(p.baseUrl);
      if(options.hosts.length && !options.hosts.includes(host))continue;
      this.profiles.set(p.id,p);
    }
    for(const row of this.db.query<{id:string;profile:string}>("SELECT id,profile FROM custom_profiles").all()){
      try{
        const p=validateProviderProfile(JSON.parse(row.profile));
        const host=extractProviderHost(p.baseUrl);
        if(options.hosts.length && !options.hosts.includes(host))continue;
        this.profiles.set(p.id,p);
      }catch{/* Ignore stale or invalid custom profile rows. */}
    }
    const p=options.startup;
    if(p)check(this.profiles.has(p.id),"The startup profile is outside the allowed provider hosts.");
    this.initial=p?{...defaults,hal:this.id(p),sal:"shared"}:defaults;
    this.active=this.initial;
  }
  close(){this.db.close();}
  private id(p:ProviderProfile){return "server-"+binding(p);}
  private connections():Connection[]{
    const rows:Connection[]=[];
    for(const p of this.profiles.values()){
      // Custom vault-backed profiles are listed solely from the `connections` table (no phantom env duplicate).
      if(p.id.startsWith("custom-")&&p.apiKeyEnv==="ODYSSEY_KEYRING")continue;
      const host=extractProviderHost(p.baseUrl);
      rows.push({id:this.id(p),profile:p.id,name:p.label,host,binding:binding(p),source:p.apiKeyEnv?"environment":"local",
        ready:!p.apiKeyEnv || !!this.options.env[p.apiKeyEnv]?.trim()});
    }
    for(const row of this.db.query<Stored>("SELECT * FROM connections ORDER BY name").all()){
      const p=this.profiles.get(row.profile);
      if(p && binding(p)===row.binding)rows.push({...row,host:extractProviderHost(p.baseUrl),source:"vault",ready:this.verified.get(row.id)??false});
    }
    return rows;
  }
  state(){
    const usage=[...new Set([...this.profiles.values()].map(p=>extractProviderHost(p.baseUrl)))].map(host=>
      this.db.query<Limits>("SELECT * FROM limits WHERE host=?").get(host)??{host,requests:null,cents:null,perCall:null,hal:0,sal:0,reserved:0});
    return {health:Object.fromEntries(this.health),revision:this.revision,locked:this.options.locked,store:systemVault.name,vaultHelp:systemVault.help,nativePrompt:systemVault.available,route:this.active,initial:this.initial,
      profiles:[...this.profiles.values()].map(p=>({id:p.id,label:p.label,host:extractProviderHost(p.baseUrl),protocol:p.protocol,
        model:p.model,models:p.suggestedModels??[],env:p.apiKeyEnv,canStore:!!p.apiKeyEnv && p.baseUrl.startsWith("https://") && !p.id.startsWith("custom-")})),
      connections:this.connections().map(({binding:_,...c})=>({...c,checked:c.source!=="vault"||this.verified.has(c.id)})),usage,
      presets:this.db.query<{name:string;route:string}>("SELECT * FROM presets ORDER BY name").all()
        .map(row=>({name:row.name,route:route(JSON.parse(row.route))}))};
  }
  // The conditional UPDATE serializes HAL, SAL, concurrent sessions and retries.
  private reserve(host:string,role:Role){
    try{
      this.db.run("INSERT OR IGNORE INTO limits(host) VALUES(?)",[host]);
      return this.db.query(`UPDATE limits SET `+role+"="+role+`+1,reserved=reserved+coalesce(perCall,0)
        WHERE host=? AND (requests IS NULL OR hal+sal<requests)
        AND (cents IS NULL OR (perCall>0 AND reserved+perCall<=cents))`).run(host).changes===1;
    } catch {return false;}
  }
  private build(id:string,model:string,effort:string,role:Role):ProviderBinding{
    const c=this.connections().find(row=>row.id===id);
    check(c,"Choose an available connection for "+role.toUpperCase()+".");
    const p=this.profiles.get(c.profile)!;
    const extra={...p.extraBody};
    if(effort!=="default"){
      const toggle=effort==="enabled"||effort==="disabled";
      if(c.host==="api.z.ai"){
        extra.thinking={type:toggle?effort:"enabled"};
        if(toggle)delete extra.reasoning_effort;
        else extra.reasoning_effort=effort;
      }else if(p.protocol==="anthropic"){
        if(toggle){
          if(effort==="disabled")delete extra.thinking;
          else{
            extra.thinking={type:"enabled",budget_tokens:1024};
            delete extra.temperature;
          }
        }else{
          check(false,"For this protocol use the profile default, enabled or disabled.");
        }
      }else if(toggle){
        // Local OpenAI-compatible servers (Ollama/Qwen) use boolean `think`, not Z.AI's `thinking` object.
        if(c.source==="local")extra.think=effort==="enabled";
        delete extra.reasoning_effort;
      }else{
        extra.reasoning_effort=effort;
      }
    }
    const profile=validateProviderProfile({...p,model:model||p.model,extraBody:extra,
      ...(model && model!==p.model?{contextWindowTokens:null}:{}),
      ...(c.source==="vault"?{apiKeyEnv:"ODYSSEY_KEYRING"}:{})});
    return {connectionId:c.id,profile,ready:c.ready,host:c.host,reserve:()=>this.reserve(c.host,role),
      ...(c.source==="vault"?{credential:()=>this.read(c)}:{})};
  }
  private async read(c:Connection){
    try{
      const value=await this.vault.get(c.id+"-"+c.binding);
      this.verified.set(c.id,!!value);
      return value||null;
    }catch{this.verified.set(c.id,false);return null;}
  }
  resolve(r=this.active){
    if(r.hal==="mock"){
      check(r.sal==="off","Choose a HAL connection before enabling SAL.");
      return {hal:null,sal:null};
    }
    const hal=this.build(r.hal,r.model,r.effort,"hal");
    const shared=r.sal==="shared";
    const sal=r.sal==="off"?null:this.build(shared?r.hal:r.sal,r.salModel||(shared?r.model:""),r.salEffort,"sal");
    return {hal,sal};
  }
  async change(data:Record<string,unknown>){
    check(!this.options.locked,"The review pilot is locked to offline simulation.");
    check(!this.busy && data.revision===this.revision,"Settings changed. Reopen Settings and try again.");
    this.busy=true;
    try{
      const {action,id}=data;
      const allow=(...keys:string[])=>fields(data,["action","revision",...keys]);
      if(action==="reset"){allow();this.active=this.initial;}
      else if(action==="apply"||action==="save"){
        allow("route",action==="save"?"name":"confirm");
        const r=route(data.route);
        const pair=this.resolve(r);
        if(action==="save"){
          const name=label(data.name);
          this.db.run("INSERT OR REPLACE INTO presets VALUES(?,?)",[name,JSON.stringify(r)]);
        }else{
          check(!pair.hal||data.confirm===true,"Confirm the provider destinations first.");
          for(const b of [pair.hal,pair.sal])if(b)check(b.credential?await b.credential():b.ready,"Credential missing or locked. Check the connection.");
          this.active=r;
        }
      }else if(action==="forget"){
        allow("name");
        this.db.run("DELETE FROM presets WHERE name=?",[label(data.name)]);
      }else if(action==="limit"||action==="clearUsage"){
        const host=data.host;
        check(typeof host==="string"&&this.connections().some(c=>c.host===host));
        if(action==="clearUsage"){
          allow("host","confirm");check(data.confirm===true);
          this.db.run("UPDATE limits SET hal=0,sal=0,reserved=0 WHERE host=?",[host]);
        }else{
          allow("host","requests","cents","perCall");
          const requests=numberOrNull(data.requests), cents=numberOrNull(data.cents), perCall=numberOrNull(data.perCall);
          check(cents===null?perCall===null:perCall!==null && perCall>0,"A dollar budget needs a positive per-attempt reservation.");
          this.db.run(`INSERT INTO limits(host,requests,cents,perCall) VALUES(?,?,?,?) ON CONFLICT(host)
            DO UPDATE SET requests=excluded.requests,cents=excluded.cents,perCall=excluded.perCall`,[host,requests,cents,perCall]);
        }
      }else if(action==="addCustom"){
        allow("name","protocol","baseUrl","model","requireKey");
        const name=label(data.name);
        check(data.protocol==="openai-compatible"||data.protocol==="anthropic","Choose openai-compatible or anthropic protocol.");
        const protocol=data.protocol;
        check(typeof data.baseUrl==="string"&&data.baseUrl.trim().length>0,"Enter a valid endpoint URL.");
        const rawUrl=data.baseUrl.trim();
        let parsedUrl:URL;
        try{parsedUrl=new URL(rawUrl);}catch{throw new ConnectionError("Enter a valid http(s):// endpoint URL.");}
        check(parsedUrl.search===""&&parsedUrl.hash==="","Endpoint URL must not contain query parameters or fragments.");
        const isLoopback=["127.0.0.1","localhost","::1","[::1]"].includes(parsedUrl.hostname.toLowerCase());
        check(parsedUrl.protocol==="https:"||(parsedUrl.protocol==="http:"&&isLoopback),"Only https:// endpoints or local loopback http:// (127.0.0.1, localhost, [::1]) are permitted.");
        const model=typeof data.model==="string"&&data.model.trim()?data.model.trim():"default";
        check(/^[\w][\w./:+-]{0,119}$/.test(model)&&!model.includes("://")&&!/^sk-/i.test(model),"Invalid model ID.");
        const requireKey=data.requireKey===true;
        const customId="custom-"+randomUUID().slice(0,12);
        let p:ProviderProfile;
        try{
          p=validateProviderProfile({
            id:customId,
            label:name,
            protocol,
            baseUrl:rawUrl,
            model,
            ...(requireKey?{apiKeyEnv:"ODYSSEY_KEYRING"}:{apiKeyEnv:null}),
            ...(protocol==="openai-compatible"?{includeStreamUsage:true}:{}),
            ...(isLoopback?{timeoutMs:900_000}:{}),
            maxRetries:0,
          });
        }catch(error){
          throw new ConnectionError(error instanceof Error?error.message:"Invalid custom endpoint configuration.");
        }
        const host=extractProviderHost(p.baseUrl);
        if(this.options.hosts.length&&!this.options.hosts.includes(host)){
          throw new ConnectionError(`Host ${host} is outside the allowed provider hosts.`);
        }
        check(
          !this.db.query("SELECT id FROM connections WHERE name=?").get(name) &&
          ![...this.profiles.values()].some(existing=>existing.label.toLowerCase()===name.toLowerCase()),
          "Connection name in use.",
        );
        if(requireKey){
          check(p.baseUrl.startsWith("https://"),"API-key endpoints must use https://.");
          const key=randomUUID(),account=key+"-"+binding(p);
          const value=await this.vault.prompt(host);
          check(/^[\x21-\x7e]{1,2048}$/.test(value),"Key entry cancelled or invalid.");
          await this.vault.set(account,value);
          try{
            this.db.run("INSERT INTO custom_profiles VALUES(?,?)",[p.id,JSON.stringify(p)]);
            this.db.run("INSERT INTO connections VALUES(?,?,?,?)",[key,name,p.id,binding(p)]);
          }catch(error){await this.vault.remove(account);throw error;}
          this.profiles.set(p.id,p);
          this.verified.set(key,true);
          this.health.delete(key);
        }else{
          this.db.run("INSERT INTO custom_profiles VALUES(?,?)",[p.id,JSON.stringify(p)]);
          this.profiles.set(p.id,p);
        }
      }else if(action==="add"||action==="rotate"){
        const add=action==="add";
        if(add)allow("name","profile");else allow("id");
        const c=add?null:this.connections().find(x=>x.id===id);
        check(add||c?.source==="vault");
        const p=this.profiles.get(c?.profile??String(data.profile));
        check(p && p.apiKeyEnv && p.baseUrl.startsWith("https://"),"Choose a secure remote provider.");
        const name=c?.name??label(data.name);
        if(add)check(!this.db.query("SELECT id FROM connections WHERE name=?").get(name),"Connection name in use.");
        const key=c?.id??randomUUID(),account=key+"-"+binding(p);
        const value=await this.vault.prompt(extractProviderHost(p.baseUrl));
        check(/^[\x21-\x7e]{1,2048}$/.test(value),"Key entry cancelled or invalid.");
        await this.vault.set(account,value);
        if(add)try{
          this.db.run("INSERT INTO connections VALUES(?,?,?,?)",[key,name,p.id,binding(p)]);
        }catch(error){await this.vault.remove(account);throw error;}
        this.verified.set(key,true);
        this.health.delete(key);
      }else if(action==="test"){
        allow("id","confirm");
        check(data.confirm===true && typeof id==="string" && this.options.testConnection,"Confirm a model-list request.");
        const binding=this.build(id,"","default","hal");
        const ok=await this.options.testConnection(binding);
        this.health.set(id,ok?"Model list received. Inference has not been tested.":"No live model list. Check the endpoint, key, model-list support and allowance.");
      }else if(action==="delete"||action==="check"){
        allow("id");
        const c=this.connections().find(x=>x.id===id);
        const deletableCustomLocal=action==="delete"&&c?.source==="local"&&c.profile.startsWith("custom-");
        check(c && (c.source==="vault"||deletableCustomLocal));
        if(action==="delete"){
          check(![this.active,...this.state().presets.map(p=>p.route)].some(r=>r.hal===id||r.sal===id),"Remove this connection from active models and saved presets first.");
          if(c.source==="vault"){
            await this.vault.remove(c.id+"-"+c.binding);
            this.db.run("DELETE FROM connections WHERE id=?",[c.id]);
          }
          if(c.profile.startsWith("custom-")){
            const refs=this.db.query<{n:number}>("SELECT COUNT(*) as n FROM connections WHERE profile=?").get(c.profile)?.n??0;
            if(refs===0){
              this.db.run("DELETE FROM custom_profiles WHERE id=?",[c.profile]);
              this.profiles.delete(c.profile);
            }
          }
          this.health.delete(c.id);
          this.verified.delete(c.id);
        }else await this.read(c);
      }else throw new ConnectionError("Unknown connection command.");
      this.revision=randomUUID();
      return this.state();
    } finally {this.busy=false;}
  }
}
