import * as Dialog from "@radix-ui/react-dialog";
import { ChevronDown, LoaderCircle } from "lucide-react";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator } from "./ui/dropdown-menu";
import { useRef, useState } from "react";
import { ErrorNotice } from "./ui/error-notice";
import { bulkActionLabel, type BulkAgentAction, type BulkSessionTarget } from "../lib/bulk-agent-actions";
import { participantLabel } from "../lib/participants";

type ConfirmedBulkAction = Exclude<BulkAgentAction, "start">;

export function ParticipantActionsMenu({
  scopeLabel,
  startEligible,
  stopEligible,
  sessionTargets = [],
  sessionActionNotice,
  pendingAction,
  disabled = false,
  onStart,
  onStop,
  onReplace,
  onFresh,
  onDismissError,
  onViewDiagnostics,
}: {
  scopeLabel: string;
  startEligible: number;
  stopEligible: number;
  sessionTargets?: readonly BulkSessionTarget[];
  sessionActionNotice?: string;
  pendingAction?: BulkAgentAction;
  disabled?: boolean;
  onStart?(): void | Promise<void>;
  onStop?(): Promise<void>;
  onReplace?(): Promise<void>;
  onFresh?(): Promise<void>;
  onDismissError?(): void;
  onViewDiagnostics?(trigger: HTMLElement | null): void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmedAction, setConfirmedAction] = useState<ConfirmedBulkAction>();
  const [error, setError] = useState<string>();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [submitting, setSubmitting] = useState(false);
  const submission = useRef(false);
  const confirmationVersion = useRef(0);
  const openingDetails = useRef(false);
  const openingSurface = useRef(false);
  const busy = pendingAction !== undefined || submitting;
  const pending = disabled || busy;
  const eligible = sessionTargets.filter(target => target.eligible);
  const excluded = sessionTargets.filter(target => !target.eligible);
  const replacing = confirmedAction === "replace" || confirmedAction === "replace-fresh";
  const fresh = confirmedAction === "replace-fresh";
  const confirmHandler = confirmedAction === "stop" ? onStop : fresh ? onFresh : onReplace;
  const confirmDisabled = pending || !confirmHandler || (replacing ? eligible.length === 0 || Boolean(sessionActionNotice) : stopEligible === 0);
  const closeConfirmation = () => {
    confirmationVersion.current += 1;
    setConfirmedAction(undefined);
  };
  const viewDiagnostics = () => {
    openingDetails.current = confirmedAction !== undefined;
    openingSurface.current = true;
    closeConfirmation();
    setMenuOpen(false);
    onViewDiagnostics?.(triggerRef.current);
  };
  const start = () => {
    if (pending || submission.current) return;
    submission.current = true;
    setSubmitting(true);
    setMenuOpen(false);
    void Promise.resolve().then(() => onStart?.()).catch(() => undefined).finally(() => {
      submission.current = false;
      setSubmitting(false);
    });
  };
  const requestConfirmation = (action: ConfirmedBulkAction) => {
    if (pending || submission.current) return;
    confirmationVersion.current += 1;
    openingSurface.current = true;
    setMenuOpen(false);
    setError(undefined);
    setConfirmedAction(action);
  };
  const confirm = async () => {
    if (confirmDisabled || submission.current || !confirmHandler) return;
    const version = confirmationVersion.current;
    submission.current = true;
    setSubmitting(true);
    setError(undefined);
    try {
      await confirmHandler();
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

  return (
    <Dialog.Root open={confirmedAction !== undefined} onOpenChange={(open) => {
      if (!open) closeConfirmation();
    }}>
      <DropdownMenu open={menuOpen} onOpenChange={(open) => {
        if (open) openingSurface.current = false;
        setMenuOpen(open);
      }}>
        <DropdownMenuTrigger asChild>
          <button ref={triggerRef} type="button" aria-description={scopeLabel}
            className="button-secondary shrink-0 focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
            Bulk actions <ChevronDown aria-hidden="true" className="h-3.5 w-3.5" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" aria-label={`Bulk actions for ${scopeLabel}`} onCloseAutoFocus={(event) => {
          if (openingSurface.current) event.preventDefault();
          openingSurface.current = false;
        }}>
          {onStart ? <DropdownMenuItem disabled={startEligible === 0 || pending} onSelect={start}>Start eligible agents ({startEligible})</DropdownMenuItem> : null}
          {onReplace || onFresh ? <>
            <DropdownMenuSeparator />
            {onReplace ? <DropdownMenuItem disabled={eligible.length === 0 || pending || Boolean(sessionActionNotice)} onSelect={() => requestConfirmation("replace")}>New sessions with context ({eligible.length})</DropdownMenuItem> : null}
            {onFresh ? <DropdownMenuItem disabled={eligible.length === 0 || pending || Boolean(sessionActionNotice)} onSelect={() => requestConfirmation("replace-fresh")}>Fresh sessions ({eligible.length})</DropdownMenuItem> : null}
            {sessionActionNotice ? <div role="status" className="max-w-64 px-2 py-1 text-xs leading-5 text-[var(--muted)]">{sessionActionNotice}</div> : null}
          </> : null}
          {onViewDiagnostics ? <DropdownMenuItem onSelect={viewDiagnostics}>View details</DropdownMenuItem> : null}
          {onStop ? <>
            <DropdownMenuSeparator />
            <DropdownMenuItem tone="danger" disabled={stopEligible === 0 || pending} onSelect={() => requestConfirmation("stop")}>Stop active agents ({stopEligible})</DropdownMenuItem>
          </> : null}
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <Dialog.Content
          className="fixed left-1/2 top-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg border border-[var(--border)] bg-[var(--panel)] p-5 shadow-2xl outline-none"
          onOpenAutoFocus={(event) => { event.preventDefault(); cancelRef.current?.focus(); }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (!openingDetails.current) triggerRef.current?.focus();
            openingDetails.current = false;
          }}>
          <Dialog.Title className="text-base font-semibold">{replacing ? fresh ? "Start fresh sessions?" : "Start new sessions with context?" : "Stop active agents?"}</Dialog.Title>
          <Dialog.Description className="mt-2 text-sm leading-5 text-[var(--muted)]">
            <span className="mb-2 block font-medium text-[var(--text)] [overflow-wrap:anywhere]">{scopeLabel}</span>
            {replacing ? fresh
              ? "Create new sessions without earlier conversation messages or a handoff. Agent and project instructions still apply."
              : "Create new sessions with bounded public conversation context. Private session memory is not preserved; a generated handoff is not guaranteed."
              : "Active work will be interrupted and queued turns discarded. External tool or filesystem effects cannot be rolled back."}
          </Dialog.Description>
          {replacing ? <>
            <p className="mt-2 text-sm leading-5 text-[var(--muted)]">Each agent starts separately and discards pending messages up to its session’s start. Conversation history and tool or filesystem effects remain.</p>
            <p className="mt-2 text-xs leading-5 text-[var(--muted)]">Crew checks each agent’s status and configuration again and skips unavailable agents.</p>
            <div role="group" tabIndex={0} className="mt-3 max-h-48 space-y-3 overflow-y-auto rounded border border-[var(--border)] p-2 text-xs focus-visible:outline-2 focus-visible:outline-[var(--accent)]" aria-label="Session targets">
              <div>
                <p className="font-medium">Eligible now ({eligible.length})</p>
                <ul className="mt-1 space-y-1">{eligible.map(({ participant }) => <li key={participant.id}>{participantLabel(participant, participant.id)}</li>)}</ul>
              </div>
              {excluded.length ? <div>
                <p className="font-medium">Not currently eligible ({excluded.length})</p>
                <ul className="mt-1 space-y-1 text-[var(--muted)]">{excluded.map(({ participant, reason }) => <li key={participant.id}>{participantLabel(participant, participant.id)} · {reason}</li>)}</ul>
              </div> : null}
            </div>
          </> : null}
          {error ? <ErrorNotice className="mt-3" onDismiss={() => { setError(undefined); onDismissError?.(); }}>{error}</ErrorNotice> : null}
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <Dialog.Close asChild>
              <button ref={cancelRef} type="button" className="button-secondary">{busy ? "Close" : "Cancel"}</button>
            </Dialog.Close>
            {busy && onViewDiagnostics ? <button type="button" className="button-secondary" onClick={viewDiagnostics}>View details</button> : null}
            <button type="button"
              className="inline-flex min-h-8 items-center justify-center gap-1.5 rounded border border-[var(--danger)] px-3 text-xs font-semibold text-[var(--danger)] hover:bg-[var(--danger)]/10 disabled:cursor-not-allowed disabled:opacity-50"
              disabled={confirmDisabled} onClick={() => void confirm()}>
              {busy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : null}
              {bulkActionLabel(confirmedAction ?? "stop")}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
