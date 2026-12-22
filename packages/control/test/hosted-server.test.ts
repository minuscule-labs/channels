import assert from "node:assert/strict";
import test from "node:test";
import { request } from "node:http";
import { randomUUID } from "node:crypto";
import { ConversationService } from "@minu/channels-core";
import { createHostedServer, hostedBindAddress } from "../src/hosted-server.ts";
import { deferred, hostedFixture, png } from "./hosted-http-fixture.ts";

const json = async <T = any>(response: Response): Promise<T> => { assert.ok(response.ok, `${response.status}: ${await response.clone().text()}`); return response.json() as Promise<T>; };

test("explicit network binding preserves closed hosted ingress and loopback default",async t=>{
  assert.equal(hostedBindAddress(),"127.0.0.1");assert.throws(()=>hostedBindAddress("localhost"));assert.throws(()=>hostedBindAddress("::"));
  const f=await hostedFixture(t);
  const server=await createHostedServer({auth:f.auth,membership:f.membership,origin:f.origin,service:f.service,webDirectory:f.webDirectory,host:"0.0.0.0"});t.after(()=>server.close());
  const headers={host:new URL(f.origin).host};
  const call=(path:string,method="GET",extra:Record<string,string>={})=>new Promise<number>((resolve,reject)=>{const call=request(server.endpoint+path,{method,headers:{...headers,...extra}},response=>{response.resume();resolve(response.statusCode!);});call.once("error",reject);call.end(method==="POST"?"{}":undefined);});
  assert.equal(await call("/api/crew/workspaces"),401);
  assert.equal(await call("/workspaces"),404);
  assert.equal(await call("/team/api/sign-in","POST",{origin:"https://foreign.invalid","content-type":"application/json"}),403);
  assert.equal(await call("/team/api/status","GET",{host:"foreign.invalid"}),403);
});

test("hosted search preserves current conversation sorting and rejects unsupported sort input", async t => {
  const f = await hostedFixture(t), workspaceId = f.owner.value.workspace.id;
  for (const name of ["Zulu group", "Alpha group"]) {
    const conversation = await f.service.createConversation({ workspaceId, name, actorIdentityId: f.ownerId, participantIds: [f.ownerId, f.coworkerId] });
    await f.service.createMessage(conversation.id, { participantId: f.ownerId, body: "groupedsortcontract", to: [] }, randomUUID());
  }
  const path = `/api/crew/workspaces/${workspaceId}/messages/search?q=groupedsortcontract`;
  const grouped = await json(await f.call(`${path}&sort=conversation`, undefined, f.coworkerHeaders));
  assert.deepEqual(grouped.items.map((item: { conversationName: string }) => item.conversationName), ["Alpha group", "Zulu group"]);
  assert.equal((await f.call(`${path}&sort=unsupported`)).status, 400);
  assert.equal((await f.call(`${path}&sort=newest&sort=conversation`)).status, 400);
});

