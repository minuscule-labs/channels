import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { TerminalSessions } from "../src/terminal-sessions.ts";
const scope = { identityId: "human", workspaceId: "workspace", conversationId: "conversation" };
test("missing tmux reports unavailable without preventing ordinary PTY startup", async t => {
  const root = await mkdtemp('/tmp/crew-no-tmux-'); const host = new TerminalSessions({ persistenceRoot: root, tmuxPath: '/nonexistent/tmux' });
  t.after(async () => { await host.close(); await rm(root, { recursive: true, force: true }); });
  assert.equal(host.support().persistence, false);
  assert.throws(() => host.create(scope, root, { cols: 80, rows: 24, persistent: true }), /unavailable/);
  assert.equal(host.create(scope, root, { cols: 80, rows: 24 }).state, 'running');
});
