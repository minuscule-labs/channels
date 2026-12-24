import { useQuery } from "@tanstack/react-query";
import type { ConversationMetadata } from "@minu/channels-core/types";
import { localControl } from "../lib/api";
import { queryKeys } from "../lib/query-keys";

export function ThreadTabStatus({ thread }: { thread: ConversationMetadata }) {
  const agents = useQuery({ queryKey: queryKeys.localConversationAgents(thread.id),
    queryFn: async () => ({ ...(await localControl.listConversationAgents(thread.id)), receivedAt: Date.now() }), retry: false, refetchInterval: 5_000 });
  const task = thread.thread?.task;
  const status = task?.state === "blocked" || task?.state === "failed" ? `Task ${task.state}`
    : agents.data?.agents.some(agent => agent.state === "running" || agent.state === "starting") ? "Agent running" : undefined;
  return status ? <span aria-label={status} title={status} className={`h-1.5 w-1.5 shrink-0 rounded-full ${status === "Agent running" ? "bg-[var(--accent)]" : "bg-[var(--warning)]"}`} /> : null;
}
