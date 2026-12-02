import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { createTeamAccessServer } from "../src/team-access-server.ts";
import { ownerInput, teamFixture } from "./team-access-fixture.ts";

async function port() { const server = createServer(); await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve)); const port = (server.address() as AddressInfo).port; await new Promise<void>(resolve => server.close(() => resolve())); return port; }

test("closed access server enforces real sessions, expected account scopes and exact request boundaries", async t => {
  const p = await port(), origin = `http://127.0.0.1:${p}`, f = await teamFixture(t, origin);
  const server = await createTeamAccessServer({ auth: f.auth, membership: f.membership, origin, webDirectory: f.webDirectory, port: p });
  t.after(() => server.close());
  const call = (path: string, data?: unknown, headers: Record<string, string> = {}) => fetch(origin + path, { method: data === undefined ? "GET" : "POST", headers: { origin, "content-type": "application/json", ...headers }, body: data === undefined ? undefined : JSON.stringify(data) });
  const initial = await call("/team/api/status"); assert.deepEqual(await initial.json(), { setupRequired: true, session: null });
  assert.equal((await call("/local/session/bootstrap", {})).status, 404);
  assert.equal((await call("/workspaces")).status, 404);
  assert.equal((await call("/team/auth-internal/get-session")).status, 404);
  assert.equal((await call("/team/api/workspaces", undefined, { authorization: "Bearer internal-service-token" })).status, 401);
  const proof = await f.auth.issueSetupProof();
  assert.equal((await call("/team/api/setup", { ...ownerInput, proof: proof.token }, { origin: "https://evil.example" })).status, 403);
  const setup = await call("/team/api/setup", { ...ownerInput, proof: proof.token }); assert.equal(setup.status, 200);
  const owner = await setup.json() as { session: { principal: { accountId: string; serviceId: string } }; workspace: { id: string } };
  const ownerCookie = setup.headers.getSetCookie().map(value => value.split(";", 1)[0]).join("; ");
  const scoped = { cookie: ownerCookie, "x-minu-team-account": owner.session.principal.accountId, "x-minu-team-service": owner.session.principal.serviceId };
  assert.equal((await call("/team/api/workspaces", undefined, { cookie: ownerCookie })).status, 401);
  assert.equal((await call("/team/api/workspaces", undefined, scoped)).status, 200);
  const created = await call(`/team/api/workspaces/${owner.workspace.id}/invitations`, { requestId: "browser-intent-123", role: "member" }, scoped);
  assert.equal(created.status, 200); const invite = await created.json() as { invitationUrl: string };
  const token = new URLSearchParams(new URL(invite.invitationUrl).hash.slice(1)).get("invite")!;
  const register = await call("/team/api/register", { token, accountName: "coworker", password: "coworker secure password123", displayName: "Coworker" }); assert.equal(register.status, 200);
  const coworker = await register.json() as { session: { principal: { accountId: string; serviceId: string } } };
  const coworkerCookie = register.headers.getSetCookie().map(value => value.split(";", 1)[0]).join("; ");
  const bScope = { cookie: coworkerCookie, "x-minu-team-account": coworker.session.principal.accountId, "x-minu-team-service": coworker.session.principal.serviceId };
  // Delayed A-rendered request after the browser cookie switches to B is denied before returning B's data.
  assert.equal((await call("/team/api/workspaces", undefined, { ...scoped, cookie: coworkerCookie })).status, 401);
  assert.equal((await call("/team/api/sign-out", {}, { ...scoped, cookie: coworkerCookie })).status, 401);
  assert.equal((await call("/team/api/invitations/resume-preview", { token }, { ...scoped, cookie: coworkerCookie })).status, 401);
  assert.equal((await call("/team/api/invitations/resume-preview", { token }, bScope)).status, 409);
  assert.equal((await call("/team/api/invitations/accept", { token }, bScope)).status, 200);
  assert.equal((await call(`/team/api/workspaces/${owner.workspace.id}/invitations`, { requestId: "member-spoof-123", role: "owner" }, bScope)).status, 403);
  assert.equal((await call("/team/api/sign-out", {}, bScope)).status, 200);
  assert.equal((await call("/team/api/workspaces", undefined, bScope)).status, 401);
  const html = await call("/team/setup"); assert.equal(html.status, 200); assert.equal(html.headers.get("referrer-policy"), "no-referrer"); assert.equal(html.headers.get("x-frame-options"), "DENY");
  assert.equal((await call("/team/unknown")).status, 404);
  assert.equal((await call("/assets/../private.js")).status, 404);
  assert.equal((await call("/assets/%2e%2e%2fprivate.js")).status, 404);
  assert.equal((await call("/assets/missing.js")).status, 404);
  assert.equal((await call("/assets/%ZZ.js")).status, 400);
  assert.equal((await call("/team/api/sign-in", { accountName: "x".repeat(9000), password: "x" })).status, 413);
  assert.equal((await call("/team/api/sign-in", { accountName: "owner", password: ownerInput.password }, { "content-type": "application/json-evil" })).status, 415);
  assert.equal((await call("/team/api/sign-in", { ...ownerInput, actorIdentityId: "someone-else" })).status, 400);
});
