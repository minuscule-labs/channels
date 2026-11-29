import * as Dialog from "@radix-ui/react-dialog";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type { ConversationMessage, ThreadReportResult } from "@minu/channels-core/types";
import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { conversations } from "../lib/api";
import { mergeMessages } from "../lib/messages";
import { queryKeys } from "../lib/query-keys";
import { canEditAfterReportFailure, readReportIntent, reportStorageKey, validReportBody, type ReportIntent } from "../lib/thread-reports";

function stored(key: string): string | null { try { return localStorage.getItem(key); } catch { return null; } }

export function ThreadReportDialog({ workspaceId, threadId, parentId, actorId, source, onClose, returnFocus }: {
  workspaceId: string; threadId: string; parentId: string; actorId: string; source?: ConversationMessage;
  onClose(): void; returnFocus(): void;
}) {
  const key = reportStorageKey(workspaceId, threadId, actorId);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [intent, setIntent] = useState(() => readReportIntent(stored(key + ".intent"), actorId));
  const [body, setBody] = useState(() => intent?.input.body ?? source?.body ?? stored(key + ".draft") ?? "");
  const [sourceId, setSourceId] = useState(intent?.input.sourceMessageId ?? source?.id);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState<string>();
  const [posted, setPosted] = useState<ThreadReportResult>();
  const parent = useQuery({ queryKey: queryKeys.conversation(parentId), queryFn: () => conversations.getConversation(parentId) });
  useEffect(() => {
    try { if (!intent && !posted) localStorage.setItem(key + ".draft", body); } catch { /* Intent persistence below is mandatory before posting. */ }
  }, [body, intent, posted, key]);

  async function submit() {
    if (busyRef.current || !parent.data || !validReportBody(body)) return;
    busyRef.current = true; setBusy(true); setError(undefined);
    const wasUncertain = Boolean(intent);
    const submission: ReportIntent = intent ?? { input: { actorIdentityId: actorId, requestId: crypto.randomUUID(), body,
      ...(sourceId === undefined ? {} : { sourceMessageId: sourceId }) } };
    try {
      // Preserve the exact payload/key before transport; opening/reloading never sends it automatically.
      localStorage.setItem(key + ".intent", JSON.stringify(submission));
      setIntent(submission);
    } catch {
      setError("This browser couldn’t save the report for safe retry. Check browser storage and try again.");
      busyRef.current = false; setBusy(false); return;
    }
    const cancellation = new AbortController();
    const timer = setTimeout(() => cancellation.abort(), 16_500);
    try {
      const result = await conversations.reportThread(threadId, submission.input, { signal: cancellation.signal });
      if (result.parentConversationId !== parentId || result.message?.conversationId !== parentId
        || result.message.participantId !== actorId || !Number.isSafeInteger(result.message.sequence) || result.message.sequence < 1) {
        throw new Error("The server did not confirm this report");
      }
      localStorage.removeItem(key + ".intent"); localStorage.removeItem(key + ".draft");
      setIntent(undefined); setBody(""); setSourceId(undefined); setPosted(result);
      queryClient.setQueryData<ConversationMessage[]>(queryKeys.conversationMessages(parentId), current => mergeMessages(current, [result.message]));
      void queryClient.invalidateQueries({ queryKey: queryKeys.conversationMessages(parentId), exact: true });
    } catch (failure) {
      if (canEditAfterReportFailure(failure, wasUncertain)) {
        localStorage.removeItem(key + ".intent"); setIntent(undefined);
        setError(failure instanceof Error ? failure.message : "The report was rejected.");
      } else setError("The outcome couldn’t be confirmed. Retry the original report to recover it without posting twice.");
    } finally { clearTimeout(timer); busyRef.current = false; setBusy(false); }
  }

  return <Dialog.Root open onOpenChange={open => { if (!open) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-[80] bg-black/55" />
      <Dialog.Content onCloseAutoFocus={event => { event.preventDefault(); returnFocus(); }}
        className="fixed left-1/2 top-1/2 z-[81] flex max-h-[90vh] w-[min(38rem,94vw)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--panel)] shadow-xl outline-none">
        <header className="flex items-start justify-between gap-3 border-b border-[var(--border)] px-5 py-4">
          <div><Dialog.Title className="text-base font-semibold">Report to main</Dialog.Title>
            <Dialog.Description className="mt-1 text-xs text-[var(--muted)]">{parent.data ? `Post a report to #${parent.data.name}.` : "Loading the main conversation…"}</Dialog.Description></div>
          <Dialog.Close className="icon-button inline-flex" aria-label="Close report"><X className="h-4 w-4" /></Dialog.Close>
        </header>
        <div className="minu-scroll min-h-0 space-y-3 overflow-y-auto p-5">
          {posted ? <p role="status" className="text-sm">Report posted to #{parent.data?.name ?? "main"}.</p> : <>
            <label className="block text-sm font-medium">Report
              <textarea autoFocus rows={8} aria-label="Report" className="settings-input mt-2 w-full resize-y" value={body} disabled={busy || Boolean(intent)}
                onChange={event => setBody(event.target.value)} />
            </label>
            <p className="text-xs text-[var(--muted)]">A link to this thread is included. Mention an agent in the report to request follow-up.</p>
            {intent && !busy ? <p className="text-xs text-[var(--muted)]">The original report is kept for retry.</p> : null}
            {!validReportBody(body) && body ? <p className="text-xs text-[var(--danger)]">Enter a report of at most 16,000 UTF-8 bytes.</p> : null}
          </>}
          {parent.error ? <p role="alert" className="text-sm text-[var(--danger)]">The main conversation couldn’t be loaded.</p> : null}
          {error ? <p role="alert" className="text-sm text-[var(--danger)]">{error}</p> : null}
        </div>
        <footer className="flex flex-wrap justify-end gap-2 border-t border-[var(--border)] px-5 py-4">
          <Dialog.Close className="button-secondary">{posted ? "Done" : "Cancel"}</Dialog.Close>
          {!posted && intent && !busy ? <button type="button" className="button-secondary" onClick={() => {
            onClose(); void navigate({ to: "/app/workspaces/$workspaceId/conversations/$conversationId", params: { workspaceId, conversationId: parentId }, search: { threadId: null } });
          }}>View main</button> : null}
          {posted ? <button type="button" className="button-primary" onClick={() => {
            onClose(); void navigate({ to: "/app/workspaces/$workspaceId/conversations/$conversationId", params: { workspaceId, conversationId: parentId },
              search: { threadId: null }, hash: `message-${posted.message.sequence}`, resetScroll: false });
          }}>View main</button> : <button type="button" className="button-primary" disabled={busy || !parent.data || !validReportBody(body)} onClick={() => void submit()}>
            {busy ? "Posting…" : intent ? "Retry original report" : "Post to main"}
          </button>}
        </footer>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
