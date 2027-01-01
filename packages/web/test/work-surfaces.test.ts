import { describe, expect, it } from "vitest";
import type { LocalTerminalSessions } from "@minu/channels-control/contracts";
import { sharedTerminalTab, attachedTerminalCursor, adjacentWorkTab, closeWorkTab, MAX_WORK_TABS, openWorkTab, preferredTerminalSession, previewSandbox, reconcileWorkTabs, restoreWorkTabs, selectWorkTab, SessionListRequests, validatePreviewUrl, workTabTitle, type WorkTabsState, type WorkTab } from "../src/lib/work-surfaces";

const session = (id: string, state: "running" | "exited" | "stopped", createdAt: string) => ({
  id, state, createdAt, workspaceId: "workspace-1", conversationId: "conversation-1", host: "local" as const,
  firstSequence: 1, nextSequence: 1,
});

it("identifies a shared terminal by its host session when opened from either entry point", () => {
  const item = sharedTerminalTab("conversation-1", "@agent", "terminal-1");
  expect(item).toMatchObject({ conversationId: "conversation-1", title: "Terminal · @agent", id: "terminal:terminal-1" });
  const state = openWorkTab({ tabs: [] }, item);
  expect(openWorkTab(state, { ...item, title: "Terminal 1" }).tabs).toHaveLength(1);
});

describe("preview admission", () => {
  it("accepts loopback HTTP apps and strips fragments", () => {
    expect(validatePreviewUrl("http://localhost:3000/path#secret")).toEqual({ url: "http://localhost:3000/path" });
    expect(validatePreviewUrl("https://app.localhost:4443/").url).toBe("https://app.localhost:4443/");
    expect(validatePreviewUrl("http://[::1]:5173/").url).toBe("http://[::1]:5173/");
  });

  it("rejects plaintext remote, credentialed, and non-HTTP destinations", () => {
    expect(validatePreviewUrl("http://example.com").error).toMatch(/HTTPS/);
    expect(validatePreviewUrl("http://user:pass@localhost:3000").error).toMatch(/credentials/);
    expect(validatePreviewUrl("file:///tmp/index.html").error).toMatch(/HTTP/);
    expect(validatePreviewUrl("http://minu-channels.localhost:3000", "minu-channels.localhost").error).toMatch(/different local hostname/);
  });
});

describe("remote preview policy", () => {
  it("admits HTTPS sites and preserves remote routing fragments without exposing share paths in titles", () => {
    expect(validatePreviewUrl("https://remote.example/page?q=fixture#fragment", "minu-channels.localhost")).toEqual({ url: "https://remote.example/page?q=fixture#fragment" });
    const restored = restoreWorkTabs(JSON.stringify({ tabs: [{ kind: "preview", id: "preview:remote", title: "Remote", input: "https://remote.example/draft", url: "https://remote.example/page#fragment", reload: 0 }] }), "minu-channels.localhost");
    expect(restored.tabs[0]).toMatchObject({ input: "https://remote.example/draft", url: "https://remote.example/page#fragment" });
    expect(workTabTitle({ kind: "preview", id: "preview:remote", title: "Preview", input: "", url: "https://remote.example/capability-fixture#routing", reload: 0 })).toBe("remote.example");
    for (const url of ["http://remote.example/", "https://user:password@remote.example/", "javascript:alert(1)", "https://minu-channels.localhost/"]) {
      expect(validatePreviewUrl(url, "minu-channels.localhost").url).toBeUndefined();
      expect(previewSandbox(url, "minu-channels.localhost")).toBeUndefined();
    }
  });
  it("keeps loopback opaque and grants remote storage without popup or top navigation permission", () => {
    for (const url of ["http://localhost:3000", "https://app.localhost:4443", "https://127.0.0.1", "http://[::1]:3000"]) {
      expect(previewSandbox(url, "minu-channels.localhost")).toBe("allow-forms allow-modals allow-scripts");
    }
    expect(previewSandbox("https://remote.example/", "minu-channels.localhost")).toBe("allow-forms allow-modals allow-scripts allow-same-origin");
  });
});

describe("terminal selection", () => {
  it("prefers the newest running terminal, then newest ended terminal", () => {
    expect(preferredTerminalSession([
      session("ended", "exited", "2026-01-02T00:00:00.000Z"),
      session("old-running", "running", "2026-01-01T00:00:00.000Z"),
      session("new-running", "running", "2026-01-03T00:00:00.000Z"),
    ])?.id).toBe("new-running");
    expect(preferredTerminalSession([session("old", "stopped", "2026-01-01T00:00:00.000Z"), session("new", "exited", "2026-01-02T00:00:00.000Z")])?.id).toBe("new");
  });
});


const terminalTab: WorkTab = { kind: "terminal", id: "terminal:one", sessionId: "one", title: "Terminal 1" };
const previewTab: WorkTab = { kind: "preview", id: "preview:one", title: "Preview 1", input: "http://localhost:3000/draft", url: "http://localhost:3000/app", reload: 2 };

