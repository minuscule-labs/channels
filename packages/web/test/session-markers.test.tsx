import { describe, expect, test } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { SessionMarker } from "@minu/channels-control/contracts";
import type { ConversationMessage } from "@minu/channels-core/types";
import { ConversationTimeline } from "../src/components/conversation-timeline";
import { groupSessionMarkers, sessionMarkerLabel } from "../src/lib/session-markers";
const participants = [{ id: "builder", type: "agent" as const, displayName: "Builder", status: "active" as const }, { id: "human", type: "human" as const, displayName: "Owner", status: "active" as const }];
const marker = (patch: Partial<SessionMarker> = {}): SessionMarker => ({ id: "marker", conversationId: "conversation", participantId: "builder", actorIdentityId: "human",
  afterSequence: 2, requestedAt: "2026-12-11T12:00:00.000Z", updatedAt: "2026-12-11T12:00:00.000Z", intent: "fresh", outcome: "confirmed", effect: "fresh", context: "excluded", ...patch });
const message = (sequence: number): ConversationMessage => ({ id: `m${sequence}`, conversationId: "conversation", participantId: "human", body: `body-${sequence}`, to: [], sequence, createdAt: "2026-12-11T11:00:00.000Z" });

describe("session timeline markers", () => {
  test("anchors loaded events, deduplicates IDs, keeps group boundaries distinct and never appends off-window events", () => {
    const groups = groupSessionMarkers("conversation", [message(2), message(3)], [marker(), marker(), marker({ id: "same-bulk", groupId: "bulk" }),
      marker({ id: "same-bulk-2", groupId: "bulk" }), marker({ id: "other-window", afterSequence: 1 }), marker({ id: "future", afterSequence: 4 }),
      marker({ id: "empty-boundary", afterSequence: 0 }), marker({ id: "foreign", conversationId: "other" }), marker({ id: "group-other-boundary", groupId: "bulk", afterSequence: 3 })]);
    expect(groups.map(group => [group.afterSequence, group.markers.length])).toEqual([[2, 2], [2, 1], [3, 1]]);
    expect(groups.flatMap(group => group.markers).map(marker => marker.id)).not.toContain("other-window");
    expect(groupSessionMarkers("conversation", [], [marker({ afterSequence: 0 })])).toHaveLength(1);
    expect(groupSessionMarkers("conversation", [message(1)], [marker({ afterSequence: 0 })])).toHaveLength(1);
    expect(groupSessionMarkers("other", [], [marker({ afterSequence: 0 })])).toHaveLength(0);
    expect(groupSessionMarkers("conversation", [message(2)], [marker({ id: "a-later", requestedAt: "2026-12-11T13:00:00.000Z" }),
      marker({ id: "z-earlier" })]).map(group => group.markers[0]!.id)).toEqual(["z-earlier", "a-later"]);
  });
  test("distinguishes same-session restart, recovery, context inclusion and unavailable outcomes", () => {
    expect(sessionMarkerLabel(marker({ intent: "restart", effect: "resumed" }))).toContain("same session resumed");
    expect(sessionMarkerLabel(marker({ intent: "restart", effect: "recovered", context: "included" }))).toContain("public recovery context included");
    expect(sessionMarkerLabel(marker({ intent: "replace", effect: "new_session", context: "available" }))).toContain("enabled");
    expect(sessionMarkerLabel(marker({ intent: "replace", effect: "new_session", context: "included" }))).toContain("included");
    expect(sessionMarkerLabel(marker({ outcome: "unconfirmed", effect: undefined }))).toContain("unconfirmed");
    expect(sessionMarkerLabel(marker({ outcome: "pending", effect: undefined }))).toContain("requested");
    expect(sessionMarkerLabel(marker({ outcome: "failed", effect: undefined }))).toContain("failed");
  });
  test("renders quiet expandable notes between real messages, without making message rows or exposing private fields", () => {
    const first = marker({ id: "first", afterSequence: 1 });
    const grouped = [marker({ groupId: "bulk" }), marker({ id: "second", groupId: "bulk", intent: "restart", effect: "resumed" })];
    const html = renderToStaticMarkup(<ConversationTimeline messages={[message(1), message(2), message(3)]} participants={participants}
      sessionMarkers={[{ ...first, privateSession: "SECRET_SESSION", summary: "SECRET_BRIEF" } as SessionMarker, ...grouped]} conversationId="conversation" />);
    expect(html.match(/data-message-sequence=/g)).toHaveLength(3);
    expect(html.match(/role="note"/g)).toHaveLength(2);
    expect(html).toContain("2 recorded session updates"); expect(html).toContain("same session resumed");
    expect(html).toContain("Automatic restarts and native compaction are not reported");
    expect(html).not.toContain("SECRET"); expect(html).not.toContain("<details open");
    expect(html.indexOf("body-1")).toBeLessThan(html.indexOf("Started fresh"));
    expect(html.indexOf("Started fresh")).toBeLessThan(html.indexOf("body-2"));
    expect(html.indexOf("2 recorded session updates")).toBeLessThan(html.indexOf("body-3"));
  });
});
