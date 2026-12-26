import assert from "node:assert/strict";
import test from "node:test";
import { calendarStart, repeatPattern, routineSchedule, wallTime, workweek } from "../src/routine-calendar.ts";

const ny = "America/New_York";
const daily = "FREQ=DAILY";
const monthly = "FREQ=MONTHLY";

for (const [name, tzid, rrule, start, expected] of [
  ["spring", ny, daily, "03-07T09:00", ["03-07T14:00", "03-08T13:00", "03-09T13:00"]],
  ["fall", ny, daily, "10-31T09:00", ["10-31T13:00", "11-01T14:00", "11-02T14:00"]],
  ["omit a DST gap", ny, daily, "03-07T02:30", ["03-07T07:30", "03-09T06:30", "03-10T06:30"]],
  ["first instance of a repeated hour", ny, daily, "10-31T01:30", ["10-31T05:30", "11-01T05:30", "11-02T06:30"]],
  ["weekdays", ny, workweek, "03-06T09:00", ["03-06T14:00", "03-09T13:00", "03-10T13:00"]],
  ["selected days", ny, "FREQ=WEEKLY;BYDAY=MO,FR", "03-07T09:00", ["03-09T13:00", "03-13T13:00", "03-16T13:00"]],
  ["skip short months", ny, monthly, "01-31T09:00", ["01-31T14:00", "03-31T13:00", "05-31T13:00"]],
  ["fractional offset", "Asia/Kathmandu", daily, "03-07T09:00", ["03-07T03:15", "03-08T03:15", "03-09T03:15"]],
] as const) {
  test(`calendar preview and catch-up: ${name}`, () => {
    const [first, second, third] = expected.map(time => Date.parse(`2026-${time}Z`));
    const firstDueAtMs = calendarStart(`2026-${start}`, tzid, rrule);
    assert.equal(firstDueAtMs, first);
    const schedule = routineSchedule({ firstDueAtMs, tzid, rrule });
    assert.equal(schedule.next(first - 1), first);
    assert.equal(schedule.next(first), second);
    assert.deepEqual(schedule.due(first, second - 1), { dueAtMs: first, nextDueAtMs: second, skippedCount: 0 });
    assert.deepEqual(schedule.due(first, second), { dueAtMs: second, nextDueAtMs: third, skippedCount: 1 });
    assert.deepEqual(schedule.due(second, first), { dueAtMs: null, nextDueAtMs: second, skippedCount: 0 });
    assert.equal(schedule.due(second, second + 1).skippedCount, 0);
  });
}

test("elapsed 24 hours remains 24 hours across DST, preserving fractional seconds", () => {
  const firstDueAtMs = Date.parse("2026-03-07T14:00:00.123Z");
  const schedule = routineSchedule({ firstDueAtMs, tzid: "UTC", rrule: "FREQ=MINUTELY;INTERVAL=1440" });
  const second = schedule.next(firstDueAtMs);
  assert.equal(second, firstDueAtMs + 86_400_000);
  assert.equal(wallTime(second, ny), "2026-03-08T10:00");
});

test("counts only missed days after the cursor across multiple bounded windows", () => {
  const firstDueAtMs = Date.parse("2010-01-01T09:00Z");
  const schedule = routineSchedule({ firstDueAtMs, tzid: "UTC", rrule: daily });
  const pending = Date.parse("2016-01-01T09:00Z");
  const latest = Date.parse("2026-01-01T09:00Z");
  assert.deepEqual(schedule.due(pending, latest + 1000), {
    dueAtMs: latest, nextDueAtMs: latest + 86_400_000, skippedCount: 3653,
  });
});

test("rejects bad anchors, injected properties and unsupported or unbounded rules", () => {
  for (const value of ["FREQ=SECONDLY", "FREQ=MINUTELY;INTERVAL=0", "FREQ=MINUTELY;INTERVAL=9007199254740992",
    "FREQ=WEEKLY;BYDAY=MO,MO", "FREQ=WEEKLY;BYDAY=XX", "FREQ=WEEKLY;BYDAY=", "FREQ=DAILY\nEXDATE:20260308",
    "FREQ=DAILY;COUNT=1", "FREQ=DAILY;BYHOUR=3"]) assert.throws(() => repeatPattern(value), RangeError);
  for (const start of ["2026-03-08T02:30", "2026-02-30T09:00", "2026-03-07T24:30"]) {
    assert.throws(() => calendarStart(start, ny, daily));
  }
  for (const zone of ["+05:00", "America/Unknown", "UTC\nRRULE:FREQ=DAILY"]) {
    assert.throws(() => calendarStart("2026-03-07T09:00", zone, daily));
  }
  assert.throws(() => routineSchedule({ firstDueAtMs: Date.parse("2026-11-01T06:30Z"), tzid: ny, rrule: daily }));
});
