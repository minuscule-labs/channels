import { SaveRecoveryCode } from "./team-recovery";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { TeamAccessError, teamAccessApi, type ScopedTeamAccess } from "../lib/team-access";

const message = (error: unknown) => error instanceof TeamAccessError ? error.message : "Couldn’t confirm the change. Check your account before retrying.";
const input = "settings-input";
export function AccountSettings({ client, onUnauthorized, onChanged, onDisplayName, expanded = false }: {
  expanded?: boolean; client: ScopedTeamAccess; onUnauthorized(): void; onChanged(): void;
  onDisplayName?(displayName: string): void;
}) {
  const [recoveryCode, setRecoveryCode] = useState<string>();
  const [open, setOpen] = useState(expanded), [name, setName] = useState(""), [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const alive = useRef(true), pending = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  async function run(operation: () => Promise<unknown>, done?: () => void) {
    if (pending.current) return; pending.current = true; setBusy(true); setError(""); setNotice("");
    try { await operation(); if (alive.current) done?.(); }
    catch (reason) { if (alive.current) { setError(message(reason)); if (reason instanceof TeamAccessError && reason.status === 401) onUnauthorized(); } }
    finally { pending.current = false; if (alive.current) setBusy(false); }
  }
  function showProfile(displayName: string) {
    if (!alive.current) return;
    setName(displayName);
    setLoaded(true);
    onDisplayName?.(displayName);
  }
  const load = () => run(async () => showProfile((await client.account()).account.displayName));
  useEffect(() => { if (open && !loaded) void load(); }, [open]);
  async function password(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = event.currentTarget, data = new FormData(form);
    const current = String(data.get("currentPassword") ?? ""), next = String(data.get("newPassword") ?? "");
    form.reset();
    await run(() => client.changePassword(current, next), onUnauthorized);
  }
  async function generateCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const current = String(new FormData(form).get("currentPassword") ?? "");
    form.reset();
    await run(async () => {
      const result = await client.generateRecoveryCode(current);
      if (alive.current) setRecoveryCode(result.recoveryCode);
    });
  }
  return <section aria-label="Account settings" className="rounded-xl border border-[var(--border)] bg-[var(--panel)] p-5">
    {!expanded && <button className="button-secondary" disabled={busy} onClick={() => { setOpen(value => !value); setRecoveryCode(undefined); }} aria-expanded={open}>Account settings</button>}
    {open && recoveryCode && <div className="mt-4 max-w-lg"><SaveRecoveryCode code={recoveryCode} onDone={() => setRecoveryCode(undefined)} /></div>}
    {open && !recoveryCode && <div className="mt-4 space-y-5"><h2 className="text-lg font-semibold">Your account</h2>
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}{notice && <p role="status" className="text-sm">{notice}</p>}
      {!loaded ? <button className="button-secondary" disabled={busy} onClick={() => void load()}>{busy ? "Loading account…" : "Reload account"}</button> : <form className="space-y-3" onSubmit={event => { event.preventDefault(); void run(async () => showProfile((await client.saveProfile(name)).account.displayName), () => { setNotice("Display name saved."); onChanged(); }); }}>
        <label className="grid gap-1 text-sm">Display name<input className={input} value={name} onChange={event => setName(event.target.value)} required maxLength={80} disabled={busy} /></label>
        <button className="button-primary" disabled={busy}>Save display name</button><button className="button-secondary ml-2" type="button" disabled={busy} onClick={() => void load()}>Refresh account</button>
      </form>}
      <form className="space-y-3 border-t border-[var(--border)] pt-4" onSubmit={event => void password(event)}><h3 className="font-medium">Change password</h3>
        <label className="grid gap-1 text-sm">Current password<input className={input} name="currentPassword" type="password" autoComplete="current-password" required minLength={12} maxLength={128} disabled={busy} /></label>
        <label className="grid gap-1 text-sm">New password<input className={input} name="newPassword" type="password" autoComplete="new-password" required minLength={12} maxLength={128} disabled={busy} /></label>
        <p className="text-xs text-[var(--muted)]">This invalidates your recovery code and signs out every session, including this one. Sign in again with your new password. If the response is interrupted, try the new password before retrying.</p>
        <button className="button-primary" disabled={busy}>Change password and sign out</button>
      </form>
      <details className="border-t border-[var(--border)] pt-4">
        <summary className="cursor-pointer font-medium">Recovery code</summary>
        <form className="mt-3 space-y-3" onSubmit={generateCode}>
          <p className="text-sm text-[var(--muted)]">Reset a forgotten password without email. Generating a new code invalidates your previous one immediately.</p>
          <label className="grid gap-1 text-sm">Confirm your password<input className={input} name="currentPassword" type="password" autoComplete="current-password" required minLength={12} maxLength={128} disabled={busy} /></label>
          <button className="button-secondary" disabled={busy}>Generate recovery code</button>
        </form>
      </details>
      <div className="border-t border-[var(--border)] pt-4"><button className="button-secondary" disabled={busy} onClick={() => void run(() => client.signOutOthers(), () => setNotice("Other sessions signed out. This session stays signed in."))}>Sign out other sessions</button></div>
    </div>}
  </section>;
}

export function ResetAccount({ token, accountName, onReset, onSignOut, onComplete }: { token?: string; accountName?: string; onReset(): void; onSignOut(): Promise<void>; onComplete(): void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [complete, setComplete] = useState(false);
  const pending = useRef(false), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!token || pending.current) return;
    const form = event.currentTarget, next = String(new FormData(form).get("newPassword") ?? ""); form.reset();
    pending.current = true; setBusy(true); setError("");
    try { await teamAccessApi.reset(token, next); if (alive.current) { setComplete(true); onReset(); } }
    catch (reason) { if (alive.current) setError(message(reason)); }
    finally { pending.current = false; if (alive.current) setBusy(false); }
  }
  return <><h1 className="text-xl font-semibold">{complete ? "Password reset" : "Reset your password"}</h1>
    {complete ? <div className="mt-4 space-y-4"><p>Your password was changed and all sessions were signed out. Generate a new recovery code in Account settings.</p>{accountName && <p className="text-sm">This browser is signed in as @{accountName}. Continue with that account, or sign out to use another account.</p>}<button className="button-primary" onClick={onComplete}>{accountName ? `Continue as @${accountName}` : "Go to sign in"}</button>{accountName && <button className="button-secondary" onClick={() => void onSignOut().then(onComplete)}>Sign out and use another account</button>}</div> : !token ? <p className="mt-3 text-sm">Reopen the complete reset link from the person running this server. Links expire after 15 minutes and can be used once.</p> : <form className="mt-4 space-y-4" onSubmit={event => void submit(event)}>
      <p className="text-sm text-[var(--muted)]">Choose a new password of 12–128 characters. This signs out all sessions. If the response is interrupted, try signing in with the new password. Request another link if needed.</p>
      <label className="grid gap-1 text-sm">New password<input className={input} name="newPassword" type="password" autoComplete="new-password" required minLength={12} maxLength={128} disabled={busy} /></label>
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}<button className="button-primary" disabled={busy}>{busy ? "Resetting…" : "Reset password"}</button>
      <a className="ml-3 text-sm underline" href="/team/sign-in">Go to sign in</a>
    </form>}
  </>;
}
