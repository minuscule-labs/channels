import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, writeFileSync, readdirSync, lstatSync, mkdirSync, realpathSync, existsSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { maintenanceFixture, beforeCommit, afterCommit, put } from "./maintenance-fixture.mjs";

test("rollback to a package uses that release's CLI for its lock, verification and restore", async t => {
  const f = await maintenanceFixture(t);
  const prior = join(f.layout.install, "releases", beforeCommit);
  const receiptPath = join(prior, "release.json");
  const receipt = { ...JSON.parse(readFileSync(receiptPath)), packageSha256: "1".repeat(64) };
  put(receiptPath, JSON.stringify(receipt));
  for (const asset of f.launch.releaseLayout(receipt).assets) put(join(prior, asset));
  const cli = join(prior, "crew/packages/hosted-app/package/dist/bin/minu-crew-hosted.js");
  const calls = [];
  const io = {
    ...f.io, operator: undefined,
    run(command, args) {
      if (command !== "runuser") return f.io.run(command, args);
      assert.equal(args[5], cli);
      calls.push(args[6]);
      return JSON.stringify(f.io.operator(f.config, prior, args.slice(6)));
    },
  };
  const applied = await f.maintenance("apply", f.input, io);
  const rollback = await f.maintenance("rollback", { expectedCurrent: afterCommit, operation: applied.operation }, io);
  assert.equal(rollback.crewCommit, beforeCommit);
  assert.ok(calls.includes("verify-backup") && calls.includes("restore"));
  const held = await f.io.lease(f.config, prior);
  const message = { kind: "minucrew-maintenance-lock", version: 1, serviceId: held.serviceId,
    manifestDigest: null, workspaceRootDigest: held.workspaceRootDigest, restored: true };
  const lease = await f.holdState(f.config, prior, undefined, {
    ...io, checkLeaseExecutable: () => {},
    spawnLease(_command, args, options) {
      assert.deepEqual(args.slice(5, 7), [cli, "maintenance-lock"]);
      return spawn(process.execPath, ["-e", `console.log(${JSON.stringify(JSON.stringify(message))}); process.stdin.once('data', () => process.exit(0))`], options);
    },
  });
  await lease.release();
});

