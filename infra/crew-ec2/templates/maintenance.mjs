import { randomBytes, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { readFileSync, lstatSync, realpathSync, readlinkSync, mkdirSync, renameSync, symlinkSync, chownSync, openSync, closeSync } from "node:fs";
import { resolve, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { validateInstallConfig, readInstallConfig, assertRootControlled, inside } from "./install-config.mjs";
import { builderIO, prepareRelease } from "./release-builder.mjs";
import { releaseLayout } from "./start.mjs";
import { assertExecutable } from "./diagnostics.mjs";
import { hostLayout, assertHostContract, assertNoFence, privateJson, privateDirectory, saveExclusive, replaceJson, removeOwnFence, digest, configDigest, staticConfig, entryExists, syncPath } from "./host-contract.mjs";

const idPattern=/^maintenance_[a-f0-9]{32}$/, commitPattern=/^[a-f0-9]{40}$/;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const cfgPath=io=>resolve(io.layout.config,"app.json"), fencePath=io=>resolve(io.layout.config,"maintenance-incomplete.json"), receiptPath=(io,id)=>resolve(io.layout.config,"operations",id+".json");
const statePath=(io,config)=>resolve(io.layout.data,config.state??"state"), releasePath=(io,config)=>resolve(io.layout.install,"releases",config.crewCommit);
function projectPath(io,config) { const projects=realpathSync(resolve(io.layout.data,"projects")),project=realpathSync(resolve(projects,config.project));if(!inside(projects,project)||!lstatSync(project).isDirectory())throw new Error("Project escapes persistent projects");return project; }
function controlledJson(path,check) { check(path);const info=lstatSync(path);if(!info.isFile()||info.isSymbolicLink()||info.nlink!==1||info.size>65536)throw new Error("Invalid controlled metadata");return JSON.parse(readFileSync(path,"utf8")); }
export function validateRelease(config,io) {
  const path=releasePath(io,config);io.checkControl(path);
  if(realpathSync(path)!==path||!lstatSync(path).isDirectory())throw new Error("Release path is redirected");
  const receipt=controlledJson(resolve(path,"release.json"),io.checkControl),pin=controlledJson(resolve(path,"crew/runtime-source.json"),io.checkControl);
  if(receipt.maintenanceContract!==1||receipt.crewCommit!==config.crewCommit||receipt.runtimeCommit!==config.runtimeCommit||pin.commit!==config.runtimeCommit||receipt.nodeVersion!==process.version||receipt.pnpmVersion!=="8.15.5")throw new Error("Unsupported release or host tooling contract");
  if(receipt.hostFingerprint!==assertHostContract(config,io.layout,io.checkControl))throw new Error("Release host helper contract differs");
  io.checkControl(config.nodePath,{allowLeafSymlink:true});io.checkControl(realpathSync(config.nodePath));
  if(realpathSync(config.nodePath)!==realpathSync(process.execPath))throw new Error("Use the approved Node executable");
  for(const asset of releaseLayout(receipt).assets){const file=resolve(path,asset);io.checkControl(file);if(!lstatSync(file).isFile())throw new Error("Required immutable asset missing");}
  return {path,receipt};
}
export function assertStopped(io) {
  const value=io.run("systemctl",["show","minucrew.service","--property=LoadState,ActiveState,MainPID,ControlPID,ControlGroup"]),fields={};
  for(const line of value.split("\n")){const split=line.indexOf("=");if(split<1)throw new Error("Invalid unit status");fields[line.slice(0,split)]=line.slice(split+1);}
  if(fields.LoadState!=="loaded"||!["inactive","failed"].includes(fields.ActiveState)||fields.MainPID!=="0"||fields.ControlPID!=="0"||!["","/system.slice/minucrew.service"].includes(fields.ControlGroup))throw new Error("Stop Crew and drain its native workers first");
  const root=io.cgroupRoot??"/sys/fs/cgroup",group=resolve(root,"system.slice/minucrew.service");
  io.checkControl(resolve(root,"cgroup.controllers"));
  if(entryExists(group)){
    for(const name of ["cgroup.events","cgroup.procs"]){io.checkControl(resolve(group,name));if(lstatSync(resolve(group,name)).isSymbolicLink())throw new Error("Redirected service cgroup");}
    const events=readFileSync(resolve(group,"cgroup.events"),"utf8"),processes=readFileSync(resolve(group,"cgroup.procs"),"utf8");
    if(!/^populated 0$/m.test(events)||processes.trim())throw new Error("Service cgroup still owns workers");
  }else if(fields.ControlGroup)throw new Error("Service cgroup state is ambiguous");
}
function serviceEnv(config,io) { return {HOME:resolve(io.layout.data,"home"),PATH:`${dirname(config.nodePath)}:/usr/local/bin:/usr/bin:/bin`,NODE_ENV:"production",LANG:"C.UTF-8"}; }
function maintenanceCli(release, io) {
  const receipt = controlledJson(resolve(release, "release.json"), io.checkControl);
  return resolve(release, releaseLayout(receipt).cli);
}
function operator(config,release,args,io) {
  const text=io.run("runuser",["--preserve-environment","-u","crew","--",config.nodePath,maintenanceCli(release,io),...args],{cwd:"/",env:serviceEnv(config,io),timeout:300000,maxBuffer:65536,stdio:"pipe"});
  return JSON.parse(text);
}
export async function holdState(config,release,destination,io,stateDirectory=statePath(io,config)) {
  const binary="/usr/sbin/runuser";(io.checkLeaseExecutable??(path=>assertExecutable(path,io.checkControl)))(binary);
  const args=["--preserve-environment","-u","crew","--",config.nodePath,maintenanceCli(release,io),"maintenance-lock","--data-dir",stateDirectory,...(destination?["--destination",destination]:[])];
  const privateLog=resolve(io.layout.config,"operations",`.lease-${randomUUID()}.log`),fd=openSync(privateLog,"wx",0o600);
  let child;try{child=(io.spawnLease??spawn)(binary,args,{cwd:"/",env:serviceEnv(config,io),detached:true,stdio:["pipe","pipe",fd]});}finally{closeSync(fd);}
  let closed=false,status,received="",ready=false,transportFailed=false,terminated=false;const completion=new Promise(resolveClose=>child.once("close",code=>{closed=true;status=code;resolveClose(code);}));
  const kill=()=>{terminated=true;child.stdin.destroy();if(!closed){try{process.kill(-child.pid,"SIGKILL");}catch{child.kill("SIGKILL");}}child.stdout.destroy();};
  const boundedClose=async(milliseconds=2000)=>{let bound;try{return await Promise.race([completion,new Promise((_,reject)=>{bound=setTimeout(()=>reject(new Error("Maintenance child did not close")),milliseconds);})]);}finally{clearTimeout(bound);}};
  child.stdin.on("error",()=>{transportFailed=true;kill();});child.stdout.on("error",()=>{transportFailed=true;kill();});
  let timer;
  try {
    const message=await new Promise((resolveReady,reject)=>{
      timer=setTimeout(()=>{kill();reject(new Error("Maintenance lease readiness timed out"));},io.leaseReadinessMs??300000);
      child.once("error",()=>reject(new Error("Maintenance lease failed")));child.once("close",()=>{if(!ready)reject(new Error("Maintenance lease was not acquired"));});
      child.stdout.on("data",chunk=>{
        if(ready){kill();return;}received+=chunk.toString("utf8");if(received.length>1024){kill();reject(new Error("Invalid lease output"));return;}
        if(received.endsWith("\n")){try{const value=JSON.parse(received);if(Object.keys(value).sort().join(",")!=="kind,manifestDigest,restored,serviceId,version,workspaceRootDigest"||value.kind!=="minucrew-maintenance-lock"||value.version!==1||typeof value.serviceId!=="string"||!/^[A-Za-z0-9_-]{1,128}$/.test(value.serviceId)||typeof value.workspaceRootDigest!=="string"||!/^[a-f0-9]{64}$/.test(value.workspaceRootDigest)||typeof value.restored!=="boolean"||(destination?(typeof value.manifestDigest!=="string"||!/^[a-f0-9]{64}$/.test(value.manifestDigest)):value.manifestDigest!==null))throw new Error();ready=true;resolveReady(value);}catch{kill();reject(new Error("Invalid lease output"));}}
      });
    });clearTimeout(timer);
    return {serviceId:message.serviceId,manifestDigest:message.manifestDigest,workspaceRootDigest:message.workspaceRootDigest,restored:message.restored,assertHeld(){if(closed||child.killed||transportFailed||terminated)throw new Error("Maintenance lease lost");},async release(){if(closed||transportFailed||terminated)throw new Error("Maintenance lease lost");child.stdin.end("release\n");try{await boundedClose(10000);if(status!==0||transportFailed)throw new Error("Maintenance lease did not release cleanly");}catch(error){kill();await boundedClose().catch(()=>{});throw error;}},async abort(){kill();await boundedClose().catch(()=>{});}};
  }catch(error){clearTimeout(timer);kill();await boundedClose().catch(()=>{});throw error;}
}
function options(supplied={}) {
  const base=builderIO(supplied),io={...base,layout:{...hostLayout,...base.layout},metadata:{},checkpoint:()=>{},...supplied};
  io.stopped??=()=>assertStopped(io);io.dataReady??=()=>io.run("/usr/local/lib/minucrew/check-data.sh",[]);
  io.operator??=(config,release,args)=>operator(config,release,args,io);io.lease??=(config,release,destination,stateDirectory)=>holdState(config,release,destination,io,stateDirectory);
  return io;
}
function current(io,{allowFence=false}={}) {
  if(!allowFence)assertNoFence(io.layout.config);
  const config=validateInstallConfig(controlledJson(cfgPath(io),io.checkControl)),selector=resolve(io.layout.install,"current");
  io.checkControl(selector,{allowLeafSymlink:true});if(!lstatSync(selector).isSymbolicLink()||realpathSync(selector)!==releasePath(io,config))throw new Error("Current config/selector mismatch");
  validateRelease(config,io);return {config,fingerprint:assertHostContract(config,io.layout,io.checkControl)};
}
function writeReceipt(io,record,phase) {record.phase=phase;replaceJson(receiptPath(io,record.id),record,io.metadata);io.checkpoint(phase,record);}
function begin(io,mode,from,to,extra={}) {
  const id="maintenance_"+randomUUID().replaceAll("-",""),token=randomBytes(32).toString("hex"),record={kind:"minucrew-maintenance-operation",version:1,id,token,mode,phase:"fenced",fingerprint:assertHostContract(from,io.layout,io.checkControl),from,to,...extra};
  privateDirectory(resolve(io.layout.config,"operations"),io.checkControl);
  saveExclusive(receiptPath(io,id),record,io.metadata);saveExclusive(fencePath(io),{kind:"minucrew-maintenance",version:1,operation:id,token},io.metadata);io.checkpoint("fenced",record);return record;
}
function readReceipt(io,id) {
  if(!idPattern.test(id))throw new Error("Invalid operation identity");
  const r=privateJson(receiptPath(io,id),io.checkControl);
  if(r.kind!=="minucrew-maintenance-operation"||r.version!==1||r.id!==id||!/^[a-f0-9]{64}$/.test(r.token)||!["apply","rollback"].includes(r.mode)||!["fenced","backed-up","restore-staged","restored-ready","restored","config-selected","selected","complete","aborted"].includes(r.phase))throw new Error("Invalid operation receipt");
  validateInstallConfig(r.from);validateInstallConfig(r.to);
  if(!same(staticConfig(r.from),staticConfig(r.to))||r.fingerprint!==assertHostContract(r.from,io.layout,io.checkControl))throw new Error("Operation host contract differs");
  if(r.mode==="apply" && (r.from.state??"state")!==(r.to.state??"state"))throw new Error("Apply cannot change state selection");
  if(r.mode==="rollback" && (!/^state-restored-[a-f0-9]{32}$/.test(r.to.state??"")||r.to.state===(r.from.state??"state")))throw new Error("Rollback requires fresh selected state");
  validateRelease(r.from,io);validateRelease(r.to,io);return r;
}
function boundFence(io,r) {const fence=privateJson(fencePath(io),io.checkControl);if(fence.kind!=="minucrew-maintenance"||fence.version!==1||fence.operation!==r.id||fence.token!==r.token)throw new Error("Foreign maintenance fence");}
function pair(io,r) {
  const c=validateInstallConfig(controlledJson(cfgPath(io),io.checkControl));
  const s=resolve(io.layout.install,"current");io.checkControl(s,{allowLeafSymlink:true});if(!lstatSync(s).isSymbolicLink())throw new Error("Current selector is not a symlink");
  const release=realpathSync(s),from=configDigest(c)===configDigest(r.from),to=configDigest(c)===configDigest(r.to);
  if((!from&&!to)||![releasePath(io,r.from),releasePath(io,r.to)].includes(release))throw new Error("Ambiguous config/selector pair");
  return {config:c,from,to,release};
}
function verifyBackup(io,config,backup) {
  if(!backup||!/^maintenance_[a-f0-9]{32}$/.test(backup.name)||!/^[a-f0-9]{64}$/.test(backup.digest)||!/^[A-Za-z0-9_-]{1,128}$/.test(backup.serviceId))throw new Error("Invalid bound backup");
  const path=resolve(io.layout.data,"backups",backup.name);
  const result=io.operator(config,releasePath(io,config),["verify-backup","--backup",path,"--service-id",backup.serviceId]);
  if(result.complete!==true||result.serviceId!==backup.serviceId||result.manifestDigest!==backup.digest)throw new Error("Bound backup verification failed");
  return path;
}
function select(io,r,leases) {
  boundFence(io,r);io.stopped();io.dataReady();for(const lease of leases)lease.assertHeld();pair(io,r);
  const gid=Number(io.run("id",["-g","crew"]));if(!Number.isSafeInteger(gid)||gid<1)throw new Error("Invalid service identity");
  replaceJson(cfgPath(io),r.to,{...io.metadata,mode:0o640,gid});writeReceipt(io,r,"config-selected");
  boundFence(io,r);for(const lease of leases)lease.assertHeld();pair(io,r);
  const temporary=resolve(io.layout.install,`.select-${r.id}-${randomUUID()}`);symlinkSync(releasePath(io,r.to),temporary);syncPath(io.layout.install);io.checkpoint("selector-staged",r);renameSync(temporary,resolve(io.layout.install,"current"));syncPath(io.layout.install);writeReceipt(io,r,"selected");
}
async function finish(io,r,leases) {
  for(const lease of leases)lease.assertHeld();writeReceipt(io,r,"complete");
  for(const lease of [...leases].reverse())await lease.release();
  removeOwnFence(fencePath(io),r.id,r.token,io.checkControl);
  return {operation:r.id,status:"complete",crewCommit:r.to.crewCommit,state:r.to.state??"state",activation:"not-started"};
}
async function restored(io,r,leases) {
  const source=readReceipt(io,r.sourceOperation);if(source.mode!=="apply"||source.phase!=="complete"||!same(source.to,r.from)||!same({...source.from,state:r.to.state},r.to))throw new Error("Rollback source does not match immediate prior release");
  const backup=verifyBackup(io,source.from,source.backup),final=statePath(io,r.to),staging=resolve(io.layout.data,`.restore-${r.id}`),child=resolve(staging,"data");
  const uid=Number(io.run("id",["-u","crew"])),gid=Number(io.run("id",["-g","crew"]));if(!Number.isSafeInteger(uid)||uid<1||!Number.isSafeInteger(gid)||gid<1)throw new Error("Invalid service identity");
  const privateState=path=>{const info=lstatSync(path);if(!info.isDirectory()||info.isSymbolicLink()||realpathSync(path)!==path||!inside(realpathSync(io.layout.data),path)||info.uid!==uid||info.gid!==gid||(info.mode&0o777)!==0o700)throw new Error("Restore path is redirected or not private service state");};
  if(!entryExists(final)) {
    if(!entryExists(staging)){mkdirSync(staging,{mode:0o700});io.own(staging,uid,gid);syncPath(io.layout.data);const identity=lstatSync(staging,{bigint:true});r.stagingIdentity={dev:identity.dev.toString(),ino:identity.ino.toString()};writeReceipt(io,r,"restore-staged");}
    privateState(staging);const stagingInfo=lstatSync(staging,{bigint:true});if(!r.stagingIdentity||r.stagingIdentity.dev!==stagingInfo.dev.toString()||r.stagingIdentity.ino!==stagingInfo.ino.toString())throw new Error("Existing restore staging is not receipt-bound");
    if(!entryExists(child))io.operator(r.to,releasePath(io,r.to),["restore","--backup",backup,"--data-dir",child,"--cwd",projectPath(io,r.to),"--origin",r.to.origin,"--service-id",source.backup.serviceId]);
    privateState(child);
    // The matching CLI lease validates private ownership, restore completion,
    // service/profile/key mapping; it deliberately does not inspect newer SQL.
    const staged=await io.lease(r.to,releasePath(io,r.to),undefined,child);leases.push(staged);
    if(staged.serviceId!==source.backup.serviceId)throw new Error("Restored service identity differs");
    if(!staged.restored||staged.workspaceRootDigest!==digest(projectPath(io,r.to)))throw new Error("Restored project/service binding differs");
    const identity=lstatSync(child,{bigint:true});r.restoredIdentity={dev:identity.dev.toString(),ino:identity.ino.toString()};writeReceipt(io,r,"restored-ready");
    await staged.release();leases.pop();
    renameSync(child,final);syncPath(staging);syncPath(io.layout.data);
    const promoted=await io.lease(r.to,releasePath(io,r.to));leases.push(promoted);if(promoted.serviceId!==source.backup.serviceId||!promoted.restored||promoted.workspaceRootDigest!==digest(projectPath(io,r.to)))throw new Error("Promoted state identity differs");
  }else{privateState(final);const identity=lstatSync(final,{bigint:true});if(!r.restoredIdentity||identity.dev.toString()!==r.restoredIdentity.dev||identity.ino.toString()!==r.restoredIdentity.ino)throw new Error("Existing restored destination is not receipt-bound");const held=await io.lease(r.to,releasePath(io,r.to));leases.push(held);if(held.serviceId!==source.backup.serviceId||!held.restored||held.workspaceRootDigest!==digest(projectPath(io,r.to)))throw new Error("Fresh restored identity differs");}
  writeReceipt(io,r,"restored");
}
export async function maintenance(command,input,supplied={}) {
  const io=options(supplied);io.requireRoot();
  if(!commitPattern.test(input.expectedCurrent??""))throw new Error("Supply exact expected current commit");
  if(command==="prepare") {
    const active=current(io);if(active.config.crewCommit!==input.expectedCurrent)throw new Error("Stale expected current");
    const to=validateInstallConfig({...active.config,crewCommit:input.crewCommit,runtimeCommit:input.runtimeCommit});
    prepareRelease(to,input,{...io,upgradeFrom:active.config.crewCommit,hostFingerprint:active.fingerprint});
    if(current(io).config.crewCommit!==input.expectedCurrent)throw new Error("Current changed while preparing");return {status:"prepared",crewCommit:to.crewCommit,runtimeCommit:to.runtimeCommit,activation:"not-selected"};
  }
  let r,leases=[];
  try {
    if(command==="reconcile") {
      r=readReceipt(io,input.operation);boundFence(io,r);const actual=pair(io,r);
      if(actual.release!==resolve(io.layout.install,"releases",input.expectedCurrent))throw new Error("Stale expected current");
      io.stopped();io.dataReady();const held=await io.lease(r.from,releasePath(io,r.from));leases.push(held);
      const expectedService=r.mode==="apply"?r.backup?.serviceId:readReceipt(io,r.sourceOperation).backup?.serviceId;
      if((expectedService&&held.serviceId!==expectedService)||held.workspaceRootDigest!==digest(projectPath(io,r.from)))throw new Error("Current state identity differs from operation");
      if(input.choice==="abort") {if(!actual.from||actual.release!==releasePath(io,r.from))throw new Error("Cannot abort a partially selected operation");writeReceipt(io,r,"aborted");await held.release();removeOwnFence(fencePath(io),r.id,r.token,io.checkControl);return {operation:r.id,status:"aborted",activation:"not-started"};}
      if(input.choice!=="finish")throw new Error("Choose explicit finish or abort");
      if(r.mode==="apply") {if(!r.backup)throw new Error("No bound completed backup; preserve evidence and abort unchanged selection");verifyBackup(io,r.from,r.backup);}else await restored(io,r,leases);
      select(io,r,leases);return await finish(io,r,leases);
    }
    const active=current(io);if(active.config.crewCommit!==input.expectedCurrent)throw new Error("Stale expected current");
    if(command==="apply") {
      const to=validateInstallConfig({...active.config,crewCommit:input.crewCommit,runtimeCommit:input.runtimeCommit});
      const candidate=validateRelease(to,io);if(candidate.receipt.upgradeFrom!==active.config.crewCommit)throw new Error("Candidate was not prepared as a forward update from current");
      r=begin(io,"apply",active.config,to);io.stopped();io.dataReady();
      const backupName=r.id,destination=resolve(io.layout.data,"backups",backupName),held=await io.lease(r.from,releasePath(io,r.from),destination);leases.push(held);
      if(held.workspaceRootDigest!==digest(projectPath(io,r.from)))throw new Error("Current state project binding differs");
      r.backup={name:backupName,serviceId:held.serviceId,digest:held.manifestDigest};verifyBackup(io,r.from,r.backup);writeReceipt(io,r,"backed-up");
    }else if(command==="rollback") {
      const prior=readReceipt(io,input.operation);if(prior.mode!=="apply"||prior.phase!=="complete"||!same(prior.to,active.config))throw new Error("Choose the completed immediate upgrade receipt");
      const fresh="state-restored-"+randomUUID().replaceAll("-",""),to=validateInstallConfig({...prior.from,state:fresh});
      r=begin(io,"rollback",active.config,to,{sourceOperation:prior.id});io.stopped();io.dataReady();const held=await io.lease(r.from,releasePath(io,r.from));leases.push(held);if(held.serviceId!==prior.backup?.serviceId||held.workspaceRootDigest!==digest(projectPath(io,r.from)))throw new Error("Current state identity differs from upgrade backup");await restored(io,r,leases);
    }else throw new Error("Unknown maintenance command");
    select(io,r,leases);return await finish(io,r,leases);
  }catch(error){await Promise.allSettled(leases.map(lease=>lease.abort()));throw error;}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const [command,...args]=process.argv.slice(2),input={},names={"--expected-current":"expectedCurrent","--crew-commit":"crewCommit","--runtime-commit":"runtimeCommit","--crew-source":"crewSource","--runtime-source":"runtimeSource","--package":"packagePath","--package-sha256":"packageSha256","--operation":"operation","--choice":"choice"};
    const required={prepare:["expectedCurrent","crewCommit","runtimeCommit","crewSource"],apply:["expectedCurrent","crewCommit","runtimeCommit"],rollback:["expectedCurrent","operation"],reconcile:["expectedCurrent","operation","choice"]}[command];
    if(!Array.isArray(required))throw new Error();
    const allowed=command==="prepare"?[...required,"runtimeSource","packagePath","packageSha256"]:required;
    for(let i=0;i<args.length;i+=2){const name=names[args[i]],value=args[i+1];if(!allowed.includes(name)||!value||input[name]!==undefined)throw new Error();input[name]=value;}
    if(required.some(name=>!input[name]))throw new Error();console.log(JSON.stringify(await maintenance(command,input)));
  }catch{console.error("Crew maintenance refused; preserve its fence, receipts and failed destinations for private operator review. No service was started or stopped.");process.exitCode=1;}
}
