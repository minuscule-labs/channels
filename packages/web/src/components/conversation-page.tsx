import { useSessionMarkers } from "../lib/use-session-markers";
import {hostedPage} from "../lib/hosted-scope";
import { conversationBrowserPath } from "@minu/channels-core/browser-urls";
import { ThreadCreationInfo } from "./thread-creation-info";
import type { LocalBulkAgentLifecycleResult, LocalSessionContextMode, LocalTurnFailureNotice } from "@minu/channels-control/contracts";
import type { ConversationMessage, ConversationMetadata, ConversationThread, Participant } from "@minu/channels-core/types";
import * as Dialog from "@radix-ui/react-dialog";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { AlertCircle, PanelRightOpen, RefreshCw, Users, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type SyntheticEvent, type ReactNode } from "react";
import { conversations, localControl } from "../lib/api";
import { useLiveConversation } from "../lib/live-conversation";
import { announceLifecycleChange, snoozeRefetchInterval } from "../lib/conversation-lifecycle";
import { queryKeys } from "../lib/query-keys";
import { agentStatusRequestError, pendingAgentInspection, type AgentDiagnosticsSnapshot, type PendingAgentActions, type AgentSessionAction } from "../lib/agent-diagnostics";
import { useAgentActions } from "../lib/use-agent-actions";
import { bulkActionRequest, bulkRetryReceipts, bulkSessionBlockReason, latestBulkReceipt, receiptBulkAction, type BulkAgentAction, type BulkRetryIntent } from "../lib/bulk-agent-actions";
import { actionIsPending } from "../lib/agent-actions";
import { writeReadSequence } from "../lib/conversation-notifications";
import { useInboxQuery } from "../lib/inbox";
import { ThreadMenu } from "./thread-menu";
import { threadDisplayName } from "../lib/thread-display-name";
import { isNearTimelineEnd } from "../lib/timeline";
import { readThreadSelection, threadSelectionStorageKey, writeThreadSelection } from "../lib/thread-selection";
import { ConversationActivityStrip } from "./conversation-activity-strip";
import { ConversationComposer } from "./conversation-composer";
import { threadDefaultRecipient } from "@minu/channels-core/mentions";
import { CreateFocusedTaskDialog } from "./create-focused-task-dialog";
import { ConversationTimeline } from "./conversation-timeline";
import { MessageMarkdown } from "./message-markdown";
import { MessageImages } from "./message-images";
import { participantLabel } from "../lib/participants";
import { MemberRoster } from "./member-roster";
import { ParticipantDetailsDialog } from "./participant-details-dialog";
import { Drawer } from "./ui/drawer";
import { ErrorNotice } from "./ui/error-notice";
import { isFindShortcut, isMacPlatform, useSearchLauncher } from "../lib/search";
import { mergeMessages } from "../lib/messages";
import { latestEditablePendingMessage, withDeliveries } from "../lib/steering";
import { resolvePendingMessageControl, resolveSteeringControl } from "../lib/steering-control";
import { MessageDeliveryControls, type MessageDeliveryContext } from "./steering-controls";
import { CompactHeaderActions } from "./compact-header-actions";
import { ConversationSplit } from "./conversation-split";
import { conversationSplitKey } from "../lib/conversation-split";
import { ConversationWorkPane } from "./conversation-work-pane";
import type { ThreadWorkTab } from "../lib/work-surfaces";
import { readThreadPins, subscribeThreadPins, threadPinsKey, workPaneVisibilityKey } from "../lib/thread-tab-pins";
import { optionalLocalStorage } from "../lib/browser-storage";

export function ConversationPage() {
  const { workspaceId, conversationId } = useParams({ from: "/app/workspaces/$workspaceId/conversations/$conversationId" });
  const { threadId, threadMessage, threadTabId } = useSearch({ from: "/app/workspaces/$workspaceId/conversations/$conversationId" });
  // Route parameters can change without unmounting the page. Keep feedback and
  // in-flight mutation callbacks scoped to the Conversation that created them.
  return <ConversationPageContent key={`${workspaceId}:${conversationId}`} workspaceId={workspaceId} conversationId={conversationId}
    linkedThreadId={threadId} linkedThreadMessage={threadMessage} linkedThreadTabId={threadTabId} />;
}

