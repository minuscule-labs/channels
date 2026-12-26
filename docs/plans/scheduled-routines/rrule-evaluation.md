# RRULE library evaluation for local Routines

**Recommendation: `rrule-temporal@2.3.2` for calendar schedules.** Keep UTC elapsed intervals on the existing arithmetic path. This was the isolated evaluation. See the [Routines plan](plan.md) for the subsequent integration and migration.

## Why

Crew needs one interpretation of a recurrence in the editor and the daemon, even when their machine time zones differ. A daily 09:00 New York routine must stay at 09:00 there, whereas every 24 elapsed hours must stay exactly 86,400 seconds apart.

| Candidate | Matching cases | Browser gzip | Latest release inspected (npm) |
| --- | ---: | ---: | --- |
| [rrule-temporal](https://github.com/ggaabe/rrule-temporal) 2.3.2 | 60/60 | 65,396 bytes | 2026-12-14, MIT |
| [rrule](https://github.com/jkbrzt/rrule) 2.8.1, with floating-time conversion | 52/60 | 13,694 bytes | 2023-11-10, BSD-3-Clause |

[ical.js](https://github.com/kewisch/ical.js) 2.2.1 was screened out before benchmarks: its stock distribution does not register IANA zones. Maintaining a separate timezone data bundle is unnecessary for Crew. Release dates are maintenance signals, not support guarantees.

A New York **02:30** daily recurrence starting March 7, 2026 exposed a practical difference. March 8 has no 02:30. Following [RFC 5545 §3.3.10](https://www.rfc-editor.org/rfc/rfc5545#section-3.3.10), the expected next occurrence is March 9. `rrule-temporal` skipped March 8; `rrule` emitted 07:30 UTC (03:30 local) that day. The latter also missed the spring 09:00 case on Los Angeles hosts. This evaluates the tested adapters, not every possible workaround.

## Evidence and reproduction

Isolated npm installation, Node 22.23.0 and Playwright Chromium 151.0.7922.34. For each engine, run all ten rows with host timezone UTC, America/Los_Angeles and Asia/Tokyo. Use `DTSTART;TZID=America/New_York:` plus the local start below, except where noted. Append `RRULE:` with the indicated rule. All dates are in 2026. Check the first three results in UTC, then query at the exact second occurrence: inclusive previous must be the second and exclusive next must be the third.

| Start | Rule | Expected UTC occurrences (month-day, time) |
| --- | --- | --- |
| Mar 7 09:00 | `FREQ=DAILY` | 03-07 14:00, 03-08 13:00, 03-09 13:00 |
| Oct 31 09:00 | `FREQ=DAILY` | 10-31 13:00, 11-01 14:00, 11-02 14:00 |
| Mar 7 02:30 | `FREQ=DAILY` | 03-07 07:30, 03-09 06:30, 03-10 06:30 |
| Oct 31 01:30 | `FREQ=DAILY` | 10-31 05:30, 11-01 05:30, 11-02 06:30 |
| Mar 6 09:00 | `FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR` | 03-06 14:00, 03-09 13:00, 03-10 13:00 |
| Feb 2 09:00 | `FREQ=MONTHLY;BYDAY=1MO` | 02-02 14:00, 03-02 14:00, 04-06 13:00 |
| Jan 31 09:00 | `FREQ=MONTHLY;BYMONTHDAY=31` | 01-31 14:00, 03-31 13:00, 05-31 13:00 |
| Feb 27 09:00 | `FREQ=WEEKLY;INTERVAL=2;BYDAY=FR` | 02-27 14:00, 03-13 13:00, 03-27 13:00 |
| Mar 7 09:00 Asia/Kathmandu | `FREQ=DAILY` | 03-07 03:15, 03-08 03:15, 03-09 03:15 |
| Mar 7 14:00 UTC | `FREQ=HOURLY;INTERVAL=24` | 03-07 14:00, 03-08 14:00, 03-09 14:00 |

Use `new RRuleTemporal({rruleString, strict: true})` and read epoch milliseconds. For `rrulestr`, interpret the returned UTC components as host-local fields for TZID rules per its README; convert lookup boundaries in the reverse direction. UTC rules need no conversion. Browser sizes are individual minified esbuild ESM exports (`RRuleTemporal` and `rrulestr`) passed through Node gzip, not measured changes to Crew's production bundle.

### Downtime lookup

Median milliseconds over five local measurements after one warmup. Each measurement parsed a fresh rule, found the latest due occurrence and the next future one at `2026-01-01T14:07Z`. UTC Node process; start January 1 at 09:00 in the indicated zone. No enumeration of missed runs by the caller.

| Schedule / age | rrule-temporal | rrule |
| --- | ---: | ---: |
| Daily New York / 1 year | 0.173 | 60.279 |
| Daily New York / 10 years | 0.144 | 590.065 |
| Every 15 minutes UTC / 1 year | 0.156 | 98.092 |
| Every 15 minutes UTC / 10 years | 0.151 | 990.893 |

These are local samples, not worst-case limits. They do not measure accurate skipped-count computation, SQLite access, authorization or execution.

## Integration proposal

- Start with controls that generate a limited RRULE subset for elapsed minutes/hours, daily, weekdays, selected weekdays and monthly dates. Store a matching start and IANA timezone for calendar rules. Use UTC anchors for existing elapsed intervals; preserve their exact first and next instants, including milliseconds, and existing history. Do not reinterpret 1,440 elapsed minutes as 09:00 local every day.
- Share one evaluator between editor and daemon. Avoid pulling the heavier module into unrelated pages via the common contracts entry point. Verify actual production chunk sizes during integration.
- Retain the indexed UTC next-due value, latest-only catch-up and atomic history update. Preserve the original DTSTART when advancing calendar rules. Do not calculate skipped counts by expanding unlimited history: verify bounded counting for the supported subset before rollout.
- Test migration from `0036`, pause/resume, edits, rollback, competing claims and browser/daemon agreement. Keep arbitrary rule text, finite schedules and live agent execution outside this change.
