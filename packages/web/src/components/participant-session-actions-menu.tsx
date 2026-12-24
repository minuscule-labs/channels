import {hostedPage} from "../lib/hosted-scope";
import * as Dialog from "@radix-ui/react-dialog";
import { EllipsisVertical, LoaderCircle, Play } from "lucide-react";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubTrigger, DropdownMenuSubContent } from "./ui/dropdown-menu";
import { useRef, useState, type ReactNode } from "react";
import type { LocalSessionContextMode } from "@minu/channels-control/contracts";
import { ErrorNotice } from "./ui/error-notice";

type ParticipantSessionAction = "start" | "start-fresh" | "reconnect" | "replace" | "replace-fresh" | "stop" | "stop-runtime" | "restart-runtime" | "cancel";
type ConfirmedAction = "replace" | "fresh" | "start-fresh" | "stop" | "stop-runtime" | "restart-runtime";

export function ParticipantSessionActionsMenu({
  participantName,
  canStart,
  canResume,
  canReconnect,
  canReplace,
  canCancel,
  canStop,
  canRecover = false,
  onRecover,
  pendingAction,
  actionsDisabled = false,
  onStart,
  onReconnect,
  onReplace,
  onCancel,
  onStop,
  onDismissError,
  onDetails,
  onRefresh,
  refreshing = false,
  diagnosticsHref,
  hasError = false,
  showStartShortcut = false,
  offerRecovery = false,
  trigger,
}: {
  participantName: string;
  canStart: boolean;
  canResume: boolean;
  canReconnect: boolean;
  canReplace: boolean;
  canCancel: boolean;
  canStop: boolean;
  canRecover?: boolean;
  onRecover?(restart: boolean): void | Promise<unknown>;
  pendingAction?: ParticipantSessionAction;
  actionsDisabled?: boolean;
  onStart?(contextMode: LocalSessionContextMode): void | Promise<unknown>;
  onReconnect?(): void | Promise<unknown>;
  onReplace?(contextMode: LocalSessionContextMode): void | Promise<unknown>;
  onCancel?(): void | Promise<unknown>;
  onStop?(): void | Promise<unknown>;
  onDismissError?(): void;
  onDetails?(trigger: HTMLButtonElement | null): void;
  onRefresh?(): void | Promise<void>;
  refreshing?: boolean;
  diagnosticsHref?: string;
  hasError?: boolean;
  showStartShortcut?: boolean;
  offerRecovery?: boolean;
  trigger?: ReactNode;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmedAction, setConfirmedAction] = useState<ConfirmedAction>();
  const [error, setError] = useState<string>();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [submitting, setSubmitting] = useState(false);
  const submission = useRef(false);
  const confirmationVersion = useRef(0);
  const openingDetails = useRef(false);
  const openingSurface = useRef(false);
  const pending = pendingAction !== undefined || submitting;
  const blocked = actionsDisabled || pending;
  const start = (canStart || canResume) && onStart ? () => invoke(() => onStart("with_context")) : undefined;
  const hasAgentActions = Boolean(start || (canReconnect && onReconnect) || (canRecover && onRecover) || (canCancel && onCancel) || (canStop && onStop));
  const hasNewSession = !hostedPage() && Boolean((canReplace && onReplace) || (canStart && onStart));
  const hasInspection = Boolean(onRefresh || diagnosticsHref || onDetails || (hasError && onDismissError));
  const hasActions = hasAgentActions || hasNewSession;

  if (!hasActions && !onDetails && !onRefresh && !diagnosticsHref) return null;

  const closeConfirmation = () => {
    confirmationVersion.current += 1;
    setConfirmedAction(undefined);
  };
  const viewDetails = () => {
    openingDetails.current = confirmedAction !== undefined;
    openingSurface.current = true;
    closeConfirmation();
    setMenuOpen(false);
    onDetails?.(triggerRef.current);
  };
  const invoke = (action: () => void | Promise<unknown>) => {
    if (blocked || submission.current) return;
    submission.current = true;
    setSubmitting(true);
    setMenuOpen(false);
    void Promise.resolve().then(action).catch(() => undefined).finally(() => {
      submission.current = false;
      setSubmitting(false);
    });
  };
  const requestConfirmation = (action: ConfirmedAction) => {
    if (blocked || submission.current) return;
    confirmationVersion.current += 1;
    openingSurface.current = true;
    setMenuOpen(false);
    setError(undefined);
    setConfirmedAction(action);
  };
  const confirm = async () => {
    if (!confirmedAction || blocked || submission.current) return;
    const version = confirmationVersion.current;
    submission.current = true;
    setSubmitting(true);
    setError(undefined);
    try {
      if (confirmedAction === "replace") await onReplace?.("with_context");
      else if (confirmedAction === "fresh") await onReplace?.("fresh");
      else if (confirmedAction === "start-fresh") await onStart?.("fresh");
      else if (confirmedAction === "stop-runtime" || confirmedAction === "restart-runtime") await onRecover?.(confirmedAction === "restart-runtime");
      else await onStop?.();
      if (version === confirmationVersion.current) closeConfirmation();
    } catch (cause) {
      if (version === confirmationVersion.current) {
        setError(cause instanceof Error ? cause.message : "Unable to complete the participant action.");
      }
    } finally {
      submission.current = false;
      setSubmitting(false);
    }
  };
  const replacing = confirmedAction === "replace" || confirmedAction === "fresh" || confirmedAction === "start-fresh";
  const fresh = confirmedAction === "fresh" || confirmedAction === "start-fresh";
  const replacementLabel = fresh ? "Fresh session" : "New session with context";
  const recovering = confirmedAction === "stop-runtime" || confirmedAction === "restart-runtime";
  const recoveryLabel = confirmedAction === "restart-runtime" ? "Restart agent" : "Stop agent";

  return (
    <Dialog.Root
      open={confirmedAction !== undefined}
      onOpenChange={(open) => {
        if (!open) closeConfirmation();
      }}
    >
      <DropdownMenu open={menuOpen} onOpenChange={(open) => {
        if (open) openingSurface.current = false;
        setMenuOpen(open);
      }}>
        <DropdownMenuTrigger asChild ref={triggerRef}>
          {trigger ?? <button
            type="button"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
            aria-label={`Open actions for ${participantName}`}
            title={`Actions for ${participantName}`}
          >
            {pending ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <EllipsisVertical className="h-4 w-4" />}
          </button>}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" onCloseAutoFocus={(event) => {
          if (openingSurface.current) event.preventDefault();
          openingSurface.current = false;
        }}>
          {hasAgentActions ? (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>Agent</DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                {start ? (
                  <DropdownMenuItem disabled={blocked} onSelect={start}>Start agent</DropdownMenuItem>
                ) : null}
                {canReconnect && onReconnect ? (
                  <DropdownMenuItem disabled={blocked} onSelect={() => invoke(onReconnect)}>Reconnect</DropdownMenuItem>
                ) : null}
                {canRecover && onRecover ? (
                  <DropdownMenuItem disabled={blocked} onSelect={() => requestConfirmation("restart-runtime")}>Restart agent</DropdownMenuItem>
                ) : null}
                {((canStart || canResume || canReconnect || canRecover) && (canCancel || canStop || canRecover)) ? <DropdownMenuSeparator /> : null}
                {canCancel && onCancel ? (
                  <DropdownMenuItem tone="warning" disabled={blocked} onSelect={() => invoke(onCancel)}>Cancel current</DropdownMenuItem>
                ) : null}
                {canRecover && onRecover ? (
                  <DropdownMenuItem tone="danger" disabled={blocked} onSelect={() => requestConfirmation("stop-runtime")}>Stop agent</DropdownMenuItem>
                ) : canStop && onStop ? (
                  <DropdownMenuItem tone="danger" disabled={blocked} onSelect={() => requestConfirmation("stop")}>Pause agent</DropdownMenuItem>
                ) : null}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          ) : null}
          {hasNewSession ? (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger disabled={blocked}>New session</DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                {canReplace && onReplace ? <DropdownMenuItem disabled={blocked} onSelect={() => requestConfirmation("replace")}>New session with context</DropdownMenuItem> : null}
                <DropdownMenuItem disabled={blocked} onSelect={() => requestConfirmation(canReplace && onReplace ? "fresh" : "start-fresh")}>Fresh session</DropdownMenuItem>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          ) : null}
          {hasInspection ? (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>Inspect</DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                {onRefresh ? <DropdownMenuItem disabled={refreshing} onSelect={(event) => { event.preventDefault(); void onRefresh(); }}>Refresh status</DropdownMenuItem> : null}
                {diagnosticsHref ? <DropdownMenuItem asChild><a href={diagnosticsHref}>Diagnostics</a></DropdownMenuItem> : null}
                {onDetails ? <DropdownMenuItem onSelect={viewDetails}>Details</DropdownMenuItem> : null}
                {hasError && onDismissError ? <DropdownMenuItem onSelect={() => { setError(undefined); onDismissError(); setMenuOpen(false); }}>Dismiss action notice</DropdownMenuItem> : null}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      {showStartShortcut && start ? (
        <button type="button" className="button-secondary mt-1 ml-10" disabled={blocked}
          aria-label={`Start agent ${participantName}`} onClick={start}>
          <Play className="h-3.5 w-3.5" aria-hidden="true" />Start agent
        </button>
      ) : null}
      {offerRecovery && hasNewSession ? (
        <button type="button" className="mt-1 ml-10 text-left text-xs underline" disabled={blocked}
          onClick={() => {
            if (canStart && onStart) invoke(() => onStart("with_context"));
            else if (canReplace && onReplace) requestConfirmation("replace");
          }}>
          {canStart ? "Start agent" : "New session with context"}
        </button>
      ) : null}
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <Dialog.Content
          className="fixed left-1/2 top-1/2 z-50 w-[min(30rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 rounded-lg border border-[var(--border)] bg-[var(--panel)] p-5 shadow-2xl outline-none"
          {...(recovering ? { "aria-describedby": undefined } : {})}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            cancelRef.current?.focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (!openingDetails.current) triggerRef.current?.focus();
            openingDetails.current = false;
          }}
        >
          <Dialog.Title className="text-base font-semibold">
            {recovering ? `${recoveryLabel} for ${participantName}?` : confirmedAction === "replace"
              ? `Start a new session with context for ${participantName}?`
              : fresh
                ? `Start a fresh session for ${participantName}?`
                : `Pause ${participantName}?`}
          </Dialog.Title>
          {!recovering ? <Dialog.Description className="mt-2 text-sm leading-5 text-[var(--muted)]">
            {confirmedAction === "replace"
              ? "This creates a new Runtime session; it does not resume the current transcript. A temporary handoff may be summarized from public Conversation history, and future turns receive configured recent context. Pending work through the current Conversation head is discarded. Conversation history and filesystem effects remain."
              : confirmedAction === "fresh"
                ? "This creates a new Runtime session with no handoff and excludes Conversation messages from before it starts. Current agent/project instructions and configuration still apply; future messages are included. Pending work through the current Conversation head is discarded. Conversation history and filesystem effects remain."
                : confirmedAction === "start-fresh"
                  ? "Starts a Runtime session with no handoff and excludes all earlier Conversation messages. Saved agent/project instructions and configuration still apply; messages posted after it starts are included."
                : "Active work will be interrupted and queued turns through the stop boundary discarded. The same Runtime session is kept; messages posted while stopped wait until you resume it. External tool or filesystem effects cannot be rolled back."}
          </Dialog.Description> : null}
          {error ? <ErrorNotice className="mt-3" onDismiss={() => {
            setError(undefined);
            onDismissError?.();
          }}>{error}</ErrorNotice> : null}
          <div className="mt-5 flex justify-end gap-2">
            <Dialog.Close asChild>
              <button ref={cancelRef} type="button" className="button-secondary">{pending ? "Close" : "Cancel"}</button>
            </Dialog.Close>
            {pending && onDetails ? <button type="button" className="button-secondary" onClick={viewDetails}>View details</button> : null}
            <button
              type="button"
              className={`inline-flex min-h-8 items-center justify-center gap-1.5 rounded border px-3 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${
                replacing
                  ? "border-[var(--border)] text-[var(--text)] hover:bg-[var(--hover)]"
                  : "border-[var(--danger)] text-[var(--danger)] hover:bg-[var(--danger)]/10"
              }`}
              disabled={blocked || (confirmedAction === "replace" && !(canReplace && onReplace))}
              onClick={() => void confirm()}
            >
              {pending ? <LoaderCircle className="h-4 w-4 animate-spin" /> : null}
              {recovering ? recoveryLabel : replacing ? replacementLabel : "Pause agent"}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
