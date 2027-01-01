import { useEffect, useRef, useState, type FormEvent } from "react";
import type { ServerHarness, ServerHarnessStatus } from "@minu/channels-control/shared-execution-contracts";
import { TeamAccessError, type ScopedTeamAccess } from "../lib/team-access";

const labels = { codex: "Codex", "claude-code": "Claude Code", pi: "Pi" };
const statuses = {
  "signed-in": "Signed in", "signed-out": "Sign in on the server", missing: "Not installed", unknown: "Installed · Login unverified",
};
const selectable = ({ status }: ServerHarnessStatus) => status === "signed-in" || status === "unknown";

export function ServerAgentForm({ first, workspaceId, client, onCreated, onCancel, onUnauthorized }: {
  first?: boolean; workspaceId: string; client: ScopedTeamAccess;
  onCreated(): void; onCancel(): void; onUnauthorized(): void;
}) {
  const [harnesses, setHarnesses] = useState<ServerHarnessStatus[]>();
  const [selection, setSelection] = useState<ServerHarness>();
  const [name, setName] = useState(""), [error, setError] = useState("");
  const [saving, setSaving] = useState(false), [revision, setRevision] = useState(0);
  const pending = useRef(false), alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    const controller = new AbortController();
    setHarnesses(undefined);
    setError("");
    void client.serverHarnesses(workspaceId, controller.signal).then(({ harnesses }) => {
      if (controller.signal.aborted) return;
      setHarnesses(harnesses);
      setSelection(previous => harnesses.find(item => item.harness === previous && selectable(item))?.harness
        ?? harnesses.find(item => item.status === "signed-in")?.harness ?? harnesses.find(selectable)?.harness);
    }).catch(reason => {
      if (controller.signal.aborted) return;
      if (reason instanceof TeamAccessError && reason.status === 401) return onUnauthorized();
      setHarnesses([]);
      setError("Couldn’t check the server. Try refreshing the list.");
    });
    return () => { alive.current = false; controller.abort(); };
  }, [client, workspaceId, revision]);

  const selected = harnesses?.find(item => item.harness === selection && selectable(item));
  const valid = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,47}$/.test(name.trim());
  async function create(event: FormEvent) {
    event.preventDefault();
    if (pending.current || !selected || !valid) return;
    pending.current = true;
    setSaving(true);
    setError("");
    try {
      await client.createServerAgent(workspaceId, { name: name.trim(), harness: selected.harness });
      if (alive.current) onCreated();
    } catch (reason) {
      if (!alive.current) return;
      const status = reason instanceof TeamAccessError ? reason.status : 0;
      if (status === 401) return onUnauthorized();
      setError(status === 409 ? "That name is taken. Choose a different agent name."
        : status === 422 ? "The harness is unavailable. Refresh the list and check its login on the server."
        : status === 403 ? "Only a workspace owner or admin can add agents."
        : "Couldn’t confirm creation. Check Workspace agents before trying again.");
    } finally {
      pending.current = false;
      if (alive.current) setSaving(false);
    }
  }

  return <form className="space-y-5" onSubmit={create}>
    <div>
      <h2 className="text-xl font-semibold tracking-tight">{first ? "Set up your first agent" : "Add a server agent"}</h2>
      <p className="mt-2 text-sm leading-5 text-[var(--muted)]">Choose a coding tool on this server. Your team can start the agent in a conversation.
        {first && " You can also do this later in Workspace settings."}</p>
    </div>
    <fieldset className="space-y-2" disabled={saving}>
      <legend className="text-sm font-medium">Harness</legend>
      {!harnesses ? <p role="status" className="text-sm text-[var(--muted)]">Checking installed tools…</p> :
        harnesses.map(item => <label key={item.harness} className="flex items-center gap-3 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm has-checked:border-[var(--accent)] has-disabled:opacity-70">
          <input type="radio" name="harness" className="accent-[var(--accent)]" disabled={!selectable(item)}
            checked={item.harness === selection} onChange={() => setSelection(item.harness)} />
          <span className="flex flex-1 flex-wrap items-center justify-between gap-x-2 gap-y-1">
            <span className="font-medium">{labels[item.harness]}</span>
            <span className="text-xs text-[var(--muted)]">{statuses[item.status]}</span>
          </span>
        </label>)}
      {harnesses && <div className="flex flex-wrap items-baseline justify-between gap-1">
        {!!harnesses.length && !selected && <p className="text-sm text-[var(--muted)]">Install a harness and sign in as the Crew service user, then refresh.</p>}
        <button type="button" className="text-sm font-medium text-[var(--accent)] hover:underline" onClick={() => setRevision(n => n + 1)}>Refresh list</button>
      </div>}
    </fieldset>
    {selected && <div className="space-y-2">
      <label className="block space-y-2 text-sm font-medium"><span>Agent name</span>
        <input className="settings-input" placeholder="Builder" required maxLength={48} autoComplete="off" value={name}
          disabled={saving} onChange={event => setName(event.target.value)} />
      </label>
      {name && !valid && <p className="text-xs text-[var(--muted)]">Start with a letter or number. Spaces, hyphens and underscores are also allowed.</p>}
      <p className="text-xs leading-5 text-[var(--muted)]">{selected.status === "unknown" && "Check the provider login on the server before starting. "}
        Agents can read files and run commands with the Crew service account’s permissions. Creating an agent leaves it stopped.</p>
    </div>}
    {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
    <div className="flex flex-wrap items-center justify-end gap-3">
      <button className="button-secondary" type="button" disabled={saving} onClick={onCancel}>{first ? "Skip for now" : "Cancel"}</button>
      <button className="button-primary text-[var(--panel)]!" type="submit" disabled={!selected || !valid || saving}>{saving ? "Creating…" : "Create agent"}</button>
    </div>
  </form>;
}
