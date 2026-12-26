export interface RoutineScheduleInput {
  firstDueAtMs: number;
  intervalMinutes: number;
  observedAtMs: number;
  lastProcessedAtMs?: number;
}

export interface RoutineSchedulePreview {
  dueAtMs: number | null;
  skippedCount: number;
  nextDueAtMs: number;
}

const maxDateMs = 8_640_000_000_000_000;

function instant(value: number, field: string): bigint {
  if (!Number.isInteger(value) || Math.abs(value) > maxDateMs) {
    throw new RangeError(`${field} must be a valid epoch millisecond timestamp`);
  }
  return BigInt(value);
}

/** Preview only the newest unprocessed occurrence. The cursor is a due time, not a completion time. */
export function previewRoutineSchedule(input: RoutineScheduleInput): RoutineSchedulePreview {
  const first = instant(input.firstDueAtMs, "firstDueAtMs");
  const now = instant(input.observedAtMs, "observedAtMs");
  if (!Number.isSafeInteger(input.intervalMinutes) || input.intervalMinutes <= 0) {
    throw new RangeError("intervalMinutes must be a positive safe integer");
  }

  // Two valid Date values can be more than Number.MAX_SAFE_INTEGER milliseconds apart.
  const interval = BigInt(input.intervalMinutes) * 60_000n;
  let pending = first;
  if (input.lastProcessedAtMs !== undefined) {
    const last = instant(input.lastProcessedAtMs, "lastProcessedAtMs");
    if (last < first || (last - first) % interval !== 0n) {
      throw new RangeError("lastProcessedAtMs must be a scheduled occurrence");
    }
    pending = last + interval;
  }

  // A clock rollback must not reopen a processed occurrence.
  const due = now >= pending;
  const skipped = due ? (now - pending) / interval : 0n;
  const latest = pending + skipped * interval;
  const next = due ? latest + interval : pending;
  if (next > BigInt(maxDateMs)) throw new RangeError("Next occurrence exceeds the Date range");
  return { dueAtMs: due ? Number(latest) : null, skippedCount: Number(skipped), nextDueAtMs: Number(next) };
}
