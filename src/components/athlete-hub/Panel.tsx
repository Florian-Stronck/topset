import type { ReactNode } from "react";

/** One section of the athlete hub, flat like the programming grid: a title, what's on its right, then the content. */
export function Panel({ title, hint, aside, children }: { title: ReactNode; hint?: ReactNode; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="text-[14px] font-semibold">{title}</h2>
        {hint && <span className="text-[12px] text-muted-2">{hint}</span>}
        {aside && <div className="ml-auto">{aside}</div>}
      </div>
      {children}
    </section>
  );
}
