import type { ConversationMetadata } from "@minu/channels-core/types";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { conversations } from "../lib/api";
import { queryKeys } from "../lib/query-keys";

export function RoutineConversationPicker({ workspaceId, targets, value, onChange }: {
  workspaceId: string; targets: ConversationMetadata[]; value: string; onChange(id: string): void;
}) {
  const { data: folders } = useQuery({ queryKey: queryKeys.workspaceFolders(workspaceId),
    queryFn: () => conversations.listWorkspaceFolders(workspaceId), staleTime: 5_000 });
  const folderNames = new Map(folders?.map(folder => [folder.id, folder.name]));
  const options = [{ id: "", label: "New conversation" }, ...targets.map(({ id, name, folderId }) => {
    const folder = folderId && folderNames.get(folderId);
    return { id, label: folder ? `${folder} / ${name}` : name };
  })];
  return <RoutinePicker label="Conversation" options={options} value={value} onChange={onChange} />;
}

export function RoutinePicker({ label, options, value, onChange, disabled }: {
  label: "Conversation" | "Agent"; options: { id: string; label: string; detail?: string }[];
  value: string; onChange(id: string): void; disabled?: boolean;
}) {
  const selected = options.find(option => option.id === value);
  const placeholder = selected?.label ?? (value ? "Unavailable" : "Choose an agent");
  const listId = useId();
  // Only an explicit selection changes the destination, never the search text.
  const [query, setQuery] = useState<string | null>(null);
  const [highlight, setHighlight] = useState(0);
  const open = query !== null;
  const filter = query?.trim().toLowerCase();
  const matches = filter ? options.filter(option => (option.label + " " + (option.detail ?? "")).toLowerCase().includes(filter)) : options;
  const index = Math.min(highlight, matches.length - 1);
  const activeId = open && index >= 0 ? `${listId}-${index}` : undefined;
  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: "nearest" });
  }, [activeId]);
  function showOptions() {
    if (open) return;
    setHighlight(Math.max(0, options.findIndex(option => option.id === value)));
    setQuery("");
  }
  function choose(id: string) {
    if (id !== value) onChange(id);
    setQuery(null);
  }
  return <div className="relative min-w-0">
    <label htmlFor={`${listId}-input`}>{label}</label>
    <div className="relative">
      <input id={`${listId}-input`} role="combobox" disabled={disabled} aria-required={label === "Agent"} aria-autocomplete="list" autoComplete="off"
        aria-expanded={open} aria-controls={open ? listId : undefined} aria-activedescendant={activeId}
        className="settings-input mt-1 truncate pr-8" value={query ?? selected?.label ?? ""} placeholder={placeholder}
        onFocus={showOptions} onClick={showOptions} onBlur={() => setQuery(null)}
        onChange={event => { setQuery(event.target.value); setHighlight(0); }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            if (!open) showOptions();
            else if (matches.length) setHighlight((index + (event.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length);
          } else if (open && event.key === "Enter") {
            event.preventDefault();
            if (matches[index]) choose(matches[index].id);
          } else if (open && event.key === "Escape") {
            event.preventDefault();
            setQuery(null);
          } else if (!open && event.key.length === 1 && !event.ctrlKey && !event.metaKey) {
            event.currentTarget.select();
          }
        }} />
      <ChevronDown aria-hidden className="pointer-events-none absolute right-2 top-1/2 size-4 -translate-y-1/2 text-[var(--muted)]" />
    </div>
    {open && <div className="minu-scroll absolute z-10 mt-1 max-h-48 w-full overflow-y-auto rounded-md border border-[var(--border)] bg-[var(--panel)] p-1 shadow-lg"
      id={listId} role="listbox" aria-label={`${label}s`} onMouseDown={event => event.preventDefault()}>
      {matches.map((option, i) => <div key={option.id} role="option" id={`${listId}-${i}`} aria-selected={value === option.id}
        className={`cursor-pointer rounded px-2 py-1.5 [overflow-wrap:anywhere] hover:bg-[var(--hover)] ${i === index ? "bg-[var(--selected)]" : ""}`}
        onClick={() => choose(option.id)}>
          {option.label}
          {option.detail && <span className="block text-xs text-[var(--muted)]">{option.detail}</span>}
        </div>)}
      {!matches.length && <div role="status" className="p-2 text-[var(--muted)]">No matching {label.toLowerCase()}s</div>}
    </div>}
    {selected?.detail && <p aria-live="polite" className="mt-1.5 break-words text-xs text-[var(--muted)]">{selected.detail}</p>}
  </div>;
}
