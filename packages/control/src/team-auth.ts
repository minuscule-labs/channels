import { createHash, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { betterAuth } from "better-auth";
import { isAPIError } from "better-auth/api";
import { username } from "better-auth/plugins/username";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { createResourceId, type ConversationStorage, type TeamJoinStorage, type TeamJoinRequest } from "@minu/channels-core";
import { TeamAuthStorage, teamAuthAdapterSchema } from "@minu/channels-relay-storage-drizzle";
import { AccountAccessError, AccountPrincipalResolver } from "./account-principal.ts";
import type { TeamAccessErrorBody, TeamAccountInput, TeamCredentials, TeamSignInInput, TeamRegisterInput, TeamRegistrationResult, TeamSession, TeamSetupInput, TeamSetupPreview, TeamSetupResult, TeamSignInResult, TeamStatus } from "./team-access-contracts.ts";

export const TEAM_AUTH_PROVIDER = "team-password-v1";
export const proofHash = (token: string) => createHash("sha256").update(token).digest("hex");
export const recoveryCodeIdentifier = (code: string) => "crew-recovery-code-v1:" + proofHash(code);
export class TeamAccessError extends Error {
  constructor(readonly code: TeamAccessErrorBody["code"], readonly status: number, message: string) { super(message); this.name = "TeamAccessError"; }
}
export interface TeamAuthResponse<T> { value: T; setCookies: string[] }
export type TeamPublicStorage = ConversationStorage & TeamJoinStorage;
export const teamHandle = (identityId: string) => `u_${createHash("sha256").update(identityId).digest("hex").slice(0, 24)}`;
const emailSchema = z.email().max(254);
function loginEmail(value: unknown): string {
  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  // Placeholder addresses for username-only accounts must never become login aliases.
  if (!emailSchema.safeParse(email).success || email.endsWith("@minucrew.invalid")) {
    throw new TeamAccessError("invalid-input", 400, "Enter a valid email address.");
  }
  return email;
}
function loginPassword(value: unknown): string {
  if (typeof value !== "string" || value.length < 12 || value.length > 128) {
    throw new TeamAccessError("invalid-input", 400, "Use a password of 12–128 characters.");
  }
  return value;
}
export function validateTeamCredentials(input: TeamCredentials): TeamCredentials {
  if (typeof input.accountName !== "string" || !/^[a-z][a-z0-9_-]{2,29}$/i.test(input.accountName)) {
    throw new TeamAccessError("invalid-input", 400, "Choose a username of 3–30 characters starting with a letter.");
  }
  return { accountName: input.accountName.toLowerCase(), password: loginPassword(input.password) };
}
export function teamName(name: string): string {
  if (typeof name !== "string" || !name.trim() || name.trim().length > 80 || /[\u0000-\u001f\u007f]/.test(name)) throw new TeamAccessError("invalid-input", 400, "Enter a name of 1–80 characters.");
  return name.trim();
}
export function validProof(token: string): boolean { return typeof token === "string" && /^[a-zA-Z0-9_-]{43}$/.test(token); }

/** Account/session foundation only. It never exposes Better Auth's public handler. */
export class TeamAuth {
  readonly resolver: AccountPrincipalResolver;
  readonly origin: string;
  readonly now: () => number;
  constructor(readonly options: { storage: TeamAuthStorage; publicStorage: TeamPublicStorage; origin: string; secret: string; now?: () => number; projectHumanName?(identityId: string, name: string): Promise<void> }) {
    const url = new URL(options.origin);
    if (url.origin !== options.origin || url.username || url.password || (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))) || Buffer.byteLength(options.secret) < 32) {
      throw new Error("Team authentication requires an approved HTTPS origin (or a loopback fixture) and private stable secret");
    }
    this.origin = url.origin; this.now = options.now ?? Date.now;
    this.resolver = new AccountPrincipalResolver({ storage: options.storage.accounts, resources: options.publicStorage,
      sessions: { verifySession: async headers => {
        const result = await this.library(options.storage).api.getSession({ headers: this.headers(headers.get("cookie") ?? undefined) });
        return result ? { providerId: TEAM_AUTH_PROVIDER, subject: result.user.id, sessionId: result.session.id, expiresAt: result.session.expiresAt.toISOString() } : undefined;
      } } });
  }
  headers(cookie?: string): Headers { const headers = new Headers({ origin: this.origin }); if (cookie) headers.set("cookie", cookie); return headers; }
  library(store: TeamAuthStorage, allowSignUp = false) {
    return betterAuth({ appName: "MinuCrew", baseURL: this.origin, basePath: "/team/auth-internal", secret: this.options.secret,
      trustedOrigins: [this.origin], database: drizzleAdapter(store.database, { provider: "sqlite", schema: teamAuthAdapterSchema, transaction: false }),
      plugins: [username({ displayUsername: false, immutableUsername: true, minUsernameLength: 3, maxUsernameLength: 30, usernameValidator: value => /^[a-z][a-z0-9_-]{2,29}$/.test(value) })],
      emailAndPassword: { enabled: true, disableSignUp: !allowSignUp, autoSignIn: false, minPasswordLength: 12, maxPasswordLength: 128 },
      session: { expiresIn: 30 * 24 * 60 * 60, updateAge: 24 * 60 * 60, cookieCache: { enabled: false } },
      advanced: { cookiePrefix: `minucrew_team_${proofHash(this.options.secret).slice(0, 16)}`, defaultCookieAttributes: { httpOnly: true, sameSite: "strict", secure: this.origin.startsWith("https:"), path: "/" } },
      logger: { disabled: true }, telemetry: { enabled: false },
    });
  }
  /** Operator-only in-process operation. No network endpoint issues a setup proof. */
  async issueSetupProof(): Promise<{ token: string; expiresAt: string }> {
    const token = randomBytes(32).toString("base64url"), expiresAt = new Date(this.now() + 10 * 60_000).toISOString();
    await this.options.storage.transaction(async store => {
      if ((await store.bootstrap())?.complete) throw new TeamAccessError("conflict", 409, "Team setup is already complete.");
      await store.initializeBootstrap();
      await store.updateBootstrap({ proofHash: proofHash(token), proofExpiresAt: expiresAt });
    });
    return { token, expiresAt };
  }
  private setupTimeRemaining(bootstrap: Awaited<ReturnType<TeamAuthStorage["bootstrap"]>>, proof: string): number {
    const remainingMs = bootstrap?.proofExpiresAt ? Date.parse(bootstrap.proofExpiresAt) - this.now() : 0;
    if (!bootstrap || bootstrap.complete || !validProof(proof) || bootstrap.proofHash !== proofHash(proof)
      || !Number.isFinite(remainingMs) || remainingMs <= 0) {
      throw new TeamAccessError("forbidden", 403, "Setup link is invalid, expired or already used.");
    }
    return remainingMs;
  }

  /** Read-only hint for the wizard. Setup still checks the proof inside the write transaction. */
  async previewSetup(proof: string): Promise<TeamSetupPreview> {
    return { remainingMs: this.setupTimeRemaining(await this.options.storage.bootstrap(), proof) };
  }

  async ensureHuman(userId: string): Promise<void> {
    const record = await this.options.storage.provisioning(userId), user = await this.options.storage.user(userId);
    if (!record || !user) throw new TeamAccessError("unavailable", 503, "Account setup is incomplete.");
    let identity = await this.options.publicStorage.getIdentity(record.identityId);
    if (!identity) {
      try { await this.options.publicStorage.createIdentity({ id: record.identityId, type: "human", status: "active", displayName: user.name, createdAt: record.createdAt, updatedAt: record.createdAt }); }
      catch { /* Another same-account recovery may have created this exact stable ID. */ }
      identity = await this.options.publicStorage.getIdentity(record.identityId);
    }
    if (!identity || identity.type !== "human" || identity.status !== "active") throw new TeamAccessError("forbidden", 403, "Account access is unavailable.");
  }
  /** Caller holds the private write transaction. Only the initial response carries the plaintext. */
  async replaceRecoveryCode(store: TeamAuthStorage, userId: string): Promise<string> {
    const code = randomBytes(16).toString("hex").toUpperCase().match(/.{4}/g)!.join("-");
    const now = new Date(this.now());
    await store.deleteRecoveryCodes(userId);
    // Saved codes last until used, replaced, or revoked. Verification storage requires a date.
    await store.createResetProof({ id: randomUUID(), identifier: recoveryCodeIdentifier(code), value: userId,
      expiresAt: new Date("9999-12-31T00:00:00Z"), createdAt: now, updatedAt: now });
    return code;
  }
  private async createAccount(store: TeamAuthStorage, input: TeamAccountInput, sourceId: string) {
    const result = await this.library(store, true).api.signUpEmail({ body: { username: input.accountName, email: input.email ?? `${randomUUID()}@minucrew.invalid`, password: input.password, name: input.displayName } });
    // With autoSignIn disabled, Better Auth can return a synthetic user for a duplicate email.
    // Only a durable user matching the requested username can receive an identity.
    if ((await store.user(result.user.id))?.username !== input.accountName) {
      throw new TeamAccessError("conflict", 409, "Username or email is unavailable. Sign in if this is your account.");
    }
    const identityId = createResourceId("identity"), createdAt = new Date(this.now()).toISOString();
    await store.createProvisioning({ userId: result.user.id, identityId, sourceId, createdAt });
    await store.accounts.bindAccount({ providerId: TEAM_AUTH_PROVIDER, subject: result.user.id, identityId });
    return result.user.id;
  }
  async setup(input: TeamSetupInput): Promise<TeamAuthResponse<TeamSetupResult>> {
    const email = input.email === undefined ? undefined : loginEmail(input.email);
    const credentials = validateTeamCredentials(input), displayName = teamName(input.displayName), workspaceName = teamName(input.workspaceName);
    let userId: string, recoveryCode: string | undefined;
    try {
      userId = await this.options.storage.transaction(async store => {
        const bootstrap = await store.bootstrap();
        const check = () => this.setupTimeRemaining(bootstrap, input.proof);
        check();
        if (bootstrap!.userId) {
          const { user } = await this.library(store).api.signInUsername({ body: { username: credentials.accountName, password: credentials.password } });
          if (user.id !== bootstrap!.userId || (email !== undefined && email !== user.email) || workspaceName !== bootstrap!.workspaceName) throw new TeamAccessError("conflict", 409, "Continue setup with the original owner account and workspace name.");
          check(); return user.id;
        }
        const userId = await this.createAccount(store, { ...credentials, email, displayName }, "operator-setup"); check();
        if (input.requestRecoveryCode === true) recoveryCode = await this.replaceRecoveryCode(store, userId);
        await store.updateBootstrap({ userId, workspaceId: createResourceId("workspace"), workspaceName, admittedAt: new Date(this.now()).toISOString() });
        return userId;
      });
    } catch (error) { this.credentialError(error, "Unable to create or resume this owner account."); }
    await this.ensureHuman(userId!);
    const bootstrap = (await this.options.storage.bootstrap())!, account = (await this.options.storage.accounts.getAccount(TEAM_AUTH_PROVIDER, userId!))!;
    const timestamp = bootstrap.admittedAt!;
    const request: TeamJoinRequest = { id: `bootstrap:${(await this.options.storage.accounts.getServiceIdentity()).serviceId}`, expiresAt: bootstrap.proofExpiresAt!,
      bootstrapWorkspace: { id: bootstrap.workspaceId!, slug: `team-${bootstrap.workspaceId!.slice(-16)}`, name: bootstrap.workspaceName!, status: "active", createdAt: timestamp, updatedAt: timestamp },
      member: { workspaceId: bootstrap.workspaceId!, identityId: account.identityId, mentionHandle: teamHandle(account.identityId), accessRole: "owner", status: "active", joinedAt: timestamp, updatedAt: timestamp } };
    const joined = await this.options.publicStorage.commitTeamJoin(request);
    if (joined.state === "removed") throw new TeamAccessError("conflict", 409, "Owner membership is no longer available.");
    await this.options.storage.updateBootstrap({ complete: true, proofHash: null, proofExpiresAt: null });
    const signedIn = await this.signIn(credentials);
    return { ...signedIn, value: { ...signedIn.value, ...(recoveryCode && { recoveryCode }), workspace: { id: bootstrap.workspaceId!, name: bootstrap.workspaceName!, role: "owner" } } };
  }
  private async requireInvitationIssuer(invite: { workspaceId: string; issuerIdentityId: string; role: "admin" | "member" }): Promise<void> {
    const store = this.options.publicStorage;
    const [workspace, issuer, member] = await Promise.all([store.getWorkspace(invite.workspaceId), store.getIdentity(invite.issuerIdentityId), store.getWorkspaceMember(invite.workspaceId, invite.issuerIdentityId)]);
    if (workspace?.status !== "active" || issuer?.type !== "human" || issuer.status !== "active" || member?.status !== "active" || !["owner", "admin"].includes(member.accessRole)
      || (invite.role === "admin" && member.accessRole !== "owner")) throw new TeamAccessError("forbidden", 403, "Invitation is no longer authorized.");
  }
  async register(input: TeamRegisterInput): Promise<TeamAuthResponse<TeamRegistrationResult>> {
    const email = input.email === undefined ? undefined : loginEmail(input.email);
    const credentials = validateTeamCredentials(input), displayName = teamName(input.displayName);
    if (!validProof(input.token)) throw new TeamAccessError("not-found", 404, "Invitation unavailable.");
    let userId: string, recoveryCode: string | undefined;
    try {
      userId = await this.options.storage.transaction(async store => {
        const invite = await store.invitationByHash(proofHash(input.token));
        if (!invite || invite.revokedAt || Date.parse(invite.expiresAt) <= this.now()) throw new TeamAccessError("forbidden", 403, "Invitation unavailable.");
        if (!invite.claimedUserId) await this.requireInvitationIssuer(invite);
        const existing = await store.userByName(credentials.accountName);
        if (existing) {
          const provision = await store.provisioning(existing.id);
          if (provision?.sourceId !== invite.id || (email !== undefined && email !== existing.email)) throw new TeamAccessError("conflict", 409, "Username or email is unavailable. Sign in if this is your account.");
          const login = await this.library(store).api.signInUsername({ body: { username: credentials.accountName, password: credentials.password } });
          if (invite.claimedUserId && invite.claimedUserId !== login.user.id) throw new TeamAccessError("invitation-used", 409, "Invitation has already been used.");
          return login.user.id;
        }
        if (invite.claimedUserId) throw new TeamAccessError("invitation-used", 409, "Invitation has already been used.");
        const id = await this.createAccount(store, { ...credentials, email, displayName }, invite.id);
        if (input.requestRecoveryCode === true) recoveryCode = await this.replaceRecoveryCode(store, id);
        await this.requireInvitationIssuer(invite);
        if (Date.parse(invite.expiresAt) <= this.now()) throw new TeamAccessError("invitation-expired", 410, "Invitation has expired.");
        return id;
      });
    } catch (error) { this.credentialError(error, "Unable to create this account."); }
    await this.ensureHuman(userId!);
    const signedIn = await this.signIn(credentials);
    return recoveryCode ? { ...signedIn, value: { ...signedIn.value, recoveryCode } } : signedIn;
  }
  private credentialError(error: unknown, message: string): never {
    if (error instanceof TeamAccessError) throw error;
    if (isAPIError(error) && error.statusCode < 500) throw new TeamAccessError("invalid-input", 400, message);
    throw new TeamAccessError("unavailable", 503, "Account service is temporarily unavailable.");
  }
  async signIn(input: TeamSignInInput): Promise<TeamAuthResponse<TeamSignInResult>> {
    const credentials = "email" in input
      ? { email: loginEmail(input.email), password: loginPassword(input.password) }
      : validateTeamCredentials(input);
    try {
      // Credential verification and session insertion serialize with password replacement/revocation.
      const login = await this.options.storage.transaction(async store => {
        const { api } = this.library(store);
        const options = { headers: this.headers(), returnHeaders: true } as const;
        return "email" in credentials
          ? api.signInEmail({ ...options, body: credentials })
          : api.signInUsername({ ...options, body: { username: credentials.accountName, password: credentials.password } });
      });
      await this.ensureHuman(login.response.user.id);
      const cookies = login.headers.getSetCookie(), cookie = cookies.map(value => value.split(";", 1)[0]).join("; ");
      const session = await this.requireSession(this.headers(cookie));
      return { value: { session }, setCookies: cookies };
    } catch (error) {
      if (error instanceof TeamAccessError) throw error;
      if ((isAPIError(error) && error.statusCode < 500) || (error instanceof AccountAccessError && error.code !== "unavailable")) throw new TeamAccessError("unauthorized", 401, "Email, username or password is incorrect.");
      throw new TeamAccessError("unavailable", 503, "Sign-in is temporarily unavailable.");
    }
  }
  async requireSession(headers: Headers): Promise<TeamSession> {
    const resolved = await this.resolver.authenticate(headers);
    const verified = await this.library(this.options.storage).api.getSession({ headers: this.headers(headers.get("cookie") ?? undefined) });
    const user = verified ? await this.options.storage.user(verified.user.id) : undefined;
    if (!user || Date.parse(resolved.expiresAt) <= Date.now()) throw new TeamAccessError("unauthorized", 401, "Sign in to continue.");
    return { principal: resolved.principal, account: { accountName: user.username, displayName: user.name }, expiresAt: resolved.expiresAt };
  }
  async status(headers: Headers): Promise<TeamAuthResponse<TeamStatus>> {
    const setupRequired = !(await this.options.storage.bootstrap())?.complete;
    const raw = await this.library(this.options.storage).api.getSession({ headers: this.headers(headers.get("cookie") ?? undefined), returnHeaders: true });
    let session: TeamSession | null = null;
    if (raw.response) { try { session = await this.requireSession(headers); } catch { /* expired/revoked/disabled sessions remain signed out */ } }
    return { value: { setupRequired, session }, setCookies: raw.headers.getSetCookie() };
  }
  async signOut(headers: Headers): Promise<TeamAuthResponse<{ signedOut: true }>> {
    const result = await this.options.storage.transaction(async store => {
      const library = this.library(store), credentials = this.headers(headers.get("cookie") ?? undefined);
      const verified = await library.api.getSession({ headers: credentials });
      const result = await library.api.signOut({ headers: credentials, returnHeaders: true });
      // BetterAuth intentionally catches deletion errors. Its success alone is not
      // evidence that the signed cookie's durable session was actually revoked.
      if (verified && await store.session(verified.session.id)) throw new TeamAccessError("unavailable", 503, "Unable to confirm sign-out. Try again.");
      return result;
    });
    return { value: { signedOut: true }, setCookies: result.headers.getSetCookie() };
  }
}