test("deliberate apply and matching fresh-state rollback retain original data and require compatible host contract",async t=>{
  const f=await maintenanceFixture(t),original=join(f.layout.data,"state/retained");put(original,"newer data stays here",0o600);
  const applied=await f.maintenance("apply",f.input,f.io);assert.equal(applied.status,"complete");assert.equal(f.readConfig().crewCommit,afterCommit);assert.equal(existsSync(join(f.layout.config,"maintenance-incomplete.json")),false);
  const rollback=await f.maintenance("rollback",{expectedCurrent:afterCommit,operation:applied.operation},f.io);
  assert.equal(rollback.crewCommit,beforeCommit);assert.match(rollback.state,/^state-restored-[a-f0-9]{32}$/);assert.equal(readFileSync(original,"utf8"),"newer data stays here");
  assert.equal(f.readConfig().state,rollback.state);assert.equal(lstatSync(join(f.layout.data,rollback.state)).mode&0o777,0o700);
  const launch=f.launch.prepareLaunch({configPath:join(f.layout.config,"app.json"),installRoot:f.layout.install,dataRoot:f.layout.data,contractLayout:f.layout,checkControl:f.io.checkControl,checkData:()=>{}});
  assert.equal(launch.args[launch.args.indexOf("--data-dir")+1],join(f.layout.data,rollback.state));
  put(join(f.layout.helpers,"start.mjs"),"changed helper");await assert.rejects(f.maintenance("apply",{...f.input,expectedCurrent:beforeCommit},f.io),/contract/);
});
test("a crash between paired writes or after selector staging stays fenced and reconciles without discarding temp entries",async t=>{
  for(const phase of ["config-selected","selector-staged"]){
    const f=await maintenanceFixture(t);f.effects.crash=phase;await assert.rejects(f.maintenance("apply",f.input,f.io),/interrupted/);
    const operation=f.fence().operation;assert.equal(f.readConfig().crewCommit,afterCommit);assert.equal(realpathSync(join(f.layout.install,"current")),join(f.layout.install,"releases",beforeCommit));
    let dataChecks=0;assert.throws(()=>f.launch.prepareLaunch({configPath:join(f.layout.config,"app.json"),checkData:()=>{dataChecks++;}}),/maintenance/);assert.equal(dataChecks,0);
    await assert.rejects(f.maintenance("reconcile",{expectedCurrent:beforeCommit,operation,choice:"abort"},f.io),/Cannot abort/);assert.equal(f.fence().operation,operation);
    const abandoned=readdirSync(f.layout.install).filter(name=>name.startsWith(".select-"));
    assert.equal((await f.maintenance("reconcile",{expectedCurrent:beforeCommit,operation,choice:"finish"},f.io)).status,"complete");
    assert.equal(realpathSync(join(f.layout.install,"current")),join(f.layout.install,"releases",afterCommit));for(const name of abandoned)assert.ok(existsSync(join(f.layout.install,name)));
  }
});
test("active worker/writer/bad backup and stale selection refuse without switching; only an unchanged owned fence may abort",async t=>{
  for(const effect of ["active","cgroup","writer","badBackup"]){
    const f=await maintenanceFixture(t);f.effects[effect]=true;await assert.rejects(f.maintenance("apply",f.input,f.io));assert.equal(f.readConfig().crewCommit,beforeCommit);assert.match(f.fence().operation,/^maintenance_/);
    f.effects[effect]=false;await f.maintenance("reconcile",{expectedCurrent:beforeCommit,operation:f.fence().operation,choice:"abort"},f.io);assert.equal(existsSync(join(f.layout.config,"maintenance-incomplete.json")),false);
  }
  const f=await maintenanceFixture(t);await assert.rejects(f.maintenance("apply",{...f.input,expectedCurrent:"c".repeat(40)},f.io),/Stale/);assert.equal(existsSync(join(f.layout.config,"maintenance-incomplete.json")),false);
  f.effects.crash="config-selected";await assert.rejects(f.maintenance("apply",f.input,f.io));const fence=f.fence();writeFileSync(join(f.layout.config,"maintenance-incomplete.json"),JSON.stringify({...fence,token:"f".repeat(64)}));
  await assert.rejects(f.maintenance("reconcile",{expectedCurrent:beforeCommit,operation:fence.operation,choice:"finish"},f.io),/Foreign/);assert.equal(f.fence().token,"f".repeat(64));
  const escaped=await maintenanceFixture(t),outside=join(escaped.root,"outside-project");mkdirSync(outside);rmSync(join(escaped.layout.data,"projects/workspace"),{recursive:true});symlinkSync(outside,join(escaped.layout.data,"projects/workspace"));
  await assert.rejects(escaped.maintenance("apply",escaped.input,escaped.io),/Project escapes/);assert.equal(escaped.readConfig().crewCommit,beforeCommit);
});
test("rollback staging is receipt-bound and private; interrupted promotion can finish but foreign state is never adopted",async t=>{
  const f=await maintenanceFixture(t),applied=await f.maintenance("apply",f.input,f.io);f.effects.crash="restored-ready";
  await assert.rejects(f.maintenance("rollback",{expectedCurrent:afterCommit,operation:applied.operation},f.io),/interrupted/);const rollback=f.fence().operation;
  await f.maintenance("reconcile",{expectedCurrent:afterCommit,operation:rollback,choice:"finish"},f.io);assert.equal(f.readConfig().crewCommit,beforeCommit);assert.match(f.readConfig().state,/^state-restored-/);
  const other=await maintenanceFixture(t),appliedOther=await other.maintenance("apply",other.input,other.io);other.effects.onCheckpoint=(phase,record)=>{if(phase==="fenced"&&record.mode==="rollback")mkdirSync(join(other.layout.data,`.restore-${record.id}`),{mode:0o700});};
  await assert.rejects(other.maintenance("rollback",{expectedCurrent:afterCommit,operation:appliedOther.operation},other.io),/receipt-bound/);assert.equal(other.readConfig().crewCommit,afterCommit);
});
test("actual inactive-unit parsing still rejects populated owned cgroups and unexpected unit identities",async t=>{
  const f=await maintenanceFixture(t),root=join(f.root,"cgroups"),group=join(root,"system.slice/minucrew.service");put(join(root,"cgroup.controllers"),"cpu memory");put(join(group,"cgroup.events"),"populated 1\n");put(join(group,"cgroup.procs"),"123\n");
  const io={...f.io,cgroupRoot:root,run:()=>"LoadState=loaded\nActiveState=inactive\nMainPID=0\nControlPID=0\nControlGroup=/system.slice/minucrew.service"};
  assert.throws(()=>f.assertStopped(io),/owns workers/);put(join(group,"cgroup.events"),"populated 0\n");put(join(group,"cgroup.procs"),"");assert.doesNotThrow(()=>f.assertStopped(io));
  assert.throws(()=>f.assertStopped({...io,run:()=>"LoadState=loaded\nActiveState=inactive\nMainPID=0\nControlPID=0\nControlGroup=/other.service"}),/drain/);
});
test("actual lease subprocess is bounded, holds until explicit release and rejects malformed private output",async t=>{
  const f=await maintenanceFixture(t);mkdirSync(join(f.layout.config,"operations"),{mode:0o700});
  const script=join(f.root,"lease-child.mjs"),message={kind:"minucrew-maintenance-lock",version:1,serviceId:"service_fixture",manifestDigest:null,workspaceRootDigest:f.host.digest(realpathSync(join(f.layout.data,"projects/workspace"))),restored:false};
  put(script,`process.stdout.write(${JSON.stringify(JSON.stringify(message)+"\n")});process.stdin.once('data',chunk=>process.exit(String(chunk)==='release\\n'?0:1));`);
  const io={...f.io,checkLeaseExecutable:()=>{},spawnLease:(_command,_args,options)=>spawn(process.execPath,[script],options),leaseReadinessMs:1000};
  const held=await f.holdState(f.config,join(f.layout.install,"releases",beforeCommit),undefined,io);held.assertHeld();await held.release();assert.throws(()=>held.assertHeld(),/lost/);
  put(script,"process.stdout.write('PRIVATE-MALFORMED-BODY\\n');setInterval(()=>{},10);");await assert.rejects(f.holdState(f.config,join(f.layout.install,"releases",beforeCommit),undefined,io),error=>{assert.equal(error.message,"Invalid lease output");return true;});
  put(script,"setInterval(()=>{},10);");const started=Date.now();await assert.rejects(f.holdState(f.config,join(f.layout.install,"releases",beforeCommit),undefined,{...io,leaseReadinessMs:100}),/timed out/);assert.ok(Date.now()-started<3000);
});
