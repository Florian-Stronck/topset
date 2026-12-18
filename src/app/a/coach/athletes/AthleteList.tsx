"use client";

import Link from "next/link";
import { useState } from "react";
import { Empty, td, th } from "@/app/a/coach/sheet";
import { t } from "@/lib/i18n";

export type AthleteRow = {
  id: string;
  name: string;
  program: string;
  unread: number;
  /** Days to their next meet, if one is set. */
  meetDays: number | null;
  meetName: string | null;
  shared: string | null;
  linked: boolean;
};

type Filter = "all" | "unread" | "meet";

/** The roster on the phone: search by name, narrow to who wrote in or has a meet coming. */
export function AthleteList({ rows }: { rows: AthleteRow[] }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const shown = rows.filter(
    (a) =>
      a.name.toLowerCase().includes(query.trim().toLowerCase()) &&
      (filter === "all" || (filter === "unread" ? a.unread > 0 : a.meetDays !== null && a.meetDays <= 42)),
  );
  const filters: { id: Filter; label: string }[] = [
    { id: "all", label: t("All") },
    { id: "unread", label: t("Unread") },
    { id: "meet", label: t("Meet soon") },
  ];

  return (
    <div className="flex flex-col gap-3">
      <label className="flex h-10 items-center gap-2 rounded border border-border px-2.5 text-muted-2 focus-within:border-accent">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
          <circle cx="11" cy="11" r="7" />
          <path d="M20 20l-3.5-3.5" />
        </svg>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          type="search"
          placeholder={t("Search athletes")}
          aria-label={t("Search athletes")}
          className="min-w-0 flex-1 bg-transparent text-[15px] text-foreground outline-none placeholder:text-muted-2"
        />
      </label>
      <div role="group" aria-label={t("Filter")} className="seg self-start">
        {filters.map((f) => (
          <button key={f.id} type="button" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)} className="h-8 px-3 text-[13px]">
            {f.label}
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <Empty>{rows.length === 0 ? t("No athletes yet. Add them in the desktop app; they show up here once it has synced.") : t("Nothing here with these filters.")}</Empty>
      ) : (
        <table className="-mx-4 w-[calc(100%+2rem)] border-collapse text-[14px]">
          <thead>
            <tr>
              <th className={`${th} pl-4`}>{t("NAME")}</th>
              <th className={`${th} text-right`}>{t("MEET")}</th>
              <th className={`${th} pr-4 text-right`}>{t("Unread")}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((a) => (
              <tr key={a.id}>
                <td className={`${td} h-[52px] pl-4`}>
                  <Link href={`/a/coach/${a.id}`} className="block py-1.5">
                    <span className="block truncate font-medium">{a.name}</span>
                    <span className="block truncate text-[12px] text-muted">
                      {[a.program, a.shared, a.linked ? null : t("No check-in link yet")].filter(Boolean).join(" · ")}
                    </span>
                  </Link>
                </td>
                <td className={`${td} whitespace-nowrap text-right ${a.meetDays !== null && a.meetDays <= 42 ? "text-warn" : "text-muted"}`}>
                  {a.meetDays !== null && <span title={a.meetName ?? undefined}>{t("{n} d", { n: a.meetDays })}</span>}
                </td>
                <td className={`${td} pr-4 text-right font-semibold text-accent`}>{a.unread > 0 ? a.unread : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
