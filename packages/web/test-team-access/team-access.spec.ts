import { conversationBrowserPath } from "@minu/channels-core/browser-urls";
import { acknowledgeCode, fillAccount } from "./account";
import { randomUUID } from "node:crypto";
import { expect, test, type Page, type Route, type Response } from "@playwright/test";
import type { TeamSession } from "@minu/channels-control/team-access-contracts";

const fixture = `http://127.0.0.1:${process.env.MINU_TEST_TEAM_FIXTURE_PORT ?? 59433}`;
const password = "Crew browser password 123!";
const expectedScope = (session: TeamSession) => ({ "X-Minu-Team-Account": session.principal.accountId, "X-Minu-Team-Service": session.principal.serviceId });

// Access-management checks deliberately open the standalone Team screen after entering Crew.
async function openTeam(page: Page) {
  await expect(page.getByLabel("Selected Workspace", { exact: true })).toBeVisible();
  await page.goto("/team");
}
async function createLink(page: Page) {
  await page.getByRole("button", { name: "Create invitation link", exact: true }).click();
  const field = page.getByLabel("Invitation link", { exact: true });
  await expect(field).toBeVisible();
  return field.inputValue();
}
async function focus(page: Page) {
  await page.bringToFront();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
}

test.beforeEach(async ({ request }) => { expect((await request.post(`${fixture}/reset`)).ok()).toBe(true); });

test("owner changes member roles and explicitly transfers ownership through real account sessions", async ({ page, browser, request }, info) => {
  const { setupUrl } = await (await request.get(`${fixture}/setup`)).json();
  await page.goto(setupUrl); await fillAccount(page, "setup", "owner", "Team Owner", password);
  await page.getByLabel("Workspace name", { exact: true }).fill("Ownership workspace");
  await page.getByRole("button", { name: "Create workspace", exact: true }).click(); await acknowledgeCode(page); await openTeam(page);
  await expect(page.getByRole("heading", { name: "Your team", exact: true })).toBeVisible();
  const invitation = await createLink(page), context = await browser.newContext();
  try {
    const member = await context.newPage(); await member.goto(invitation);
    await member.getByRole("button", { name: "New here? Create account", exact: true }).click();
    await fillAccount(member, "register", "teammate", "Teammate", password); await member.getByRole("button", { name: "Create account", exact: true }).click(); await acknowledgeCode(member);
    await member.getByRole("button", { name: "Accept invitation", exact: true }).click();
    await openTeam(member);
    await expect(member.getByRole("heading", { name: "Your team", exact: true })).toBeVisible();
    await focus(page);
    await page.getByRole("button", { name: "Make admin Teammate", exact: true }).click();
    await expect(page.getByRole("button", { name: "Make member Teammate", exact: true })).toBeEnabled();
    await page.getByRole("button", { name: "Make member Teammate", exact: true }).click();
    await expect(page.getByRole("button", { name: "Make admin Teammate", exact: true })).toBeEnabled();
    await page.getByRole("button", { name: "Transfer ownership to Teammate (@teammate)", exact: true }).click();
    await expect(page.getByText("Make Teammate (@teammate) an owner of Ownership workspace? You will become an admin and lose owner-only role controls.", { exact: true })).toBeVisible();
    await page.getByRole("heading", { name: "Ownership workspace", exact: true }).locator("xpath=ancestor::section[1]").screenshot({ path: info.outputPath("crew-ownership-confirmation.png") });
    await page.getByRole("button", { name: "Confirm ownership transfer", exact: true }).click();
    await expect(page.getByRole("button", { name: /^Transfer ownership to/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Make (admin|member)/ })).toHaveCount(0);
    await focus(member);
    await expect(member.getByRole("button", { name: "Make member Team Owner", exact: true })).toBeVisible();
    await expect(member.getByRole("button", { name: "Transfer ownership to Team Owner (@owner)", exact: true })).toBeVisible();
    await member.getByRole("heading", { name: "Ownership workspace", exact: true }).locator("xpath=ancestor::section[1]").screenshot({ path: info.outputPath("crew-new-owner.png") });
  } finally { await context.close(); }
});

