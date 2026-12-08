import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { cp, readFile, writeFile } from "node:fs/promises";
import { createClient } from "@libsql/client";
import { ConversationClient, ConversationService, createConversationHttpServer, foldSearchText, InMemoryConversationStorage, searchExcerpt,
  type ConversationMessage, type ConversationStorage, type MessageSearchPage } from "@minu/channels-core";
import { backfillMessageSearchText } from "../src/search.ts";
import { defaultConversationMigrationsFolder, DrizzleLibSqlConversationStorage } from "../src/storage.ts";

async function fixture(durable: boolean) {
  const directory = durable ? await mkdtemp(join(tmpdir(), "channels-message-search-")) : undefined;
  const url = directory ? `file:${join(directory, "channels.db")}` : undefined;
  const storage: ConversationStorage = url ? await DrizzleLibSqlConversationStorage.open({ url }) : new InMemoryConversationStorage();
  const service = new ConversationService(storage);
  const human = await service.createIdentity({ type: "human", displayName: "You" });
  const alice = await service.createIdentity({ type: "human", displayName: "Alice" });
  const agent = await service.createIdentity({ type: "agent", displayName: "Agent" });
  const outsider = await service.createIdentity({ type: "human", displayName: "Outsider" });
  const [workspace, foreignWorkspace] = await Promise.all(["search", "foreign"].map(slug => service.createWorkspace({ slug, name: slug })));
  for (const ws of [workspace!, foreignWorkspace!]) {
    for (const [index, person] of [human, alice, agent].entries()) await service.addWorkspaceMember(ws.id, {
      identityId: person.id, mentionHandle: `p${index}`, accessRole: index === 0 ? "owner" : "member" });
  }
  await service.addWorkspaceMember(foreignWorkspace!.id, { identityId: outsider.id, mentionHandle: "outsider", accessRole: "member" });
  const conversation = (workspaceId: string, name: string, participantIds = [human.id, alice.id, agent.id]) =>
    service.createConversation({ workspaceId, name, participantIds });
  const post = (conversationId: string, participantId: string, body: string) => service.createMessage(conversationId, { participantId, body, to: [] });
  return { directory, url, storage, service, human, alice, agent, outsider, workspace: workspace!, foreignWorkspace: foreignWorkspace!, conversation, post };
}

