import { QueryClient } from "@tanstack/react-query";
import { LocalControlClient } from "@minu/channels-control/client";
import { ConversationClient } from "@minu/channels-core/client";
import { hostedPage, type HostedPageScope } from "./hosted-scope";
import { hostedTransport } from "./hosted-transport";

const endpoint = (import.meta.env.VITE_CHANNELS_API_URL ?? "").replace(/\/$/, "");
const controlEndpoint = (import.meta.env.VITE_CHANNELS_CONTROL_API_URL ?? "").replace(/\/$/, "");

// A single chunk can contain several events, even after the underlying fetch is aborted.
class HostedConversations extends ConversationClient {
  constructor(private readonly page: HostedPageScope, send: typeof fetch) {
    super("/api/crew", { transport: hostedTransport(page, "core", send) });
  }
  override async *events(id: string, options: Parameters<ConversationClient["events"]>[1] = {}) {
    const current = () => this.page.active && !this.page.signal?.aborted;
    for await (const event of super.events(id, {
      ...options,
      onReady: () => { if (current()) options.onReady?.(); },
      onInboxChange: () => { if (current()) options.onInboxChange?.(); },
    })) {
      if (!current()) return;
      yield event;
    }
  }
  override async readAttachmentContent(...args: Parameters<ConversationClient["readAttachmentContent"]>) {
    const value = await super.readAttachmentContent(...args);
    if (!this.page.active || this.page.signal?.aborted) throw new Error("Account changed");
    return value;
  }
}

/** Workspace IDs are only unique within a service. Keep each login's query and mutation
 * caches with the clients that own them, even when all resource IDs collide. */
export function createCrewConnection(scope?: HostedPageScope, send: typeof fetch = fetch) {
  const cache = new QueryClient({
    defaultOptions: { queries: { staleTime: 5_000, retry: 1 }, mutations: { retry: false } },
  });
  scope?.signal?.addEventListener("abort", () => cache.clear(), { once: true });
  return {
    cache,
    conversations: scope ? new HostedConversations(scope, send) : new ConversationClient(endpoint),
    localControl: new LocalControlClient(controlEndpoint, scope ? { transport: hostedTransport(scope, "control", send) } : undefined),
  };
}

// Bootstrap verifies and fixes one authority before importing the application.
export const connection = createCrewConnection(hostedPage());
export const { conversations, localControl } = connection;
