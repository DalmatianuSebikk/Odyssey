import {expect,test} from "bun:test";
import {MonolithStore} from "../../src/monolith/index.ts";
import {ChandraSupervisor} from "../../src/chandra/index.ts";
import {createDefaultM0Policy,PUBLIC_ADVISORY_CAPABILITY,PUBLIC_ADVISORY_DATA_CLASS,PUBLIC_ADVISORY_SEARCH_DATA_CLASS} from "../../src/chandra/policy.ts";
import {publicAdvisoryPolicy} from "../../src/mcp/operational-tools.ts";
import {advisoryKeywordPattern,advisoryPackageNamePattern,advisorySearchRequest,projectAdvisorySearch,searchPublicAdvisories} from "../../src/knowledge/public-advisories.ts";

const mission="advisory-search-test";
const nvdSearch={totalResults:25,vulnerabilities:[{cve:{id:"CVE-2026-0001",published:"2026-01-01T00:00:00.000",descriptions:[{lang:"en",value:"Keyword example flaw"}],metrics:{cvssMetricV31:[{cvssData:{baseScore:9.8,baseSeverity:"CRITICAL"}}]}}},{cve:{id:"CVE-2026-0002",descriptions:[{lang:"fr",value:"Exemple"}]}}]};
const osvQuery={nextPageToken:"more",vulns:[{id:"GHSA-aaaa-bbbb-cccc",aliases:["CVE-2026-2222"],summary:"Package flaw",affected:[{ranges:[{events:[{introduced:"0"},{fixed:"1.2.3"}]}]},{ranges:[{events:[{fixed:"1.2.3"},{fixed:"1.2.4"}]}]}]},{id:"CVE-2026-3333",details:"<p>details</p>"}]};

function rig(payload:unknown){
  const store=new MonolithStore({dbPath:":memory:"});const now=new Date().toISOString();
  store.createMission({missionId:mission,title:"Advisory search",objective:"Test",createdAt:now,updatedAt:now});
  const base=createDefaultM0Policy({missionId:mission,allowedFixtureRoots:[]});
  const online=new ChandraSupervisor({...base,allowedCapabilities:[...base.allowedCapabilities,PUBLIC_ADVISORY_CAPABILITY],publicAdvisoryEgress:publicAdvisoryPolicy});
  const offline=new ChandraSupervisor(base);
  const calls:{url:string;method:string;body:string|null}[]=[];
  const fetchImpl=(async(input:unknown,init?:RequestInit)=>{calls.push({url:String(input),method:String(init?.method??"GET"),body:typeof init?.body==="string"?init.body:null});return new Response(JSON.stringify(payload),{status:200});}) as typeof fetch;
  return {store,online,offline,calls,fetchImpl};
}

test("a search request is one fixed request per kind, built from a bounded name",()=>{
  const keyword=advisorySearchRequest("keyword","remote code execution");
  expect(keyword).toEqual({url:"https://services.nvd.nist.gov/rest/json/cves/2.0?keywordSearch=remote%20code%20execution&resultsPerPage=20",method:"GET",body:null});
  expect(advisorySearchRequest("product","lodash")).toEqual({url:"https://api.osv.dev/v1/query",method:"POST",body:JSON.stringify({package:{name:"lodash"}})});
  expect(advisorySearchRequest("product","@babel/traverse","npm").body).toBe(JSON.stringify({package:{name:"@babel/traverse",ecosystem:"npm"}}));
  for(const bad of ["","a","x".repeat(161),"../etc/passwd","<script>alert(1)</script>","line\nbreak","tab\tseparated"])expect(advisoryKeywordPattern.test(bad)).toBe(false);
  expect(() => advisorySearchRequest("keyword","")).toThrow("two to one hundred sixty characters");
  for(const bad of ["","has space","x".repeat(121),"/leading","a;b"])expect(advisoryPackageNamePattern.test(bad)).toBe(false);
  expect(() => advisorySearchRequest("product","lodash","Windows XP")).toThrow("known ecosystem");
  expect(advisorySearchRequest("product","requests","PyPI").body).toBe(JSON.stringify({package:{name:"requests",ecosystem:"PyPI"}}));
});

test("search results keep bounded public fields only",()=>{
  const keyword=projectAdvisorySearch("keyword",JSON.stringify(nvdSearch));
  expect(keyword.total).toBe(25);expect(keyword.truncated).toBe(true);
  expect(keyword.results[0]).toEqual({id:"CVE-2026-0001",severity:"CRITICAL",score:9.8,published:"2026-01-01T00:00:00.000",summary:"Keyword example flaw"});
  expect(keyword.results[1]).toEqual({id:"CVE-2026-0002",severity:null,score:null,published:null,summary:"Exemple"});
  const product=projectAdvisorySearch("product",JSON.stringify(osvQuery));
  expect(product.total).toBe(2);expect(product.truncated).toBe(true);
  expect(product.results[0]).toEqual({id:"GHSA-aaaa-bbbb-cccc",aliases:["CVE-2026-2222"],summary:"Package flaw",fixed:["1.2.3","1.2.4"]});
  expect(product.results[1]).toEqual({id:"CVE-2026-3333",aliases:[],summary:"<p>details</p>",fixed:[]});
  expect(projectAdvisorySearch("product","{}")).toEqual({kind:"product",total:0,truncated:false,results:[]});
  expect(() => projectAdvisorySearch("keyword","not json")).toThrow();
});