function ConversationPageContent({ workspaceId, conversationId, rootMessage, onCloseThread, onOpenAsTab, threadTabActions, linkedThreadId, linkedThreadMessage, linkedThreadTabId, targetSequence, readActive = true, onReadInteraction }: {
  workspaceId: string;
  conversationId: string;
  rootMessage?: ConversationMessage;
  onCloseThread?(): void;
  onOpenAsTab?(): void;
  threadTabActions?: ReactNode;
  linkedThreadId?: string | null;
  linkedThreadMessage?: number;
  linkedThreadTabId?: string;
  targetSequence?: number;
  readActive?: boolean;
  onReadInteraction?(): void;
}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  // Parent and thread sequences are independent. A nested thread only owns its explicit target.
  const viewHash = onCloseThread ? (targetSequence === undefined ? "" : `message-${targetSequence}`) : location.hash;
  const [rosterOpen, setRosterOpen] = useState(false);
  const [workPaneChoice, setWorkPaneOpen] = useState<boolean>();
  const [threadTabRequest, setThreadTabRequest] = useState<{ tab: ThreadWorkTab; requestId: string }>();
  const threadRequestHandled = useCallback((id: string) => setThreadTabRequest(current => current?.requestId === id ? undefined : current), []);
  const [workThreadId, setWorkThreadId] = useState<string | null>();
  const setActiveWorkThread = useCallback((id: string | null) => { setWorkThreadId(id); setReadingParentThreadId(undefined); }, []);
  const [taskDraft, setTaskDraft] = useState<{ message: ConversationMessage; trigger: HTMLButtonElement }>();
  const [taskCloseError,setTaskCloseError]=useState<string>();
  const [taskClosing,setTaskClosing]=useState(false);
  const [copyFeedback,setCopyFeedback]=useState<string>();
  const [threadSelection, setThreadSelection] = useState<{ key: string; thread: ConversationThread }>();
  const [readingParentThreadId, setReadingParentThreadId] = useState<string>();
  const restoredThreadSelectionKey = useRef<string | undefined>(undefined);
  const threadTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [unseenMessages, setUnseenMessages] = useState(0);
  const [bulkResults, setBulkResults] = useState<{ requestId: string; results: readonly LocalBulkAgentLifecycleResult[] }>();
  const [bulkRetryIntents, setBulkRetryIntents] = useState<ReadonlyMap<string, BulkRetryIntent>>(new Map());
  const [bulkResultsExpanded, setBulkResultsExpanded] = useState(true);
  const [pendingBulkTargets, setPendingBulkTargets] = useState<ReadonlySet<string>>();
  const [issueDialogParticipantId, setIssueDialogParticipantId] = useState<string>();
  const [issueDialogOpen, setIssueDialogOpen] = useState(false);
  const [selectedIssue, setSelectedIssue] = useState<LocalTurnFailureNotice>();
  const issueNoticeTriggerRef = useRef<HTMLButtonElement | null>(null);
  const drawerMessageFocus = useRef<number | undefined>(undefined);
  const scrollRef = useRef<HTMLDivElement>(null);
  const nearEndRef = useRef(!/^#?message-\d+$/.test(viewHash));
  const requestedReadSequence = useRef(0);
  const focusedHash = useRef<string | undefined>(undefined);
  const scrollLayoutRef = useRef({ scrollHeight: 0, clientHeight: 0 });
  const scrollToLatest = useCallback((scroll: HTMLDivElement) => {
    scroll.scrollTo({ top: scroll.scrollHeight });
    scrollLayoutRef.current = { scrollHeight: scroll.scrollHeight, clientHeight: scroll.clientHeight };
  }, []);
  const previousMessageCountRef = useRef<number | undefined>(undefined);
  const workspace = useQuery({
    queryKey: queryKeys.workspace(workspaceId),
    queryFn: () => conversations.getWorkspace(workspaceId),
  });
  const metadata = useQuery({
    queryKey: queryKeys.conversation(conversationId),
    queryFn: () => conversations.getConversation(conversationId),
  });
  const activeThread = Boolean(onCloseThread || metadata.data?.thread);
  const threadRoot = rootMessage ?? metadata.data?.thread?.context.find((message) => message.id === metadata.data?.thread?.rootMessageId);
  const threads = useQuery({
    queryKey: queryKeys.conversationThreads(conversationId),
    queryFn: () => conversations.listThreads(conversationId),
    enabled: metadata.isSuccess && !activeThread,
  });
  const workspaceMembers = useQuery({
    queryKey: queryKeys.workspaceMembers(workspaceId),
    queryFn: () => conversations.listWorkspaceMembers(workspaceId),
  });
  const identities = useQuery({
    queryKey: queryKeys.identities(),
    queryFn: () => conversations.listIdentities(),
  });
  const messages = useQuery({
    queryKey: queryKeys.conversationMessages(conversationId),
    queryFn: () => conversations.listMessages(conversationId),
  });
  const currentSession = useQuery({
    queryKey: queryKeys.localCurrentSession(),
    queryFn: () => localControl.currentSession(),
    retry: false,
    refetchInterval: 60_000,
  });
  const inbox = useInboxQuery(currentSession.data?.identityId);
  const threadUnread = useMemo(() => new Map(inbox.isError ? [] : (inbox.data ?? []).map(summary => [summary.conversationId, summary])), [inbox.data, inbox.isError]);
  const threadSelectionKey = currentSession.isSuccess && !activeThread
    ? threadSelectionStorageKey(workspaceId, conversationId, currentSession.data.identityId) : undefined;
  const linkedThread = linkedThreadId ? threads.data?.find(candidate => candidate.id === linkedThreadId
    && candidate.thread.parentConversationId === conversationId) : undefined;
  const selectedThread = linkedThreadId !== undefined ? linkedThread
    : threadSelection && threadSelection.key === threadSelectionKey ? threadSelection.thread : undefined;
  const workIdentityId = currentSession.isSuccess ? currentSession.data.identityId : undefined;
  const workPaneOpen = !selectedThread && !linkedThreadId && (workPaneChoice ?? Boolean(!onCloseThread && workIdentityId
    && readThreadPins(threadPinsKey(workspaceId, workIdentityId)).some(tab => tab.threadId !== conversationId)
    && optionalLocalStorage.getItem(workPaneVisibilityKey(workspaceId, workIdentityId)) !== "0"));
  // Opening/restoring a thread defaults to reading it, not its contextual parent.
  const visibleThreadId = selectedThread?.id ?? (workPaneOpen ? workThreadId ?? undefined : undefined);
  const readingParent = Boolean(visibleThreadId && readingParentThreadId === visibleThreadId);
  const readBlocked = !readActive || (!onCloseThread && ((Boolean(linkedThreadId || selectedThread || visibleThreadId) && !readingParent) || (workPaneOpen && workThreadId === undefined)));
  const activateReadPane = (event: SyntheticEvent<HTMLElement>) => {
    if (!event.isTrusted || !event.currentTarget.contains(event.target as Node)
      || (event.target instanceof Element && event.target.closest("[data-thread-navigation]"))
      || (event.nativeEvent instanceof KeyboardEvent && ["Tab", "Escape", "Shift", "Control", "Alt", "Meta"].includes(event.nativeEvent.key))) return;
    onReadInteraction?.();
    if (visibleThreadId) setReadingParentThreadId(visibleThreadId);
  };
  const selectThread = (thread?: ConversationThread, identityId = currentSession.data?.identityId) => {
    if (!identityId || activeThread) return;
    // Tools and threads are peer surfaces, never two competing side panels.
    if (thread && workPaneOpen) { openThreadTab(thread); return; }
    if (thread) { setReadingParentThreadId(undefined); setWorkPaneOpen(false); }
    const key = threadSelectionStorageKey(workspaceId, conversationId, identityId);
    writeThreadSelection(key, thread?.id);
    if (key === threadSelectionKey) {
      restoredThreadSelectionKey.current = key;
      setThreadSelection(thread ? { key, thread } : undefined);
    }
    if (linkedThreadId !== undefined) {
      const root = thread?.thread.context.find(message => message.id === thread.thread.rootMessageId);
      void navigate({ to: "/app/workspaces/$workspaceId/conversations/$conversationId", params: { workspaceId, conversationId },
        search: { threadId: thread?.id ?? null }, hash: root ? `message-${root.sequence}` : location.hash,
        replace: true, resetScroll: false });
    }
  };
  useEffect(() => {
    if (onCloseThread || !workIdentityId) return;
    const key = threadPinsKey(workspaceId, workIdentityId);
    const restore = () => {
      if (readThreadPins(key).some(tab => tab.threadId !== conversationId)
        && optionalLocalStorage.getItem(workPaneVisibilityKey(workspaceId, workIdentityId)) !== "0") setWorkPaneOpen(true);
    };
    restore(); return subscribeThreadPins(key, restore);
  }, [workspaceId, conversationId, workIdentityId, onCloseThread]);
  useEffect(() => { if (selectedThread) setWorkPaneOpen(false); }, [selectedThread?.id]);
  function showWorkPane(open: boolean) {
    if (!workIdentityId) return;
    if (open) { selectThread(); setWorkThreadId(undefined); }
    setWorkPaneOpen(open);
    optionalLocalStorage.setItem(workPaneVisibilityKey(workspaceId, workIdentityId), open ? "1" : "0");
  }
  function openThreadTab(thread: ConversationMetadata) {
    if (!workIdentityId || !thread.thread || thread.workspaceId !== workspaceId) return;
    selectThread(); setWorkThreadId(undefined); setReadingParentThreadId(undefined);
    setThreadTabRequest({ tab: { kind: "thread", id: `thread:${thread.id}`, threadId: thread.id,
      parentConversationId: thread.thread.parentConversationId, title: threadDisplayName(thread) }, requestId: crypto.randomUUID() });
    showWorkPane(true);
  }
  useEffect(() => {
    if (!linkedThreadTabId || !workIdentityId || !threads.isSuccess) return;
    const target = threads.data.find(thread => thread.id === linkedThreadTabId && thread.thread.parentConversationId === conversationId);
    if (!target) return;
    openThreadTab(target);
    void navigate({ to: "/app/workspaces/$workspaceId/conversations/$conversationId", params: { workspaceId, conversationId }, search: { threadId: null }, replace: true, resetScroll: false });
  }, [linkedThreadTabId, workIdentityId, threads.isSuccess, threads.data]);
  useEffect(() => {
    if (!threadSelectionKey || linkedThreadId === undefined || (linkedThreadId && !linkedThread)) return;
    restoredThreadSelectionKey.current = threadSelectionKey;
    writeThreadSelection(threadSelectionKey, linkedThread?.id);
    setThreadSelection(current => linkedThread ? (current?.key === threadSelectionKey && current.thread === linkedThread
      ? current : { key: threadSelectionKey, thread: linkedThread }) : undefined);
  }, [threadSelectionKey, linkedThreadId, linkedThread]);
  useEffect(() => {
    if (linkedThreadId !== undefined || !threadSelectionKey || restoredThreadSelectionKey.current === threadSelectionKey
      || !threads.isSuccess || threads.isFetching) return;
    restoredThreadSelectionKey.current = threadSelectionKey;
    const rememberedId = readThreadSelection(threadSelectionKey);
    const thread = threads.data.find((candidate) => candidate.id === rememberedId
      && candidate.thread.parentConversationId === conversationId);
    setThreadSelection(thread ? { key: threadSelectionKey, thread } : undefined);
    if (rememberedId && !thread) writeThreadSelection(threadSelectionKey, undefined);
  }, [threadSelectionKey, threads.data, threads.isSuccess, threads.isFetching, conversationId, linkedThreadId]);
  const openThread = useMutation({
    mutationFn: async (message: ConversationMessage) => {
      const identityId = currentSession.data!.identityId;
      const thread = await conversations.createThread(conversationId, {
        actorIdentityId: identityId, rootMessageId: message.id,
      });
      return { thread, identityId };
    },
    onSuccess: ({ thread, identityId }) => {
      selectThread(thread, identityId);
      void queryClient.invalidateQueries({ queryKey: queryKeys.conversationThreads(conversationId), exact: true });
    },
  });
  const lifecycleConversationId = metadata.data?.thread?.parentConversationId ?? conversationId;
  const lifecycle = useQuery({
    queryKey: queryKeys.localConversationLifecycle(lifecycleConversationId),
    queryFn: () => localControl.getConversationLifecycle(lifecycleConversationId),
    retry: false,
    staleTime: 5_000,
    refetchInterval: (query) => snoozeRefetchInterval(query.state.data),
  });
  const localCapabilities = useQuery({
    queryKey: queryKeys.localCapabilities(),
    queryFn: () => localControl.capabilities(),
    retry: false,
    staleTime: 60_000,
  });
  const localAgents = useQuery({
    queryKey: queryKeys.localConversationAgents(conversationId),
    queryFn: async () => {
      const { agents } = await localControl.listConversationAgents(conversationId);
      return { agents, receivedAt: Date.now() };
    },
    retry: false,
    refetchInterval: (query) => query.state.status === "error" ? 30_000 : 5_000,
  });
  // Live steering/editing exists only behind verified durable control routes; otherwise rows stay immutable.
  const steeringControl = useMemo(() => resolveSteeringControl(localControl, localCapabilities.data), [localCapabilities.data]);
  const pendingControl = useMemo(() => resolvePendingMessageControl(localControl, localCapabilities.data), [localCapabilities.data]);
  const viewerId = currentSession.isSuccess ? currentSession.data.identityId : undefined;
  const deliveriesKey = queryKeys.messageDeliveries(conversationId, viewerId ?? "");
  const deliveries = useQuery({
    queryKey: deliveriesKey,
    queryFn: async () => new Map((await pendingControl!.conversationMessages(conversationId))
      .flatMap((message) => message.delivery ? [[message.id, message.delivery] as const] : [])),
    enabled: Boolean(pendingControl && viewerId),
    retry: false,
    refetchInterval: 5_000,
  });
  useEffect(() => {
    if (pendingControl && viewerId) void queryClient.invalidateQueries({ queryKey: deliveriesKey, exact: true });
  }, [messages.dataUpdatedAt]);
  // A failed projection read falls back to immutable rows rather than stale mutability.
  const timelineMessages = useMemo(() => withDeliveries(messages.data ?? [], deliveries.isError ? undefined : deliveries.data),
    [messages.data, deliveries.data, deliveries.isError]);
  const { connection, retry, reconciliationVersion } = useLiveConversation(conversationId, currentSession.data?.identityId, {
    suspended: Boolean(lifecycle.data && lifecycle.data.state !== "active"),
    parentId: metadata.data?.thread?.parentConversationId,
  });
  const participants = metadata.data?.participants ?? [];
  const currentMembership = workspaceMembers.data?.find(
    ({ identityId }) => identityId === currentSession.data?.identityId,
  );
  const currentParticipant = participants.find(({ id }) => id === currentSession.data?.identityId);
  const currentIdentity = identities.data?.find(({ id }) => id === currentSession.data?.identityId);
  const canViewTurnFailureNotices = currentSession.isSuccess && workspaceMembers.isSuccess && metadata.isSuccess
    && currentMembership?.status === "active"
    && Boolean(currentParticipant && currentParticipant.status !== "disabled");
  const canManageAgents = currentSession.isSuccess && workspace.isSuccess && workspace.data.status === "active" && metadata.isSuccess && metadata.data.workspaceId === workspaceId && workspaceMembers.isSuccess && identities.isSuccess
    && currentIdentity?.type === "human" && currentIdentity.status === "active" && currentMembership?.status === "active"
    && (currentMembership.accessRole === "owner" || currentMembership.accessRole === "admin");
  const canUseAgents = hostedPage() ? canViewTurnFailureNotices : canManageAgents;
  const canOpenDiagnostics = !hostedPage() && canViewTurnFailureNotices && canManageAgents;
  const markerReadsEnabled = canViewTurnFailureNotices && metadata.data?.workspaceId === workspaceId && Boolean(localCapabilities.data?.features.sessionLifecycleMarkers) && messages.isSuccess;
  const sessionUpdates = useSessionMarkers(conversationId, currentSession.data?.identityId, markerReadsEnabled,
    messages.data?.[0]?.sequence === 1 ? 0 : messages.data?.[0]?.sequence ?? 0, messages.data?.at(-1)?.sequence ?? 0);
  const profiles = useQuery({
    queryKey: queryKeys.localConversationAgentProfiles(conversationId, currentSession.data?.identityId),
    queryFn: ({ signal }) => localControl.conversationAgentProfiles(conversationId, signal),
    enabled: canOpenDiagnostics,
    retry: false,
    staleTime: 60_000,
  });
  const agentProfiles = useMemo(() => canOpenDiagnostics && !profiles.isError
    ? new Map(profiles.data?.agents.map(profile => [profile.identityId, profile])) : undefined,
    [canOpenDiagnostics, profiles.data, profiles.isError]);
  const [editRequest, setEditRequest] = useState<MessageDeliveryContext["editRequest"]>();
  const editLatestPending = (composer: HTMLElement) => {
    const latest = pendingControl ? latestEditablePendingMessage(timelineMessages, viewerId) : undefined;
    if (!latest) return false;
    setEditRequest((current) => ({ messageId: latest.id, nonce: (current?.nonce ?? 0) + 1, returnFocus: composer }));
    return true;
  };
  const deliveryContext: MessageDeliveryContext = {
    viewerId,
    conversationId,
    participants,
    steering: steeringControl,
    agents: localAgents.isError ? undefined : localAgents.data?.agents,
    pending: pendingControl,
    projectionReady: Boolean(pendingControl) && deliveries.isSuccess && !deliveries.isError,
    editRequest,
    onMessage: (message) => {
      if (message) queryClient.setQueryData<ConversationMessage[]>(queryKeys.conversationMessages(conversationId), (current) => mergeMessages(current, [message]));
      void queryClient.invalidateQueries({ queryKey: deliveriesKey, exact: true });
      void queryClient.invalidateQueries({ queryKey: queryKeys.conversationMessages(conversationId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.localConversationAgents(conversationId) });
    },
  };

  const refreshAgentState = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.localConversationAgentProfiles(conversationId, currentSession.data?.identityId) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.localConversationAgents(conversationId) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.conversationMessages(conversationId) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.workspaceConfiguration(workspaceId) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.localSessionMarkers(conversationId, currentSession.data?.identityId) });
  };
  const agentRequests = useAgentActions(conversationId, currentSession.data?.identityId, Boolean(canUseAgents), refreshAgentState, () => {
    for (const queryKey of [queryKeys.localCurrentSession(), queryKeys.workspaceMembers(workspaceId), queryKeys.identities()]) {
      void queryClient.invalidateQueries({ queryKey });
    }
  });
  const agentAction = useMutation({
    mutationFn: ({ action, identityId }: {
      action: AgentSessionAction;
      identityId: string;
    }) => {
      return agentRequests.submit(action, identityId);
    },
    onMutate: ({ action, identityId }) => {
      setBulkResults(undefined);
      if (action !== "cancel") return undefined;
      const previous = localAgents.data?.agents.find(agent => agent.identityId === identityId);
      queryClient.setQueryData(queryKeys.localConversationAgents(conversationId), (current: typeof localAgents.data) =>
        current ? { ...current, agents: current.agents.map((agent) => agent.identityId === identityId && agent.activity
          ? { ...agent, activity: { ...agent.activity, phase: "canceling" as const }, capabilities: { ...agent.capabilities, interrupt: false } }
          : agent) } : current,
      );
      return { previous };
    },
    onError: (_error, { identityId }, context) => {
      if (context?.previous) {
        queryClient.setQueryData(queryKeys.localConversationAgents(conversationId), (current: typeof localAgents.data) => current
          ? { ...current, agents: current.agents.map(agent => agent.identityId === identityId ? context.previous! : agent) } : current);
      }
      void queryClient.invalidateQueries({ queryKey: queryKeys.localConversationAgents(conversationId) });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.localConversationAgents(conversationId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.conversationMessages(conversationId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.workspaceConfiguration(workspaceId) });
    },
  });
  const lifecycleAction = useMutation({
    mutationFn: (state: "active" | "snoozed" | "settled") => localControl.updateConversationLifecycle(
      conversationId,
      state === "snoozed"
        ? { state, snoozedUntil: new Date(Date.now() + 60 * 60 * 1_000).toISOString() }
        : { state },
    ),
    onSuccess: (lifecycle) => {
      queryClient.setQueryData(queryKeys.localConversationLifecycle(lifecycleConversationId), lifecycle);
      announceLifecycleChange(currentSession.data?.identityId, lifecycleConversationId);
      void queryClient.invalidateQueries({ queryKey: queryKeys.localConversationLifecycle(lifecycleConversationId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.workspaceConversations(workspaceId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.localConversationAgents(conversationId) });
    },
  });
  useEffect(() => {
    if (markerReadsEnabled) void queryClient.invalidateQueries({ queryKey: queryKeys.localSessionMarkers(conversationId, currentSession.data?.identityId) });
  }, [agentRequests.actions, reconciliationVersion, markerReadsEnabled, conversationId, currentSession.data?.identityId, queryClient]);
  const bulkReceipt = latestBulkReceipt(agentRequests.actions);
  const bulkResultAction = bulkReceipt ? receiptBulkAction(bulkReceipt.action) : undefined;
  useEffect(() => { setBulkRetryIntents(new Map()); }, [bulkReceipt?.requestId]);
  useEffect(() => {
    if (bulkReceipt?.state === "succeeded" && bulkReceipt.results) {
      setBulkResults({ requestId: bulkReceipt.requestId, results: bulkReceipt.results });
      setBulkResultsExpanded(true);
    }
    if (bulkReceipt && !actionIsPending(bulkReceipt)) setPendingBulkTargets(undefined);
  }, [bulkReceipt]);
  const runBulkAction = async (action: BulkAgentAction) => {
    if ((action === "replace" || action === "replace-fresh") && sessionActionNotice) throw new Error(sessionActionNotice);
    setBulkRetryIntents(new Map());
    setBulkResults(undefined);
    setBulkResultsExpanded(true);
    setPendingBulkTargets(new Set(action === "replace" || action === "replace-fresh"
      ? participants.filter(({ type, status }) => (type === "agent" || type === "service") && status !== "disabled").map(({ id }) => id)
      : (localAgents.data?.agents ?? []).filter(({ state }) => action === "start"
        ? state === "unbound" || state === "stopped"
        : state === "idle" || state === "sleeping" || state === "running" || state === "disconnected" || state === "offline").map(({ identityId }) => identityId)));
    await agentRequests.submit(bulkActionRequest(action));
  };
  const startAllAgents = () => runBulkAction("start");
  const stopAllAgents = () => runBulkAction("stop");
  const replaceAllAgents = () => runBulkAction("replace");
  const freshAllAgents = () => runBulkAction("replace-fresh");
  const retryBulkAgent = async (identityId: string, action: AgentSessionAction) => {
    const previousRequestId = agentRequests.actions.find(receipt => receipt.identityId === identityId)?.requestId;
    setBulkRetryIntents(current => new Map(current).set(identityId, { action, previousRequestId }));
    await agentRequests.submit(action, identityId);
  };
  const bulkRetryActions = bulkRetryReceipts(bulkRetryIntents, agentRequests.actions);
  const sessionActionNotice = bulkSessionBlockReason(agentRequests.actions);
  const issueDialogParticipant = participants.find(({ id }) => id === issueDialogParticipantId);
  const attributionParticipants = useMemo<Participant[]>(() => {
    const byId = new Map(participants.map((participant) => [participant.id, participant]));
    const identitiesById = new Map((identities.data ?? []).map((identity) => [identity.id, identity]));
    for (const member of workspaceMembers.data ?? []) {
      if (byId.has(member.identityId)) continue;
      const identity = identitiesById.get(member.identityId);
      if (!identity) continue;
      byId.set(identity.id, {
        id: identity.id,
        handle: member.mentionHandle,
        type: identity.type,
        displayName: identity.displayName,
        role: member.roleLabel,
        profile: member.profileOverride ?? identity.publicProfile,
        status: member.status,
      });
    }
    return [...byId.values()];
  }, [identities.data, participants, workspaceMembers.data]);
  const localAgentMap = useMemo(
    () => localAgents.data ? new Map(localAgents.data.agents.map((agent) => [agent.identityId, agent])) : undefined,
    [localAgents.data],
  );
  const localStatus = localAgents.isSuccess ? "available" : localAgents.isError ? "unavailable" : "loading";
  useLayoutEffect(() => {
    if (!canOpenDiagnostics) return;
    const humanId = currentSession.data!.identityId;
    return () => {
      // Purge privileged Phase 1 projections on observed access/identity loss and navigation.
      // New history/detail/report data never enters this shared cache.
      for (const queryKey of [queryKeys.localConversationTurnFailures(conversationId, humanId), queryKeys.localConversationAgents(conversationId), queryKeys.localConversationAgentProfiles(conversationId, humanId)]) {
        void queryClient.cancelQueries({ queryKey, exact: true });
        queryClient.removeQueries({ queryKey, exact: true });
      }
    };
  }, [canOpenDiagnostics, currentSession.data?.identityId, conversationId, queryClient]);
  const turnFailures = useQuery({
    queryKey: queryKeys.localConversationTurnFailures(conversationId, currentSession.data?.identityId),
    queryFn: () => localControl.listConversationTurnFailures(conversationId),
    enabled: canViewTurnFailureNotices && !hostedPage(),
    retry: false,
    refetchInterval: 10_000,
  });
  const pendingActions: PendingAgentActions = {
    individuals: new Map(agentRequests.actions.filter(action => action.identityId && actionIsPending(action))
      .map(action => [action.identityId!, { action: action.action as AgentSessionAction, identityId: action.identityId!, requestedAt: action.requestedAt }])),
    bulk: bulkReceipt && actionIsPending(bulkReceipt) && bulkResultAction ? {
      action: bulkResultAction, requestedAt: bulkReceipt.requestedAt,
      identityIds: pendingBulkTargets ?? new Set(participants.filter(({ type, status }) => (type === "agent" || type === "service") && status !== "disabled").map(({ id }) => id)),
    } : undefined,
  };
  const participantActionErrors = new Map(agentRequests.actions.filter(action => action.identityId && action.error && !action.dismissed)
    .map(action => [action.identityId!, { message: action.error!, unconfirmed: action.state === "unconfirmed", requestId: action.requestId,
      failedStart: action.state === "failed" && action.action === "start" }]));
  const bulkActionError = bulkReceipt?.error && !bulkReceipt.dismissed ? bulkReceipt.error : undefined;
  const dismissAgentError = (identityId: string) => {
    const error = participantActionErrors.get(identityId);
    if (error) agentRequests.dismiss(error.requestId);
    if (agentAction.variables?.identityId === identityId) agentAction.reset();
  };
  const dismissBulkError = () => { if (bulkReceipt) agentRequests.dismiss(bulkReceipt.requestId); };
  const [refreshingParticipants, setRefreshingParticipants] = useState<ReadonlySet<string>>(new Set());
  const [participantSnapshots, setParticipantSnapshots] = useState<ReadonlyMap<string, { receivedAt: number; attemptedAt: number; refreshFailed: boolean; refreshError?: string }>>(new Map());
  const refreshParticipant = async (identityId: string) => {
    void profiles.refetch();
    if (refreshingParticipants.has(identityId)) return;
    setRefreshingParticipants(current => new Set(current).add(identityId));
    try {
      const agent = await localControl.conversationAgent(conversationId, identityId);
      queryClient.setQueryData(queryKeys.localConversationAgents(conversationId), (current: typeof localAgents.data) => current
        ? { ...current, agents: current.agents.some(candidate => candidate.identityId === identityId)
          ? current.agents.map(candidate => candidate.identityId === identityId ? agent : candidate)
          : [...current.agents, agent] }
        : { agents: [agent], receivedAt: 0 });
      const receivedAt = Date.now();
      setParticipantSnapshots(current => new Map(current).set(identityId, { receivedAt, attemptedAt: receivedAt, refreshFailed: false }));
    } catch (error) {
      setParticipantSnapshots(current => new Map(current).set(identityId, { receivedAt: current.get(identityId)?.receivedAt ?? localAgents.data?.receivedAt ?? 0, attemptedAt: Date.now(), refreshFailed: true, refreshError: agentStatusRequestError(error) }));
      queryClient.setQueryData(queryKeys.localConversationAgents(conversationId), (current: typeof localAgents.data) => current
        ? { ...current, agents: current.agents.map(agent => agent.identityId === identityId
          ? { ...agent, state: "uncertain" as const, activity: undefined, capabilities: { start: false, replace: false, stop: false, steer: false, interrupt: false, reconnect: false } } : agent) } : current);
    } finally {
      await agentRequests.refresh();
      setRefreshingParticipants(current => { const next = new Set(current); next.delete(identityId); return next; });
    }
  };
  const diagnosticsSnapshot: AgentDiagnosticsSnapshot = {
    // Keep actual receipt time separate from React Query's optimistic cache updates.
    receivedAt: localAgents.data?.receivedAt ?? 0,
    refreshing: localAgents.isFetching,
    refreshFailed: localAgents.isError,
    refreshError: localAgents.isError ? agentStatusRequestError(localAgents.error) : undefined,
    refresh: () => { void localAgents.refetch(); },
  };
  const participantSnapshot = (identityId: string): AgentDiagnosticsSnapshot => {
    const snapshot = participantSnapshots.get(identityId);
    return {
      ...diagnosticsSnapshot,
      ...(snapshot && snapshot.attemptedAt > diagnosticsSnapshot.receivedAt ? snapshot : {}),
      refreshing: refreshingParticipants.has(identityId),
      refresh: () => { void refreshParticipant(identityId); },
    };
  };
  const focusMessage = (sequence: number, focus = true) => {
    const target = scrollRef.current?.querySelector<HTMLElement>(`[data-message-sequence="${sequence}"]`);
    target?.scrollIntoView({ block: "center" });
    if (focus) target?.focus({ preventScroll: true });
    return Boolean(target);
  };
  // A brief visual marker for a linked/search target; it never affects read state.
  const highlightMessage = (sequence: number) => {
    const target = scrollRef.current?.querySelector<HTMLElement>(`[data-message-sequence="${sequence}"]`);
    if (!target) return;
    target.dataset.targetHighlight = "";
    window.setTimeout(() => { delete target.dataset.targetHighlight; }, 2_500);
  };
  const viewMessage = (sequence: number) => {
    // Called by the details dialog after its focus scope has closed. On mobile,
    // pass ownership to the outer drawer rather than racing its focus restoration.
    if (rosterOpen) {
      drawerMessageFocus.current = sequence;
      setRosterOpen(false);
    } else focusMessage(sequence);
  };
  const reviewAgentId = viewHash.startsWith("review-session-") ? viewHash.slice("review-session-".length) : undefined;
  const participantFeedback = {
    reviewAgentId: agentRequests.actions.some(action => action.identityId === reviewAgentId) ? undefined : reviewAgentId,
    threadCreation: metadata.data?.thread?.createdBy,
    agentProfiles,
    diagnosticScope: canOpenDiagnostics ? { humanIdentityId: currentSession.data!.identityId, workspaceId, conversationId } : undefined,
    onViewMessage: viewMessage,
    pendingActions,
    diagnosticsSnapshot,
    bulkActionError,
    bulkRetryActions,
    sessionActionNotice,
    onRetryBulkAgent: retryBulkAgent,
    participantActionErrors,
    refreshingParticipants,
    onRefreshParticipant: refreshParticipant,
    participantSnapshot,
  };
  const settled = lifecycle.data?.state === "settled";
  const focusedTask = metadata.data?.thread?.task;
  const taskClosed = Boolean(focusedTask?.closedAt);
  const taskBusy = Boolean(focusedTask && ["pending","starting","running"].includes(focusedTask.state));
  const lifecycleLabel = lifecycle.data?.state === "snoozed" ? "Snoozed"
    : lifecycle.data?.state === "settled" ? "Archived"
      : undefined;

  const timelineReady = !metadata.isLoading && !messages.isLoading && !metadata.error && !messages.error && Boolean(metadata.data);
  const isTimelineEndVisible = useCallback(() => {
    const scroll = scrollRef.current;
    // Consumers check focus at read/delivery time. Keep exposed geometry valid
    // across a refocus that does not cause a React render.
    if (!timelineReady || readBlocked || !scroll || !nearEndRef.current) return false;
    const sequence = messages.data?.at(-1)?.sequence;
    const viewport = scroll.getBoundingClientRect();
    // Use the same physical visibility for read acknowledgements and alerts.
    // A modal can cover a focused timeline without changing its scroll position.
    // The end marker also covers empty threads and notices after the last message.
    return [sequence === undefined ? null : scroll.querySelector<HTMLElement>(`[data-message-sequence="${sequence}"]`),
      scroll.querySelector<HTMLElement>("[data-timeline-end]")].some(element => {
      if (!element) return false;
      const rect = element.getBoundingClientRect();
      const top = Math.max(rect.top, viewport.top, 0), bottom = Math.min(rect.bottom, viewport.bottom, window.innerHeight);
      if (bottom <= top || rect.width <= 0) return false;
      const hit = document.elementFromPoint(Math.min(rect.right, window.innerWidth) - Math.min(rect.width / 2, 20), (top + bottom) / 2);
      return Boolean(hit && element.contains(hit));
    });
  }, [messages.data, readBlocked, timelineReady]);
  const reportView = useCallback((nearEnd = isTimelineEndVisible()) => {
    window.dispatchEvent(new CustomEvent("minu-conversation-view", { detail: { conversationId, nearEnd } }));
    return nearEnd;
  }, [conversationId, isTimelineEndVisible]);
  const searchLauncher = useSearchLauncher();
  // Search always scopes to the parent Conversation, including from a thread.
  const searchScopeId = metadata.data?.thread?.parentConversationId ?? conversationId;
  const searchHere = !onCloseThread && searchLauncher ? (returnFocus?: HTMLElement | null) => searchLauncher.open({ conversationId: searchScopeId, returnFocus }) : undefined;
  useEffect(() => {
    if (!searchHere) return;
    const mac = isMacPlatform();
    const find = (event: KeyboardEvent) => {
      // Leave browser find alone in modal dialogs; the non-modal thread panel still belongs to this view.
      if (event.defaultPrevented || !isFindShortcut(event, mac) || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      event.preventDefault();
      searchHere(document.activeElement instanceof HTMLElement ? document.activeElement : null);
    };
    window.addEventListener("keydown", find);
    return () => window.removeEventListener("keydown", find);
  });

  useLayoutEffect(() => {
    nearEndRef.current = !/^#?message-\d+$/.test(viewHash);
    previousMessageCountRef.current = undefined;
    setUnseenMessages(0);
    reportView();
  }, [conversationId]);

  const markRead = useCallback(() => {
    const viewingEnd = reportView();
    const identityId = currentSession.data?.identityId;
    const sequence = messages.data?.at(-1)?.sequence;
    if (!viewingEnd || !identityId || sequence === undefined || document.visibilityState !== "visible"
      || !document.hasFocus() || sequence <= requestedReadSequence.current) return;
    requestedReadSequence.current = sequence;
    void conversations.acknowledgeRead(conversationId, sequence).then(acknowledged => {
      writeReadSequence(optionalLocalStorage, identityId, conversationId, acknowledged);
      window.dispatchEvent(new Event("minu-read-state"));
    }).catch(() => { if (requestedReadSequence.current === sequence) requestedReadSequence.current = 0; });
  }, [conversationId, currentSession.data?.identityId, messages.data, reportView]);

  useEffect(() => {
    if (timelineReady && reconciliationVersion > 0) markRead();
  }, [markRead, reconciliationVersion, timelineReady]);

  useLayoutEffect(() => {
    const scroll = scrollRef.current;
    // Messages may arrive before metadata; don't consume the initial count until the timeline mounts.
    if (!timelineReady || !scroll) return;
    const count = messages.data?.length ?? 0;
    const previousCount = previousMessageCountRef.current;
    previousMessageCountRef.current = count;
    if (nearEndRef.current) {
      scrollToLatest(scroll);
      setUnseenMessages(0);
      markRead();
    } else if (previousCount !== undefined && count > previousCount) {
      setUnseenMessages((current) => current + count - previousCount);
    }
  }, [conversationId, markRead, messages.data?.length, scrollToLatest, timelineReady]);

  useLayoutEffect(() => {
    const scroll = scrollRef.current;
    const content = scroll?.firstElementChild;
    if (!timelineReady || !scroll || !content) return;
    // Diagrams, syntax highlighting, composer resizing, and viewport changes can all move the end.
    const observer = new ResizeObserver(() => {
      if (nearEndRef.current) { scrollToLatest(scroll); markRead(); }
    });
    observer.observe(scroll);
    observer.observe(content);
    return () => observer.disconnect();
  }, [conversationId, markRead, scrollToLatest, timelineReady]);
  useEffect(() => {
    const visible = () => markRead();
    const requestedView = () => reportView();
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("focus", visible);
    window.addEventListener("online", visible);
    window.addEventListener("minu-conversation-view-request", requestedView);
    reportView();
    return () => {
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("focus", visible);
      window.removeEventListener("online", visible);
      window.removeEventListener("minu-conversation-view-request", requestedView);
      reportView(false);
    };
  }, [markRead, reportView]);

  useLayoutEffect(() => {
    if (!timelineReady || messages.isFetching || focusedHash.current === viewHash) return;
    const match = /^message-(\d+)$/.exec(viewHash);
    if (match) {
      nearEndRef.current = false;
      if (!focusMessage(Number(match[1]), !readBlocked)) return;
      focusedHash.current = viewHash;
      highlightMessage(Number(match[1]));
      if (scrollRef.current) nearEndRef.current = isNearTimelineEnd(scrollRef.current);
      if (nearEndRef.current) setUnseenMessages(0);
      markRead();
    } else if (reviewAgentId || viewHash.startsWith("participant-")) {
      focusedHash.current = viewHash;
      const id = reviewAgentId ?? viewHash.slice("participant-".length);
      const triggers = document.querySelectorAll<HTMLElement>(`[data-participant-id="${CSS.escape(id)}"] button[aria-label^="Open actions for"]`);
      const trigger = [...triggers].find(node => node.getClientRects().length > 0)
        ?? document.querySelector<HTMLElement>('button[aria-label="Show participants"]');
      trigger?.focus();
    } else focusedHash.current = undefined;
  }, [viewHash, reviewAgentId, timelineReady, messages.data, messages.isFetching, markRead, readBlocked]);

  if (metadata.isLoading || messages.isLoading) {
    return <div className="grid h-full place-items-center text-sm text-[var(--muted)]">Loading Conversation…</div>;
  }
  if (metadata.error || messages.error || !metadata.data) {
    const error = metadata.error ?? messages.error;
    return (
      <div className="grid h-full place-items-center p-6">
        <div className="empty-state max-w-lg">
          <AlertCircle className="h-5 w-5 text-[var(--danger)]" />
          <h1 className="font-semibold">Unable to open Conversation</h1>
          <p>{error instanceof Error ? error.message : "Conversation metadata is unavailable."}</p>
        </div>
      </div>
    );
  }

  return (
    <Dialog.Root open={Boolean(selectedThread)} modal={false} onOpenChange={(open) => { if (!open) selectThread(); }}>
    <ConversationSplit storageKey={workIdentityId ? conversationSplitKey(workspaceId, workIdentityId) : undefined} enabled={!onCloseThread && Boolean(selectedThread || workPaneOpen)}>
      <section className="conversation-primary flex min-h-0 min-w-0 flex-1 flex-col"
        onPointerDownCapture={activateReadPane} onFocusCapture={activateReadPane}
        onWheelCapture={activateReadPane} onKeyDownCapture={activateReadPane}>
        <header className="conversation-header pane-header flex shrink-0 items-center gap-x-3 gap-y-1.5 border-b border-[var(--border)] bg-[var(--panel)] px-4 md:px-5">
          <div className="conversation-heading min-w-0 flex-1">
            <h1 className="truncate text-[13px] font-medium" title={activeThread ? threadDisplayName(metadata.data) : metadata.data.name}>{activeThread ? threadDisplayName(metadata.data) : metadata.data.name}</h1>
            <span className="sr-only" role="status" aria-label={`Live updates ${connection}`}>Live updates {connection}</span>
          </div>
          <div className="ml-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-2">
          {connection === "disconnected" ? (
            <button className="button-secondary" type="button" onClick={retry}>
              <RefreshCw className="h-3.5 w-3.5" /> Retry
            </button>
          ) : null}
          {lifecycleLabel ? <span className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${settled ? "border-[var(--border)] text-[var(--muted)]" : "border-[var(--accent)]/40 text-[var(--accent)]"}`}>{lifecycleLabel}</span> : null}
          {!metadata.data.deletionPending && !activeThread && canOpenDiagnostics && lifecycle.data && lifecycle.data.state !== "active" ? (
            <button className="button-secondary" type="button" disabled={lifecycleAction.isPending} onClick={() => lifecycleAction.mutate("active")}>Reopen</button>
          ) : null}
          {!activeThread ? <ThreadMenu threads={threads.data ?? []} unread={threadUnread} selectedThreadId={selectedThread?.id}
            onOpenThread={(thread, trigger) => { threadTriggerRef.current = trigger; selectThread(thread); }}
            onOpenThreadTab={openThreadTab}
            onViewMessage={message => { focusMessage(message.sequence); highlightMessage(message.sequence); }} /> : null}
          {(searchHere || onOpenAsTab || (!onCloseThread && metadata.data.thread) || !onCloseThread || threadTabActions) ? <CompactHeaderActions label={activeThread ? "Thread actions" : "Conversation actions"}>
          {(onOpenAsTab || (!onCloseThread && metadata.data.thread)) ? <button data-thread-navigation type="button" className="button-secondary" onClick={() => {
            if (onOpenAsTab) onOpenAsTab();
            else if (metadata.data.thread) void navigate({ to: "/app/workspaces/$workspaceId/conversations/$conversationId", params: { workspaceId, conversationId: metadata.data.thread.parentConversationId }, search: { threadId: null, threadTabId: conversationId } });
          }}>Open in tab</button> : null}
          {!onCloseThread ? <button type="button" className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
            disabled={!workIdentityId} aria-label={workPaneOpen ? "Hide work pane" : "Show work pane"} aria-pressed={workPaneOpen} onClick={() => showWorkPane(!workPaneOpen)}>
            <PanelRightOpen aria-hidden="true" className="h-4 w-4" />
          </button> : null}
          {threadTabActions}
          </CompactHeaderActions> : null}
          <Drawer
            open={rosterOpen}
            onOpenChange={setRosterOpen}
            onCloseAutoFocus={(event) => {
              const sequence = drawerMessageFocus.current;
              if (sequence === undefined) return;
              event.preventDefault();
              drawerMessageFocus.current = undefined;
              focusMessage(sequence);
            }}
            side="right"
            title="Participants"
            description="Public members of this Conversation."
            trigger={(
              <button className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)] focus-visible:outline-2 focus-visible:outline-[var(--accent)] ${activeThread || selectedThread ? "" : "lg:hidden"}`} type="button" aria-label="Show participants">
                <Users className="h-4 w-4" />
              </button>
            )}
          >
            <MemberRoster
              participants={participants}
              currentHumanIdentityId={currentSession.data?.identityId}
              messages={messages.data ?? []}
              localAgents={localAgentMap}
              localStatus={localStatus}
              showDiagnostics={canOpenDiagnostics}
              {...participantFeedback}
              drawer
              readOnly={settled || taskClosed || !canUseAgents}
              onStartAgent={(identityId, contextMode: LocalSessionContextMode) => agentAction.mutateAsync({
                action: contextMode === "fresh" ? "start-fresh" : "start",
                identityId,
              })}
              onReconnectAgent={(identityId) => agentAction.mutateAsync({ action: "reconnect", identityId })}
              onReplaceAgent={(identityId, contextMode: LocalSessionContextMode) => agentAction.mutateAsync({
                action: contextMode === "fresh" ? "replace-fresh" : "replace",
                identityId,
              })}
              onCancelAgent={(identityId) => agentAction.mutateAsync({ action: "cancel", identityId })}
              onStopAgent={(identityId) => agentAction.mutateAsync({ action: "stop", identityId })}
              onRecoverRuntime={(identityId, restart) => agentAction.mutateAsync({ action: restart ? "restart-runtime" : "stop-runtime", identityId })}
              onStartAllAgents={localCapabilities.data?.features.agentBulkStart ? startAllAgents : undefined}
              onStopAllAgents={localCapabilities.data?.features.agentBulkStop ? stopAllAgents : undefined}
              onReplaceAllAgents={localCapabilities.data?.features.agentBulkReplace ? replaceAllAgents : undefined}
              onFreshAllAgents={localCapabilities.data?.features.agentBulkFresh ? freshAllAgents : undefined}
              bulkResultAction={bulkResultAction}
              onDismissAgentError={dismissAgentError}
              onDismissBulkError={dismissBulkError}
              bulkResults={bulkResults?.requestId === bulkReceipt?.requestId ? bulkResults?.results : undefined}
              bulkResultsExpanded={bulkResultsExpanded}
              onToggleBulkResults={() => setBulkResultsExpanded((expanded) => !expanded)}
              onDismissBulkResults={() => setBulkResults(undefined)}
            />
          </Drawer>
          {onCloseThread ? <button data-thread-navigation type="button" className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]" aria-label="Close thread" onClick={onCloseThread}><X aria-hidden="true" className="h-4 w-4" /></button> : null}
          </div>
        </header>
        {copyFeedback ? <p role="status" className="border-b border-[var(--border)] px-4 py-2 text-xs text-[var(--muted)]">{copyFeedback}</p> : null}
        {connection === "polling" ? <p role="status" className="border-b border-[var(--border)] px-4 py-2 text-xs text-[var(--muted)]">Live updates are unavailable in this browser. Checking periodically; notification sounds are unavailable in this fallback mode.</p> : null}
        {metadata.data.deletionPending ? <p role="status" className="border-b border-[var(--border)] px-4 py-2 text-xs text-[var(--muted)]">Conversation deletion is in progress. Use Delete conversation in its menu to retry incomplete cleanup.</p> : null}
        {settled && !metadata.data.deletionPending ? (
          <div className="border-b border-[var(--border)] bg-[var(--panel)] px-4 py-2 text-xs text-[var(--muted)]" role="status">
            This Conversation is archived and read-only. Reopen it to send messages, edit participants, or manage agents.
          </div>
        ) : null}
        {activeThread ? <ThreadCreationInfo createdBy={metadata.data.thread?.createdBy} /> : null}
        {focusedTask?<div aria-label="Thread status" className="flex flex-wrap items-center gap-2 border-b border-[var(--border)] px-4 py-2 text-xs sm:px-6">
          <span>{taskClosed?"Closed":focusedTask.state} · {focusedTask.initiator==="agent"?"Agent-created":"Human-started"}</span>
          {focusedTask.resultMessageId&&!focusedTask.reportMessageId?<span>Result retained; not reported to main.</span>:null}
          {!hostedPage()&&!taskClosed&&!taskBusy&&canManageAgents?<button className="button-secondary ml-auto" type="button" disabled={taskClosing} onClick={async()=>{
            setTaskClosing(true);setTaskCloseError(undefined);
            try{await localControl.closeConversationTask(conversationId);void queryClient.invalidateQueries({queryKey:queryKeys.conversation(conversationId),exact:true});
              if(metadata.data.thread)void queryClient.invalidateQueries({queryKey:queryKeys.conversationThreads(metadata.data.thread.parentConversationId),exact:true});}
            catch{setTaskCloseError("The thread could not be closed. Its agent must be idle or stopped.");}finally{setTaskClosing(false);}
          }}>{taskClosing?"Closing…":"Close thread to replies"}</button>:null}
          {taskCloseError?<p role="alert" className="w-full text-[var(--danger)]">{taskCloseError}</p>:null}
        </div>:null}
        {openThread.error ? <ErrorNotice className="border-b border-[var(--border)] px-4 py-2" dismissLabel="Dismiss thread error" onDismiss={openThread.reset}>{openThread.error.message}</ErrorNotice> : null}
        {linkedThreadId && threads.isSuccess && !threads.isFetching && !linkedThread ? <ErrorNotice
          className="border-b border-[var(--border)] px-4 py-2" dismissLabel="Close thread" onDismiss={() => selectThread()}>Thread is unavailable.</ErrorNotice> : null}
        {linkedThreadTabId && threads.isSuccess && !threads.data.some(thread => thread.id === linkedThreadTabId && thread.thread.parentConversationId === conversationId) ? <ErrorNotice
          className="border-b border-[var(--border)] px-4 py-2" dismissLabel="Close thread tab link" onDismiss={() => { void navigate({ to: "/app/workspaces/$workspaceId/conversations/$conversationId", params: { workspaceId, conversationId }, search: { threadId: null }, replace: true }); }}>Thread is unavailable.</ErrorNotice> : null}
        {threads.error && !activeThread ? <ErrorNotice className="border-b border-[var(--border)] px-4 py-2" dismissLabel="Retry threads" onDismiss={() => { void threads.refetch(); }}>{threads.error.message}</ErrorNotice> : null}
        {inbox.isError && !activeThread && Boolean(threads.data?.length) ? <div role="status" className="flex items-center gap-2 border-b border-[var(--border)] px-4 py-2 text-xs text-[var(--muted)]">
          <span>Unread counts unavailable.</span>
          <button type="button" className="underline underline-offset-2" onClick={() => { void inbox.refetch(); }}>Retry unread counts</button>
        </div> : null}
        {bulkActionError ? <ErrorNotice className="border-b border-[var(--danger)]/30 bg-[var(--panel)] px-4 py-2" dismissLabel="Dismiss bulk action error" onDismiss={dismissBulkError}>{bulkActionError}</ErrorNotice> : null}
        {[
          { name: "Conversation status", mutation: lifecycleAction },
        ].map(({ name, mutation }) => mutation.error ? (
          <ErrorNotice
            key={name}
            className="border-b border-[var(--danger)]/30 bg-[var(--panel)] px-4 py-2"
            dismissLabel={`Dismiss ${name} error`}
            onDismiss={mutation.reset}
          >
            {mutation.error.message}
          </ErrorNotice>
        ) : null)}
        {markerReadsEnabled && (sessionUpdates.unavailable || sessionUpdates.more) ? <div role="status" className="flex items-center gap-2 border-b border-[var(--border)] px-4 py-1 text-xs text-[var(--muted)]">
          {sessionUpdates.unavailable ? <>Session updates unavailable. <button type="button" className="underline" onClick={sessionUpdates.refresh}>Refresh session updates</button></>
            : <button type="button" className="underline" disabled={sessionUpdates.fetching} onClick={() => void sessionUpdates.loadMore()}>Load earlier session updates</button>}
        </div> : null}
        <div className="relative min-h-0 flex-1">
          <div
            ref={scrollRef}
            className="minu-scroll absolute inset-0 overflow-y-auto bg-[var(--bg)]"
            onScroll={(event) => {
              const scroll = event.currentTarget;
              const previousLayout = scrollLayoutRef.current;
              const layoutChanged = previousLayout.scrollHeight !== scroll.scrollHeight
                || previousLayout.clientHeight !== scroll.clientHeight;
              // Layout/clamping can emit scroll before ResizeObserver. Don't mistake that for reading history.
              if (nearEndRef.current && layoutChanged) scrollToLatest(scroll);
              else nearEndRef.current = isNearTimelineEnd(scroll);
              scrollLayoutRef.current = { scrollHeight: scroll.scrollHeight, clientHeight: scroll.clientHeight };
              if (nearEndRef.current) {
                setUnseenMessages(0);
                markRead();
              } else reportView(false);
            }}
          >
            <div>
            {threadRoot ? <article aria-label="Thread root" className="border-b border-[var(--border)] px-4 py-4 sm:px-6">
              <strong className="text-sm font-medium">{participantLabel(attributionParticipants.find(({ id }) => id === threadRoot.participantId), threadRoot.participantId)}</strong>
              <div className="mt-2"><MessageMarkdown body={threadRoot.body} /><MessageImages attachments={threadRoot.attachments ?? []} conversationId={threadRoot.conversationId} /></div>
            </article> : null}
            <ConversationTimeline
              messages={timelineMessages}
              renderMessageDelivery={(message, row) => "delivery" in message || (pendingControl && viewerId && message.participantId === viewerId)
                ? <MessageDeliveryControls key={`${message.id}:${viewerId ?? ""}`} message={message} context={deliveryContext} row={row} /> : null}
              threads={threads.data}
              threadUnread={threadUnread}
              hideEmptyState={activeThread}
              onStartFocusedTask={!hostedPage() && !activeThread && !settled && canManageAgents && currentParticipant?.type === "human" && currentParticipant.status !== "disabled" && participants.some(p => p.type === "agent" && p.status !== "disabled")
                ? (message, trigger) => setTaskDraft({ message, trigger }) : undefined}
              canStartThread={!settled && !openThread.isPending && currentParticipant?.type === "human" && currentParticipant.status !== "disabled"}
              onCopy={async(message,kind)=>{
                let text=message.body;
                if(kind==="link"){
                  const thread=metadata.data.thread;
                  const link=new URL(conversationBrowserPath(workspaceId, thread?.parentConversationId??conversationId),window.location.origin);
                  if(thread){link.searchParams.set("threadId",conversationId);link.searchParams.set("threadMessage",String(message.sequence));}
                  else link.hash=`message-${message.sequence}`;
                  text=link.href;
                }
                setCopyFeedback(undefined);
                try{await navigator.clipboard.writeText(text);setCopyFeedback(kind==="link"?"Link copied.":"Message copied.");}
                catch{setCopyFeedback("Couldn’t copy. Select the message text or copy the address from your browser instead.");}
              }}
              onOpenThread={activeThread ? undefined : (message, trigger, selected) => {
                threadTriggerRef.current = trigger;
                const thread = selected ?? threads.data?.find((candidate) => candidate.thread.rootMessageId === message.id && !candidate.thread.task);
                if (thread) selectThread(thread);
                else openThread.mutate(message);
              }}
              participants={participants}
              attributionParticipants={attributionParticipants}
              turnFailureNotices={turnFailures.data?.notices}
              sessionMarkers={sessionUpdates.markers}
              conversationId={conversationId}
              canOpenIssueDetails={canOpenDiagnostics}
              onViewIssueDetails={(identityId, trigger, notice) => {
                issueNoticeTriggerRef.current = trigger;
                setSelectedIssue(notice);
                setIssueDialogParticipantId(identityId);
                setIssueDialogOpen(true);
              }}
            />
            <div data-timeline-end aria-hidden="true" className="h-px" />
            </div>
          </div>
          {unseenMessages ? (
            <button
              type="button"
              className="button-secondary absolute bottom-3 left-1/2 z-10 -translate-x-1/2 shadow-lg"
              onClick={() => {
                nearEndRef.current = true;
                setUnseenMessages(0);
                markRead();
                scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
              }}
            >
              {unseenMessages} new {unseenMessages === 1 ? "message" : "messages"}
            </button>
          ) : null}
        </div>
        <ConversationComposer
          key={`${conversationId}:${currentSession.data?.identityId ?? currentSession.status}`}
          participants={participants}
          workspaceId={workspaceId}
          conversationId={conversationId}
          agentProfiles={agentProfiles}
          currentHumanIdentityId={currentSession.isSuccess ? currentSession.data.identityId : undefined}
          identityStatus={currentSession.isPending ? "loading" : currentSession.isError ? "unavailable" : "ready"}
          thread={activeThread}
          defaultRecipientId={threadDefaultRecipient(metadata.data)}
          agents={localAgents.isError ? undefined : localAgents.data?.agents}
          steering={steeringControl}
          onEditLatestPending={editLatestPending}
          activity={<ConversationActivityStrip agents={localAgents.data?.agents ?? []} participants={participants} />}
          readOnlyReason={taskClosed ? "This thread is closed to replies." : taskBusy ? "The agent is working in this thread. Wait for its result before sending follow-up work." : settled ? "This Conversation is archived. Reopen it to send a message." : undefined}
        />
      </section>
      {!onCloseThread && workPaneOpen && workIdentityId ? <ConversationWorkPane key={`${conversationId}:${workIdentityId}`} workspaceId={workspaceId} identityId={workIdentityId} conversationId={conversationId}
        threadToOpen={threadTabRequest} onThreadRequestHandled={threadRequestHandled} onActiveThreadChange={setActiveWorkThread} onClose={() => showWorkPane(false)}
        onOpenThreadInMain={id => { void navigate({ to: "/app/workspaces/$workspaceId/conversations/$conversationId", params: { workspaceId, conversationId: id }, search: { threadId: null } }); }}
        renderThread={(thread, active, close, actions) => <ConversationPageContent key={`${thread.id}:${workIdentityId}`} workspaceId={workspaceId} conversationId={thread.id}
          rootMessage={thread.thread?.context.find(message => message.id === thread.thread?.rootMessageId)} onCloseThread={close} threadTabActions={actions}
          readActive={active && readingParentThreadId !== thread.id} onReadInteraction={() => setReadingParentThreadId(undefined)} />} /> : null}
      {!activeThread && !selectedThread && !workPaneOpen ? <div className="hidden lg:block">
        <MemberRoster
          participants={participants}
          currentHumanIdentityId={currentSession.data?.identityId}
          messages={messages.data ?? []}
          localAgents={localAgentMap}
          localStatus={localStatus}
          showDiagnostics={canOpenDiagnostics}
          {...participantFeedback}
          readOnly={settled || taskClosed || !canUseAgents}
          onStartAgent={(identityId, contextMode: LocalSessionContextMode) => agentAction.mutateAsync({
            action: contextMode === "fresh" ? "start-fresh" : "start",
            identityId,
          })}
          onReconnectAgent={(identityId) => agentAction.mutateAsync({ action: "reconnect", identityId })}
          onReplaceAgent={(identityId, contextMode: LocalSessionContextMode) => agentAction.mutateAsync({
            action: contextMode === "fresh" ? "replace-fresh" : "replace",
            identityId,
          })}
          onCancelAgent={(identityId) => agentAction.mutateAsync({ action: "cancel", identityId })}
          onStopAgent={(identityId) => agentAction.mutateAsync({ action: "stop", identityId })}
          onRecoverRuntime={(identityId, restart) => agentAction.mutateAsync({ action: restart ? "restart-runtime" : "stop-runtime", identityId })}
          onStartAllAgents={localCapabilities.data?.features.agentBulkStart ? startAllAgents : undefined}
          onStopAllAgents={localCapabilities.data?.features.agentBulkStop ? stopAllAgents : undefined}
          onReplaceAllAgents={localCapabilities.data?.features.agentBulkReplace ? replaceAllAgents : undefined}
          onFreshAllAgents={localCapabilities.data?.features.agentBulkFresh ? freshAllAgents : undefined}
          bulkResultAction={bulkResultAction}
          onDismissAgentError={dismissAgentError}
          onDismissBulkError={dismissBulkError}
          bulkResults={bulkResults?.requestId === bulkReceipt?.requestId ? bulkResults?.results : undefined}
          bulkResultsExpanded={bulkResultsExpanded}
          onToggleBulkResults={() => setBulkResultsExpanded((expanded) => !expanded)}
          onDismissBulkResults={() => setBulkResults(undefined)}
        />
      </div> : null}
      {!hostedPage() && taskDraft ? <CreateFocusedTaskDialog key={taskDraft.message.id} conversationId={conversationId} message={taskDraft.message} trigger={taskDraft.trigger}
        agents={participants.filter(p => p.type === "agent" && p.status !== "disabled")} onClose={() => setTaskDraft(undefined)} onCreated={thread => {
          threadTriggerRef.current = taskDraft.trigger;
          setTaskDraft(undefined);
          void queryClient.invalidateQueries({ queryKey: queryKeys.conversationThreads(conversationId) });
          selectThread(thread);
        }} /> : null}
      {selectedThread ? <Dialog.Content
        aria-describedby={undefined}
        onOpenAutoFocus={event => { if (linkedThreadMessage !== undefined) event.preventDefault(); }}
        onInteractOutside={(event) => event.preventDefault()}
        // Escape in an inline message editor ends that edit, not the thread.
        onEscapeKeyDown={(event) => { if (event.target instanceof Element && event.target.closest("[data-message-editor]")) event.preventDefault(); }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const root = selectedThread.thread.context.find((message) => message.id === selectedThread.thread.rootMessageId);
          const trigger = threadTriggerRef.current?.isConnected ? threadTriggerRef.current
            : scrollRef.current?.querySelector<HTMLButtonElement>(`button[aria-label="Open actions for message ${root?.sequence}"]`);
          trigger?.focus();
        }}
        className="conversation-thread-pane flex min-h-0 min-w-0 flex-col border-l border-[var(--border)] bg-[var(--bg)] outline-none"
      >
        <Dialog.Title className="sr-only">Thread</Dialog.Title>
        <ConversationPageContent
          key={selectedThread.id}
          workspaceId={workspaceId}
          conversationId={selectedThread.id}
          targetSequence={linkedThreadId === selectedThread.id ? linkedThreadMessage : undefined}
          readActive={!readingParent}
          onReadInteraction={() => setReadingParentThreadId(undefined)}
          rootMessage={selectedThread.thread.context.find((message) => message.id === selectedThread.thread.rootMessageId)}
          onCloseThread={() => selectThread()}
          onOpenAsTab={() => openThreadTab(selectedThread)}
        />
      </Dialog.Content> : null}
      {issueDialogParticipant ? <ParticipantDetailsDialog
        profile={agentProfiles?.get(issueDialogParticipant.id)}
        participant={issueDialogParticipant}
        agent={localAgentMap?.get(issueDialogParticipant.id)}
        messages={messages.data ?? []}
        participants={participants}
        localStatus={localStatus}
        showDiagnostics={canOpenDiagnostics}
        diagnosticScope={participantFeedback.diagnosticScope}
        selectedIssue={selectedIssue}
        onViewMessage={viewMessage}
        pendingAction={pendingAgentInspection(issueDialogParticipant.id, pendingActions)}
        diagnosticsSnapshot={participantSnapshot(issueDialogParticipant.id)}
        open={issueDialogOpen}
        onOpenChange={setIssueDialogOpen}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (issueNoticeTriggerRef.current?.isConnected) issueNoticeTriggerRef.current.focus();
        }}
        actionError={participantActionErrors.get(issueDialogParticipant.id)?.message ?? bulkActionError}
        actionUnconfirmed={participantActionErrors.get(issueDialogParticipant.id)?.unconfirmed}
        onDismissError={() => {
          if (participantActionErrors.has(issueDialogParticipant.id)) dismissAgentError(issueDialogParticipant.id);
          else dismissBulkError();
        }}
      /> : null}
    </ConversationSplit>
    </Dialog.Root>
  );
}
