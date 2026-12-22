CREATE TABLE `session_lifecycle_markers` (
  `id` text PRIMARY KEY NOT NULL,
  `conversation_id` text NOT NULL,
  `after_sequence` integer NOT NULL,
  `requested_at` text NOT NULL,
  `definition` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `session_lifecycle_markers_window_idx` ON `session_lifecycle_markers` (`conversation_id`, `after_sequence`, `requested_at`, `id`);
