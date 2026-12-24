import { useEffect, useRef, useState, type FormEvent } from "react";
import { TeamAccessError, teamAccessApi } from "../lib/team-access";

export function SaveRecoveryCode({ code, onDone, onHide = onDone, reset = false }: { code: string; onDone(): void; onHide?(): void; reset?: boolean }) {
  const [notice, setNotice] = useState("");
  const field = useRef<HTMLElement>(null);
  useEffect(() => {
    // A return from the browser's back/forward cache must not reveal a dismissed secret.
    window.addEventListener("pagehide", onHide);
    return () => window.removeEventListener("pagehide", onHide);
  }, [onHide]);

  async function copy() {
    try { await navigator.clipboard.writeText(code); setNotice("Copied. Save it in your password manager."); }
    catch {
      const selection = window.getSelection();
      if (field.current) selection?.selectAllChildren(field.current);
      setNotice("Select the code and copy it manually.");
    }
  }

  return <section aria-label="Save recovery code" className="space-y-4">
    {reset && <p role="status" className="text-sm text-[var(--success)]">Password reset. All sessions for this account have been signed out.</p>}
    <h2 className="text-xl font-semibold tracking-tight">{reset ? "Save your new recovery code" : "Save your recovery code"}</h2>
    <p className="text-sm text-[var(--muted)]">Store this code in your password manager. You’ll need it if you forget your password. Anyone with this code and your username can reset your password.</p>
    <div className="rounded-lg border border-[var(--border)] bg-[var(--bg)] p-4">
      <code ref={field} className="block select-all break-words font-mono text-sm leading-6 tracking-wide">{code}</code>
      <button className="button-secondary mt-3" type="button" onClick={() => void copy()}>Copy code</button>
      {notice && <p role="status" className="mt-2 text-xs">{notice}</p>}
    </div>
    <p className="text-xs text-[var(--muted)]">Shown only once. You can replace it in Account settings.</p>
    <button className="button-primary h-10 w-full text-sm! text-[var(--panel)]!" type="button" onClick={onDone}>{reset ? "Go to sign in" : "I’ve saved my code"}</button>
  </section>;
}

export function RecoverAccount({ onBack }: { onBack(): void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [replacement, setReplacement] = useState<string>();
  const pending = useRef(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const data = new FormData(event.currentTarget);
    const newPassword = String(data.get("newPassword"));
    if (data.get("confirmPassword") !== newPassword) { setError("The passwords don’t match."); return; }
    pending.current = true;
    setBusy(true); setError("");
    try {
      const result = await teamAccessApi.recover({ login: String(data.get("login")), recoveryCode: String(data.get("recoveryCode")), newPassword });
      setReplacement(result.recoveryCode);
    } catch (reason) {
      setError(reason instanceof TeamAccessError && reason.status < 500 ? reason.message
        : "Couldn’t confirm the reset. Try signing in with your new password before trying again.");
    } finally { pending.current = false; setBusy(false); }
  }
  if (replacement) return <SaveRecoveryCode code={replacement} onDone={onBack} reset />;
  return <form className="space-y-4" onSubmit={submit}>
    <h1 className="text-xl font-semibold">Recover your account</h1>
    <p className="text-sm text-[var(--muted)]">Enter the recovery code you saved. Resetting your password signs you out on every device and replaces the code.</p>
    <label className="grid gap-1 text-sm">Email or username
      <input className="settings-input" name="login" autoComplete="username" autoCapitalize="none" maxLength={254} spellCheck={false} disabled={busy} required autoFocus />
    </label>
    <label className="grid gap-1 text-sm">Recovery code
      <input className="settings-input" name="recoveryCode" type="password" autoComplete="off" maxLength={64} disabled={busy} required />
    </label>
    <label className="grid gap-1 text-sm">New password
      <input className="settings-input" name="newPassword" type="password" autoComplete="new-password" required minLength={12} maxLength={128} placeholder="At least 12 characters" disabled={busy} />
    </label>
    <label className="grid gap-1 text-sm">Confirm new password
      <input className="settings-input" name="confirmPassword" type="password" autoComplete="new-password" required minLength={12} maxLength={128} disabled={busy} />
    </label>
    {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
    <div className="flex gap-3">
      <button type="button" className="button-secondary h-10" disabled={busy} onClick={onBack}>Back to sign in</button>
      <button type="submit" className="button-primary h-10 flex-1 text-[var(--panel)]!" disabled={busy}>{busy ? "Resetting…" : "Reset password"}</button>
    </div>
    <p className="text-sm text-[var(--muted)]">No code? Ask the person running this Crew server for a private reset link.</p>
  </form>;
}