for (const durable of [false, true]) {
  const label = durable ? "SQLite" : "memory";

  test(`${label} message search: scope, threads, matching, snapshots and isolation`, async () => {
    const f = await fixture(durable);
    let storage = f.storage;
    let service = f.service;
    try {
      const planning = await f.conversation(f.workspace.id, "planning");
      const other = await f.conversation(f.workspace.id, "other");
      const foreign = await f.conversation(f.foreignWorkspace.id, "foreign");
      // Excluded from the human's roster: search follows the Workspace read boundary, not per-Conversation participation.
      const unjoined = await f.conversation(f.workspace.id, "unjoined", [f.alice.id]);
      const root = await f.post(planning.id, f.human.id, "Kickoff: Release Planning root");
      const main = await f.post(planning.id, f.alice.id, "Deploy FAILED on src/router.tsx at 100%_done");
      const thread = await service.createThread(planning.id, { actorIdentityId: f.human.id, rootMessageId: root.id });
      const reply = await f.post(thread.id, f.alice.id, "the failed deploy was rolled back");
      const otherHit = await f.post(other.id, f.alice.id, "deploy failed in other");
      const otherThreadRoot = await f.post(other.id, f.human.id, "other root");
      const otherThread = await service.createThread(other.id, { actorIdentityId: f.human.id, rootMessageId: otherThreadRoot.id });
      const otherReply = await f.post(otherThread.id, f.agent.id, "agent reply: deploy failed again");
      const unjoinedHit = await f.post(unjoined.id, f.alice.id, "unjoined deploy failed");
      await f.post(foreign.id, f.alice.id, "foreign deploy failed must never leak");
      await f.post(planning.id, f.alice.id, "only deploy, not the other word");
      const search = (query: string, conversationId?: string, cursor?: string, identityId = f.human.id, workspaceId = f.workspace.id) =>
        service.searchMessages(identityId, workspaceId, { query, ...(conversationId ? { conversationId } : {}), ...(cursor ? { cursor } : {}) });
      const ids = (page: MessageSearchPage) => page.items.map(item => item.id);

      // All terms, any order, case-insensitive, newest first; foreign Workspace excluded.
      const workspaceHits = await search("  failed   DEPLOY ");
      assert.deepEqual(ids(workspaceHits), [unjoinedHit.id, otherReply.id, otherHit.id, reply.id, main.id]);
      assert.equal(workspaceHits.nextCursor, undefined);
      assert.ok(workspaceHits.items.every(item => item.workspaceId === f.workspace.id));

      // Conversation scope: parent plus all of its thread replies, not other Conversations or their threads.
      const scoped = await search("deploy failed", planning.id);
      assert.deepEqual(ids(scoped), [reply.id, main.id]);
      const replyHit = scoped.items[0]!;
      assert.equal(replyHit.conversationId, thread.id);
      assert.equal(replyHit.parentConversationId, planning.id);
      assert.equal(replyHit.rootSequence, root.sequence);
      assert.equal(replyHit.conversationName, "planning");
      assert.equal(replyHit.threadPreview, root.body);
      assert.equal(replyHit.authorName, "Alice");
      assert.equal(replyHit.sequence, reply.sequence);
      assert.equal(replyHit.lifecycle, "active");
      const mainHit = scoped.items[1]!;
      assert.equal(mainHit.conversationId, planning.id);
      assert.equal(mainHit.parentConversationId, undefined);
      assert.equal(mainHit.rootSequence, undefined);

      // The root is copied into the thread context snapshot, but appears once (from its persisted row).
      assert.deepEqual(ids(await search("kickoff")), [root.id]);

      // Literal punctuation, paths and operator-looking text; no LIKE wildcards.
      assert.deepEqual(ids(await search("src/router.tsx")), [main.id]);
      assert.deepEqual(ids(await search("100%_done")), [main.id]);
      assert.deepEqual(ids(await search("%")), [main.id]);
      assert.deepEqual(ids(await search("_")), [main.id]);
      assert.deepEqual(ids(await search("in:planning")), []);
      assert.deepEqual(ids(await search("deploy nomatch")), []);

      // Invalid input is a controlled validation error, not a transcript dump.
      for (const query of ["", "   ", "x".repeat(257), "a\0b", Array.from({ length: 17 }, (_, i) => `t${i}`).join(" ")]) {
        await assert.rejects(search(query), /required|too long|text|too many/);
      }
      // Scope must be a top-level Conversation of this Workspace.
      await assert.rejects(search("deploy", foreign.id), /Conversation not found/);
      await assert.rejects(search("deploy", "missing"), /Conversation not found/);
      await assert.rejects(search("deploy", thread.id), /top-level/);
      // Unauthorized identities.
      await assert.rejects(search("deploy", undefined, undefined, f.agent.id), /active human/);
      await assert.rejects(search("deploy", undefined, undefined, f.outsider.id), /Workspace not found/);
      await assert.rejects(search("deploy", undefined, undefined, f.human.id, "missing"), /Workspace not found/);
      assert.equal((await search("foreign", undefined, undefined, f.outsider.id, f.foreignWorkspace.id)).items.length, 1);

      // Reading is side-effect free: lifecycle, read state and agent cursors are unchanged.
      const until = new Date(Date.now() + 3_600_000).toISOString();
      const now = new Date().toISOString();
      await storage.putConversationLifecycle({ workspaceId: f.workspace.id, conversationId: other.id, state: "snoozed", snoozedUntil: until, createdAt: now, updatedAt: now });
      await storage.putConversationLifecycle({ workspaceId: f.workspace.id, conversationId: planning.id, state: "settled", settledAt: now, createdAt: now, updatedAt: now });
      const inboxBefore = await service.listInbox(f.human.id);
      const lifecycled = await search("deploy failed");
      assert.equal(lifecycled.items.find(item => item.id === otherReply.id)?.lifecycle, "snoozed", "thread replies report the parent lifecycle");
      assert.equal(lifecycled.items.find(item => item.id === reply.id)?.lifecycle, "settled");
      assert.equal((await storage.getConversationLifecycle(other.id))?.state, "snoozed");
      assert.equal((await storage.getConversationLifecycle(planning.id))?.state, "settled");
      assert.deepEqual(await service.listInbox(f.human.id), inboxBefore);
      assert.equal(await storage.getCursor(planning.id, f.agent.id), 0);

      // Historical messages remain searchable after reopening durable storage.
      if (durable && f.url) {
        const expected = await search("deploy failed");
        await storage.close?.();
        storage = await DrizzleLibSqlConversationStorage.open({ url: f.url });
        service = new ConversationService(storage);
        assert.deepEqual(await search("deploy failed"), expected);
      }
    } finally {
      await storage.close?.();
      if (f.directory) await rm(f.directory, { recursive: true, force: true });
    }
  });

  test(`${label} message search: stable keyset pagination bound to its query and scope`, async () => {
    const f = await fixture(durable);
    try {
      const planning = await f.conversation(f.workspace.id, "planning");
      const posted: ConversationMessage[] = [];
      for (let index = 0; index < 55; index++) posted.push(await f.post(planning.id, f.alice.id, `needle ${index} ${"x".repeat(index === 3 ? 1000 : 0)}`));
      const search = (cursor?: string, query = "needle", conversationId?: string) =>
        f.service.searchMessages(f.human.id, f.workspace.id, { query, ...(conversationId ? { conversationId } : {}), ...(cursor ? { cursor } : {}) });
      const first = await search();
      assert.equal(first.items.length, 50);
      assert.ok(first.nextCursor);
      // A newer matching message must not shift or duplicate the following page.
      const late = await f.post(planning.id, f.alice.id, "needle late arrival");
      const second = await search(first.nextCursor);
      assert.equal(second.nextCursor, undefined);
      const paged = [...first.items, ...second.items].map(item => item.id);
      assert.equal(new Set(paged).size, 55);
      const expected = [...posted].sort((a, b) => a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : a.id < b.id ? 1 : -1).map(m => m.id);
      assert.deepEqual(paged, expected);
      assert.ok(!paged.includes(late.id));
      assert.equal((await search()).items[0]!.id, late.id, "a fresh submission sees new arrivals");
      // Bounded plain-text excerpt around the match.
      const long = first.items.find(item => item.id === posted[3]!.id) ?? second.items.find(item => item.id === posted[3]!.id);
      assert.ok(long && long.excerpt.length <= 242 && long.excerpt.startsWith("needle 3"));
      // Cursors are bound to Workspace, scope and terms.
      await assert.rejects(search(first.nextCursor, "NEEDLE x"), /Invalid search cursor/);
      await assert.rejects(search(first.nextCursor, "needle", planning.id), /Invalid search cursor/);
      await assert.rejects(search("not json"), /Invalid search cursor/);
      await assert.rejects(search(JSON.stringify([1, "00000000", new Date().toISOString(), "x"])), /Invalid search cursor/);
      assert.equal((await search(first.nextCursor, "NEEDLE")).items.length, 5, "case-folded terms share a cursor");
    } finally {
      await f.storage.close?.();
      if (f.directory) await rm(f.directory, { recursive: true, force: true });
    }
  });
}

