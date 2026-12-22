// Shared filesystem setup only. Root ownership/systemd/build/provider boundaries
// are deliberately simulated; production data/CLI checks can be supplied by a caller.
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, lstatSync, chmodSync, cpSync, rmSync, symlinkSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join, dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { renderInstall } from "../scripts/render-install.mjs";
import { assertRootControlled, hostFiles, inside } from "../scripts/install-config.mjs";
export const beforeCommit="a".repeat(40),afterCommit="b".repeat(40);
export function put(path,value="fixture",mode=0o644){mkdirSync(dirname(path),{recursive:true,mode:0o755});writeFileSync(path,value,{mode});chmodSync(path,mode);}
export function clean(path){if(!lstatSync(path).isSymbolicLink()){if(lstatSync(path).isDirectory()){chmodSync(path,0o700);for(const name of readdirSync(path))clean(join(path,name));}else chmodSync(path,0o600);}rmSync(path,{recursive:true,force:true});}
export async function maintenanceFixture(t) {
  const root=realpathSync(mkdtempSync(join(tmpdir(),"crew-maintenance-")));t?.after(()=>clean(root));
  const layout={install:join(root,"opt"),config:join(root,"etc"),helpers:join(root,"helpers"),units:join(root,"units"),logs:join(root,"logs"),logrotate:join(root,"rotation/minucrew"),data:join(root,"data")};
  const pnpmPath=join(root,"bin/pnpm");put(pnpmPath,"#!/bin/sh\nexit 99\n",0o755);
  const pin=JSON.parse(readFileSync(new URL("../../../runtime-source.json",import.meta.url))).commit;
  const config={ingress:"external",origin:"https://crew.example.com",crewCommit:beforeCommit,runtimeCommit:pin,project:"workspace",agents:["builder=codex"],nodePath:process.execPath,pnpmPath};
  const bundle=join(root,"bundle");renderInstall(config,bundle);
  const modules=await import(pathToFileURL(join(bundle,"maintenance.mjs"))),host=await import(pathToFileURL(join(bundle,"host-contract.mjs"))),launch=await import(pathToFileURL(join(bundle,"start.mjs")));
  for(const value of [layout.install,join(layout.install,"releases"),layout.config,layout.helpers,layout.units,layout.data])mkdirSync(value,{recursive:true,mode:0o755});
  for(const name of ["home","state","backups","projects","projects/workspace"])mkdirSync(join(layout.data,name),{recursive:true,mode:0o700});
  for(const[name,[area,relative]]of Object.entries(hostFiles(config))){const destination=relative?resolve(layout[area],relative):layout[area];put(destination,readFileSync(join(bundle,name)),name.endsWith(".sh")?0o755:0o644);}
  put(join(layout.config,"app.json"),JSON.stringify(config),0o640);
  const events=[],effects={};
  const checkControl=(path,settings={})=>{
    if([process.execPath,realpathSync(process.execPath)].includes(path))return;
    if(path!==root&&!inside(root,path))throw new Error("Outside fixture authority");
    assertRootControlled(path,{...settings,uid:process.getuid(),boundary:root});
  };
  const io={layout,metadata:{own:false},requireRoot:()=>{},checkControl,own:()=>{},run(command,args){events.push(["run",command,args]);if(command==="id")return String(args[0]==="-u"?process.getuid():process.getgid());throw new Error("Unexpected fixture root command");},stopped(){if(effects.active||effects.cgroup)throw new Error("Simulated active service/owned workers");},dataReady(){if(effects.disk)throw new Error("Simulated wrong data mount");},checkpoint(phase,receipt){events.push(["phase",phase]);effects.onCheckpoint?.(phase,receipt);if(effects.crash===phase){effects.crash=undefined;throw new Error("Simulated interrupted publication");}}};
  const fingerprint=host.writeHostContract(config,layout,io).fingerprint;
  for(const commit of [beforeCommit,afterCommit]){
    const release=join(layout.install,"releases",commit);for(const asset of launch.requiredAssets)put(join(release,asset));
    put(join(release,"crew/runtime-source.json"),JSON.stringify({commit:pin}));
    put(join(release,"release.json"),JSON.stringify({crewCommit:commit,runtimeCommit:pin,nodeVersion:process.version,pnpmVersion:"8.15.5",maintenanceContract:1,hostFingerprint:fingerprint,upgradeFrom:commit===afterCommit?beforeCommit:null}));
  }
  symlinkSync(join(layout.install,"releases",beforeCommit),join(layout.install,"current"));
  io.operator=(cfg,release,args)=>{
    events.push(["operator",cfg.crewCommit,args[0]]);
    if(args[0]==="verify-backup")return{complete:!effects.badBackup,serviceId:"service_fixture",manifestDigest:host.digest(readFileSync(join(args[args.indexOf("--backup")+1],"manifest.json")))};
    if(args[0]==="restore"){
      const child=args[args.indexOf("--data-dir")+1],project=args[args.indexOf("--cwd")+1];mkdirSync(child,{mode:0o700});put(join(child,"restore-complete.json"),JSON.stringify({serviceId:"service_fixture",workspaceRoot:project}),0o600);put(join(child,"hosted-profile.json"),JSON.stringify({serviceId:"service_fixture",workspaceRoot:project}),0o600);return{restored:true};
    }throw new Error("Unexpected fixture operator command");
  };
  io.lease=async(cfg,release,destination,override)=>{
    if(effects.writer)throw new Error("Simulated active data writer");
    let manifestDigest=null;
    if(destination){mkdirSync(destination,{mode:0o700});put(join(destination,"manifest.json"),JSON.stringify({serviceId:"service_fixture"}),0o600);manifestDigest=host.digest(readFileSync(join(destination,"manifest.json")));}
    let active=true;events.push(["lease",cfg.crewCommit,override??join(layout.data,cfg.state??"state")]);
    return{serviceId:"service_fixture",manifestDigest,workspaceRootDigest:host.digest(realpathSync(join(layout.data,"projects",cfg.project))),restored:Boolean(override||cfg.state?.startsWith("state-restored-")),assertHeld(){if(!active||effects.lostLease)throw new Error("Simulated lost lease");},async release(){active=false;},abort(){active=false;}};
  };
  return{root,layout,config,bundle,io,effects,events,...modules,host,launch,input:{expectedCurrent:beforeCommit,crewCommit:afterCommit,runtimeCommit:pin},readConfig:()=>JSON.parse(readFileSync(join(layout.config,"app.json"),"utf8")),fence:()=>JSON.parse(readFileSync(join(layout.config,"maintenance-incomplete.json"),"utf8"))};
}
