import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { LocalControlClient, LocalControlClientError } from "../src/client.ts";

test("steering client preserves mutation results, revision payloads and viewer delivery errors", async () => {
  const message = { id: "message", conversationId: "conversation", sequence: 1, participantId: "author", to: ["agent"],
    body: "guidance", createdAt: "2026-11-29", delivery: { revision: 2, kind: "queued", state: "pending", editable: true } };
  const observed: Array<{ method?: string; path?: string; body: unknown }> = [];
  const server = createServer(async (request, response) => {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const body = raw ? JSON.parse(raw) : undefined;
    observed.push({ method: request.method, path: request.url, body });
    response.setHeader("content-type", "application/json");
    if (request.method === "GET") {
      response.end(JSON.stringify({ messages: [message, { ...message, id: "legacy", delivery: undefined }] }));
    } else if (body.expectedRevision === 99) {
      response.writeHead(409);
      response.end(JSON.stringify({ error: "sealed", code: "sealed", current: { revision: 3, state: "sealed" } }));
    } else {
      assert.equal(request.headers["content-type"], "application/json");
      response.end(JSON.stringify({ message }));
    }
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const client = new LocalControlClient(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  try {
    const messages = await client.conversationMessages("conversation");
    assert.deepEqual(messages[0], message);
    assert.equal(messages[1]?.delivery, undefined);
    assert.deepEqual(await client.editPendingMessage("conversation", "message", { expectedRevision: 1, body: "guidance" }), message);
    assert.deepEqual(await client.cancelPendingMessage("conversation", "message", 2), message);
    assert.deepEqual(observed.slice(1).map(row => [row.method, row.path, row.body]), [
      ["PATCH", "/local/conversations/conversation/messages/message", { expectedRevision: 1, body: "guidance" }],
      ["POST", "/local/conversations/conversation/messages/message/cancel", { expectedRevision: 2 }],
    ]);
    await assert.rejects(client.editPendingMessage("conversation", "message", { expectedRevision: 99, body: "late" }), error => {
      assert.ok(error instanceof LocalControlClientError);
      assert.equal(error.status, 409);
      assert.deepEqual(error.delivery, { code: "sealed", current: { revision: 3, state: "sealed" } });
      return true;
    });
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