for (const durable of [false, true]) {
  const label = durable ? "SQLite" : "memory";

  test(`${label} message search filters: author, half-open date range, combinations, paging and cursor binding`, async () => {
    const f = await fixture(durable);
    try {
      const planning = await f.conversation(f.workspace.id, "planning");
      const other = await f.conversation(f.workspace.id, "other");
      const foreign = await f.conversation(f.foreignWorkspace.id, "foreign");
      const root = await f.post(planning.id, f.human.id, "needle root");
      const thread = await f.service.createThread(planning.id, { actorIdentityId: f.human.id, rootMessageId: root.id });
      // Interleave authors so an author filter must be applied before the page limit, not to loaded hits.
      const byAlice: ConversationMessage[] = [], byAgent: ConversationMessage[] = [];
      for (let index = 0; index < 55; index++) {
        byAlice.push(await f.post(index % 2 ? other.id : planning.id, f.alice.id, `needle alice ${index}`));
        byAgent.push(await f.post(planning.id, f.agent.id, `needle agent ${index}`));
        // Distinct instants per iteration so date boundaries are unambiguous.
        await new Promise(resolve => setTimeout(resolve, 2));
      }
      const agentReply = await f.post(thread.id, f.agent.id, "needle agent reply in thread");
      await f.post(foreign.id, f.agent.id, "needle foreign agent");
      const search = (input: { query?: string; conversationId?: string; participantId?: string; since?: string; until?: string; cursor?: string },
        workspaceId = f.workspace.id) => f.service.searchMessages(f.human.id, workspaceId, { query: "needle", ...input });
      const ids = (page: MessageSearchPage) => page.items.map(item => item.id);
      const newestFirst = (messages: ConversationMessage[]) => [...messages].sort((a, b) =>
        a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : a.id < b.id ? 1 : -1).map(message => message.id);

      // From: one author over historical pages; agents included; thread replies included; other Workspaces never leak.
      const first = await search({ participantId: f.alice.id });
      assert.equal(first.items.length, 50);
      assert.ok(first.items.every(item => item.participantId === f.alice.id));
      const second = await search({ participantId: f.alice.id, cursor: first.nextCursor });
      assert.equal(second.nextCursor, undefined);
      assert.deepEqual([...ids(first), ...ids(second)], newestFirst(byAlice));
      const agentAll = [...byAgent, agentReply];
      const agentPages = await search({ participantId: f.agent.id });
      assert.deepEqual([...ids(agentPages), ...ids(await search({ participantId: f.agent.id, cursor: agentPages.nextCursor }))], newestFirst(agentAll));
      assert.deepEqual(ids(await search({ participantId: f.agent.id, query: "reply" })), [agentReply.id], "thread replies match the author filter");
      assert.deepEqual(ids(await search({ participantId: f.outsider.id })), [], "a non-member author yields nothing, not an error");
      assert.deepEqual(ids(await search({ participantId: "identity_unknown" })), []);

      // When: since is inclusive, until is exclusive, on the stored instant.
      const pivot = byAlice[20]!;
      const sinceHits = ids(await search({ participantId: f.alice.id, since: pivot.createdAt }));
      assert.ok(sinceHits.includes(pivot.id), "since includes a message at the exact boundary");
      assert.ok(sinceHits.every(id => byAlice.findIndex(m => m.id === id) >= 20 || byAlice.find(m => m.id === id)!.createdAt === pivot.createdAt));
      const untilHits = ids(await search({ participantId: f.alice.id, until: pivot.createdAt }));
      assert.ok(!untilHits.includes(pivot.id), "until excludes a message at the exact boundary");
      assert.ok(untilHits.every(id => byAlice.find(m => m.id === id)!.createdAt < pivot.createdAt));
      // Equivalent non-canonical spelling of the same instant normalizes identically.
      const offsetSpelling = pivot.createdAt.replace("Z", "+00:00");
      assert.deepEqual(ids(await search({ participantId: f.alice.id, since: offsetSpelling })), sinceHits);
      const window = await search({ since: byAlice[10]!.createdAt, until: byAlice[12]!.createdAt });
      assert.ok(window.items.length > 0);
      assert.ok(window.items.every(item => item.createdAt >= byAlice[10]!.createdAt && item.createdAt < byAlice[12]!.createdAt));
      assert.deepEqual(ids(await search({ since: new Date(Date.now() + 86_400_000).toISOString() })), [], "future window is empty");

      // Combined In + From + When, including thread replies of the scoped parent.
      const combined = await search({ conversationId: planning.id, participantId: f.agent.id, since: byAgent[50]!.createdAt });
      assert.deepEqual(ids(combined), newestFirst([...byAgent.slice(50), agentReply]).filter(id =>
        [...byAgent, agentReply].find(m => m.id === id)!.createdAt >= byAgent[50]!.createdAt));
      assert.deepEqual(ids(await search({ conversationId: other.id, participantId: f.agent.id })), []);
      // Workspace isolation holds under every filter.
      assert.ok((await search({ participantId: f.agent.id, query: "foreign" })).items.length === 0);

      // Cursors are bound to every submitted filter value.
      await assert.rejects(search({ participantId: f.agent.id, cursor: first.nextCursor }), /Invalid search cursor/);
      await assert.rejects(search({ cursor: first.nextCursor }), /Invalid search cursor/, "removing a filter invalidates its cursor");
      await assert.rejects(search({ participantId: f.alice.id, since: byAlice[0]!.createdAt, cursor: first.nextCursor }), /Invalid search cursor/);
      await assert.rejects(search({ participantId: f.alice.id, conversationId: planning.id, cursor: first.nextCursor }), /Invalid search cursor/);
      const dated = await search({ until: new Date(Date.now() + 60_000).toISOString() });
      await assert.rejects(search({ until: new Date(Date.now() + 120_000).toISOString(), cursor: dated.nextCursor }), /Invalid search cursor/);

      // Invalid filter values are validation errors.
      for (const bad of [{ participantId: "" }, { since: "yesterday" }, { until: "2026-02-30" }, { since: "2026-13-01T00:00:00Z" },
        { since: byAlice[5]!.createdAt, until: byAlice[5]!.createdAt }, { since: byAlice[6]!.createdAt, until: byAlice[5]!.createdAt }]) {
        await assert.rejects(search(bad), /author|date-time|range is empty/, JSON.stringify(bad));
      }
    } finally {
      await f.storage.close?.();
      if (f.directory) await rm(f.directory, { recursive: true, force: true });
    }
  });

  test(`${label} message search: broader case folding on every insert path, with aligned excerpts`, async () => {
    const f = await fixture(durable);
    try {
      const planning = await f.conversation(f.workspace.id, "planning");
      const title = "ÜBERPRÜFUNG task";
      const resultBody = "ΑΠΟΤΕΛΕΣΜΑ ready";
      // appendMessage: main message and thread reply.
      // A non-hex prefix prevents searchable report URLs with random resource IDs from matching this normalization marker.
      const main = await f.post(planning.id, f.alice.id, "ÉCOLE ПРИВЕТ ΟΔΟΣ İSTANBUL Straße unicodecafe\u0301 🧵");
      const thread = await f.service.createThread(planning.id, { actorIdentityId: f.human.id, rootMessageId: main.id });
      const reply = await f.post(thread.id, f.alice.id, "Ответ в ТРЕДЕ");
      // commitMessage (idempotency key).
      const keyed = await f.service.createMessage(planning.id, { participantId: f.alice.id, body: "ÇA VA keyed", to: [] }, "search-fold-key");
      // commitResponse (agent response to a trigger).
      const { message: response } = await f.service.createResponse(planning.id, { participantId: f.agent.id, body: "ОТВЕТ агента", triggerMessageId: keyed.id, triggerSequence: keyed.sequence });
      // transitionFocusedThread atomically persists a normal result message and parent report.
      await f.service.setAgentTaskPolicy(planning.id, f.human.id, "allowed");
      const task = await f.service.createFocusedTask(planning.id, { actorIdentityId: f.agent.id, agentIdentityId: f.agent.id, rootMessageId: main.id, requestId: "fold-task", title });
      for (const [from, state] of [["pending", "starting"], ["starting", "running"]] as const) {
        await f.service.transitionFocusedTask(task.id, { actorIdentityId: f.agent.id, expectedStates: [from], state });
      }
      const { report } = await f.service.transitionFocusedTask(task.id, { actorIdentityId: f.agent.id, expectedStates: ["running"], state: "completed", resultBody });
      const search = (query: string) => f.service.searchMessages(f.human.id, f.workspace.id, { query });
      const ids = async (query: string) => (await search(query)).items.map(item => item.id);

      assert.deepEqual(await ids("école привет οδοσ istanbul"), [main.id], "Latin, Cyrillic, final sigma and dotted I fold");
      assert.deepEqual(await ids("İstanbul"), [main.id]);
      assert.deepEqual(await ids("тРеДе"), [reply.id], "thread reply");
      assert.deepEqual(await ids("ça va"), [keyed.id], "idempotent commit");
      assert.deepEqual(await ids("ответ"), [response.id, reply.id], "agent response");
      assert.deepEqual(await ids("überprüfung"), [], "thread titles are not duplicate message bodies");
      assert.deepEqual(new Set(await ids("αποτελεσμα")), new Set([report!.id, (await f.service.listMessages(task.id))[0]!.id]), "result and parent report are both searchable");
      // Documented exceptions: no length-changing folds, no normalization (literal code units).
      assert.deepEqual(await ids("STRASSE"), []);
      assert.deepEqual(await ids("unicodecafé"), []);
      assert.deepEqual(await ids("unicodecafe"), [main.id]);
      assert.deepEqual(await ids("🧵"), [main.id]);
      if (durable && f.url) {
        const client = createClient({ url: f.url });
        try {
          const rows = (await client.execute("SELECT id, body, search_text FROM messages")).rows;
          assert.equal(rows.length, 6);
          for (const row of rows) assert.equal(row.search_text, foldSearchText(String(row.body)), `search_text written at insert for ${row.id}`);
        } finally { client.close(); }
      }
      // Excerpt offsets stay aligned after many İ (which plain toLowerCase() would lengthen).
      const aligned = await f.post(planning.id, f.alice.id, `${"İ".repeat(400)} NEEDLE tail`);
      const [hit] = (await search("needle")).items;
      assert.equal(hit!.id, aligned.id);
      assert.match(hit!.excerpt, /NEEDLE tail$/);
      // A long valid term is never cut off: the excerpt holds the whole match (verifier finding 1).
      const longTerm = "A".repeat(200);
      const long = await f.post(planning.id, f.alice.id, `${"p ".repeat(150)}${longTerm}${" tail ".repeat(80)}`);
      const [longHit] = (await search(longTerm.toLowerCase())).items;
      assert.equal(longHit!.id, long.id);
      assert.ok(longHit!.excerpt.includes(longTerm));
      assert.ok(longHit!.excerpt.length <= 242);
    } finally {
      await f.storage.close?.();
      if (f.directory) await rm(f.directory, { recursive: true, force: true });
    }
  });
}

