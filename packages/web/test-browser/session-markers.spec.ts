import { expect, test } from "@playwright/test";

const api = `http://127.0.0.1:${process.env.MINU_TEST_CHANNELS_PORT ?? 58410}`;
const fixture = `http://127.0.0.1:${process.env.MINU_TEST_FIXTURE_PORT ?? 58413}`;

test("session updates expand by keyboard, preserve real-message read tracking and clear denied history", async ({ page, request }) => {
  await page.setViewportSize({ width: 1280, height: 460 });
  const { identities } = await (await request.get(`${api}/identities`)).json();
  const human = identities.find((person: { displayName: string }) => person.displayName === "Workspace Member");
  const other = identities.find((person: { displayName: string }) => person.displayName === "David Kennedy");
  const { workspace } = await (await request.post(`${api}/workspaces`, { data: { name: "Session insights", slug: "session-insights" } })).json();
  const agents: Array<{ id: string; displayName: string }> = [];
  for (let index = 0; index < 6; index++) {
    const { identity } = await (await request.post(`${api}/identities`, { data: { type: "agent", displayName: `Session agent ${index}` } })).json();
    agents.push(identity);
  }
  for (const [index, person] of [human, other, ...agents].entries()) expect((await request.post(`${api}/workspaces/${workspace.id}/members`, {
    data: { identityId: person.id, mentionHandle: `session${index}`, ...(index < 2 ? { accessRole: "owner" } : {}) },
  })).ok()).toBe(true);
  const { conversation } = await (await request.post(`${api}/conversations`, { data: {
    workspaceId: workspace.id, name: "Session insights", participantIds: [human, other, ...agents].map(person => person.id),
  } })).json();
  const { message } = await (await request.post(`${api}/conversations/${conversation.id}/messages`, { data: {
    participantId: other.id, body: "Last real message before session updates", to: [],
  } })).json();
  const markers = agents.map((agent, index) => ({
    id: `marker-${index}`, conversationId: conversation.id, participantId: agent.id, actorIdentityId: human.id,
    groupId: "bulk", afterSequence: message.sequence, requestedAt: "2026-12-11T12:00:00.000Z", updatedAt: "2026-12-11T12:00:00.000Z",
    intent: "fresh", outcome: "confirmed", effect: "fresh", context: "excluded", newSessionActivated: true, contextThroughSequence: message.sequence,
    privateSession: "PRIVATE_SESSION_MUST_NOT_RENDER", summary: "PRIVATE_BRIEF_MUST_NOT_RENDER",
  }));
  await page.route("**/local/capabilities", async route => {
    const response = await route.fetch({ url: `http://127.0.0.1:${process.env.MINU_TEST_CONTROL_PORT ?? 58411}/local/capabilities` });
    const capabilities = await response.json();
    await route.fulfill({ json: { ...capabilities, features: { ...capabilities.features, sessionLifecycleMarkers: true } } });
  });
  let denyNextPage = true, allowRead = false, historyReads = 0;
  await page.route(new RegExp(`/local/conversations/${conversation.id}/session-markers(?:\\?.*)?$`), route => {
    historyReads++;
    const query = new URL(route.request().url()).searchParams;
    expect(query.get("fromSequence")).toBe("0");
    expect(query.get("throughSequence")).toBe(String(message.sequence));
    if (query.has("cursor") && denyNextPage) return route.fulfill({ status: 403, json: { error: "Forbidden" } });
    return route.fulfill({ json: { protocolVersion: 25, conversationId: conversation.id, markers,
      nextCursor: JSON.stringify({ afterSequence: message.sequence, requestedAt: markers[0]!.requestedAt, id: "marker-0" }),
      coverage: { explicitActions: true, automaticTransitions: false, compaction: false, retentionLimit: 1000 } } });
  });
  await page.route(`**/conversations/${conversation.id}/read`, route => allowRead ? route.continue()
    : route.fulfill({ status: 503, json: { error: "Hold acknowledgement until marker expansion" } }));
  const mutations: string[] = [];
  page.on("request", req => {
    if (req.method() !== "GET" && /\/local\/conversations\/.*\/(agents|session-markers)/.test(new URL(req.url()).pathname)) mutations.push(req.url());
  });
  const summary = async () => {
    const { summaries } = await (await request.get(`${api}/identities/me/inbox`, { headers: { "x-minu-actor-id": human.id } })).json();
    return summaries.find((item: { conversationId: string }) => item.conversationId === conversation.id);
  };
  try {
    const destination = `/app/workspaces/${workspace.id}/conversations/${conversation.id}`;
    const { launchUrl } = await (await request.get(`${fixture}/control-launch?actor=member&destination=${encodeURIComponent(destination)}`)).json();
    await page.goto(launchUrl);
    const note = page.getByRole("note", { name: "Session update", exact: true });
    await expect(note).toHaveCount(1);
    await expect(page.locator("[data-message-sequence]")).toHaveCount(1);
    await expect(page.getByText(message.body, { exact: true })).toBeInViewport();
    const toggle = note.locator("summary");
    await expect(toggle).toHaveText("6 recorded session updates");
    await toggle.focus(); await page.keyboard.press("Enter");
    await expect(note.locator("details")).toHaveAttribute("open", "");
    await expect(note).toContainText("Earlier conversation context excluded");
    await expect(note).toContainText("Automatic restarts and native compaction are not reported");
    await expect(page.getByText(message.body, { exact: true })).not.toBeInViewport();
    expect((await summary()).count).toBe(1);
    allowRead = true;
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect.poll(async () => (await summary()).readSequence).toBe(message.sequence);
    await expect(page.locator("body")).not.toContainText("PRIVATE_");
    await page.getByRole("button", { name: "Load earlier session updates", exact: true }).click();
    await expect(note).toHaveCount(0);
    const refresh = page.getByRole("button", { name: "Refresh session updates", exact: true });
    await expect(refresh).toBeVisible();
    denyNextPage = false;
    await refresh.click();
    await expect(note).toHaveCount(1);
    expect(historyReads).toBeGreaterThanOrEqual(3);
    expect(mutations).toEqual([]);
    expect((await (await request.get(`${api}/conversations/${conversation.id}/messages`)).json()).messages).toHaveLength(1);
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await expect(note).toHaveCount(1);
    expect((await summary()).count).toBe(0);
  } finally {
    await request.post(`${api}/conversations/${conversation.id}/read`, { headers: { "x-minu-actor-id": human.id }, data: { sequence: message.sequence } });
  }
});
