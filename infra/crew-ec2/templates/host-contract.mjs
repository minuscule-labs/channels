import { createHash, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync, openSync, closeSync, fsyncSync, fchmodSync, fchownSync, lstatSync, realpathSync, renameSync, unlinkSync, mkdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { assertRootControlled, validateInstallConfig } from "./install-config.mjs";

export const HOST_CONTRACT = 1;
export const hostLayout = { install:"/opt/minucrew", config:"/etc/minucrew", helpers:"/usr/local/lib/minucrew", units:"/etc/systemd/system", logs:"/var/log/minucrew", logrotate:"/etc/logrotate.d/minucrew", data:"/srv/minucrew" };
export const hostFiles = {
  "install-config.mjs":["helpers","install-config.mjs"], "start.mjs":["helpers","start.mjs"], "diagnostics.mjs":["helpers","diagnostics.mjs"],
  "release-builder.mjs":["helpers","release-builder.mjs"], "host-contract.mjs":["helpers","host-contract.mjs"], "maintenance.mjs":["helpers","maintenance.mjs"], "maintenance.sh":["helpers","maintenance.sh"], "check-data.sh":["helpers","check-data.sh"],
  "minucrew-data.service":["units","minucrew-data.service"], "minucrew.service":["units","minucrew.service"], "minucrew-health.service":["units","minucrew-health.service"], "minucrew-health.timer":["units","minucrew-health.timer"],
  "Caddyfile":["config","Caddyfile"], "caddy-minucrew.conf":["units","caddy.service.d/minucrew.conf"], "minucrew-logrotate":["logrotate",""]
};
export const digest = value => createHash("sha256").update(value).digest("hex");
export const configDigest = config => digest(JSON.stringify(validateInstallConfig(config)));
export function staticConfig(config) { const {crewCommit,runtimeCommit,state,...fixed}=validateInstallConfig(config); return fixed; }
export function entryExists(path) { try { lstatSync(path); return true; } catch(error) { if(error.code==="ENOENT")return false;throw error; } }
export function syncPath(path) { const fd=openSync(path,"r");try{fsyncSync(fd);}finally{closeSync(fd);} }
export function privateJson(path, check = assertRootControlled) {
  check(path); const info=lstatSync(path);
  if(!info.isFile()||info.isSymbolicLink()||info.nlink!==1||info.size>65536||(info.mode&0o077)!==0)throw new Error("Invalid private operator metadata");
  return JSON.parse(readFileSync(path,"utf8"));
}
export function saveExclusive(path,value,{mode=0o600,uid=0,gid=0,own=true}={}) {
  const fd=openSync(path,"wx",mode);
  try { if(own)fchownSync(fd,uid,gid);fchmodSync(fd,mode);writeFileSync(fd,JSON.stringify(value,null,2)+"\n");fsyncSync(fd); }finally{closeSync(fd);}
  syncPath(dirname(path));
}
export function replaceJson(path,value,options={}) {
  const temporary=resolve(dirname(path),`.maintenance-${randomUUID()}`);saveExclusive(temporary,value,options);renameSync(temporary,path);syncPath(dirname(path));
}
export function contractSnapshot(config,layout=hostLayout,check=assertRootControlled) {
  const files={};
  for(const[name,[area,relative]]of Object.entries(hostFiles)) {
    const path=relative?resolve(layout[area],relative):layout[area];check(path);
    const info=lstatSync(path);if(!info.isFile()||info.isSymbolicLink()||info.nlink!==1||info.size>1024*1024)throw new Error("Invalid host contract file");
    files[name]=digest(readFileSync(path));
  }
  return {version:HOST_CONTRACT,configuration:staticConfig(config),files};
}
export function sourceHostFingerprint(config,crewRoot) {
  const files={},values={ORIGIN_HOST:new URL(config.origin).hostname,NODE_PATH:config.nodePath,NODE_DIR:dirname(config.nodePath)};
  for(const name of Object.keys(hostFiles)){
    const path=resolve(crewRoot,"infra/crew-ec2",name==="install-config.mjs"?"scripts":"templates",name),info=lstatSync(path);
    if(!info.isFile()||info.isSymbolicLink()||info.size>1024*1024)throw new Error("Candidate host source is incomplete or redirected");
    const rendered=readFileSync(path,"utf8").replace(/@@([A-Z_]+)@@/g,(_,key)=>{if(!(key in values))throw new Error("Unknown host placeholder");return values[key];});
    files[name]=digest(rendered);
  }
  return digest(JSON.stringify({version:HOST_CONTRACT,configuration:staticConfig(config),files}));
}
export function bundleHostFingerprint(config,bundle,check) {
  const files={};for(const name of Object.keys(hostFiles)){const path=resolve(bundle,name);check(path);const info=lstatSync(path);if(!info.isFile()||info.isSymbolicLink())throw new Error("Invalid host bundle source");files[name]=digest(readFileSync(path));}
  return digest(JSON.stringify({version:HOST_CONTRACT,configuration:staticConfig(config),files}));
}
export function writeHostContract(config,layout,io) {
  const snapshot=contractSnapshot(config,layout,io.checkControl);
  const value={...snapshot,fingerprint:digest(JSON.stringify(snapshot))};
  const path=resolve(layout.config,"host-contract.json");saveExclusive(path,value,{mode:0o640,own:false});io.own(path,0,Number(io.run("id",["-g","crew"])));syncPath(path);return value;
}
export function assertHostContract(config,layout=hostLayout,check=assertRootControlled) {
  const path=resolve(layout.config,"host-contract.json");check(path);const info=lstatSync(path);
  if(!info.isFile()||info.isSymbolicLink()||info.nlink!==1||info.size>65536||(info.mode&0o777)!==0o640)throw new Error("Invalid readable host contract");
  const recorded=JSON.parse(readFileSync(path,"utf8")), actual=contractSnapshot(config,layout,check);
  if(recorded.version!==HOST_CONTRACT||recorded.fingerprint!==digest(JSON.stringify(actual)))throw new Error("Host contract migration required");
  return recorded.fingerprint;
}
export function assertNoFence(configDirectory) {
  for(const name of ["install-incomplete","maintenance-incomplete.json"])if(entryExists(resolve(configDirectory,name)))throw new Error("Incomplete installation or maintenance; explicit reconcile required");
}
export function privateDirectory(path,check=assertRootControlled) {
  if(!entryExists(path)){mkdirSync(path,{mode:0o700});syncPath(dirname(path));}
  check(path);const info=lstatSync(path);if(!info.isDirectory()||info.isSymbolicLink()||(info.mode&0o777)!==0o700)throw new Error("Invalid private operation directory");
}
export function removeOwnFence(path,id,token,check=assertRootControlled) {
  const actual=privateJson(path,check);if(actual.kind!=="minucrew-maintenance"||actual.version!==1||actual.operation!==id||actual.token!==token)throw new Error("Foreign maintenance fence");
  unlinkSync(path);syncPath(dirname(path));
}
