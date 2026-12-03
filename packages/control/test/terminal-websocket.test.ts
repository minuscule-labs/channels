import { createLocalWebServer } from "../src/local-web-server.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { WebSocket } from "ws";
import { TerminalSessions } from "../src/terminal-sessions.ts";
import { BrowserSessions } from "../src/browser-sessions.ts";
import { createLocalControlHttpServer, LocalControlService, LocalControlBrowserSessions } from "../src/server.ts";

async function fixture(t: test.TestContext) {
  const root = await mkdtemp('/tmp/crew-ws-'), terminals = new TerminalSessions(), browsers = new BrowserSessions(root);
  const scope = { identityId: 'human', workspaceId: 'workspace', conversationId: 'conversation' };
  const sessions = new LocalControlBrowserSessions({ browserUrl: 'http://127.0.0.1:5174', currentHumanIdentityId: 'human' });
  const service = new LocalControlService({ conversations: { async getConversation(id) { return { id, workspaceId: 'workspace', name: id, participants: [], rosterRevision: 0, createdAt: '' }; } }, bindings: { async listConversationBindings() { return []; } }, runtimes: {} });
  const host = { terminals, browsers, async resolveScope(id: string) { if (id !== scope.conversationId) throw new Error(); return { ...scope, cwd: root }; } };
  const server = await createLocalControlHttpServer({ service, port: 0, browserSessions: sessions, allowedOrigins: [sessions.browserOrigin], workSurfaces: host });
  t.after(async () => { await terminals.close(); await browsers.close(); await server.close(); await rm(root, { recursive: true, force: true }); });
  const launch = await fetch(sessions.issueLaunchUrl(server.endpoint), { redirect: 'manual' }); const cookie = launch.headers.get('set-cookie')!.split(';')[0]!;
  return { root, terminals, scope, server, cookie, sessions, host };
}

test("authenticated WebSocket shares PTY output/input, ACKs epochs, denies foreign origin and stale takeover", async t => {
  const { root, terminals, scope, server, cookie, sessions, host } = await fixture(t);
  const session = terminals.create(scope, root, { cols: 80, rows: 24 });
  await writeFile(`${root}/index.html`, '<html>Private gateway fixture</html>');
  const gateway = await createLocalWebServer({ port: 0, webDirectory: root, conversationsEndpoint: server.endpoint, controlEndpoint: server.endpoint, conversationsServiceToken: 'fixture-only', authenticateBrowser: cookie => sessions.authenticate(cookie) });
  t.after(() => gateway.close());
  const url = gateway.endpoint.replace('http:', 'ws:') + `/local/conversations/conversation/terminals/${session.id}/socket`;
  const denied = new WebSocket(url, { origin: 'http://evil.example', headers: { cookie } });
  await new Promise<void>(resolve => { denied.on('unexpected-response', (_req, response) => { assert.equal(response.statusCode, 403); response.resume(); denied.terminate(); resolve(); }); denied.on('error', () => {}); });
  for (const suffix of [`?epoch=${session.epoch}&after=999999`, '?unknown=1']) {
    const invalid = new WebSocket(url + suffix, { origin: sessions.browserOrigin, headers: { cookie, host: '127.0.0.1:5174' } }); invalid.on('error', () => {});
    await new Promise<void>((resolve, reject) => { invalid.on('open', () => reject(new Error('Invalid attachment unexpectedly upgraded'))); invalid.on('unexpected-response', (_req, response) => { assert.equal(response.statusCode, 403); response.resume(); invalid.terminate(); resolve(); }); });
  }
  const ws = new WebSocket(url, { origin: sessions.browserOrigin, headers: { cookie, host: '127.0.0.1:5174' } });
  let output = '', lease: any, gotEpoch = ''; let resolveReady!: () => void, resolveOutput!: () => void;
  const ready = new Promise<void>(r => { resolveReady = r; }); const printed = new Promise<void>(r => { resolveOutput = r; });
  ws.on('message', raw => { const event = JSON.parse(raw.toString());
    if (event.type === 'attached') { gotEpoch = event.session.epoch; assert.equal(gotEpoch, session.epoch); }
    if (event.type === 'lease') { lease = event.lease; resolveReady(); }
    if (event.type === 'output') { output += event.data; ws.send(JSON.stringify({ type: 'ack', epoch: event.epoch, sequence: event.sequence })); if (output.includes('__SAME_PTY__')) resolveOutput(); }
  });
  t.after(() => ws.terminate());
  await new Promise<void>(r => ws.once('open', r)); ws.send(JSON.stringify({ type: 'claim', takeover: true })); await ready;
  ws.send(JSON.stringify({ type: 'action', lease, input: { action: 'input', data: "printf '%s%s\\n' __SAME_ PTY__\n" } }));
  await Promise.race([printed, new Promise((_, reject) => setTimeout(() => reject(new Error('PTY output timed out')), 3000))]);
  assert.match(terminals.snapshot(scope, session.id).output, /__SAME_PTY__/);
  const control = terminals.control(scope, session.id); control.claim({ kind: 'human', id: 'human' }, true);
  const staleError = new Promise<void>(r => ws.on('message', raw => { if (JSON.parse(raw.toString()).type === 'error') r(); }));
  ws.send(JSON.stringify({ type: 'action', lease, input: { action: 'input', data: 'echo SHOULD_NOT_EXECUTE\n' } })); await staleError;
  assert.doesNotMatch(terminals.snapshot(scope, session.id).output, /SHOULD_NOT_EXECUTE/);
  const closed = new Promise<void>(r => ws.once('close', () => r()));
  host.resolveScope = async () => { throw new Error('Resource membership revoked'); };
  await closed; assert.equal(ws.readyState, WebSocket.CLOSED);
});