test("search excerpts keep one whole match and whole grapheme clusters at both edges", () => {
  const graphemeStarts = (text: string) => new Set([...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)].map(segment => segment.index));
  // Body offsets of the excerpt's first and last unit, with any … markers removed.
  const edges = (body: string, excerpt: string) => {
    const inner = excerpt.replace(/^…/, "").replace(/…$/, "");
    const start = body.indexOf(inner);
    assert.ok(start >= 0);
    return [start, start + inner.length];
  };
  // Verifier finding 2: the start edge lands inside a ZWJ emoji and moves outward to the cluster start.
  const zwj = `${"x".repeat(161)}👩‍💻${"y".repeat(76)} NEEDLE ${"z".repeat(200)}`;
  const zwjExcerpt = searchExcerpt(zwj, ["needle"]);
  assert.ok(zwjExcerpt.startsWith("…👩‍💻y"));
  for (const offset of edges(zwj, zwjExcerpt)) assert.ok(offset === zwj.length || graphemeStarts(zwj).has(offset), `edge ${offset}`);
  // End edge inside a skin-tone emoji, and both edges among decomposed accents.
  const tone = `${"x".repeat(60)} needle ${"y".repeat(170)}👍🏽${"z".repeat(100)}`;
  const toneExcerpt = searchExcerpt(tone, ["needle"]);
  assert.ok(toneExcerpt.endsWith("👍🏽…"));
  const accents = `${"e\u0301".repeat(60)} needle ${"o\u0308".repeat(120)}`;
  for (const offset of edges(accents, searchExcerpt(accents, ["needle"]))) assert.ok(offset === accents.length || graphemeStarts(accents).has(offset), `edge ${offset}`);
  // Longest allowed term (256 units): whole match plus bounded context (at most 296 units + markers).
  const max = "q".repeat(256);
  const maxExcerpt = searchExcerpt(`${"a ".repeat(200)}${max}${" b".repeat(200)}`, [max]);
  assert.ok(maxExcerpt.includes(max));
  assert.ok(maxExcerpt.length <= 298);
  // Earliest match wins; on a tie the longest term at that position is kept whole.
  const tie = searchExcerpt(`${"a ".repeat(100)}${"k".repeat(230)}${" b".repeat(100)}`, ["k", "k".repeat(230)]);
  assert.ok(tie.includes("k".repeat(230)));
  // Unchanged: short text, ordinary windows and the no-term thread preview.
  assert.equal(searchExcerpt("  short   needle  ", ["needle"]), "short needle");
  assert.equal(searchExcerpt(`${"a".repeat(300)} needle ${"b".repeat(300)}`, ["needle"]).length, 242);
  assert.equal(searchExcerpt("r".repeat(200), [], 120), `${"r".repeat(120)}…`);
  // An oversized cluster (500 stacked marks) is cut at a code point instead of growing the excerpt.
  const stacked = searchExcerpt(`${"x".repeat(100)}a${"\u0301".repeat(500)}${"b".repeat(300)} NEEDLE${"z".repeat(300)}`, ["needle"]);
  assert.ok(stacked.includes("NEEDLE") && stacked.length <= 242);
});

