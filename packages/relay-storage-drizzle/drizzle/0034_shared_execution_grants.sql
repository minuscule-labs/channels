CREATE TABLE `shared_execution_grants` (
  `workspace_id` text NOT NULL,
  `config_id` text NOT NULL,
  `revision` integer NOT NULL,
  `definition` text NOT NULL,
  PRIMARY KEY (`workspace_id`, `config_id`)
);
--> statement-breakpoint
CREATE TABLE `shared_execution_sessions` (
  `runtime_adapter` text NOT NULL,
  `session_id` text NOT NULL,
  `definition` text NOT NULL,
  PRIMARY KEY (`runtime_adapter`, `session_id`)
);
