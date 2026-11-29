ALTER TABLE `conversations` ADD COLUMN `thread_creator_identity_id` text REFERENCES `identities` (`id`);
--> statement-breakpoint
ALTER TABLE `conversations` ADD COLUMN `thread_creation_source` text CHECK (`thread_creation_source` IS NULL OR `thread_creation_source` IN ('human', 'api'));
