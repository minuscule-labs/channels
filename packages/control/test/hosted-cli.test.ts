import assert from "node:assert/strict";
import test from "node:test";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {fileURLToPath} from "node:url";
const execute=promisify(execFile);
test("hosted CLI help is explicit foreground/dedicated mode and does not load installed Runtime modules",async()=>{
  const result=await execute(process.execPath,[fileURLToPath(new URL("../src/hosted-cli.js",import.meta.url)),"--help"],{env:{...process.env,MINU_RUNTIME_ROOT:"/not-an-installed-runtime"}});
  assert.match(result.stdout,/minu-crew-hosted/);assert.match(result.stdout,/--data-dir/);assert.match(result.stdout,/--origin/);assert.match(result.stdout,/--agent/);
  assert.match(result.stdout,/--host/);assert.match(result.stdout,/127\.0\.0\.1/);
  assert.doesNotMatch(result.stdout,/--service-mode|--restart|--install/);
});
test("hosted CLI rejects unapproved bind addresses before Runtime or data startup",async()=>{
  await assert.rejects(execute(process.execPath,[fileURLToPath(new URL("../src/hosted-cli.js",import.meta.url)),"--data-dir","/not-used","--origin","http://127.0.0.1:47415","--cwd","/not-used","--host","localhost"],{env:{...process.env,MINU_RUNTIME_ROOT:"/not-an-installed-runtime"}}),error=>{
    assert.match((error as Error&{stderr:string}).stderr,/must be 127\.0\.0\.1/);return true;
  });
});
