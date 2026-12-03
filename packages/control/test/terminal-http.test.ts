import assert from "node:assert/strict";
import { request } from "node:http";
import test, { type TestContext } from "node:test";
import { LocalConfigurationRequestError } from "../src/configuration.ts";
import { createLocalControlHttpServer, LocalControlBrowserSessions, LocalControlService } from "../src/server.ts";
import { TerminalSessions } from "../src/terminal-sessions.ts";

function control() {
  return new LocalControlService({
    conversations: { async getConversation(id) { return { id, workspaceId: "workspace-1", name: id, participants: [], rosterRevision: 0, createdAt: "2026-01-01T00:00:00.000Z" }; } },
    bindings: { async listConversationBindings() { return []; } },
    runtimes: {},
  });
}

async function authenticatedFixture(context: TestContext, sessionTtlMs?: number, checkScope: () => void = () => {}, executionAllowed: () => boolean = () => true) {
  const browserSessions = new LocalControlBrowserSessions({ browserUrl: "http://127.0.0.1:5174/", currentHumanIdentityId: "human-1", sessionTtlMs });
  const terminalSessions = new TerminalSessions();
  const server = await createLocalControlHttpServer({
    service: control(), port: 0, allowedOrigins: [browserSessions.browserOrigin], browserSessions, terminalSessions,
    async resolveTerminalScope(conversationId, identityId) {
      checkScope();
      if (identityId !== "human-1" || conversationId === "forbidden") throw new LocalConfigurationRequestError("Forbidden", 403, "forbidden");
      return { workspaceId: "workspace-1", conversationId, cwd: process.cwd(), executionAllowed: executionAllowed() };
    },
  });
  context.after(async () => { await terminalSessions.close(); await server.close(); });
  const launch = await fetch(browserSessions.issueLaunchUrl(server.endpoint), { redirect: "manual" });
  return { server, terminalSessions, browserSessions, cookie: launch.headers.get("set-cookie")!.split(";", 1)[0]!, origin: browserSessions.browserOrigin };
}

test("terminal HTTP requires browser authentication and authorized Conversation scope", async context => {
  const fixture = await authenticatedFixture(context);
  const base = `${fixture.server.endpoint}/local/conversations/conversation-1/terminals`;
  assert.equal((await fetch(base)).status, 401);
  assert.equal((await fetch(base, { headers: { cookie: fixture.cookie, origin: "http://evil.example" } })).status, 403);
  assert.equal((await fetch(`${fixture.server.endpoint}/local/conversations/forbidden/terminals`,
    { headers: { cookie: fixture.cookie, origin: fixture.origin } })).status, 403);

  const created = await fetch(base, { method: "POST", headers: { cookie: fixture.cookie, origin: fixture.origin, "content-type": "application/json" }, body: JSON.stringify({ cols: 80, rows: 24 }) });
  assert.equal(created.status, 201);
  const session = (await created.json() as { session: { id: string } }).session;
  const crossScope = await fetch(`${fixture.server.endpoint}/local/conversations/conversation-2/terminals/${session.id}/stop`,
    { method: "POST", headers: { cookie: fixture.cookie, origin: fixture.origin } });
  assert.equal(crossScope.status, 403);
  const crossStream = await fetch(`${fixture.server.endpoint}/local/conversations/conversation-2/terminals/${session.id}/events`, { headers: { cookie: fixture.cookie, origin: fixture.origin } });
  assert.equal(crossStream.status, 403);
  assert.match(crossStream.headers.get("content-type") ?? "", /application\/json/);
  assert.equal((await fetch(`${base}/${session.id}/events?after=9007199254740992`, { headers: { cookie: fixture.cookie } })).status, 400);
  assert.equal((await fetch(`${base}/${session.id}/events?after=0&after=1`, { headers: { cookie: fixture.cookie } })).status, 400);
  assert.equal((await fetch(`${base}/missing/events`, { headers: { cookie: fixture.cookie } })).status, 404);
  assert.equal((await fetch(`${base}/%FF/events`, { headers: { cookie: fixture.cookie } })).status, 400);
});

