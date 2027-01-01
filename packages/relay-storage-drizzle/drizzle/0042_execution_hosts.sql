CREATE TABLE execution_hosts (
  id text PRIMARY KEY NOT NULL,
  service_id text NOT NULL,
  owner_identity_id text NOT NULL,
  owner_account_id text NOT NULL,
  label text NOT NULL,
  public_key text NOT NULL,
  proof_hash text,
  proof_expires_at integer,
  enrolled_at integer,
  last_seen_at integer,
  revoked_at integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX execution_hosts_active_key ON execution_hosts(public_key)
  WHERE enrolled_at IS NOT NULL AND revoked_at IS NULL;
--> statement-breakpoint
CREATE INDEX execution_hosts_owner ON execution_hosts(owner_account_id);
--> statement-breakpoint
CREATE TABLE execution_host_assignments (
  id text PRIMARY KEY NOT NULL,
  host_id text NOT NULL REFERENCES execution_hosts(id),
  workspace_id text NOT NULL,
  config_id text NOT NULL,
  agent_identity_id text NOT NULL,
  runtime_adapter text NOT NULL,
  policy_digest text NOT NULL,
  config_digest text NOT NULL,
  approved_by text,
  revoked_at integer,
  generation integer NOT NULL DEFAULT 0,
  credential_hash text,
  credential_expires_at integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX execution_host_active_assignment ON execution_host_assignments(workspace_id, config_id)
  WHERE approved_by IS NOT NULL AND revoked_at IS NULL;
--> statement-breakpoint
CREATE INDEX execution_host_assignments_host ON execution_host_assignments(host_id);
