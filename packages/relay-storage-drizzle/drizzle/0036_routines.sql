CREATE TABLE routines (
  id text PRIMARY KEY NOT NULL,
  workspace_id text NOT NULL,
  owner_identity_id text NOT NULL,
  request_id text NOT NULL,
  conversation_id text NOT NULL,
  agent_identity_id text NOT NULL,
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('prompt', 'playbook', 'workflow')),
  instructions text NOT NULL,
  first_due_at_ms integer NOT NULL,
  interval_minutes integer NOT NULL CHECK (interval_minutes > 0),
  revision integer NOT NULL CHECK (revision > 0),
  paused integer NOT NULL CHECK (paused IN (0, 1)),
  next_due_at_ms integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX routines_request_idx ON routines(workspace_id, owner_identity_id, request_id);
--> statement-breakpoint
CREATE INDEX routines_due_idx ON routines(paused, next_due_at_ms, id);
--> statement-breakpoint
CREATE TABLE routine_runs (
  id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  routine_id text NOT NULL REFERENCES routines(id) ON DELETE CASCADE,
  revision integer NOT NULL,
  due_at_ms integer,
  observed_at_ms integer NOT NULL,
  skipped_count integer NOT NULL CHECK (skipped_count >= 0),
  outcome text NOT NULL CHECK (outcome IN ('dry_run', 'access_revoked', 'conversation_inactive'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX routine_runs_occurrence_idx ON routine_runs(routine_id, revision, due_at_ms);
--> statement-breakpoint
CREATE INDEX routine_runs_history_idx ON routine_runs(routine_id, id);
