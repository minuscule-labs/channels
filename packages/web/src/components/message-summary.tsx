import type { ReactNode } from "react";

const shortTime = new Intl.DateTimeFormat(undefined, { timeStyle: "short" });
const shortDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

/** Shared by Activity and Search. Keep the source on its own line in narrow lists. */
export function MessageSummary({ author, createdAt, context, marker, children }: {
  author: string;
  createdAt: string;
  context?: ReactNode;
  marker?: ReactNode;
  children: ReactNode;
}) {
  const date = new Date(createdAt);
  const now = new Date();
  const timestamp = date.toDateString() === now.toDateString() ? shortTime.format(date)
    : date.getFullYear() === now.getFullYear() ? shortDate.format(date) : date.toLocaleDateString();
  return <div className="@container">
    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--muted)]">
      {marker}
      <span className="min-w-0 max-w-[55%] truncate text-sm font-medium text-[var(--text)]" title={author}>{author}</span>
      {context ? <div className="order-last flex min-w-0 basis-full items-center gap-1.5 @md:order-none @md:flex-1">{context}</div> : null}
      <time className="ml-auto shrink-0 tabular-nums" dateTime={createdAt} title={date.toLocaleString()}>{timestamp}</time>
    </div>
    <p className="mt-0.5 whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{children}</p>
  </div>;
}