describe("independent work tabs", () => {
  it("switches and restores independent preview drafts, pages and terminal associations", () => {
    const second: WorkTab = { ...previewTab, id: "preview:two", title: "Preview 2", input: "http://localhost:4000/draft", url: "http://localhost:4000/second" };
    let state = openWorkTab(openWorkTab(openWorkTab({ tabs: [] }, terminalTab), previewTab), second);
    state = selectWorkTab(state, previewTab.id);
    expect(state.tabs).toEqual([terminalTab, previewTab, second]);
    const restored = restoreWorkTabs(JSON.stringify(state), "minu-channels.localhost");
    expect(restored.activeId).toBe(previewTab.id);
    expect(restored.tabs[0]).toEqual(terminalTab);
    expect(restored.tabs[1]).toMatchObject({ input: previewTab.input, url: previewTab.url });
    expect(restored.tabs[2]).toMatchObject({ input: second.input, url: second.url });
    expect(workTabTitle(previewTab)).toBe("app · localhost:3000");
  });

  it("closes the selected tab to its neighbor and leaves other tabs untouched", () => {
    const third = { ...previewTab, id: "preview:two" };
    const state = selectWorkTab(openWorkTab(openWorkTab(openWorkTab({ tabs: [] }, terminalTab), previewTab), third), previewTab.id);
    const closed = closeWorkTab(state, previewTab.id);
    expect(closed).toEqual({ tabs: [terminalTab, third], activeId: third.id });
    expect(closeWorkTab(closed, terminalTab.id).activeId).toBe(third.id);
    expect(closeWorkTab(closeWorkTab(closed, terminalTab.id), third.id)).toEqual({ tabs: [], activeId: undefined });
  });

  it("never resurrects closed terminals from a live list; explicit reopen deduplicates the session", () => {
    const state = openWorkTab({ tabs: [] }, terminalTab);
    expect(openWorkTab(state, { ...terminalTab, id: "another-attachment" }).tabs).toHaveLength(1);
    const closed = closeWorkTab(state, terminalTab.id);
    const live = [session("one", "running", "2026-01-01T00:00:00Z")];
    expect(reconcileWorkTabs(restoreWorkTabs(JSON.stringify(closed), "crew.localhost"), live).tabs).toEqual([]);
    expect(openWorkTab(closed, terminalTab)).toEqual(state);
  });

  it("drops stale sessions on reconnect without adopting other sessions or losing previews", () => {
    const state = openWorkTab(openWorkTab({ tabs: [] }, previewTab), terminalTab);
    expect(reconcileWorkTabs(state, [session("new", "running", "2026-01-01")])).toEqual({ tabs: [previewTab], activeId: previewTab.id });
  });

  it("re-admits restored URLs and safely ignores corrupt or unsafe saved tabs", () => {
    expect(restoreWorkTabs("bad JSON", "crew.localhost")).toEqual({ tabs: [] });
    const restored = restoreWorkTabs(JSON.stringify({ tabs: [
      { ...previewTab, url: "http://remote.example/path" },
      { ...previewTab, id: "preview:two", url: "http://user:pass@localhost:3000" },
      { ...terminalTab, id: "<unsafe>" },
    ] }), "crew.localhost");
    expect(restored.tabs).toHaveLength(2);
    expect(restored.tabs.every(tab => tab.kind === "preview" && tab.url === undefined)).toBe(true);
  });

  it("wraps keyboard selection and supports first/last without changing drafts", () => {
    const state = openWorkTab(openWorkTab({ tabs: [] }, terminalTab), previewTab);
    expect(adjacentWorkTab(state, "ArrowRight")).toBe(terminalTab.id);
    expect(adjacentWorkTab(state, "Home")).toBe(terminalTab.id);
    expect(adjacentWorkTab(selectWorkTab(state, terminalTab.id), "ArrowLeft")).toBe(previewTab.id);
    expect(adjacentWorkTab(state, "End")).toBe(previewTab.id);
    expect(adjacentWorkTab(state, "Tab")).toBeUndefined();
  });

  it("bounds simultaneously open surfaces", () => {
    let state: WorkTabsState = { tabs: [] };
    for (let i = 0; i < MAX_WORK_TABS + 1; i++) state = openWorkTab(state, { ...previewTab, id: `preview:${i}` });
    expect(state.tabs).toHaveLength(MAX_WORK_TABS);
    expect(state.activeId).toBe(`preview:${MAX_WORK_TABS - 1}`);
  });
});


