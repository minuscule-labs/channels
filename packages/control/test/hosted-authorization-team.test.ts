import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { ConversationService } from "@minu/channels-core";
import { AccountAccessError } from "../src/account-principal.ts";
import { HostedAuthorization } from "../src/hosted-authorization.ts";
import { cookie, requestHeaders, teamFixture } from "./team-access-fixture.ts";

const denied = (code: AccountAccessError["code"]) => (error: unknown) => error instanceof AccountAccessError && error.code === code;

test("real team sessions compose with resource guards, participant policy and current revocation", async t => {
  const f = await teamFixture(t), owner = await f.bootstrap();
  const ownerHeaders = new Headers(requestHeaders(owner.value.session, cookie(owner), f.auth.origin));
  const workspaceId = owner.value.workspace.id;
  const invitation = await f.membership.create(ownerHeaders, workspaceId, { requestId: randomUUID(), role: "member" });
  const token = new URLSearchParams(new URL(invitation.invitationUrl).hash.slice(1)).get("invite")!;
  const coworker = await f.auth.register({ token, accountName: "coworker", password: "coworker secure password 123", displayName: "Coworker" });
  const coworkerHeaders = new Headers(requestHeaders(coworker.value.session, cookie(coworker), f.auth.origin));
  await f.membership.accept(coworkerHeaders, token);

  const service = new ConversationService(f.publicStore);
  const ownerId = owner.value.session.principal.identityId, coworkerId = coworker.value.session.principal.identityId;
  const shared = await service.createConversation({ workspaceId, actorIdentityId: ownerId,
    name: "Shared work", participantIds: [ownerId, coworkerId] });
  const ownerRoster = await service.createConversation({ workspaceId, actorIdentityId: ownerId,
    name: "Owner participant only", participantIds: [ownerId] });
  const policy = new HostedAuthorization({ resolver: f.auth.resolver, resources: f.publicStore });
  const ownerRequest = await policy.authenticate(ownerHeaders), coworkerRequest = await policy.authenticate(coworkerHeaders);
  assert.deepEqual(ownerRequest.principal, owner.value.session.principal);
  assert.deepEqual(coworkerRequest.principal, coworker.value.session.principal);
  assert.notEqual(ownerRequest.principal.accountId, coworkerRequest.principal.accountId);

  const ownerGuard = await ownerRequest.conversation(shared.id, "participate");
  const coworkerGuard = await coworkerRequest.conversation(shared.id, "participate");
  assert.equal((await ownerGuard.check()).role, "owner");
  assert.equal((await coworkerGuard.check()).principal.identityId, coworkerId);
  const readGuard = await coworkerRequest.conversation(ownerRoster.id, "read");
  assert.equal((await readGuard.check()).role, "member");
  await assert.rejects(coworkerRequest.conversation(ownerRoster.id, "participate"), denied("forbidden"));

  await f.membership.remove(ownerHeaders, workspaceId, coworkerId);
  await assert.rejects(coworkerGuard.check(), denied("forbidden"));
  await assert.rejects(readGuard.check(), denied("forbidden"));
  assert.equal((await ownerGuard.check()).principal.identityId, ownerId);

  await f.auth.signOut(ownerHeaders);
  await assert.rejects(ownerGuard.check(), denied("unauthenticated"));
  await assert.rejects(policy.authenticate(ownerHeaders), denied("unauthenticated"));
});
