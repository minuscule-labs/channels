ALTER TABLE conversations ADD COLUMN deletion_pending INTEGER NOT NULL DEFAULT 0 CONSTRAINT conversations_deletion_pending_check CHECK (deletion_pending IN (0, 1));
--> statement-breakpoint
CREATE TABLE deleted_conversations (id TEXT PRIMARY KEY NOT NULL, workspace_id TEXT NOT NULL);
--> statement-breakpoint
CREATE TRIGGER conversations_deleted_id_guard BEFORE INSERT ON conversations
WHEN EXISTS (SELECT 1 FROM deleted_conversations WHERE id = NEW.id)
BEGIN SELECT RAISE(ABORT, 'Conversation id was deleted'); END;