test("only the keyword and package search endpoints admit a search; the exact-ID endpoints stay exact",()=>{
  const {online}=rig({});
  const decide=(endpoint:string,dataClass:"public-advisory-id"|"public-advisory-keyword") => online.authorizeProviderEgress({missionId:mission,runId:null,endpoint,dataClass,model:"public-advisory",capability:PUBLIC_ADVISORY_CAPABILITY,now:new Date().toISOString()});
  expect(decide("https://services.nvd.nist.gov/rest/json/cves/2.0?keywordSearch=express&resultsPerPage=20",PUBLIC_ADVISORY_SEARCH_DATA_CLASS).allowed).toBe(true);
  expect(decide("https://api.osv.dev/v1/query",PUBLIC_ADVISORY_SEARCH_DATA_CLASS).allowed).toBe(true);
  expect(decide("https://services.nvd.nist.gov/rest/json/cves/2.0?cveId=CVE-2026-1234",PUBLIC_ADVISORY_SEARCH_DATA_CLASS).reasonCode).toBe("public-advisory-endpoint-denied");
  expect(decide("https://services.nvd.nist.gov/rest/json/cves/2.0?keywordSearch=express&resultsPerPage=20",PUBLIC_ADVISORY_DATA_CLASS).reasonCode).toBe("public-advisory-endpoint-denied");
  expect(decide("https://services.nvd.nist.gov/rest/json/cves/2.0?keywordSearch=express&resultsPerPage=20&cpeName=cpe:2.3:a:x",PUBLIC_ADVISORY_SEARCH_DATA_CLASS).reasonCode).toBe("public-advisory-endpoint-denied");
  expect(decide("https://api.osv.dev/v1/query?page_token=abc",PUBLIC_ADVISORY_SEARCH_DATA_CLASS).reasonCode).toBe("public-advisory-endpoint-denied");
  expect(decide("http://services.nvd.nist.gov/rest/json/cves/2.0?keywordSearch=express&resultsPerPage=20",PUBLIC_ADVISORY_SEARCH_DATA_CLASS).allowed).toBe(false);
});

test("a search goes online only through the advisory route, is audited and returns public data",async()=>{
  const keyword=rig(nvdSearch);
  try{
    const found=await searchPublicAdvisories({store:keyword.store,supervisor:keyword.online,missionId:mission,kind:"keyword",query:"express",fetchImpl:keyword.fetchImpl});
    expect(keyword.calls).toEqual([{url:"https://services.nvd.nist.gov/rest/json/cves/2.0?keywordSearch=express&resultsPerPage=20",method:"GET",body:null}]);
    expect(found?.results.map(row=>row.id)).toEqual(["CVE-2026-0001","CVE-2026-0002"]);
    const audits=keyword.store.listAudit(mission);
    expect(audits.length).toBeGreaterThan(0);
    expect(audits.every(row=>row.decision==="allow")).toBe(true);
  }finally{keyword.store.close();}
  const product=rig(osvQuery);
  try{
    const found=await searchPublicAdvisories({store:product.store,supervisor:product.online,missionId:mission,kind:"product",query:"lodash",ecosystem:"npm",fetchImpl:product.fetchImpl});
    expect(product.calls).toEqual([{url:"https://api.osv.dev/v1/query",method:"POST",body:JSON.stringify({package:{name:"lodash",ecosystem:"npm"}})}]);
    expect((found?.results[0] as {fixed?:string[]}).fixed).toEqual(["1.2.3","1.2.4"]);
  }finally{product.store.close();}
});

test("without the advisory route, or after cancellation, nothing is sent",async()=>{
  const s=rig(nvdSearch);
  try{
    expect(await searchPublicAdvisories({store:s.store,supervisor:s.offline,missionId:mission,kind:"keyword",query:"express",fetchImpl:s.fetchImpl})).toBeNull();
    expect(s.calls).toEqual([]);
    expect(s.store.listAudit(mission).some(row=>row.decision==="deny")).toBe(true);
    await expect(searchPublicAdvisories({store:s.store,supervisor:s.online,missionId:mission,kind:"keyword",query:"express",current:()=>false,fetchImpl:s.fetchImpl})).rejects.toThrow("Advisory request cancelled.");
    expect(s.calls).toEqual([]);
    expect(() => advisorySearchRequest("keyword","express")).not.toThrow();
    await expect(searchPublicAdvisories({store:s.store,supervisor:s.online,missionId:mission,kind:"product",query:"has space",fetchImpl:s.fetchImpl})).rejects.toThrow("known ecosystem");
  }finally{s.store.close();}
});
