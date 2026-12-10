import assert from "node:assert/strict";
import test from "node:test";
import { createServer, type AddressInfo } from "node:net";
import { request } from "node:http";
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { createResourceId } from "@minu/channels-core";
import { createHostedProductApp } from "../src/hosted.ts";
import { recoverHostedAccount } from "../src/hosted-account-recovery.ts";
import { verifyHostedBackup } from "../src/hosted-data-recovery.ts";
import type { LocalManagedRuntimePort } from "../src/agent-host.ts";

// Actual Crew DB/CLI/pipe/restore behavior; root ownership, EBS/systemd and two
// different release binaries are explicitly simulated by this disposable fixture.
test("maintenance selects under a real writer lease and restores old backup despite unsupported newer current schema",{timeout:30000},async t=>{
  const repository=resolve(dirname(fileURLToPath(import.meta.url)),"../../../.."),fixtureModule=await import(pathToFileURL(join(repository,"infra/crew-ec2/test/maintenance-fixture.mjs")).href);
  const f=await fixtureModule.maintenanceFixture(),cli=fileURLToPath(new URL("../src/hosted-cli.js",import.meta.url)),leases=new Set<any>(),apps:Array<Awaited<ReturnType<typeof createHostedProductApp>>>=[],calls:string[]=[];
  t.after(async()=>{for(const app of apps)await app.close();await Promise.allSettled([...leases].map(held=>held.abort()));fixtureModule.clean(f.root);});
  const data=join(f.layout.data,"state"),project=join(f.layout.data,"projects/workspace"),environment={HOME:join(f.layout.data,"home"),PATH:`${dirname(process.execPath)}:/usr/local/bin:/usr/bin:/bin`,NODE_ENV:"production"};
  f.io.operator=(_config:any,_release:string,args:string[])=>JSON.parse(execFileSync(process.execPath,[cli,...args],{encoding:"utf8",cwd:"/",env:environment,timeout:10000,maxBuffer:65536,stdio:["ignore","pipe","pipe"]}));
  f.io.lease=async(config:any,release:string,destination?:string,override?:string)=>{
    const held=await f.holdState(config,release,destination,{...f.io,checkLeaseExecutable:()=>{},spawnLease:(_binary:string,args:string[],options:any)=>spawn(process.execPath,[cli,...args.slice(args.indexOf("--")+3)],options)},override);
    const wrapped={...held,async release(){await held.release();leases.delete(wrapped);},async abort(){await held.abort();leases.delete(wrapped);}};leases.add(wrapped);return wrapped;
  };
  const portServer=createServer();await new Promise<void>(ready=>portServer.listen(0,"127.0.0.1",ready));const port=(portServer.address() as AddressInfo).port;await new Promise<void>(ready=>portServer.close(()=>ready()));
  const runtime:LocalManagedRuntimePort={async start(){calls.push("start");throw new Error("No provider work expected");},async status(){calls.push("status");return"idle";},async messages(){calls.push("messages");return[];},async send(){throw new Error("No provider work expected");}};
  const web=join(f.root,"web");fixtureModule.put(join(web,"team.html"),"Team fixture");
  const open=async(state:string)=>{const app=await createHostedProductApp({dataDirectory:state,workspaceRoot:project,webDirectory:web,origin:f.config.origin,port,agents:[{key:"builder",label:"Builder",adapter:"codex"}],runtimes:{codex:runtime}});apps.push(app);return app;};
  const call=(path:string,body?:unknown,headers:Record<string,string>={},bytes?:Buffer)=>new Promise<{status:number;cookie:string;bytes:Buffer;json:()=>any}>((resolveResponse,reject)=>{
    const req=request({hostname:"127.0.0.1",port,path,method:body!==undefined||bytes?"POST":"GET",headers:{host:new URL(f.config.origin).host,origin:f.config.origin,"content-type":bytes?"image/png":"application/json",...headers}},response=>{const chunks:Buffer[]=[];response.on("data",chunk=>chunks.push(Buffer.from(chunk)));response.once("end",()=>{const value=Buffer.concat(chunks);resolveResponse({status:response.statusCode!,cookie:(response.headers["set-cookie"]??[]).map(value=>value.split(";",1)[0]).join("; "),bytes:value,json:()=>JSON.parse(value.toString("utf8"))});});response.once("error",reject);});req.once("error",reject);req.end(bytes??(body===undefined?undefined:JSON.stringify(body)));
  });
  const app=await open(data),proof=new URLSearchParams(new URL(app.setupUrl!).hash.slice(1)).get("setup");
  const setup=await call("/team/api/setup",{proof,accountName:"owner",password:"old maintenance password",displayName:"Owner",workspaceName:"Maintenance"});assert.equal(setup.status,200);
  const owner=setup.json().session,headers={cookie:setup.cookie,"x-minu-team-account":owner.principal.accountId,"x-minu-team-service":owner.principal.serviceId},profile=JSON.parse(readFileSync(join(data,"hosted-profile.json"),"utf8"));
  const conversation=createResourceId("conversation"),path=`/api/crew/conversations/${conversation}`;
  assert.equal((await call(`/api/crew/workspaces/${profile.workspaceId}/conversations`,{id:conversation,name:"Preserved maintenance work",participantIds:[owner.principal.identityId,profile.slots[0].identityId]},headers)).status,201);
  const png=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j6ioAAAAASUVORK5CYII=","base64"),upload=await call(path+"/attachments?filename=proof.png",undefined,headers,png);assert.equal(upload.status,201);const attachment=upload.json().attachment.id;
  assert.equal((await call(path+"/messages",{body:"Saved maintenance history",to:[],attachmentIds:[attachment]},{...headers,"idempotency-key":randomUUID()})).status,201);
  await app.close();let checkedWriter=false;
  f.effects.onCheckpoint=(phase:string)=>{if(phase==="backed-up"){const writer=spawnSync(process.execPath,[cli,"maintenance-lock","--data-dir",data],{cwd:"/",env:environment,encoding:"utf8",input:"release\n",timeout:5000});assert.equal(writer.status,1,"real lease excludes a second CLI writer");checkedWriter=true;}};
  const key=readFileSync(join(data,"hosted-auth.key")),applied=await f.maintenance("apply",f.input,f.io);assert.equal(checkedWriter,true);assert.equal(f.readConfig().crewCommit,fixtureModule.afterCommit);
  const oldReceipt=JSON.parse(readFileSync(join(f.layout.config,"operations",applied.operation+".json"),"utf8")),backup=join(f.layout.data,"backups",oldReceipt.backup.name),verified=await verifyHostedBackup(backup,{expectedServiceId:profile.serviceId});assert.equal(verified.manifestDigest,oldReceipt.backup.digest);
  await assert.rejects(verifyHostedBackup(backup,{expectedServiceId:"foreign-service"}),/another service/);
  const newer=new DatabaseSync(join(data,"channels.db"));try{newer.exec("ALTER TABLE messages ADD COLUMN maintenance_newer_column TEXT");}finally{newer.close();}
  f.effects.onCheckpoint=undefined;
  const rolled=await f.maintenance("rollback",{expectedCurrent:fixtureModule.afterCommit,operation:applied.operation},f.io),restored=join(f.layout.data,rolled.state);assert.notEqual(restored,data);
  assert.deepEqual(readFileSync(join(data,"hosted-auth.key")),key);assert.notDeepEqual(readFileSync(join(restored,"hosted-auth.key")),key);
  const retained=new DatabaseSync(join(data,"channels.db"),{readOnly:true});try{assert.ok((retained.prepare("PRAGMA table_info(messages)").all() as any[]).some(row=>row.name==="maintenance_newer_column"));}finally{retained.close();}
  const reset=await recoverHostedAccount(restored,"owner"),resetToken=new URLSearchParams(new URL(reset.resetUrl).hash.slice(1)).get("reset");await open(restored);
  assert.equal((await call(path+"/messages",undefined,headers)).status,401);assert.equal((await call("/team/api/sign-in",{accountName:"owner",password:"old maintenance password"})).status,401);
  assert.equal((await call("/team/api/account/reset",{token:resetToken,newPassword:"fresh maintenance password"})).status,200);
  const signed=await call("/team/api/sign-in",{accountName:"owner",password:"fresh maintenance password"});assert.equal(signed.status,200);const nextHeaders={...headers,cookie:signed.cookie};
  assert.ok((await call(path+"/messages",undefined,nextHeaders)).json().messages.some((message:any)=>message.body==="Saved maintenance history"));
  assert.deepEqual((await call(path+`/attachments/${attachment}/content`,undefined,nextHeaders)).bytes,png);
  assert.equal((await call(`/api/crew/workspaces/${profile.workspaceId}/workspace-agents`,undefined,nextHeaders)).json().agents[0].state,"disabled");assert.deepEqual(calls,[]);
});
