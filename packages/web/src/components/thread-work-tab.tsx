import { useEffect, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ConversationMetadata } from "@minu/channels-core/types";
import { conversations, localControl } from "../lib/api";
import { queryKeys } from "../lib/query-keys";
import { threadDisplayName } from "../lib/thread-display-name";
import type { ThreadWorkTab } from "../lib/work-surfaces";
import { ErrorNotice } from "./ui/error-notice";
import { ThreadUnreadBadge } from "./thread-unread-badge";

function matches(tab: ThreadWorkTab, workspaceId: string, value?: ConversationMetadata) {
  return value?.id === tab.threadId && value.workspaceId === workspaceId && value.thread?.parentConversationId === tab.parentConversationId;
}

export function ThreadWorkTabLabel({ tab, workspaceId, unread, onTitle }: {
  tab: ThreadWorkTab; workspaceId: string; unread?: number; onTitle(id: string, title: string): void;
}) {
  const metadata = useQuery({ queryKey: queryKeys.conversation(tab.threadId), queryFn: () => conversations.getConversation(tab.threadId), retry: false });
  const valid = matches(tab, workspaceId, metadata.data);
  const title = valid ? threadDisplayName(metadata.data!) : metadata.isError || metadata.isSuccess ? "Thread unavailable" : "Thread";
  const agents = useQuery({ queryKey: queryKeys.localConversationAgents(tab.threadId), enabled: valid,
    queryFn: async () => ({ ...(await localControl.listConversationAgents(tab.threadId)), receivedAt: Date.now() }), retry: false, refetchInterval: 5_000 });
  const task = valid ? metadata.data?.thread?.task : undefined;
  const status = task?.state === "blocked" || task?.state === "failed" ? `Task ${task.state}`
    : agents.data?.agents.some(agent => agent.state === "running" || agent.state === "starting") ? "Agent running" : undefined;
  useEffect(() => onTitle(tab.id, title), [tab.id, title, onTitle]);
  return <><span>{title}</span>{status ? <span aria-label={status} title={status} className={`h-1.5 w-1.5 shrink-0 rounded-full ${status === "Agent running" ? "bg-[var(--accent)]" : "bg-[var(--warning)]"}`} /> : null}<ThreadUnreadBadge count={unread} /></>;
}

export function ThreadWorkTabContent({ tab, workspaceId, active, render }: {
  tab: ThreadWorkTab; workspaceId: string; active: boolean; render(thread: ConversationMetadata, active: boolean): ReactNode;
}) {
  const metadata = useQuery({ queryKey: queryKeys.conversation(tab.threadId), queryFn: () => conversations.getConversation(tab.threadId), retry: false });
  if (metadata.isPending) return <p className="p-4 text-sm text-[var(--muted)]">Loading thread…</p>;
  if (metadata.isError || !matches(tab, workspaceId, metadata.data)) return <ErrorNotice className="p-4" dismissLabel="Retry thread" onDismiss={() => void metadata.refetch()}>Thread unavailable. It may have been deleted or access may have changed.</ErrorNotice>;
  return render(metadata.data, active);
}
