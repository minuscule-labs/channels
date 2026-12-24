import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { teamAccessApi, TeamAccessError } from "../lib/team-access";
import type { TeamRegisterInput, TeamSetupInput, TeamSignInInput } from "@minu/channels-control/team-access-contracts";

export type AccountSubmission =
  | { mode: "sign-in"; input: TeamSignInInput }
  | { mode: "register"; input: Omit<TeamRegisterInput, "token"> }
  | { mode: "setup"; input: Omit<TeamSetupInput, "proof"> };

function suggestUsername(name: string) {
  const slug = name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/^[^a-z]+/, "").replace(/[^a-z0-9]+/g, "-").slice(0, 30).replace(/-$/, "");
  return slug.length >= 3 ? slug : "";
}

export function OwnerSetup({ proof, busy, error, onSubmit }: {
  proof: string; busy: boolean; error: ReactNode; onSubmit(submission: AccountSubmission): Promise<boolean>;
}) {
  const [attempt, setAttempt] = useState(0);
  const [failure, setFailure] = useState<"invalid" | "retry">();
  const [seconds, setSeconds] = useState<number>();
  const deadline = useRef(0);

  useEffect(() => {
    const controller = new AbortController();
    const start = Date.now();
    let timer: number | undefined;
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((deadline.current - Date.now()) / 1000));
      setSeconds(remaining);
      if (!remaining) window.clearInterval(timer);
    };
    void teamAccessApi.previewSetup(proof, controller.signal).then(({ remainingMs }) => {
      if (controller.signal.aborted) return;
      // Use the server's remaining duration so a different device clock doesn't invalidate the link.
      deadline.current = start + remainingMs;
      timer = window.setInterval(tick, 1000);
      window.addEventListener("focus", tick);
      tick();
    }).catch(reason => {
      if (!controller.signal.aborted) setFailure(reason instanceof TeamAccessError && reason.status === 403 ? "invalid" : "retry");
    });
    return () => { controller.abort(); window.clearInterval(timer); window.removeEventListener("focus", tick); };
  }, [proof, attempt]);

  if (failure === "retry") return <>
    <p role="alert">Couldn’t check this setup link. Try again in a moment.</p>
    <button className="button-secondary mt-4" onClick={() => { setFailure(undefined); setAttempt(value => value + 1); }}>Retry</button>
  </>;
  if (failure === "invalid" || (seconds === 0 && !busy)) return <SetupLinkHelp expired={seconds === 0} />;
  if (seconds === undefined) return <p role="status">Checking your setup link…</p>;
  const timer = <span role="timer" className="text-xs tabular-nums text-[var(--muted)]">
    Link expires in {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
  </span>;
  return <AccountForm mode="setup" busy={busy} error={error} timer={timer} onSubmit={submission => {
    if (Date.now() >= deadline.current) { setSeconds(0); return Promise.resolve(false); }
    return onSubmit(submission);
  }} />;
}

export function SetupLinkHelp({ expired = false }: { expired?: boolean }) {
  return <>
    <h1 className="text-xl font-semibold">{expired ? "Your setup link expired" : "This setup link is no longer valid"}</h1>
    <p className="mt-3 text-sm leading-6 text-[var(--muted)]">Ask the person running MinuCrew for a fresh private setup link. Open the newest link and finish within 10 minutes.</p>
    <p className="mt-3 text-sm leading-6">Running Crew yourself? Restart the unconfigured server and open the new link it provides.</p>
  </>;
}

