-- Existing schedules measure elapsed minutes, not local calendar days.
ALTER TABLE routines ADD COLUMN rrule text NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE routines ADD COLUMN tzid text NOT NULL DEFAULT 'UTC';
--> statement-breakpoint
UPDATE routines SET rrule = 'FREQ=MINUTELY;INTERVAL=' || interval_minutes;
--> statement-breakpoint
ALTER TABLE routines DROP COLUMN interval_minutes;
