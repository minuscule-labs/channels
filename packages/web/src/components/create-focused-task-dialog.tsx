import * as Dialog from "@radix-ui/react-dialog";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import type { ConversationMessage, ConversationThread, Participant } from "@minu/channels-core/types";
import { localControl } from "../lib/api";
import { participantLabel } from "../lib/participants";

export function CreateFocusedTaskDialog({ conversationId, message, agents, trigger, onClose, onCreated }: {
  conversationId: string; message: ConversationMessage; agents: Participant[]; trigger: HTMLButtonElement;
  onClose(): void; onCreated(thread: ConversationThread): void;
}) {
  const [agentIdentityId, setAgent] = useState(agents.length === 1 ? agents[0]!.id : "");
  const [title, setTitle] = useState("");
  const [requestId] = useState(() => crypto.randomUUID());
  // Freeze the exact payload once submitted: uncertain retries must not create different work.
  const [submitted, setSubmitted] = useState<{ agentIdentityId: string; title?: string }>();
  const create = useMutation({ mutationFn: (input: { agentIdentityId: string; title?: string }) => localControl.createConversationTask(conversationId, {
    ...input, rootMessageId: message.id, requestId,
  }), onSuccess: onCreated });
  return <Dialog.Root open onOpenChange={open => { if (!open && !create.isPending) onClose(); }}>
    <Dialog.Portal><Dialog.Overlay className="fixed inset-0 z-50 bg-black/40" />
      <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-[calc(100vw-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 rounded-xl border border-[var(--border)] bg-[var(--panel)] p-5 shadow-xl"
        onCloseAutoFocus={event => { event.preventDefault(); if (trigger.isConnected) trigger.focus(); }}>
        <Dialog.Title className="font-semibold">Start focused task</Dialog.Title>
        <Dialog.Description className="mt-2 text-sm text-[var(--muted)]">Run this request in a separate agent session. Its result will be reported here.</Dialog.Description>
        <p className="mt-3 text-xs text-[var(--muted)]">Starting message #{message.sequence}</p>
        <blockquote className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap rounded border border-[var(--border)] p-3 text-sm">{message.body || "Message attachments"}</blockquote>
        <form className="mt-4 space-y-4" onSubmit={event => { event.preventDefault(); const input = submitted ?? { agentIdentityId, ...(title.trim() ? { title: title.trim() } : {}) }; setSubmitted(input); create.mutate(input); }}>
          <fieldset disabled={Boolean(submitted)} className="space-y-3">
            <label className="block text-sm">Agent<select className="settings-input mt-1" required value={agentIdentityId} onChange={event => setAgent(event.target.value)}><option value="">Choose an agent</option>{agents.map(agent => <option key={agent.id} value={agent.id}>{participantLabel(agent, agent.id)}</option>)}</select></label>
            <label className="block text-sm">Title (optional)<input className="settings-input mt-1" maxLength={160} value={title} onChange={event => setTitle(event.target.value)} /></label>
          </fieldset>
          {create.error ? <p role="alert" className="text-sm">The task may have started, but could not be confirmed. Retry to check the same request. {create.error.message}</p> : null}
          <div className="flex justify-end gap-2"><button type="button" className="button-secondary" disabled={create.isPending} onClick={onClose}>Cancel</button>
            <button type="submit" className="button-primary" disabled={!agentIdentityId || create.isPending}>{create.isPending ? "Starting…" : submitted ? "Retry same task" : "Start task"}</button></div>
        </form>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
