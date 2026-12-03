import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { TerminalSessions } from "../src/terminal-sessions.ts";
import { TerminalPersistence } from "../src/terminal-persistence.ts";
const scope = { identityId: "human", workspaceId: "workspace", conversationId: "conversation" };
test("missing tmux reports unavailable without preventing ordinary PTY startup", async t => {
  const root = await mkdtemp('/tmp/crew-no-tmux-'); const host = new TerminalSessions({ persistenceRoot: root, tmuxPath: '/nonexistent/tmux' });
  t.after(async () => { await host.close(); await rm(root, { recursive: true, force: true }); });
  assert.equal(host.support().persistence, false);
  assert.throws(() => host.create(scope, root, { cols: 80, rows: 24, persistent: true }), /unavailable/);
  assert.equal(host.create(scope, root, { cols: 80, rows: 24 }).state, 'running');
});

test("missing tmux cannot hide a saved persistent terminal from deletion guards", async t => {
  const root = await mkdtemp('/tmp/crew-no-tmux-deletion-');
  const id = 'terminal_00000000000000000000000000000002';
  await writeFile(join(root, `${id}.json`), JSON.stringify({ id, scope, cwd: root, createdAt: new Date().toISOString() }), { mode: 0o600 });
  const host = new TerminalSessions({ persistenceRoot: root, tmuxPath: '/nonexistent/tmux' });
  t.after(async () => { await host.close(); await rm(root, { recursive: true, force: true }); });
  assert.throws(() => host.fenceConversationDeletion([scope.conversationId]), /cannot be verified/);
  assert.throws(() => host.purgeConversations([scope.conversationId]), /cannot be verified/);
  const release = host.fenceConversationDeletion(['outside']); release();
});

test("working tmux version with an unreachable server retains recovery records until authoritative absence", async t => {
  const root = await mkdtemp('/tmp/crew-unknown-tmux-'), mode = join(root, 'server-mode'), binary = join(root, 'fixture-tmux');
  await writeFile(mode, 'unreachable');
  await writeFile(binary, `#!${process.execPath}\nconst fs=require('node:fs');if(process.argv.includes('-V')){console.log('tmux fixture');}else if(process.argv.includes('list-sessions')&&fs.readFileSync(${JSON.stringify(mode)},'utf8')==='respond'){console.log('unrelated_fixture');}else process.exitCode=1;\n`, { mode: 0o700 });
  const id = 'terminal_00000000000000000000000000000003', outside = 'terminal_00000000000000000000000000000004';
  for (const [sessionId, conversationId] of [[id, scope.conversationId], [outside, 'outside']]) await writeFile(join(root, `${sessionId}.json`), JSON.stringify({ id: sessionId, scope: { ...scope, conversationId }, cwd: root, createdAt: new Date().toISOString() }), { mode: 0o600 });
  const host = new TerminalSessions({ persistenceRoot: root, tmuxPath: binary });
  t.after(async () => { await host.close(); await rm(root, { recursive: true, force: true }); });
  const persistence = new TerminalPersistence(root, binary);
  assert.equal(persistence.available(), true);
  assert.equal(persistence.stop(id), false);
  assert.throws(() => host.fenceConversationDeletion([scope.conversationId]), /cannot be verified/);
  assert.throws(() => host.purgeConversations([scope.conversationId]), /cannot be verified/);
  assert.match(await readFile(join(root, `${id}.json`), 'utf8'), /conversation/);
  await writeFile(mode, 'respond');
  host.purgeConversations([scope.conversationId]);
  await assert.rejects(readFile(join(root, `${id}.json`)), { code: 'ENOENT' });
  assert.match(await readFile(join(root, `${outside}.json`), 'utf8'), /outside/);
});

test("descriptor overflow cannot hide a target beyond the restore prefix from deletion", async t => {
  const root = await mkdtemp('/tmp/crew-tmux-catalog-');
  for (let index = 0; index < 33; index++) {
    const id = `terminal_${index.toString(16).padStart(32, '0')}`;
    await writeFile(join(root, `${id}.json`), JSON.stringify({ id, scope: { ...scope, conversationId: index === 32 ? scope.conversationId : 'outside' }, cwd: root, createdAt: new Date().toISOString() }), { mode: 0o600 });
  }
  const host = new TerminalSessions({ persistenceRoot: root, tmuxPath: '/nonexistent/tmux' });
  t.after(async () => { await host.close(); await rm(root, { recursive: true, force: true }); });
  assert.throws(() => host.fenceConversationDeletion([scope.conversationId]), /catalog exceeds/);
  assert.throws(() => host.purgeConversations([scope.conversationId]), /catalog exceeds/);
  assert.ok(await readFile(join(root, 'terminal_00000000000000000000000000000020.json')));
});
