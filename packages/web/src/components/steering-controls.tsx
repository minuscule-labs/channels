import type { ConversationMessage, Participant } from "@minu/channels-core/types";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, LoaderCircle } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { MAX_MESSAGE_BYTES, messageByteLength } from "../lib/composer";
import { participantHandle } from "../lib/participants";
import { queryKeys } from "../lib/query-keys";
import {
  editDraftKey,
  editFailureMessage,
  eligibilityBlock,
  isWorkingAgent,
  parseEditDraft,
  parseSteeringAttempt,
  pendingMessageView,
  pendingMutationFailure,
  receiptLabel,
  STEER_SHORTCUT_KEYS,
  steerShortcutLabel,
  steeringBlockMessage,
  type AgentActivityState,
  type EditFailure,
  type EligibilityState,
  type PendingEditDraft,
  type SteeringAttempt,
  type SteeringBlock,
  type SteeringReadiness,
} from "../lib/steering";
import type { DeliveredMessage, SteeringReceipt } from "../lib/steering-contract";
import { lookupSteering, mutationErrorOf, performSteering, type PendingMessageControl, type SteeringControl, type SteeringOutcome } from "../lib/steering-control";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./ui/dropdown-menu";

export function useSteeringEligibility(control: SteeringControl | undefined, conversationId: string, viewerId: string | undefined, participantId: string | undefined, turnKey?: number) {
  const queryClient = useQueryClient();
  const enabled = Boolean(control && viewerId && participantId);
  const queryKey = queryKeys.steeringEligibility(conversationId, viewerId ?? "", participantId ?? "");
  const queryFn = () => control!.steeringEligibility(conversationId, participantId!);
  const query = useQuery({ queryKey, queryFn, enabled, retry: false, staleTime: 0, gcTime: 0, refetchInterval: enabled ? 5_000 : false });
  // A new turn must replace the displayed target before the user can review it.
  useEffect(() => {
    if (enabled) void queryClient.invalidateQueries({ queryKey, exact: true });
  }, [turnKey]);
  const state: EligibilityState = !enabled ? { status: "pending" }
    : query.isSuccess ? { status: "success", data: query.data }
      : query.isError ? { status: "error" } : { status: "pending" };
  return {
    state,
    refresh: () => queryClient.fetchQuery({ queryKey, queryFn, staleTime: 0 }),
    invalidate: () => queryClient.invalidateQueries({ queryKey, exact: true }),
  };
}

export type SteeringFeedback = { tone: "status" | "warning" | "alert"; text: string; detail?: string; lookup?: boolean;
  /** The lookup found no record: the user may explicitly forget the attempt. Never automatic. */
  forgettable?: boolean };

export function lookupFeedback(kind: "not_found" | "unavailable"): SteeringFeedback {
  return kind === "not_found"
    ? { tone: "warning", text: "No steering record yet. Nothing was resent.", detail: "If it never arrived you can forget it and steer again.", lookup: true, forgettable: true }
    : { tone: "warning", text: "Steering status is unavailable right now. Nothing was resent.", lookup: true };
}

/** Shared translation of a steering result into honest, non-retrying feedback. */
export function steeringFeedback(outcome: SteeringOutcome, handle: string): SteeringFeedback {
  switch (outcome.kind) {
    case "blocked": return { tone: "status", text: steeringBlockMessage(outcome.reason, handle) };
    case "rejected": return { tone: "alert", text: outcome.message, detail: "Your text was kept." };
    case "unknown": return { tone: "warning", text: `Couldn’t confirm whether steering reached ${handle}.`, detail: "It won’t be resent. Check its status before trying again.", lookup: true };
    case "receipt": return receiptFeedback(outcome.receipt, handle);
  }
}

export function receiptFeedback(receipt: SteeringReceipt, handle: string): SteeringFeedback {
  const { label, detail } = receiptLabel(receipt);
  return {
    tone: receipt.state === "not_delivered" ? "alert" : receipt.state === "uncertain" ? "warning" : "status",
    text: receipt.state === "accepted" ? `Steering for ${handle}: ${label}.` : `${label}.`,
    detail: receipt.state === "not_delivered" ? `${detail} Your text was kept.` : detail,
    lookup: receipt.state === "pending" || receipt.state === "uncertain",
  };
}

