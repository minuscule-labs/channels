import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, realpathSync, symlinkSync, chmodSync, rmSync, lstatSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { prepareContext, verifyContext } from "../prepare.mjs";
import { validateData, validateSelectedState, containerConfig } from "../data.mjs";
import { privateOutput, supervise } from "../entrypoint.mjs";
import { operatorArguments, setupLinkForStatus } from "../operator.mjs";

const temporary = () => mkdtempSync(join(realpathSync(tmpdir()), "crew-docker-"));
function put(path, text) { mkdirSync(join(path, ".."), { recursive: true }); writeFileSync(path, text); }
function git(root, ...args) { return execFileSync("git", ["-c", "commit.gpgsign=false", "-c", "user.name=Docker fixture", "-c", "user.email=fixture@example.invalid", "-C", root, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim(); }
test("Runtime preparation archives only the pin, preserves dirty work and detects stale or changed input", () => {
  const root = temporary();
  try {
    const repository = join(root, "runtime"), project = join(root, "crew"); mkdirSync(repository); mkdirSync(project); git(repository, "init");
    put(join(repository, "packages/core/src/index.ts"), "export const pinned = true;\n");
    put(join(repository, ".env"), "literal fixture, never an actual credential"); put(join(repository, ".npmrc"), "fixture"); put(join(repository, "credentials.json"), "{}");
    git(repository, "add", "."); git(repository, "commit", "-m", "pinned fixture"); const commit = git(repository, "rev-parse", "HEAD");
    writeFileSync(join(project, "runtime-source.json"), JSON.stringify({ commit }));
    writeFileSync(join(repository, "packages/core/src/index.ts"), "dirty work must remain here\n");
    const result = prepareContext(repository, project); assert.equal(result.commit, commit);
    const context = join(project, ".docker-context/runtime");
    assert.equal(readFileSync(join(context, "packages/core/src/index.ts"), "utf8"), "export const pinned = true;\n");
    assert.equal(readFileSync(join(repository, "packages/core/src/index.ts"), "utf8"), "dirty work must remain here\n");
    assert.equal(readdirSync(context).includes(".env"), false); assert.equal(readdirSync(context).includes(".npmrc"), false); assert.equal(readdirSync(context).includes("credentials.json"), false);
    assert.equal(verifyContext(project).commit, commit);
    writeFileSync(join(context, "packages/core/src/index.ts"), "tampered"); assert.throws(() => verifyContext(project), /changed/);
    writeFileSync(join(project, "runtime-source.json"), JSON.stringify({ commit: "f".repeat(40) })); assert.throws(() => verifyContext(project), /exact current Runtime/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
function dataFixture() {
  const root = temporary(), uid = process.getuid(), gid = process.getgid();
  for (const path of [root, ...["state", "home", "projects", "projects/workspace", "logs", "backups"].map(name => join(root, name))]) { mkdirSync(path, { recursive: true, mode: 0o700 }); chmodSync(path, 0o700); }
  writeFileSync(join(root, ".crew-volume.json"), JSON.stringify({ kind: "minucrew-docker-preview", version: 1, uid, gid }), { mode: 0o600 });
  const options = { root, uid, gid, processUid: uid, processGid: gid, mountInfo: `2 1 0:1 / ${root} rw - ext4 fixture rw\n` };
  return { root, uid, gid, options };
}
test("volume guard requires a real private owned mount before any state creation", () => {
  const { root, options, uid } = dataFixture();
  try {
    assert.equal(validateData(options), root);
    assert.throws(() => validateData({ ...options, mountInfo: "" }), /mount/);
    assert.throws(() => validateData({ ...options, mountInfo: options.mountInfo.replace(" rw ", " ro ") }), /mount/);
    assert.throws(() => validateData({ ...options, uid: uid + 1, processUid: uid + 1 }), /owned/);
    assert.deepEqual(readdirSync(join(root, "state")), []);
    chmodSync(join(root, "home"), 0o755); assert.throws(() => validateData(options), /private/); chmodSync(join(root, "home"), 0o700);
    rmSync(join(root, "home"), { recursive: true }); symlinkSync(join(root, "logs"), join(root, "home")); assert.throws(() => validateData(options));
  } finally { rmSync(root, { recursive: true, force: true }); }
});
test("configuration and operator restore targets stay bounded; consumed setup never reads retained proofs", () => {
  const { root, uid, gid } = dataFixture();
  try {
    const config = containerConfig({}, root); validateSelectedState(config, uid, gid);
    assert.deepEqual(config.agents, []);
    assert.deepEqual(containerConfig({ CREW_AGENTS: '["builder=pi"]' }, root).agents, ["builder=pi"]);
    for (const env of [{ CREW_ORIGIN: "http://foreign.example" }, { CREW_ORIGIN: "http://localhost:0" }, { CREW_PROJECT: "../home" }, { CREW_STATE: "../state" }, { CREW_AGENTS: '["same=codex","same=pi"]' }]) assert.throws(() => containerConfig(env, root));
    const restore = operatorArguments(["restore", "--name", "snapshot", "--target", "recovered"], config, root);
    assert.ok(restore.cli.includes(join(root, "state-restored-recovered"))); assert.equal(restore.restoredState, "state-restored-recovered");
    assert.throws(() => operatorArguments(["restore", "--name", "../other", "--target", "recovered"], config, root));
    assert.throws(() => operatorArguments(["exec", "sh"], config, root));
    let read = false; assert.throws(() => setupLinkForStatus({ setupRequired: false }, () => { read = true; return "old proof"; }, config.origin)); assert.equal(read, false);
    const link = `${config.origin}/team/setup#setup=fixture`;
    assert.equal(setupLinkForStatus({ setupRequired: true }, () => `First owner setup (one-time operator link): ${link}\n`, config.origin), link);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
test("private logs stay bounded and final pipe output drains after process exit before close", () => {
  const { root } = dataFixture();
  try {
    const log = privateOutput(root); log.write(Buffer.alloc(6 * 1024 * 1024, 120)); log.close();
    assert.ok(lstatSync(join(root, "logs/application.log.1")).size <= 5 * 1024 * 1024);
    assert.ok(lstatSync(join(root, "logs/application.log")).size <= 5 * 1024 * 1024);
    assert.equal(lstatSync(join(root, "logs/application.log")).mode & 0o777, 0o600);
    const child = new EventEmitter(), signals = new EventEmitter(), recorded = [], exits = [], kills = []; let closed = false;
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.kill = signal => kills.push(signal);
    supervise(child, { write: chunk => { assert.equal(closed, false); recorded.push(String(chunk)); }, close: () => { assert.equal(closed, false); closed = true; } }, { signals, diagnostic: () => {}, setExit: code => exits.push(code) });
    child.emit("exit", 0, null); child.stdout.emit("data", Buffer.from("last private output")); assert.equal(closed, false);
    signals.emit("SIGTERM"); child.emit("close", 0, null);
    assert.deepEqual(recorded, ["last private output"]); assert.deepEqual(exits, [0]); assert.deepEqual(kills, ["SIGTERM"]); assert.equal(closed, true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