for (const durable of [false, true]) {
  test(`${durable ? "SQLite" : "memory"} conversation-sorted search pages globally across parents and replies`, async () => {
    const f = await fixture(durable);
    try {
      const zulu = await f.conversation(f.workspace.id, "Zulu"), alpha = await f.conversation(f.workspace.id, "alpha");
      const duplicate = await f.conversation(f.workspace.id, "Alpha");
      const privateUse = await f.conversation(f.workspace.id, "\ue000"), emoji = await f.conversation(f.workspace.id, "😀");
      const foreign = await f.conversation(f.foreignWorkspace.id, "A foreign");
      const root = await f.post(alpha.id, f.human.id, "thread root");
      const thread = await f.service.createThread(alpha.id, { actorIdentityId: f.human.id, rootMessageId: root.id });
      const alphaMessages: ConversationMessage[] = [], zuluMessages: ConversationMessage[] = [];
      for (let i = 0; i < 55; i++) {
        zuluMessages.push(await f.post(zulu.id, f.alice.id, `needle z ${i}`));
        alphaMessages.push(await f.post(alpha.id, f.alice.id, `needle a ${i}`));
      }
      alphaMessages.push(await f.post(thread.id, f.alice.id, "needle reply"));
      const duplicateHit = await f.post(duplicate.id, f.alice.id, "needle duplicate name");
      const privateHit = await f.post(privateUse.id, f.alice.id, "needle private use");
      const emojiHit = await f.post(emoji.id, f.alice.id, "needle emoji");
      await f.post(foreign.id, f.alice.id, "needle must not leak");
      const search = (cursor?: string) => f.service.searchMessages(f.human.id, f.workspace.id, { query: "needle", sort: "conversation", cursor });
      const first = await search();
      assert.equal(first.items.length, 50);
      assert.ok(first.items.every(item => (item.parentConversationId ?? item.conversationId) === alpha.id));
      const all = [...first.items];
      let cursor = first.nextCursor;
      while (cursor) { const next = await search(cursor); all.push(...next.items); cursor = next.nextCursor; }
      const newest = (items: ConversationMessage[]) => [...items].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)).map(item => item.id);
      assert.deepEqual(all.map(item => item.id), [...newest(alphaMessages), duplicateHit.id, ...newest(zuluMessages), privateHit.id, emojiHit.id]);
      assert.equal(new Set(all.map(item => item.id)).size, all.length);
      await assert.rejects(() => f.service.searchMessages(f.human.id, f.workspace.id, { query: "needle", cursor: first.nextCursor }), /Invalid search cursor/);
      await assert.rejects(() => f.service.searchMessages(f.human.id, f.workspace.id, { query: "other", sort: "conversation", cursor: first.nextCursor }), /Invalid search cursor/);
      await assert.rejects(() => f.service.searchMessages(f.human.id, f.workspace.id, { query: "needle", sort: "relevance" }), /Invalid search sort/);
    } finally { await f.storage.close?.(); if (f.directory) await rm(f.directory, { recursive: true, force: true }); }
  });
}