test("hosted routes compose real sessions, server authors, idempotency, search, threads and image access", async t => {
  const f = await hostedFixture(t), workspace = f.owner.value.workspace.id;
  assert.equal((await f.call("/team/setup")).status, 200);
  assert.equal((await f.call("/assets/team.js")).status, 200);
  assert.equal((await json(await f.call("/api/crew/workspaces"))).workspaces[0].id, workspace);
  assert.equal((await json(await f.call(`/api/crew/workspaces/${workspace}/conversations`))).conversations[0].id, f.conversation.id);
  const first = (await json(await f.send("First searchable body"))).message;
  const key = randomUUID(), a = (await json(await f.send("Coworker body", f.coworkerHeaders, key))).message;
  const replay = (await json(await f.send("Coworker body", f.coworkerHeaders, key))).message;
  assert.equal(a.id, replay.id); assert.equal(a.participantId, f.coworkerId); assert.equal(first.participantId, f.ownerId);
  assert.equal((await f.send("Changed body", f.coworkerHeaders, key)).status, 409);
  assert.equal((await json(await f.call(`${f.api}/messages?limit=1`))).messages.length, 1);
  assert.equal((await json(await f.call(`${f.api}`))).conversation.id, f.conversation.id);
  assert.equal((await json(await f.call(`/api/crew/workspaces/${workspace}/messages/search?q=searchable`))).items[0].id, first.id);
  const thread = (await json(await f.call(`${f.api}/threads`, { rootMessageId: first.id }))).thread;
  assert.equal(thread.thread.parentConversationId, f.conversation.id);
  assert.equal((await json(await f.call(`${f.api}/threads`))).threads[0].id, thread.id);
  assert.equal((await json(await f.call(`${f.api}/read`, { sequence: first.sequence }))).sequence, first.sequence);
  const made = await json(await f.call(`/api/crew/workspaces/${workspace}/conversations`, { id: f.newId(), name: "New", participantIds: [f.ownerId] }));
  assert.equal(made.conversation.name, "New");
  assert.equal((await f.call(`/api/crew/workspaces/${workspace}/conversations`, { id: f.newId(), participantIds: [f.coworkerId] }, f.coworkerHeaders)).status, 403);
  const uploaded = await fetch(f.origin + `${f.api}/attachments?filename=tiny.png`, { method: "POST", headers: { ...f.ownerHeaders, "content-type": "image/png" }, body: png });
  const attachment = (await json(uploaded)).attachment;
  assert.equal((await f.call(`${f.api}/attachments/${attachment.id}/content`, undefined, f.coworkerHeaders)).status, 404);
  const read = await f.call(`${f.api}/attachments/${attachment.id}/content`); assert.equal(read.headers.get("cache-control"), "no-store");
  assert.deepEqual(Buffer.from(await read.arrayBuffer()), png);
  await json(await f.call(`${f.api}/messages`, { body: "Image", attachmentIds: [attachment.id], to: [] }, { ...f.ownerHeaders, "idempotency-key": randomUUID() }));
  assert.equal((await f.call(`${f.api}/attachments/${attachment.id}/content`, undefined, f.coworkerHeaders)).status, 200);
});

test("closed hosted ingress denies scope spoofing, foreign resources and privileged or malformed routes", async t => {
  const f = await hostedFixture(t);
  const foreign = await f.service.createWorkspace({ slug: "foreign", name: "Foreign" });
  assert.equal((await f.call(`/api/crew/workspaces/${foreign.id}/conversations`)).status, 403);
  for (const headers of ([{ authorization: "Bearer internal-service-token" }, { cookie: "local-launch-session" }, { ...f.ownerHeaders, "x-minu-team-account": f.coworker.value.session.principal.accountId }] as Array<Record<string, string>>)) {
    assert.equal((await f.call(f.api, undefined, headers)).status, 401);
  }
  assert.equal((await f.call(`${f.api}/messages`, { body: "Spoof", participantId: f.coworkerId }, { ...f.ownerHeaders, "idempotency-key": randomUUID() })).status, 400);
  assert.equal((await f.call(`${f.api}/messages`, { body: "No key" })).status, 400);
  assert.equal((await f.call(`${f.api}/messages?limit=101`)).status, 400);
  assert.equal((await f.call(`${f.api}/messages?limit=1&limit=2`)).status, 400);
  assert.equal((await f.call(`${f.api}/events?cursor=ignored`)).status, 400);
  for (const path of ["/local/session/bootstrap", "/workspaces", "/api/agent", "/team/auth-internal/get-session", `${f.api}/settings`, `${f.api}/agents/start-all`]) assert.equal((await f.call(path)).status, 404, path);
  for(const suffix of["agent-context","agent-context-authorize","agent-collaboration"]){
    for(const prefix of["/internal","/api/crew/internal"]){
      assert.equal((await f.call(`${prefix}/workspaces/${f.owner.value.workspace.id}/${suffix}`,{agentIdentityId:f.ownerId,input:{operation:"messages"}})).status,404);
    }
  }
  assert.equal((await f.send("Cross origin", { ...f.ownerHeaders, origin: "https://evil.example" })).status, 403);
  const hostile = request(f.origin + f.api, { headers: { ...f.ownerHeaders, host: "evil.example" } });
  const deniedHost = new Promise<number>((resolve, reject) => { hostile.on("response", response => { response.resume(); resolve(response.statusCode!); }); hostile.on("error", reject); });
  hostile.end(); assert.equal(await deniedHost, 403);
  assert.equal((await f.call(`/api/crew/workspaces/${foreign.id}/conversations`, { participants: [], name: "legacy" })).status, 403);
  await assert.rejects(createHostedServer({ ...f, origin: f.origin, service: new ConversationService(), webDirectory: f.webDirectory }), /composition mismatch/);
  await assert.rejects(createHostedServer({ ...f, origin: f.origin, service: f.service, webDirectory: f.webDirectory, host: "localhost" as never }), /Hosted host/);
});

