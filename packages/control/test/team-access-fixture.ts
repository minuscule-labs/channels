import type { TestContext } from "node:test";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { DrizzleLibSqlRelayStorage, localRelayLibSqlUrl } from "@minu/channels-relay-storage-drizzle";
import { DrizzleLibSqlConversationStorage } from "@minu/channels-storage-drizzle";
import { TeamAuth, type TeamAuthResponse } from "../src/team-auth.ts";
import { TeamMembership } from "../src/team-membership.ts";
import type { TeamSession } from "../src/team-access-contracts.ts";

export const ownerInput = { accountName: "owner", password: "trusted owner password 123", displayName: "Owner", workspaceName: "Engineering" };
export function cookie(result: TeamAuthResponse<unknown>) { return result.setCookies.map(value => value.split(";", 1)[0]).join("; "); }
export function requestHeaders(session: TeamSession, cookieValue: string, origin: string) {
  return { cookie: cookieValue, origin, "content-type": "application/json", "x-minu-team-account": session.principal.accountId, "x-minu-team-service": session.principal.serviceId };
}
export async function teamFixture(t: TestContext, origin = "http://127.0.0.1:59432") {
  const directory = await mkdtemp(join(tmpdir(), "crew-team-access-")), privateUrl = localRelayLibSqlUrl(join(directory, "private.db")), publicUrl = `file:${join(directory, "public.db")}`;
  const secret = randomBytes(32).toString("base64url");
  const privateStores = new Set<DrizzleLibSqlRelayStorage>(), publicStores = new Set<DrizzleLibSqlConversationStorage>();
  let offset = 0;
  async function open() {
    const privateStore = await DrizzleLibSqlRelayStorage.open({ url: privateUrl }), publicStore = await DrizzleLibSqlConversationStorage.open({ url: publicUrl });
    privateStores.add(privateStore); publicStores.add(publicStore);
    const auth = new TeamAuth({ storage: privateStore.teamAuth, publicStorage: publicStore, origin, secret, now: () => Date.now() + offset });
    return { auth, membership: new TeamMembership(auth), privateStore, publicStore };
  }
  t.after(async () => { for (const store of privateStores) await store.close(); for (const store of publicStores) await store.close(); await rm(directory, { recursive: true, force: true }); });
  const initial = await open();
  const bootstrap = async () => initial.auth.setup({ ...ownerInput, proof: (await initial.auth.issueSetupProof()).token });
  const webDirectory = join(directory, "web"); await mkdir(join(webDirectory, "assets"), { recursive: true });
  await writeFile(join(webDirectory, "team.html"), "<!doctype html><title>MinuCrew team</title>");
  await writeFile(join(webDirectory, "assets", "team.js"), "/* team asset */");
  await writeFile(join(webDirectory, "private.js"), "PRIVATE_ROOT_ASSET");
  return { ...initial, directory, webDirectory, open, bootstrap, advance: (ms: number) => { offset += ms; } };
}
