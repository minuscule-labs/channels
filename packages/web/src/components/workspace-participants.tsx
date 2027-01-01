import { useWorkspaceMentionHandle } from "../lib/hosted-mentions";
import {hostedPage} from "../lib/hosted-scope";
import type { Identity, WorkspaceMember } from "@minu/channels-core/types";
import { useQuery } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { useMemo } from "react";
import { conversations, localControl } from "../lib/api";
import { queryKeys } from "../lib/query-keys";
import { isConversationParticipantChoice } from "../lib/participants";

export interface WorkspaceParticipant {
  identity: Identity;
  member: WorkspaceMember;
  handle?: string;
}

export function useWorkspaceParticipants(workspaceId: string, open: boolean) {
  const session = useQuery({
    queryKey: queryKeys.localCurrentSession(),
    queryFn: () => localControl.currentSession(),
    enabled: open,
    retry: false,
  });
  // A new invitee may have joined while the workspace was open. Refresh both halves of the roster.
  const freshness = hostedPage() ? { staleTime: 0 } : {};
  const members = useQuery({
    ...freshness,
    queryKey: queryKeys.workspaceMembers(workspaceId),
    queryFn: () => conversations.listWorkspaceMembers(workspaceId),
    enabled: open,
  });
  const identities = useQuery({
    ...freshness,
    queryKey: queryKeys.identities(),
    queryFn: () => conversations.listIdentities(),
    enabled: open,
  });
  const mentionHandle = useWorkspaceMentionHandle(workspaceId, members.data, open);
  const participants = useMemo<WorkspaceParticipant[]>(() => {
    const identitiesById = new Map((identities.data ?? []).map((identity) => [identity.id, identity]));
    return (members.data ?? []).flatMap((member) => {
      const identity = identitiesById.get(member.identityId);
      return identity ? [{ identity, member, handle: mentionHandle(identity.id, identity.type, member.mentionHandle) }] : [];
    });
  }, [identities.data, members.data, mentionHandle]);
  const currentMembership = session.data
    ? participants.find(({ member }) => member.identityId === session.data.identityId)?.member
    : undefined;
  const canAdminister = currentMembership?.status === "active"
    && (currentMembership.accessRole === "owner" || currentMembership.accessRole === "admin");
  return {
    session,
    members,
    identities,
    participants,
    currentMembership,
    canAdminister,
    pending: session.isPending || members.isPending || identities.isPending,
    error: session.error ?? members.error ?? identities.error,
  };
}

export function ParticipantChoices({
  participants,
  selected,
  currentHumanIdentityId,
  existingParticipantIds,
  onToggle,
  showHeading = true,
  compact = false,
}: {
  showHeading?: boolean;
  compact?: boolean;
  participants: WorkspaceParticipant[];
  selected: Set<string>;
  currentHumanIdentityId?: string;
  existingParticipantIds?: ReadonlySet<string>;
  onToggle(identityId: string): void;
}) {
  const choices = participants.filter(({ identity }) =>
    hostedPage() || isConversationParticipantChoice(identity, currentHumanIdentityId, existingParticipantIds));
  return (
    <fieldset className="min-w-0 @container">
      <legend className={showHeading ? "text-xs font-medium" : "sr-only"}>Participants</legend>
      {!compact ? <p className="mt-1 text-[11px] leading-4 text-[var(--muted)]">
        {hostedPage()?"Choose Workspace teammates and configured agents.":"Choose existing Workspace agents."} You are included automatically, and existing participants remain editable.
      </p> : null}
      <div className={`minu-scroll max-h-72 overflow-y-auto rounded-lg border border-[var(--border)] bg-[var(--bg)] ${compact ? "mt-1.5 grid gap-1 p-1 @xl:grid-cols-2" : "mt-3 space-y-1 p-2"}`}>
        {choices.map(({ identity, member, handle }) => {
          const available = identity.status === "active" && member.status === "active";
          const label = identity.displayName ?? (handle ? `@${handle}` : "Team member");
          const isCurrentHuman = identity.id === currentHumanIdentityId;
          return (
            <label
              key={identity.id}
              className={`flex min-w-0 items-center gap-3 rounded-md px-2.5 ${compact ? "py-1.5" : "py-2"} ${available && !isCurrentHuman ? "cursor-pointer hover:bg-[var(--hover)]" : ""} ${!available ? "opacity-50" : ""}`}
            >
              {isCurrentHuman ? (
                <span className="grid h-4 w-4 place-items-center text-[var(--success)]" aria-hidden="true"><Check className="h-3.5 w-3.5" /></span>
              ) : (
                <input
                  type="checkbox"
                  checked={selected.has(identity.id)}
                  disabled={!available}
                  onChange={() => onToggle(identity.id)}
                  className="h-4 w-4 accent-[var(--accent)]"
                />
              )}
              <span className="avatar" aria-hidden="true">
                {(identity.displayName ?? handle ?? "?").slice(0, 1).toUpperCase()}
              </span>
              <span className="min-w-0 flex-1">
                <span title={label} className="block truncate text-sm font-medium">{label}</span>
                <span className="block truncate font-mono text-[11px] text-[var(--muted)]">
                  {handle && `@${handle} · `}{identity.type}{(currentHumanIdentityId || !compact) && member.roleLabel ? ` · ${member.roleLabel}` : ""}
                </span>
                {isCurrentHuman ? <span className="mt-1 block text-[10px] text-[var(--muted)]">You are included automatically.</span> : null}
              </span>
              {!available ? <span className="text-[10px] uppercase text-[var(--muted)]">disabled</span> : null}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
