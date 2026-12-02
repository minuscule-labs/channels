import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DrizzleLibSqlConversationStorage, localLibSqlUrl } from "../../storage-drizzle/dist/src/storage.js";
import { DrizzleLibSqlRelayStorage, localRelayLibSqlUrl } from "../../relay-storage-drizzle/dist/src/storage.js";
import { TeamAuth } from "../../control/dist/src/team-auth.js";
import { TeamMembership } from "../../control/dist/src/team-membership.js";
import { createHostedServer } from "../../control/dist/src/hosted-server.js";
import { ConversationService } from "../../core/dist/src/conversation-service.js";

const port = Number(process.env.MINU_TEST_TEAM_PORT ?? 59432);
const fixturePort = Number(process.env.MINU_TEST_TEAM_FIXTURE_PORT ?? 59433);
const origin = `http://127.0.0.1:${port}`;
const directory = await mkdtemp(join(tmpdir(), "crew-team-browser-"));
const secret = randomBytes(32).toString("base64url");
let collaboration, privateStore, auth, access, setupUrl;
let clockBase = Date.now(), clockOffsetMs = 0, failNextInviteJoin = false, failedInviteJoins = 0, inviteJoinCommits = 0;
async function open() {
  collaboration = await DrizzleLibSqlConversationStorage.open({ url: localLibSqlUrl(join(directory, "conversations.db")) });
  const commitJoin = collaboration.commitTeamJoin.bind(collaboration);
  collaboration.commitTeamJoin = async input => {
    if (input.id.startsWith("invite:") && failNextInviteJoin) {
      failNextInviteJoin = false; failedInviteJoins++;
      throw new Error("Disposable fixture public-join interruption");
    }
    const result = await commitJoin(input);
    if (input.id.startsWith("invite:") && result.state === "joined") inviteJoinCommits++;
    return result;
  };
  privateStore = await DrizzleLibSqlRelayStorage.open({ url: localRelayLibSqlUrl(join(directory, "private.db")) });
  auth = new TeamAuth({ storage: privateStore.teamAuth, publicStorage: collaboration, origin, secret, now: () => clockBase + clockOffsetMs });
  access = await createHostedServer({ service: new ConversationService(collaboration), auth, membership: new TeamMembership(auth), origin, webDirectory: fileURLToPath(new URL("../dist", import.meta.url)), host: "127.0.0.1", port });
}
async function close() { await access?.close(); await privateStore?.close(); await collaboration?.close(); }
await open();
async function setupLink() {
  const setup = await auth.issueSetupProof();
  setupUrl = `${origin}/team/setup#setup=${setup.token}`;
}
await setupLink();
const fixture = createServer(async (request, response) => {
  try {
    const url = new URL(request.url ?? "/", "http://fixture.local");
    response.setHeader("content-type", "application/json"); response.setHeader("cache-control", "no-store");
    if (request.method === "GET" && url.pathname === "/ready") { response.end(JSON.stringify({ ready: true })); return; }
    if (request.method === "GET" && url.pathname === "/setup") { response.end(JSON.stringify({ setupUrl })); return; }
    if (request.method === "POST" && url.pathname === "/restart") { await close(); await open(); response.end(JSON.stringify({ restarted: true })); return; }
    if (request.method === "POST" && url.pathname === "/reset") {
      await close(); await rm(directory, { recursive: true, force: true }); await mkdir(directory);
      clockBase = Date.now(); clockOffsetMs = 0; failNextInviteJoin = false; failedInviteJoins = 0; inviteJoinCommits = 0;
      await open(); await setupLink(); response.end(JSON.stringify({ reset: true })); return;
    }
    if (request.method === "POST" && url.pathname === "/advance") {
      const chunks = []; let size = 0;
      for await (const chunk of request) { size += Buffer.byteLength(chunk); if (size > 1024) throw new Error("Fixture body too large"); chunks.push(Buffer.from(chunk)); }
      const { milliseconds } = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (!Number.isInteger(milliseconds) || milliseconds < 0 || milliseconds > 7_200_000) throw new Error("Invalid fixture clock advance");
      clockOffsetMs += milliseconds; response.end(JSON.stringify({ now: clockBase + clockOffsetMs })); return;
    }
    if (request.method === "POST" && url.pathname === "/fail-next-invite-join") { failNextInviteJoin = true; response.end(JSON.stringify({ armed: true })); return; }
    if (request.method === "GET" && url.pathname === "/join-metrics") { response.end(JSON.stringify({ failedInviteJoins, inviteJoinCommits })); return; }
    response.writeHead(404).end(JSON.stringify({ error: "Unknown fixture operation" }));
  } catch { response.writeHead(500).end(JSON.stringify({ error: "Fixture operation failed" })); }
});
await new Promise(resolve => fixture.listen(fixturePort, "127.0.0.1", resolve));
let stopping = false;
async function stop() {
  if (stopping) return; stopping = true;
  await new Promise(resolve => fixture.close(resolve)); await close(); await rm(directory, { recursive: true, force: true }); process.exit(0);
}
process.once("SIGTERM", () => void stop()); process.once("SIGINT", () => void stop());
