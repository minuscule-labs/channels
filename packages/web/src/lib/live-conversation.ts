import type { ConversationEvent, ConversationMessage, ConversationMetadata } from "@minu/channels-core/types";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { conversations } from "./api";
import { cacheConversationMetadata } from "./conversation-folders";
import { conversationCacheAction } from "./conversation-events";
import { mergeMessages } from "./messages";
import { queryKeys } from "./query-keys";
import { sharedConversationEvents } from "./shared-conversation-events";

export type ConnectionState = "connecting" | "live" | "disconnected" | "polling" | "paused";

const MAX_RECONNECT_DELAY_MS = 10_000;

export function useLiveConversation(conversationId: string, identityId: string | undefined, options: { suspended?: boolean; parentId?: string } = {}) {
  const { suspended = false, parentId } = options;
  const queryClient = useQueryClient();
  const [connection, setConnection] = useState<ConnectionState>("connecting");
  const [reconciliationVersion, setReconciliationVersion] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const reconnectStreak = useRef(0);

  useEffect(() => {
    if (!identityId) return;
    const controller = new AbortController();
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let highestRosterRevisionSeen = 0;
    let generation = 0;
    let polling = false;
    let requested = false;
    let reconciling = false;
    const failed = () => {
      if (controller.signal.aborted) return;
      controller.abort();
      setConnection("disconnected");
      const delay = Math.min(1_000 * (2 ** reconnectStreak.current), MAX_RECONNECT_DELAY_MS);
      reconnectStreak.current += 1;
      retryTimer = setTimeout(() => setAttempt((current) => current + 1), delay);
    };
    const reconcile = () => {
      requested = true;
      if (reconciling) return;
      reconciling = true;
      void (async () => {
        try {
          while (requested && !controller.signal.aborted) {
            requested = false;
            const currentGeneration = generation;
            const [metadata, messages] = await Promise.all([
              conversations.getConversation(conversationId),
              conversations.listMessages(conversationId, { signal: controller.signal }),
            ]);
            if (controller.signal.aborted) return;
            cacheConversationMetadata(queryClient, metadata);
            void queryClient.invalidateQueries({ queryKey: queryKeys.workspaceFolders(metadata.workspaceId), exact: true });
            void queryClient.invalidateQueries({ queryKey: queryKeys.conversationThreads(conversationId), exact: true });
            void queryClient.invalidateQueries({ queryKey: queryKeys.localConversationLifecycle(parentId ?? conversationId), exact: true });
            queryClient.setQueryData<ConversationMessage[]>(
              queryKeys.conversationMessages(conversationId),
              (current) => mergeMessages(current, messages),
            );
            if (highestRosterRevisionSeen > metadata.rosterRevision) {
              await queryClient.invalidateQueries({ queryKey: queryKeys.conversation(conversationId), exact: true });
            }
            if (controller.signal.aborted) return;
            if (currentGeneration === generation) {
              reconnectStreak.current = 0;
              setConnection(polling ? "polling" : "live");
              // Successful snapshots can preserve the message array and connection state.
              setReconciliationVersion(version => version + 1);
            }
          }
        } catch { failed(); }
        finally { reconciling = false; }
      })();
    };

    const apply = (event: ConversationEvent) => {
      const current = queryClient.getQueryData<ConversationMetadata>(queryKeys.conversation(conversationId));
      const action = conversationCacheAction(event, current?.rosterRevision);
      if (action.type === "merge-message") {
        queryClient.setQueryData<ConversationMessage[]>(
          queryKeys.conversationMessages(conversationId),
          (messages) => mergeMessages(messages, [action.message]),
        );
        if (current) {
          window.dispatchEvent(new CustomEvent("minu-live-message", {
            detail: { conversation: current, message: action.message },
          }));
        }
      } else if (action.type === "refresh-metadata") {
        void queryClient.invalidateQueries({ queryKey: queryKeys.conversationThreads(conversationId), exact: true });
        void queryClient.invalidateQueries({ queryKey: queryKeys.localConversationLifecycle(parentId ?? conversationId), exact: true });
        if (action.rosterRevision !== undefined) {
          highestRosterRevisionSeen = Math.max(highestRosterRevisionSeen, action.rosterRevision);
        }
        void queryClient.invalidateQueries({ queryKey: queryKeys.conversation(conversationId), exact: true });
        if (action.content) {
          // Reconcile through mergeMessages so refreshing an edited body preserves
          // any older history already loaded beyond the bounded result page.
          reconcile();
          void queryClient.invalidateQueries({ queryKey: queryKeys.messageDeliveriesAll(conversationId) });
          void queryClient.invalidateQueries({ queryKey: queryKeys.steeringEligibilityAll(conversationId) });
        }
        if (current) {
          void queryClient.invalidateQueries({
            queryKey: queryKeys.workspaceConversations(current.workspaceId),
            exact: true,
          });
          void queryClient.invalidateQueries({ queryKey: queryKeys.workspaceFolders(current.workspaceId), exact: true });
        }
      }
    };

    const stream = (async () => {
      for await (const event of sharedConversationEvents(identityId, [conversationId], {
        signal: controller.signal,
        mode: suspended ? "suspended" : undefined,
        parentId,
        onConnecting: () => { generation++; setConnection(polling ? "polling" : "connecting"); },
        onDisconnected: () => { generation++; setConnection("disconnected"); },
        onPolling: () => { polling = true; },
        onLive: () => { polling = false; },
        onPaused: () => { generation++; setConnection("paused"); },
        onReady: reconcile,
      })) {
        apply(event);
      }
      if (!controller.signal.aborted && !suspended) throw new Error("Conversation event stream closed");
    })();
    void stream.catch(failed);
    setConnection(suspended ? "paused" : "connecting");

    return () => {
      controller.abort();
      if (retryTimer) clearTimeout(retryTimer);
      void stream.catch(() => undefined);
    };
  }, [attempt, conversationId, identityId, parentId, queryClient, suspended]);

  return {
    connection,
    reconciliationVersion,
    retry: () => {
      reconnectStreak.current = 0;
      setAttempt((current) => current + 1);
    },
  };
}
