ALTER TABLE routines ADD COLUMN ends_at_ms integer CHECK (ends_at_ms > first_due_at_ms);
