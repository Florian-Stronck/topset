"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo } from "react";
import { syncNow } from "@/app/sync-actions";
import { useCommands, type Command } from "@/lib/commands";
import { t } from "@/lib/i18n";
import { overviewHref, type OverviewTab } from "@/lib/overview-tabs";
import { usePref } from "@/lib/prefs";

const TABS: { id: OverviewTab; label: string }[] = [
  { id: "athletes", label: "Inbox" },
  { id: "today", label: "Today" },
  { id: "season", label: "Season" },
  { id: "insights", label: "Insights" },
  { id: "schedule", label: "Schedule" },
  { id: "chat", label: "Chat" },
];

/** How often the live views fetch what came in from phones while open and on screen. */
const AUTO_REFRESH_MS = 10_000;

/**
 * The Overview's views as tabs: the inbox and roster, Today, Season, Insights, and Schedule
 * and Chat for every athlete at once, badged with what waits on the coach.
 */
export function OverviewTabs({ tab, news }: { tab: OverviewTab; news: Partial<Record<OverviewTab, number>> }) {
  const router = useRouter();
  const autoSync = usePref("tracking").autoSync;

  // Messages and moves come in from phones: fetch them like Tracking does.
  useEffect(() => {
    // Season and Insights look at weeks, not minutes.
    if (!autoSync || tab === "season" || tab === "insights") return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void syncNow().then(() => router.refresh());
    }, AUTO_REFRESH_MS);
    return () => clearInterval(timer);
  }, [autoSync, router, tab]);

  const commands = useMemo<Command[]>(
    () =>
      TABS.map((v) => ({
        id: `overview-tab-${v.id}`,
        group: "Overview",
        title: t(v.label),
        keywords: "overview tab view",
        kind: "place" as const,
        run: () => router.push(overviewHref(v.id)),
      })),
    [router],
  );
  useCommands("overview-tabs", commands);

  return (
    <nav role="tablist" aria-label={t("Overview")} className="mt-4 flex gap-[22px] border-b border-line">
      {TABS.map((v) => {
        const on = v.id === tab;
        return (
          <Link
            key={v.id}
            role="tab"
            aria-selected={on}
            href={overviewHref(v.id)}
            scroll={false}
            className={`-mb-px flex items-baseline gap-1.5 border-b-2 py-2 text-[13px] ${
              on ? "border-accent font-medium text-foreground" : "border-transparent text-muted hover:text-foreground"
            }`}
          >
            {t(v.label)}
            {(news[v.id] ?? 0) > 0 && (
              <span className="font-normal tabular-nums text-accent">{news[v.id]}</span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