test("message search HTTP route requires an authenticated human member and maps errors", async () => {
  const f = await fixture(false);
  const server = await createConversationHttpServer({ service: f.service });
  try {
    const planning = await f.conversation(f.workspace.id, "planning");
    const message = await f.post(planning.id, f.alice.id, "<script>alert(1)</script> needle");
    const client = new ConversationClient(server.endpoint, { serviceToken: server.serviceToken, actorIdentityId: f.human.id });
    const page = await client.searchMessages(f.workspace.id, { query: "needle", conversationId: planning.id });
    assert.deepEqual(page.items.map(item => item.id), [message.id]);
    assert.equal(page.items[0]!.excerpt, "<script>alert(1)</script> needle", "excerpt is raw text; clients render it as text");
    const get = (path: string, actor?: string) => fetch(`${server.endpoint}${path}`, { headers: {
      authorization: `Bearer ${server.serviceToken}`, ...(actor ? { "x-minu-actor-id": actor } : {}) } });
    const base = `/workspaces/${f.workspace.id}/messages/search`;
    const response = await get(`${base}?q=needle`, f.human.id);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.equal((await get(`${base}?q=needle`)).status, 403);
    assert.equal((await get(`${base}?q=needle`, f.agent.id)).status, 400);
    assert.equal((await get(`${base}?q=needle`, f.outsider.id)).status, 404);
    assert.equal((await get(`${base}?q=`, f.human.id)).status, 400);
    assert.equal((await get(`${base}?q=needle&cursor=bad`, f.human.id)).status, 400);
    assert.equal((await get(`/workspaces/${f.foreignWorkspace.id}/messages/search?q=needle&conversationId=${planning.id}`, f.human.id)).status, 404);
    assert.equal((await fetch(`${server.endpoint}${base}?q=needle`, { headers: { "x-minu-actor-id": f.human.id } })).status, 401);
    // Filters travel through the client and route; invalid values are 400.
    const filtered = await client.searchMessages(f.workspace.id, { query: "needle", participantId: f.alice.id, since: message.createdAt,
      until: new Date(Date.parse(message.createdAt) + 1).toISOString() });
    assert.deepEqual(filtered.items.map(item => item.id), [message.id]);
    assert.deepEqual((await client.searchMessages(f.workspace.id, { query: "needle", participantId: f.human.id })).items, []);
    assert.deepEqual((await client.searchMessages(f.workspace.id, { query: "needle", until: message.createdAt })).items, []);
    for (const bad of ["sort=bogus", "participantId=", "since=soon", `since=${encodeURIComponent(message.createdAt)}&until=${encodeURIComponent(message.createdAt)}`]) {
      assert.equal((await get(`${base}?q=needle&${bad}`, f.human.id)).status, 400, bad);
    }
    const zulu = await f.conversation(f.workspace.id, "Zulu"), alpha = await f.conversation(f.workspace.id, "Alpha");
    await f.post(zulu.id, f.alice.id, "needle zulu"); await f.post(alpha.id, f.alice.id, "needle alpha");
    assert.deepEqual((await client.searchMessages(f.workspace.id, { query: "needle", sort: "conversation" })).items.map(item => item.conversationName), ["Alpha", "planning", "Zulu"]);
  } finally { await server.close(); }
});

