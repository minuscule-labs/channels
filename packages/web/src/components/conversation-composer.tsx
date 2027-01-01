import {useImageContent} from "../lib/image-content";
import {hostedPage} from "../lib/hosted-scope";
import {optionalLocalStorage as localStorage} from "../lib/browser-storage";
import type { LocalAgentProfileSummary, LocalConversationAgent } from "@minu/channels-control/contracts";
import { agentProfileLabel } from "../lib/agent-profile";
import type { ConversationMessage, Participant } from "@minu/channels-core/types";
import { hasChannelMentionCollision, mentionHandles } from "@minu/channels-core/mentions";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ImagePlus, LoaderCircle, RotateCcw, Send, X } from "lucide-react";
import * as Popover from "@radix-ui/react-popover";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { localControl } from "../lib/api";
import {
  createMessageSubmission,
  draftStorageKey,
  MAX_MESSAGE_BYTES,
  mentionQueryAt,
  messageByteLength,
  replaceMention,
  submissionMatchesDraft,
  type MessageSubmission,
} from "../lib/composer";
import { useImageDraft } from "../lib/image-draft";
import { mergeMessages } from "../lib/messages";
import { queryKeys } from "../lib/query-keys";
import { messageRecipients, readRecipient, readRecipientOverride, recipientStorageKey, writeRecipient, writeRecipientOverride } from "../lib/recipient-selection";
import { ErrorNotice } from "./ui/error-notice";
import { SkillPicker } from "./skill-picker";
import { createSkillRequest, inspectSkillRequest, publishSkillRequest, readSkillChoice, readSkillRequest, skillAvailability, skillPickerEntries, skillsCommand, submitSkillRequest, type SkillChoice, type SkillRequest } from "../lib/skills";
import { participantHandle } from "../lib/participants";
import { hostedDraftAgentNotice } from "../lib/participant-status";
import { isMacPlatform } from "../lib/search";
import { attemptUnresolved, composerEnterAction, composerSteering, opensPendingEdit, parseSteeringAttempt, steerShortcutLabel, steeringBlockMessage, workingTarget, type SteeringAttempt } from "../lib/steering";
import { lookupSteering, performSteering, type SteeringControl } from "../lib/steering-control";
import { lookupFeedback, receiptFeedback, SendSplitControl, SteeringFeedbackNotice, steeringFeedback, useSteeringEligibility, type SteeringFeedback } from "./steering-controls";

function DraftImagePreview({conversationId,id,preview,filename}:{conversationId:string;id?:string;preview?:string;filename:string}){
  const {src:content}=useImageContent(conversationId,id);
  return preview||content ? <img src={preview??content} alt={filename} className="h-20 w-20 rounded border border-[var(--border)] object-cover" /> : <span className="text-xs">{filename}</span>;
}

interface MentionSuggestion {
  id: string;
  handle: string;
  label: string;
  profile?: string;
}

function readDraft(workspaceId: string, conversationId: string, authorIdentityId: string): string {
  if (!authorIdentityId) return "";
  return localStorage.getItem(draftStorageKey(workspaceId, conversationId, authorIdentityId)) ?? "";
}

