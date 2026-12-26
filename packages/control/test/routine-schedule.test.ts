import assert from "node:assert/strict";
import test from "node:test";
import { previewRoutineSchedule } from "../src/routine-schedule.ts";

const at = (time: string) => Date.parse(`2026-12-01T${time}:00Z`);
const schedule = { firstDueAtMs: at("09:00"), intervalMinutes: 15 };

for (const [observed, last, due, skippedCount, next] of [
  ["08:59", undefined, null, 0, "09:00"],
  ["09:00", undefined, "09:00", 0, "09:15"],
  ["09:00", "09:00", null, 0, "09:15"],
  ["10:07", "09:00", "10:00", 3, "10:15"],
  ["10:07", "10:00", null, 0, "10:15"],
  ["09:55", "10:00", null, 0, "10:15"],
] as const) {
  test(`preview at ${observed}, last processed ${last ?? "none"}`, () => {
    const input = Object.freeze({ ...schedule, observedAtMs: at(observed), lastProcessedAtMs: last && at(last) });
    assert.deepEqual(previewRoutineSchedule(input), {
      dueAtMs: due === null ? null : at(due), skippedCount, nextDueAtMs: at(next),
    });
  });
}

test("preserves a sub-minute anchor across midnight and includes the exact boundary", () => {
  const firstDueAtMs = Date.parse("2026-12-01T23:55:13.345Z");
  const second = Date.parse("2026-12-02T00:10:13.345Z");
  const preview = (observedAtMs: number) => previewRoutineSchedule({ ...schedule, firstDueAtMs, observedAtMs });
  assert.deepEqual(preview(second - 1), { dueAtMs: firstDueAtMs, skippedCount: 0, nextDueAtMs: second });
  const expected = { dueAtMs: second, skippedCount: 1, nextDueAtMs: second + 900_000 };
  assert.deepEqual(preview(second), expected);
  assert.deepEqual(preview(second + 1), expected);
});

const maxDate = 8_640_000_000_000_000;

test("skips a large backlog without rounding up one millisecond before a tick", () => {
  assert.deepEqual(previewRoutineSchedule({
    firstDueAtMs: -maxDate, intervalMinutes: 1, observedAtMs: maxDate - 1,
  }), { dueAtMs: maxDate - 60_000, skippedCount: 287_999_999_999, nextDueAtMs: maxDate });
});

test("rejects invalid timestamps, intervals and cursors", () => {
  const input = { ...schedule, observedAtMs: at("10:07") };
  for (const value of [NaN, Infinity, -maxDate - 1, maxDate + 1, 0.5]) {
    for (const field of ["firstDueAtMs", "observedAtMs", "lastProcessedAtMs"]) {
      assert.throws(() => previewRoutineSchedule({ ...input, [field]: value }), RangeError);
    }
  }
  for (const intervalMinutes of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => previewRoutineSchedule({ ...input, intervalMinutes }), RangeError);
  }
  for (const lastProcessedAtMs of [at("08:45"), at("09:15") + 1]) {
    assert.throws(() => previewRoutineSchedule({ ...input, lastProcessedAtMs }), RangeError);
  }
});

test("rejects an unrepresentable next occurrence, including after a rollback", () => {
  const input = { firstDueAtMs: maxDate, intervalMinutes: 1, observedAtMs: maxDate };
  assert.throws(() => previewRoutineSchedule(input), RangeError);
  assert.throws(() => previewRoutineSchedule({ ...input, lastProcessedAtMs: maxDate, observedAtMs: 0 }), RangeError);
});