test("SQLite search_text migration backfills history idempotently across upgrade, reopen and restart", async () => {
  const directory = await mkdtemp(join(tmpdir(), "channels-search-text-upgrade-"));
  const url = `file:${join(directory, "channels.db")}`;
  const before0017 = join(directory, "migrations-0016");
  let storage: DrizzleLibSqlConversationStorage | undefined;
  const client = createClient({ url });
  try {
    await cp(defaultConversationMigrationsFolder(), before0017, { recursive: true });
    const journalPath = join(before0017, "meta", "_journal.json");
    const journal = JSON.parse(await readFile(journalPath, "utf8")) as { entries: Array<{ idx: number }> };
    journal.entries = journal.entries.filter(entry => entry.idx <= 16);
    await writeFile(journalPath, JSON.stringify(journal));
    storage = await DrizzleLibSqlConversationStorage.open({ url, migrationsFolder: before0017 });
    let service = new ConversationService(storage);
    const human = await service.createIdentity({ type: "human" });
    const workspace = await service.createWorkspace({ slug: "upgrade", name: "Upgrade" });
    await client.execute({ sql: "INSERT INTO workspace_members (workspace_id,identity_id,mention_handle,access_role,status,joined_at,updated_at) VALUES (?,?,'owner','owner','active',?,?)",
      args: [workspace.id,human.id,workspace.createdAt,workspace.createdAt] });
    // Seed the previous release's schema directly; current writers also reference newer attribution columns.
    const conversation = { id: "conversation_legacy_search_upgrade" };
    const createdAt = new Date().toISOString();
    await client.execute({ sql: "INSERT INTO conversations (id, workspace_id, name, created_at, next_sequence, roster_revision) VALUES (?, ?, ?, ?, 1, 1)",
      args: [conversation.id, workspace.id, "Upgrade", createdAt] });
    await client.execute({ sql: "INSERT INTO participants (conversation_id, id, type, status, position) VALUES (?, ?, 'human', 'active', 0)",
      args: [conversation.id, human.id] });
    // Pre-0017 rows, written as the previous release did (no search_text column yet).
    const now = Date.now();
    const bodies = ["ÉCOLE Historique", "ПРИВЕТ из прошлого", "ΟΔΟΣ old", "plain ascii OLD", "İSTANBUL old"];
    for (const [index, body] of bodies.entries()) await client.execute({
      sql: "INSERT INTO messages (id, conversation_id, sequence, participant_id, targets_json, body, created_at) VALUES (?, ?, ?, ?, '[]', ?, ?)",
      args: [`message_legacy${index}`, conversation.id, index + 1, human.id, body, new Date(now + index).toISOString()] });
    await client.execute({ sql: "UPDATE conversations SET next_sequence = ? WHERE id = ?", args: [bodies.length + 1, conversation.id] });
    await storage.close();

    // Upgrade: 0017 adds the column and open() fills every historical row before search can run.
    storage = await DrizzleLibSqlConversationStorage.open({ url });
    service = new ConversationService(storage);
    const pending = async () => Number((await client.execute("SELECT count(*) AS n FROM messages WHERE search_text IS NULL")).rows[0]!.n);
    assert.equal(await pending(), 0);
    const ids = async (query: string) => (await service.searchMessages(human.id, workspace.id, { query })).items.map(item => item.id);
    assert.deepEqual(await ids("école"), ["message_legacy0"]);
    assert.deepEqual(await ids("привет"), ["message_legacy1"]);
    assert.deepEqual(await ids("οδοσ"), ["message_legacy2"]);
    assert.deepEqual(await ids("istanbul"), ["message_legacy4"]);
    const fresh = await service.createMessage(conversation.id, { participantId: human.id, body: "NEUE Größe", to: [] });
    assert.deepEqual(await ids("größe"), [fresh.id], "new write is searchable without a backfill");

    // The backfill reads only NULL rows through the partial pending index; a repeat run is a no-op.
    // EXPLAIN leaves a libsql connection on a stale read snapshot, so it gets its own short-lived connection.
    const explain = createClient({ url });
    try {
      const plan = (await explain.execute({ sql: "EXPLAIN QUERY PLAN SELECT id, body FROM messages WHERE search_text IS NULL AND id > ? ORDER BY id LIMIT ?", args: ["", 500] })).rows;
      assert.match(plan.map(row => String(row.detail)).join(" "), /messages_search_text_pending/);
    } finally { explain.close(); }
    assert.equal(await backfillMessageSearchText(client), 0);

    // Rows left NULL (an interrupted backfill, or a write by an older binary after the upgrade) fall back explicitly to
    // ASCII-only folding until the next open fills them; they are never silently dropped from results.
    await client.execute("UPDATE messages SET search_text = NULL WHERE id IN ('message_legacy0', 'message_legacy1', 'message_legacy3')");
    assert.equal(await pending(), 3);
    assert.deepEqual(await ids("historique"), ["message_legacy0"], "ASCII fallback still matches");
    assert.deepEqual(await ids("école"), [], "fallback rows do not claim Unicode folding");
    assert.equal(await backfillMessageSearchText(client, 2), 3, "resumes in bounded batches");
    assert.equal(await pending(), 0);
    assert.deepEqual(await ids("école"), ["message_legacy0"]);

    // Restart: reopen is idempotent and results are unchanged.
    await client.execute("UPDATE messages SET search_text = NULL WHERE id = 'message_legacy1'");
    const expected = ["message_legacy1"];
    await storage.close();
    storage = await DrizzleLibSqlConversationStorage.open({ url });
    service = new ConversationService(storage);
    assert.equal(await pending(), 0);
    assert.deepEqual(await ids("привет"), expected);
    await storage.close();
    storage = await DrizzleLibSqlConversationStorage.open({ url });
    service = new ConversationService(storage);
    assert.deepEqual(await ids("привет"), expected);
    const rows = (await client.execute("SELECT body, search_text FROM messages")).rows;
    for (const row of rows) assert.equal(row.search_text, foldSearchText(String(row.body)));
  } finally {
    client.close();
    await storage?.close();
    await rm(directory, { recursive: true, force: true });
  }
});
