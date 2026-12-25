import { ArrowLeftRight, Check, ChevronDown, Square, X } from "lucide-react";
import { useLayoutEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { adjacentWorkTab } from "../lib/work-surfaces";
import type { Pane, WorkspaceTab } from "../lib/workspace-tabs";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "./ui/dropdown-menu";

export interface TabItem {
  tab: WorkspaceTab;
  name: string;
  owner?: string;
  description?: string;
  label: ReactNode;
  menuLabel: ReactNode;
}

interface StripProps {
  prefix: string;
  side?: Pane;
  selectedId?: string;
  activeId?: string;
  items: TabItem[];
  recent: TabItem[];
  dragging?: string;
  onDrag(id?: string): void;
  onMove(id: string, side: Pane, before?: string): void;
  onOpen(tab: WorkspaceTab): void;
  onClose(tab: WorkspaceTab): void;
  onCombine(tab: WorkspaceTab): void;
  focusTab(id: string): void;
}

export function WorkspaceTabStrip({ prefix, side, selectedId, activeId, items, recent, dragging,
  onDrag, onMove, onOpen, onClose, onCombine, focusTab }: StripProps) {
  const strip = useRef<HTMLDivElement>(null);
  const menuSelection = useRef<string | undefined>(undefined);
  const [layout, setLayout] = useState<"compact" | "overflow" | "normal">("normal");
  const [insertion, setInsertion] = useState<number>();
  const selectedIndex = items.findIndex(item => item.tab.id === selectedId);
  const selected = items[selectedIndex]?.tab;
  const grouped = side !== undefined;
  const label = side === 0 ? "Left pane tabs" : side === 1 ? "Right pane tabs" : "Work tabs";
  useLayoutEffect(() => {
    const row = strip.current!;
    const area = row.parentElement!;
    const measure = () => {
      const minTab = grouped ? 122 : 168;
      const width = grouped ? row.clientWidth : area.clientWidth;
      setLayout(!row.clientWidth ? "compact" : items.length * minTab > width ? "overflow" : "normal");
      row.style.setProperty("--tab-slots", String(Math.max(1, Math.floor(row.clientWidth / minTab))));
      row.querySelector('[aria-selected="true"]')?.parentElement?.scrollIntoView({ block: "nearest", inline: "nearest" });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    observer.observe(row);
    return () => observer.disconnect();
  }, [selectedId, selectedIndex, items.length, grouped]);

  function dropIndex(event: DragEvent) {
    const index = Array.from(strip.current!.children).findIndex(element => {
      const box = element.getBoundingClientRect();
      return event.clientX < box.left + box.width / 2;
    });
    return index < 0 ? items.length : index;
  }

  return <div className="work-tab-area" onDragOver={event => {
    if (!dragging) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    setInsertion(dropIndex(event));
  }} onDragLeave={event => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setInsertion(undefined);
  }} onDrop={event => {
    if (!dragging) return;
    event.preventDefault();
    setInsertion(undefined);
    onMove(dragging, side ?? 0, items[dropIndex(event)]?.tab.id);
  }}>
    <div ref={strip} className="work-tab-strip" data-layout={layout} role="tablist" aria-label={label} aria-orientation="horizontal">
      {items.map(({ tab, name, owner, label, description }, index) => {
        const chosen = tab === selected;
        return <div key={tab.id} role="presentation" className="work-tab" data-selected={chosen} data-focused={tab.id === activeId}
          data-drop={dragging && (insertion === index ? "before" : insertion === items.length && index === items.length - 1 ? "after" : undefined)}>
          <button type="button" role="tab" id={`${prefix}-tab-${tab.id}`} aria-controls={`${prefix}-panel-${tab.id}`}
            aria-selected={chosen} aria-label={name} aria-description={description} tabIndex={chosen ? 0 : -1}
            title={owner ? `${name} · ${owner}` : name} className="work-tab-select" draggable
            onDragStart={event => {
              event.dataTransfer.effectAllowed = "move";
              event.dataTransfer.setData("application/x-crew-tab", "tab");
              onDrag(tab.id);
            }} onDragEnd={() => onDrag()}
            onClick={() => onOpen(tab)}
            onAuxClick={event => { if (event.button === 1) onClose(tab); }}
            onKeyDown={event => {
              if (event.altKey && event.shiftKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
                event.preventDefault();
                const left = event.key === "ArrowLeft";
                if (left ? index > 0 : index < items.length - 1) onMove(tab.id, side ?? 0, items[left ? index - 1 : index + 2]?.tab.id);
                return;
              }
              const next = adjacentWorkTab({ tabs: items.map(item => item.tab), activeId: tab.id }, event.key);
              if (next) { event.preventDefault(); onOpen(items.find(item => item.tab.id === next)!.tab); }
              else if (event.key === "Delete") { event.preventDefault(); onClose(tab); }
            }}>
            {label}
          </button>
          <button type="button" className="work-tab-close" aria-label={`Close ${name}`} title="Close tab (Delete)"
            tabIndex={chosen ? 0 : -1} onClick={() => onClose(tab)}><X aria-hidden="true" /></button>
        </div>;
      })}
    </div>
    {(grouped || layout !== "normal") && items.length > 0 ? <DropdownMenu>
      <DropdownMenuTrigger asChild><button type="button" className="work-chrome-button work-tab-list"
        aria-label="List open tabs" title="List open tabs">
        {!grouped ? `${recent.length} ${recent.length === 1 ? "tab" : "tabs"}` : null}<ChevronDown aria-hidden="true" />
      </button></DropdownMenuTrigger>
      <DropdownMenuContent align="end" aria-label="Open tabs" className="w-80" onCloseAutoFocus={event => {
        const id = menuSelection.current;
        menuSelection.current = undefined;
        if (!id) return;
        event.preventDefault();
        focusTab(id);
      }}>
        {recent.map(({ tab, menuLabel, description }) => <DropdownMenuItem key={tab.id} aria-description={description} onSelect={() => {
          menuSelection.current = tab.id;
          onOpen(tab);
        }} aria-current={tab.id === activeId}>
          {menuLabel}
          {tab.id === activeId ? <Check className="h-4 w-4 shrink-0" aria-hidden="true" /> : null}
        </DropdownMenuItem>)}
        {grouped && selected ? <>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => {
            menuSelection.current = selected.id;
            onMove(selected.id, side === 0 ? 1 : 0);
          }}>
            <ArrowLeftRight aria-hidden="true" className="h-4 w-4" />Move tab to {side === 0 ? "right" : "left"} pane
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => {
            menuSelection.current = selected.id;
            onCombine(selected);
          }}>
            <Square aria-hidden="true" className="h-4 w-4" />Combine panes
          </DropdownMenuItem>
        </> : null}
        {layout === "compact" && selected ? <>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => onClose(selected)}>
            <X aria-hidden="true" className="h-4 w-4" />Close current tab
          </DropdownMenuItem>
        </> : null}
      </DropdownMenuContent>
    </DropdownMenu> : null}
  </div>;
}
