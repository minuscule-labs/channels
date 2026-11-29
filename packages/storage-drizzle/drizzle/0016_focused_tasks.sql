ALTER TABLE `conversations` ADD COLUMN `agent_task_policy` text NOT NULL DEFAULT 'approval_required' CHECK (`agent_task_policy` IN ('approval_required', 'allowed'));
--> statement-breakpoint
ALTER TABLE `conversations` ADD COLUMN `focused_task_json` text;
--> statement-breakpoint
ALTER TABLE `conversations` ADD COLUMN `task_request_key` text;
--> statement-breakpoint
ALTER TABLE `conversations` ADD COLUMN `task_fingerprint` text;
--> statement-breakpoint
DROP INDEX `conversations_thread_root_unique`;
--> statement-breakpoint
CREATE UNIQUE INDEX `conversations_thread_root_unique` ON `conversations` (`parent_conversation_id`, `root_message_id`) WHERE `focused_task_json` IS NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX `conversations_task_request_unique` ON `conversations` (`task_request_key`);
