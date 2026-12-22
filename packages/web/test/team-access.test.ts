import type { TeamSession } from "@minu/channels-control/team-access-contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { consumeTeamAccessProof, isSameTeamInvitation, loadTeamInvitation, scopedTeamAccess, teamAccessProof, teamAccessRequest, TeamAccessError, TeamInvitationCreation } from "../src/lib/team-access";

const token = "a".repeat(43);
afterEach(() => vi.unstubAllGlobals());

describe("team access proofs", () => {
  it("captures setup/invitation fragments and removes all fragment/query material before rendering", () => {
    for (const kind of ["setup", "invite", "reset"] as const) {
      const replaceState = vi.fn();
      expect(consumeTeamAccessProof({ href: `https://crew.test/team/${kind}#${kind}=${token}`, pathname: `/team/${kind}` }, { replaceState })).toEqual({ kind, token });
      expect(replaceState).toHaveBeenCalledWith(null, "", `/team/${kind}`);
    }
    const replaceState = vi.fn();
    expect(consumeTeamAccessProof({ href: `https://crew.test/team/invite?invite=${token}#invite=${token}`, pathname: "/team/invite" }, { replaceState })).toBeUndefined();
    expect(replaceState).toHaveBeenCalledWith(null, "", "/team/invite");
  });

  it("rejects query proofs, path mismatches, duplicates and unbounded values", () => {
    for (const path of [`/team?invite=${token}`, `/team/setup#invite=${token}`, `/team/invite#invite=${token}&invite=${token}`, `/team/invite#invite=${token}&setup=${token}`, "/team/invite#invite=bad", `/team/invite#invite=${"a".repeat(129)}`]) {
      expect(teamAccessProof(new URL(path, "https://crew.test"))).toBeUndefined();
    }
    expect(isSameTeamInvitation(`https://crew.test/team/invite#invite=${token}`, "https://crew.test")).toBe(true);
    expect(isSameTeamInvitation(`https://other.test/team/invite#invite=${token}`, "https://crew.test")).toBe(false);
    expect(isSameTeamInvitation(`https://user:password@crew.test/team/invite#invite=${token}`, "https://crew.test")).toBe(false);
  });
});

it("sends invitation and password material only in same-origin no-store JSON with redirects disabled", async () => {
  const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
  vi.stubGlobal("fetch", fetch);
  await expect(teamAccessRequest("invitations/accept", { method: "POST", body: { token, password: "private-password" } })).resolves.toEqual({ ok: true });
  expect(fetch).toHaveBeenCalledWith("/team/api/invitations/accept", expect.objectContaining({ method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error", referrerPolicy: "no-referrer", body: JSON.stringify({ token, password: "private-password" }) }));
});

it("reports safe status-based errors rather than reflecting a secret-bearing server body", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: `SECRET_${token}` }), { status: 503 })));
  await expect(teamAccessRequest("status")).rejects.toThrow("Unable to complete this request");
  try { await teamAccessRequest("status"); } catch (error) { expect(error).toBeInstanceOf(TeamAccessError); expect(String(error)).not.toContain(token); }
});


it("captures expected account/service per scoped client so a late A request cannot silently adopt B", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => new Response(JSON.stringify({ workspaces: [] }), { status: 200 }));
  vi.stubGlobal("fetch", fetch);
  const principal = { serviceId: "service-A", accountId: "account-A" };
  const oldClient = scopedTeamAccess(principal);
  principal.accountId = "account-B";
  const newClient = scopedTeamAccess(principal);
  await oldClient.workspaces();
  await newClient.workspaces();
  expect(fetch.mock.calls[0]![1]!.headers).toEqual({ "X-Minu-Team-Account": "account-A", "X-Minu-Team-Service": "service-A" });
  expect(fetch.mock.calls[1]![1]!.headers).toEqual({ "X-Minu-Team-Account": "account-B", "X-Minu-Team-Service": "service-A" });
});


it("recovers the same frozen invitation after a lost acknowledgement, while known rejection releases the intent", async () => {
  const invitationUrl = `https://crew.test/team/invite#invite=${token}`;
  const result = { invitation: { id: "invite", role: "member" as const, expiresAt: "2026-12-03T00:00:00Z", createdAt: "2026-12-02T00:00:00Z", status: "available" as const }, invitationUrl };
  const createInvitation = vi.fn().mockRejectedValueOnce(new TypeError("lost response")).mockRejectedValueOnce(new TeamAccessError(503, "Unconfirmed")).mockResolvedValueOnce(result).mockRejectedValueOnce(new TeamAccessError(403, "Forbidden"));
  const requestId = vi.fn().mockReturnValueOnce("request-1").mockReturnValueOnce("request-2");
  const creation = new TeamInvitationCreation("workspace", { createInvitation }, "https://crew.test", requestId);
  await expect(creation.create("member")).rejects.toThrow("lost response");
  expect(creation.pending).toEqual({ requestId: "request-1", role: "member", expiresInHours: 24 });
  await expect(creation.create("admin")).rejects.toThrow("Unconfirmed");
  expect(creation.pending?.requestId).toBe("request-1");
  await expect(creation.create("admin")).resolves.toEqual(result);
  expect(createInvitation.mock.calls[1]).toEqual(createInvitation.mock.calls[0]);
  expect(createInvitation.mock.calls[2]).toEqual(createInvitation.mock.calls[0]);
  expect(requestId).toHaveBeenCalledTimes(1);
  expect(creation.pending).toBeUndefined();
  await expect(creation.create("admin")).rejects.toThrow("Forbidden");
  expect(creation.pending).toBeUndefined();
  expect(requestId).toHaveBeenCalledTimes(2);
});


it("uses separate account-scoped recovery only after public expiry and never for an anonymous viewer", async () => {
  const session: TeamSession = { principal: { kind: "account", serviceId: "service", accountId: "account", identityId: "human" }, account: { accountName: "member", displayName: "Member" }, expiresAt: "2027-01-01T00:00:00Z" };
  const invitation = { workspace: { id: "workspace", name: "Team" }, role: "member", status: "joining", expiresAt: "2026-12-03T00:10:00Z" };
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(new Response(JSON.stringify({ code: "invitation-expired" }), { status: 410 }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ invitation }), { status: 200 }));
  vi.stubGlobal("fetch", fetch);
  await expect(loadTeamInvitation(token, session)).resolves.toEqual({ invitation });
  expect(fetch.mock.calls[0]![0]).toBe("/team/api/invitations/preview");
  expect(fetch.mock.calls[0]![1]!.headers).toEqual({ "content-type": "application/json" });
  expect(fetch.mock.calls[1]![0]).toBe("/team/api/invitations/resume-preview");
  expect(fetch.mock.calls[1]![1]!.headers).toEqual({ "content-type": "application/json", "X-Minu-Team-Account": "account", "X-Minu-Team-Service": "service" });
  fetch.mockClear();
  fetch.mockResolvedValueOnce(new Response(JSON.stringify({ code: "invitation-expired" }), { status: 410 }));
  await expect(loadTeamInvitation(token, null)).rejects.toBeInstanceOf(TeamAccessError);
  expect(fetch).toHaveBeenCalledTimes(1);
});