test("owner link is checked before signup and works after leaving setup open for an hour", async ({ page, request }, info) => {
  const { setupUrl } = await (await request.get(fixture + "/setup")).json();
  const advance = async (milliseconds: number) => {
    expect((await request.post(fixture + "/advance", { data: { milliseconds } })).ok()).toBe(true);
  };
  let submissions = 0;
  page.on("request", req => {
    if (req.method() === "POST" && new URL(req.url()).pathname === "/team/api/setup") submissions++;
  });
  await page.clock.install();
  await page.goto("/team/setup#setup=" + "x".repeat(43));
  await expect(page.getByRole("heading", { name: "This setup link is no longer valid" })).toBeVisible();
  await expect(page.getByLabel("Email")).toHaveCount(0);
  await expect(page).toHaveURL(/\/team\/setup$/);
  await advance(30 * 60_000);
  await page.route("**/team/api/setup/preview", route => route.abort(), { times: 1 });
  await page.goto(setupUrl);
  await expect(page.getByRole("alert")).toContainText("Couldn’t check");
  await expect(page.getByLabel("Password")).toHaveCount(0);
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByLabel("Email")).toBeVisible();
  await expect(page.getByRole("timer")).toHaveCount(0);
  await fillAccount(page, "setup", "owner", "Team Owner", password);
  await page.getByLabel("Workspace name").fill("Hosted Testing");
  await advance(60 * 60_000);
  await page.clock.fastForward(60 * 60_000);
  await expect(page.getByLabel("Workspace name")).toHaveValue("Hosted Testing");
  await expect(page.getByRole("timer")).toHaveCount(0);
  await expect(page.getByText(/expires in|10 minutes/i)).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("workspace-setup.png") });
  expect(submissions).toBe(0);
  await page.getByRole("button", { name: "Create workspace" }).click();
  await acknowledgeCode(page);
  await expect(page.getByRole("heading", { name: "Welcome to Hosted Testing" })).toBeVisible();
  expect(submissions).toBe(1);
  expect((await (await page.request.get("/team/api/status")).json()).setupRequired).toBe(false);
});

