import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import test from "node:test";

const utility = fileURLToPath(new URL("../templates/prepare-data.sh", import.meta.url));
function exercise(mode, changes = {}, prepare = () => {}) {
  const root = mkdtempSync(join(tmpdir(), "crew-volume-guard-"));
  try {
    for (const directory of ["bin", "by-id", "mount", "sys/device/holders"]) mkdirSync(join(root, directory), { recursive: true });
    const device = join(root, "device"); writeFileSync(device, "untouched device fixture");
    symlinkSync(device, join(root, "by-id/nvme-Amazon_Elastic_Block_Store_vol0123456789abcdef0"));
    const state = { serial: "vol0123456789abcdef0", types: "disk", readOnly: "0", signatures: "", swap: "", mounted: false, ...changes };
    writeFileSync(join(root, "state.json"), JSON.stringify(state));
const dispatcher = `#!/usr/bin/env node
import {readFileSync,writeFileSync,appendFileSync,realpathSync,readdirSync} from 'node:fs';
import {basename} from 'node:path';
const root=process.env.CREW_FIXTURE_ROOT,device=root+'/device',path=root+'/state.json',s=JSON.parse(readFileSync(path)),cmd=basename(process.argv[1]),a=process.argv.slice(2);
const out=v=>{if(v)process.stdout.write(String(v)+'\\n')};
switch(cmd){
case 'lsblk':out(a.includes('SERIAL')?s.serial:s.types);break;
case 'blockdev':out(s.readOnly);break;
case 'swapon':out(s.swap==='DEVICE'?device:s.swap);break;
case 'findmnt':if(s.mountProbeFails)process.exit(2);if(a.includes('-S')||a.includes('-M')){if(!s.mounted&&!(a.includes('-M')&&s.targetMounted))process.exit(1);out(root+'/elsewhere')}else{out(a.includes('SOURCE')?(s.wrongMount?root+'/wrong':device):(s.mountType||'ext4'))}break;
case 'mountpoint':process.exit(s.mounted?0:1);break;
case 'wipefs':if(s.probeFails)process.exit(2);out(s.signatures);break;
case 'blkid':out(s.filesystem||s.signatures);break;
case 'mount':appendFileSync(root+'/actions','mount\\n');s.mounted=true;writeFileSync(path,JSON.stringify(s));break;
case 'mkfs.ext4':appendFileSync(root+'/actions','format\\n');break;
case 'install':appendFileSync(root+'/actions','create-directories\\n');break;
case 'readlink':try{out(realpathSync(a.at(-1)))}catch{process.exit(1)}break;
case 'find':if((s.holderProbeFails&&a[0].endsWith('/holders'))||(s.contentProbeFails&&a[0].endsWith('/mount')))process.exit(2);out(readdirSync(a[0]).at(0)||'');break;
default:throw new Error(cmd);
}
`;
    writeFileSync(join(root, "bin/dispatch.mjs"), dispatcher, { mode: 0o755 });
    for (const name of ["lsblk", "blockdev", "swapon", "findmnt", "mountpoint", "wipefs", "blkid", "mount", "mkfs.ext4", "install", "readlink", "find"]) symlinkSync("dispatch.mjs", join(root, "bin", name));
    prepare(root);
    const result = spawnSync("bash", ["-c", 'source "$1"; crew_is_block() { [[ -f "$1" ]]; }; crew_prepare_data "$2" vol-0123456789abcdef0 "$CREW_FIXTURE_ROOT/by-id" "$CREW_FIXTURE_ROOT/mount" "$CREW_FIXTURE_ROOT/sys"', "fixture", utility, mode], { encoding: "utf8", env: { ...process.env, CREW_FIXTURE_ROOT: root, PATH: `${root}/bin:${process.env.PATH}` } });
    const actions = existsSync(join(root, "actions")) ? readFileSync(join(root, "actions"), "utf8") : "";
    assert.equal(readFileSync(device, "utf8"), "untouched device fixture");
    return { ...result, actions };
  } finally { rmSync(root, { recursive: true, force: true }); }
}
test("initialization refuses identity, partition, holder, mount, swap, read-only and signed disks before mutation", () => {
  for (const state of [{ serial: "volWRONG" }, { types: "disk\npart" }, { mounted: true }, { targetMounted: true }, { swap: "DEVICE" }, { swap: "/missing-swap-device" }, { readOnly: "1" }, { signatures: "ext4" }, { signatures: "gpt" }, { probeFails: true }, { holderProbeFails: true }, { contentProbeFails: true }, { mountProbeFails: true }]) {
    const result = exercise("--initialize-new-volume", state);
    assert.notEqual(result.status, 0, JSON.stringify(state)); assert.equal(result.actions, "", result.stderr);
  }
  for (const prepare of [root => writeFileSync(join(root, "sys/device/holders/dm-0"), "holder"), root => writeFileSync(join(root, "mount/old.db"), "rootfs fallback"), root => { rmSync(join(root, "mount"), { recursive: true }); mkdirSync(join(root, "other")); symlinkSync(join(root, "other"), join(root, "mount")); }]) {
    const result = exercise("--initialize-new-volume", {}, prepare); assert.notEqual(result.status, 0); assert.equal(result.actions, "");
  }
});
test("check-only does not format, mount or create data directories", () => {
  const result = exercise("--check", { signatures: "ext4" }); assert.equal(result.status, 0, result.stderr); assert.equal(result.actions, "");
});
test("existing ext4 mount preserves ownership and rejects wrong source or filesystem", () => {
  const result = exercise("--mount-existing", { signatures: "ext4" }); assert.equal(result.status, 0, result.stderr); assert.equal(result.actions, "mount\n");
  const wrong = exercise("--mount-existing", { signatures: "ext4", wrongMount: true }); assert.notEqual(wrong.status, 0); assert.equal(wrong.actions, "mount\n");
  for (const state of [{ signatures: "xfs" }, { signatures: "ext4\ngpt" }, { signatures: "ext4", filesystem: "xfs" }]) {
    const invalid = exercise("--mount-existing", state); assert.notEqual(invalid.status, 0); assert.equal(invalid.actions, "");
  }
});
test("new data directories are created only after verifying the exact mounted filesystem", () => {
  const result = exercise("--initialize-new-volume"); assert.equal(result.status, 0, result.stderr); assert.equal(result.actions, "format\nmount\ncreate-directories\n");
  const wrong = exercise("--initialize-new-volume", { wrongMount: true }); assert.notEqual(wrong.status, 0); assert.equal(wrong.actions, "format\nmount\n");
  const wrongType = exercise("--initialize-new-volume", { mountType: "xfs" }); assert.notEqual(wrongType.status, 0); assert.equal(wrongType.actions, "format\nmount\n");
});
