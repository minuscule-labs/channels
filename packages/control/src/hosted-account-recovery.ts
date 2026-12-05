import { join } from "node:path";
import { DrizzleLibSqlConversationStorage, localLibSqlUrl } from "@minu/channels-storage-drizzle";
import { DrizzleLibSqlRelayStorage, localRelayLibSqlUrl } from "@minu/channels-relay-storage-drizzle";
import { withExistingHostedState } from "./hosted-state.ts";
import { TeamAuth } from "./team-auth.ts";
import { TeamAccountAccess } from "./team-account.ts";

/** Offline only: opens existing marked state under the application's lifetime lock, never agents. */
export async function recoverHostedAccount(dataDirectory: string, accountName: string) {
  return withExistingHostedState(dataDirectory, async ({ directory, profile, key }) => {
    let publicStore: DrizzleLibSqlConversationStorage | undefined, privateStore: DrizzleLibSqlRelayStorage | undefined;
    try {
      publicStore = await DrizzleLibSqlConversationStorage.open({ url: localLibSqlUrl(join(directory, "channels.db")), existingOnly: true });
      privateStore = await DrizzleLibSqlRelayStorage.open({ url: localRelayLibSqlUrl(join(directory, "relay.db")), existingOnly: true });
      const authority = await privateStore.accountPrincipals.existingServiceIdentity(), bootstrap = await privateStore.teamAuth.bootstrap();
      if (!authority || authority.serviceId !== profile.serviceId || !bootstrap?.complete || bootstrap.workspaceId !== profile.workspaceId
        || !(await publicStore.getWorkspace(profile.workspaceId))) throw new Error("Hosted authority/profile mapping does not match existing state");
      const auth = new TeamAuth({ storage: privateStore.teamAuth, publicStorage: publicStore, origin: profile.origin, secret: key.toString("base64url") });
      return await new TeamAccountAccess(auth).issueReset(accountName);
    } finally {
      try { await privateStore?.close(); } finally { await publicStore?.close(); }
    }
  });
}