async function until(condition: () => boolean) { for (let n = 0; n < 200; n++) { if (condition()) return; await new Promise(r => setTimeout(r, 20)); } throw new Error("WebSocket condition timed out"); }
test("ACK credit pauses only the controlling attachment; stalled same-human observer cannot resume it", async t => {
  const { root, terminals, scope, server, cookie, sessions } = await fixture(t);
  const session = terminals.create(scope, root, { cols: 80, rows: 24 });
  let pauses = 0, resumes = 0;
  const original = terminals.pause.bind(terminals);
  terminals.pause = (s, id, paused) => { if (id === session.id) paused ? pauses++ : resumes++; original(s, id, paused); };
  const url = server.endpoint.replace('http:', 'ws:') + `/local/conversations/conversation/terminals/${session.id}/socket`;
  const controller = new WebSocket(url, { origin: sessions.browserOrigin, headers: { cookie } });
  let lease: any, latest = 0, epoch = '', autoAck = false, totalBytes = 0, text = '';
  controller.on('message', raw => { const event = JSON.parse(raw.toString());
    if (event.type === 'lease') lease = event.lease;
    if (event.type === 'output') { latest = event.sequence; epoch = event.epoch; totalBytes += Buffer.byteLength(event.data); text = (text + event.data).slice(-8192); if (autoAck) controller.send(JSON.stringify({ type: 'ack', sequence: latest, epoch })); }
  });
  controller.on('error', () => {}); t.after(() => controller.terminate());
  await new Promise<void>(r => controller.once('open', r)); controller.send(JSON.stringify({ type: 'claim', takeover: true })); await until(() => !!lease);
  const observer = new WebSocket(url, { origin: sessions.browserOrigin, headers: { cookie } }); observer.on('error', () => {}); t.after(() => observer.terminate()); await new Promise<void>(r => observer.once('open', r));
  controller.send(JSON.stringify({ type: 'action', lease, input: { action: 'input', data: 'yes FLOW\n' } }));
  await until(() => pauses > 0 && latest > 0);
  assert.ok(totalBytes <= 128 * 1024, 'only ACK-window bytes may be sent before rendering credit');
  const before = resumes; observer.close(); await new Promise(r => setTimeout(r, 80));
  assert.equal(resumes, before, 'a stalled same-human observer must not release controller pause');
  autoAck = true; controller.send(JSON.stringify({ type: 'ack', sequence: latest, epoch }));
  await until(() => resumes > before && totalBytes > 600000);
  controller.send(JSON.stringify({ type: 'action', lease, input: { action: 'input', data: '\u0003' } }));
  await new Promise(r => setTimeout(r, 100));
  controller.send(JSON.stringify({ type: 'action', lease, input: { action: 'input', data: "printf '%s%s\\n' FLOW_ STOPPED\n" } }));
  await until(() => text.includes('FLOW_STOPPED'));
  assert.ok(Buffer.byteLength(terminals.snapshot(scope, session.id).output) <= 256 * 1024);
  assert.equal(controller.readyState, WebSocket.OPEN);
});
