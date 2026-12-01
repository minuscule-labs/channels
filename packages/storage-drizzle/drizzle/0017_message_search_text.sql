ALTER TABLE `messages` ADD COLUMN `search_text` text;
--> statement-breakpoint
CREATE INDEX `messages_search_text_pending` ON `messages` (`id`) WHERE `search_text` IS NULL;
