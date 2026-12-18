/**
 * The desktop's sheet style on the phone, as class names: flat rows on hairlines, caps only in
 * header rows, underlined tabs. No server code here, so client components can use it too.
 */

/** Tabs on a hairline, as on the desktop: the picked one underlined. Scrolls sideways when they don't fit. */
export const tabRow = "-mx-4 flex gap-[22px] overflow-x-auto border-b border-line px-4 [scrollbar-width:none]";
export const tab = (on: boolean) =>
  `-mb-px flex h-10 shrink-0 items-center gap-1.5 border-b-2 text-[13px] ${on ? "border-accent font-medium text-foreground" : "border-transparent text-muted"}`;

/** One row of a list: full width, a hairline under it, tall enough for a thumb. */
export const row = "-mx-4 flex min-h-12 items-center gap-3 border-b border-line px-4 py-2 active:bg-surface-2";

/** A table header cell, the desktop sheet's. */
export const th = "h-7 border-b border-border px-1.5 text-left text-[11px] font-medium uppercase tracking-[0.08em] text-muted-2";
/** A table cell. */
export const td = "h-11 border-b border-line px-1.5 tabular-nums";

/** A page's title, sentence case. */
export const title = "text-[20px] font-semibold tracking-tight";

/** Nothing to show. */
export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="py-8 text-center text-[13px] text-muted">{children}</p>;
}
