import * as Popover from "@radix-ui/react-popover";
import { Ellipsis } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

/** Keep one live copy of secondary controls, moving them into a popup as the pane narrows. */
export function CompactHeaderActions({ label, children }: { label: string; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const pane = root.current!.closest(".conversation-primary")!;
    const measure = () => {
      const width = pane.getBoundingClientRect().width;
      setCompact(width <= 640);
      if (width === 0) setOpen(false);
    };
    measure();
    const observer = new ResizeObserver(measure); observer.observe(pane);
    return () => observer.disconnect();
  }, []);
  useEffect(() => { if (!compact) setOpen(false); }, [compact]);
  return <div ref={root} className="flex shrink-0 items-center gap-1">
    {compact ? <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild><button data-thread-navigation type="button" className="header-icon-button" aria-label={label} title={label}><Ellipsis aria-hidden="true" /></button></Popover.Trigger>
      <Popover.Portal>
        <Popover.Content aria-label={label} align="end" sideOffset={6} collisionPadding={12} className="compact-header-popup z-[60] w-64 max-w-[calc(100vw-1.5rem)] rounded-md border border-[var(--border)] bg-[var(--panel)] p-1 shadow-xl outline-none"
          onClick={event => { if ((event.target as HTMLElement).closest("button")) setOpen(false); }}
          onCloseAutoFocus={event => {
            if (!root.current?.querySelector('[aria-haspopup="dialog"]')) { event.preventDefault(); root.current?.querySelector("button")?.focus(); }
          }}>
          {children}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root> : children}
  </div>;
}
