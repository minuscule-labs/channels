import assert from "node:assert/strict";
import test from "node:test";
import type { RoutineRecord } from "@minu/channels-relay-storage-drizzle";
import { parseBackgroundResult, routineCheckInput } from "../src/routine-background.ts";

const row: RoutineRecord = { id: "own-routine", revision: 7, requestId: "request", workspaceId: "workspace", ownerIdentityId: "owner",
  conversationId: "parent", agentIdentityId: "agent", kind: "prompt", mode: "background", name: "Monitor",
  instructions: "Report new blockers; stop when the release is verified complete.", firstDueAtMs: 0, endsAtMs: null, delegation: null,
  rrule: "FREQ=DAILY", tzid: "UTC", paused: false, nextDueAtMs: 0 };

test("background protocol accepts quiet, report and verified COMPLETE without a stopping opt-in", () => {
  const parse = (reply: string) => parseBackgroundResult(reply, "current");
  assert.deepEqual(parse("NO_UPDATE\nEND current"), { kind: "quiet" });
  assert.deepEqual(parse("REPORT\nNew blocker.\nEND current"), { kind: "report", summary: "New blocker.", complete: false });
  assert.deepEqual(parse("COMPLETE\nRelease verified.\nEND current"), { kind: "report", summary: "Release verified.", complete: true });
  for (const value of ["", "Done", "REPORT\n", "NO_UPDATE\nExplanation", "REPORT\n" + "x".repeat(8001), "COMPLETE\nDone\nEND stale"]) {
    assert.throws(() => parse(value + "\nEND current"));
  }
  assert.throws(() => parse("COMPLETE\nPartial"));
  assert.throws(() => parse("COMPLETE\nOld\nEND stale"));
});

test("private guidance names only this monitor/revision and distinguishes scheduled self-stop from Run now", () => {
  const history = { version: 1 as const, operation: "messages" as const, workspaceId: row.workspaceId, messages: [] };
  const threads = { version: 1 as const, operation: "threads" as const, workspaceId: row.workspaceId, threads: [] };
  const scheduled = routineCheckInput(row, history, threads, true, "current");
  assert.match(scheduled, /own-routine; revision: 7/);
  assert.match(scheduled, /pauses only this routine's matching revision after confirmed publication/);
  assert.match(scheduled, /normal permissions and tools/);
  assert.match(scheduled, /do not restart, extend or delete it or its history/);
  assert.match(routineCheckInput(row, history, threads, false, "current"), /manual result never pauses the schedule/);
});
