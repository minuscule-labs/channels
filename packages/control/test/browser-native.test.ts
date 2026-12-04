import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, rm } from "node:fs/promises";
test("missing provisioned Chromium degrades lazily without blocking control imports", async t => {
  const root = await mkdtemp('/tmp/crew-missing-browser-'); t.after(() => rm(root, { recursive: true, force: true }));
  const module = new URL('../src/browser-sessions.js', import.meta.url).href;
  const result = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', `import assert from 'node:assert/strict';import {BrowserSessions} from ${JSON.stringify(module)};const host=new BrowserSessions(${JSON.stringify(root)});assert.equal(host.support().state,'unavailable');await assert.rejects(host.create({identityId:'h',workspaceId:'w',conversationId:'c'},async()=>{}),{status:409});await host.close();console.log('unavailable without startup failure');`], { env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: root }, timeout: 5000 });
  assert.match(result.stdout, /unavailable without startup failure/);
});
