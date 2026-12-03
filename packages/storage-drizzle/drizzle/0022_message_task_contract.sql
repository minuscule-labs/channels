-- A one-time conversion. Historical messages and retry identities are never rewritten.
CREATE TABLE __message_task_upgrade (thread_id text PRIMARY KEY, task text NOT NULL, result_id text, result_body text);
--> statement-breakpoint
CREATE TRIGGER message_task_upgrade_guard BEFORE INSERT ON __message_task_upgrade
BEGIN
  SELECT CASE WHEN json_type(NEW.task,'$.result') IS NOT NULL AND json_type(NEW.task,'$.result') IS NOT 'object'
    THEN RAISE(ABORT, 'Legacy delegated task result is invalid; inspect before upgrading') END;
  SELECT CASE WHEN json_extract(NEW.task, '$.state') NOT IN ('completed','failed','blocked','cancelled')
    OR json_extract(NEW.task, '$.state') IS NULL
    THEN RAISE(ABORT, 'Finish or inspect unfinished legacy delegated tasks before upgrading') END;
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM conversations c JOIN messages root ON root.id=c.root_message_id AND root.conversation_id=c.parent_conversation_id
    WHERE c.id=NEW.thread_id
      AND EXISTS (SELECT 1 FROM json_each(c.thread_context_json) WHERE json_extract(value,'$.id')=root.id)
  ) THEN RAISE(ABORT, 'Legacy delegated task starting message is unavailable; inspect before upgrading') END;
  SELECT CASE WHEN json_type(NEW.task,'$.brief') IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM messages WHERE conversation_id=NEW.thread_id AND id=json_extract(NEW.task,'$.seedMessageId')
  ) THEN RAISE(ABORT, 'Legacy delegated task instruction message is unavailable; inspect before upgrading') END;
  SELECT CASE WHEN json_type(NEW.task,'$.sourceMessageId') IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM messages WHERE conversation_id=NEW.thread_id AND id=json_extract(NEW.task,'$.sourceMessageId')
      AND participant_id=json_extract(NEW.task,'$.agentIdentityId')
  ) THEN RAISE(ABORT, 'Legacy delegated task result reference is unavailable; inspect before upgrading') END;
  SELECT CASE WHEN json_type(NEW.task,'$.reportMessageId') IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM messages m JOIN conversations c ON c.id=NEW.thread_id
    WHERE m.conversation_id=c.parent_conversation_id AND m.id=json_extract(NEW.task,'$.reportMessageId')
      AND m.participant_id=json_extract(NEW.task,'$.agentIdentityId')
  ) THEN RAISE(ABORT, 'Legacy delegated task report reference is unavailable; inspect before upgrading') END;
END;
--> statement-breakpoint
INSERT INTO __message_task_upgrade (thread_id,task,result_id,result_body)
SELECT id, focused_task_json,
  coalesce(json_extract(focused_task_json,'$.sourceMessageId'),
    CASE WHEN json_type(focused_task_json,'$.result')='object' THEN 'message_task_upgrade_' || id END),
  CASE WHEN json_type(focused_task_json,'$.result')='object' AND json_type(focused_task_json,'$.sourceMessageId') IS NULL
    THEN coalesce(json_extract(focused_task_json,'$.result.summary'),'Historical task result') || char(10) || char(10)
      || 'Original recorded result:' || char(10) || char(10) || '```json' || char(10)
      || json_extract(focused_task_json,'$.result') || char(10) || '```' END
FROM conversations WHERE focused_task_json IS NOT NULL AND (
  json_type(focused_task_json,'$.brief') IS NOT NULL OR json_type(focused_task_json,'$.seedMessageId') IS NOT NULL
  OR json_type(focused_task_json,'$.result') IS NOT NULL OR json_type(focused_task_json,'$.sourceMessageId') IS NOT NULL
);
--> statement-breakpoint
INSERT INTO messages (id,conversation_id,sequence,participant_id,targets_json,body,created_at)
SELECT u.result_id,c.id,c.next_sequence,json_extract(u.task,'$.agentIdentityId'),'[]',u.result_body,
  coalesce((SELECT created_at FROM messages WHERE id=json_extract(u.task,'$.reportMessageId')),strftime('%Y-%m-%dT%H:%M:%fZ','now'))
FROM __message_task_upgrade u JOIN conversations c ON c.id=u.thread_id WHERE u.result_body IS NOT NULL;
--> statement-breakpoint
UPDATE conversations SET next_sequence=next_sequence+1 WHERE id IN (SELECT thread_id FROM __message_task_upgrade WHERE result_body IS NOT NULL);
--> statement-breakpoint
UPDATE conversations SET focused_task_json=json_remove(json_set(focused_task_json,
    '$.inputMessageId',root_message_id,
    '$.resultMessageId',(SELECT result_id FROM __message_task_upgrade WHERE thread_id=conversations.id)),
  '$.brief','$.result','$.seedMessageId','$.sourceMessageId')
WHERE id IN (SELECT thread_id FROM __message_task_upgrade);
--> statement-breakpoint
UPDATE conversations SET focused_task_json=json_remove(focused_task_json,'$.resultMessageId')
WHERE id IN (SELECT thread_id FROM __message_task_upgrade WHERE result_id IS NULL);
--> statement-breakpoint
DROP TABLE __message_task_upgrade;
--> statement-breakpoint
-- Older writers must not reintroduce the removed contract after conversion.
CREATE TRIGGER message_task_contract_insert BEFORE INSERT ON conversations WHEN NEW.focused_task_json IS NOT NULL
BEGIN
  SELECT CASE WHEN json_type(NEW.focused_task_json,'$.inputMessageId') IS NOT 'text'
    OR json_extract(NEW.focused_task_json,'$.inputMessageId') IS NOT NEW.root_message_id
    OR json_type(NEW.focused_task_json,'$.brief') IS NOT NULL OR json_type(NEW.focused_task_json,'$.result') IS NOT NULL
    OR json_type(NEW.focused_task_json,'$.seedMessageId') IS NOT NULL OR json_type(NEW.focused_task_json,'$.sourceMessageId') IS NOT NULL
    THEN RAISE(ABORT, 'Delegated task message contract required; older writers are unsupported') END;
END;
--> statement-breakpoint
CREATE TRIGGER message_task_contract_update BEFORE UPDATE OF focused_task_json ON conversations WHEN NEW.focused_task_json IS NOT NULL
BEGIN
  SELECT CASE WHEN json_type(NEW.focused_task_json,'$.inputMessageId') IS NOT 'text'
    OR json_extract(NEW.focused_task_json,'$.inputMessageId') IS NOT NEW.root_message_id
    OR json_type(NEW.focused_task_json,'$.brief') IS NOT NULL OR json_type(NEW.focused_task_json,'$.result') IS NOT NULL
    OR json_type(NEW.focused_task_json,'$.seedMessageId') IS NOT NULL OR json_type(NEW.focused_task_json,'$.sourceMessageId') IS NOT NULL
    THEN RAISE(ABORT, 'Delegated task message contract required; older writers are unsupported') END;
END;