test("owner setup, invitation link review, account switch, membership removal and logout use the real access server", async ({ page, browser, request }, info) => {
  const { setupUrl } = await (await request.get(`${fixture}/setup`)).json() as { setupUrl: string };
  const setupToken = new URL(setupUrl).hash;
  await page.goto(setupUrl);
  await expect(page).toHaveURL(/\/team\/setup$/);
  const setupPosts: string[] = [];
  page.on("request", req => { if (req.method() === "POST" && req.url().endsWith("/team/api/setup")) setupPosts.push(req.url()); });
  await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
  await expect(page.getByLabel("Display name", { exact: true })).toBeHidden();
  await page.screenshot({ path: info.outputPath("setup-account.png") });
  await page.getByLabel("Email", { exact: true }).fill("owner@example.com");
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Continue" }).click();
  const display = page.getByLabel("Display name", { exact: true }), username = page.getByLabel("Username", { exact: true });
  await expect(display).toBeFocused();
  await expect(page.getByLabel("Workspace name")).toBeHidden();
  await display.fill("Téam Owner");
  await expect(username).toHaveValue("team-owner");
  await display.fill("Taylor Morgan");
  await expect(username).toHaveValue("taylor-morgan");
  await page.screenshot({ path: info.outputPath("setup-profile.png") });
  await username.fill("two words");
  await username.press("Enter");
  await expect(username).toBeFocused();
  await username.fill("owner");
  await display.fill("Team Owner");
  await expect(username).toHaveValue("owner");
  await username.press("Enter");
  await page.screenshot({ path: info.outputPath("setup-workspace.png") });
  await page.getByLabel("Workspace name", { exact: true }).fill("Crew browser team");
  await page.getByRole("button", { name: "Back" }).click();
  await expect(username).toHaveValue("owner");
  await page.getByRole("button", { name: "Back" }).click();
  await expect(page.getByLabel("Email", { exact: true })).toHaveValue("owner@example.com");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByLabel("Workspace name")).toHaveValue("Crew browser team");
  expect(setupPosts).toHaveLength(0);
  await page.getByRole("button", { name: "Create workspace", exact: true }).click(); await acknowledgeCode(page); await openTeam(page);
  await expect(page.getByRole("heading", { name: "Your team", exact: true })).toBeVisible();
  expect(setupPosts).toHaveLength(1);
  await expect(page.getByRole("heading", { name: "Crew browser team", exact: true })).toBeVisible();
  expect(await page.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }))).not.toContain(setupToken.slice(7));
  const ownerStatus = await (await page.request.get("/team/api/status")).json() as { session: TeamSession };
  const workspaceId = (await (await page.request.get("/team/api/workspaces", { headers: expectedScope(ownerStatus.session) })).json()).workspaces[0].id as string;
  const inviteUrl = await createLink(page);
  expect(new URL(inviteUrl).pathname).toBe("/team/invite");
  expect(new URL(inviteUrl).search).toBe("");

  const teammateContext = await browser.newContext();
  const revokedContext = await browser.newContext();
  try {
    const teammate = await teammateContext.newPage();
    // Install before the app creates timers. Keep time moving through onboarding
    // so the second tab can render an empty workspace list after a delayed fetch.
    await teammate.clock.install();
    await teammate.goto(inviteUrl);
    await expect(teammate).toHaveURL(/\/team\/invite$/);
    await expect(teammate.getByRole("heading", { name: "You’re invited", exact: true })).toBeVisible();
    await teammate.getByRole("button", { name: "New here? Create account", exact: true }).click();
    await fillAccount(teammate, "register", "teammate", "Teammate", password);
    await expect(teammate.getByLabel("Workspace name")).toHaveCount(0);
    await teammate.getByRole("button", { name: "Create account", exact: true }).click(); await acknowledgeCode(teammate);
    await expect(teammate.getByRole("button", { name: "Accept invitation", exact: true })).toBeVisible();
    const teammateStatus = await (await teammate.request.get(`${new URL(inviteUrl).origin}/team/api/status`)).json() as { session: TeamSession };
    expect((await (await teammate.request.get(`${new URL(inviteUrl).origin}/team/api/workspaces`, { headers: expectedScope(teammateStatus.session) })).json()).workspaces).toEqual([]);
    const waiting = await teammate.context().newPage();
    await waiting.goto(new URL(inviteUrl).origin);
    await expect(waiting.getByText(/No workspace access/)).toBeVisible();
    await expect(waiting.getByLabel("Selected Workspace")).toHaveCount(0);
    await waiting.close();
    expect(teammateStatus.session.principal.identityId).not.toBe(ownerStatus.session.principal.identityId);
    expect(teammateStatus.session.principal.accountId).not.toBe(ownerStatus.session.principal.accountId);
    expect(teammateStatus.session.principal.serviceId).toBe(ownerStatus.session.principal.serviceId);

    // Switching accounts preserves the stripped invitation proof in page memory, without a reload.
    await teammate.getByRole("button", { name: "Use another account", exact: true }).click();
    await expect(teammate.getByRole("heading", { name: "Sign in", exact: true })).toBeVisible();
    await teammate.getByLabel("Email or username", { exact: true }).fill("teammate@example.com");
    await teammate.getByLabel("Password", { exact: true }).fill(password);
    await teammate.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(teammate.getByRole("button", { name: "Accept invitation", exact: true })).toBeVisible();
    await teammate.getByRole("button", { name: "Accept invitation", exact: true }).click();
    await openTeam(teammate);
    await expect(teammate.getByRole("heading", { name: "Your team", exact: true })).toBeVisible();
    await expect(teammate.getByRole("heading", { name: "Crew browser team", exact: true })).toBeVisible();
    await expect(teammate.getByRole("button", { name: "Create invitation link", exact: true })).toHaveCount(0);
    await teammate.screenshot({ path: info.outputPath("crew-team-member.png") });
    const forbidden = await teammate.request.post(`${new URL(inviteUrl).origin}/team/api/workspaces/${encodeURIComponent(workspaceId)}/invitations`, { headers: { origin: new URL(inviteUrl).origin, ...expectedScope(teammateStatus.session) }, data: { requestId: randomUUID(), role: "admin" } });
    expect(forbidden.status()).toBe(403);
    expect(await teammate.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }))).not.toContain(new URL(inviteUrl).hash.slice(8));

    // The clock covers every tab in this context. Only the member-removal race
    // needs polling paused while we control the order of the two responses.
    await teammate.clock.pauseAt(Date.now() + 1000);
    await focus(page);
    await expect(page.getByRole("button", { name: "Remove Teammate", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Remove Teammate", exact: true }).click();
    await page.getByRole("button", { name: "Remove member", exact: true }).click();
    await expect(page.getByRole("button", { name: "Remove Teammate", exact: true })).toHaveCount(0);
    let deniedMemberReads = 0, heldEmptyWorkspaceRead = false;
    let releaseWorkspace!: () => void;
    const workspaceGate = new Promise<void>(resolve => { releaseWorkspace = resolve; });
    const memberDenied = (response: Response) => { if (new URL(response.url()).pathname.endsWith("/members") && response.status() === 403) deniedMemberReads++; };
    const holdEmptyWorkspace = async (route: Route) => {
      const response = await route.fetch();
      if (response.ok() && (await response.json()).workspaces.length === 0) { heldEmptyWorkspaceRead = true; await workspaceGate; }
      try { await route.fulfill({ response }); }
      catch (error) { if (!(error instanceof Error) || !error.message.includes("Route is already handled")) throw error; } // superseded workspace requests may be aborted
    };
    teammate.on("response", memberDenied);
    await teammate.route("**/team/api/workspaces", holdEmptyWorkspace);
    try {
      await focus(teammate);
      // Force the child denial to arrive before the authoritative parent result.
      await expect.poll(() => heldEmptyWorkspaceRead && deniedMemberReads > 0).toBe(true);
      releaseWorkspace();
      await expect(teammate.getByRole("heading", { name: "No workspace access", exact: true })).toBeVisible();
      expect(deniedMemberReads).toBeLessThanOrEqual(2); // native and synthetic focus, no parent/child refresh loop
      await teammate.screenshot({ path: info.outputPath("crew-removed-member.png") });
    } finally { releaseWorkspace(); await teammate.unrouteAll({ behavior: "wait" }); teammate.off("response", memberDenied); await teammate.clock.resume(); }
    await teammate.goto(inviteUrl);
    await expect(teammate.getByRole("button", { name: "Open team", exact: true })).toBeVisible();
    await teammate.getByRole("button", { name: "Open team", exact: true }).click();
    await expect(teammate.getByRole("alert")).toBeVisible();
    expect((await (await teammate.request.get(`${new URL(inviteUrl).origin}/team/api/workspaces`, { headers: expectedScope(teammateStatus.session) })).json()).workspaces).toEqual([]);

    // Revoking a freshly created grant leaves no usable copy or account-creation path.
    const revokedUrl = await createLink(page);
    await page.getByRole("button", { name: "Revoke link", exact: true }).click();
    await expect(page.getByLabel("Invitation link", { exact: true })).toHaveCount(0);
    const revoked = await revokedContext.newPage();
    await revoked.goto(revokedUrl);
    await expect(revoked.getByRole("heading", { name: "Invitation unavailable", exact: true })).toBeVisible();
    await expect(revoked.getByRole("button", { name: "Create account", exact: true })).toHaveCount(0);

    expect((await page.context().cookies()).some(cookie => cookie.httpOnly && cookie.sameSite === "Strict")).toBe(true);
    expect((await request.post(`${fixture}/restart`)).ok()).toBe(true);
    await page.reload();
    await expect(page.getByRole("heading", { name: "Crew browser team", exact: true })).toBeVisible();
    const reopenedStatus = await (await page.request.get("/team/api/status")).json();
    expect(reopenedStatus.session.principal).toEqual(ownerStatus.session.principal);
    await page.screenshot({ path: info.outputPath("crew-team-access.png") });

    // A late, real admin response cannot restore private controls after another tab signs out.
    const mirror = await page.context().newPage();
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    let admitted!: () => void;
    const intercepted = new Promise<void>(resolve => { admitted = resolve; });
    await mirror.route(`**/team/api/workspaces/${encodeURIComponent(workspaceId)}/invitations`, async route => {
      const response = await route.fetch(); admitted(); await held;
      try { await route.fulfill({ response }); } catch { /* The account switch may abort the obsolete page request. */ }
    }, { times: 1 });
    await mirror.goto("/team");
    await intercepted;
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Sign in", exact: true })).toBeVisible();
    release();
    await expect(mirror.getByRole("heading", { name: "Sign in", exact: true })).toBeVisible();
    await expect(mirror.getByRole("heading", { name: "Invitation links", exact: true })).toHaveCount(0);
    await expect(mirror.getByRole("heading", { name: "Members", exact: true })).toHaveCount(0);
    await mirror.close();
  } finally {
    await teammateContext.close(); await revokedContext.close();
  }
});


