import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rm, stat, readdir } from "node:fs/promises";
import { join } from "node:path";
import { ConversationClient } from "@minu/channels-core";
import { createLocalProductApp } from "../src/local.ts";
import { chromium, type Browser } from "playwright-core";
import { BrowserSessions } from "../src/browser-sessions.ts";
import { browserAdapter } from "../src/browser-native.ts";
const scope = { identityId: "owner", workspaceId: "workspace", conversationId: "conversation" };
const auth = `Basic ${Buffer.from('fixture:password').toString('base64')}`;

test("product deletion requires browser Close and purges its private profile through the daemon", async t => {
  const root = await mkdtemp('/tmp/crew-browser-product-deletion-');
  const app = await createLocalProductApp({ dataDirectory: join(root, 'data'), workspaceRoot: root,
    conversationsPort: 0, controlPort: 0, webUrl: 'http://127.0.0.1:5199/', runtimeAdapter: 'fake', runtime: { async status() { return 'offline'; } } });
  t.after(async () => { await app.close(); await rm(root, { recursive: true, force: true }); });
  const client = new ConversationClient(app.conversationsEndpoint, { serviceToken: app.conversationsServiceToken });
  const workspace = (await client.listWorkspaces())[0]!;
  const conversation = (await client.listWorkspaceConversations(workspace.id))[0]!;
  const launch = new URL(app.issueBrowserLaunchUrl()); launch.host = new URL(app.controlEndpoint).host;
  const boot = await fetch(launch, { redirect: 'manual' });
  const cookie = boot.headers.get('set-cookie')!.split(';', 1)[0]!;
  const headers = { cookie, origin: 'http://127.0.0.1:5199', 'content-type': 'application/json' };
  const base = `${app.controlEndpoint}/local/conversations/${conversation.id}`;
  const call = (body: unknown) => fetch(`${base}/browsers`, { method: 'POST', headers, body: JSON.stringify(body) });
  const created = await call({ operation: 'create' }); assert.equal(created.status, 200);
  const { session } = await created.json() as { session: { id: string } };
  const remove = () => fetch(base, { method: 'DELETE', headers, body: JSON.stringify({ confirmedName: conversation.name }) });
  const rejected = await remove(); assert.equal(rejected.status, 409);
  assert.match((await rejected.json() as { error: string }).error, /Close this Conversation's browser pages/);
  assert.equal((await client.getConversationLifecycle(conversation.id)).state, 'active');
  const claimed = await call({ operation: 'claim', sessionId: session.id, takeover: true }); assert.equal(claimed.status, 200);
  const { lease } = await claimed.json() as { lease: unknown };
  assert.equal((await call({ operation: 'action', sessionId: session.id, lease, input: { action: 'close' } })).status, 200);
  assert.equal((await remove()).status, 200);
  await assert.rejects(client.getConversation(conversation.id), { status: 410 });
  assert.deepEqual(await readdir(join(root, 'data', 'work-surfaces', 'browser-profiles')), []);
});

test("real managed profile isolates primed native HTTP auth/cookies/storage; frame-denying page is shared and profile persists", async t => {
  const root = await mkdtemp('/tmp/crew-browser-'); let manager = new BrowserSessions(root);
  const site = createServer((req, res) => {
    if (req.url === '/prime' && req.headers.authorization !== auth) { res.writeHead(401, { 'www-authenticate': 'Basic realm="managed-fixture"' }); res.end(); return; }
    res.setHeader('content-security-policy', "frame-ancestors 'none'");
    res.setHeader('content-type', 'text/html');
    res.end(`<h1>Shared page</h1><label>Value<input style="position:absolute;left:20px;top:20px" aria-label="Value"></label><button style="position:absolute;left:20px;top:80px" onclick="document.querySelector('h1').textContent=document.querySelector('input').value">Apply</button><pre id="headers">${JSON.stringify({ cookie: req.headers.cookie ?? '', authorization: req.headers.authorization ?? '', referer: req.headers.referer ?? '' })}</pre><script>document.body.dataset.storage=localStorage.getItem('ambient')||'absent';document.body.dataset.profile=localStorage.getItem('profile')||'absent';localStorage.setItem('profile','managed');document.cookie='managed=1;SameSite=Lax;Max-Age=3600';document.body.insertAdjacentHTML('beforeend','<output>ambient='+document.body.dataset.storage+';profile='+document.body.dataset.profile+'</output>');</script>`);
  });
  await new Promise<void>(r => site.listen(0, '127.0.0.1', r)); const address = site.address() as { port: number }; const url = `http://127.0.0.1:${address.port}`;
  let ambient: Browser | undefined;
  t.after(async () => { await manager.close(); await ambient?.close(); await new Promise<void>(r => site.close(() => r())); await rm(root, { recursive: true, force: true }); });
  ambient = await chromium.launch({ headless: true, chromiumSandbox: true }); const ordinary = await ambient.newPage();
  await ordinary.goto(url);
  await ordinary.evaluate(async () => { localStorage.setItem('ambient', 'personal'); document.cookie = 'personal=1'; await new Promise<void>((resolve, reject) => { const xhr = new XMLHttpRequest(); xhr.open('GET', '/prime', true, 'fixture', 'password'); xhr.onload = () => resolve(); xhr.onerror = () => reject(new Error('fixture auth failed')); xhr.send(); }); });
  await ordinary.reload();
  assert.equal(JSON.parse(await ordinary.locator('#headers').innerText()).authorization, auth);
  assert.match(JSON.parse(await ordinary.locator('#headers').innerText()).cookie, /personal=1/);
  const session = await manager.create(scope, async () => {});
  await assert.rejects(manager.state({ ...scope, conversationId: 'other' }, session.id));
  await manager.act(scope, session.id, { action: 'navigate', url });
  const snapshot = await manager.snapshot(scope, session.id);
  assert.match(snapshot.text, /Shared page/); assert.match(snapshot.text, /"cookie":"","authorization":"","referer":""/);
  assert.ok(snapshot.jpeg.length > 1000); assert.match(snapshot.text, /ambient=absent/);
  const frameEpoch = snapshot.session.inputEpoch;
  for (const input of [{ action: 'click', x: 70, y: 30 }, { action: 'paste', text: 'Agent on same page' }, { action: 'click', x: 35, y: 90 }] as const) await manager.act(scope, session.id, { ...input, frameEpoch });
  await assert.rejects(manager.act(scope, session.id, { action: 'fill', label: 'Value', text: 'LATE' } as never), /Unsupported/);
  await assert.rejects(manager.act(scope, session.id, { action: 'paste', text: 'STALE', frameEpoch: frameEpoch - 1 }), /stale/);
  await assert.rejects(manager.act(scope, session.id, { action: 'key', key: 'Meta+V', frameEpoch }), /clipboard/);
  await assert.rejects(manager.act(scope, session.id, { action: 'key', key: 'Control+O', frameEpoch }), /chrome shortcuts/);
  await assert.rejects(manager.act(scope, session.id, { action: 'navigate', url: 'file:///tmp/fixture' }), /HTTP/);
  assert.match((await manager.snapshot(scope, session.id)).text, /Agent on same page/);
  assert.equal((await manager.state(scope, session.id)).id, session.id);
  await manager.act(scope, session.id, { action: 'navigate', url: url + '/next' });
  assert.equal((await manager.state(scope, session.id)).canGoBack, true);
  await manager.act(scope, session.id, { action: 'back' }); assert.equal((await manager.state(scope, session.id)).url, url + '/');
  await manager.act(scope, session.id, { action: 'forward' }); assert.equal((await manager.state(scope, session.id)).url, url + '/next');
  await manager.act(scope, session.id, { action: 'reload' });
  await manager.act(scope, session.id, { action: 'viewport', width: 640, height: 720 });
  await assert.rejects(manager.act(scope, session.id, { action: 'click', x: 80, y: 35, frameEpoch }), /stale/);
  await manager.close(); manager = new BrowserSessions(root);
  const recovered = await manager.create(scope, async () => {}); await manager.act(scope, recovered.id, { action: 'navigate', url });
  const persisted = await manager.snapshot(scope, recovered.id); assert.match(persisted.text, /managed=1/); assert.match(persisted.text, /profile=managed/);
  // A different Conversation gets a different persistent profile and no prior cookie.
  const otherScope = { ...scope, conversationId: 'other' };
  const other = await manager.create(otherScope, async () => {}); await manager.act(otherScope, other.id, { action: 'navigate', url });
  assert.match((await manager.snapshot(otherScope, other.id)).text, /"cookie":"","authorization":""/);
  assert.equal(browserAdapter().state, 'available');
  await manager.close(); manager = new BrowserSessions(root);
  // Repeated normal close/open across more than the context cap must reclaim slots.
  for (let n = 0; n < 9; n++) {
    const repeated = { ...scope, conversationId: `repeated-${n}` };
    const opened = await manager.create(repeated, async () => {});
    await manager.act(repeated, opened.id, { action: 'close' });
  }
});
