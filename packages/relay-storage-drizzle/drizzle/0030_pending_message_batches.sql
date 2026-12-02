CREATE TABLE `pending_message_batches` (
  `conversation_id` text NOT NULL,
  `participant_id` text NOT NULL,
  `scope` text NOT NULL,
  `definition` text NOT NULL,
  PRIMARY KEY (`conversation_id`, `participant_id`, `scope`)
);