test("reopened near-expiry interrupted join resumes only for the claimed account", async ({ page, browser, request }) => {
  const { setupUrl } = await (await request.get(`${fixture}/setup`)).json() as { setupUrl: string };
  const origin = new URL(setupUrl).origin;
  await page.goto(setupUrl);
  await fillAccount(page, "setup", "owner", "Team Owner", password);
  await page.getByLabel("Workspace name", { exact: true }).fill("Recovery team");
  await page.getByRole("button", { name: "Create workspace", exact: true }).click(); await acknowledgeCode(page); await openTeam(page);
  await expect(page.getByRole("heading", { name: "Recovery team", exact: true })).toBeVisible();
  const owner = (await (await page.request.get("/team/api/status")).json()).session as TeamSession;
  const workspaceId = (await (await page.request.get("/team/api/workspaces", { headers: expectedScope(owner) })).json()).workspaces[0].id as string;
  const createdResponse = await page.request.post(`/team/api/workspaces/${encodeURIComponent(workspaceId)}/invitations`, {
    headers: { origin, ...expectedScope(owner) }, data: { requestId: randomUUID(), role: "member", expiresInHours: 1 },
  });
  expect(createdResponse.ok()).toBe(true);
  const { invitationUrl } = await createdResponse.json() as { invitationUrl: string };
  const token = new URL(invitationUrl).hash.slice("#invite=".length);
  const context = await browser.newContext();
  try {
    const member = await context.newPage();
    await member.goto(invitationUrl);
    await member.getByRole("button", { name: "New here? Create account", exact: true }).click();
    await fillAccount(member, "register", "recoverymember", "Teammate", password);
    await member.getByRole("button", { name: "Create account", exact: true }).click(); await acknowledgeCode(member);
    await expect(member.getByRole("button", { name: "Accept invitation", exact: true })).toBeVisible();
    const session = (await (await member.request.get(`${origin}/team/api/status`)).json()).session as TeamSession;
    expect((await request.post(`${fixture}/advance`, { data: { milliseconds: 3_599_000 } })).ok()).toBe(true);
    expect((await request.post(`${fixture}/fail-next-invite-join`)).ok()).toBe(true);
    await member.getByRole("button", { name: "Accept invitation", exact: true }).click();
    await expect(member.getByRole("alert")).toBeVisible();
    expect((await (await member.request.get(`${origin}/team/api/workspaces`, { headers: expectedScope(session) })).json()).workspaces).toEqual([]);
    expect((await request.post(`${fixture}/advance`, { data: { milliseconds: 2_000 } })).ok()).toBe(true);
    expect((await request.post(`${fixture}/restart`)).ok()).toBe(true);
    const expiredPublic = await request.post(`${origin}/team/api/invitations/preview`, { headers: { origin }, data: { token } });
    expect(expiredPublic.status()).toBe(410);
    await member.goto(invitationUrl);
    await expect(member).toHaveURL(/\/team\/invite$/);
    await expect(member.getByRole("heading", { name: "Finish joining", exact: true })).toBeVisible();
    await member.getByRole("button", { name: "Finish joining", exact: true }).click();
    await expect(member.getByRole("heading", { name: "Welcome to Recovery team", exact: true })).toBeVisible();
    const metrics = await (await request.get(`${fixture}/join-metrics`)).json();
    expect(metrics).toEqual({ failedInviteJoins: 1, inviteJoinCommits: 1 });
    const members = await (await page.request.get(`/team/api/workspaces/${encodeURIComponent(workspaceId)}/members`, { headers: expectedScope(owner) })).json();
    expect(members.members.filter((entry: { identityId: string }) => entry.identityId === session.principal.identityId)).toHaveLength(1);
  } finally { await context.close(); }
});

