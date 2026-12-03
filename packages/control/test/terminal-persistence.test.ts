import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { TerminalSessions } from "../src/terminal-sessions.ts";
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
  assert.throws(() => host.fenceConversationDeletion([scope.conversationId]), /Restore tmux/);
  assert.throws(() => host.purgeConversations([scope.conversationId]), /Restore tmux/);
  const release = host.fenceConversationDeletion(['outside']); release();
});
