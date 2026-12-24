import { randomBytes, randomUUID } from "node:crypto";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import type { AccountPrincipal, ResolvedAccountSession } from "@minu/channels-core";
import type { TeamAuthStorage } from "@minu/channels-relay-storage-drizzle";
import { AccountPrincipalResolver } from "./account-principal.ts";
import { TeamAuth, TeamAccessError, proofHash, recoveryCodeIdentifier, teamName, validProof, TEAM_AUTH_PROVIDER } from "./team-auth.ts";
import type { TeamAccount, TeamRecoveryInput, TeamRecoveryResult } from "./team-access-contracts.ts";

type Pin = { readonly sessionId: string; readonly principal: Readonly<AccountPrincipal> };
const purpose = "crew-password-reset-v1:";
function password(value: string) {
  if (typeof value !== "string" || value.length < 12 || value.length > 128) throw new TeamAccessError("invalid-input", 400, "Use a password of 12–128 characters.");
  return value;
}
/** Current-account operations. Private user.name is canonical; public names are a retryable projection. */
export class TeamAccountAccess {
  constructor(readonly auth: TeamAuth) {}
  private same(headers: Headers, initial: Pin, current: ResolvedAccountSession) {
    const a = initial.principal, b = current.principal;
    if (initial.sessionId !== current.sessionId || a.accountId !== b.accountId || a.identityId !== b.identityId || a.serviceId !== b.serviceId
      || headers.get("x-minu-team-account") !== b.accountId || headers.get("x-minu-team-service") !== b.serviceId) throw new TeamAccessError("unauthorized", 401, "Account changed. Sign in again.");
  }
  private async pin(headers: Headers, initial?: Pin): Promise<Pin> {
    const current = await this.auth.resolver.authenticate(headers);
    this.same(headers, initial ?? current, current); return initial ?? current;
  }
  private async current(headers: Headers, initial: Pin, store: TeamAuthStorage) {
    const resolver = new AccountPrincipalResolver({ storage: store.accounts, resources: this.auth.options.publicStorage,
      sessions: { verifySession: async () => {
        const row = await store.session(initial.sessionId);
        return row ? { providerId: TEAM_AUTH_PROVIDER, subject: row.userId, sessionId: row.id, expiresAt: row.expiresAt.toISOString() } : undefined;
      } } });
    const current = await resolver.authenticate(headers); this.same(headers, initial, current);
    const row = await store.session(current.sessionId), user = row && await store.user(row.userId);
    if (!user) throw new TeamAccessError("unauthorized", 401, "Sign in again.");
    return user;
  }
  private async project(identityId: string, name: string) {
    if (this.auth.options.projectHumanName) return this.auth.options.projectHumanName(identityId, name);
    const identity = await this.auth.options.publicStorage.getIdentity(identityId);
    if (identity?.displayName === name && identity.type === "human" && identity.status === "active") return;
    if (!await this.auth.options.publicStorage.updateHumanDisplayName(identityId, name, new Date(this.auth.now()).toISOString())) throw new TeamAccessError("forbidden", 403, "Account access is unavailable.");
  }
  async profile(headers: Headers, initial?: Pin): Promise<{ account: TeamAccount }> {
    const pin = await this.pin(headers, initial);
    return this.auth.options.storage.transaction(async store => {
      const user = await this.current(headers, pin, store);
      await this.project(pin.principal.identityId, user.name);
      await this.current(headers, pin, store);
      return { account: { accountName: user.username, displayName: user.name } };
    });
  }
  async saveProfile(headers: Headers, displayName: string, initial?: Pin, admit?: () => void): Promise<{ account: TeamAccount }> {
    const name = teamName(displayName), pin = await this.pin(headers, initial);
    return this.auth.options.storage.transaction(async store => {
      const user = await this.current(headers, pin, store);
      admit?.(); await store.setName(user.id, name, new Date(this.auth.now()));
      await this.project(pin.principal.identityId, name);
      await this.current(headers, pin, store);
      return { account: { accountName: user.username, displayName: name } };
    });
  }
  private async confirmPassword(headers: Headers, pin: Pin, store: TeamAuthStorage, currentPassword: string) {
    const user = await this.current(headers, pin, store);
    const credential = (await store.credentials(user.id)).find(row => row.providerId === "credential");
    if (!credential?.password || !await verifyPassword({ hash: credential.password, password: currentPassword })) {
      throw new TeamAccessError("invalid-input", 400, "Current password is incorrect.");
    }
    return this.current(headers, pin, store);
  }
  private async replacePassword(store: TeamAuthStorage, userId: string, hashed: string) {
    await store.setPassword(userId, hashed, new Date(this.auth.now()));
    await store.deleteResetProofs(userId);
    await store.deleteRecoveryCodes(userId);
    await store.deleteSessions(userId);
  }
  async changePassword(headers: Headers, currentPassword: string, newPassword: string, initial?: Pin, admit?: () => void) {
    const pin = await this.pin(headers, initial), hashed = await hashPassword(password(newPassword));
    password(currentPassword);
    await this.auth.options.storage.transaction(async store => {
      const user = await this.confirmPassword(headers, pin, store, currentPassword);
      admit?.();
      await this.replacePassword(store, user.id, hashed);
    });
    return { signedOut: true as const };
  }
  async generateRecoveryCode(headers: Headers, currentPassword: string, initial?: Pin, admit?: () => void): Promise<TeamRecoveryResult> {
    const pin = await this.pin(headers, initial);
    password(currentPassword);
    return this.auth.options.storage.transaction(async store => {
      const user = await this.confirmPassword(headers, pin, store, currentPassword);
      admit?.();
      return { recoveryCode: await this.auth.replaceRecoveryCode(store, user.id) };
    });
  }
  async recover(input: TeamRecoveryInput, admit?: () => void): Promise<TeamRecoveryResult> {
    const unavailable = () => new TeamAccessError("invalid-input", 400, "Check the account and recovery code.");
    const login = typeof input.login === "string" ? input.login.trim().toLowerCase() : "";
    const raw = typeof input.recoveryCode === "string" ? input.recoveryCode.replace(/[\s-]/g, "").toUpperCase() : "";
    if (!login || login.length > 254 || login.endsWith("@minucrew.invalid") || !/^[0-9A-F]{32}$/.test(raw)) throw unavailable();
    const identifier = recoveryCodeIdentifier(raw.match(/.{4}/g)!.join("-"));
    const hashed = await hashPassword(password(input.newPassword));
    // Look up the secret first. A login alone never selects or reveals an account.
    return this.auth.options.storage.transaction(async store => {
      const proof = await store.resetProof(identifier);
      if (!proof || proof.expiresAt.getTime() <= this.auth.now()) throw unavailable();
      const user = await this.activeUser(store, proof.value).catch(error => {
        if (error instanceof TeamAccessError && error.code === "forbidden") throw unavailable();
        throw error;
      });
      if (login !== user.username && login !== user.email) throw unavailable();
      admit?.();
      await this.replacePassword(store, user.id, hashed);
      return { recoveryCode: await this.auth.replaceRecoveryCode(store, user.id) };
    });
  }
  async signOutOthers(headers: Headers, initial?: Pin, admit?: () => void) {
    const pin = await this.pin(headers, initial);
    await this.auth.options.storage.transaction(async store => {
      const user = await this.current(headers, pin, store); admit?.(); await store.deleteOtherSessions(user.id, pin.sessionId);
    });
    return { revoked: true as const };
  }
  private async activeUser(store: TeamAuthStorage, userId: string) {
    const user = await store.user(userId), account = await store.accounts.getAccount(TEAM_AUTH_PROVIDER, userId);
    const identity = account && await this.auth.options.publicStorage.getIdentity(account.identityId);
    if (!user || account?.status !== "active" || identity?.type !== "human" || identity.status !== "active") throw new TeamAccessError("forbidden", 403, "Account recovery is unavailable.");
    return user;
  }
  /** Installation operator only. There is intentionally no issuance HTTP route. */
  async issueReset(accountName: string) {
    if (typeof accountName !== "string" || !/^[a-z][a-z0-9_-]{2,29}$/.test(accountName)) throw new TeamAccessError("invalid-input", 400, "Use the exact account name.");
    const token = randomBytes(32).toString("base64url"), now = new Date(this.auth.now()), expiresAt = new Date(this.auth.now() + 15 * 60_000);
    await this.auth.options.storage.transaction(async store => {
      const found = await store.userByName(accountName);
      if (!found) throw new TeamAccessError("not-found", 404, "Account unavailable.");
      const user = await this.activeUser(store, found.id);
      await store.deleteResetProofs(user.id);
      await store.createResetProof({ id: randomUUID(), identifier: purpose + proofHash(token), value: user.id, createdAt: now, updatedAt: now, expiresAt });
    });
    return { resetUrl: `${this.auth.origin}/team/reset#reset=${token}`, expiresAt: expiresAt.toISOString() };
  }
  async reset(token: string, newPassword: string, admit?: () => void) {
    if (!validProof(token)) throw new TeamAccessError("invalid-input", 400, "Reset link is unavailable.");
    const hashed = await hashPassword(password(newPassword));
    await this.auth.options.storage.transaction(async store => {
      const proof = await store.resetProof(purpose + proofHash(token));
      if (!proof || proof.expiresAt.getTime() <= this.auth.now()) throw new TeamAccessError("invalid-input", 400, "Reset link is unavailable.");
      const user = await this.activeUser(store, proof.value); admit?.();
      if (proof.expiresAt.getTime() <= this.auth.now()) throw new TeamAccessError("invalid-input", 400, "Reset link is unavailable.");
      await this.replacePassword(store, user.id, hashed);
    });
    return { reset: true as const };
  }
}
