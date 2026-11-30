CREATE TABLE steering_intents (
 conversation_id text NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
 actor_id text NOT NULL,
 request_id text NOT NULL,
 message_id text NOT NULL REFERENCES messages(id),
 record_json text NOT NULL,
 PRIMARY KEY(conversation_id,actor_id,request_id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX steering_message_unique ON steering_intents(message_id);
