import { HostEnrollment } from "../src/host-enrollment.ts";
import type { TestContext } from "node:test";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { randomUUID } from "node:crypto";
import { ConversationService, InMemoryAttachmentContentStore, createResourceId } from "@minu/channels-core";
import { createHostedServer, type HostedServerOptions } from "../src/hosted-server.ts";
import { cookie, requestHeaders, teamFixture } from "./team-access-fixture.ts";

export function deferred() { let release!: () => void; const promise = new Promise<void>(resolve => { release = resolve; }); return { promise, release }; }
async function freePort() {
  const server = createServer(); await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port; await new Promise<void>(resolve => server.close(() => resolve())); return port;
}
export async function hostedFixture(t: TestContext, options: Partial<Pick<HostedServerOptions, "heartbeatIntervalMs" | "maxQueuedEvents" | "maxQueuedBytes">> = {}, enrollment = false) {
  const port = await freePort(), origin = `http://127.0.0.1:${port}`, f = await teamFixture(t, origin);
  const images = new InMemoryAttachmentContentStore(), service = new ConversationService(f.publicStore, images);
  const owner = await f.bootstrap(), ownerHeaders = requestHeaders(owner.value.session, cookie(owner), origin);
  const invitation = await f.membership.create(new Headers(ownerHeaders), owner.value.workspace.id, { requestId: randomUUID(), role: "member" });
  const token = new URLSearchParams(new URL(invitation.invitationUrl).hash.slice(1)).get("invite")!;
  const coworker = await f.auth.register({ token, accountName: "coworker", password: "coworker secure password 123", displayName: "Coworker" });
  const coworkerHeaders = requestHeaders(coworker.value.session, cookie(coworker), origin);
  await f.membership.accept(new Headers(coworkerHeaders), token);
  const ownerId = owner.value.session.principal.identityId, coworkerId = coworker.value.session.principal.identityId;
  const conversation = await service.createConversation({ workspaceId: owner.value.workspace.id, actorIdentityId: ownerId, name: "Shared", participantIds: [ownerId, coworkerId] });
  const server = await createHostedServer({ ...f, service, origin, port, webDirectory: f.webDirectory, hostEnrollment: enrollment ? new HostEnrollment(f.auth) : undefined, ...options });
  t.after(() => server.close());
  const call = (path: string, body?: unknown, headers: Record<string, string> = ownerHeaders) => fetch(origin + path, { method: body === undefined ? "GET" : "POST", headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const api = `/api/crew/conversations/${conversation.id}`;
  const send = (body: string, headers = ownerHeaders, key = randomUUID()) => call(`${api}/messages`, { body, to: [] }, { ...headers, "idempotency-key": key });
  return { ...f, origin, service, images, owner, coworker, ownerHeaders, coworkerHeaders, ownerId, coworkerId, conversation, server, call, api, send, newId: () => createResourceId("conversation") };
}
export const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
