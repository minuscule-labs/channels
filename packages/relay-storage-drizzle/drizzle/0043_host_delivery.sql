CREATE TABLE execution_host_routes (
  assignment_id text NOT NULL REFERENCES execution_host_assignments(id) ON DELETE CASCADE,
  conversation_id text NOT NULL,
  cursor integer NOT NULL,
  stage text NOT NULL,
  delivery_id text,
  message_id text,
  sequence integer,
  generation integer,
  lease text,
  expires_at integer,
  response_id text,
  PRIMARY KEY (assignment_id, conversation_id)
);