export function ConversationComposer({
  participants,
  conversationName,
  workspaceId,
  conversationId,
  currentHumanIdentityId,
  identityStatus,
  agents,
  agentProfiles,
  activity,
  readOnlyReason,
  thread = false,
  defaultRecipientId,
  steering,
  onEditLatestPending,
}: {
  participants: Participant[];
  conversationName: string;
  workspaceId: string;
  conversationId: string;
  currentHumanIdentityId?: string;
  identityStatus: "loading" | "ready" | "unavailable";
  agentProfiles?: ReadonlyMap<string, LocalAgentProfileSummary>;
  agents?: readonly LocalConversationAgent[];

  activity?: ReactNode;
  readOnlyReason?: string;
  thread?: boolean;
  defaultRecipientId?: string;
  /** Present only when real durable steering routes are verified by the control server. */
  steering?: SteeringControl;
  /** Up in an empty composer edits the author's latest pending message; false when there is none. */
  onEditLatestPending?(composer: HTMLTextAreaElement): boolean;
}) {
  const queryClient = useQueryClient();
  const mac = useMemo(() => isMacPlatform(), []);
  const mentionListId = `${conversationId}-mention-suggestions`;
  const skillListId = `${conversationId}-skill-suggestions`;
  const currentHuman = participants.find((participant) =>
    participant.id === currentHumanIdentityId
    && participant.type === "human"
    && participant.status !== "disabled");
  const activeAuthorId = currentHuman?.id ?? "";
  const authorReady = Boolean(currentHuman);
  const [body, setBody] = useState(() => readDraft(workspaceId, conversationId, activeAuthorId));
  const [cursor, setCursor] = useState(body.length);
  const [selectedSuggestion, setSelectedSuggestion] = useState(0);
  const [dismissedMention, setDismissedMention] = useState<string>();
  const storageKey = draftStorageKey(workspaceId, conversationId, activeAuthorId);
  const skillKey = `${storageKey}.skill`;
  const skillRequestKey = `${storageKey}.skill-request`;
  const [skill, setSkill] = useState(() => readSkillChoice(localStorage.getItem(skillKey)));
  const [skillRequest, setSkillRequest] = useState(() => readSkillRequest(localStorage.getItem(skillRequestKey), activeAuthorId));
  const [pickerOpen, setPickerOpen] = useState(() => Boolean(skillsCommand(body)));
  const [selectedSkillSuggestion, setSelectedSkillSuggestion] = useState(0);
  const [skillError, setSkillError] = useState<string>();
  const skillBusy = useRef(false);
  const currentSkillKey = useRef(skillRequestKey);
  currentSkillKey.current = skillRequestKey;
  useEffect(() => {
    currentSkillKey.current = skillRequestKey;
    return () => { currentSkillKey.current = ""; };
  }, [skillRequestKey]);
  useEffect(() => {
    setSkill(readSkillChoice(localStorage.getItem(skillKey)));
    setSkillRequest(readSkillRequest(localStorage.getItem(skillRequestKey), activeAuthorId));
    setSkillError(undefined);
  }, [skillKey, skillRequestKey, activeAuthorId]);
  const imageDraft = useImageDraft(`${storageKey}.images`, conversationId, activeAuthorId);
  const [failedSubmission, setFailedSubmission] = useState<MessageSubmission | undefined>(() => {
    try {
      const value = JSON.parse(localStorage.getItem(`${storageKey}.submission`) ?? "null");
      return value && typeof value.idempotencyKey === "string" && value.input
        && typeof value.input.body === "string" && typeof value.input.participantId === "string"
        && Array.isArray(value.input.to)
        && (value.input.attachmentIds === undefined || (Array.isArray(value.input.attachmentIds)
          && value.input.attachmentIds.every((id: unknown) => typeof id === "string"))) ? value : undefined;
    } catch { return undefined; }
  });

  const recipientKey = recipientStorageKey(workspaceId, conversationId, activeAuthorId);
  const [storedRecipient, setStoredRecipient] = useState(() => readRecipient(recipientKey));
  const initialFailure = failedSubmission?.input.participantId === activeAuthorId && failedSubmission.input.body === body ? failedSubmission : undefined;
  const [manualTargets, setManualTargets] = useState<string[] | undefined>(() => initialFailure?.input.to
    ?? readRecipientOverride(`${storageKey}.recipients`, body)
    ?? (skill && skillRequest?.publication?.status !== "observed" && skillRequest?.input.arguments === body ? skillRequest.input.to : undefined));
  const [replyTo, setReplyTo] = useState<string | undefined>(() => initialFailure?.input.replyTo);
  const selectedRecipient = storedRecipient ?? defaultRecipientId ?? "";
  const skillCommand = hostedPage() || skill ? undefined : skillsCommand(body);
  const skillMode = Boolean(skill || skillCommand);
  const recipients = messageRecipients(body, participants, selectedRecipient, manualTargets);
  const targets = recipients.targets;
  const skillDraft = useRef({ actor: activeAuthorId, body, skill, targets });
  skillDraft.current = { actor: activeAuthorId, body, skill, targets };
  const catalog = useQuery({ queryKey: ["skill-catalog", workspaceId, conversationId, activeAuthorId],
    queryFn: () => localControl.getConversationAuthoredSkillCatalog(conversationId),
    enabled: !hostedPage() && authorReady && (pickerOpen || Boolean(skill)), retry: false, gcTime: 0, refetchInterval: 5_000 });
  const capabilities = useQuery({ queryKey: queryKeys.localCapabilities(), queryFn: () => localControl.capabilities(), enabled: authorReady, retry: false });
  const currentCatalog = catalog.isError ? undefined : catalog.data;
  const skillEntries = useMemo(() => skillPickerEntries(currentCatalog, skillCommand?.query ?? ""), [currentCatalog, skillCommand?.query]);
  const selectableSkills = skillEntries.map(entry => entry.skill);
  const activeSkillIndex = Math.min(selectedSkillSuggestion, Math.max(0, selectableSkills.length - 1));
  useEffect(() => setSelectedSkillSuggestion(0), [skillCommand?.query, selectableSkills.length]);
  const skillStatus = skill ? skillAvailability(skill, targets, participants, currentCatalog, agents) : "Unavailable";
  const publicationEnabled = capabilities.data?.features.authoredSkillPublication === true;
  const recipientInvalid = recipients.invalid.length > 0 || targets.some((id) => id !== "@conversation"
    && !participants.some((participant) => participant.id === id && participant.status !== "disabled"));
  const destination = thread ? conversationName : `#${conversationName}`;
  const addressed = !recipientInvalid && authorReady ? targets.map(id => {
    if (id === "@conversation") return hasChannelMentionCollision(participants) ? "@conversation" : "@channel";
    return `@${participantHandle(participants.find(person => person.id === id), id)}`;
  }).join(", ") : "";
  const prompt = thread
    ? `Reply${addressed ? ` to ${addressed}` : ""} in ${destination}`
    : addressed ? `Message ${addressed} in ${destination}` : `Message ${destination}`;
  const sendDestination = recipientInvalid ? "Check the recipients before sending"
    : `${addressed ? `to ${addressed} ` : ""}in ${destination}`;
  const agentNotice = hostedPage() && authorReady && !readOnlyReason && !recipientInvalid && (body.trim() || imageDraft.images.length)
    ? hostedDraftAgentNotice(targets, participants, agents) : undefined;
  const steeringKey = `${storageKey}.steering`;
  const currentSteeringKey = useRef(steeringKey);
  currentSteeringKey.current = steeringKey;
  const [steeringAttempt, setSteeringAttempt] = useState<SteeringAttempt | undefined>(() => parseSteeringAttempt(localStorage.getItem(steeringKey), conversationId));
  const [steeringNotice, setSteeringNotice] = useState<SteeringFeedback>();
  const [steeringBusy, setSteeringBusy] = useState(false);
  const steeringBusyRef = useRef(false);
  useEffect(() => {
    setSteeringAttempt(parseSteeringAttempt(localStorage.getItem(steeringKey), conversationId));
    setSteeringNotice(undefined);
  }, [steeringKey, conversationId]);
  const persistSteeringAttempt = (key: string, attempt: SteeringAttempt | undefined) => {
    if (attempt) localStorage.setItem(key, JSON.stringify(attempt));
    else localStorage.removeItem(key);
    if (currentSteeringKey.current === key) setSteeringAttempt(attempt);
  };
  const steerParticipantId = steering ? workingTarget(targets, participants, agents) : undefined;
  const steerAgent = agents?.find((agent) => agent.identityId === steerParticipantId);
  const eligibility = useSteeringEligibility(steering, conversationId, activeAuthorId || undefined, steerParticipantId, steerAgent?.activity?.triggerSequence);
  const steerHandle = steerParticipantId ? `@${participantHandle(participants.find(({ id }) => id === steerParticipantId), steerParticipantId)}` : "the agent";
  // An unconfirmed steer must be resolved by lookup before the same text can be sent again.
  const steeringBlocksSend = attemptUnresolved(steeringAttempt) && steeringAttempt?.body === body;
  const persistRecipient = (id: string) => {
    if (!activeAuthorId) return;
    writeRecipient(recipientKey, id);
    setStoredRecipient(id);
  };
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [errorDismissed, setErrorDismissed] = useState(false);
  useEffect(() => {
    if (failedSubmission) localStorage.setItem(`${storageKey}.submission`, JSON.stringify(failedSubmission));
    else localStorage.removeItem(`${storageKey}.submission`);
  }, [failedSubmission, storageKey]);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const skillChipRef = useRef<HTMLDivElement>(null);
  const [skillChipWidth, setSkillChipWidth] = useState(0);
  useLayoutEffect(() => {
    const chip = skillChipRef.current;
    if (!chip) { setSkillChipWidth(0); return; }
    const measure = () => setSkillChipWidth(chip.getBoundingClientRect().width);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(chip);
    return () => observer.disconnect();
  }, [skill, authorReady]);
  const composingRef = useRef(false);
  const pendingCursorRef = useRef<number | undefined>(undefined);
  const draftRef = useRef({ authorId: activeAuthorId, body });
  draftRef.current = { authorId: activeAuthorId, body };

  const resize = () => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const styles = window.getComputedStyle(textarea);
    const lineHeight = Number.parseFloat(styles.lineHeight) || 20;
    const verticalPadding = Number.parseFloat(styles.paddingTop) + Number.parseFloat(styles.paddingBottom);
    const maxHeight = Math.max(lineHeight + verticalPadding, Math.min(lineHeight * 16 + verticalPadding, window.innerHeight * 0.4));
    const minHeight = Math.min(lineHeight + verticalPadding, maxHeight);
    textarea.style.height = "auto";
    const height = Math.max(minHeight, Math.min(textarea.scrollHeight, maxHeight));
    textarea.style.height = `${height}px`;
    textarea.style.overflowY = textarea.scrollHeight > maxHeight ? "auto" : "hidden";
  };

  useLayoutEffect(() => {
    resize();
  }, [body]);
  useEffect(() => {
    const observer = new ResizeObserver(resize);
    if (textareaRef.current) observer.observe(textareaRef.current);
    window.addEventListener("resize", resize);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", resize);
    };
  }, []);

  useEffect(() => {
    if (!activeAuthorId) return;
    const key = draftStorageKey(workspaceId, conversationId, activeAuthorId);
    if (body) localStorage.setItem(key, body);
    else localStorage.removeItem(key);
  }, [activeAuthorId, body, conversationId, workspaceId]);

  useLayoutEffect(() => {
    const pendingCursor = pendingCursorRef.current;
    if (pendingCursor === undefined) return;
    pendingCursorRef.current = undefined;
    textareaRef.current?.focus();
    textareaRef.current?.setSelectionRange(pendingCursor, pendingCursor);
  }, [body]);

  const bodyBytes = useMemo(() => messageByteLength(body), [body]);
  const bodyTooLarge = bodyBytes > MAX_MESSAGE_BYTES;
  const showByteCount = bodyBytes >= MAX_MESSAGE_BYTES * 0.8;
  const byteCountTone = bodyTooLarge ? "text-[var(--danger)]"
    : bodyBytes >= MAX_MESSAGE_BYTES * 0.9 ? "text-[var(--warning)]"
      : "text-[var(--muted)]";
  const mentionQuery = skillCommand ? undefined : mentionQueryAt(body, cursor);
  const mentionIdentity = mentionQuery ? `${mentionQuery.start}:${mentionQuery.end}:${mentionQuery.value}` : undefined;
  const suggestions = useMemo<MentionSuggestion[]>(() => {
    if (!mentionQuery || dismissedMention === mentionIdentity) return [];
    return [
      {
        id: "@conversation",
        handle: hasChannelMentionCollision(participants) ? "conversation" : "channel",
        label: "Everyone allowed by wake policy",
      },
      ...participants
        .filter(participant => participant.status !== "disabled" && (!hostedPage() || participant.handle))
        .map((participant) => ({
          id: participant.id,
          handle: participant.handle ?? participant.id,
          label: participant.displayName ?? "",
          ...((participant.type === "agent" || participant.type === "service") && agentProfiles
            ? { profile: agentProfileLabel(agentProfiles.get(participant.id), "mention") } : {}),
        })),
    ].filter(({ handle }) => handle.toLowerCase().startsWith(mentionQuery.value)).slice(0, 6);
  }, [dismissedMention, mentionIdentity, mentionQuery, participants, agentProfiles]);

  useEffect(() => setSelectedSuggestion(0), [mentionIdentity, suggestions.length]);
  const activeSuggestionIndex = Math.min(selectedSuggestion, Math.max(0, suggestions.length - 1));

  const mutation = useMutation({
    mutationFn: (submission: MessageSubmission) => localControl.postConversationMessage(conversationId, submission.input, { idempotencyKey: submission.idempotencyKey }),
    onSuccess: (message, submission) => {
      queryClient.setQueryData<ConversationMessage[]>(
        queryKeys.conversationMessages(conversationId),
        (current) => mergeMessages(current, [message]),
      );
      localStorage.removeItem(draftStorageKey(workspaceId, conversationId, submission.input.participantId));
      setFailedSubmission(undefined);
      imageDraft.clear();
      if (draftRef.current.authorId === submission.input.participantId && draftRef.current.body === submission.input.body) {
        setBody("");
        setCursor(0);
        setManualTargets(undefined);
        writeRecipientOverride(`${storageKey}.recipients`, "");
        setReplyTo(undefined);
      }
    },
    onError: (_error, submission) => {
      setFailedSubmission(submission);
      setErrorDismissed(false);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.localConversationAgents(conversationId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.workspaceConfiguration(workspaceId) });
    },
  });

  const persistSkillRequest = (request: SkillRequest, key: string) => {
    localStorage.setItem(key, JSON.stringify(request));
    if (currentSkillKey.current === key) setSkillRequest(request);
  };
  const requestMatchesDraft = (request: SkillRequest) => {
    const draft = skillDraft.current;
    return draft.actor === request.actorIdentityId && draft.body === request.input.arguments
      && draft.skill?.documentId === request.input.documentId && draft.skill.source === request.input.source && draft.skill.revision === request.input.revision
      && JSON.stringify([...draft.targets].sort()) === JSON.stringify(request.input.to);
  };
  const settleSkill = (request: SkillRequest, key: string) => {
    persistSkillRequest(request, key);
    if (currentSkillKey.current !== key) return;
    setSkillError(undefined);
    if (request.publication?.status === "observed" && requestMatchesDraft(request)) {
      setSkill(undefined);
      localStorage.removeItem(skillKey);
      setBody(""); setCursor(0);
      setManualTargets(undefined);
      writeRecipientOverride(`${storageKey}.recipients`, "");
      localStorage.removeItem(draftStorageKey(workspaceId, conversationId, request.actorIdentityId));
    }
    void queryClient.invalidateQueries({ queryKey: queryKeys.conversationMessages(conversationId) });
  };
  const skillMutation = useMutation({
    mutationFn: ({ request, key, publishOnly = false }: { request: SkillRequest; key: string; publishOnly?: boolean }) => {
      const persist = (value: SkillRequest) => persistSkillRequest(value, key);
      return publishOnly ? publishSkillRequest(localControl, conversationId, request, persist)
        : submitSkillRequest(localControl, conversationId, request, persist);
    },
    onSuccess: (request, variables) => settleSkill(request, variables.key),
    onError: (_error, variables) => { if (currentSkillKey.current === variables.key) setSkillError("Submission unconfirmed"); },
    onSettled: () => { skillBusy.current = false; },
  });
  const inspectSkill = useMutation({
    mutationFn: ({ request }: { request: SkillRequest; key: string }) => inspectSkillRequest(localControl, conversationId, request),
    onSuccess: (request, variables) => settleSkill(request, variables.key),
    onError: (_error, variables) => { if (currentSkillKey.current === variables.key) setSkillError("Receipt unavailable"); },
  });
  const selectSkill = (choice: SkillChoice) => {
    const nextBody = skillCommand?.arguments ?? body;
    setPickerOpen(false);
    setSkill(choice); localStorage.setItem(skillKey, JSON.stringify(choice));
    setBody(nextBody); setCursor(nextBody.length);
    setManualTargets([...targets]); writeRecipientOverride(`${storageKey}.recipients`, nextBody, targets);
    pendingCursorRef.current = nextBody.length;
  };


  const canAttach = Boolean(activeAuthorId) && authorReady && !readOnlyReason && !mutation.isPending && !skillMutation.isPending && !inspectSkill.isPending;
  const removeSkill = () => {
    if (!canAttach) return;
    setSkill(undefined); localStorage.removeItem(skillKey);
    // Removing an attachment must not let argument mentions change delivery targets.
    setManualTargets([...targets]); writeRecipientOverride(`${storageKey}.recipients`, body, targets);
    textareaRef.current?.focus();
  };
  const showSkillPicker = pickerOpen && Boolean(skillCommand) && authorReady && canAttach;
  const unresolvedSkill = Boolean(skillRequest && skillRequest.publication?.status !== "observed");
  const canSubmit = (Boolean(skill) || Boolean(body.trim()) || imageDraft.ids.length > 0) && imageDraft.ready && !bodyTooLarge && !recipientInvalid && canAttach && !steeringBusy && !steeringBlocksSend
    && !skillCommand && (!skill || (skillStatus === "Ready" && publicationEnabled && !unresolvedSkill && !imageDraft.ids.length && !replyTo));
  const canPublishAccepted = canAttach && imageDraft.ready && !bodyTooLarge && !recipientInvalid && !skillCommand
    && skillStatus === "Ready" && publicationEnabled && !imageDraft.ids.length && !replyTo && skillRequest && requestMatchesDraft(skillRequest);
  const submit = (submission?: MessageSubmission) => {
    if (!canSubmit) return;
    if (skill) {
      if (skillBusy.current) return;
      if (targets.length === 1 && targets[0] !== "@conversation") persistRecipient(targets[0]!);
      const request = createSkillRequest(activeAuthorId, skill, body, targets);
      persistSkillRequest(request, skillRequestKey);
      skillBusy.current = true; setSkillError(undefined);
      skillMutation.mutate({ request, key: skillRequestKey });
      return;
    }
    // Dismissing feedback must not discard the key of an ambiguously failed send.
    const matchingFailure = failedSubmission && submissionMatchesDraft(failedSubmission, activeAuthorId, body, participants, imageDraft.ids, targets, replyTo)
      ? failedSubmission
      : undefined;
    const next = submission ?? matchingFailure ?? createMessageSubmission(activeAuthorId, body, participants, undefined, imageDraft.ids, targets, replyTo);
    if (next.input.to?.length === 1 && next.input.to[0] !== "@conversation") persistRecipient(next.input.to[0]!);
    // Persist before the request: a lost response or navigation must retain the same retry key.
    localStorage.setItem(`${storageKey}.submission`, JSON.stringify(next));
    setFailedSubmission(next);
    mutation.mutate(next);
  };

  const steeringReadiness = composerSteering({
    controlAvailable: Boolean(steering) && canAttach,
    scope: conversationId,
    targets,
    participants,
    agents,
    eligibility: eligibility.state,
    draft: {
      unresolvedAttempt: attemptUnresolved(steeringAttempt),
      skill: Boolean(skill || skillCommand),
      images: imageDraft.images.length > 0,
      reply: Boolean(replyTo),
      empty: !body.trim(),
      tooLarge: bodyTooLarge,
      recipientInvalid,
    },
  });
  // While the selected agent works, the primary action visibly queues; skill sends keep their normal button.
  const queueLabelled = steeringReadiness.offered && !skill;
  const steer = async () => {
    if (!steeringReadiness.ready || !steering) {
      setSteeringNotice({ tone: "status", text: steeringBlockMessage(steeringReadiness.ready ? "control_unavailable" : steeringReadiness.reason, steerHandle) });
      return;
    }
    if (steeringBusyRef.current) return;
    steeringBusyRef.current = true; setSteeringBusy(true); setSteeringNotice(undefined);
    const key = steeringKey;
    const sentBody = body;
    try {
      const outcome = await performSteering(steering, {
        conversationId,
        participantId: steeringReadiness.participantId,
        reviewedToken: steeringReadiness.targetToken,
        body: sentBody,
        refreshEligibility: eligibility.refresh,
        persist: (attempt) => persistSteeringAttempt(key, attempt),
      });
      if (currentSteeringKey.current !== key) return;
      setSteeringNotice(steeringFeedback(outcome, steerHandle));
      if (outcome.kind === "blocked") void eligibility.invalidate();
      // A recorded steering message replaces the draft; a rejection keeps it.
      if (outcome.kind === "receipt" && outcome.receipt.state !== "not_delivered") clearSentDraft(sentBody);
    } finally {
      steeringBusyRef.current = false; setSteeringBusy(false);
      void queryClient.invalidateQueries({ queryKey: queryKeys.conversationMessages(conversationId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.localConversationAgents(conversationId) });
    }
  };
  const lookupSteeringAttempt = async () => {
    const attempt = steeringAttempt;
    if (!attempt || !steering || steeringBusyRef.current) return;
    steeringBusyRef.current = true; setSteeringBusy(true);
    const key = steeringKey;
    try {
      const result = await lookupSteering(steering, conversationId, attempt.requestId);
      if (currentSteeringKey.current !== key) return;
      if (result.kind !== "receipt") { setSteeringNotice(lookupFeedback(result.kind)); return; }
      const unresolved = result.receipt.state === "pending" || result.receipt.state === "uncertain";
      persistSteeringAttempt(key, unresolved ? { ...attempt, receipt: result.receipt } : undefined);
      setSteeringNotice(receiptFeedback(result.receipt));
      if (result.receipt.state !== "not_delivered") clearSentDraft(attempt.body);
    } finally {
      steeringBusyRef.current = false; setSteeringBusy(false);
      void queryClient.invalidateQueries({ queryKey: queryKeys.conversationMessages(conversationId) });
    }
  };
  const clearSentDraft = (sentBody: string) => {
    if (draftRef.current.authorId !== activeAuthorId || draftRef.current.body !== sentBody) return;
    setBody(""); setCursor(0);
    setManualTargets(undefined);
    writeRecipientOverride(`${storageKey}.recipients`, "");
    localStorage.removeItem(draftStorageKey(workspaceId, conversationId, activeAuthorId));
  };

  const updateBody = (nextBody: string, nextCursor: number) => {
    // Informational steering notices expire with the draft; alerts and unresolved outcomes stay until handled.
    if (steeringNotice?.tone === "status" && !steeringNotice.lookup) setSteeringNotice(undefined);
    setBody(nextBody);
    setCursor(nextCursor);
    setDismissedMention(undefined);
    const nextCommand = skill ? undefined : skillsCommand(nextBody);
    if (nextCommand) setPickerOpen(true);
    const enteringSkillMode = !skillMode && Boolean(nextCommand);
    const leavingSkillCommand = !skill && Boolean(skillCommand) && !nextCommand;
    const nextMentions = mentionHandles(nextBody);
    const sameMentions = nextMentions.join("\0") === mentionHandles(body).join("\0");
    // A query alone preserves attachment intent; new targeting mentions take precedence.
    const override = leavingSkillCommand ? undefined
      : enteringSkillMode && (!nextMentions.length || sameMentions) ? [...targets]
      : sameMentions ? manualTargets : undefined;
    if (override !== manualTargets) setManualTargets(override);
    if (override !== manualTargets || skillMode) writeRecipientOverride(`${storageKey}.recipients`, nextBody, override);
    const nextTargets = messageRecipients(nextBody, participants, selectedRecipient, override).targets;
    if (failedSubmission && !submissionMatchesDraft(failedSubmission, activeAuthorId, nextBody, participants, imageDraft.ids, nextTargets, replyTo)) {
      setFailedSubmission(undefined);
      mutation.reset();
    }
  };

  const insertLineBreak = () => {
    const start = textareaRef.current?.selectionStart ?? cursor;
    const end = textareaRef.current?.selectionEnd ?? start;
    const nextBody = `${body.slice(0, start)}\n${body.slice(end)}`;
    const nextCursor = start + 1;
    pendingCursorRef.current = nextCursor;
    updateBody(nextBody, nextCursor);
  };

  const insertMention = (suggestion: MentionSuggestion) => {
    if (!mentionQuery || mutation.isPending) return;
    const next = replaceMention(body, mentionQuery, suggestion.handle);
    pendingCursorRef.current = next.cursor;
    updateBody(next.body, next.cursor);
    setDismissedMention(`${next.cursor}:${next.cursor}:`);
  };

  const retryAvailable = canSubmit && failedSubmission
    && submissionMatchesDraft(failedSubmission, activeAuthorId, body, participants, imageDraft.ids, targets, replyTo);

  return (
    <div className="bg-[var(--bg)] px-3 pt-3 pb-1 sm:px-6">
      <div className="relative mx-auto max-w-5xl">
        {showSkillPicker ? <SkillPicker id={skillListId} entries={skillEntries} selectedIndex={activeSkillIndex} onHighlight={setSelectedSkillSuggestion}
          loading={catalog.isPending} error={catalog.isError} onSelect={selectSkill} /> : null}
        {unresolvedSkill && authorReady && !skillMutation.isPending && skillRequest ? <div aria-label="Skill receipt" className="mb-2 flex flex-wrap items-center gap-2 text-xs">
          <span role="status">{skillRequest.publication?.status === "not_observed" ? "Unresolved"
            : skillRequest.publication?.status === "not_linked" ? "Not linked" : skillRequest.accepted ? "Accepted" : "Unconfirmed"}</span>
          <button className="button-secondary" type="button" disabled={!canAttach}
            onClick={() => inspectSkill.mutate({ request: skillRequest, key: skillRequestKey })}>Inspect receipt</button>
          {skillRequest.accepted && !skillRequest.publicationAttempted ? <button className="button-secondary" type="button"
            disabled={!canPublishAccepted} onClick={() => {
              if (!canPublishAccepted || skillBusy.current) return; skillBusy.current = true;
              skillMutation.mutate({ request: skillRequest, key: skillRequestKey, publishOnly: true });
            }}>Publish accepted</button> : null}
          <button className="button-secondary" type="button" disabled={!canAttach || (skillRequest.publicationAttempted && skillRequest.publication?.status !== "observed")}
            onClick={() => {
              localStorage.setItem(`${skillRequestKey}.previous`, JSON.stringify(skillRequest));
              localStorage.removeItem(skillRequestKey); setSkillRequest(undefined); setSkillError(undefined);
            }}>New request</button>
        </div> : null}
        {skillError ? <span role="alert" className="mb-2 block text-xs text-[var(--danger)]">{skillError}</span> : null}
        {steeringNotice || attemptUnresolved(steeringAttempt) ? <SteeringFeedbackNotice
          feedback={steeringNotice ?? { tone: "warning", text: `An earlier steer to ${steerHandle} is unconfirmed.`, detail: "It won’t be resent.", lookup: true }}
          busy={steeringBusy}
          onLookup={steeringAttempt && steering ? () => void lookupSteeringAttempt() : undefined}
          onDismiss={steeringNotice ? () => setSteeringNotice(undefined) : undefined}
          onForget={attemptUnresolved(steeringAttempt) ? () => { persistSteeringAttempt(steeringKey, undefined); setSteeringNotice(undefined); } : undefined} /> : null}
        {suggestions.length ? (
          <div
            id={mentionListId}
            role="listbox"
            aria-label="Mention suggestions"
            className="absolute right-0 bottom-[calc(100%+0.5rem)] left-0 z-20 rounded-md border border-[var(--border)] bg-[var(--panel-elevated)] p-1 shadow-xl"
          >
            {suggestions.map((suggestion, index) => (
              <button
                id={`${mentionListId}-${index}`}
                key={suggestion.id}
                type="button"
                role="option"
                aria-selected={index === activeSuggestionIndex}
                className={`flex w-full items-center justify-between rounded px-2.5 py-2 text-left text-sm ${
                  index === activeSuggestionIndex ? "bg-[var(--selected)]" : "hover:bg-[var(--hover)]"
                }`}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => insertMention(suggestion)}
              >
                <span className="min-w-0 flex-1 truncate font-mono">@{suggestion.handle}</span>
                <span className="max-w-[65%] truncate pl-4 text-xs text-[var(--muted)]" title={[suggestion.label, suggestion.profile].filter(Boolean).join(" · ")}>{suggestion.profile ?? suggestion.label}</span>
              </button>
            ))}
          </div>
        ) : null}
        <div className="composer rounded-lg border border-[var(--border)] bg-[var(--bg)] focus-within:border-[var(--accent)]"
          onDragOver={(event) => { if (canAttach && event.dataTransfer.types.includes("Files")) event.preventDefault(); }}
          onDrop={(event) => {
            if (!event.dataTransfer.files.length) return;
            event.preventDefault();
            if (canAttach) imageDraft.add(Array.from(event.dataTransfer.files));
          }}
          onPaste={(event) => {
            const files = Array.from(event.clipboardData.files);
            if (files.length) { event.preventDefault(); if (canAttach) imageDraft.add(files); }
          }}
        >
          {imageDraft.images.length ? <ul aria-label="Message images" className="flex flex-wrap gap-2 px-3 pt-3">
            {imageDraft.images.map((image) => <li key={image.key} className="relative w-28 rounded border border-[var(--border)] p-1">
              <DraftImagePreview conversationId={conversationId} id={image.attachment?.id} preview={image.preview} filename={image.filename} />
              <span className="block truncate text-[10px]" title={image.filename}>{image.filename}</span>
              {!image.attachment && !image.error ? <LoaderCircle role="status" aria-label={`Uploading ${image.filename}`} className="h-4 w-4 animate-spin" /> : null}
              {image.error ? <span role="alert" className="text-xs text-[var(--danger)]">{image.error}</span> : null}
              <button type="button" aria-label={`Remove ${image.filename}`} disabled={!canAttach}
                className="absolute top-0 right-0 rounded bg-[var(--panel)] p-1" onClick={() => imageDraft.remove(image.key)}><X className="h-3 w-3" /></button>
            </li>)}
          </ul> : null}
          <div className="relative overflow-hidden">
          {skill && authorReady ? <div ref={skillChipRef} aria-label="Selected skill" className="absolute top-2.5 left-3 z-10 flex h-5 max-w-[50%] items-center rounded border border-[var(--border)] bg-[var(--panel)] px-1.5 text-xs">
            <Popover.Root>
              <Popover.Trigger asChild><button type="button" aria-label={`Skill details for ${skill.name}`} className="min-w-0 truncate text-left focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
                {skill.name}
              </button></Popover.Trigger>
              <Popover.Portal><Popover.Content side="top" align="start" sideOffset={8} collisionPadding={12} className="z-30 max-w-sm rounded-md border border-[var(--border)] bg-[var(--panel-elevated)] p-3 text-sm shadow-xl">
                <div className="font-medium">{skill.name}</div>
                <p className="mt-1 text-[var(--muted)]">{skill.description}</p>
                <div className="mt-2 text-xs">{skill.source === "channel" ? "Conversation" : "Workspace"} · r{skill.revision}</div>
                <button type="button" className="button-secondary mt-2" aria-label="Remove skill" disabled={!canAttach} onClick={removeSkill}>Remove skill</button>
              </Popover.Content></Popover.Portal>
            </Popover.Root>
          </div> : null}
          <textarea
            ref={textareaRef}
            onScroll={(event) => {
              if (skillChipRef.current) skillChipRef.current.style.top = `${10 - event.currentTarget.scrollTop}px`;
            }}
            value={body}
            onChange={(event) => updateBody(event.target.value, event.target.selectionStart)}
            onSelect={(event) => {
              setCursor(event.currentTarget.selectionStart);
              setDismissedMention(undefined);
            }}
            onCompositionStart={() => { composingRef.current = true; }}
            onCompositionEnd={(event) => {
              composingRef.current = false;
              setCursor(event.currentTarget.selectionStart);
            }}
            onKeyDown={(event) => {
              if (composingRef.current || event.nativeEvent.isComposing || mutation.isPending) return;
              if (event.key === "Backspace" && skill && event.currentTarget.selectionStart === 0 && event.currentTarget.selectionEnd === 0) {
                event.preventDefault();
                removeSkill();
                return;
              }
              if (showSkillPicker) {
                if ((event.key === "ArrowDown" || event.key === "ArrowUp") && selectableSkills.length) {
                  event.preventDefault();
                  const direction = event.key === "ArrowDown" ? 1 : -1;
                  setSelectedSkillSuggestion((activeSkillIndex + direction + selectableSkills.length) % selectableSkills.length);
                  return;
                }
                if ((event.key === "Tab" || (event.key === "Enter" && !event.metaKey && !event.ctrlKey && !event.shiftKey)) && selectableSkills[activeSkillIndex]) {
                  event.preventDefault();
                  selectSkill(selectableSkills[activeSkillIndex]!);
                  return;
                }
                if (event.key === "Escape") { event.preventDefault(); setPickerOpen(false); return; }
              }
              if (suggestions.length && mentionQuery) {
                if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                  event.preventDefault();
                  const direction = event.key === "ArrowDown" ? 1 : -1;
                  setSelectedSuggestion((current) => (current + direction + suggestions.length) % suggestions.length);
                  return;
                }
                if (event.key === "Tab" || (event.key === "Enter" && !event.metaKey && !event.ctrlKey && !event.shiftKey)) {
                  event.preventDefault();
                  insertMention(suggestions[activeSuggestionIndex]!);
                  return;
                }
                if (event.key === "Escape") {
                  event.preventDefault();
                  setDismissedMention(mentionIdentity);
                  return;
                }
              }
              if (onEditLatestPending && opensPendingEdit(event, { body, skill: Boolean(skill), images: imageDraft.images.length, reply: Boolean(replyTo) })
                && onEditLatestPending(event.currentTarget)) {
                event.preventDefault();
                return;
              }
              const enterAction = composerEnterAction(event);
              // Steering is classified before Cmd/Ctrl+Enter; an unavailable steer inserts nothing.
              if (enterAction === "steer") {
                event.preventDefault();
                void steer();
                return;
              }
              if (enterAction === "newline") {
                event.preventDefault();
                insertLineBreak();
                return;
              }
              if (enterAction === "submit" && canSubmit) {
                event.preventDefault();
                submit();
              }
            }}
            style={{ textIndent: skill && authorReady ? skillChipWidth + 8 : 0 }}
            rows={1}
            aria-label={thread ? "Thread reply" : "Conversation message"}
            aria-autocomplete="list"
            aria-controls={showSkillPicker ? skillListId : suggestions.length ? mentionListId : undefined}
            aria-expanded={showSkillPicker || suggestions.length > 0}
            aria-activedescendant={showSkillPicker && selectableSkills.length ? `${skillListId}-${activeSkillIndex}` : suggestions.length ? `${mentionListId}-${activeSuggestionIndex}` : undefined}
            role="combobox"
            placeholder={readOnlyReason ?? (authorReady
              ? prompt
              : identityStatus === "loading"
                ? "Loading your browser identity…"
                : identityStatus === "unavailable"
                  ? "Relaunch MinuCrew to restore your browser identity."
                  : "You are not an active human participant in this Conversation.")}
            disabled={Boolean(readOnlyReason) || !activeAuthorId || !authorReady}
            readOnly={mutation.isPending || skillMutation.isPending || steeringBusy}
            aria-busy={mutation.isPending || skillMutation.isPending || steeringBusy}
            aria-keyshortcuts={steeringReadiness.offered ? "Meta+Shift+Enter Control+Shift+Enter" : undefined}
            className="block w-full resize-none overflow-y-hidden bg-transparent px-3 py-2 text-sm leading-5 outline-none placeholder:text-[var(--muted)] enabled:placeholder-shown:truncate"
          />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 px-2.5 py-1.5">
            <input ref={fileInputRef} type="file" accept="image/png,image/jpeg,image/gif,image/webp" multiple hidden aria-label="Choose images"
              onChange={(event) => { imageDraft.add(Array.from(event.target.files ?? [])); event.target.value = ""; }} disabled={!canAttach} />
            <button type="button" className="button-secondary" aria-label="Attach images" title="Attach images" disabled={!canAttach}
              onClick={() => fileInputRef.current?.click()}><ImagePlus className="h-3.5 w-3.5" /></button>
            <div className="flex items-center gap-2">
              {showByteCount ? (
                <span
                  className={`font-mono text-[10px] ${byteCountTone}`}
                  title={`${bodyBytes.toLocaleString()} of ${MAX_MESSAGE_BYTES.toLocaleString()} bytes`}
                >
                  {Math.ceil(bodyBytes / 1024)} KB of {MAX_MESSAGE_BYTES / 1024} KB
                </span>
              ) : null}
              {steeringReadiness.offered && steeringReadiness.ready ? <span className="hidden text-[11px] text-[var(--muted)] sm:inline">
                {steerShortcutLabel(mac)} steers {steerHandle}
              </span> : null}
              <SendSplitControl
                readiness={steeringReadiness}
                handle={steerHandle}
                mac={mac}
                canQueue={canSubmit}
                onQueue={() => submit()}
                onSteer={() => void steer()}
                sendButton={<button
                  className="button-primary composer-send-button"
                  type="button"
                  aria-label={skill ? skillMutation.isPending ? "Submitting skill" : "Send skill" : mutation.isPending ? "Sending message" : queueLabelled ? "Queue message" : "Send message"}
                  aria-description={sendDestination}
                  title={recipientInvalid ? sendDestination : mutation.isPending ? "Sending message" : queueLabelled ? `Queue for ${steerHandle} after its current turn` : `${skill ? "Send skill" : "Send message"} ${sendDestination}`}
                  data-label={queueLabelled ? "queue" : undefined}
                  disabled={!canSubmit}
                  onClick={() => submit()}
                >
                  {mutation.isPending
                    ? <LoaderCircle aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
                    : queueLabelled ? null : <Send aria-hidden="true" className="h-3.5 w-3.5" />}
                  {queueLabelled ? <span>Queue</span> : null}
                </button>}
              />
            </div>
          </div>
        </div>
        <div className="min-h-5 pt-1">
          {agentNotice && <p role="status" className="break-words px-1 text-xs text-[var(--muted)]">{agentNotice}</p>}
          {activity}
        </div>
        {imageDraft.error ? <ErrorNotice className="mt-2" dismissLabel="Dismiss image error" onDismiss={imageDraft.dismissError}>{imageDraft.error}</ErrorNotice> : null}
        {mutation.error && !errorDismissed ? (
          <ErrorNotice
            className="mt-2"
            dismissLabel="Dismiss send error"
            onDismiss={() => setErrorDismissed(true)}
          >
            {mutation.error.message}. Your draft was preserved.
          </ErrorNotice>
        ) : null}
        {!skillMode && retryAvailable ? (
          <button className="button-secondary mt-2" type="button" onClick={() => submit(failedSubmission)}>
            <RotateCcw className="h-3.5 w-3.5" /> Retry same message
          </button>
        ) : null}
      </div>
    </div>
  );
}
