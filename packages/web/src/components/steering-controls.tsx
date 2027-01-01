import {optionalLocalStorage as localStorage} from "../lib/browser-storage";
import type { ConversationMessage, Participant } from "@minu/channels-core/types";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, LoaderCircle } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { MAX_MESSAGE_BYTES, messageByteLength } from "../lib/composer";
import { participantHandle } from "../lib/participants";
import { hostedPage } from "../lib/hosted-scope";
import { hostedQueueStatus } from "../lib/participant-status";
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
  queuedSteerMessage,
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
import type { MessageRowSlots } from "./conversation-timeline";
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

/** Shared translation of a steering result into honest, non-retrying feedback. Acceptance is quiet: the message status shows it. */
export function steeringFeedback(outcome: SteeringOutcome, handle: string): SteeringFeedback | undefined {
  switch (outcome.kind) {
    case "blocked": return { tone: "status", text: steeringBlockMessage(outcome.reason, handle) };
    case "rejected": return { tone: "alert", text: outcome.message, detail: "Your text was kept." };
    case "unknown": return { tone: "warning", text: `Couldn’t confirm whether steering reached ${handle}.`, detail: "It won’t be resent. Check its status before trying again.", lookup: true };
    case "receipt": return receiptFeedback(outcome.receipt);
  }
}

