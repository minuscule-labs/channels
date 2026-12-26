import type { LocalTurnFailureNotice } from "@minu/channels-control/contracts";
import type { ConversationMessage, Participant } from "@minu/channels-core/types";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ConversationTimeline } from "../src/components/conversation-timeline";
import { groupTurnFailureNotices, summarizeFailedAgents } from "../src/lib/turn-failure-notices";
import { MessageDeliveryControls, type MessageDeliveryContext } from "../src/components/steering-controls";
import type { DeliveredMessage } from "../src/lib/steering-contract";

const human: Participant = { id: "human-id", type: "human", handle: "owner", displayName: "Owner", status: "active" };
const builder: Participant = { id: "builder-id", type: "agent", handle: "builder", displayName: "Builder", status: "active" };
const legacy: Participant = { id: "legacy-id", type: "agent", handle: "channel", displayName: "Former channel agent", status: "active" };
const attributionParticipants = [human, builder, legacy];
const messages: ConversationMessage[] = [
  {
    id: "historical", conversationId: "conversation-id", sequence: 1, participantId: legacy.id,
    body: "Historical update", to: [builder.id], createdAt: "2025-01-01T10:00:00.000Z",
  },
  {
    id: "broadcast", conversationId: "conversation-id", sequence: 2, participantId: human.id,
    body: "Broadcast", to: ["@conversation"], createdAt: "2025-01-01T10:01:00.000Z",
  },
  {
    id: "continuation", conversationId: "conversation-id", sequence: 3, participantId: human.id,
    body: "Continued broadcast", to: ["@conversation"], createdAt: "2025-01-01T10:01:10.000Z",
  },
];

function render(participants: Participant[]) {
  return renderToStaticMarkup(<ConversationTimeline messages={messages} participants={participants} attributionParticipants={attributionParticipants} />);
}

