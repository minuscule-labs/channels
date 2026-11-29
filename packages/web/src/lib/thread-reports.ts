import type { ReportThreadInput } from "@minu/channels-core/types";
import { ConversationClientError } from "@minu/channels-core/client";

export const REPORT_BYTES = 16_000;
export interface ReportIntent { input: ReportThreadInput }
export function reportStorageKey(workspaceId: string, threadId: string, actorId: string): string {
  return `minu.thread-report.v1.${workspaceId}.${threadId}.${actorId}`;
}
export function validReportBody(body: string): boolean {
  return Boolean(body.trim()) && new TextEncoder().encode(body).byteLength <= REPORT_BYTES;
}
export function readReportIntent(raw: string | null, actorId: string): ReportIntent | undefined {
  try {
    const input = JSON.parse(raw ?? "null")?.input;
    if (!input || input.actorIdentityId !== actorId || typeof input.requestId !== "string"
      || !/^[A-Za-z0-9_-]{16,128}$/.test(input.requestId) || typeof input.body !== "string" || !validReportBody(input.body)
      || (input.sourceMessageId !== undefined && (typeof input.sourceMessageId !== "string" || !input.sourceMessageId || input.sourceMessageId.length > 200))) return;
    return { input: { actorIdentityId: actorId, requestId: input.requestId, body: input.body,
      ...(input.sourceMessageId === undefined ? {} : { sourceMessageId: input.sourceMessageId }) } };
  } catch { return; }
}
/** A later rejection cannot establish that an earlier uncertain attempt did not commit. */
export function canEditAfterReportFailure(error: unknown, hadUncertainAttempt: boolean): boolean {
  return !hadUncertainAttempt && error instanceof ConversationClientError && [400, 401, 403, 404].includes(error.status);
}