export function SteeringFeedbackNotice({ feedback, busy, onLookup, onDismiss, onForget }: { feedback: SteeringFeedback; busy?: boolean; onLookup?(): void; onDismiss?(): void; onForget?(): void }) {
  return <div aria-label="Steering status" className="mb-2 flex flex-wrap items-center gap-2 text-xs">
    <span role={feedback.tone === "alert" ? "alert" : "status"}
      className={feedback.tone === "alert" ? "text-[var(--danger)]" : feedback.tone === "warning" ? "text-[var(--warning)]" : "text-[var(--muted)]"}>
      {feedback.text}{feedback.detail ? <> {feedback.detail}</> : null}
    </span>
    {feedback.lookup && onLookup ? <button type="button" className="button-secondary" disabled={busy} onClick={onLookup}>
      {busy ? <LoaderCircle aria-hidden="true" className="h-3 w-3 animate-spin" /> : null} Check status
    </button> : null}
    {feedback.forgettable && onForget ? <button type="button" className="button-secondary" disabled={busy} onClick={onForget}>Forget attempt</button> : null}
    {onDismiss ? <button type="button" className="button-secondary" disabled={busy} onClick={onDismiss}>Dismiss</button> : null}
  </div>;
}

/** Send stays the primary queue action; steering is an explicit secondary choice. */
export function SendSplitControl({ sendButton, readiness, handle, turnSequence, mac, canQueue, onQueue, onSteer }: {
  sendButton: ReactNode;
  readiness: SteeringReadiness;
  handle: string;
  turnSequence?: number;
  mac: boolean;
  canQueue: boolean;
  onQueue(): void;
  onSteer(): void;
}) {
  const reasonId = useId();
  if (!readiness.offered) return <>{sendButton}</>;
  const turn = turnSequence === undefined ? "its current turn" : `the turn for #${turnSequence}`;
  return <div className="composer-send-split inline-flex items-stretch" role="group" aria-label="Send options">
    {sendButton}
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="button-primary composer-send-menu -ml-px"
          aria-label={`More send options. ${handle} is working`} title="More send options">
          <ChevronDown aria-hidden="true" className="h-3.5 w-3.5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" side="top" className="max-w-xs">
        <DropdownMenuItem disabled={!canQueue} onSelect={onQueue} aria-keyshortcuts="Enter">
          <span className="flex-1">Queue message</span><kbd className="text-[10px] text-[var(--muted)]">↵</kbd>
        </DropdownMenuItem>
        <DropdownMenuItem disabled={!readiness.ready} onSelect={onSteer} aria-keyshortcuts={STEER_SHORTCUT_KEYS}
          aria-describedby={reasonId}>
          <span className="flex-1">Steer {handle} now</span><kbd className="text-[10px] text-[var(--muted)]">{steerShortcutLabel(mac)}</kbd>
        </DropdownMenuItem>
        <p id={reasonId} className="px-2 pt-1 pb-1.5 text-[11px] text-[var(--muted)]">
          {readiness.ready ? `Adds guidance to ${turn}. Mentions in the text won’t notify anyone.` : steeringBlockMessage(readiness.reason, handle)}
        </p>
      </DropdownMenuContent>
    </DropdownMenu>
  </div>;
}

function readStored<T>(key: string, parse: (raw: string | null) => T | undefined): T | undefined {
  try { return parse(localStorage.getItem(key)); } catch { return undefined; }
}

