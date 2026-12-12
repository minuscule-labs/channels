import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { useLayoutEffect, useMemo, useState } from "react";
import { LocalControlClientError } from "@minu/channels-control/client";
import { localControl } from "./api";
import { queryKeys } from "./query-keys";

/** Viewer/resource scoped, read-only observer. A permission denial hides and
 * removes cached events before the next paint; inspecting events never mutates sessions. */
export function useSessionMarkers(conversationId: string, identityId: string | undefined, enabled: boolean, fromSequence: number, throughSequence: number) {
  const client = useQueryClient();
  const scope = `${conversationId}:${identityId ?? ""}`;
  const [blockedScope, setBlockedScope] = useState<string>();
  const prefix = queryKeys.localSessionMarkers(conversationId, identityId);
  const key = [...prefix, fromSequence, throughSequence];
  const history = useInfiniteQuery({
    queryKey: key,
    queryFn: ({ pageParam, signal }) => localControl.sessionMarkers(conversationId, { fromSequence, throughSequence, cursor: pageParam }, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last, pages) => pages.length < 10 ? last.nextCursor : undefined,
    enabled: enabled && Boolean(identityId) && blockedScope !== scope,
    retry: false,
    refetchInterval: 15_000,
    gcTime: 0,
  });
  const denied = history.error instanceof LocalControlClientError && [401, 403, 404].includes(history.error.status);
  useLayoutEffect(() => {
    if (!denied) return;
    setBlockedScope(scope);
    void client.cancelQueries({ queryKey: prefix });
    client.removeQueries({ queryKey: prefix });
  }, [denied, scope, client]);
  useLayoutEffect(() => () => {
    void client.cancelQueries({ queryKey: prefix });
    client.removeQueries({ queryKey: prefix });
  }, [conversationId, identityId, client]);
  useLayoutEffect(() => {
    if (enabled) return;
    void client.cancelQueries({ queryKey: prefix });
    client.removeQueries({ queryKey: prefix });
  }, [enabled, conversationId, identityId, client]);
  const markers = useMemo(() => {
    if (!enabled || denied || blockedScope === scope) return [];
    // Later pages can overlap after live outcome updates; IDs are durable.
    const found = new Map<string, NonNullable<typeof history.data>["pages"][number]["markers"][number]>();
    for (const page of history.data?.pages ?? []) {
      if (page.conversationId !== conversationId) continue;
      for (const marker of page.markers) if (marker.conversationId === conversationId && !found.has(marker.id)) found.set(marker.id, marker);
    }
    return [...found.values()];
  }, [enabled, denied, blockedScope, scope, history.data, conversationId]);
  return { markers, unavailable: denied || blockedScope === scope || history.isError,
    more: Boolean(history.hasNextPage), fetching: history.isFetching,
    loadMore: () => history.fetchNextPage(), refresh: () => {
      if (blockedScope === scope) setBlockedScope(undefined);
      else void history.refetch();
    } };
}