test("terminal HTTP streams PTY output, accepts input and resize, and reconnects from a cursor", async context => {
  const fixture = await authenticatedFixture(context);
  const headers = { cookie: fixture.cookie, origin: fixture.origin };
  const base = `${fixture.server.endpoint}/local/conversations/conversation-1/terminals`;
  const created = await fetch(base, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ cols: 80, rows: 24 }) });
  const session = (await created.json() as { session: { id: string } }).session;
  const sessionBase = `${base}/${session.id}`;
  const controller = new AbortController();
  const stream = await fetch(`${sessionBase}/events?after=0`, { headers, signal: controller.signal });
  assert.equal(stream.status, 200);
  assert.match(stream.headers.get("content-type") ?? "", /text\/event-stream/);
  assert.equal((await fetch(`${sessionBase}/resize`, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ cols: 100, rows: 30 }) })).status, 204);
  assert.equal((await fetch(`${sessionBase}/input`, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ data: "printf '%s%s\\n' __HTTP_ PTY__\n" }) })).status, 204);
  const reader = stream.body!.getReader();
  let text = "";
  while (!text.includes("__HTTP_PTY__")) {
    const next = await reader.read();
    if (next.done) break;
    text += new TextDecoder().decode(next.value);
  }
  controller.abort();
  assert.match(text, /event: output/);
  assert.match(text, /__HTTP_PTY__/);
  const sequence = [...text.matchAll(/id: (\d+)/g)].at(-1)?.[1];
  assert.ok(sequence);
  const replay = await fetch(`${sessionBase}/events?after=0`, { headers: { ...headers, "last-event-id": sequence } });
  const replayReader = replay.body!.getReader();
  const replayChunk = new TextDecoder().decode((await replayReader.read()).value);
  await replayReader.cancel();
  assert.match(replayChunk, /event: attached/);
  assert.ok([...replayChunk.matchAll(/id: (\d+)/g)].every(match => Number(match[1]) > Number(sequence)), "EventSource reconnect cursor takes precedence over initial query");
  assert.equal((await fetch(`${sessionBase}/stop`, { method: "POST", headers })).status, 200);
});


test("terminal stream stops releasing output after its browser session expires", async context => {
  const fixture = await authenticatedFixture(context, 1_000);
  const headers = { cookie: fixture.cookie, origin: fixture.origin };
  const base = `${fixture.server.endpoint}/local/conversations/conversation-1/terminals`;
  const created = await fetch(base, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: "{}" });
  assert.equal(created.status, 201);
  const session = (await created.json() as { session: { id: string } }).session;
  const stream = await fetch(`${base}/${session.id}/events`, { headers, signal: AbortSignal.timeout(18_000) });
  assert.equal(stream.status, 200);
  const reader = stream.body!.getReader();
  await new Promise(resolve => setTimeout(resolve, 1_050));
  // A private adapter output after expiry must close the stream without release.
  fixture.terminalSessions.input({ identityId: "human-1", workspaceId: "workspace-1", conversationId: "conversation-1" }, session.id,
    "printf '%s%s\\n' __EXPIRED_ PRIVATE__\n");
  let received = "";
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      received += new TextDecoder().decode(next.value);
    }
  } catch (error) {
    assert.notEqual((error as Error).name, "TimeoutError", "server must close expired streams");
  }
  assert.doesNotMatch(received, /__EXPIRED_PRIVATE__/);
  assert.equal((await fetch(base, { headers })).status, 401);
});


test("terminal create rechecks permission after body admission and validates bounded requests", async context => {
  let calls = 0;
  const fixture = await authenticatedFixture(context, undefined, () => {
    if (++calls === 2) throw new LocalConfigurationRequestError("Permission changed", 403, "forbidden");
  });
  const base = `${fixture.server.endpoint}/local/conversations/conversation-1/terminals`;
  const headers = { cookie: fixture.cookie, origin: fixture.origin, "content-type": "application/json" };
  const post = (body: string) => fetch(base, { method: "POST", headers, body });
  assert.equal((await post("{}")).status, 403);
  assert.deepEqual(fixture.terminalSessions.list({ identityId: "human-1", workspaceId: "workspace-1", conversationId: "conversation-1" }), []);
  assert.equal((await post('{"cols":0}')).status, 400);
  assert.equal((await post("[]")).status, 400);
  assert.equal((await post(JSON.stringify({ extra: "x".repeat(128 * 1024) }))).status, 413);
  assert.equal((await fetch(base, { method: "POST", headers: { ...headers, "content-type": "text/plain" }, body: "{}" })).status, 400);
  const hostileHost = await new Promise<number | undefined>((resolve, reject) => {
    const outgoing = request(base, { headers: { ...headers, host: "evil.example" } }, response => {
      response.resume(); resolve(response.statusCode);
    });
    outgoing.on("error", reject); outgoing.end();
  });
  assert.equal(hostileHost, 403);
});


test("accepted deletion blocks terminal creation and input but preserves explicit Stop", async context => {
  let execution = true;
  const f = await authenticatedFixture(context, undefined, undefined, () => execution);
  const base = `${f.server.endpoint}/local/conversations/conversation-1/terminals`;
  const headers = { cookie: f.cookie, origin: f.origin, "content-type": "application/json" };
  const created = await fetch(base, { method: "POST", headers, body: JSON.stringify({ cols: 80, rows: 24 }) });
  assert.equal(created.status, 201);
  const { session } = await created.json() as { session: { id: string } };
  execution = false;
  assert.equal((await fetch(base, { headers })).status, 200);
  assert.equal((await fetch(base, { method: "POST", headers, body: "{}" })).status, 409);
  assert.equal((await fetch(`${base}/${session.id}/input`, { method: "POST", headers, body: JSON.stringify({ data: "echo must-not-run\n" }) })).status, 409);
  assert.equal((await fetch(`${base}/${session.id}/stop`, { method: "POST", headers })).status, 200);
});
