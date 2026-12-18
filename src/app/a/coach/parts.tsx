import Link from "next/link";
import { t } from "@/lib/i18n";
import { allows, type Need } from "@/lib/phone-coach";
import type { AthleteShareInfo } from "@/lib/share";
import { tab, tabRow } from "@/app/a/coach/sheet";

/**
 * Bits every phone page lays out the same way: the lock a share puts on a page, a two- or
 * three-way switch, the phase picker and a section heading.
 */

/** Shared to view: nothing changes. To review: only marks, notes and the chat do. */
export function Locked({ role, need, children }: { role: AthleteShareInfo["role"]; need: Need; children: React.ReactNode }) {
  if (allows(role, need)) return children;
  return (
    <>
      <p className="-mx-4 border-b border-line px-4 py-2.5 text-[12px] text-muted">
        {role === "review"
          ? t("Shared with you to review: mark sessions reviewed and write to them in Review.")
          : t("Shared with you to look at: nothing can be changed here.")}
      </p>
      <div inert className="contents">
        {children}
      </div>
    </>
  );
}

/** A switch between views of one page, each its own link so Back goes back: the desktop's segmented control, sized for a thumb. */
export function Segmented({ label, options }: { label: string; options: { href: string; label: string; on: boolean }[] }) {
  return (
    <nav aria-label={label} className="grid rounded bg-seg p-0.5" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      {options.map((o) => (
        <Link
          key={o.href}
          href={o.href}
          scroll={false}
          aria-current={o.on ? "page" : undefined}
          className={`grid h-8 place-items-center rounded-[3px] text-[13px] ${o.on ? "bg-seg-on text-foreground" : "text-muted"}`}
        >
          {o.label}
        </Link>
      ))}
    </nav>
  );
}

/** Every phase of every program, to pick the one a page shows. */
export function PhaseChips({
  programs,
  current,
  href,
}: {
  programs: { name: string; phases: { id: string; phase: string }[] }[];
  current: string | undefined;
  href: (phaseId: string) => string;
}) {
  const all = programs.flatMap((p) => p.phases.map((ph) => ({ id: ph.id, label: programs.length > 1 ? `${p.name} · ${ph.phase}` : ph.phase })));
  if (all.length < 2) return null;
  return (
    <nav aria-label={t("Phase")} className={tabRow}>
      {all.map((ph) => (
        <Link key={ph.id} href={href(ph.id)} scroll={false} aria-current={ph.id === current ? "page" : undefined} className={tab(ph.id === current)}>
          {ph.label}
        </Link>
      ))}
    </nav>
  );
}

/** A list's header row, as a sheet's: caps, muted, on a hairline. */
export function Heading({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="-mx-4 flex h-[30px] items-end border-b border-border px-4 pb-1.5 text-[11px] font-medium uppercase tracking-[0.08em] text-muted-2">{children}</h2>
  );
}