test("authority loss during request-body I/O and queued message admission prevents persistence", async t => {
  const f = await hostedFixture(t), entered = deferred(), resume = deferred();
  const blocker = f.service.withConversationMessageAdmission(f.conversation.id, async () => { entered.release(); await resume.promise; });
  await entered.promise;
  const queued = deferred(), gate = f.service.withConversationMessageAdmission.bind(f.service);
  f.service.withConversationMessageAdmission = async <T>(id: string, operation: () => Promise<T>) => { queued.release(); return gate(id, operation); };
  const pending = f.send("Queued revoked body", f.coworkerHeaders);
  await queued.promise;
  await f.membership.remove(new Headers(f.ownerHeaders), f.owner.value.workspace.id, f.coworkerId);
  resume.release(); await blocker;
  assert.equal((await pending).status, 403);
  assert.equal((await f.service.listMessages(f.conversation.id)).length, 0);

  const bodyStarted = deferred();
  const authenticate = f.auth.resolver.authenticate.bind(f.auth.resolver); let seen = 0;
  const target = new URL(f.origin + `${f.api}/messages`);
  const raw = request(target, { method: "POST", headers: { ...f.ownerHeaders, "idempotency-key": randomUUID() } });
  const result = new Promise<number>((resolve, reject) => { raw.on("response", response => { response.resume(); resolve(response.statusCode!); }); raw.on("error", reject); });
  f.auth.resolver.authenticate = async headers => { const value = await authenticate(headers); if (++seen === 6) bodyStarted.release(); return value; };
  raw.write('{"body":"Blocked body","to":'); await bodyStarted.promise; await new Promise<void>(resolve => setImmediate(resolve));
  await f.auth.signOut(new Headers(f.ownerHeaders)); raw.end('[]}');
  assert.equal(await result, 401);
  assert.equal((await f.service.listMessages(f.conversation.id)).length, 0);
});

test("private query, team metadata and image outputs revalidate after blocked I/O", async t => {
  for (const kind of ["search", "team", "image"] as const) {
    const f = await hostedFixture(t), entered = deferred(), resume = deferred();
    await json(await f.send("Private searchable body"));
    let path: string;
    if (kind === "search") {
      const search = f.service.searchMessages.bind(f.service);
      f.service.searchMessages = async (...args) => { const result = await search(...args); entered.release(); await resume.promise; return result; };
      path = `/api/crew/workspaces/${f.owner.value.workspace.id}/messages/search?q=Private`;
    } else if (kind === "team") {
      const members = f.membership.members.bind(f.membership);
      f.membership.members = async (...args) => { const result = await members(...args); entered.release(); await resume.promise; return result; };
      path = `/team/api/workspaces/${f.owner.value.workspace.id}/members`;
    } else {
      const attachment = await f.service.uploadAttachment(f.conversation.id, f.coworkerId, "tiny.png", "image/png", png);
      const get = f.images.get.bind(f.images);
      f.images.get = async id => { const bytes = await get(id); entered.release(); await resume.promise; return bytes; };
      path = `${f.api}/attachments/${attachment.id}/content`;
    }
    const pending = f.call(path, undefined, f.coworkerHeaders); await entered.promise;
    await f.membership.remove(new Headers(f.ownerHeaders), f.owner.value.workspace.id, f.coworkerId);
    resume.release(); const response = await pending;
    assert.equal(response.status, 403, kind); assert.ok(!(await response.text()).includes("Private searchable body"));
  }
});

