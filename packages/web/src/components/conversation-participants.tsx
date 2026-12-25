import * as Popover from "@radix-ui/react-popover";
import { Users, X } from "lucide-react";
import { useImperativeHandle, useLayoutEffect, useRef, useState, type ComponentProps, type RefObject } from "react";
import { createPortal } from "react-dom";
import { participantLabel } from "../lib/participants";
import { MemberRoster, ParticipantAvatar } from "./member-roster";
import { Drawer, DrawerCloseButton } from "./ui/drawer";

type Roster = ComponentProps<typeof MemberRoster> & {
  scope: { title: string; parentId?: string };
  onReveal?: () => void;
};
type Source = { host: HTMLSpanElement; roster: Roster };
type FocusRequest = { id: string; identityId: string };
export interface ParticipantPanel {
  update(id: string, source?: Source): void;
  reveal(id: string, identityId: string): void;
}

type PanelRef = RefObject<ParticipantPanel | null>;

// Publish only mounted, visible chats. Each roster keeps its own agent requests,
// permissions and message links even when the other side has keyboard focus.
export function ParticipantSource({ panel, id, ...roster }: Roster & { panel: PanelRef; id: string }) {
  const host = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (host.current) panel.current?.update(id, { host: host.current, roster });
  });
  useLayoutEffect(() => {
    const target = panel.current;
    return () => target?.update(id);
  }, [panel, id]);
  return <span ref={host} className="participant-anchor" />;
}

export function ConversationParticipants({ ref, ids, desktop }: { ref: PanelRef; ids: string[]; desktop: boolean }) {
  const [sources, setSources] = useState(new Map<string, Source>());
  const [request, setRequest] = useState<FocusRequest>();
  useImperativeHandle(ref, () => ({
    update(id, source) {
      setSources(previous => {
        const next = new Map(previous);
        if (source) next.set(id, source);
        else next.delete(id);
        return next;
      });
    },
    reveal(id, identityId) { setRequest({ id, identityId }); },
  }), []);

  // Only a thread and its visible parent share a trigger. Two unrelated
  // conversations get independent controls, anchored inside their own panes.
  const visible = ids.flatMap(id => {
    const source = sources.get(id);
    return source ? [{ id, ...source }] : [];
  });
  return visible.map(({ id, host, roster }) => {
    if (visible.some(peer => peer.id === roster.scope.parentId)) return null;
    const thread = visible.find(peer => peer.roster.scope.parentId === id);
    const scopes = thread ? [{ id, roster }, thread] : [{ id, roster }];
    const target = scopes.some(scope => scope.id === request?.id) ? request : undefined;
    return createPortal(<ParticipantList scopes={scopes} desktop={desktop} target={target}
      onTargetHandled={() => setRequest(undefined)} />, host, id);
  });
}

function ParticipantList({ scopes, desktop, target, onTargetHandled }: {
  scopes: Array<{ id: string; roster: Roster }>;
  desktop: boolean;
  target?: FocusRequest;
  onTargetHandled(): void;
}) {
  const [open, setOpen] = useState(false);
  const afterClose = useRef<(() => void) | undefined>(undefined);
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (!target) return;
    if (!open) { setOpen(true); return; }
    if (!container) return;
    const selector = `[data-participant-id="${CSS.escape(target.identityId)}"] button`;
    const row = container.querySelector<HTMLElement>(`[data-roster="${CSS.escape(target.id)}"] ${selector}, [data-shared-people] ${selector}`);
    row?.focus();
    onTargetHandled();
  }, [target, open, container, onTargetHandled]);
  const onCloseAutoFocus = (event: Event) => {
    if (afterClose.current) {
      event.preventDefault();
      afterClose.current();
      afterClose.current = undefined;
    }
    // Messages can arrive behind the popover without a scroll or focus event.
    // Only the focused chat supplies its normal visibility check.
    for (const { roster } of scopes) roster.onReveal?.();
  };
  const people = scopes[0]!.roster.participants;
  const attention = scopes.some(({ roster }) => roster.participantActionErrors?.size || roster.bulkActionError || roster.localStatus === "unavailable"
    || roster.bulkResults?.some(result => result.outcome === "failed" && roster.bulkRetryActions?.get(result.identityId)?.state !== "succeeded"));
  const description = [
    `${people.length} ${people.length === 1 ? "participant" : "participants"}`,
    ...people.slice(0, 5).map(p => participantLabel(p, p.id)),
    people.length > 5 ? `and ${people.length - 5} more` : "",
    attention ? "Participants need attention" : "",
  ].filter(Boolean).join(" · ");
  const trigger = <button type="button" data-thread-navigation className="participant-stack" aria-label="Show participants"
    aria-description={description} title={description}>
    {people.length ? <span className="participant-faces" aria-hidden="true">
      {/* Paint the first participant last so their whole circle stays visible. */}
      {people.slice().reverse().map(person => <span key={person.id}><ParticipantAvatar participant={person} /></span>)}
    </span> : <Users aria-hidden="true" className="h-4 w-4" />}
    {attention ? <span role="status" aria-label="Participants need attention" className="absolute right-0 top-1 h-2 w-2 rounded-full bg-[var(--warning)]" /> : null}
  </button>;
  const parent = scopes.length > 1 ? scopes[0] : undefined;
  const sharedPeople = parent?.roster.participants.filter(p => p.type === "human");
  const content = <div ref={setContainer} className="divide-y divide-[var(--border)]">
    {scopes.map(({ id, roster: { onReveal, ...roster } }) => <div key={id} data-roster={id}>
      <MemberRoster {...roster} sessionsOnly={Boolean(parent)}
        onViewMessage={sequence => {
          afterClose.current = () => roster.onViewMessage?.(sequence);
          setOpen(false);
        }} />
    </div>)}
    {sharedPeople?.length ? <div data-shared-people>
      <MemberRoster participants={sharedPeople} currentHumanIdentityId={parent?.roster.currentHumanIdentityId} readOnly />
    </div> : null}
  </div>;
  if (!desktop) return <Drawer open={open} onOpenChange={setOpen} onCloseAutoFocus={onCloseAutoFocus}
    side="right" title="Participants" description="People and agents in this conversation." trigger={trigger}>
    <div className="flex h-full flex-col">
      <header className="flex items-center justify-between px-4 pt-2">
        <h2 className="text-sm font-semibold">Participants</h2>
        <DrawerCloseButton label="Close participants" />
      </header>
      <div className="minu-scroll min-h-0 overflow-y-auto">{content}</div>
    </div>
  </Drawer>;
  return <Popover.Root open={open} onOpenChange={setOpen}>
    <Popover.Trigger asChild>{trigger}</Popover.Trigger>
    <Popover.Portal>
      <Popover.Content align="end" aria-label="Participants" sideOffset={6} collisionPadding={12} onCloseAutoFocus={onCloseAutoFocus}
        className="z-50 flex max-h-[var(--radix-popover-content-available-height)] w-[23rem] flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--panel)] shadow-xl outline-none">
        <header className="flex shrink-0 items-center justify-between px-4 pt-2">
          <h2 className="text-sm font-semibold">Participants</h2>
          <Popover.Close aria-label="Close participants" className="work-chrome-button"><X aria-hidden="true" /></Popover.Close>
        </header>
        <div className="minu-scroll min-h-0 overflow-y-auto">{content}</div>
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}
