import { RRuleTemporal } from "rrule-temporal";
import type { RoutineSchedule } from "./contracts.ts";
import { previewRoutineSchedule } from "./routine-schedule.ts";

export const weekdays = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as const;
export const workweek = "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR";

// The editor emits only these forms. Never pass arbitrary iCalendar text to the parser.
export function repeatPattern(rrule: string) {
  const interval = /^FREQ=MINUTELY;INTERVAL=([1-9]\d{0,15})$/.exec(rrule);
  if (interval && Number.isSafeInteger(Number(interval[1]))) {
    return { kind: "interval" as const, minutes: Number(interval[1]) };
  }
  if (rrule === "FREQ=DAILY") return { kind: "daily" as const };
  if (rrule === "FREQ=MONTHLY") return { kind: "monthly" as const };
  const days = rrule.slice("FREQ=WEEKLY;BYDAY=".length).split(",");
  const ordered = weekdays.filter(day => days.includes(day));
  if (ordered.length && rrule === `FREQ=WEEKLY;BYDAY=${ordered.join(",")}`) {
    return { kind: "weekly" as const, days: ordered };
  }
  throw new RangeError("Unsupported routine recurrence");
}

/** Wall time in the schedule's zone, not the browser or daemon zone. */
export function wallTime(atMs: number, tzid: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tzid, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(atMs);
  const field = (type: string) => parts.find(p => p.type === type)!.value;
  return `${field("year")}-${field("month")}-${field("day")}T${field("hour")}:${field("minute")}`;
}

function calendar(start: string, tzid: string, rrule: string) {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(start) || start < "1970" || start >= "9999"
    || !/^[A-Za-z][A-Za-z0-9_+\-/]{0,79}$/.test(tzid) || repeatPattern(rrule).kind === "interval") {
    throw new RangeError("Invalid calendar schedule");
  }
  const rule = new RRuleTemporal({
    rruleString: `DTSTART;TZID=${tzid}:${start.replace(/[-:]/g, "")}00\nRRULE:${rrule}`,
    strict: true,
  });
  const anchor = rule.options().dtstart.epochMilliseconds;
  // Reject a nonexistent initial wall time instead of silently shifting every later occurrence.
  if (wallTime(anchor, tzid) !== start) throw new RangeError("Invalid local start time");
  return { rule, anchor };
}

/** An end time is a wall-clock boundary, never aligned to a scheduled weekday. */
export function calendarEnd(end: string, tzid: string): number {
  return calendar(end, tzid, "FREQ=DAILY").anchor;
}

/** Align a weekly start to the first selected day on or after the date entered. */
export function calendarStart(start: string, tzid: string, rrule: string): number {
  const { rule, anchor } = calendar(start, tzid, rrule);
  const first = rule.next(new Date(anchor), true);
  if (!first) throw new RangeError("No first occurrence");
  return first.epochMilliseconds;
}

export function sameSchedule(a: RoutineSchedule, b: RoutineSchedule) {
  return a.firstDueAtMs === b.firstDueAtMs && a.tzid === b.tzid && a.rrule === b.rrule;
}

/** Compile once per preview or daemon check. Only plain timestamps and rule text cross this boundary. */
export function routineSchedule(schedule: RoutineSchedule) {
  const { firstDueAtMs, tzid, rrule } = schedule;
  const pattern = repeatPattern(rrule);
  if (pattern.kind === "interval") {
    if (tzid !== "UTC") throw new RangeError("Elapsed intervals require UTC");
    const preview = (start: number, now: number) => previewRoutineSchedule({
      firstDueAtMs: start, observedAtMs: now, intervalMinutes: pattern.minutes,
    });
    return {
      next: (now: number) => preview(firstDueAtMs, now).nextDueAtMs,
      due: (pending: number, now: number) => preview(pending, now),
    };
  }

  const { rule, anchor } = calendar(wallTime(firstDueAtMs, tzid), tzid, rrule);
  if (anchor !== firstDueAtMs || !rule.matches(new Date(anchor))) {
    throw new RangeError("Start must be the first scheduled occurrence");
  }
  function next(now: number) {
    const occurrence = rule.next(new Date(now));
    if (!occurrence || occurrence.epochMilliseconds <= now) throw new RangeError("No future occurrence");
    return occurrence.epochMilliseconds;
  }
  return {
    next,
    due(pending: number, now: number) {
      if (now < pending) return { dueAtMs: null, skippedCount: 0, nextDueAtMs: pending };
      const dueAtMs = rule.previous(new Date(now), true)?.epochMilliseconds;
      if (dueAtMs === undefined || dueAtMs < pending) throw new RangeError("No pending occurrence");
      // Count only unprocessed occurrences, in bounded windows. Calendar rules have at most
      // one occurrence per local day; missing dates and DST gaps must not inflate the count.
      let skippedCount = 0;
      const windowMs = 366 * 86_400_000;
      for (let from = pending; from < dueAtMs; from += windowMs) {
        const end = Math.min(from + windowMs, dueAtMs) - 1;
        skippedCount += rule.between(new Date(from), new Date(end), true).length;
      }
      return { dueAtMs, skippedCount, nextDueAtMs: next(now) };
    },
  };
}
