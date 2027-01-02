ALTER TABLE routine_runs ADD COLUMN duration_ms integer;
--> statement-breakpoint
ALTER TABLE routine_runs ADD COLUMN tool_activity integer;
--> statement-breakpoint
ALTER TABLE routine_runs ADD COLUMN report_sequence integer;
--> statement-breakpoint
UPDATE routines SET mode = 'background' WHERE kind = 'prompt';
