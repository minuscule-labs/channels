import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { randomUUID } from "node:crypto";
import { HostDelivery, type DeviceConnection } from "../src/host-delivery.ts";
import { HostEnrollment } from "../src/host-enrollment.ts";
import { enrollmentFixture } from "./host-enrollment-fixture.ts";

async function setup(t: TestContext) {
  const f = await enrollmentFixture(t), scope = await f.approve(await f.enroll());
  const delivery = new HostDelivery(f.enrollment, f.service, id => id === scope.configId);
  const conversation = await f.service.createConversation({ workspaceId: f.workspaceId, actorIdentityId: f.ownerId,
    name: "Connected", participantIds: [f.ownerId, scope.agentIdentityId, f.coworkerId] });
  const send = (body: string, sender = f.ownerId) => f.service.createMessage(conversation.id,
    { body, participantId: sender, to: [scope.agentIdentityId] }, randomUUID());
  await send("Before Start");
  await delivery.start(f.workspaceId, scope.configId, conversation.id, f.ownerId, scope.assignmentId);
  await f.service.createMessage(conversation.id, { participantId: f.ownerId, to: [], body: "Others" }, randomUUID());
  const first = await delivery.open(f.claim(scope));
  const reconnect = (previous: DeviceConnection, server = delivery) =>
    server.open(f.claim(scope, previous.generation, previous.credential));
  const status = () => delivery.status(f.workspaceId, scope.configId, conversation.id);
  const replies = async () => (await f.service.listMessages(conversation.id)).filter(m => m.participantId === scope.agentIdentityId);
  return { ...f, scope, delivery, first, reconnect, status, send, replies };
}
async function getLease(delivery: HostDelivery, connection: DeviceConnection, type = "offer") {
  const result = await delivery.handle(connection, { type: "poll" });
  assert.ok(result.type === "offer" || result.type === "reconcile", result.type);
  assert.equal(result.type, type);
  assert.ok(!("body" in result));
  const { conversationId, deliveryId, lease } = result;
  return { conversationId, deliveryId, lease };
}
async function admit(delivery: HostDelivery, connection: DeviceConnection) {
  const work = await getLease(delivery, connection);
  assert.equal((await delivery.handle(connection, { type: "receipt", ...work })).type, "received");
  const reply = await delivery.handle(connection, { type: "admit", ...work });
  assert.equal(reply.type, "admitted");
  assert.equal(reply.body, "Work");
  return work;
}

test("offline delivery after Start survives lost offer, duplicate receipt, lease expiry and a displaced generation", async t => {
  const f = await setup(t);
  assert.equal((await f.delivery.handle(f.first, { type: "poll" })).type, "idle");
  await f.send("Work");
  assert.equal(await f.delivery.availability(f.workspaceId, f.scope.configId), "online");
  const offered = await getLease(f.delivery, f.first);
  await assert.rejects(f.delivery.handle(f.first, { type: "admit", ...offered }));
  f.delivery.close(f.first);
  assert.equal((await f.status()).state, "offline");
  assert.equal(await f.delivery.availability(f.workspaceId, f.scope.configId), "offline");
  const second = await f.reconnect(f.first), received = await getLease(f.delivery, second);
  assert.equal(offered.deliveryId, received.deliveryId);
  assert.notEqual(offered.lease, received.lease);
  await f.delivery.handle(second, { type: "receipt", ...received });
  await assert.rejects(f.delivery.handle(second, { type: "receipt", ...received }));
  f.advance(31_000);
  await assert.rejects(f.delivery.handle(second, { type: "admit", ...received }));
  const work = await admit(f.delivery, second);
  assert.equal(work.deliveryId, offered.deliveryId);
  const third = await f.reconnect(second);
  await assert.rejects(f.delivery.handle(second, { type: "result", ...work, body: "late" }));
  const lookup = await getLease(f.delivery, third, "reconcile");
  await assert.rejects(f.delivery.handle(third, { type: "result", ...work, body: "stale" }));
  await assert.rejects(f.delivery.handle(third, { type: "admit", ...lookup }));
  await f.delivery.handle(third, { type: "uncertain", ...lookup });
  assert.equal((await f.status()).state, "uncertain");
  assert.deepEqual(await f.replies(), []);
});

test("admitted work reconciles across a service restart with one attributed reply and no duplicate dispatch", async t => {
  const f = await setup(t), message = await f.send("Work"), work = await admit(f.delivery, f.first);
  assert.equal((await f.status()).state, "running");
  f.delivery.close(f.first);
  const reopened = await f.open(), second = new HostDelivery(new HostEnrollment(reopened.auth), f.service, () => true);
  const connection = await f.reconnect(f.first, second), lookup = await getLease(second, connection, "reconcile");
  assert.equal(lookup.deliveryId, work.deliveryId);
  assert.equal((await second.handle(connection, { type: "result", ...lookup, body: "Done" })).type, "committed");
  await assert.rejects(second.handle(connection, { type: "result", ...lookup, body: "again" }));
  const third = await f.reconnect(connection, second);
  assert.equal((await second.handle(third, { type: "poll" })).type, "idle");
  const replies = await f.replies();
  assert.equal(replies.length, 1);
  assert.equal(replies[0]!.replyTo, message.id);
  assert.equal(replies[0]!.body, "Done");
});

test("public result commit survives failure before the private acknowledgement", async t => {
  const f = await setup(t);
  await f.send("Work");
  const work = await admit(f.delivery, f.first);
  const create = f.service.createResponse.bind(f.service);
  f.service.createResponse = async (...args) => { await create(...args); throw new Error("connection lost"); };
  await assert.rejects(f.delivery.handle(f.first, { type: "result", ...work, body: "Done" }));
  const second = await f.reconnect(f.first);
  assert.equal((await f.delivery.handle(second, { type: "poll" })).type, "idle");
  assert.equal((await f.replies()).length, 1);
});

test("removing the device owner blocks renewals, late results and reconnect", async t => {
  const f = await setup(t);
  await f.send("Work");
  const work = await admit(f.delivery, f.first);
  await f.membership.remove(new Headers(f.ownerHeaders), f.workspaceId, f.coworkerId);
  await assert.rejects(f.delivery.handle(f.first, { type: "renew", ...work }));
  await assert.rejects(f.delivery.handle(f.first, { type: "result", ...work, body: "late" }));
  await assert.rejects(f.reconnect(f.first));
  assert.deepEqual(await f.replies(), []);
});
