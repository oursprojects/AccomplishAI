import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";

test("iLearn push clicks only target the hub and never navigate a report editor", async () => {
  type Event = {waitUntil:(pending:Promise<unknown>)=>void; data?:{json:()=>unknown}; notification?:{close:()=>void}};
  const listeners: Record<string,(event:Event)=>void> = {};
  const calls: string[] = [];
  const tabs: {url:string;focus?:()=>void;postMessage?:(data:{type:string})=>void}[] = [
    {url:"https://example.test/reports/xyz"}
  ];
  const self = {
    addEventListener:(name:string,listener:(event:Event)=>void)=>{listeners[name]=listener;},
    location:{origin:"https://example.test"},
    registration:{showNotification:(_title:string,data:{body:string})=>{calls.push(data.body);}},
    clients:{matchAll:async()=>tabs,openWindow:(url:string)=>calls.push(url)}
  };
  runInNewContext(readFileSync("public/sw.js","utf8"),{self,URL});
  let pending:Promise<unknown>|undefined;
  const event={waitUntil:(p:Promise<unknown>)=>{pending=p;},notification:{close(){}},
    data:{json:()=>({body:"Test",url:"https://external.invalid/"})}};
  listeners.push(event);
  await pending;
  listeners.notificationclick(event);
  await pending;
  tabs.push({url:"https://example.test/ilearn",focus:()=>calls.push("focus"),postMessage:m=>calls.push(m.type)});
  listeners.notificationclick(event);
  await pending;
  assert.deepEqual(calls,["Test","https://example.test/ilearn","focus","ilearn-update"]);
});

test("The scheduler checks signed GitHub workflow identity, immutable repository IDs and branch", async () => {
  // Fixture replaces only the network-based signature verifier. Exercise the route's claim checks.
  const bundle=await build({entryPoints:["src/app/api/ilearn/sync/route.ts"],platform:"node",format:"cjs",bundle:true,write:false,
    plugins:[{name:"fake-identity",setup(b){
      b.onResolve({filter:/^(@|jose)/},args=>({path:args.path,namespace:"fixture"}));
      b.onLoad({filter:/.*/,namespace:"fixture"},()=>({contents:[
        "export const jwtVerify=verifyFixture,createRemoteJWKSet=()=>null",
        "export const clerkClient=()=>({users:{getUserList:async()=>({data:[],totalCount:0})}})",
        "export const processDue=async()=>false,readCloud=null,storeCloud=null,diffHub=null,sendAlert=null,readHub=null,readStatus=null,IlearnError=Error"
      ].join(";")}));
    }}]});
  const endpoint="https://accomplishai.vercel.app/api/ilearn/sync";
  const valid={
    sub:"repo:oursprojects@168965112/AccomplishAI@1463941323:ref:refs/heads/main",
    repository:"oursprojects/AccomplishAI",repository_id:"1463941323",repository_owner_id:"168965112",
    workflow_ref:"oursprojects/AccomplishAI/.github/workflows/ilearn.yml@refs/heads/main",ref:"refs/heads/main",event_name:"schedule"
  };
  let payload={...valid};
  const mod={exports:{}};
  new Function("module","verifyFixture",bundle.outputFiles[0].text)(mod,(_token:string,_jwks:unknown,options:{issuer:string;audience:string})=>{
    assert.equal(options.issuer,"https://token.actions.githubusercontent.com");
    assert.equal(options.audience,endpoint);
    return {payload};
  });
  const {POST}=mod.exports as typeof import("../src/app/api/ilearn/sync/route");
  assert.equal((await POST(new Request(endpoint))).status,401);
  const request=new Request(endpoint,{method:"POST",headers:{Authorization:"Bearer fixture"}});
  assert.equal((await POST(request)).status,200);
  for(const override of [{repository_id:"0"},{workflow_ref:"other"},{ref:"refs/heads/fork"},{event_name:"pull_request"},{sub:"other"}]){
    payload={...valid,...override};
    assert.equal((await POST(request)).status,401);
  }
});
