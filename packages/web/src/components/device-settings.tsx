import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, Laptop, Plus, RefreshCw } from "lucide-react";
import {
  devicePolicy, pairingProof, pairingRequest, type AssignmentSummary, type DevicePolicy,
  type EnrollmentChallenge, type HostManagementInput, type HostManagementResult, type WorkspaceAssignment,
} from "@minu/channels-control/host-enrollment-contracts";
import type { TeamWorkspace } from "@minu/channels-control/team-access-contracts";
import { TeamAccessError, type ScopedTeamAccess } from "../lib/team-access";

const panel = "rounded-xl border border-[var(--border)] bg-[var(--panel)] p-4 space-y-3";
const muted = "text-sm leading-5 text-[var(--muted)]";
const row = "flex flex-wrap items-center justify-between gap-3";
const danger = "text-sm font-medium text-[var(--danger)] hover:underline disabled:opacity-50";

function CommandExample({ children }: { children: string }) {
  return <details className={muted}>
    <summary className="cursor-pointer text-[var(--accent)]">Show command</summary>
    <code className="mt-2 block rounded-md border border-[var(--border)] bg-[var(--bg)] p-3 text-xs break-all">{children}</code>
  </details>;
}

function download(name: string, data: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data) + "\n"], { type: "application/json" }));
  const link = document.createElement("a");
  link.download = name;
  link.href = url;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function DeviceSettings({ workspace, client, onUnauthorized, onChanged }: {
  workspace: TeamWorkspace; client: ScopedTeamAccess; onUnauthorized(): void; onChanged(): void;
}) {
  const workspaceId = workspace.id;
  const [pairing, setPairing] = useState(false);
  const [challenge, setChallenge] = useState<EnrollmentChallenge>();
  const [input, setInput] = useState("");
  const [policies, setPolicies] = useState<DevicePolicy[]>([]);
  const [confirm, setConfirm] = useState<string>();
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const pending = useRef(false);
  const snapshot = useQuery({
    queryKey: ["device-settings", workspaceId, workspace.role],
    retry: false, gcTime: 0, refetchInterval: 15_000,
    queryFn: async ({ signal }) => {
      const [owned, catalog] = await Promise.all([client.devices(signal), client.workspaceAgents(workspaceId, signal)]);
      const agents = catalog.agents.filter(agent => agent.device !== undefined);
      const admin = catalog.role === "owner" || catalog.role === "admin";
      const assignments: (AssignmentSummary | WorkspaceAssignment)[] = admin
        ? (await client.workspaceAssignments(workspaceId, signal)).assignments
        : owned.assignments.filter(item => item.workspaceId === workspaceId);
      return { ...owned, agents, admin, rows: assignments.filter(item => item.state !== "revoked") };
    },
  });
  useEffect(() => {
    if (snapshot.error instanceof TeamAccessError && snapshot.error.status === 401) onUnauthorized();
  }, [snapshot.error, onUnauthorized]);

  async function change(command: HostManagementInput, done?: (value: HostManagementResult) => void) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true); setError(""); setConfirm(undefined);
    try {
      const value = await client.manageDevice(command);
      done?.(value);
      onChanged();
    } catch (reason) {
      if (reason instanceof TeamAccessError && reason.status === 401) onUnauthorized();
      else setError(reason instanceof TeamAccessError ? reason.message : "Couldn’t confirm the change. Check the current list before trying again.");
    } finally {
      await snapshot.refetch();
      pending.current = false; setBusy(false);
    }
  }
  function remember(policy: DevicePolicy) {
    setPolicies(old => [...old.filter(item => item.hostId !== policy.hostId), policy]);
    setError("");
  }
  function cancel() {
    setPairing(false); setInput(""); setChallenge(undefined); setError("");
  }
  function pair() {
    try {
      const value: unknown = JSON.parse(input);
      if (!challenge) {
        const begin = pairingRequest.parse(value);
        void change(begin, result => {
          if ("enrollment" in result) { setChallenge(result.enrollment); setInput(""); }
        });
      } else {
        const { complete, policyDigest, adapter } = pairingProof.parse(value);
        if (challenge.hostId !== complete.hostId || challenge.challenge !== complete.challenge) throw new Error();
        void change(complete, result => {
          if ("host" in result) { remember({ hostId: result.host.hostId, policyDigest, adapter }); cancel(); }
        });
      }
    } catch {
      setError(challenge ? "Paste the proof for this challenge." : "Paste only the public request printed by connect init.");
    }
  }
  function revoke(id: string, label: string, command: HostManagementInput) {
    return confirm === id ? <div className="w-full space-y-2">
      <p className={muted}>{command.action === "revoke-host" ? "This removes access across all workspaces." : "This removes the agent’s access to this device."} Work already running may continue.</p>
      <div className="flex gap-4"><button className={danger} onClick={() => void change(command)}>Confirm revocation</button>
        <button className="button-secondary" onClick={() => setConfirm(undefined)}>Cancel</button></div>
    </div> : <button className={danger} onClick={() => setConfirm(id)}>{label}</button>;
  }
  if (snapshot.isError) return <div role="alert" className={panel}>Couldn’t check device access. <button className="button-secondary" onClick={() => void snapshot.refetch()}>Retry</button></div>;
  if (!snapshot.data) return <p role="status">Checking devices…</p>;
  const { hosts, assignments, rows, agents, admin } = snapshot.data;
  const active = hosts.filter(host => !host.revoked);
  return <fieldset disabled={busy} className="min-w-0 space-y-4 text-sm">
    <div className={row}>
      <h2 className="text-base font-semibold">Your devices</h2>
      <div className="flex gap-2">
        <button className="icon-button" aria-label="Refresh devices" onClick={() => void snapshot.refetch()}><RefreshCw size={16} /></button>
        {!pairing && <button className="button-secondary" onClick={() => setPairing(true)}><Plus size={15} />Pair device</button>}
      </div>
    </div>
    {error && <p role="alert" className="text-[var(--danger)]">{error}</p>}
    {pairing && <section className={panel} aria-label="Pair device">
      <h3 className="font-medium">{challenge ? "Verify this device" : "Pair a computer"}</h3>
      {challenge ? <>
        <button className="button-secondary" onClick={() => download("challenge.json", challenge)}><Download size={15} />Download challenge</button>
        <p className={muted}>Run <code>minu-crew-hosted connect prove</code> with this file on the same computer. The challenge is valid for five minutes.</p>
      </> : <p className={muted}>Run <code>minu-crew-hosted connect init</code> on the computer you want to pair. Keep its private files on that computer.</p>}
      <CommandExample>{challenge ? 'minu-crew-hosted connect prove --data-dir "$HOME/.crew-device" --challenge challenge.json'
        : `minu-crew-hosted connect init --data-dir "$HOME/.crew-device" --origin ${window.location.origin} --cwd "$PWD" --adapter codex --label Laptop`}</CommandExample>
      {!challenge && <p className={muted}>Run from your project directory. Adjust the adapter and label for your device. Use a fresh data directory outside the project.</p>}
      <label className="block space-y-2"><span>{challenge ? "Device proof" : "Public pairing request"}</span>
        <textarea className="settings-input h-20! resize-y font-mono text-xs!" maxLength={2048} autoComplete="off" spellCheck={false}
          value={input} onChange={event => setInput(event.target.value)} /></label>
      <div className="flex gap-2"><button className="button-primary" disabled={!input.trim()} onClick={pair}>{challenge ? "Verify device" : "Create challenge"}</button>
        <button className="button-secondary" onClick={cancel}>Cancel</button></div>
    </section>}
    {!active.length && !pairing && <p className={muted}>Pair a computer to run an agent there. Its files and commands use that computer’s account permissions.</p>}
    {active.map(host => {
      const policy = policies.find(item => item.hostId === host.hostId);
      const available = agents.filter(agent => agent.state === "enabled" && agent.adapter === policy?.adapter
        && !rows.some(item => item.configId === agent.configId && (item.state === "approved" || item.hostId === host.hostId)));
      return <section key={host.hostId} aria-label={host.label} className={panel}>
        <div className={row}><h3 className="flex min-w-0 items-center gap-2 font-medium"><Laptop size={17} /><span className="truncate">{host.label}</span></h3>
          {revoke(host.hostId, "Revoke device", { action: "revoke-host", hostId: host.hostId })}</div>
        {policy && available.length > 0 ? <form className="space-y-3" onSubmit={event => {
          event.preventDefault();
          const configId = String(new FormData(event.currentTarget).get("agent"));
          if (available.some(agent => agent.configId === configId)) void change({ action: "request-assignment",
            hostId: host.hostId, workspaceId, configId, policyDigest: policy.policyDigest });
        }}>
          <label className="block space-y-2"><span>Workspace agent</span>
            <select name="agent" required className="settings-input" defaultValue="">
              <option value="" disabled>Choose an agent</option>
              {available.map(agent => <option key={agent.configId} value={agent.configId}>{agent.label} · {agent.adapter}</option>)}
            </select></label>
          <p className={muted}>After approval, teammates can trigger commands with this computer’s account permissions.</p>
          <button className="button-secondary">Request assignment</button>
        </form> : !policy && agents.some(agent => agent.state === "enabled" && !rows.some(item => item.configId === agent.configId && item.hostId === host.hostId))
          ? <details><summary className="cursor-pointer text-[var(--accent)]">Assign an agent</summary>
            <form className="mt-3 space-y-2" onSubmit={event => {
              event.preventDefault();
              try {
                const policy = devicePolicy.parse(JSON.parse(String(new FormData(event.currentTarget).get("policy"))));
                if (policy.hostId !== host.hostId) throw new Error();
                remember(policy);
              } catch { setError("Paste the policy for this device."); }
            }}>
              <p className={muted}>Paste the output of <code>minu-crew-hosted connect policy --data-dir "$HOME/.crew-device"</code> for this device.</p>
              <input className="settings-input" aria-label="Device policy" name="policy" maxLength={512} autoComplete="off" required />
              <button className="button-secondary">Check policy</button>
            </form></details>
          : !rows.some(item => item.hostId === host.hostId) && <p className={muted}>No matching device agents are available. Ask the operator to configure one.</p>}
      </section>;
    })}
    <h2 className="text-base font-semibold">{admin ? "Workspace assignments" : "Your assignments"}</h2>
    {!rows.length && <p className={muted}>No assignments in this workspace.</p>}
    {rows.map(item => {
      const agent = agents.find(agent => agent.configId === item.configId);
      const owned = assignments.find(entry => entry.assignmentId === item.assignmentId && entry.state === "approved");
      const host = hosts.find(host => host.hostId === item.hostId);
      const label = "hostLabel" in item ? item.hostLabel : host?.label;
      const owner = "ownerDisplayName" in item ? item.ownerDisplayName : "You";
      const status = item.state === "pending" ? "Pending approval" : agent?.device === "online" ? "Online" : agent?.device === "offline" ? "Offline" : "Unavailable";
      return <section key={item.assignmentId} className={panel}>
        <div className={row}>
          <h3 className="min-w-0 break-words font-medium">{agent?.label ?? "Unavailable agent"} · {item.runtimeAdapter}</h3>
          <span className={status === "Online" ? "text-[var(--accent)]" : muted}>{status}</span>
        </div>
        <p className={muted}>{label ?? "Device"} · {owner || "Workspace member"}</p>
        {item.state === "pending" && admin && <p className={muted}>Approve only a device you trust. Confirm its owner and policy fingerprint <code>{item.policyDigest.slice(0, 12)}</code> before allowing work.</p>}
        {owned && item.state === "approved" && <>
          <p className={muted}>Run the connector on this device with the assignment file. It uses your OS account’s full permissions. Choose Start in Participants before sending work.</p>
          <CommandExample>{'minu-crew-hosted connect run --data-dir "$HOME/.crew-device" --assignment assignment.json --allow-full-access'}</CommandExample>
        </>}
        <div className={row}>
          {item.state === "pending" && admin && <button className="button-primary" disabled={!agent?.device || agent.state !== "enabled"}
            onClick={() => void change({ action: "approve-assignment", workspaceId, assignmentId: item.assignmentId })}>Approve assignment</button>}
          {owned && item.state === "approved" && <button className="button-secondary" onClick={() => download("assignment.json", owned)}><Download size={15} />Download assignment</button>}
          {revoke(item.assignmentId, "Revoke assignment", { action: "revoke-assignment", workspaceId, assignmentId: item.assignmentId })}
        </div>
      </section>;
    })}
  </fieldset>;
}
