export function ThreadUnreadBadge({ count, id }: { count?: number; id?: string }) {
  if (count === undefined || count === 0) return null;
  const label = `${count} unread ${count === 1 ? "reply" : "replies"}`;
  return <span id={id} aria-label={label} title={label}
    className="shrink-0 rounded-full bg-[var(--accent)] px-1.5 text-[10px] font-semibold text-white">
    {count} unread
  </span>;
}
