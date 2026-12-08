import type { Participant, ThreadCreationAttribution } from "@minu/channels-core/types";

export function ThreadCreationInfo({ createdBy }: { createdBy?: ThreadCreationAttribution }) {
  if (createdBy?.source !== "api") return null;
  return <p aria-label="Thread creation" className="border-b border-[var(--border)] px-4 py-2 text-xs text-[var(--muted)] sm:px-6">
    {createdBy.transport === "native" ? <>Started by <span className="break-words font-medium text-[var(--text)]">{createdBy.displayName ?? "an agent"}</span></> : createdBy.externalAgent ? <>Started by <span className="font-medium text-[var(--text)]">{createdBy.externalAgent.displayName}</span> via {createdBy.transport === "mcp" ? "MCP" : "API"}</> : "Started via API"}
  </p>;
}

export function ThreadCreationDetails({ createdBy, participants }: { createdBy?: ThreadCreationAttribution; participants: readonly Participant[] }) {
  if (createdBy?.source !== "api") return null;
  const ownerId = createdBy.authorizedByIdentityId ?? createdBy.identityId;
  const owner = participants.find(p => p.id === ownerId);
  const ownerName = owner?.displayName ?? owner?.handle ?? "a former participant";
  return <details className="shrink-0 border-t border-[var(--border)] px-4 py-3 text-xs text-[var(--muted)]">
    <summary className="cursor-pointer font-medium">Thread origin</summary>
    <div className="mt-2 space-y-1">
      {createdBy.externalAgent ? <p className="break-words">Agent: {createdBy.externalAgent.displayName}</p> : null}
      {createdBy.transport === "native" ? <p>Started by {createdBy.displayName ?? ownerName}.</p> : <>
        <p>Connection: {createdBy.transport === "mcp" ? "MCP" : "API"}</p>
        <p>Access authorized by {ownerName}.</p>
      </>}
    </div>
  </details>;
}
