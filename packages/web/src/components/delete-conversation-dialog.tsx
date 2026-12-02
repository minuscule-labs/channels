import type { ConversationMetadata, ConversationThread } from "@minu/channels-core/types";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams } from "@tanstack/react-router";
import { useState } from "react";
import { localControl } from "../lib/api";
import { queryKeys } from "../lib/query-keys";
import { AdministrationDialog } from "./conversation-administration-dialog";
import { ErrorNotice } from "./ui/error-notice";

export function DeleteConversationDialog({ conversation, onClose, onCloseAutoFocus }: {
  conversation: ConversationMetadata; onClose(): void; onCloseAutoFocus(event: Event): void;
}) {
  const [name, setName] = useState("");
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { conversationId } = useParams({ strict: false });
  const deletion = useMutation({
    mutationFn: () => localControl.deleteConversation(conversation.id, name),
    onSuccess: async () => {
      const ids = new Set([conversation.id, ...(queryClient.getQueryData<ConversationThread[]>(queryKeys.conversationThreads(conversation.id)) ?? []).map(t => t.id)]);
      for (const [, metadata] of queryClient.getQueriesData<ConversationMetadata>({ queryKey: ["conversation"] })) {
        if (metadata?.thread?.parentConversationId === conversation.id) ids.add(metadata.id);
      }
      const listKey = queryKeys.workspaceConversations(conversation.workspaceId);
      queryClient.setQueryData<ConversationMetadata[]>(listKey, current => current?.filter(c => !ids.has(c.id)));
      try {
        if (localStorage.getItem(`minu-channels:last-conversation:${conversation.workspaceId}`) === conversation.id) localStorage.removeItem(`minu-channels:last-conversation:${conversation.workspaceId}`);
        for (const key of Object.keys(localStorage)) if ([...ids].some(id => key.includes(id))) localStorage.removeItem(key);
      } catch { /* Browser navigation does not depend on optional storage. */ }
      if (conversationId && ids.has(conversationId)) {
        const next = queryClient.getQueryData<ConversationMetadata[]>(listKey)?.find(c => !c.thread);
        if (next) await navigate({ to: "/app/workspaces/$workspaceId/conversations/$conversationId", params: { workspaceId: conversation.workspaceId, conversationId: next.id } });
        else await navigate({ to: "/app/workspaces/$workspaceId/agents", params: { workspaceId: conversation.workspaceId } });
      }
      const scoped = { predicate: (query: { queryKey: readonly unknown[] }) => query.queryKey.some(part => typeof part === "string" && ids.has(part)) };
      await queryClient.cancelQueries(scoped);
      queryClient.removeQueries(scoped);
      void queryClient.invalidateQueries({ queryKey: listKey });
      for (const key of ["inbox", "activity", "message-search"]) void queryClient.resetQueries({ queryKey: [key] });
      onClose();
    },
    onError: () => { void queryClient.invalidateQueries({ queryKey: queryKeys.conversation(conversation.id) }); },
  });
  return <AdministrationDialog open onOpenChange={open => { if (!open && !deletion.isPending) onClose(); }} title="Delete conversation" trigger={null} onCloseAutoFocus={onCloseAutoFocus}>
    <form className="space-y-5" onSubmit={event => { event.preventDefault(); if (name === conversation.name && !deletion.isPending) deletion.mutate(); }}>
      <p className="text-sm leading-6">Delete this conversation and its messages? This cannot be undone.</p>
      {conversation.deletionPending ? <p role="status" className="text-xs">Deletion is incomplete. Retry to finish.</p> : null}
      <label className="block text-sm">Type <strong>{conversation.name}</strong> to confirm<input className="settings-input mt-2" aria-label="Conversation name confirmation" autoFocus autoComplete="off" value={name} disabled={deletion.isPending} onChange={event => setName(event.target.value)} /></label>
      {deletion.error ? <ErrorNotice onDismiss={deletion.reset}>{deletion.error.message}</ErrorNotice> : null}
      <div className="flex justify-end gap-3"><button type="button" className="button-secondary" disabled={deletion.isPending} onClick={onClose}>Cancel</button>
        <button type="submit" className="button-primary" style={{ background: "var(--danger)", borderColor: "var(--danger)", color: "white" }} disabled={name !== conversation.name || deletion.isPending}>{deletion.isPending ? "Deleting…" : "Delete permanently"}</button></div>
    </form>
  </AdministrationDialog>;
}
