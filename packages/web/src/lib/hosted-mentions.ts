import type { Participant, WorkspaceMember } from "@minu/channels-core/types";
import { isReservedMentionHandle } from "@minu/channels-core/mentions";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { hostedPage } from "./hosted-scope";
import { queryKeys } from "./query-keys";
import { scopedTeamAccess, TeamAccessError } from "./team-access";

type Member = Pick<WorkspaceMember, "identityId" | "mentionHandle">;
type Account = { identityId: string; accountName?: string };
const internalHandle = /^u_[a-f0-9]{24}$/i;

// Keep the original IDs for structured recipients. Only generated human aliases
// are replaced, and a username must never take over an agent or broadcast handle.
export function workspaceMentionHandles(members: readonly Member[], accounts: readonly Account[]) {
  const usernames = new Map(accounts.map(user => [user.identityId, user.accountName]));
  const taken = new Set(members.map(member => member.mentionHandle.toLowerCase()));
  const handles = new Map<string, string>();
  for (const { identityId, mentionHandle } of members) {
    const name = usernames.get(identityId)?.toLowerCase();
    if (!internalHandle.test(mentionHandle) || !name || internalHandle.test(name)) continue;
    // A leading underscore is valid in mention text but cannot start a Crew
    // username or workspace handle. A later signup cannot steal this alias.
    const alias = isReservedMentionHandle(name) || taken.has(name) ? "_" + name : name;
    handles.set(identityId, alias);
  }
  return handles;
}

export function useWorkspaceMentionHandle(workspaceId: string, members?: WorkspaceMember[], enabled = true) {
  const scope = hostedPage();
  const principal = scope?.session.principal;
  const teammates = scope && members
    ? members.filter(m => m.identityId !== principal?.identityId && internalHandle.test(m.mentionHandle)).map(m => m.identityId).sort()
    : [];
  const accounts = useQuery({
    queryKey: [...queryKeys.workspaceMembers(workspaceId), "usernames", teammates],
    enabled: enabled && teammates.length > 0,
    // Usernames are fixed. Refetch when the roster changes, not on each conversation switch.
    staleTime: Infinity,
    queryFn: async ({ signal }) => {
      if (!scope) return [];
      try {
        const result = await scopedTeamAccess(scope.session.principal, scope).members(workspaceId, signal);
        return result.members.map(({ identityId, accountName }) => ({ identityId, accountName }));
      } catch (error) {
        if (error instanceof TeamAccessError && error.status === 401) scope.expire();
        throw error;
      }
    },
    retry: false,
  });
  return useMemo(() => {
    const handles = scope && members ? workspaceMentionHandles(members, [
      ...(accounts.data ?? []),
      { identityId: scope.session.principal.identityId, accountName: scope.session.account.accountName },
    ]) : undefined;
    return (id: string, type: Participant["type"], stored?: string) => scope && type === "human" && (!stored || internalHandle.test(stored))
      ? handles?.get(id) : stored;
  }, [scope, members, accounts.data]);
}
