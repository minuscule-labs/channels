-- Old schedules were previews. They must never start posting on upgrade.
UPDATE routines SET paused = 1, revision = revision + 1 WHERE paused = 0;
--> statement-breakpoint
CREATE TABLE routine_runs_new (
  id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  routine_id text NOT NULL REFERENCES routines(id) ON DELETE CASCADE,
  revision integer NOT NULL,
  due_at_ms integer,
  observed_at_ms integer NOT NULL,
  skipped_count integer NOT NULL CHECK (skipped_count >= 0),
  delivery_key text,
  outcome text NOT NULL CHECK (outcome IN ('dry_run', 'access_revoked', 'conversation_inactive',
    'sent', 'delivery_unknown', 'agent_busy', 'agent_unavailable', 'agent_muted', 'canceled', 'failed'))
);
--> statement-breakpoint
INSERT INTO routine_runs_new (id, routine_id, revision, due_at_ms, observed_at_ms, skipped_count, outcome)
SELECT id, routine_id, revision, due_at_ms, observed_at_ms, skipped_count, outcome FROM routine_runs;
--> statement-breakpoint
DROP TABLE routine_runs;
--> statement-breakpoint
ALTER TABLE routine_runs_new RENAME TO routine_runs;
--> statement-breakpoint
CREATE UNIQUE INDEX routine_runs_occurrence_idx ON routine_runs(routine_id, revision, due_at_ms);
--> statement-breakpoint
CREATE UNIQUE INDEX routine_runs_delivery_idx ON routine_runs(delivery_key);
--> statement-breakpoint
CREATE INDEX routine_runs_history_idx ON routine_runs(routine_id, id);
