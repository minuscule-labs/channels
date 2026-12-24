import { landingConversation, landingWorkspace } from "../lib/hosted-navigation";
import { HostedSettingsContext, HostedWelcome, type HostedSection } from "./hosted-workspace";
import {hostedPage} from "../lib/hosted-scope";
import type { ConversationMessage, ConversationMetadata, EffectiveConversationLifecycle, Workspace } from "@minu/channels-core/types";
import { useMutation, useQueries, useQuery, useQueryClient, type Query } from "@tanstack/react-query";
import { Outlet, useNavigate, useParams, useRouterState } from "@tanstack/react-router";
import { Menu } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { conversations, localControl } from "../lib/api";
import { queryKeys } from "../lib/query-keys";
import { cacheConversationMetadata, writeFolderCollapsed } from "../lib/conversation-folders";
import { mergeMessages } from "../lib/messages";
import { runBackgroundConversationsConnection } from "../lib/background-conversation";
import { sharedConversationEvents } from "../lib/shared-conversation-events";
import { announceLifecycleChange, listenForLifecycleChanges, snoozeRefetchInterval } from "../lib/conversation-lifecycle";
import { playNotificationSound } from "../lib/notification-sound";
import { desktopNotificationTarget, listenForDesktopNotifications } from "../lib/desktop-notifications";
import { readSequence, readSound, writeSound, type NotificationSound } from "../lib/conversation-notifications";
import { inboxKey, activityKey, useInbox } from "../lib/inbox";
import { navigationUnread, recentConversations, unreadSyncStatus } from "../lib/conversation-discovery";
import { Drawer } from "./ui/drawer";
import { NavigationSidebar, type WorkspaceNavigationItem } from "./navigation-sidebar";
import { NotificationPreferencesContext } from "./notification-preferences";
import { WorkspaceCreateDialog } from "./workspace-create-dialog";
import { WorkspaceSettingsSidebar } from "./workspace-settings-sidebar";
import { useDesktopSidebar } from "./sidebar-header";
import { SearchTopBar, WorkspaceHeaderContext } from "./search-top-bar";
import { SearchLauncherContext, SearchLifecycleContext, type SearchLauncher } from "../lib/search";
import { ConversationLayoutsContext } from "./use-conversation-layouts";
import type { WorkspaceTabs } from "../lib/workspace-tabs";
import { conversationDestination, layoutHome } from "../lib/conversation-layouts";
import { optionalLocalStorage, readKnownConversations, rememberWorkspaceConversations, writeKnownConversations } from "../lib/browser-storage";

const HostedSettingsDialog = lazy(() => import("./hosted-settings-dialog"));

