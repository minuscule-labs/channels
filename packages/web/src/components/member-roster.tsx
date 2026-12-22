import {hostedPage} from "../lib/hosted-scope";
import {optionalLocalStorage as localStorage} from "../lib/browser-storage";
import { ThreadCreationDetails } from "./thread-creation-info";
import type { LocalAgentProfileSummary } from "@minu/channels-control/contracts";
import { agentProfileLabel } from "../lib/agent-profile";
import type {
  LocalAgentActionReceipt,
  LocalBulkAgentLifecycleResult,
  LocalConversationAgent,
  LocalSessionContextMode,
} from "@minu/channels-control/contracts";
import type { ConversationMessage, Participant } from "@minu/channels-core/types";
import { AlertCircle, CheckCircle, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, EllipsisVertical, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { activityLabel, elapsedLabel, runtimeStateLabel, runtimeStatusTone } from "../lib/participant-status";
import { participantDiagnosticsHref, participantLabel } from "../lib/participants";
import { pendingAgentInspection, type AgentDiagnosticsSnapshot, type PendingAgentActions } from "../lib/agent-diagnostics";
import { shortId } from "../lib/messages";
import { queuedTurnsSummary } from "./conversation-activity-strip";
import { bulkActionLabel, bulkRetryAction, bulkResultLabel, bulkSessionTargets, type BulkAgentAction } from "../lib/bulk-agent-actions";
import type { AgentSessionAction } from "../lib/agent-diagnostics";
import { ParticipantActionsMenu } from "./participant-actions-menu";
import { ParticipantSessionActionsMenu } from "./participant-session-actions-menu";
import { ParticipantDetailsDialog } from "./participant-details-dialog";
import { DrawerCloseButton } from "./ui/drawer";
import type { DiagnosticBrowserScope } from "../lib/operation-diagnostics";

function bulkReasonLabel(reason: LocalBulkAgentLifecycleResult["reason"]): string | undefined {
  switch (reason) {
    case "busy": return "busy";
    case "already_running": return "already running";
    case "already_idle": return "already idle";
    case "unconfigured": return "not configured";
    case "offline": return "offline";
    case "new_session_required": return "new session required";
    case "uncertain": return "status uncertain";
    case "unavailable": return "unavailable";
    case undefined: return undefined;
  }
}

export function MemberRoster({
  participants,
  agentProfiles,
  threadCreation,
  currentHumanIdentityId,
  messages = [],
  localAgents,
  localStatus = "loading",
  showDiagnostics = false,
  drawer = false,
  readOnly = false,
  onStartAgent,
  onReconnectAgent,
  onReplaceAgent,
  onCancelAgent,
  onStopAgent,
  onRecoverRuntime,
  onStartAllAgents,
  onStopAllAgents,
  onReplaceAllAgents,
  onFreshAllAgents,
  onRetryBulkAgent,
  bulkRetryActions,
  sessionActionNotice,
  onDismissAgentError,
  onDismissBulkError,
  pendingActions = {},
  diagnosticsSnapshot,
  bulkResultAction,
  bulkResults,
  bulkResultsExpanded = true,
  onToggleBulkResults,
  onDismissBulkResults,
  participantActionErrors,
  reviewAgentId,
  bulkActionError,
  onRefreshParticipant,
  refreshingParticipants,
  participantSnapshot,
  diagnosticScope,
  onViewMessage,
}: {
  participants: Participant[];
  threadCreation?: import("@minu/channels-core/types").ThreadCreationAttribution;
  agentProfiles?: ReadonlyMap<string, LocalAgentProfileSummary>;
  currentHumanIdentityId?: string;
  messages?: readonly ConversationMessage[];
  localAgents?: ReadonlyMap<string, LocalConversationAgent>;
  localStatus?: "loading" | "available" | "unavailable";
  showDiagnostics?: boolean;
  diagnosticScope?: DiagnosticBrowserScope;
  onViewMessage?(sequence: number): void;
  drawer?: boolean;
  readOnly?: boolean;
  onStartAgent?(identityId: string, contextMode: LocalSessionContextMode): void | Promise<unknown>;
  onReconnectAgent?(identityId: string): void | Promise<unknown>;
  onReplaceAgent?(identityId: string, contextMode: LocalSessionContextMode): void | Promise<unknown>;
  onCancelAgent?(identityId: string): void | Promise<unknown>;
  onStopAgent?(identityId: string): void | Promise<unknown>;
  onRecoverRuntime?(identityId: string, restart: boolean): void | Promise<unknown>;
  onStartAllAgents?(): void | Promise<void>;
  onStopAllAgents?(): Promise<void>;
  onReplaceAllAgents?(): Promise<void>;
  onFreshAllAgents?(): Promise<void>;
  onRetryBulkAgent?(identityId: string, action: AgentSessionAction): Promise<void>;
  bulkRetryActions?: ReadonlyMap<string, LocalAgentActionReceipt>;
  sessionActionNotice?: string;
  onDismissAgentError?(identityId: string): void;
  onRefreshParticipant?(identityId: string): void | Promise<void>;
  refreshingParticipants?: ReadonlySet<string>;
  participantSnapshot?(identityId: string): AgentDiagnosticsSnapshot;
  onDismissBulkError?(): void;
  pendingActions?: PendingAgentActions;
  diagnosticsSnapshot?: AgentDiagnosticsSnapshot;
  bulkResultAction?: BulkAgentAction;
  bulkResults?: readonly LocalBulkAgentLifecycleResult[];
  bulkResultsExpanded?: boolean;
  onToggleBulkResults?(): void;
  onDismissBulkResults?(): void;
  participantActionErrors?: ReadonlyMap<string, { message: string; unconfirmed: boolean; requestId: string; failedStart?: boolean }>;
  reviewAgentId?: string;
  bulkActionError?: string;
}) {
  const bulkResultsId = useId();
  const [minimized, setMinimized] = useState(() => {
    if (drawer) return false;
    try { return localStorage.getItem("minu-channels:participants-minimized") === "true"; }
    catch { return false; }
  });
  const setRosterMinimized = (value: boolean) => {
    setMinimized(value);
    try { localStorage.setItem("minu-channels:participants-minimized", String(value)); }
    catch { /* Keep the toggle usable when storage is unavailable. */ }
  };
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [selectedParticipantId, setSelectedParticipantId] = useState<string>();
  const detailsTrigger = useRef<HTMLElement | null>(null);
  const detailsFallbackTrigger = useRef<HTMLElement | null>(null);
  const visibleParticipants = participants.filter(({ id }) => id !== currentHumanIdentityId);
  const selectedParticipant = visibleParticipants.find(({ id }) => id === selectedParticipantId);
  const openDetails = (identityId: string, trigger: HTMLElement | null) => {
    detailsTrigger.current = trigger;
    detailsFallbackTrigger.current = trigger?.closest("li")?.querySelector<HTMLElement>('button[aria-label^="Open actions for"]') ?? trigger;
    setSelectedParticipantId(identityId);
    setDetailsOpen(true);
  };
  useEffect(() => {
    if (!selectedParticipant) setDetailsOpen(false);
  }, [selectedParticipant]);
  const actionErrorFor = (identityId: string) => participantActionErrors?.has(identityId)
    ? participantActionErrors.get(identityId)!.message
    : !bulkRetryActions?.has(identityId) && bulkResults?.some((result) => result.identityId === identityId && result.outcome === "failed")
      ? `Bulk ${bulkResultAction ? bulkActionLabel(bulkResultAction) : "agent action"} failed.` : undefined;
  const [now, setNow] = useState(() => Date.now());
  const agentValues = [...(localAgents?.values() ?? [])];
  const hasActivity = agentValues.some((agent) => agent.activity);
  const hasPendingAction = Boolean(pendingActions.individuals?.size || pendingActions.bulk);
  const openBulkDiagnostics = (trigger: HTMLElement | null) => {
    const participant = visibleParticipants.find(({ id }) => pendingActions.bulk?.identityIds.has(id))
      ?? visibleParticipants.find(({ type }) => type === "agent" || type === "service");
    if (participant) openDetails(participant.id, trigger);
  };
  const sessionTargets = bulkSessionTargets(participants, localAgents, localStatus === "available");
  const startEligible = agentValues.filter(({ state }) => state === "unbound" || state === "stopped").length;
  const stopEligible = agentValues.filter(({ state }) => state === "idle" || state === "sleeping" || state === "running" || state === "disconnected" || state === "offline").length;
  const participantActionsMenu = !readOnly && (onStartAllAgents || onStopAllAgents || onReplaceAllAgents || onFreshAllAgents) ? (
    <ParticipantActionsMenu
      startEligible={startEligible}
      stopEligible={stopEligible}
      sessionTargets={sessionTargets}
      sessionActionNotice={sessionActionNotice}
      pendingAction={pendingActions.bulk?.action}
      disabled={Boolean(pendingActions.individuals?.size)}
      onViewDiagnostics={visibleParticipants.some(({ type }) => type === "agent" || type === "service") ? openBulkDiagnostics : undefined}
      onStart={onStartAllAgents}
      onStop={onStopAllAgents}
      onReplace={onReplaceAllAgents}
      onFresh={onFreshAllAgents}
      onDismissError={onDismissBulkError}
    />
  ) : null;
  useEffect(() => {
    if (!hasActivity && !hasPendingAction) return;
    setNow(Date.now());
    const interval = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(interval);
  }, [hasActivity, hasPendingAction]);
  return (
    <aside aria-label="Participants sidebar" data-minimized={minimized} className={`flex h-full min-h-0 shrink-0 flex-col border-l border-[var(--border)] bg-[var(--panel)] ${drawer ? "w-full" : minimized ? "w-16" : "w-72"}`}>
      <div className={`pane-header flex items-center justify-between gap-2 border-b border-[var(--border)] ${minimized ? "justify-center px-2" : "px-4"}`}>
        <div className={minimized ? "sr-only" : "min-w-0"}>
          <h2 className="text-sm font-semibold">Participants</h2>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {!minimized ? participantActionsMenu : null}
          {drawer ? <DrawerCloseButton label="Close participants" /> : (
            <button type="button" className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]" aria-label={minimized ? "Expand participants" : "Minimize participants"} title={minimized ? "Expand participants" : "Minimize participants"} aria-expanded={!minimized} onClick={() => setRosterMinimized(!minimized)}>
              {minimized ? <ChevronLeft className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
            </button>
          )}
        </div>
      </div>
      {localStatus === "unavailable" ? (
        <div className={minimized ? "sr-only" : "shrink-0 border-b border-[var(--border)] px-4 py-2 text-[10px] text-[var(--warning)]"} role="status">
          <p>{diagnosticsSnapshot?.receivedAt ? "Runtime status refresh failed" : "Runtime status unavailable"}</p>
          {diagnosticsSnapshot?.refreshError ? <p className="mt-1">{diagnosticsSnapshot.refreshError}</p> : null}
        </div>
      ) : null}
      {minimized && participantActionsMenu ? (
        <div className="flex shrink-0 justify-center border-b border-[var(--border)] p-1">
          {participantActionsMenu}
        </div>
      ) : null}
      {bulkResults && minimized ? (
        <button type="button" className="icon-button mx-auto my-2 inline-flex" aria-label="Show bulk results" title="Bulk action complete" onClick={() => {
          setRosterMinimized(false);
          if (!bulkResultsExpanded) onToggleBulkResults?.();
        }}>
          {bulkResults.some(result => result.outcome === "failed" && bulkRetryActions?.get(result.identityId)?.state !== "succeeded") ? <AlertCircle className="h-4 w-4 text-[var(--danger)]" /> : <CheckCircle className="h-4 w-4 text-[var(--success)]" />}
        </button>
      ) : null}
      {bulkResults && !minimized ? (
        <div role="status" className="border-b border-[var(--border)] px-4 py-2 text-[11px] text-[var(--muted)]">
          <div className="flex items-center justify-between gap-2">
            <p className="font-medium text-[var(--text)]">Bulk action complete{bulkResultAction ? ` · ${bulkActionLabel(bulkResultAction)}` : ""}</p>
            <div className="flex shrink-0 items-center gap-1">
              {onToggleBulkResults ? (
                <button
                  type="button"
                  className="icon-button inline-flex"
                  aria-label={bulkResultsExpanded ? "Hide bulk results" : "Show bulk results"}
                  aria-expanded={bulkResultsExpanded}
                  aria-controls={bulkResultsId}
                  onClick={onToggleBulkResults}
                >
                  {bulkResultsExpanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                </button>
              ) : null}
              {onDismissBulkResults ? (
                <button type="button" className="icon-button inline-flex" aria-label="Dismiss bulk results" title="Dismiss bulk results" onClick={onDismissBulkResults}>
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </div>
          </div>
          <ul id={bulkResultsId} hidden={!bulkResultsExpanded} className="mt-1 space-y-0.5">
            {bulkResults.map((result) => {
              const participant = participants.find(({ id }) => id === result.identityId);
              const retry = bulkRetryActions?.get(result.identityId);
              const retryAction = bulkResultAction && bulkRetryAction(bulkResultAction, result,
                sessionTargets.find(target => target.participant.id === result.identityId), localAgents?.get(result.identityId), retry);
              return (
                <li key={result.identityId}>
                  {participant ? participantLabel(participant, participant.id) : shortId(result.identityId)}: {bulkResultLabel(result, retry)}
                  {result.reason && (!retry || retry.state === "failed") ? ` (${bulkReasonLabel(result.reason)})` : ""}
                  {!readOnly && retryAction && onRetryBulkAgent ? (
                    <button
                      type="button"
                      className="ml-1 underline underline-offset-2 hover:text-[var(--text)] disabled:opacity-50"
                      disabled={Boolean(pendingActions.bulk || pendingActions.individuals?.has(result.identityId))}
                      aria-label={`Retry ${bulkActionLabel(bulkResultAction!)} for ${participant ? participantLabel(participant, participant.id) : shortId(result.identityId)}`}
                      onClick={() => { void onRetryBulkAgent(result.identityId, retryAction).catch(() => undefined); }}
                    >
                      Retry
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
      <ul className={`minu-scroll min-h-0 flex-1 space-y-1 overflow-y-auto ${minimized ? "p-2" : "p-3"}`}>
        {visibleParticipants.map((participant) => {
          const localAgent = localAgents?.get(participant.id);
          const label = participantLabel(participant, participant.id);
          const phase = activityLabel(localAgent);
          const pendingInspection = pendingAgentInspection(participant.id, pendingActions);
          const status = participant.type === "agent"
            ? localAgent ? `Runtime: ${runtimeStateLabel(localAgent)}` : localStatus === "loading" ? "Runtime: Loading status" : "Runtime: Status unavailable"
            : participant.status === "disabled" ? "Disabled membership" : "Active membership";
          const tone = participant.type === "agent"
            ? runtimeStatusTone(localAgent)
            : participant.status === "disabled" ? "inactive" : "unknown";
          const actionError = actionErrorFor(participant.id);
          const actionUnconfirmed = participantActionErrors?.get(participant.id)?.unconfirmed ?? Boolean(actionError);
          const dot = <span role="img" aria-label={`${label}: ${status}`} title={status} className="participant-status-dot absolute -bottom-0.5 -right-0.5 ring-2 ring-[var(--panel)]" data-tone={tone} />;
          const avatar = <span data-participant-avatar className="avatar relative h-8 w-8 shrink-0">
            <span aria-hidden="true">{(participant.displayName ?? participant.handle ?? "?").slice(0, 1).toUpperCase()}</span>{dot}
          </span>;
          return (
            <li key={participant.id} data-participant-id={participant.id} className={`relative rounded-lg border border-transparent py-2 hover:border-[var(--border)] hover:bg-[var(--hover)] ${minimized ? "flex justify-center px-0" : "px-2"}`}>
              <div className={`relative ${minimized ? "h-8 w-8" : "min-w-0"}`}>
                {renderMenu(<button type="button" className={minimized ? "avatar relative" : "flex h-8 w-full min-w-0 items-center gap-2 text-left"} aria-label={`Open actions for ${label}`} title={`${label} · ${status.replace(/^Runtime: /, "")}${phase ? ` · ${phase}` : ""}${pendingInspection ? ` · Pending: ${pendingInspection.label}` : ""}`}>
                  {avatar}
                  {!minimized ? <><span className="min-w-0 flex-1 truncate text-sm font-medium">{label}</span><EllipsisVertical aria-hidden="true" className="h-4 w-4 shrink-0 text-[var(--muted)]" /></> : null}
                </button>)}
              </div>
              {!minimized && showDiagnostics && (participant.type === "agent" || participant.type === "service") ? <p className="mt-1 break-words pl-10 text-[11px] text-[var(--muted)]" title={agentProfileLabel(agentProfiles?.get(participant.id))}>{agentProfileLabel(agentProfiles?.get(participant.id))}</p> : null}
              {!minimized && localAgent && (localAgent.state === "sleeping" || localAgent.state === "waking") ? <p aria-live="polite" className="mt-1 pl-10 text-[11px] text-[var(--muted)]">
                {runtimeStateLabel(localAgent)}
              </p> : null}
              {!minimized && pendingInspection ? <p aria-label="Pending participant action" className="mt-1 pl-10 text-[11px] text-[var(--muted)]">
                Pending: {pendingInspection.label} · {elapsedLabel(new Date(pendingInspection.requestedAt).toISOString(), now)}
              </p> : null}
              {!minimized && actionError ? <div className="mt-1 flex items-start gap-1 pl-10"><button
                type="button"
                className="participant-issue-notice flex min-h-6 min-w-0 flex-1 items-center gap-1.5 text-left text-[11px] font-medium hover:underline"
                style={actionUnconfirmed ? { color: "var(--warning)" } : undefined}
                aria-label={`View issue details for ${label}`}
                onClick={(event) => openDetails(participant.id, event.currentTarget)}
              >
                <AlertCircle aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                <span>{actionUnconfirmed ? "Outcome unconfirmed" : "Action rejected"}</span>
              </button><button type="button" className="icon-button inline-flex shrink-0" aria-label={`Dismiss action notice for ${label}`} onClick={() => {
                if (participantActionErrors?.has(participant.id)) onDismissAgentError?.(participant.id);
                else onDismissBulkResults?.();
              }}><X className="h-3.5 w-3.5" /></button></div> : null}
              {!minimized && phase && localAgent?.activity ? <p className="mt-1 pl-10 text-[11px] text-[var(--muted)]">
                <span aria-live="polite">{phase}</span> · {elapsedLabel(localAgent.activity.startedAt, now)}{queuedTurnsSummary(localAgent.activity) ? ` · ${queuedTurnsSummary(localAgent.activity)}` : ""}
              </p> : null}
            </li>
          );
          function renderMenu(trigger: React.ReactNode) {
            return <ParticipantSessionActionsMenu
              participantName={label}
              trigger={trigger}
              offerRecovery={!minimized && localStatus === "available" && !sessionActionNotice && !actionUnconfirmed
                && (reviewAgentId === participant.id || participantActionErrors?.get(participant.id)?.failedStart === true)
                && (localAgent?.state === "stopped" || localAgent?.state === "offline" || localAgent?.state === "unbound")}
              onDetails={(trigger) => openDetails(participant.id, trigger)}
              canStart={!readOnly && localAgent?.state === "unbound" && Boolean(localAgent.capabilities.start && onStartAgent)}
              canResume={!readOnly && localAgent?.state === "stopped" && Boolean(localAgent.capabilities.start && onStartAgent)}
              canReconnect={!readOnly && Boolean(localAgent?.capabilities.reconnect && onReconnectAgent)}
              canReplace={!readOnly && Boolean(localAgent?.capabilities.replace && onReplaceAgent)}
              canCancel={!readOnly && Boolean(localAgent?.capabilities.interrupt && onCancelAgent)}
              canStop={!readOnly && Boolean(localAgent?.capabilities.stop && onStopAgent)}
              canRecover={!readOnly && Boolean(localAgent?.capabilities.recover && onRecoverRuntime)}
              onRecover={onRecoverRuntime ? (restart) => onRecoverRuntime(participant.id, restart) : undefined}
              pendingAction={pendingActions.individuals?.get(participant.id)?.action}
              actionsDisabled={Boolean(pendingActions.bulk || pendingActions.individuals?.has(participant.id))}
              onRefresh={participant.type === "agent" && onRefreshParticipant ? () => onRefreshParticipant(participant.id) : undefined}
              refreshing={refreshingParticipants?.has(participant.id)}
              diagnosticsHref={!hostedPage() && diagnosticScope && participant.type === "agent" ? participantDiagnosticsHref(diagnosticScope.workspaceId, diagnosticScope.conversationId, participant.id) : undefined}
              onStart={onStartAgent ? (contextMode) => onStartAgent(participant.id, contextMode) : undefined}
              onReconnect={onReconnectAgent ? () => onReconnectAgent(participant.id) : undefined}
              onReplace={onReplaceAgent ? (contextMode) => onReplaceAgent(participant.id, contextMode) : undefined}
              onCancel={onCancelAgent ? () => onCancelAgent(participant.id) : undefined}
              onStop={onStopAgent ? () => onStopAgent(participant.id) : undefined}
              hasError={Boolean(actionError)}
              onDismissError={() => {
                if (participantActionErrors?.has(participant.id)) onDismissAgentError?.(participant.id);
                else onDismissBulkResults?.();
              }}
            />;
          }
        })}
      </ul>
      {!minimized ? <ThreadCreationDetails createdBy={threadCreation} participants={participants} /> : null}
      {selectedParticipant ? <ParticipantDetailsDialog
        participant={selectedParticipant}
        profile={agentProfiles?.get(selectedParticipant.id)}
        agent={localAgents?.get(selectedParticipant.id)}
        participants={participants}
        messages={messages}
        localStatus={localStatus}
        showDiagnostics={showDiagnostics}
        diagnosticScope={diagnosticScope}
        onViewMessage={onViewMessage}
        pendingAction={pendingAgentInspection(selectedParticipant.id, pendingActions)}
        diagnosticsSnapshot={participantSnapshot?.(selectedParticipant.id) ?? diagnosticsSnapshot}
        open={detailsOpen}
        onOpenChange={setDetailsOpen}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const target = detailsTrigger.current?.isConnected ? detailsTrigger.current : detailsFallbackTrigger.current;
          if (target?.isConnected) target.focus();
        }}
        actionError={actionErrorFor(selectedParticipant.id) ?? bulkActionError}
        actionUnconfirmed={participantActionErrors?.get(selectedParticipant.id)?.unconfirmed ?? Boolean(actionErrorFor(selectedParticipant.id))}
        onDismissError={() => {
          if (participantActionErrors?.has(selectedParticipant.id)) onDismissAgentError?.(selectedParticipant.id);
          else if (actionErrorFor(selectedParticipant.id)) onDismissBulkResults?.();
          else onDismissBulkError?.();
        }}
      /> : null}
    </aside>
  );
}
