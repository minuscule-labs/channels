import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { WorkspaceAgentAvailability, WorkspaceAgentCatalog } from "@minu/channels-control/shared-execution-contracts";
import { WorkspaceAgentAvailabilityChange, TeamAccessError, type ScopedTeamAccess } from "../lib/team-access";
import { ServerAgentForm } from "./server-agent-form";

export function WorkspaceAgentAccess({workspaceId,client,onUnauthorized,onAccessChanged,onAvailabilityChanged}: {
  workspaceId:string; client:ScopedTeamAccess; onUnauthorized():void; onAccessChanged():void; onAvailabilityChanged?():void;
}) {
  const change = useMemo(()=>new WorkspaceAgentAvailabilityChange(workspaceId,client),[workspaceId,client]);
  const [catalog,setCatalog] = useState<WorkspaceAgentCatalog>(), [error,setError] = useState(""), [notice,setNotice] = useState("");
  const [busy,setBusy] = useState(false), [unavailable,setUnavailable] = useState(false);
  const [reconciled,setReconciled] = useState(false);
  const [adding, setAdding] = useState(false);
  const alive = useRef(true), generation = useRef(0), reading = useRef<AbortController | undefined>(undefined), mutating = useRef(false);
  const read = useCallback(async()=>{
    if (mutating.current) return;
    reading.current?.abort(); const controller = new AbortController(); reading.current=controller;
    const current = ++generation.current;
    try {
      const next = await client.workspaceAgents(workspaceId,controller.signal);
      if (!alive.current || current!==generation.current) return;
      const result = change.reconcile(next);
      setReconciled(result==="unchanged");
      if (result==="confirmed") setNotice("Availability change confirmed.");
      if (result==="changed") setNotice("Availability changed. Review the current state before another action.");
      setCatalog(next); setUnavailable(false); setError("");
    } catch (reason) {
      if (!alive.current || current!==generation.current || controller.signal.aborted) return;
      setCatalog(undefined); setReconciled(false); setError(reason instanceof Error ? reason.message : "Unable to check availability.");
      if (reason instanceof TeamAccessError) {
        if (reason.status===404) {setUnavailable(true);setError("");}
        if (reason.status===401) onUnauthorized();
        if (reason.status===403) onAccessChanged();
      }
    }
  },[workspaceId,client,change]);
  useEffect(()=>{
    alive.current=true; setCatalog(undefined);setNotice("");setReconciled(false);
    void read(); const timer=window.setInterval(()=>void read(),15000), focus=()=>void read(); window.addEventListener("focus",focus);
    return ()=>{alive.current=false;generation.current++;reading.current?.abort();clearInterval(timer);window.removeEventListener("focus",focus);};
  },[read]);
  async function mutate(agent?:WorkspaceAgentAvailability,enabled?:boolean) {
    if (mutating.current) return;
    mutating.current=true;setBusy(true);setError("");setNotice("");setReconciled(false);
    const current=++generation.current;
    // A background read must never release an intent while its mutation is in flight.
    reading.current?.abort();
    try {
      if (agent && enabled!==undefined) await change.change(agent,enabled);
      else await change.retry();
    } catch (reason) {
      if (!alive.current || current!==generation.current) return;
      setError(reason instanceof Error ? reason.message : "Unable to confirm availability.");
      if (reason instanceof TeamAccessError && reason.status===401) onUnauthorized();
    } finally {
      mutating.current=false; onAvailabilityChanged?.();
      if (alive.current) {setBusy(false);void read();}
    }
  }
  const admin=catalog?.role==="owner"||catalog?.role==="admin";
  if (adding && catalog?.canCreateServerAgent && admin && !unavailable) return <ServerAgentForm
    workspaceId={workspaceId} client={client} onUnauthorized={onUnauthorized} onCancel={() => setAdding(false)}
    onCreated={() => {
      setAdding(false);
      setNotice("Agent created. Add it to a conversation and choose Start agent in Participants.");
      onAvailabilityChanged?.();
      onAccessChanged();
      void read();
    }} />;
  if (unavailable) return <p className="text-sm text-[var(--muted)]">No workspace agents are configured. Ask the server operator to add an agent.</p>;
  return <section aria-label="Workspace agents" className="rounded-xl border border-[var(--border)] bg-[var(--panel)] p-5">
    <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-semibold">Workspace agents</h2><button className="button-secondary" disabled={busy} onClick={()=>void read()}>Refresh availability</button></div>
    <p className="mt-2 text-sm text-[var(--muted)]">Use an enabled workspace agent in conversations.</p>
    {admin && catalog.canCreateServerAgent && <button type="button" className="button-primary mt-3 text-[var(--panel)]!"
      disabled={busy || Boolean(change.pending)} onClick={() => { setNotice(""); setAdding(true); }}>Add agent</button>}
    {error && <p role="alert" className="mt-3 text-sm text-[var(--danger)]">{error}</p>}
    {notice && <p role="status" className="mt-3 text-sm">{notice}</p>}
    {change.pending && <div className="mt-3 space-y-2"><p role="status" className="text-sm">An availability change needs confirmation. Check its current state before continuing.</p>{reconciled && admin && <button className="button-secondary" disabled={busy} onClick={()=>void mutate()}>Retry pending change</button>}</div>}
    {!catalog ? !error && <p role="status" className="mt-3 text-sm">Checking workspace agents…</p> : catalog.agents.length===0 ? <p className="mt-3 text-sm text-[var(--muted)]">No workspace agents are available.</p> : <ul className="mt-3 divide-y divide-[var(--border)]">{catalog.agents.map(agent=><li key={agent.configId} className="space-y-3 py-4">
      <div><h3 className="font-medium">{agent.label}</h3><p className="mt-1 text-sm text-[var(--muted)]">{agent.adapter} · {agent.device ? agent.device === "unavailable" ? "Device unavailable · " : "Device " + agent.device + " · " : ""}{agent.state==="enabled" ? "Enabled" : agent.state==="disabled" ? "Disabled" : "Unavailable"}</p></div>
      {admin && <div className="space-y-3">
        <button className="button-secondary" disabled={busy||Boolean(change.pending)||(!agent.enabled&&!agent.available)} onClick={()=>void mutate(agent,!agent.enabled)}>{busy ? "Saving…" : agent.enabled?"Disable agent":"Enable agent"}</button>
        {!agent.available && <p className="text-xs text-[var(--muted)]">Ask the operator to check this agent’s execution assignment.</p>}
        {agent.enabled && <p className="text-xs text-[var(--muted)]">Disabling blocks future use. Already running work may continue.</p>}
      </div>}
    </li>)}</ul>}
  </section>;
}