export function AppShell() {
  const hosted = hostedPage();
  const [accountDisplayName, setAccountDisplayName] = useState(hosted?.session.account.displayName);
  const [destination, setDestination] = useState(hosted?.destination);
  const [settings, setSettings] = useState<HostedSection>();
  const [missingLink, setMissingLink] = useState(false);
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const href = useRouterState({ select: (state) => state.location.href });
  const searchBar = useRef<SearchLauncher>(null);
  const [workspaceHeader, setWorkspaceHeader] = useState<HTMLElement | null>(null);
  const searchLauncher = useMemo<SearchLauncher>(() => ({ open: options => searchBar.current?.open(options) }), []);
  // Escape from results returns to the view that opened search.
  const returnHref = useRef<string | undefined>(undefined);
  const onSearchResults = /^\/app\/workspaces\/[^/]+\/search$/.test(pathname);
  useEffect(() => { if (!onSearchResults) returnHref.current = href; }, [href, onSearchResults]);
  const activityView = useRouterState({ select: state => state.location.search.view });
  const routeParams = useParams({ strict: false });
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [navigationOpen, setNavigationOpen] = useState(false);
  useEffect(() => {
    setNavigationOpen(false);
    setSettings(undefined);
    if (pathname !== "/") setDestination(undefined);
  }, [pathname]);
  const openSettings = useCallback((section: HostedSection) => {
    setNavigationOpen(false);
    setSettings(section);
  }, []);
  const importedReadCursors = useRef(new Set<string>());
  const [sound, setSound] = useState<NotificationSound>("off");
  const soundedMessages = useRef(new Set<string>());
  const viewingEnds = useRef(new Set<string>());
  const audioContext = useRef<AudioContext | undefined>(undefined);
  const [knownConversations, setKnownConversations] = useState<ConversationMetadata[]>([]);
  const [collapsedFolders, setCollapsedFolders] = useState<Record<string, boolean>>({});
  const changeFolderCollapse = useCallback((key: string, collapsed: boolean) => {
    writeFolderCollapsed(optionalLocalStorage, key, collapsed);
    setCollapsedFolders(current => current[key] === collapsed ? current : { ...current, [key]: collapsed });
  }, []);
  const workspaces = useQuery({ queryKey: queryKeys.workspaces(), queryFn: () => conversations.listWorkspaces() });
  const routeWorkspaceId = routeParams.workspaceId;
  const settingsWorkspaceId = /^\/app\/workspaces\/[^/]+\/(?:settings|agents)(?:\/|$)/.test(pathname) ? routeWorkspaceId : undefined;
  const selectedWorkspaceId = routeWorkspaceId
    ?? landingWorkspace(workspaces.data ?? [], optionalLocalStorage.getItem("minu-channels:last-workspace"), destination);
  const selectedWorkspace = (workspaces.data ?? []).find((workspace) => workspace.id === selectedWorkspaceId);
  useEffect(() => {
    if (pathname === "/app/activity" && selectedWorkspace) {
      void navigate({ to: "/app/workspaces/$workspaceId/activity", params: { workspaceId: selectedWorkspace.id }, search: { view: activityView }, replace: true });
    }
  }, [pathname, selectedWorkspace, navigate, activityView]);
  const selectedConversations = useQuery({
    queryKey: selectedWorkspace ? queryKeys.workspaceConversations(selectedWorkspace.id) : ["workspace", "none", "conversations"],
    queryFn: () => conversations.listWorkspaceConversations(selectedWorkspace!.id),
    enabled: Boolean(selectedWorkspace),
    staleTime: 5_000,
    refetchInterval:hostedPage()?30_000:undefined,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
  });
  const workspaceFolders = useQuery({
    queryKey: selectedWorkspace ? queryKeys.workspaceFolders(selectedWorkspace.id) : ["workspace", "none", "folders"],
    queryFn: () => conversations.listWorkspaceFolders(selectedWorkspace!.id),
    refetchInterval:hostedPage()?30_000:undefined,
    enabled: Boolean(selectedWorkspace),
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
  });
  const refreshWorkspaceNavigation = useCallback(() => {
    if (!selectedWorkspaceId) return;
    void queryClient.invalidateQueries({ queryKey: queryKeys.workspaceConversations(selectedWorkspaceId), exact: true });
    void queryClient.invalidateQueries({ queryKey: queryKeys.workspaceFolders(selectedWorkspaceId), exact: true });
  }, [queryClient, selectedWorkspaceId]);
  useEffect(() => {
    window.addEventListener("focus", refreshWorkspaceNavigation);
    return () => window.removeEventListener("focus", refreshWorkspaceNavigation);
  }, [refreshWorkspaceNavigation]);
  const currentSession = useQuery({
    queryKey: queryKeys.localCurrentSession(),
    queryFn: () => localControl.currentSession(),
    retry: false,
    staleTime: 60_000,
  });
  const workspaceActivity = useQuery({
    queryKey: queryKeys.workspaceActivity(selectedWorkspaceId ?? "", currentSession.data?.identityId),
    queryFn: ({ signal }) => localControl.workspaceActivity(selectedWorkspaceId!, signal),
    enabled: Boolean(selectedWorkspaceId && currentSession.data?.identityId),
    retry: false,
    refetchInterval: 5_000,
    staleTime: 0,
    gcTime: 0,
  });
  const workingConversations = useMemo(() => new Set(workspaceActivity.isError ? [] : workspaceActivity.data?.workingConversationIds ?? []),
    [workspaceActivity.data, workspaceActivity.isError]);
  useEffect(() => {
    const identityId = currentSession.data?.identityId;
    if (!identityId) return;
    return listenForLifecycleChanges(identityId, (conversationId) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.localConversationLifecycle(conversationId), exact: true });
    });
  }, [currentSession.data?.identityId, queryClient]);
  const conversationLifecycleQueries = useQueries({
    queries: (selectedConversations.data ?? []).map((conversation) => ({
      queryKey: queryKeys.localConversationLifecycle(conversation.id),
      queryFn: () => localControl.getConversationLifecycle(conversation.id),
      enabled: Boolean(currentSession.data?.identityId),
      staleTime: 5_000,
      refetchInterval: (query: Query<EffectiveConversationLifecycle>) => snoozeRefetchInterval(query.state.data),
    })),
  });
  const selectedWorkspaceMembers = useQuery({
    queryKey: selectedWorkspace ? queryKeys.workspaceMembers(selectedWorkspace.id) : ["workspace", "none", "members"],
    queryFn: () => conversations.listWorkspaceMembers(selectedWorkspace!.id),
    enabled: Boolean(selectedWorkspace && currentSession.data?.identityId),
    staleTime: 60_000,
  });
  const lifecycleAction = useMutation({
    mutationFn: ({ conversationId, state, snoozedUntil }: {
      conversationId: string;
      state: "active" | "snoozed" | "settled";
      snoozedUntil?: string;
    }) => localControl.updateConversationLifecycle(
      conversationId,
      state === "snoozed" ? { state, snoozedUntil } : { state },
    ),
    onSuccess: (lifecycle, { conversationId }) => {
      queryClient.setQueryData(queryKeys.localConversationLifecycle(conversationId), lifecycle);
      announceLifecycleChange(currentSession.data?.identityId, conversationId);
      void queryClient.invalidateQueries({ queryKey: queryKeys.localConversationLifecycle(conversationId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.localConversationAgents(conversationId) });
    },
  });
  const currentMember = selectedWorkspaceMembers.data?.find(member =>
    member.identityId === currentSession.data?.identityId && member.status === "active");
  const canAdministerLifecycle = currentMember?.accessRole === "owner" || currentMember?.accessRole === "admin";
  const canAdministerFolders = canAdministerLifecycle && selectedWorkspace?.status === "active";
  const runLifecycleChange = (
    conversationId: string,
    input: { state: "active" | "snoozed" | "settled"; snoozedUntil?: string },
  ) => {
    lifecycleAction.reset();
    lifecycleAction.mutate({ conversationId, ...input });
  };
  const routeConversationId = routeParams.conversationId;
  const desktopSidebar = useDesktopSidebar(currentSession.data?.identityId, selectedWorkspaceId);
  const layouts = useMemo(() => new Map<string, WorkspaceTabs>(), [selectedWorkspaceId, currentSession.data?.identityId]);
  const home = useRouterState({ select: state => layoutHome(state.location.state, selectedWorkspaceId, currentSession.data?.identityId) });
  const selectedConversationId = routeConversationId === "new" ? undefined : routeConversationId && (home ?? routeConversationId);
  const activeConversationId = /\/conversations\/[^/]+\/?$/.test(pathname) ? selectedConversationId : undefined;
  useEffect(() => {
    const identityId = currentSession.data?.identityId;
    // Hosted delivery needs its own account settings and a current access check.
    if (!identityId || hostedPage()) return;
    return listenForDesktopNotifications(identityId, (conversation, message) => {
      void navigate({ to: "/app/workspaces/$workspaceId/conversations/$conversationId", ...desktopNotificationTarget(conversation, message) });
    }, ({ workspaceId, thread }) => ({
      workspaceName: queryClient.getQueryData<Workspace[]>(queryKeys.workspaces())?.find(item => item.id === workspaceId)?.name,
      parentName: thread ? queryClient.getQueryData<ConversationMetadata[]>(queryKeys.workspaceConversations(workspaceId))
        ?.find(item => item.id === thread.parentConversationId)?.name : undefined,
    }));
  }, [currentSession.data?.identityId, navigate, queryClient]);
  const observedConversations = useMemo(() => {
    const byId = new Map(knownConversations.map((conversation) => [conversation.id, conversation]));
    for (const conversation of selectedConversations.data ?? []) byId.set(conversation.id, conversation);
    return [...byId.values()];
  }, [knownConversations, selectedConversations.data]);
  const observedConversationsRef = useRef(observedConversations);
  useEffect(() => { observedConversationsRef.current = observedConversations; }, [observedConversations]);
  // Metadata changes must not tear down the same topic subscription. Otherwise
  // readiness refetches can feed back into another unsubscribe/ready cycle.
  // Include the current view so the observer port survives navigation and preserves grace.
  const backgroundConversationIdsKey = JSON.stringify(observedConversations.map(({ id }) => id).sort());
  // Retain the existing background observer's cache; unread counts come from the server.
  useQueries({
    queries: observedConversations.map((conversation) => ({
      queryKey: queryKeys.conversationMessages(conversation.id),
      queryFn: async () => {
        const incoming = await conversations.listMessages(conversation.id, { limit: 100 });
        // A bounded background refresh must retain history already loaded by the open chat.
        return mergeMessages(queryClient.getQueryData<ConversationMessage[]>(queryKeys.conversationMessages(conversation.id)), incoming);
      },
      enabled: !hostedPage() && Boolean(currentSession.data?.identityId),
      staleTime: Infinity,
    })),
  });
  const activeAgentsWorkspaceId = /\/workspaces\/[^/]+\/agents(?:\/|$)/.test(pathname) ? routeWorkspaceId : undefined;
  const inbox = useInbox(currentSession.data?.identityId);
  const unreadStatus = currentSession.data?.identityId ? unreadSyncStatus(inbox.data, inbox.isError) : undefined;
  const allUnread = useMemo(() => new Map((inbox.data ?? []).map(summary => [summary.conversationId, summary])), [inbox.data]);
  useEffect(() => {
    const identityId = currentSession.data?.identityId;
    if (!identityId) return;
    // Preserve existing browser read marks once, without overwriting server state.
    for (const summary of inbox.data ?? []) {
      const key = `${identityId}:${summary.conversationId}`;
      const sequence = readSequence(optionalLocalStorage, identityId, summary.conversationId);
      if (sequence <= (summary.readSequence ?? 0) || sequence > summary.latestSequence || importedReadCursors.current.has(key)) continue;
      importedReadCursors.current.add(key);
      void conversations.acknowledgeRead(summary.conversationId, sequence).then(() => {
        void queryClient.invalidateQueries({ queryKey: inboxKey(identityId) });
        void queryClient.invalidateQueries({ queryKey: activityKey(identityId) });
      }).catch(() => { importedReadCursors.current.delete(key); });
    }
  }, [inbox.data, currentSession.data?.identityId, queryClient]);
  const unread = useMemo(() => navigationUnread(inbox.data ?? []), [inbox.data]);
  const unreadTotal = [...allUnread.values()].reduce((sum, value) => sum + value.count, 0);
  const activityUnread = [...allUnread.values()].filter(value => value.workspaceId === selectedWorkspaceId)
    .reduce((sum, value) => sum + (value.activityCount ?? 0), 0);
  const workspaceUnread = useMemo(() => new Map((workspaces.data ?? []).map((workspace) => [
    workspace.id,
    [...allUnread.values()]
      .filter(summary => summary.workspaceId === workspace.id)
      .reduce((sum, summary) => sum + summary.count, 0),
  ])), [allUnread, workspaces.data]);
  const conversationLifecycles = useMemo(() => new Map((selectedConversations.data ?? []).map((conversation, index) => [
    conversation.id,
    conversationLifecycleQueries[index]?.data?.state ?? "active",
  ])), [conversationLifecycleQueries, selectedConversations.data]);
  const navigationItems = useMemo<WorkspaceNavigationItem[]>(() => selectedWorkspace ? [{
    workspace: selectedWorkspace,
    conversations: inbox.data ? recentConversations(selectedConversations.data ?? [], inbox.data) : selectedConversations.data ?? [],
    folders: workspaceFolders.data ?? [],
    loading: selectedConversations.isLoading,
    lifecycle: conversationLifecycles,
    unread,
    workingConversations,
  }] : [], [conversationLifecycles, selectedConversations.data, selectedConversations.isLoading, selectedWorkspace, workspaceFolders.data, unread, inbox.data, workingConversations]);

  const workspaceSelectionGeneration = useRef(0);
  const [workspaceSelectionError, setWorkspaceSelectionError] = useState<{
    workspaceId: string; returnToWorkspace: boolean; message: string;
  }>();
  // Other navigation (including settings links and browser history) supersedes
  // any outstanding selection, just as another workspace selection does.
  useEffect(() => {
    setWorkspaceSelectionError(undefined);
    return () => { workspaceSelectionGeneration.current += 1; };
  }, [href]);
  const selectWorkspace = async (workspaceId: string, returnToWorkspace = false) => {
    const generation = ++workspaceSelectionGeneration.current;
    setWorkspaceSelectionError(undefined);
    const workspace = (workspaces.data ?? []).find((candidate) => candidate.id === workspaceId);
    if (!workspace) return;
    try {
      if (pathname.endsWith("/activity")) {
        await navigate({ to: "/app/workspaces/$workspaceId/activity", params: { workspaceId }, search: { view: activityView } });
        return;
      }
      const loadConversations = () => conversations.listWorkspaceConversations(workspaceId);
      const conversationList = hosted
        ? await queryClient.fetchQuery({ queryKey: queryKeys.workspaceConversations(workspaceId), queryFn: loadConversations, staleTime: 0, retry: false })
        : await loadConversations();
      if (generation !== workspaceSelectionGeneration.current) return;
      const rememberedConversationId = optionalLocalStorage.getItem(`minu-channels:last-conversation:${workspaceId}`);
      const target = landingConversation(workspaceId, conversationList, rememberedConversationId);
      if (hosted) {
        setMissingLink(false);
        if (!target) setDestination({ workspaceId });
      }
      // Optional persistence: a blocked write must not surface as a Workspace load failure.
      optionalLocalStorage.setItem("minu-channels:last-workspace", workspaceId);
      await navigate(target
        ? conversationDestination(workspaceId, currentSession.data?.identityId, target.params.conversationId, layouts)
        : hosted || returnToWorkspace ? { to: "/" } : { to: "/app/workspaces/$workspaceId/agents", params: { workspaceId } });
    } catch (cause) {
      if (generation !== workspaceSelectionGeneration.current) return;
      setWorkspaceSelectionError({ workspaceId, returnToWorkspace, message: cause instanceof Error ? cause.message : "Could not load Workspace." });
    }
  };

  const activateAudio = useCallback(() => {
    try {
      if (!audioContext.current || audioContext.current.state === "closed") {
        audioContext.current = new window.AudioContext();
      }
      // Resume can reject under browser autoplay policy; keep notifications optional
      // and retry on the next genuine user interaction.
      if (audioContext.current.state === "suspended") void audioContext.current.resume().catch(() => undefined);
      return audioContext.current;
    } catch {
      return undefined;
    }
  }, []);
  const playSound = () => {
    try {
      const context = audioContext.current;
      if (!context || context.state !== "running") return;
      playNotificationSound(context);
    } catch {
      // Sound is optional; visual unread state remains authoritative.
    }
  };
  const changeSound = (value: NotificationSound) => {
    const identityId = currentSession.data?.identityId;
    if (!identityId) return;
    setSound(value);
    writeSound(optionalLocalStorage, identityId, value);
    // Create/resume within this user gesture so future notifications may play,
    // without treating a preference change as a notification itself.
    if (value !== "off") activateAudio();
  };

  useEffect(() => {
    if (!currentSession.data?.identityId || sound === "off") return;
    // A saved preference does not unlock Web Audio after reload. Re-arm it within
    // a user gesture without requiring the user to toggle their setting again.
    const unlock = (event: Event) => {
      if (event.isTrusted) activateAudio();
    };
    document.addEventListener("pointerdown", unlock, { passive: true });
    document.addEventListener("keydown", unlock);
    return () => {
      document.removeEventListener("pointerdown", unlock);
      document.removeEventListener("keydown", unlock);
    };
  }, [activateAudio, currentSession.data?.identityId, sound]);
  useEffect(() => () => {
    const context = audioContext.current;
    audioContext.current = undefined;
    if (context && context.state !== "closed") void context.close().catch(() => undefined);
  }, []);
  useEffect(() => setNavigationOpen(false), [pathname]);
  useEffect(() => {
    const identityId = currentSession.data?.identityId;
    if (!identityId) {
      setKnownConversations([]);
      return;
    }
    setSound(readSound(optionalLocalStorage, identityId));
    setKnownConversations(readKnownConversations(optionalLocalStorage, identityId));
  }, [currentSession.data?.identityId]);
  useEffect(() => {
    const identityId = currentSession.data?.identityId;
    if (!identityId || !selectedConversations.data) return;
    setKnownConversations((current) => {
      const next = rememberWorkspaceConversations(current, selectedWorkspaceId, selectedConversations.data);
      writeKnownConversations(optionalLocalStorage, identityId, next);
      return next;
    });
  }, [currentSession.data?.identityId, selectedConversations.data, selectedWorkspaceId]);
  const suspendedConversationIds = JSON.stringify([...conversationLifecycles].filter(([, state]) => state !== "active").map(([id]) => id).sort());
  useEffect(() => {
    const identityId = currentSession.data?.identityId;
    if(hostedPage())return;
    const backgroundConversationIds = JSON.parse(backgroundConversationIdsKey) as string[];
    const suspendedIds = JSON.parse(suspendedConversationIds) as string[];
    if (!identityId || backgroundConversationIds.length === 0) return;
    const controller = new AbortController();
    const connections = backgroundConversationIds.map((conversationId) => {
      const mergeMessage = (message: ConversationMessage) => {
        queryClient.setQueryData<ConversationMessage[]>(
          queryKeys.conversationMessages(conversationId),
          (current) => mergeMessages(current, [message]),
        );
      };
      let metadataGeneration = 0;
      const refreshMetadata = () => {
        const generation = ++metadataGeneration;
        void conversations.getConversation(conversationId).then(updated => {
          // Responses may arrive out of order within this stable subscription.
          if (controller.signal.aborted || generation !== metadataGeneration) return;
          cacheConversationMetadata(queryClient, updated);
          void queryClient.invalidateQueries({ queryKey: queryKeys.workspaceFolders(updated.workspaceId), exact: true });
          void queryClient.invalidateQueries({ queryKey: queryKeys.localConversationLifecycle(updated.id), exact: true });
          setKnownConversations(current => {
            if (controller.signal.aborted || generation !== metadataGeneration) return current;
            const previous = current.find(item => item.id === updated.id);
            if (!previous || JSON.stringify(previous) === JSON.stringify(updated)) return current;
            const next = current.map(item => item.id === updated.id ? updated : item);
            writeKnownConversations(optionalLocalStorage, identityId, next);
            return next;
          });
        }).catch(() => undefined);
      };
      return {
        conversationId,
        currentMessages: () => queryClient.getQueryData<ConversationMessage[]>(queryKeys.conversationMessages(conversationId)),
        listMessages: (options: { afterSequence: number; limit: number }) => conversations.listMessages(conversationId, options),
        onLiveMessage: (message: ConversationMessage) => {
          mergeMessage(message);
          const conversation = observedConversationsRef.current.find(item => item.id === conversationId);
          if (conversation) window.dispatchEvent(new CustomEvent("minu-live-message", { detail: { conversation, message } }));
        },
        onCatchUpMessage: mergeMessage,
        onRosterUpdated: refreshMetadata,
        onConversationUpdated: refreshMetadata,
      };
    });
    void (async () => {
      while (!controller.signal.aborted) {
        try {
          await runBackgroundConversationsConnection({
            signal: controller.signal,
            onReady: refreshWorkspaceNavigation,
            conversations: connections,
            // Remembered history observes available events without adding live topics.
            events: (options) => sharedConversationEvents(identityId, backgroundConversationIds, {
              ...options, mode: "observe", suspendedIds,
            }),
          });
        } catch {
          // The next bounded catch-up reconciles messages missed while disconnected.
        }
        if (!controller.signal.aborted) await new Promise((resolve) => setTimeout(resolve, 1_000));
      }
    })();
    return () => controller.abort();
  }, [backgroundConversationIdsKey, currentSession.data?.identityId, queryClient, refreshWorkspaceNavigation, suspendedConversationIds]);
  useEffect(() => {
    const identityId = currentSession.data?.identityId;
    if (!identityId || sound === "off") return;
    const notify = (event: Event) => {
      const { conversation, message } = (event as CustomEvent<{ conversation: ConversationMetadata; message: ConversationMessage }>).detail;
      if (soundedMessages.current.has(message.id)) return;
      soundedMessages.current.add(message.id);
      if (soundedMessages.current.size > 1_000) {
        const oldest = soundedMessages.current.values().next().value as string | undefined;
        if (oldest) soundedMessages.current.delete(oldest);
      }
      const viewingAtEnd = document.visibilityState === "visible"
        && document.hasFocus()
        && viewingEnds.current.has(conversation.id);
      if (message.participantId === identityId || viewingAtEnd) return;
      const author = conversation.participants.find(({ id }) => id === message.participantId);
      if (sound === "all" || message.to.includes(identityId) || author?.type === "agent") playSound();
    };
    window.addEventListener("minu-live-message", notify);
    return () => window.removeEventListener("minu-live-message", notify);
  }, [currentSession.data?.identityId, sound]);
  useEffect(() => {
    viewingEnds.current.clear();
    const changed = () => {
      void queryClient.invalidateQueries({ queryKey: inboxKey(currentSession.data?.identityId) });
      void queryClient.invalidateQueries({ queryKey: activityKey(currentSession.data?.identityId) });
    };
    const viewing = (event: Event) => {
      const detail = (event as CustomEvent<{ conversationId: string; nearEnd: boolean }>).detail;
      if (detail.nearEnd) viewingEnds.current.add(detail.conversationId);
      else viewingEnds.current.delete(detail.conversationId);
    };
    window.addEventListener("minu-read-state", changed);
    window.addEventListener("minu-conversation-view", viewing);
    window.dispatchEvent(new Event("minu-conversation-view-request"));
    return () => {
      window.removeEventListener("minu-read-state", changed);
      window.removeEventListener("minu-conversation-view", viewing);
    };
  }, [currentSession.data?.identityId, queryClient]);
  useEffect(() => {
    document.title = unreadTotal ? `(${unreadTotal}) MinuCrew` : "MinuCrew";
  }, [unreadTotal]);
  const rememberedWorkspace = hosted ? selectedWorkspace?.id : routeWorkspaceId;
  const rememberedConversation = hosted && !selectedConversations.data?.some(c => c.id === activeConversationId)
    ? undefined : activeConversationId;
  useEffect(() => {
    if (!rememberedWorkspace) return;
    optionalLocalStorage.setItem("minu-channels:last-workspace", rememberedWorkspace);
    if (rememberedConversation) {
      optionalLocalStorage.setItem(`minu-channels:last-conversation:${rememberedWorkspace}`, rememberedConversation);
    }
  }, [rememberedWorkspace, rememberedConversation]);
  useEffect(() => {
    if (pathname !== "/" || !selectedWorkspaceId || hosted) return;
    void selectWorkspace(selectedWorkspaceId, true);
  // Empty local Workspaces must keep the chooser outside the settings/Agents shell.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, selectedWorkspaceId, hosted]);

  // Use the current server list for both shared links and remembered locations. A stale
  // browser hint must never open a conversation outside the signed-in workspace.
  // During a route transition the previous workspace params can outlive its pathname.
  const hostedHome = Boolean(hosted && pathname === "/" && !routeWorkspaceId);
  useEffect(() => {
    if (!hostedHome || settings || !selectedWorkspaceId || !selectedConversations.data || selectedConversations.isError || selectedConversations.isFetching) return;
    const target = landingConversation(selectedWorkspaceId, selectedConversations.data,
      optionalLocalStorage.getItem(`minu-channels:last-conversation:${selectedWorkspaceId}`), destination);
    if (destination?.conversationId && (destination.workspaceId !== selectedWorkspaceId || destination.conversationId !== target?.params.conversationId)) {
      setMissingLink(true);
    }
    if (target) void navigate({ to: "/app/workspaces/$workspaceId/conversations/$conversationId", ...target, replace: true });
  }, [hostedHome, settings, selectedWorkspaceId, selectedConversations.data, selectedConversations.isError, selectedConversations.isFetching, navigate, destination]);

  if(hostedPage() && (/^\/app\/account\//.test(pathname)||/^\/app\/workspaces\/[^/]+\/(agents|settings)(?:\/|$)/.test(pathname)||/\/participants\/[^/]+\/diagnostics$/.test(pathname))){
    return <main className="grid min-h-screen place-items-center p-6"><div className="empty-state"><h1>Manage your hosted workspace</h1><p>Workspace agents and team access are managed in Team. Native configuration is controlled by the server operator.</p><a href="/team" className="button-primary">Open Team</a><a href="/" className="button-secondary">Back to Conversations</a></div></main>;
  }
  if (workspaces.isLoading) {
    return <div className="grid min-h-screen place-items-center text-sm text-[var(--muted)]">Loading MinuCrew…</div>;
  }
  if (workspaces.error) {
    return (
      <div className="grid min-h-screen place-items-center p-6">
        <div className="empty-state max-w-lg">
          <h1 className="text-base font-semibold">Conversations API unavailable</h1>
          <p>{workspaces.error instanceof Error ? workspaces.error.message : "Unable to load Workspaces."}</p>
          <button className="button-secondary" type="button" onClick={() => void workspaces.refetch()}>
            Retry
          </button>
        </div>
      </div>
    );
  }
  if (workspaces.data?.length === 0 && !pathname.startsWith("/app/account/settings")) {
    return (
      <div className="grid min-h-screen place-items-center bg-[var(--bg)] p-6">
        <div className="empty-state max-w-lg text-center">
          <h1 className="text-lg font-semibold">Welcome to MinuCrew</h1>
          {hostedPage() ? <><p>No workspace access. Open the invitation link shared by a workspace owner or admin.</p><a href="/team" className="button-secondary mt-3">Account settings and sign out</a></> : <p>Choose a local source folder to create your first Workspace.</p>}
        </div>
        {!hostedPage() ? <WorkspaceCreateDialog onboarding /> : null}
      </div>
    );
  }

  const navigationDrawer = (
        <Drawer
          open={navigationOpen}
          onOpenChange={setNavigationOpen}
          side="left"
          title="Navigation"
          description={settingsWorkspaceId ? "Workspace settings" : "Choose a Workspace and Conversation."}
          trigger={(
            <button
              type="button"
              className="icon-button inline-flex shrink-0 md:hidden"
              aria-label="Open navigation"
            >
              <Menu className="h-4 w-4" />
            </button>
          )}
        >
          {settingsWorkspaceId ? <WorkspaceSettingsSidebar
            key={settingsWorkspaceId}
            workspaceId={settingsWorkspaceId}
            pathname={pathname}
            onBack={() => selectWorkspace(settingsWorkspaceId, true)}
            mobile
            onNavigate={() => setNavigationOpen(false)}
          /> : <NavigationSidebar
            items={navigationItems}
            accountDisplayName={accountDisplayName}
            identityId={currentSession.data?.identityId}
            actorIdentityId={canAdministerFolders ? currentSession.data?.identityId : undefined}
            collapsedFolders={collapsedFolders}
            onFolderCollapseChange={changeFolderCollapse}
            activeConversationId={selectedConversationId}
            activeAgentsWorkspaceId={activeAgentsWorkspaceId}
            workspaces={workspaces.data ?? []}
            selectedWorkspaceId={selectedWorkspaceId}
            onSelectWorkspace={(workspaceId) => { void selectWorkspace(workspaceId); setNavigationOpen(false); }}
            workspaceUnread={workspaceUnread}
            activityUnread={activityUnread}
            unreadStatus={unreadStatus}
            onRetryUnread={() => { void inbox.refetch(); }}
            unreadRefreshing={inbox.isFetching}
            sound={sound}
            onSoundChange={currentSession.isSuccess ? changeSound : undefined}
            onLifecycleChange={canAdministerLifecycle ? runLifecycleChange : undefined}
            pendingLifecycleConversationId={lifecycleAction.isPending ? lifecycleAction.variables.conversationId : undefined}
            onNavigate={() => setNavigationOpen(false)}
            onClose={() => setNavigationOpen(false)}
          />}
        </Drawer>
  );
  let page = <Outlet />;
  if (hostedHome && hosted && selectedWorkspace) {
    if (currentSession.isError || selectedConversations.isError || selectedWorkspaceMembers.isError ||
        (selectedWorkspaceMembers.isSuccess && currentSession.isSuccess && !currentMember)) {
      page = <div className="m-auto space-y-3 text-center" role="alert"><p>Couldn’t load the workspace.</p>
        <button className="button-secondary" onClick={() => {
          void workspaces.refetch();
          if (currentSession.isError) void currentSession.refetch();
          else void selectedWorkspaceMembers.refetch();
          void selectedConversations.refetch();
        }}>Retry</button>
      </div>;
    } else if (selectedConversations.data?.length === 0 && currentMember) {
      page = <HostedWelcome scope={hosted} workspace={selectedWorkspace} canManage={canAdministerFolders} refresh={refreshWorkspaceNavigation} />;
    } else page = <p className="m-auto text-sm text-[var(--muted)]" role="status">Opening Conversations…</p>;
  }
  return (
    <ConversationLayoutsContext.Provider value={layouts}>
    <HostedSettingsContext.Provider value={openSettings}>
    <SearchLauncherContext.Provider value={selectedWorkspace ? searchLauncher : null}>
    <div className="flex h-screen min-h-0 flex-col overflow-hidden bg-[var(--bg)] text-[var(--text)]">
      {missingLink && <div role="status" className="flex items-center justify-between border-b border-[var(--border)] px-4 py-2 text-sm">
        That conversation is unavailable to this account.
        <button type="button" className="underline" onClick={() => setMissingLink(false)}>Dismiss</button>
      </div>}
      {workspaceSelectionError ? (
        <div role="alert" className="shrink-0 border-b border-[var(--danger)] bg-[var(--panel)] px-3 py-2 text-sm">
          <span>{workspaceSelectionError.message}</span>
          <button className="ml-2 underline" type="button" onClick={() => void selectWorkspace(workspaceSelectionError.workspaceId, workspaceSelectionError.returnToWorkspace)}>Retry</button>
          <button className="ml-2 underline" type="button" aria-label="Dismiss workspace error" onClick={() => setWorkspaceSelectionError(undefined)}>Dismiss</button>
        </div>
      ) : null}
      {lifecycleAction.error ? (
        <div className="fixed inset-x-4 top-3 z-50 flex items-center justify-between gap-3 rounded-md border border-[var(--danger)]/40 bg-[var(--panel)] px-3 py-2 text-xs text-[var(--danger)] shadow-lg" role="alert">
          <span>{lifecycleAction.error.message}</span>
          <button className="icon-button inline-flex" type="button" aria-label="Dismiss lifecycle error" onClick={() => lifecycleAction.reset()}>×</button>
        </div>
      ) : null}
      {workspaceFolders.error ? (
        <div role="alert" className="fixed right-4 top-3 z-50 rounded-md border border-[var(--danger)] bg-[var(--panel)] p-3 text-xs">
          {workspaceFolders.error.message}
          <button className="ml-2 underline" type="button" onClick={() => void workspaceFolders.refetch()}>Retry folders</button>
        </div>
      ) : null}
      {/* Restore the standalone header before the next page measures its scroll position. */}
      {selectedWorkspace ? <SearchTopBar ref={searchBar} workspace={selectedWorkspace} navigation={navigationDrawer}
        workspaceHeader={activeConversationId ? workspaceHeader : null} lifecycle={conversationLifecycles}
        conversations={selectedConversations.data ?? []} returnHref={onSearchResults ? returnHref.current : undefined} />
        : <header className="pane-header flex items-center border-b border-[var(--border)] px-3 md:hidden">{navigationDrawer}</header>}
      <div className="flex min-h-0 flex-1">
      <div className="hidden md:block">
        {settingsWorkspaceId ? <WorkspaceSettingsSidebar
          desktop={desktopSidebar}
          key={settingsWorkspaceId}
          workspaceId={settingsWorkspaceId}
          pathname={pathname}
          onBack={() => selectWorkspace(settingsWorkspaceId, true)}
        /> : <NavigationSidebar
          desktop={desktopSidebar}
          items={navigationItems}
          accountDisplayName={accountDisplayName}
          identityId={currentSession.data?.identityId}
          actorIdentityId={canAdministerFolders ? currentSession.data?.identityId : undefined}
          collapsedFolders={collapsedFolders}
          onFolderCollapseChange={changeFolderCollapse}
          activeConversationId={selectedConversationId}
          activeAgentsWorkspaceId={activeAgentsWorkspaceId}
          workspaces={workspaces.data ?? []}
          selectedWorkspaceId={selectedWorkspaceId}
          onSelectWorkspace={(workspaceId) => void selectWorkspace(workspaceId)}
          workspaceUnread={workspaceUnread}
          activityUnread={activityUnread}
          unreadStatus={unreadStatus}
          onRetryUnread={() => { void inbox.refetch(); }}
          unreadRefreshing={inbox.isFetching}
          sound={sound}
          onSoundChange={currentSession.isSuccess ? changeSound : undefined}
          onLifecycleChange={canAdministerLifecycle ? runLifecycleChange : undefined}
          pendingLifecycleConversationId={lifecycleAction.isPending ? lifecycleAction.variables.conversationId : undefined}
        />}
      </div>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {import.meta.env.VITE_CHANNELS_PREVIEW === "1" && <div role="status" className="shrink-0 bg-amber-100 px-3 py-1 text-center text-xs text-amber-950">Local preview · copied data · agents disabled</div>}
        <NotificationPreferencesContext.Provider value={currentSession.data ? { identityId: currentSession.data.identityId, sound, onSoundChange: changeSound } : null}>
          <WorkspaceHeaderContext.Provider value={setWorkspaceHeader}>
            <SearchLifecycleContext.Provider value={conversationLifecycles}>{page}</SearchLifecycleContext.Provider>
          </WorkspaceHeaderContext.Provider>
        </NotificationPreferencesContext.Provider>
      </div>
      </div>
    </div>
    </SearchLauncherContext.Provider>
    {hosted && settings && selectedWorkspace && <Suspense fallback={<div role="status" className="fixed inset-x-0 top-0 bg-[var(--panel)] p-3 text-center">Opening settings…</div>}>
      <HostedSettingsDialog key={selectedWorkspace.id} scope={hosted} section={settings} select={setSettings} onDisplayName={setAccountDisplayName}
        workspace={{ id: selectedWorkspace.id, name: selectedWorkspace.name, role: currentMember?.accessRole ?? "member" }}
        close={() => setSettings(undefined)} />
    </Suspense>}
    </HostedSettingsContext.Provider>
    </ConversationLayoutsContext.Provider>
  );
}
