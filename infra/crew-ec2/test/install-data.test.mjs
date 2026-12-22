import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, symlinkSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import test from "node:test";

const script = fileURLToPath(new URL("../templates/check-data.sh", import.meta.url));
function readiness(changes = {}, prepare = () => {}) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "crew-readiness-"));
  try {
    for (const directory of ["config", "bin", "by-id", "data/state", "data/home", "data/projects", "data/backups"]) mkdirSync(join(root, directory), { recursive: true });
    writeFileSync(join(root, "config/volume-id"), "vol-0123456789abcdef0\n"); writeFileSync(join(root, "device"), "fixture");
    symlinkSync(join(root, "device"), join(root, "by-id/nvme-Amazon_Elastic_Block_Store_vol0123456789abcdef0"));
    writeFileSync(join(root, "state.json"), JSON.stringify({ serial: "vol0123456789abcdef0", type: "disk", readOnly: "0", mounted: true, filesystem: "ext4", options: "rw,nosuid,nodev", ...changes }));
    const command = `#!/usr/bin/env node
import{readFileSync,realpathSync}from'node:fs';import{basename}from'node:path';
const root=process.env.CREW_READINESS_FIXTURE,a=process.argv.slice(2),cmd=basename(process.argv[1]),s=JSON.parse(readFileSync(root+'/state.json')),device=root+'/device',data=root+'/data',uid=process.getuid(),gid=process.getgid();
const out=value=>process.stdout.write(String(value)+'\\n');
switch(cmd){
case'lsblk':out(a.includes('SERIAL')?s.serial:a.includes('RO')?s.readOnly:s.type);break;
case'findmnt':if(s.probeFails)process.exit(2);if(!s.mounted)process.exit(1);out(a.includes('SOURCE')?(s.wrongSource?root+'/wrong':device):a.includes('FSTYPE')?s.filesystem:a.includes('OPTIONS')?s.options:(s.multipleMounts?data+'\\n/elsewhere':data));break;
case'stat':if(a.at(-1)===root+'/config/volume-id')out('0:644');else if(a.at(-1)===data)out('0:0:755');else out((s.badOwner?'99999':uid)+':'+gid+':'+(s.badMode?'755':'700'));break;
case'readlink':try{out(realpathSync(a.at(-1)))}catch{process.exit(1)}break;
case'blockdev':throw new Error('Readiness must not require privileged raw-device opens');
default:throw new Error(cmd);
}
`;
    writeFileSync(join(root, "bin/command.mjs"), command, { mode: 0o755 });
    for (const name of ["lsblk", "findmnt", "stat", "readlink", "blockdev"]) symlinkSync("command.mjs", join(root, "bin", name));
    prepare(root);
    return spawnSync("bash", ["-c", 'source "$1"; crew_readiness_is_block(){ [[ -f "$1" ]]; }; crew_readiness "$CREW_READINESS_FIXTURE/config" "$CREW_READINESS_FIXTURE/by-id" "$CREW_READINESS_FIXTURE/data" "$(id -u)" "$(id -g)"', "fixture", script], { encoding: "utf8", env: { ...process.env, CREW_READINESS_FIXTURE: root, PATH: `${root}/bin:${process.env.PATH}` } });
  } finally { rmSync(root, { recursive: true, force: true }); }
}
test("mounted readiness works with unprivileged probes and refuses missing/wrong/read-only storage", () => {
  const good = readiness(); assert.equal(good.status, 0, good.stderr);
  for (const state of [{ mounted: false }, { serial: "wrong" }, { type: "disk\npart" }, { wrongSource: true }, { filesystem: "xfs" }, { readOnly: "1" }, { options: "ro,nosuid" }, { multipleMounts: true }, { probeFails: true }]) {
    const result = readiness(state); assert.notEqual(result.status, 0, JSON.stringify(state));
  }
});
test("readiness preserves retained ownership by refusing mismatches and symlink directories", () => {
  for (const state of [{ badOwner: true }, { badMode: true }]) assert.notEqual(readiness(state).status, 0);
  const result = readiness({}, root => { rmSync(join(root, "data/state"), { recursive: true }); symlinkSync(join(root, "data/home"), join(root, "data/state")); });
  assert.notEqual(result.status, 0);
});
test("boot device waiting is bounded and read-only", () => {
  const result = spawnSync("bash", ["-c", 'source "$1"; probeCount=0; sleep(){ :; }; crew_readiness_is_block(){ probeCount=$((probeCount+1)); [[ $probeCount -ge 2 ]]; }; crew_wait_for_device vol-0123456789abcdef0 /not-a-disk 3; [[ $probeCount == 2 ]]; probeCount=0; crew_readiness_is_block(){ probeCount=$((probeCount+1)); return 1; }; if crew_wait_for_device vol-0123456789abcdef0 /not-a-disk 3; then exit 1; fi; [[ $probeCount == 3 ]]', "fixture", script], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
});
