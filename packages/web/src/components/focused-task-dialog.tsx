import * as Dialog from "@radix-ui/react-dialog";
import { useEffect, useRef, useState } from "react";
import type { ConversationThread, TaskBrief } from "@minu/channels-core";
import type { Participant } from "@minu/channels-core/types";
import { conversations, localControl } from "../lib/api";
import { participantLabel } from "../lib/participants";

type Intent = { requestId:string; agentIdentityId:string; rootMessageId?:string; brief:TaskBrief };
function restore(key:string):Intent|undefined {
  try {
    const value=JSON.parse(localStorage.getItem(key)??"null") as Intent|null;
    return value && typeof value.requestId==="string" && typeof value.agentIdentityId==="string" && typeof value.brief?.title==="string"
      && (value.rootMessageId===undefined||typeof value.rootMessageId==="string")
      && typeof value.brief.objective==="string" && [value.brief.constraints,value.brief.decisions,value.brief.acceptanceCriteria,value.brief.artifacts]
        .every(items=>Array.isArray(items)&&items.every(item=>typeof item==="string")) ? value : undefined;
  } catch {return undefined;}
}
const empty = ():TaskBrief=>({title:"",objective:"",constraints:[],decisions:[],acceptanceCriteria:[],artifacts:[]});
export function FocusedTaskDialog({workspaceId,parentId,actorId,rootMessageId,agents,allowed,onPolicyChange,onCreated,onClose,returnFocus}:{
  workspaceId:string;parentId:string;actorId:string;rootMessageId:string;agents:Participant[];allowed:boolean;
  onPolicyChange():void;onCreated(thread:ConversationThread):void;onClose():void;returnFocus():void;
}) {
  const key=`channels.focused-task.${workspaceId}.${parentId}.${actorId}`;
  const [intent,setIntent]=useState(()=>restore(key));
  const [brief,setBrief]=useState<TaskBrief>(()=>intent?.brief??empty());
  const [agentId,setAgentId]=useState(()=>intent?.agentIdentityId??agents[0]?.id??"");
  const [busy,setBusy]=useState(false),[policyBusy,setPolicyBusy]=useState(false),[error,setError]=useState<string>();
  const [policyAllowed,setPolicyAllowed]=useState(allowed);
  useEffect(()=>{setPolicyAllowed(allowed);},[allowed]);
  const busyRef=useRef(false),createdRef=useRef(false);
  const field=(name:keyof TaskBrief,value:string)=>setBrief(current=>({...current,[name]:name==="title"||name==="objective"?value:value.split("\n")}));
  async function submit(){
    if(busyRef.current)return;
    const input=intent??{requestId:crypto.randomUUID(),agentIdentityId:agentId,rootMessageId,brief:{...brief,
      constraints:brief.constraints.filter(x=>x.trim()),decisions:brief.decisions.filter(x=>x.trim()),
      acceptanceCriteria:brief.acceptanceCriteria.filter(x=>x.trim()),artifacts:brief.artifacts.filter(x=>x.trim())}};
    if(!input.brief.title.trim()||!input.brief.objective.trim()||!input.agentIdentityId)return;
    const bytes=(value:string)=>new TextEncoder().encode(value).length;
    if(bytes(input.brief.title)>160||bytes(input.brief.objective)>6000||bytes(JSON.stringify(input.brief))>16000
      ||[input.brief.constraints,input.brief.decisions,input.brief.acceptanceCriteria,input.brief.artifacts].some(items=>items.length>12||items.some(item=>bytes(item)>1200))) {
      setError("Shorten the task brief or title. Each list supports up to 12 short entries.");return;
    }
    busyRef.current=true;setBusy(true);setError(undefined);
    try {
      localStorage.setItem(key,JSON.stringify(input));
    } catch {setError("This browser couldn’t save the task for safe retry. Check browser storage and try again.");busyRef.current=false;setBusy(false);return;}
    setIntent(input);
    try {
      const thread=await localControl.createConversationTask(parentId,input);
      if(thread.thread?.parentConversationId!==parentId||!thread.thread.task)throw new Error();
      localStorage.removeItem(key);createdRef.current=true;onCreated(thread);
    } catch {setError("The task may have been created. Inspect its thread or retry the original task. Its brief is kept unchanged for retry.");}
    finally{busyRef.current=false;setBusy(false);}
  }
  return <Dialog.Root open onOpenChange={open=>{if(!open&&!busy)onClose();}}>
    <Dialog.Portal><Dialog.Overlay className="fixed inset-0 z-50 bg-black/45"/><Dialog.Content onCloseAutoFocus={event=>{if(!createdRef.current){event.preventDefault();returnFocus();}}} className="fixed left-1/2 top-1/2 z-50 flex max-h-[90dvh] w-[min(42rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--panel)] shadow-2xl">
      <header className="border-b border-[var(--border)] px-5 py-4"><Dialog.Title className="font-semibold">Focused task</Dialog.Title>
        <Dialog.Description className="mt-1 text-sm text-[var(--muted)]">Run a bounded task in a separate session and report its result to main.</Dialog.Description></header>
      <div className="space-y-4 overflow-auto px-5 py-4">
        <div className="rounded-lg border border-[var(--border)] p-3 text-sm"><label className="flex items-start gap-2">
          <input type="checkbox" checked={policyAllowed} disabled={policyBusy||busy} onChange={async event=>{
            const checked=event.target.checked;setPolicyAllowed(checked);setPolicyBusy(true);setError(undefined);
            try{await conversations.setAgentTaskPolicy(parentId,actorId,checked?"allowed":"approval_required");onPolicyChange();}
            catch{setPolicyAllowed(allowed);setError("Delegation policy could not be updated.");}finally{setPolicyBusy(false);}
          }}/><span>Allow agent task delegation</span></label>
          <p className="mt-2 text-xs text-[var(--muted)]">Allows agents in this channel to create, run and report focused tasks. Up to five agent-created tasks can remain open; a human closes them when idle. Human-started tasks use your current permissions.</p></div>
        <label className="block space-y-1 text-sm"><span>Agent</span><select className="settings-input w-full" value={agentId} disabled={Boolean(intent)||busy} onChange={event=>setAgentId(event.target.value)}>
          {agents.map(agent=><option key={agent.id} value={agent.id}>{participantLabel(agent,agent.id)}</option>)}</select></label>
        {!agents.length?<p className="text-sm text-[var(--muted)]">Add an active agent to this conversation before starting a task.</p>:null}
        <label className="block space-y-1 text-sm"><span>Title</span><input className="settings-input w-full" value={brief.title} maxLength={160} disabled={Boolean(intent)||busy} onChange={event=>field("title",event.target.value)}/></label>
        <label className="block space-y-1 text-sm"><span>Task objective</span><textarea rows={4} className="settings-input w-full" value={brief.objective} maxLength={6000} disabled={Boolean(intent)||busy} onChange={event=>field("objective",event.target.value)}/></label>
        <div className="grid gap-4 sm:grid-cols-2">{([['acceptanceCriteria','Acceptance criteria'],['constraints','Constraints'],['decisions','Selected decisions'],['artifacts','Evidence and artifact references']] as const).map(([name,label])=><label key={name} className="block space-y-1 text-sm"><span>{label}</span>
          <textarea aria-label={label} rows={2} className="settings-input w-full" value={brief[name].join("\n")} disabled={Boolean(intent)||busy} onChange={event=>field(name,event.target.value)}/><span className="block text-xs text-[var(--muted)]">One per line; up to 12.</span></label>)}
        </div>
        <p className="text-xs text-[var(--muted)]">The child receives this brief and the same saved public conversation context as a normal thread. Files are shared unless the task explicitly arranges a worktree. Results identify the state tested, checks and limits.</p>
        {error?<p role="alert" className="text-sm text-[var(--danger)]">{error}</p>:null}
      </div><footer className="flex justify-end gap-2 border-t border-[var(--border)] px-5 py-4"><button type="button" className="button-secondary" disabled={busy} onClick={onClose}>Cancel</button>
        <button type="button" className="button-primary" disabled={busy||!brief.title.trim()||!brief.objective.trim()||!agentId} onClick={()=>void submit()}>{busy?"Starting…":intent?"Retry original task":"Start task"}</button></footer>
    </Dialog.Content></Dialog.Portal>
  </Dialog.Root>;
}
