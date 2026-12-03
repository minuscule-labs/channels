import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SharedAgentAvailability, SharedAgentCatalog } from "@minu/channels-control/shared-execution-contracts";
import { SharedAgentGrantChange, TeamAccessError, type ScopedTeamAccess } from "../lib/team-access";

export function SharedAgentAccess({workspaceId,client,onUnauthorized,onAccessChanged}: {
  workspaceId:string; client:ScopedTeamAccess; onUnauthorized():void; onAccessChanged():void;
}) {
  const change = useMemo(()=>new SharedAgentGrantChange(workspaceId,client),[workspaceId,client]);
  const [catalog,setCatalog] = useState<SharedAgentCatalog>(), [error,setError] = useState(""), [notice,setNotice] = useState("");
  const [consent,setConsent] = useState<Record<string,string>>({}), [busy,setBusy] = useState(false), [unavailable,setUnavailable] = useState(false);
  const [reconciled,setReconciled] = useState(false);
  const alive = useRef(true), generation = useRef(0), reading = useRef<AbortController | undefined>(undefined), mutating = useRef(false);
  const read = useCallback(async()=>{
    if (mutating.current) return;
    reading.current?.abort(); const controller = new AbortController(); reading.current=controller;
    const current = ++generation.current;
    try {
      const next = await client.sharedAgents(workspaceId,controller.signal);
      if (!alive.current || current!==generation.current) return;
      const result = change.reconcile(next);
      setReconciled(result==="unchanged");
      if (result==="confirmed") setNotice("Sharing change confirmed.");
      if (result==="changed") setNotice("Sharing changed. Review the current profile before another action.");
      setConsent(previous=>Object.fromEntries(Object.entries(previous).filter(([id,fingerprint])=>next.agents.some(agent=>agent.configId===id && agent.fingerprint===fingerprint && agent.canApprove))));
      setCatalog(next); setUnavailable(false); setError("");
    } catch (reason) {
      if (!alive.current || current!==generation.current || controller.signal.aborted) return;
      setCatalog(undefined); setReconciled(false); setError(reason instanceof Error ? reason.message : "Unable to check sharing.");
      if (reason instanceof TeamAccessError) {
        if (reason.status===404) {setUnavailable(true);setError("");}
        if (reason.status===401) onUnauthorized();
        if (reason.status===403) onAccessChanged();
      }
    }
  },[workspaceId,client,change]);
  useEffect(()=>{
    alive.current=true; setCatalog(undefined);setConsent({});setNotice("");setReconciled(false);
    void read(); const timer=window.setInterval(()=>void read(),15000), focus=()=>void read(); window.addEventListener("focus",focus);
    return ()=>{alive.current=false;generation.current++;reading.current?.abort();clearInterval(timer);window.removeEventListener("focus",focus);};
  },[read]);
  async function mutate(agent?:SharedAgentAvailability,state?:"approved"|"revoked") {
    if (mutating.current) return;
    mutating.current=true;setBusy(true);setError("");setNotice("");setReconciled(false);
    const current=++generation.current;
    // A background read must never release an intent while its mutation is in flight.
    reading.current?.abort();
    try {
      if (agent && state) await change.change(agent,state,consent[agent.configId]===agent.fingerprint);
      else await change.retry();
    } catch (reason) {
      if (!alive.current || current!==generation.current) return;
      setError(reason instanceof Error ? reason.message : "Unable to confirm sharing.");
      if (reason instanceof TeamAccessError && reason.status===401) onUnauthorized();
    } finally {
      mutating.current=false;
      if (alive.current) {setBusy(false);setConsent({});void read();}
    }
  }
  const admin=catalog?.role==="owner"||catalog?.role==="admin";
  if (unavailable) return null;
  return <section aria-label="Shared agents" className="rounded-xl border border-[var(--border)] bg-[var(--panel)] p-5">
    <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-semibold">Shared agents</h2><button className="button-secondary" disabled={busy} onClick={()=>void read()}>Refresh sharing</button></div>
    <p className="mt-2 text-sm text-[var(--muted)]">Use an agent shared with this workspace in conversations.</p>
    {error && <p role="alert" className="mt-3 text-sm text-[var(--danger)]">{error}</p>}
    {notice && <p role="status" className="mt-3 text-sm">{notice}</p>}
    {change.pending && <div className="mt-3 space-y-2"><p role="status" className="text-sm">A sharing change needs confirmation. Check its current state before continuing.</p>{reconciled && admin && <button className="button-secondary" disabled={busy} onClick={()=>void mutate()}>Retry pending change</button>}</div>}
    {!catalog ? !error && <p role="status" className="mt-3 text-sm">Checking shared agents…</p> : catalog.agents.length===0 ? <p className="mt-3 text-sm text-[var(--muted)]">No shared agents are available.</p> : <ul className="mt-3 divide-y divide-[var(--border)]">{catalog.agents.map(agent=><li key={agent.configId} className="space-y-3 py-4">
      <div><h3 className="font-medium">{agent.label}</h3><p className="mt-1 text-sm text-[var(--muted)]">{agent.adapter} · {agent.state==="approved" ? "Shared" : agent.state==="revoked" ? "Revoked" : agent.state==="stale" ? agent.canApprove ? "Profile changed — approval required" : "Operator update required" : "Not shared"}</p></div>
      {admin && <div className="space-y-3">{agent.state!=="approved" && <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={consent[agent.configId]===agent.fingerprint} disabled={busy||Boolean(change.pending)||!agent.canApprove} onChange={event=>setConsent(previous=>({...previous,[agent.configId]:event.target.checked?agent.fingerprint:""}))}/><span>I acknowledge that this agent has full access as the service OS user, including files and commands. Its working directory is not a sandbox. I trust this workspace’s members to use it.</span></label>}
        <button className="button-secondary" disabled={busy||Boolean(change.pending)||(agent.state!=="approved"&&(consent[agent.configId]!==agent.fingerprint||!agent.canApprove))} onClick={()=>void mutate(agent,agent.state==="approved"?"revoked":"approved")}>{busy ? "Saving…" : agent.state==="approved"?"Revoke sharing":"Share agent"}</button>
        {agent.state==="stale" && agent.revision>0 && <button className="button-secondary" disabled={busy||Boolean(change.pending)} onClick={()=>void mutate(agent,"revoked")}>Revoke sharing</button>}
        {!agent.canApprove && <p className="text-xs text-[var(--muted)]">The configured profile changed. Ask the operator to review its designation before sharing.</p>}
        {agent.state==="approved" && <p className="text-xs text-[var(--muted)]">Revoking blocks future execution. Already admitted work may continue.</p>}
      </div>}
    </li>)}</ul>}
  </section>;
}
