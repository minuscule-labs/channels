import type { ConversationMessage } from "@minu/channels-core";

/** Private delivery identity, not a public task or a second transcript. */
export interface PendingMessageBatch {
  conversationId: string;
  participantId: string;
  /** Runtime session and binding generation; a replacement cannot reuse a group. */
  scope: string;
  afterSequence: number;
  triggerMessageId: string;
  /** Last addressed input; existing atomic response commits advance through it. */
  triggerSequence: number;
  /** May include later unaddressed context within the same fixed snapshot. */
  contextThroughSequence: number;
  requestIds: string[];
  /** Freeze context limits so recovery cannot trim an already-admitted input. */
  maxMessages: number;
  maxTokens: number;
}

export function ordinaryBatchMessage(message: ConversationMessage): boolean {
  return message.authoredInvocationId === undefined && message.authoredSkill === undefined
    && message.delivery?.kind !== "steering";
}

export function selectMessageBatch(
  input: Pick<PendingMessageBatch, "conversationId" | "participantId" | "scope" | "afterSequence">,
  messages: readonly ConversationMessage[],
  wakes: (message: ConversationMessage) => boolean,
  maxMessages: number,
  maxTokens: number,
): { batch: PendingMessageBatch; messages: ConversationMessage[] } | undefined {
  maxMessages = Math.min(1000, Math.max(1, maxMessages));
  maxTokens = Math.max(0, maxTokens);
  const first = messages.findIndex(wakes);
  if (first < 0 || !ordinaryBatchMessage(messages[first]!)) return undefined;
  const selected: ConversationMessage[] = [];
  const requests: ConversationMessage[] = [];
  let characters = 0;
  for (const message of messages.slice(first)) {
    if (!ordinaryBatchMessage(message)) break;
    if (message.delivery?.state === "canceled") continue;
    const size = message.body.length + 80 + (message.attachments ?? []).reduce((length, image) =>
      length + `\n[Image attached: ${JSON.stringify(image.filename)}; image pixels are not available to this Runtime in this turn]`.length, 0);
    // A single valid message is never silently truncated by a context estimate.
    if (selected.length && (selected.length >= maxMessages || characters + size > maxTokens * 4)) break;
    selected.push(message);
    characters += size;
    if (wakes(message)) requests.push(message);
  }
  const trigger = requests.at(-1);
  if (!trigger) return undefined;
  return {
    batch: {
      ...input,
      triggerMessageId: trigger.id,
      triggerSequence: trigger.sequence,
      contextThroughSequence: selected.at(-1)!.sequence,
      maxMessages,
      maxTokens,
      requestIds: requests.map(message => message.id),
    },
    messages: selected,
  };
}