export function AccountForm({ mode, busy, error, onSubmit, onForgotPassword, timer, embedded = false }: {
  timer?: ReactNode;
  mode: AccountSubmission["mode"]; busy: boolean; error: ReactNode; embedded?: boolean;
  onForgotPassword?(): void;
  onSubmit(submission: AccountSubmission): Promise<boolean>;
}) {
  const Heading = embedded ? "h2" : "h1";
  const creating = mode !== "sign-in";
  const lastStep = mode === "setup" ? 3 : creating ? 2 : 1;
  const [step, setStep] = useState(1);
  const [displayName, setDisplayName] = useState("");
  const [username, setUsername] = useState<string>();
  const form = useRef<HTMLFormElement>(null);
  const title = !creating ? "Sign in" : step === 1 ? "Create your account" : step === 2 ? "Your profile" : "Name your workspace";
  const hint = !creating ? "Use the email or username you chose for MinuCrew."
    : step === 1 ? "Your email is for sign-in. Teammates won’t see it."
    : step === 2 ? "Your teammates will see your display name in conversations."
    : "Choose a name your team will recognize, like your company or project.";
  const submitLabel = step < lastStep ? "Continue" : mode === "setup" ? "Create workspace" : creating ? "Create account" : "Sign in";

  useEffect(() => { form.current?.querySelector<HTMLInputElement>("input:enabled")?.focus(); }, [step]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (step < lastStep) { setStep(step + 1); return; }

    // Inactive fieldsets stay mounted for Back, but only the current step participates
    // in native validation. Keep the password in its input until the final submission.
    const fields = event.currentTarget.elements;
    const value = (name: string) => (fields.namedItem(name) as HTMLInputElement).value;
    const password = value("password");
    if (mode === "sign-in") {
      const login = value("login").trim();
      await onSubmit({ mode, input: login.includes("@") ? { email: login, password } : { accountName: login, password } });
      return;
    }
    const input = { requestRecoveryCode: true, email: value("email").trim(), password, displayName: displayName.trim(), accountName: value("accountName") };
    if (mode === "setup") await onSubmit({ mode, input: { ...input, workspaceName: value("workspaceName").trim() } });
    else await onSubmit({ mode, input });
  }

  return <>
    {!embedded && <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
      <span className="text-sm font-semibold text-[var(--accent)]">MinuCrew</span>{timer}
    </div>}
    {creating && <div className="mb-5">
      <div className="flex gap-1.5" aria-hidden="true">
        {Array.from({ length: lastStep }, (_, i) => <span key={i} className={"h-1 flex-1 rounded-full " + (i < step ? "bg-[var(--accent)]" : "bg-[var(--border)]")} />)}
      </div>
      <p className="mt-3 text-xs font-medium text-[var(--muted)]" role="status">Step {step} of {lastStep}</p>
    </div>}
    <Heading className="text-2xl font-semibold tracking-tight">{title}</Heading>
    <p className="mt-2 text-sm text-[var(--muted)]">{hint}</p>
    <form ref={form} className="mt-5 space-y-5" onSubmit={submit}>
      <fieldset hidden={step !== 1} disabled={busy || step !== 1} className="space-y-4">
        <label className="grid gap-1.5 text-sm">{creating ? "Email" : "Email or username"}
          <input className="settings-input" name={creating ? "email" : "login"} type={creating ? "email" : "text"}
            autoComplete="username" autoCapitalize="none" spellCheck={false} required maxLength={254}
            pattern={creating ? "[^@]+@[^@]+\\.[^@]+" : undefined} placeholder={creating ? "you@example.com" : undefined} />
        </label>
        <label className="grid gap-1.5 text-sm">Password
          <input className="settings-input" name="password" type="password" autoComplete={creating ? "new-password" : "current-password"}
            required minLength={creating ? 12 : undefined} maxLength={128} aria-describedby={creating ? "password-help" : undefined} />
        </label>
        {creating && <p id="password-help" className="-mt-2 text-xs text-[var(--muted)]">Use at least 12 characters.</p>}
      </fieldset>
      {creating && <fieldset hidden={step !== 2} disabled={busy || step !== 2} className="space-y-4">
        <label className="grid gap-1.5 text-sm">Display name
          <input className="settings-input" name="displayName" autoComplete="name" required maxLength={80} pattern=".*\S.*"
            value={displayName} onChange={event => setDisplayName(event.target.value)} />
        </label>
        <label className="grid gap-1.5 text-sm">Username
          <input className="settings-input" name="accountName" autoComplete="off" autoCapitalize="none" spellCheck={false}
            required minLength={3} maxLength={30} pattern="[A-Za-z][A-Za-z0-9_\-]{2,29}" title="Use 3–30 characters. Start with a letter and use letters, numbers, hyphens or underscores." aria-describedby="username-help"
            value={username ?? suggestUsername(displayName)} onChange={event => setUsername(event.target.value.toLowerCase())} />
        </label>
        <p id="username-help" className="-mt-2 text-xs leading-relaxed text-[var(--muted)]">Start with a letter. Use 3–30 letters, numbers, hyphens or underscores. You can only change it during setup.</p>
      </fieldset>}
      {mode === "setup" && <fieldset hidden={step !== 3} disabled={busy || step !== 3} className="space-y-4">
        <label className="grid gap-1.5 text-sm">Workspace name
          <input className="settings-input" name="workspaceName" autoComplete="organization" required maxLength={80} pattern=".*\S.*" />
        </label>
        <p className="rounded-lg bg-[var(--bg)] p-3 text-xs leading-relaxed text-[var(--muted)]">Agents installed on this server can read files and run commands with the service account’s permissions. Their working directory is not a sandbox.</p>
      </fieldset>}
      {error}
      <div className="flex gap-3">
        {step > 1 && <button type="button" className="button-secondary h-10 min-w-20 text-sm!" disabled={busy} onClick={() => setStep(step - 1)}>Back</button>}
        <button type="submit" className="button-primary h-10 flex-1 text-sm! text-[var(--panel)]!" disabled={busy}>{busy ? "Please wait…" : submitLabel}</button>
      </div>
    </form>
    {!creating && <button type="button" className="mt-4 block text-sm text-[var(--accent)] underline" disabled={busy} onClick={onForgotPassword}>Forgot your password?</button>}
    {mode === "register" && <p className="mt-4 text-sm text-[var(--muted)]">You’ll review the invitation before joining.</p>}
  </>;
}