test("workspace agents default enabled, members use them and admins disable then enable future execution",async({page,browser,request},info)=>{
  const {setupUrl}=await(await request.get(`${fixture}/setup`)).json() as {setupUrl:string};
  await page.goto(setupUrl);await fillAccount(page, "setup", "owner", "Team Owner", password);await page.getByLabel("Workspace name",{exact:true}).fill("Workspace agents team");
  await page.getByRole("button",{name:"Create workspace",exact:true}).click(); await acknowledgeCode(page); await openTeam(page);await expect(page.getByRole("heading",{name:"Your team",exact:true})).toBeVisible();
  const configured=await request.post(`${fixture}/configure-shared-agent`);expect(configured.ok()).toBe(true);
  const {workspaceId,conversationId,agentId}=await configured.json() as {workspaceId:string;conversationId:string;agentId:string};
  await page.reload();const agents=page.getByRole("region",{name:"Workspace agents"});
  await expect(agents.getByRole("heading",{name:"Workspace browser builder"})).toBeVisible();
  await expect(agents.getByText("fake · Enabled",{exact:true})).toBeVisible();await expect(agents.getByRole("checkbox")).toHaveCount(0);
  await expect(agents.getByRole("button",{name:"Disable agent",exact:true})).toBeEnabled();
  const inviteUrl=await createLink(page),context=await browser.newContext();
  try {
    const member=await context.newPage();await member.goto(inviteUrl);await member.getByRole("button",{name:"New here? Create account",exact:true}).click();
    await fillAccount(member, "register", "teammate", "Teammate", password);await member.getByRole("button",{name:"Create account",exact:true}).click(); await acknowledgeCode(member);
    await member.getByRole("button",{name:"Accept invitation",exact:true}).click();await openTeam(member);await expect(member.getByRole("heading",{name:"Your team",exact:true})).toBeVisible();
    const memberAgents=member.getByRole("region",{name:"Workspace agents"});await expect(memberAgents.getByRole("heading",{name:"Workspace browser builder"})).toBeVisible();
    await expect(memberAgents.getByRole("button",{name:/Enable agent|Disable agent/})).toHaveCount(0);
    expect((await request.post(`${fixture}/start-shared-agent`)).ok()).toBe(true);
    const status=await(await member.request.get("/team/api/status")).json() as {session:TeamSession};
    const send=(body:string)=>member.request.post(`/api/crew/conversations/${conversationId}/messages`,{headers:{origin:new URL(inviteUrl).origin,...expectedScope(status.session),"idempotency-key":randomUUID()},data:{body,to:[agentId]}});
    expect((await send("Do configured browser work")).status()).toBe(201);
    await expect.poll(async()=> (await(await request.get(`${fixture}/execution-metrics`)).json()).dispatches).toBe(1);
    await agents.screenshot({path:info.outputPath("workspace-agent-enabled.png")});
    await agents.getByRole("button",{name:"Disable agent",exact:true}).click();await expect(agents.getByText("fake · Disabled",{exact:true})).toBeVisible();
    await expect(agents.getByRole("button",{name:"Enable agent",exact:true})).toBeEnabled();await agents.screenshot({path:info.outputPath("workspace-agent-disabled.png")});
    const denied=await send("Do not execute while disabled");expect(denied.status()).toBe(201);const trigger=(await denied.json()).message;
    await expect.poll(async()=> (await(await request.get(`${fixture}/execution-metrics`)).json()).cursor).toBe(trigger.sequence);
    expect((await(await request.get(`${fixture}/execution-metrics`)).json()).dispatches).toBe(1);
    await focus(member);await expect(memberAgents.getByText("No workspace agents are available.",{exact:true})).toBeVisible();
    expect((await member.request.post(`/api/crew/workspaces/${workspaceId}/workspace-agents/arbitrary/availability`,{headers:{origin:new URL(inviteUrl).origin,...expectedScope(status.session)},data:{expectedRevision:0,enabled:true}})).status()).toBe(403);
    await agents.getByRole("button",{name:"Enable agent",exact:true}).click();await expect(agents.getByText("fake · Enabled",{exact:true})).toBeVisible();
    await focus(member);await expect(memberAgents.getByRole("heading",{name:"Workspace browser builder"})).toBeVisible();
    expect((await send("Continue after enabled")).status()).toBe(201);await expect.poll(async()=> (await(await request.get(`${fixture}/execution-metrics`)).json()).dispatches).toBe(2);
  } finally {await context.close();}
});