function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (cause: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function listHarness() {
  const requests = new SessionListRequests();
  requests.setActive(true);
  let result: LocalTerminalSessions | undefined;
  let loaded = false;
  let work = openWorkTab({ tabs: [] }, { kind: "terminal", id: "terminal:kept", sessionId: "kept", title: "Terminal 1" });
  const applied: LocalTerminalSessions[] = [];
  const errors: unknown[] = [];
  return {
    requests, applied, errors,
    read: () => ({ result, loaded, work }),
    load: (promise: Promise<LocalTerminalSessions>) => requests.load(() => promise, value => {
      applied.push(value); result = value; loaded = true;
      work = reconcileWorkTabs(work, value.sessions);
    }, cause => { errors.push(cause); }),
  };
}

const runningList: LocalTerminalSessions = { sessions: [session("one", "running", "2026-01-01")], support: { state: "available" } };
const exitedList: LocalTerminalSessions = { sessions: [session("one", "exited", "2026-01-01"), session("kept", "running", "2026-01-02")], support: { state: "unavailable", message: "Latest support state" } };

describe("session list ordering", () => {
  it("keeps B-exited after B then A-running, including support, loaded state, tabs and reopen eligibility", async () => {
    const h = listHarness(), a = deferred<LocalTerminalSessions>(), b = deferred<LocalTerminalSessions>();
    const first = h.load(a.promise), second = h.load(b.promise);
    b.resolve(exitedList); await second;
    const afterB = h.read();
    a.resolve(runningList); await first;
    expect(h.applied).toEqual([exitedList]);
    expect(h.read()).toEqual(afterB);
    expect(afterB.loaded).toBe(true);
    expect(afterB.result?.support).toEqual(exitedList.support);
    expect(afterB.work.tabs).toHaveLength(1); // Late A would incorrectly drop this valid tab.
    expect(afterB.result?.sessions.filter(item => item.id === "one" && item.state === "running")).toEqual([]);
    expect(h.errors).toEqual([]);
  });

  it("suppresses a superseded failure after the newer successful list", async () => {
    const h = listHarness(), a = deferred<LocalTerminalSessions>(), b = deferred<LocalTerminalSessions>();
    const first = h.load(a.promise), second = h.load(b.promise);
    b.resolve(exitedList); await second;
    a.reject(new Error("Stale connection failure")); await first;
    expect(h.errors).toEqual([]);
    expect(h.applied).toEqual([exitedList]);
  });

  it("reports the latest failure and still rejects an older success", async () => {
    const h = listHarness(), a = deferred<LocalTerminalSessions>(), b = deferred<LocalTerminalSessions>();
    const first = h.load(a.promise), second = h.load(b.promise);
    const failure = new Error("Current connection failure");
    b.reject(failure); await second;
    a.resolve(runningList); await first;
    expect(h.errors).toEqual([failure]);
    expect(h.applied).toEqual([]);
    expect(h.read().loaded).toBe(false);
  });

  it("invalidates pre-create success and pre-stop/SSE failure while allowing a later refresh", async () => {
    const h = listHarness(), beforeCreate = deferred<LocalTerminalSessions>();
    const first = h.load(beforeCreate.promise);
    h.requests.invalidate(); // Same production policy called at local create admission.
    beforeCreate.resolve(runningList); await first;
    const beforeEvent = deferred<LocalTerminalSessions>();
    const second = h.load(beforeEvent.promise);
    h.requests.invalidate(); // Stop results and attached session events also invalidate.
    beforeEvent.reject(new Error("Old failure")); await second;
    expect(h.applied).toEqual([]);
    expect(h.errors).toEqual([]);
    await h.load(Promise.resolve(exitedList));
    expect(h.applied).toEqual([exitedList]);
  });

  it("drops unmounted results/errors and never revives old requests on remount", async () => {
    const h = listHarness(), a = deferred<LocalTerminalSessions>();
    const first = h.load(a.promise);
    h.requests.setActive(false);
    a.resolve(runningList); await first;
    let invoked = false;
    await h.requests.load(async () => { invoked = true; return runningList; }, () => { throw new Error("Unmounted apply"); }, () => { throw new Error("Unmounted failure"); });
    expect(invoked).toBe(false);
    h.requests.setActive(true);
    const b = deferred<LocalTerminalSessions>(), second = h.load(b.promise);
    h.requests.setActive(false); h.requests.setActive(true);
    b.reject(new Error("Failure from previous mount")); await second;
    expect(h.applied).toEqual([]);
    expect(h.errors).toEqual([]);
    await h.load(Promise.resolve(exitedList));
    expect(h.applied).toEqual([exitedList]);
  });
});


describe("terminal epoch reconnect", () => {
  it("reconnects with zero after a new epoch attaches before any output renders", () => {
    let cursor = { epoch: "before-restart", after: 912 };
    cursor = attachedTerminalCursor(cursor, "after-restart");
    // No output callback runs before the socket disconnects. Reattachment uses this pair.
    const reconnect = new URLSearchParams({ epoch: cursor.epoch, after: String(cursor.after) });
    expect(reconnect.get("epoch")).toBe("after-restart");
    expect(reconnect.get("after")).toBe("0");
    expect(attachedTerminalCursor(cursor, "after-restart")).toEqual(cursor);
  });
  it("retains the rendered sequence when reconnecting within the same epoch", () => {
    expect(attachedTerminalCursor({ epoch: "running", after: 142 }, "running")).toEqual({ epoch: "running", after: 142 });
  });
});