export function receiptFeedback(receipt: SteeringReceipt): SteeringFeedback | undefined {
  if (receipt.state === "accepted") return undefined;
  const { label, detail } = receiptLabel(receipt);
  return {
    tone: receipt.state === "not_delivered" ? "alert" : receipt.state === "uncertain" ? "warning" : "status",
    text: `${label}.`,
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
export function SendSplitControl({ sendButton, readiness, handle, mac, canQueue, onQueue, onSteer }: {
  sendButton: ReactNode;
  readiness: SteeringReadiness;
  handle: string;
  mac: boolean;
  canQueue: boolean;
  onQueue(): void;
  onSteer(): void;
}) {
  const reasonId = useId();
  if (!readiness.offered) return <>{sendButton}</>;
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
          aria-describedby={readiness.ready ? undefined : reasonId}>
          <span className="flex-1">Steer {handle} now</span><kbd className="text-[10px] text-[var(--muted)]">{steerShortcutLabel(mac)}</kbd>
        </DropdownMenuItem>
        {/* Only an unavailable Steer needs words; the healthy menu is just its two actions. */}
        {readiness.ready ? null : <p id={reasonId} className="px-2 pt-1 pb-1.5 text-[11px] text-[var(--muted)]">
          {steeringBlockMessage(readiness.reason, handle)}
        </p>}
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
  /** Converts the viewer's own queued message from its delivery status, and looks up earlier attempts. */
  steering?: SteeringControl;
  agents?: readonly AgentActivityState[];
  pending?: PendingMessageControl;
  /** False when the viewer-specific projection could not be read; edit drafts then make no delivery claim. */
  projectionReady: boolean;
  /** Latest request to open a message's inline editor, e.g. Up from an empty composer. */
  editRequest?: { messageId: string; nonce: number; returnFocus?: HTMLElement };
  /** Apply a mutation response and refetch the authorized projection. */
  onMessage(message?: ConversationMessage): void;
}

const statusTone = { muted: "text-[var(--muted)]", accent: "text-[var(--accent)]", warning: "text-[var(--warning)]", danger: "text-[var(--danger)]" } as const;

/** Delivery state and author actions for one message; main conversations and threads share this path. */
export function MessageDeliveryControls({ message, context, row }: { message: DeliveredMessage; context: MessageDeliveryContext; row: MessageRowSlots }) {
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
  const steerReasonId = useId();
  const [deliveryOpen, setDeliveryOpen] = useState(false);
  const setEdit = (next: PendingEditDraft | undefined) => { if (editKey) writeStored(editKey, next); setEditState(next); };
  const setAttempt = (next: SteeringAttempt | undefined) => { if (steerKey) writeStored(steerKey, next); setAttemptState(next); };
  const delivery = message.delivery;
  const steerTarget = view.kind === "queued" && view.actions ? view.steerTarget : undefined;
  const targetParticipant = context.participants.find((participant) => participant.id === steerTarget);
  const targetAgent = context.agents?.find((agent) => agent.identityId === steerTarget);
  const targetWorking = isWorkingAgent(targetAgent);
  // Eligibility is only read while the delivery popup is open; queued rows never poll.
  const eligibility = useSteeringEligibility(deliveryOpen && targetWorking ? context.steering : undefined, conversationId, viewerId, steerTarget, targetAgent?.activity?.triggerSequence);
  const steeredId = steerTarget ?? attempt?.participantId ?? delivery?.receipt?.participantId;
  const handle = `@${participantHandle(context.participants.find((participant) => participant.id === steeredId), steeredId ?? "agent")}`;

  // Delivery won while an edit draft was open: keep the text and say so plainly.
  const stillPending = view.kind === "queued" && view.actions;
  const stateUnknown = Boolean(edit && !edit.outcome && !context.projectionReady);
  const draftOutcome: EditFailure | undefined = edit?.outcome ?? (edit && !stillPending && context.projectionReady
    ? (delivery?.state === "canceled" ? "canceled" : "delivered") : undefined);
  const editChanged = Boolean(edit && delivery && stillPending && edit.baseRevision !== delivery.revision);
  const actionsAvailable = stillPending && Boolean(context.pending);
  // Only the author's own editable queued message for one enabled agent gets the interactive status.
  const offerDelivery = actionsAvailable && Boolean(context.steering && steerTarget)
    && targetParticipant?.type === "agent" && targetParticipant.status !== "disabled";
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  /** Where focus goes when editing ends: the composer that asked, else the row's actions menu. */
  const returnFocus = useRef<HTMLElement | undefined>(undefined);
  const pendingFocus = useRef<"editor" | "keep" | "return">(undefined);
  const [focusTick, setFocusTick] = useState(0);
  const moveFocus = (target: NonNullable<typeof pendingFocus.current>) => { pendingFocus.current = target; setFocusTick((tick) => tick + 1); };
  useEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    pendingFocus.current = undefined;
    if (target === "editor" && editorRef.current) {
      const editor = editorRef.current;
      editor.focus();
      editor.setSelectionRange(editor.value.length, editor.value.length);
    } else if (target === "keep") keepRef.current?.focus();
    else {
      const origin = returnFocus.current;
      returnFocus.current = undefined;
      (origin?.isConnected ? origin : row.actionsTrigger.current)?.focus();
    }
  }, [focusTick]);

  // A converted message loses its Queued button; keep focus on the row rather than the page.
  const offeredBefore = useRef(offerDelivery);
  useEffect(() => {
    if (!offerDelivery) setDeliveryOpen(false);
    if (offeredBefore.current && !offerDelivery && (!document.activeElement || document.activeElement === document.body)) row.actionsTrigger.current?.focus();
    offeredBefore.current = offerDelivery;
  }, [offerDelivery]);

  const startEdit = (origin?: HTMLElement, focus = true) => {
    returnFocus.current = origin;
    if (!edit) {
      setFailure(undefined);
      setConfirmingCancel(false);
      setEdit({ baseRevision: delivery!.revision, body: message.body });
    }
    if (focus) moveFocus("editor");
  };
  const endEdit = () => { setEdit(undefined); setFailure(undefined); moveFocus("return"); };

  // Up from an empty composer: only requests made after this row mounted, never a replay.
  const handledRequest = useRef(context.editRequest?.nonce);
  useEffect(() => {
    const request = context.editRequest;
    if (!request || request.nonce === handledRequest.current) return;
    handledRequest.current = request.nonce;
    if (request.messageId === message.id && actionsAvailable) startEdit(request.returnFocus);
  }, [context.editRequest?.nonce]);

  // Feedback outlives the status it came from: a rejected conversion may leave a delivered message.
  const hosted = hostedPage();
  const queue = hosted ? hostedQueueStatus(message, context.participants, context.agents) : undefined;
  if (view.kind === "none" && !queue && !edit && !attempt && !feedback && !busy) return row.render({});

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
      endEdit();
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
      moveFocus("return");
      context.onMessage(updated);
    } catch (error) {
      setFailure({ action: "cancel", failure: pendingMutationFailure(mutationErrorOf(error)) });
      setConfirmingCancel(false);
      moveFocus("return");
      context.onMessage();
    }
  });

  const steerReadiness: SteeringBlock | { targetToken: string } = !steerTarget ? "multiple_targets"
    : view.kind === "queued" && view.actions && view.steerBlock ? view.steerBlock
      : context.agents === undefined ? "check_failed"
        : !targetWorking ? "not_working"
          : edit ? "unsaved_edit"
            : attempt && !attempt.receipt ? "unresolved"
              : eligibilityBlock(steerTarget, conversationId, eligibility.state);

  // Converts this existing queued record at its reviewed revision; stale targets or revisions leave it queued.
  const steer = () => run("steer", async () => {
    if (typeof steerReadiness === "string" || !steerTarget || !delivery || !context.steering) return;
    const control = context.steering;
    const outcome = await performSteering(control, {
      conversationId, participantId: steerTarget, reviewedToken: steerReadiness.targetToken, body: message.body,
      pendingMessage: { messageId: message.id, expectedRevision: delivery.revision },
      refreshEligibility: () => control.steeringEligibility(conversationId, steerTarget), persist: setAttempt,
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
      setFeedback(receiptFeedback(result.receipt));
      context.onMessage();
    } else setFeedback(lookupFeedback(result.kind));
  });

  const badge = view.kind === "canceled" ? { label: "Canceled", tone: "muted" as const, detail: undefined }
    : queue === "uncertain" ? { label: "Result unconfirmed", tone: "muted" as const, detail: "The device may have started this work. Check its result before retrying." }
    : queue === "waiting" ? { label: "Waiting for agent", tone: "muted" as const, detail: "Message saved. An addressed agent is offline." }
    : view.kind === "queued" && (!hosted || queue === "queued")
      ? { label: hosted ? "Queued for agent" : "Queued", tone: "muted" as const, detail: hosted ? "Waiting for an agent to pick up this message" : "Waiting to be delivered" }
      : view.kind === "steering" && view.receipt ? receiptLabel(view.receipt)
        : view.kind === "steering" ? { label: "Steering", tone: "muted" as const, detail: undefined } : undefined;
  const editTooLarge = edit ? messageByteLength(edit.body) > MAX_MESSAGE_BYTES : false;
  // Editing in place hides the original only while the draft can still be saved over it.
  const inPlace = Boolean(edit && !draftOutcome && !editChanged && !stateUnknown);
  const editorKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Escape" || event.nativeEvent.isComposing || busy === "save") return;
    // Text kept after a lost race is only discarded explicitly.
    if (draftOutcome || stateUnknown) return;
    event.preventDefault();
    endEdit();
  };

  const editor = edit ? <div data-message-editor>
    <label htmlFor={editorId} className="sr-only">Edit queued message {message.sequence}</label>
    <textarea ref={editorRef} id={editorId} value={edit.body} rows={3} readOnly={busy === "save"}
      aria-keyshortcuts="Escape"
      className="block w-full resize-y rounded border border-[var(--border)] bg-[var(--bg)] px-2 py-1.5 text-sm"
      onKeyDown={editorKeyDown}
      onChange={(event) => setEdit({ ...edit, body: event.target.value })} />
    {stateUnknown ? <p role="status" className="mt-1 text-[11px] text-[var(--warning)]">Couldn’t confirm whether this message is still queued. Your edited text is kept.</p>
      : draftOutcome ? <p role="status" className="mt-1 text-[11px] text-[var(--warning)]">{editFailureMessage(draftOutcome, "edit")}</p>
      : editChanged ? <p role="status" className="mt-1 text-[11px] text-[var(--warning)]">{editFailureMessage("changed", "edit")}</p> : null}
    {message.attachments?.length || message.authoredSkill ? <p className="mt-1 text-[11px] text-[var(--muted)]">Images and recipients stay unchanged.</p> : null}
    <div className="mt-1.5 flex flex-wrap gap-2">
      {!draftOutcome ? <button type="button" className="button-primary" disabled={Boolean(busy) || editChanged || stateUnknown || editTooLarge || !edit.body.trim() || edit.body === message.body}
        onClick={save}>{busy === "save" ? "Saving…" : "Save"}</button> : null}
      {editChanged && !draftOutcome ? <button type="button" className="button-secondary"
        onClick={() => { setFailure(undefined); setEdit({ ...edit, baseRevision: delivery!.revision }); }}>Edit latest version</button> : null}
      {draftOutcome || stateUnknown ? <>
        <button type="button" className="button-secondary" onClick={() => { void navigator.clipboard?.writeText(edit.body).catch(() => undefined); }}>Copy text</button>
        <button type="button" className="button-secondary" disabled={busy === "save"} onClick={endEdit}>Discard edit</button>
      </> : <button type="button" className="button-secondary" disabled={busy === "save"} aria-label="Cancel editing" onClick={endEdit}>Cancel</button>}
    </div>
  </div> : undefined;

  const footer = <>
    {view.kind === "queued" && !view.actions && view.note === "skill_immutable"
      ? <p className="mt-1 text-[11px] text-[var(--muted)]">Skill requests can’t be edited yet.</p> : null}
    {busy === "steer" ? <p role="status" className="mt-1 text-[11px] text-[var(--muted)]">Steering {handle}…</p> : null}
    {confirmingCancel && actionsAvailable ? <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
      <span className="text-[11px]">Cancel this queued message?</span>
      <button type="button" className="button-secondary" data-tone="danger" disabled={Boolean(busy)} onClick={cancel}>
        {busy === "cancel" ? "Canceling…" : "Cancel message"}</button>
      <button ref={keepRef} type="button" className="button-secondary" disabled={Boolean(busy)}
        onClick={() => { setConfirmingCancel(false); moveFocus("return"); }}>Keep</button>
    </div> : null}
    {lookupRequestId && context.steering && !feedback?.lookup ? <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
      <button type="button" className="button-secondary" disabled={Boolean(busy)} onClick={lookup}>Check status</button>
    </div> : null}
    {failure && !(failure.action === "edit" && (draftOutcome || editChanged))
      ? <p role="alert" className="mt-1 text-[11px] text-[var(--danger)]">{editFailureMessage(failure.failure, failure.action)}</p> : null}
    {feedback ? <div className="mt-1 text-xs"><SteeringFeedbackNotice feedback={feedback} busy={busy === "lookup"}
      onLookup={lookupRequestId ? lookup : undefined} onDismiss={() => setFeedback(undefined)}
      onForget={attempt && !attempt.receipt ? () => { setAttempt(undefined); setFeedback(undefined); } : undefined} /></div> : null}
    {edit && !inPlace ? <div className="mt-2">{editor}</div> : null}
  </>;

  const steerReady = typeof steerReadiness !== "string";
  const status = offerDelivery && badge ? <DropdownMenu open={deliveryOpen} onOpenChange={setDeliveryOpen}>
    <DropdownMenuTrigger asChild>
      <button type="button" data-delivery-status
        className="inline-flex items-center gap-0.5 rounded px-1 text-[11px] text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
        aria-label={`${badge.label}: delivery options for message ${message.sequence}`} title={badge.detail}>
        {badge.label}<ChevronDown aria-hidden="true" className="h-3 w-3" />
      </button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" className="max-w-xs !min-w-0">
      <DropdownMenuItem disabled={Boolean(busy) || !steerReady} aria-describedby={steerReady ? undefined : steerReasonId} onSelect={steer}>
        Steer {handle}
      </DropdownMenuItem>
      {steerReady ? null : <p id={steerReasonId} className="px-2 pt-1 pb-1.5 text-[11px] text-[var(--muted)]">
        {queuedSteerMessage(steerReadiness, handle)}
      </p>}
    </DropdownMenuContent>
  </DropdownMenu>
    // A steering result is announced politely by its own status; there is no separate success notice.
    : badge ? <span data-delivery-status role={view.kind === "steering" ? "status" : undefined} aria-atomic={view.kind === "steering" ? true : undefined}
      className={`text-[11px] ${statusTone[badge.tone]}`} title={badge.detail}>{badge.label}</span> : undefined;

  return row.render({
    status,
    menuItems: actionsAvailable ? <>
      <DropdownMenuItem disabled={Boolean(busy)} onSelect={() => { row.keepFocusAfterMenu(() => moveFocus("editor")); startEdit(undefined, false); }}>Edit message</DropdownMenuItem>
      <DropdownMenuItem tone="danger" disabled={Boolean(busy)} onSelect={() => {
        row.keepFocusAfterMenu(() => moveFocus("keep")); setFailure(undefined); setConfirmingCancel(true);
      }}>Cancel message</DropdownMenuItem>
    </> : undefined,
    editor: inPlace ? editor : undefined,
    footer,
  });
}
