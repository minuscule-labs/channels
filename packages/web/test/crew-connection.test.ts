import { afterEach, expect, it, vi } from "vitest";
import { createCrewConnection } from "../src/lib/api";
import { authorityStorageKey, type HostedPageScope } from "../src/lib/hosted-scope";
import { queryKeys } from "../src/lib/query-keys";
import { scopedTeamAccess } from "../src/lib/team-access";

function login(serviceId: string, accountId: string): HostedPageScope {
  const controller = new AbortController();
  return { origin: "https://crew.example", active: true, signal: controller.signal,
    session: { principal: { kind: "account", serviceId, accountId, identityId: "same" },
      account: { accountName: "alex", displayName: "Alex" }, expiresAt: "2099-01-01" },
    expire() { this.active = false; controller.abort(); } };
}
afterEach(() => { vi.unstubAllGlobals(); });

it("keeps colliding IDs, drafts and pending mutations private and evicts only the expired login", async () => {
  const first = login("one", "owner"), second = login("two", "owner");
  const send = vi.fn(async (_: RequestInfo | URL, init?: RequestInit) =>
    Response.json({ workspaces: [{ id: "w", name: new Headers(init?.headers).get("x-minu-team-service") }] }));
  const a = createCrewConnection(first, send), b = createCrewConnection(second, send);
  const key = queryKeys.workspaceConversations("w");
  for (const client of [a, b]) client.cache.setQueryData(key, await client.conversations.listWorkspaces());
  expect(a.cache.getQueryData(key)).toEqual([{ id: "w", name: "one" }]);
  expect(authorityStorageKey(first, "draft:w")).not.toBe(authorityStorageKey(second, "draft:w"));
  a.cache.getMutationCache().build(a.cache, { mutationKey: key });
  expect(b.cache.getMutationCache().getAll()).toHaveLength(0);
  first.expire();
  expect(a.cache.getMutationCache().getAll()).toHaveLength(0);
  expect(a.cache.getQueryData(key)).toBeUndefined();
  expect(b.cache.getQueryData(key)).toEqual([{ id: "w", name: "two" }]);
  await expect(a.conversations.listWorkspaces()).rejects.toMatchObject({ status: 401 });
  expect(send).toHaveBeenCalledTimes(2);
});

it("discards buffered events and delayed management responses after sign-out", async () => {
  const page = login("one", "owner"), onInboxChange = vi.fn();
  const frame = 'event: message.created\ndata: {"value":1}\n\n';
  const a = createCrewConnection(page, async () => new Response(frame + "event: inbox.updated\n\n" + frame));
  const stream = a.conversations.events("same", { onInboxChange })[Symbol.asyncIterator]();
  expect((await stream.next()).done).toBe(false);
  let release!: (response: Response) => void;
  const delayed = new Promise<Response>(resolve => { release = resolve; });
  const send = vi.fn(() => delayed);
  vi.stubGlobal("fetch", send);
  const client = scopedTeamAccess(page.session.principal, page);
  const pending = client.members("w");
  page.expire();
  release(Response.json({ members: [{ displayName: "private" }] }));
  await expect(pending).rejects.toMatchObject({ status: 401 });
  await expect(client.saveProfile("Alex")).rejects.toMatchObject({ status: 401 });
  expect(send).toHaveBeenCalledTimes(1);
  expect((await stream.next()).done).toBe(true);
  expect(onInboxChange).not.toHaveBeenCalled();
});