test("revocation during image content persistence cleans rejected bytes and keeps auth denial", async t => {
  const f = await hostedFixture(t), entered = deferred(), resume = deferred();
  let objectId = ""; const put = f.images.put.bind(f.images);
  f.images.put = async (id, bytes) => { objectId = id; await put(id, bytes); entered.release(); await resume.promise; };
  const pending = fetch(f.origin + `${f.api}/attachments?filename=tiny.png`, { method: "POST", headers: { ...f.coworkerHeaders, "content-type": "image/png" }, body: png });
  await entered.promise; await f.membership.remove(new Headers(f.ownerHeaders), f.owner.value.workspace.id, f.coworkerId); resume.release();
  assert.equal((await pending).status, 403); assert.equal(await f.images.get(objectId), undefined);
  assert.equal(await f.publicStore.getAttachment(f.conversation.id, objectId), undefined);
});

test("post-admission auth loss suppresses private write output and exposes uncertain outcome", async t => {
  const f = await hostedFixture(t), append = f.publicStore.commitMessage.bind(f.publicStore);
  f.publicStore.commitMessage = async (...args) => { const result = await append(...args); await f.auth.signOut(new Headers(f.ownerHeaders)); return result; };
  const response = await f.send("Committed but no private receipt"); assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { code: "unauthorized", error: "Authenticated account required", outcome: "unknown" });
  assert.equal((await f.service.listMessages(f.conversation.id)).length, 1);
});

test("search retains actual conversation authorization across query I/O", async t => {
  const f = await hostedFixture(t), entered = deferred(), resume = deferred();
  await json(await f.send("Scope-bound private text"));
  const search = f.service.searchMessages.bind(f.service);
  f.service.searchMessages = async (...args) => { const result = await search(...args); entered.release(); await resume.promise; return result; };
  const pending = f.call(`/api/crew/workspaces/${f.owner.value.workspace.id}/messages/search?q=Scope&conversationId=${f.conversation.id}`);
  await entered.promise;
  const metadata = f.publicStore.getConversationMetadata.bind(f.publicStore);
  f.publicStore.getConversationMetadata = async id => { const value = await metadata(id); return value && id === f.conversation.id ? { ...value, deletionPending: true } : value; };
  resume.release(); const response = await pending;
  assert.equal(response.status, 403); assert.ok(!(await response.text()).includes("Scope-bound private text"));
});

test("conversation creation rechecks administrator role at final storage admission", async t => {
  const f = await hostedFixture(t), workspaceId = f.owner.value.workspace.id;
  await f.service.updateWorkspaceMember(workspaceId, f.coworkerId, { actorIdentityId: f.ownerId, accessRole: "admin" });
  const id = f.newId(), entered = deferred(), resume = deferred(), read = f.publicStore.getConversationMetadata.bind(f.publicStore);
  f.publicStore.getConversationMetadata = async key => { const value = await read(key); if (key === id) { entered.release(); await resume.promise; } return value; };
  const pending = f.call(`/api/crew/workspaces/${workspaceId}/conversations`, { id, participantIds: [f.coworkerId] }, f.coworkerHeaders);
  await entered.promise; await f.service.updateWorkspaceMember(workspaceId, f.coworkerId, { actorIdentityId: f.ownerId, accessRole: "member" }); resume.release();
  assert.equal((await pending).status, 403); assert.equal(await read(id), undefined);
});

test("workspace discovery checks the pinned session after metadata I/O even when results are empty", async t => {
  const f = await hostedFixture(t), entered = deferred(), resume = deferred();
  f.membership.workspaces = async () => { entered.release(); await resume.promise; return { workspaces: [] }; };
  const pending = f.call("/api/crew/workspaces"); await entered.promise;
  await f.auth.signOut(new Headers(f.ownerHeaders)); resume.release();
  assert.equal((await pending).status, 401);
});

test("hosted lifecycle composition rejects a lookalike action adapter before mounting",async t=>{
  const f=await hostedFixture(t);
  await assert.rejects(createHostedServer({...f,service:f.service,origin:f.origin,webDirectory:f.webDirectory,
    agentActions:{auth:f.auth,service:f.service} as never}),/lifecycle composition mismatch/);
});
