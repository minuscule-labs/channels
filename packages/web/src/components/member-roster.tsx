import {hostedPage} from "../lib/hosted-scope";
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
import { AlertCircle, ChevronDown, ChevronUp, Hash, MessageSquare, EllipsisVertical, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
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
import { ErrorNotice } from "./ui/error-notice";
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

export function ParticipantAvatar({ participant, children }: { participant: Participant; children?: React.ReactNode }) {
  const name = participant.displayName?.trim() || participant.handle || "?";
  const letters = Array.from(name);
  const initial = letters[0]!.toUpperCase();
  // Keep the tint independent of roster order and of the agent's live status.
  const hue = letters.reduce((value, letter) => (value * 33 + letter.codePointAt(0)!) % 360, 0);
  return <span data-participant-avatar className="participant-avatar" style={{ "--tint": `oklch(60% 0.13 ${hue})` } as CSSProperties}>
    <span aria-hidden="true">{initial}</span>{children}
  </span>;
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
  scope,
  sessionsOnly,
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
  scope?: { title: string; parentId?: string };
  sessionsOnly?: boolean;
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
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [selectedParticipantId, setSelectedParticipantId] = useState<string>();
  const detailsTrigger = useRef<HTMLElement | null>(null);
  const detailsFallbackTrigger = useRef<HTMLElement | null>(null);
  const visibleParticipants = sessionsOnly ? participants.filter(p => p.type !== "human") : participants;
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
  const participantActionsMenu = scope && !readOnly && sessionTargets.length > 0 && (onStartAllAgents || onStopAllAgents || onReplaceAllAgents || onFreshAllAgents) ? (
    <ParticipantActionsMenu
      scopeLabel={`${scope.parentId ? "Thread" : "Conversation"} · ${scope.title}`}
      startEligible={startEligible}
      stopEligible={stopEligible}
      sessionTargets={sessionTargets}
      sessionActionNotice={sessionActionNotice}
      pendingAction={pendingActions.bulk?.action}
      disabled={Boolean(pendingActions.individuals?.size)}
      onViewDiagnostics={openBulkDiagnostics}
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
  if (sessionsOnly && !visibleParticipants.length && threadCreation?.source !== "api") return null;
  return (
    <aside aria-label={scope ? `${scope.parentId ? "Thread" : "Conversation"} participants, ${scope.title}` : "People"}>
      <div className="flex min-h-10 items-center justify-between gap-2 px-4">
        <h3 className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-[var(--muted)]">
          {!scope ? "People" : scope.parentId ? <MessageSquare aria-hidden="true" className="h-3.5 w-3.5 shrink-0" /> : <Hash aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />}
          {scope ? <span className="truncate" title={scope.title}>{scope.title}</span> : null}
        </h3>
        {participantActionsMenu}
      </div>
      {localStatus === "unavailable" ? (
        <div className="border-b border-[var(--border)] px-4 py-2 text-xs text-[var(--warning)]" role="status">
          <p>{diagnosticsSnapshot?.receivedAt ? "Runtime status refresh failed" : "Runtime status unavailable"}</p>
          {diagnosticsSnapshot?.refreshError ? <p className="mt-1">{diagnosticsSnapshot.refreshError}</p> : null}
        </div>
      ) : null}
      {bulkActionError && onDismissBulkError ? (
        <ErrorNotice className="px-4 py-2" dismissLabel="Dismiss bulk action error" onDismiss={onDismissBulkError}>{bulkActionError}</ErrorNotice>
      ) : null}
      {bulkResults ? (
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
      <ul className="space-y-0.5 px-2 pb-2">
        {visibleParticipants.map((participant) => {
          const localAgent = localAgents?.get(participant.id);
          const label = participantLabel(participant, participant.id);
          const profile = agentProfiles?.get(participant.id);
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
          const avatar = <ParticipantAvatar participant={participant}>
            {participant.type === "agent" || participant.status === "disabled" ? dot : null}
          </ParticipantAvatar>;
          if (participant.id === currentHumanIdentityId) return (
            <li key={participant.id} className="flex items-center gap-2 px-2 py-1">
              {avatar}
              <span className="min-w-0 truncate text-[13px] font-medium">{label}</span>
              <span className="text-xs text-[var(--muted)]">You</span>
            </li>
          );
          return (
            <li key={participant.id} data-participant-id={participant.id} className="relative rounded-lg px-2 py-1 hover:bg-[var(--hover)]">
              <div className="relative min-w-0">
                {renderMenu(<button type="button" className="flex min-h-8 w-full min-w-0 items-center gap-2 text-left" aria-label={`Open actions for ${label}`} title={`${label} · ${status.replace(/^Runtime: /, "")}${phase ? ` · ${phase}` : ""}${pendingInspection ? ` · Pending: ${pendingInspection.label}` : ""}`}>
                  {avatar}
                  <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{label}</span>
                  {participant.type === "agent" ? <span className="max-w-[48%] text-right text-xs text-[var(--muted)]" aria-live="polite">{status.replace(/^Runtime: /, "")}</span> : null}
                  <EllipsisVertical aria-hidden="true" className="h-4 w-4 shrink-0 text-[var(--muted)]" />
                </button>)}
              </div>
              {showDiagnostics && (participant.type === "agent" || participant.type === "service") && (profile?.running || profile?.saved) ? <p className="mt-1 break-words pl-9 text-[11px] text-[var(--muted)]">{agentProfileLabel(profile)}</p> : null}
              {pendingInspection ? <p aria-label="Pending participant action" className="mt-1 pl-9 text-[11px] text-[var(--muted)]">
                Pending: {pendingInspection.label} · {elapsedLabel(new Date(pendingInspection.requestedAt).toISOString(), now)}
              </p> : null}
              {actionError ? <div className="mt-1 flex items-start gap-1 pl-9"><button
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
              {phase && localAgent?.activity ? <p className="mt-1 pl-9 text-[11px] text-[var(--muted)]">
                <span aria-live="polite">{phase}</span> · {elapsedLabel(localAgent.activity.startedAt, now)}{queuedTurnsSummary(localAgent.activity) ? ` · ${queuedTurnsSummary(localAgent.activity)}` : ""}
              </p> : null}
            </li>
          );
          function renderMenu(trigger: React.ReactNode) {
            return <ParticipantSessionActionsMenu
              participantName={label}
              trigger={trigger}
              showStartShortcut={Boolean(hostedPage()) && localStatus === "available"
                && participant.type === "agent" && participant.status !== "disabled" && !actionUnconfirmed}
              offerRecovery={localStatus === "available" && !sessionActionNotice && !actionUnconfirmed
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
      <ThreadCreationDetails createdBy={threadCreation} participants={participants} />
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
