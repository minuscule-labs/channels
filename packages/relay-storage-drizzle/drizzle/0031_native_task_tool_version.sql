-- NULL means the saved native declarations predate version tracking. A reconnect
-- only refreshes callback credentials; adopting new declarations needs a new session.
ALTER TABLE conversation_agent_session_history ADD COLUMN native_task_tool_version integer;
