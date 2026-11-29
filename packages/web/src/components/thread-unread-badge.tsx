export function ThreadUnreadBadge({ count, id }: { count?: number; id?: string }) {
  if (count === undefined || count === 0) return null;
  const label = `${count} unread ${count === 1 ? "reply" : "replies"}`;
  return <span id={id} aria-label={label} title={label}
    className="inline-flex shrink-0 items-center gap-1.5 text-xs leading-5 text-[var(--danger)]">
    <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />
    <span>{count} unread</span>
  </span>;
}