describe("Conversation broadcast labels", () => {
  it.each([human, builder])("omits visible sequence labels for $type messages while retaining navigation anchors", participant => {
    const message = { ...messages[1]!, sequence: 71, participantId: participant.id };
    const html = renderToStaticMarkup(<ConversationTimeline messages={[message]} participants={[human, builder]} />);
    expect(html).not.toContain('>#71<');
    expect(html).toContain('data-message-sequence="71"');
    expect(html).toContain(`aria-label="Message 71 from ${participant.displayName}"`);
    expect(html).toContain(message.createdAt);
  });
  it("renders a name-only sent Skill badge while retaining revision metadata on the message", () => {
    const message: ConversationMessage = { ...messages[1]!, authoredInvocationId: "invocation",
      authoredSkill: { name: "Development Playbook", documentId: "skill-doc", source: "workspace", revision: 7 } };
    const html = renderToStaticMarkup(<ConversationTimeline messages={[message]} participants={[human, builder]} />);
    expect(html).toContain('aria-label="Attached skill"');
    expect(html).toContain("Development Playbook");
    expect(html).not.toContain("· r7");
    expect(html).not.toContain("skill-doc");
    expect(message.authoredSkill?.revision).toBe(7);
  });
  it("ignores Workspace-only collisions while retaining historical author and recipient labels", () => {
    const html = render([human, builder]);
    expect(html.match(/>to @channel</g)).toHaveLength(2);
    expect(html).not.toContain(">to @conversation<");
    expect(html).toContain("Former channel agent");
    expect(html).toContain(">to @builder<");
  });

  it("restores @channel after removing a collision from the roster, without losing attribution", () => {
    const before = render([human, builder, legacy]);
    expect(before.match(/>to @conversation</g)).toHaveLength(2);
    const after = render([human, builder]);
    expect(after.match(/>to @channel</g)).toHaveLength(2);
    expect(after).toContain("Former channel agent");
    expect(after).not.toContain(">to @conversation<");
  });

  it("retains the explicit fallback for a disabled collision still in the roster", () => {
    const html = render([human, builder, { ...legacy, status: "disabled" }]);
    expect(html.match(/>to @conversation</g)).toHaveLength(2);
    expect(html).not.toContain(">to @channel<");
  });

  it("anchors a short clickable issue notice after its triggering message while keeping details gated", () => {
    const notice: LocalTurnFailureNotice = {
      participant: { identityId: builder.id, displayLabel: "Builder" },
      triggerSequence: 2,
      failedAt: "2025-01-01T10:02:00.000Z",
    };
    const ownerHtml = renderToStaticMarkup(<ConversationTimeline
      messages={messages}
      participants={[human, builder]}
      turnFailureNotices={[notice]}
      canOpenIssueDetails
      onViewIssueDetails={() => undefined}
    />);
    expect(ownerHtml).toContain('aria-label="View Runtime issue details for Builder"');
    expect(ownerHtml).toContain("Something went wrong with Builder");
    expect(ownerHtml).toContain("View details");
    expect(ownerHtml.indexOf("Broadcast")).toBeLessThan(ownerHtml.indexOf("Something went wrong with Builder"));
    expect(ownerHtml.indexOf("Something went wrong with Builder")).toBeLessThan(ownerHtml.indexOf("Continued broadcast"));

    const memberHtml = renderToStaticMarkup(<ConversationTimeline
      messages={messages}
      participants={[human, builder]}
      turnFailureNotices={[notice]}
    />);
    expect(memberHtml).toContain('aria-label="Issue notice for Builder"');
    expect(memberHtml).toContain("An owner or admin can review the details.");
    expect(memberHtml).not.toContain('aria-label="View Runtime issue details for Builder"');
  });

  it("keeps only the latest retry notice per agent and loaded trigger, without appending old failures", () => {
    const notice: LocalTurnFailureNotice = { participant: { identityId: builder.id, displayLabel: "Builder" },
      triggerSequence: 2, failedAt: "2025-01-01T10:02:00.000Z" };
    const latest = { ...notice, failedAt: "2025-01-01T10:03:00.000Z" };
    const html = renderToStaticMarkup(<ConversationTimeline messages={messages} participants={[human, builder]}
      turnFailureNotices={[latest, notice, latest,
        { ...notice, triggerSequence: 1 },
        { ...notice, participant: { identityId: "other-agent", displayLabel: "Other agent" } },
        { ...notice, triggerSequence: 99, participant: { identityId: "unloaded", displayLabel: "Unloaded trigger" } }]} />);
    // Trigger 1 keeps Builder's own notice; trigger 2 collapses Builder + Other agent into one summary.
    expect(html.match(/Something went wrong with Builder/g)).toHaveLength(1);
    expect(html.match(/Something went wrong with 2 agents/g)).toHaveLength(1);
    expect(html).toContain("Runtime turns failed for Other agent and Builder.");
    expect(html).not.toContain("Unloaded trigger");
    expect(html.match(/dateTime="2025-01-01T10:03:00.000Z"/g)).toHaveLength(2); // summary + Builder's latest row
    // Builder's superseded trigger-2 retry is gone: 10:02 remains only on trigger 1 and Other agent's row.
    expect(html.match(/dateTime="2025-01-01T10:02:00.000Z"/g)).toHaveLength(2);
    expect(html.indexOf("Historical update")).toBeLessThan(html.indexOf("Something went wrong with Builder"));
    expect(html.indexOf("Something went wrong with Builder")).toBeLessThan(html.indexOf("Broadcast"));
    expect(html.indexOf("Broadcast")).toBeLessThan(html.indexOf("Something went wrong with 2 agents"));
    expect(html.indexOf("Something went wrong with 2 agents")).toBeLessThan(html.indexOf("Continued broadcast"));
    const empty = renderToStaticMarkup(<ConversationTimeline messages={[]} participants={[human, builder]}
      turnFailureNotices={[notice]} hideEmptyState />);
    expect(empty).toBe("");
  });

  it("collapses several agents failing one trigger into a single summary with per-agent detail targets", () => {
    const failed = (index: number, minute: number): LocalTurnFailureNotice => ({
      participant: { identityId: `agent-${index}`, displayLabel: `Agent ${index}` },
      triggerSequence: 2, failedAt: `2025-01-01T10:0${minute}:00.000Z`,
    });
    const notices = [failed(0, 2), failed(1, 4), failed(2, 3), failed(3, 2), failed(4, 2)];
    const ownerHtml = renderToStaticMarkup(<ConversationTimeline messages={messages} participants={[human, builder]}
      turnFailureNotices={notices} canOpenIssueDetails onViewIssueDetails={() => undefined} />);
    expect(ownerHtml.match(/aria-label="Issue notices for 5 agents"/g)).toHaveLength(1);
    expect(ownerHtml).toContain("Something went wrong with 5 agents");
    expect(ownerHtml).toContain("Runtime turns failed for Agent 0, Agent 3, Agent 4 and 2 others.</p>");
    expect(ownerHtml).toMatch(/<time[^>]*dateTime="2025-01-01T10:04:00.000Z"[^>]*>[^<]*<\/time><\/div><p/); // latest failure in summary
    expect(ownerHtml).toMatch(/<button type="button"[^>]*aria-expanded="false" aria-controls="([^"]+)"[^>]*>.*Show 5 issues<\/button><ul id="\1" hidden=""/);
    for (let index = 0; index < 5; index += 1) {
      expect(ownerHtml.match(new RegExp(`aria-label="View Runtime issue details for Agent ${index}"`, "g"))).toHaveLength(1);
    }
    expect(ownerHtml).not.toContain("Something went wrong with Agent");
    expect(ownerHtml).not.toContain("An owner or admin can review the details.");

    const memberHtml = renderToStaticMarkup(<ConversationTimeline messages={messages} participants={[human, builder]}
      turnFailureNotices={notices} />);
    expect(memberHtml).toContain("An owner or admin can review the details.");
    expect(memberHtml).not.toContain("View Runtime issue details");
    expect(memberHtml).toContain("Show 5 issues");
  });

  it("groups only loaded triggers and keeps each agent's latest retry, regardless of idle status", () => {
    const notice = (identityId: string, triggerSequence: number, failedAt: string): LocalTurnFailureNotice =>
      ({ participant: { identityId, displayLabel: identityId }, triggerSequence, failedAt });
    const groups = groupTurnFailureNotices(messages, [
      notice("b", 2, "2025-01-01T10:05:00.000Z"),
      notice("a", 2, "2025-01-01T10:02:00.000Z"),
      notice("a", 2, "2025-01-01T10:04:00.000Z"),
      notice("a", 2, "2025-01-01T10:03:00.000Z"),
      notice("a", 1, "2025-01-01T10:01:00.000Z"),
      notice("c", 99, "2025-01-01T10:06:00.000Z"),
    ]);
    expect([...groups.keys()]).toEqual([1, 2]);
    expect(groups.get(1)!.map(item => item.failedAt)).toEqual(["2025-01-01T10:01:00.000Z"]);
    expect(groups.get(2)!.map(item => `${item.participant.identityId}@${item.failedAt.slice(14, 16)}`)).toEqual(["a@04", "b@05"]);
    expect(groupTurnFailureNotices([], [notice("a", 1, "2025-01-01T10:01:00.000Z")]).size).toBe(0);
    expect(summarizeFailedAgents([notice("a", 1, ""), notice("b", 1, "")])).toBe("a and b");
    expect(summarizeFailedAgents([notice("a", 1, ""), notice("b", 1, ""), notice("c", 1, "")])).toBe("a, b and c");
    expect(summarizeFailedAgents(["a", "b", "c", "d"].map(id => notice(id, 1, "")))).toBe("a, b, c and 1 other");
  });

  it("keeps thread creation on parent timelines and offers copy menus in threads", () => {
    const thread = {
      id: "thread-scope", workspaceId: "workspace-id", name: "Thread", participants: [human, builder],
      rosterRevision: 1, createdAt: messages[0]!.createdAt, replyCount: 2,
      thread: { parentConversationId: "conversation-id", rootMessageId: messages[0]!.id, context: [messages[0]!] },
    };
    const parent = (threadCreation?: "ready" | "pending") => renderToStaticMarkup(
      <ConversationTimeline messages={messages} participants={[human, builder]} threads={[thread]}
        onOpenThread={() => undefined} onCopy={() => undefined} threadCreation={threadCreation} />,
    );
    const html = parent();
    expect(html).toContain("2 replies");
    const replyLink = html.match(/<button\b(?=[^>]*aria-label="Open thread)[\s\S]*?<\/button>/)![0];
    expect(replyLink.replace(/<[^>]*>/g, "")).toBe("2 replies");
    expect(replyLink).toContain('title="Thread"');
    expect(html).toContain('aria-label="Open thread for message 1"');
    expect(html.match(/aria-label="Open actions for message \d+"/g)).toHaveLength(messages.length);
    expect(html.match(/aria-haspopup="menu"/g)).toHaveLength(messages.length);
    expect(html).not.toContain("Start thread on message");
    const ready = parent("ready");
    expect(ready).not.toContain("Start thread on message 1");
    expect(ready).toContain("Start thread on message 2");
    expect(parent("pending").match(/<button[^>]*aria-label="Start thread on message 2"[^>]*>/)?.[0]).toContain("disabled=");
    const replies = renderToStaticMarkup(<ConversationTimeline messages={messages} participants={[human, builder]} onCopy={() => undefined} />);
    expect(replies.match(/aria-label="Open actions for message \d+"/g)).toHaveLength(messages.length);
    expect(replies).not.toContain("Open thread for message");
    expect(renderToStaticMarkup(<ConversationTimeline messages={[]} participants={[human, builder]} hideEmptyState />)).toBe("");
  });
});

describe("Thread unread discovery", () => {
  it("keeps discussion and multiple delegated threads on their shared starting message", () => {
    const base = { workspaceId: "workspace", participants: [human, builder], rosterRevision: 1,
      createdAt: messages[0]!.createdAt, replyCount: 2,
      thread: { parentConversationId: "conversation-id", rootMessageId: messages[0]!.id, context: [] } };
    const task = { creatorIdentityId: builder.id, initiator: "agent" as const, agentIdentityId: builder.id,
      inputMessageId: messages[0]!.id, state: "completed" as const };
    const threads = [{ ...base, id: "discussion", name: "Thread #1" },
      { ...base, id: "review", name: "Review", thread: { ...base.thread, task } },
      { ...base, id: "verify", name: "Verify", thread: { ...base.thread, task } }];
    const html = renderToStaticMarkup(<ConversationTimeline messages={messages} participants={[human, builder]}
      threads={threads} threadUnread={new Map([["review", { count: 2 }], ["verify", { count: 1 }]])} onOpenThread={() => undefined} />);
    expect(html).toContain('aria-label="Open thread for message 1"');
    expect(html).toContain('aria-label="Open thread Review for message 1"');
    expect(html).toContain('aria-label="Open thread Verify for message 1"');
    expect(html).toContain('aria-label="2 unread replies"');
    expect(html).toContain('aria-label="1 unread reply"');
    expect(html.indexOf("Open thread Verify")).toBeLessThan(html.indexOf('aria-label="Message 2'));
  });
  it("renders server counts beside links without showing zero or loading badges", () => {
    const thread = { id: "child", workspaceId: "workspace", name: "Thread", participants: [human, builder], rosterRevision: 1,
      createdAt: messages[0]!.createdAt, replyCount: 2,
      thread: { parentConversationId: "conversation-id", rootMessageId: messages[0]!.id, context: [] } };
    const show = (count?: number) => renderToStaticMarkup(<ConversationTimeline messages={messages} participants={[human, builder]}
      threads={[thread]} threadUnread={count === undefined ? undefined : new Map([[thread.id, { count }]])} onOpenThread={() => undefined} />);
    expect(show(2)).toContain('aria-label="2 unread replies"');
    expect(show(2)).toContain('aria-describedby=');
    expect(show(0)).not.toContain('unread replies');
    expect(show(0)).toContain('>2 replies</span>');
    expect(show()).not.toContain('unread replies');
    expect(show()).toContain('>2 replies</span>');
  });
});

describe("Message delivery controls", () => {
  const viewer = human.id;
  const pending = { revision: 2, kind: "queued" as const, state: "pending" as const, editable: true };
  const control = { editPendingMessage: async () => messages[1]!, cancelPendingMessage: async () => messages[1]!, conversationMessages: async () => [] };
  const row = (message: DeliveredMessage, pendingControl: typeof control | null = control) => {
    const context: MessageDeliveryContext = { viewerId: viewer, conversationId: "conversation-id", participants: [human, builder], pending: pendingControl ?? undefined, projectionReady: true, onMessage() {} };
    return renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}>
      <ConversationTimeline messages={[message]} participants={[human, builder]}
        renderMessageDelivery={(item, slots) => <MessageDeliveryControls message={item} context={context} row={slots} />} />
    </QueryClientProvider>);
  };
  const base: DeliveredMessage = { ...messages[1]!, id: "queued", sequence: 4, to: [builder.id], delivery: pending };

  it("labels Queued in message metadata and moves author Edit/Cancel into the actions menu", () => {
    const html = row(base);
    expect(html).toMatch(/<div data-message-metadata="true"[^>]*>[\s\S]*?<span data-delivery-status="true"[^>]*>Queued<\/span>/);
    // Edit and Cancel live in the menu, so the author always gets its trigger; no inline buttons.
    expect(html).toContain('aria-label="Open actions for message 4"');
    expect(html).not.toContain("Edit queued message");
    expect(html).not.toContain("Cancel queued message");
    expect(html).not.toContain("Steer");
    expect(row(base, null)).not.toContain('aria-label="Open actions for message 4"');
  });

  it("makes the author's Queued status a lazy delivery popup trigger, never a message-menu action", () => {
    const steering = { steeringEligibility: async () => { throw new Error("only read when the popup opens"); }, submitSteering: async () => { throw new Error("unused"); }, steeringReceipt: async () => { throw new Error("unused"); } };
    const render = (message: DeliveredMessage, participants = [human, builder], viewerId = viewer) => {
      const context: MessageDeliveryContext = { viewerId, conversationId: "conversation-id", participants, pending: control, steering,
        agents: [{ identityId: builder.id, state: "running", activity: { phase: "running", triggerSequence: 3 } }], projectionReady: true, onMessage() {} };
      return renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}>
        <ConversationTimeline messages={[message]} participants={participants}
          renderMessageDelivery={(item, slots) => <MessageDeliveryControls message={item} context={context} row={slots} />} />
      </QueryClientProvider>);
    };
    const html = render(base);
    expect(html).toMatch(/<div data-message-metadata="true"[^>]*>[\s\S]*?<button type="button" data-delivery-status="true"[^>]*aria-label="Queued: delivery options for message 4"/);
    expect(html).toContain('aria-label="Open actions for message 4"');
    // The popup and its Steer action render only on open.
    expect(html).not.toContain("Steer");
    expect(html).not.toContain("current turn");
    // Peers, several recipients and non-agent recipients keep the plain label.
    for (const plain of [render(base, [human, builder], "someone-else"), render({ ...base, to: [builder.id, human.id] }), render({ ...base, to: [human.id] })]) {
      expect(plain).toMatch(/<span data-delivery-status="true"[^>]*>Queued<\/span>/);
      expect(plain).not.toContain("delivery options");
    }
  });

  it("keeps Queued in metadata on continuation rows, with the ordinary gutter time", () => {
    const first: DeliveredMessage = { ...base, id: "first", sequence: 3, createdAt: "2025-01-01T10:01:00.000Z", delivery: undefined };
    const context: MessageDeliveryContext = { viewerId: viewer, conversationId: "conversation-id", participants: [human, builder], pending: control, projectionReady: true, onMessage() {} };
    const html = renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}>
      <ConversationTimeline messages={[first, base]} participants={[human, builder]}
        renderMessageDelivery={(item, slots) => <MessageDeliveryControls message={item} context={context} row={slots} />} />
    </QueryClientProvider>);
    const continuation = html.slice(html.indexOf('data-message-sequence="4"'));
    expect(continuation).not.toContain("<strong");
    const timeClasses = continuation.match(/<time class="([^"]*)"[^>]*>[^<]+<\/time>/)?.[1].split(/\s+/);
    expect(timeClasses).toEqual(expect.arrayContaining(["w-8", "shrink-0", "text-transparent"]));
    expect(continuation).toMatch(/<div data-message-metadata="true"[^>]*><span[^>]*><span data-delivery-status="true"[^>]*>Queued<\/span>/);
  });

  it("states the authored-skill limit instead of offering mutations", () => {
    const html = row({ ...base, authoredInvocationId: "invocation", authoredSkill: { name: "Playbook", documentId: "doc", source: "workspace", revision: 1 } });
    expect(html).toContain("Skill requests can’t be edited yet.");
    expect(html).toContain(">Queued</span>");
    expect(html).not.toContain('aria-label="Open actions for message 4"');
  });

  it("keeps canceled records visible and labels steering receipts honestly", () => {
    const canceled = row({ ...base, delivery: { ...pending, state: "canceled", editable: false } });
    expect(canceled).toContain('data-delivery-state="canceled"');
    expect(canceled).toContain(">Canceled</span>");
    expect(canceled).not.toContain("Queued");
    const accepted = row({ ...base, delivery: { revision: 3, kind: "steering", state: "sealed", editable: false,
      receipt: { requestId: "r", messageId: "queued", participantId: builder.id, state: "accepted" } } });
    expect(accepted).toContain("Accepted by Runtime");
    // Success is just the compact status: no explanatory tooltip.
    expect(accepted).toContain('role="status" aria-atomic="true" class="text-[11px] text-[var(--accent)]">Accepted by Runtime</span>');
    expect(accepted).not.toContain("title=");
    // Ordinary queued and canceled statuses stay plain text.
    expect(canceled).not.toContain('role="status"');
  });
});
