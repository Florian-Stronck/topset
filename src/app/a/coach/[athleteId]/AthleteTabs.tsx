"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { tab, tabRow } from "@/app/a/coach/sheet";
import { t } from "@/lib/i18n";

const PAGES = [
  { path: "", label: "Overview" },
  { path: "/training", label: "Training" },
  { path: "/body", label: "Body" },
  { path: "/schedule", label: "Schedule" },
  { path: "/meet", label: "Meet" },
] as const;

/** One athlete's pages, under their name. */
export function AthleteTabs({ athleteId }: { athleteId: string }) {
  const path = usePathname();
  const base = `/a/coach/${athleteId}`;
  return (
    <nav aria-label={t("Athlete pages")} className={`${tabRow} mt-1`}>
      {PAGES.map((p) => {
        const on = path === base + p.path;
        return (
          <Link
            key={p.path}
            href={base + p.path}
            aria-current={on ? "page" : undefined}
            className={tab(on)}
          >
            {t(p.label)}
          </Link>
        );
      })}
    </nav>
  );
}