test("one-time recovery, code replacement and returning to an invitation after reset", async ({ page, request }, info) => {
  const { setupUrl } = await (await request.get(fixture + "/setup")).json();
  await page.goto(setupUrl);
  await fillAccount(page, "setup", "owner", "Team Owner", password);
  await page.getByLabel("Workspace name").fill("Recovery team");
  await page.getByRole("button", { name: "Create workspace" }).click();
  const secret = page.getByRole("region", { name: "Save recovery code" }).locator("code");
  const initial = await secret.innerText();
  await page.screenshot({ path: info.outputPath("save-code.png"), mask: [secret] });
  await acknowledgeCode(page); await openTeam(page);
  await expect(secret).toHaveCount(0);
  const invitation = await createLink(page);
  await page.getByRole("button", { name: "Account settings", exact: true }).click();
  await page.getByText("Recovery code", { exact: true }).click();
  await page.getByLabel("Confirm your password").fill(password);
  await page.getByRole("button", { name: "Generate recovery code" }).click();
  const current = await secret.innerText();
  expect(initial !== current).toBe(true);
  await acknowledgeCode(page);
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await page.goto(invitation);
  await page.getByRole("button", { name: "Forgot your password?" }).click();
  await expect(page.getByRole("heading", { name: "Recover your account" })).toBeVisible();
  await page.screenshot({ path: info.outputPath("recover-account.png") });
  const next = "replacement password 123!";
  await page.getByLabel("Email or username").fill("OWNER@example.com");
  await page.getByLabel("Recovery code", { exact: true }).fill(initial);
  await page.getByLabel("New password", { exact: true }).fill(next);
  await page.getByLabel("Confirm new password").fill(next);
  await page.getByRole("button", { name: "Reset password" }).click();
  await expect(page.getByRole("alert")).toContainText("Check your email or username");
  await page.getByLabel("Recovery code", { exact: true }).fill(current);
  await page.getByRole("button", { name: "Reset password" }).click();
  const replacement = await secret.innerText();
  expect(replacement !== current).toBe(true);
  await page.getByRole("button", { name: "Go to sign in" }).click();
  await expect(secret).toHaveCount(0);
  const storage = await page.evaluate(() => JSON.stringify([location.href, localStorage, sessionStorage]));
  expect([initial, current, replacement].some(value => storage.includes(value))).toBe(false);
  await expect(page.getByText("Recovery team", { exact: true })).toBeVisible();
  await page.getByLabel("Email or username").fill("owner");
  await page.getByLabel("Password", { exact: true }).fill(next);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("button", { name: "Accept invitation" })).toBeVisible();
});