function writeStored(key: string, value: unknown): void {
  try {
    if (value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch { /* storage unavailable: in-memory state still prevents automatic replay */ }
}

export interface MessageDeliveryContext {
  viewerId?: string;
  conversationId: string;
  participants: readonly Participant[];
  agents?: readonly AgentActivityState[];
  steering?: SteeringControl;
  pending?: PendingMessageControl;
  /** False when the viewer-specific projection could not be read; edit drafts then make no delivery claim. */
  projectionReady: boolean;
  /** Apply a mutation response and refetch the authorized projection. */
  onMessage(message?: ConversationMessage): void;
}

/** Inline delivery state and author actions for one message; main conversations and threads share this path. */
export function MessageDeliveryControls({ message, context }: { message: DeliveredMessage; context: MessageDeliveryContext }) {
  const { viewerId, conversationId } = context;
  const view = pendingMessageView(message, viewerId);
  const editKey = viewerId ? editDraftKey(conversationId, message.id, viewerId) : "";
  const steerKey = editKey ? `${editKey}.steering` : "";
  const [edit, setEditState] = useState<PendingEditDraft | undefined>(() => editKey ? readStored(editKey, parseEditDraft) : undefined);
  const [attempt, setAttemptState] = useState<SteeringAttempt | undefined>(() => steerKey ? readStored(steerKey, (raw) => parseSteeringAttempt(raw, conversationId)) : undefined);
  const [failure, setFailure] = useState<{ action: "edit" | "cancel"; failure: EditFailure }>();
  const [feedback, setFeedback] = useState<SteeringFeedback>();
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [busy, setBusy] = useState<"save" | "cancel" | "steer" | "lookup">();
  const busyRef = useRef(false);
  const editorId = useId();
  const setEdit = (next: PendingEditDraft | undefined) => { if (editKey) writeStored(editKey, next); setEditState(next); };
  const setAttempt = (next: SteeringAttempt | undefined) => { if (steerKey) writeStored(steerKey, next); setAttemptState(next); };
  const delivery = message.delivery;
  const steerTarget = view.kind === "queued" && view.actions ? view.steerTarget : undefined;
  const targetAgent = context.agents?.find((agent) => agent.identityId === steerTarget);
  const targetWorking = Boolean(context.steering && steerTarget && isWorkingAgent(targetAgent));
  const eligibility = useSteeringEligibility(targetWorking ? context.steering : undefined, conversationId, viewerId, steerTarget, targetAgent?.activity?.triggerSequence);
  const handle = `@${participantHandle(context.participants.find((participant) => participant.id === (steerTarget ?? attempt?.participantId ?? delivery?.receipt?.participantId)), steerTarget ?? "agent")}`;

  // Delivery won while an edit draft was open: keep the text and say so plainly.
  const stillPending = view.kind === "queued" && view.actions;
  const stateUnknown = Boolean(edit && !edit.outcome && !context.projectionReady);
  const draftOutcome: EditFailure | undefined = edit?.outcome ?? (edit && !stillPending && context.projectionReady
    ? (delivery?.state === "canceled" ? "canceled" : "delivered") : undefined);
  const editChanged = Boolean(edit && delivery && stillPending && edit.baseRevision !== delivery.revision);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const editButtonRef = useRef<HTMLButtonElement>(null);
  const focusAfterEdit = useRef<"editor" | "button">(undefined);
  useEffect(() => {
    const target = focusAfterEdit.current === "editor" ? editorRef.current : focusAfterEdit.current === "button" ? editButtonRef.current : undefined;
    if (!target) return;
    focusAfterEdit.current = undefined;
    target.focus();
  }, [edit === undefined]);

  if (view.kind === "none" && !edit && !attempt) return null;

  const run = async (kind: NonNullable<typeof busy>, task: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(kind);
    try { await task(); } finally { busyRef.current = false; setBusy(undefined); }
  };

  const save = () => run("save", async () => {
    if (!edit || !delivery || !context.pending || draftOutcome || editChanged || stateUnknown) return;
    setFailure(undefined);
    try {
      const updated = await context.pending.editPendingMessage(conversationId, message.id, { expectedRevision: edit.baseRevision, body: edit.body });
      focusAfterEdit.current = "button";
      setEdit(undefined);
      context.onMessage(updated);
    } catch (error) {
      const next = pendingMutationFailure(mutationErrorOf(error));
      // A retried CAS after a lost success reports a conflict; the refetch below reveals it.
      if (next === "delivered" || next === "canceled") setEdit({ ...edit, outcome: next });
      setFailure({ action: "edit", failure: next });
      context.onMessage();
    }
  });

  const cancel = () => run("cancel", async () => {
    if (!delivery || !context.pending) return;
    setFailure(undefined);
    try {
      const updated = await context.pending.cancelPendingMessage(conversationId, message.id, delivery.revision);
      setConfirmingCancel(false);
      context.onMessage(updated);
    } catch (error) {
      setFailure({ action: "cancel", failure: pendingMutationFailure(mutationErrorOf(error)) });
      setConfirmingCancel(false);
      context.onMessage();
    }
  });

  const steerReadiness: SteeringBlock | { targetToken: string } = !targetWorking || !steerTarget ? "not_working"
    : view.kind === "queued" && view.actions && view.steerBlock ? view.steerBlock
      : edit ? "unsaved_edit"
        : attempt && !attempt.receipt ? "unresolved"
          : eligibilityBlock(steerTarget, conversationId, eligibility.state);

  const steer = () => run("steer", async () => {
    if (typeof steerReadiness === "string" || !steerTarget || !delivery || !context.steering) return;
    const outcome = await performSteering(context.steering, {
      conversationId, participantId: steerTarget, reviewedToken: steerReadiness.targetToken, body: message.body,
      pendingMessage: { messageId: message.id, expectedRevision: delivery.revision },
      refreshEligibility: eligibility.refresh, persist: setAttempt,
    });
    setFeedback(steeringFeedback(outcome, handle));
    if (outcome.kind === "blocked") void eligibility.invalidate();
    context.onMessage();
  });

  const lookupRequestId = attempt?.requestId ?? (view.kind === "steering" && view.canLookup ? view.receipt?.requestId : undefined);
  const lookup = () => run("lookup", async () => {
    if (!lookupRequestId || !context.steering) return;
    const result = await lookupSteering(context.steering, conversationId, lookupRequestId);
    if (result.kind === "receipt") {
      const unresolved = result.receipt.state === "pending" || result.receipt.state === "uncertain";
      setAttempt(unresolved && attempt ? { ...attempt, receipt: result.receipt } : undefined);
      setFeedback(receiptFeedback(result.receipt, handle));
      context.onMessage();
    } else setFeedback(lookupFeedback(result.kind));
  });

  const badge = view.kind === "canceled" ? { label: "Canceled", tone: "muted" as const }
    : view.kind === "queued" ? { label: "Queued", tone: "muted" as const }
      : view.kind === "steering" && view.receipt ? receiptLabel(view.receipt)
        : view.kind === "steering" ? { label: "Steering", tone: "muted" as const } : undefined;
  const badgeTone = badge?.tone === "danger" ? "text-[var(--danger)] border-[var(--danger)]/40"
    : badge?.tone === "warning" ? "text-[var(--warning)] border-[var(--warning)]/40"
      : badge?.tone === "accent" ? "text-[var(--accent)] border-[var(--accent)]/40" : "text-[var(--muted)] border-[var(--border)]";
  const editTooLarge = edit ? messageByteLength(edit.body) > MAX_MESSAGE_BYTES : false;
  const actionsAvailable = view.kind === "queued" && view.actions && Boolean(context.pending) && !edit;

  return <div className="mt-1.5 text-xs" data-delivery-controls>
    <div className="flex flex-wrap items-center gap-2">
      {badge ? <span className={`rounded border px-1.5 py-0.5 text-[11px] ${badgeTone}`}
        title={view.kind === "steering" && view.receipt ? receiptLabel(view.receipt).detail : undefined}>{badge.label}</span> : null}
      {view.kind === "queued" && !view.actions && view.note === "skill_immutable"
        ? <span className="text-[11px] text-[var(--muted)]">Skill requests can’t be edited or steered yet.</span> : null}
      {actionsAvailable ? <>
        <button ref={editButtonRef} type="button" className="button-secondary" disabled={Boolean(busy)}
          aria-label={`Edit queued message ${message.sequence}`}
          onClick={() => { setFailure(undefined); focusAfterEdit.current = "editor"; setEdit({ baseRevision: delivery!.revision, body: message.body }); }}>Edit</button>
        {confirmingCancel ? <>
          <span className="text-[11px]">Cancel this queued message?</span>
          <button type="button" className="button-secondary" data-tone="danger" disabled={Boolean(busy)} onClick={cancel}>
            {busy === "cancel" ? "Canceling…" : "Cancel message"}</button>
          <button type="button" className="button-secondary" disabled={Boolean(busy)} onClick={() => setConfirmingCancel(false)}>Keep</button>
        </> : <button type="button" className="button-secondary" disabled={Boolean(busy)}
          aria-label={`Cancel queued message ${message.sequence}`} onClick={() => setConfirmingCancel(true)}>Cancel</button>}
        {targetWorking ? <button type="button" className="button-secondary" disabled={Boolean(busy) || typeof steerReadiness === "string"}
          aria-label={`Steer ${handle} now with message ${message.sequence}`}
          title={typeof steerReadiness === "string" ? steeringBlockMessage(steerReadiness, handle) : `Adds this message to ${handle}’s current turn`}
          onClick={steer}>{busy === "steer" ? "Steering…" : "Steer now"}</button> : null}
      </> : null}
      {lookupRequestId && context.steering && !feedback?.lookup ? <button type="button" className="button-secondary" disabled={Boolean(busy)} onClick={lookup}>Check status</button> : null}
    </div>
    {targetWorking && typeof steerReadiness === "string" && steerReadiness !== "checking" && actionsAvailable
      ? <p className="mt-1 text-[11px] text-[var(--muted)]">{steeringBlockMessage(steerReadiness, handle)}</p> : null}
    {edit ? <div className="mt-2">
      <label htmlFor={editorId} className="sr-only">Edit queued message {message.sequence}</label>
      <textarea ref={editorRef} id={editorId} value={edit.body} rows={3} readOnly={busy === "save"}
        className="block w-full resize-y rounded border border-[var(--border)] bg-[var(--bg)] px-2 py-1.5 text-sm"
        onChange={(event) => setEdit({ ...edit, body: event.target.value })} />
      {stateUnknown ? <p role="status" className="mt-1 text-[11px] text-[var(--warning)]">Couldn’t confirm whether this message is still queued. Your edited text is kept.</p>
        : draftOutcome ? <p role="status" className="mt-1 text-[11px] text-[var(--warning)]">{editFailureMessage(draftOutcome, "edit")}</p>
        : editChanged ? <p role="status" className="mt-1 text-[11px] text-[var(--warning)]">{editFailureMessage("changed", "edit")}</p> : null}
      {message.attachments?.length || message.authoredSkill ? <p className="mt-1 text-[11px] text-[var(--muted)]">Images and recipients stay unchanged.</p> : null}
      <div className="mt-1.5 flex flex-wrap gap-2">
        {!draftOutcome ? <button type="button" className="button-primary" disabled={Boolean(busy) || editChanged || stateUnknown || editTooLarge || !edit.body.trim() || edit.body === message.body}
          onClick={save}>{busy === "save" ? "Saving…" : "Save edit"}</button> : null}
        {editChanged && !draftOutcome ? <button type="button" className="button-secondary"
          onClick={() => { setFailure(undefined); setEdit({ ...edit, baseRevision: delivery!.revision }); }}>Edit latest version</button> : null}
        <button type="button" className="button-secondary" onClick={() => { void navigator.clipboard?.writeText(edit.body).catch(() => undefined); }}>Copy text</button>
        <button type="button" className="button-secondary" disabled={busy === "save"} onClick={() => {
          focusAfterEdit.current = "button"; setEdit(undefined); setFailure(undefined);
        }}>Discard edit</button>
      </div>
    </div> : null}
    {failure && !(failure.action === "edit" && (draftOutcome || editChanged))
      ? <p role="alert" className="mt-1 text-[11px] text-[var(--danger)]">{editFailureMessage(failure.failure, failure.action)}</p> : null}
    {feedback ? <div className="mt-1"><SteeringFeedbackNotice feedback={feedback} busy={busy === "lookup"}
      onLookup={lookupRequestId ? lookup : undefined} onDismiss={() => setFeedback(undefined)}
      onForget={attempt && !attempt.receipt ? () => { setAttempt(undefined); setFeedback(undefined); } : undefined} /></div> : null}
  </div>;
}