test("Conversations resumes the last workspace and room unless a shared link takes precedence", async ({ page, request }) => {
  const { setupUrl } = await (await request.get(fixture + "/setup")).json();
  await page.goto(setupUrl);
  await fillAccount(page, "setup", "owner", "Team Owner", password);
  await page.getByLabel("Workspace name").fill("Engineering");
  await page.getByRole("button", { name: "Create workspace" }).click();
  await acknowledgeCode(page);
  await expect(page.getByRole("heading", { name: "Welcome to Engineering" })).toBeVisible();
  const seeded = await request.post(fixture + "/navigation");
  expect(seeded.ok()).toBe(true);
  const { first, second, empty, engineering } = await seeded.json();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Engineering room" })).toBeVisible();
  const workspace = page.getByLabel("Selected Workspace", { exact: true });
  await workspace.selectOption(second.id);
  const title = page.getByRole("heading", { name: /^(Mockups|Prototype)$/ });
  await expect(title).toBeVisible();
  const other = (await title.innerText()) === "Mockups" ? "Prototype" : "Mockups";
  await page.getByRole("link", { name: new RegExp(other) }).first().click();
  const chosen = page.getByRole("heading", { name: other, exact: true });
  await expect(chosen).toBeVisible();
  const signOut = async () => {
    await page.getByRole("button", { name: /Account settings/ }).last().click();
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  };
  const signIn = async () => {
    await page.getByLabel("Email or username").fill("owner");
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
  };
  await signOut();
  await signIn();
  await expect(chosen).toBeVisible();
  await expect(workspace).toHaveValue(second.id);
  await signOut();
  await page.goto(conversationBrowserPath(first.id, engineering.id));
  await signIn();
  await expect(page.getByRole("heading", { name: "Engineering room" })).toBeVisible();
  await expect(workspace).toHaveValue(first.id);
  await workspace.selectOption(second.id);
  await expect(chosen).toBeVisible();
  await page.goto("/#workspace=" + second.id + "&conversation=missing");
  await expect(page.getByText(/That conversation is unavailable/)).toBeVisible();
  await expect(chosen).toBeVisible();

  // Switching into an empty workspace must not depend on a successful storage write.
  await page.evaluate(() => { Storage.prototype.setItem = () => { throw new DOMException("Storage full", "QuotaExceededError"); }; });
  await workspace.selectOption(empty.id);
  await expect(page.getByRole("heading", { name: "Welcome to Planning" })).toBeVisible();
  await expect(page.getByText(/That conversation is unavailable/)).toHaveCount(0);
  await page.getByRole("button", { name: "Workspace actions for Planning" }).click();
  await page.getByRole("button", { name: "Workspace agents", exact: true }).click();
  await expect(page.getByRole("dialog").getByText(/No workspace agents are configured/)).toBeVisible();
  await page.getByRole("button", { name: "Close settings" }).click();
  await workspace.selectOption(second.id);
  await expect(chosen).toBeVisible();
});
