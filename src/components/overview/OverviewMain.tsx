"use client";

import { useRouter } from "next/navigation";
import { useMemo, useRef, useState, useTransition } from "react";
import { answerAthleteMeeting, markMovesSeen } from "@/app/tracking/actions";
import { InboxDetail, doneAction, KIND_LABEL } from "@/components/overview/InboxDetail";
import { inView, ROSTER_VIEWS, RosterTable, sortValue, type RosterSort, type RosterView } from "@/components/overview/RosterTable";
import { useCommands, type Command } from "@/lib/commands";
import { LOCALE, t } from "@/lib/i18n";
import { byUrgency, FILTER_OF, FOREVER, isSnoozed, liveSnoozes, type InboxFilter, type InboxItem } from "@/lib/inbox";
import { setPref, usePref } from "@/lib/prefs";
import type { RosterRow } from "@/lib/roster";
import { addDays } from "@/lib/schedule";
import { activeSettings } from "@/lib/settings";

const FILTERS: { id: InboxFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "sessions", label: "Sessions" },
  { id: "messages", label: "Messages" },
  { id: "schedule", label: "Schedule" },
  { id: "program", label: "Programs" },
  { id: "training", label: "Training" },
  { id: "wellness", label: "Wellness" },
  { id: "link", label: "Check-in links" },
  { id: "pr", label: "PRs" },
];

/** How long ago, short: minutes, hours, days, then the date without its year. */
function ago(at: string | null): string {
  if (!at) return "";
  const minutes = Math.round((Date.now() - new Date(at).getTime()) / 60_000);
  if (minutes < 60) return t("{n} min", { n: Math.max(1, minutes) });
  if (minutes < 24 * 60) return t("{n} h", { n: Math.round(minutes / 60) });
  if (minutes < 7 * 24 * 60) return t("{n}d ago", { n: Math.round(minutes / (24 * 60)) });
  return new Date(at).toLocaleDateString(LOCALE[activeSettings().language], { day: "numeric", month: "short" });
}

/**
 * The Overview: what needs the coach on top, as one queue across every athlete with the
 * picked item open beside it, and the whole roster underneath. A roster row's count opens
 * the queue on that athlete; the item open in the queue lights up its athlete's row.
 */
export function OverviewMain({ items, rows, today }: { items: InboxItem[]; rows: RosterRow[]; today: string }) {
  const router = useRouter();
  const snoozes = usePref("inboxSnoozed");
  const [filter, setFilter] = useState<InboxFilter>("all");
  const [athlete, setAthlete] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [showSnoozed, setShowSnoozed] = useState(false);
  // Hidden as soon as they're dealt with; the refresh that drops them follows.
  const [cleared, setCleared] = useState<Set<string>>(new Set());
  const [view, setView] = useState<RosterView>("all");
  const [grouped, setGrouped] = useState(true);
  const [sort, setSort] = useState<RosterSort>("needs");
  const [query, setQuery] = useState("");
  const [, start] = useTransition();
  const reply = useRef<HTMLTextAreaElement>(null);
  const queue = useRef<HTMLElement>(null);
  const roster = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);

  const live = useMemo(() => items.filter((i) => !cleared.has(i.key)).sort(byUrgency), [items, cleared]);
  const open = live.filter((i) => !isSnoozed(snoozes, i.key, today));
  const snoozed = live.filter((i) => isSnoozed(snoozes, i.key, today));
  const pool = showSnoozed ? snoozed : open;
  const forAthlete = athlete ? pool.filter((i) => i.athleteId === athlete) : pool;
  const shown = filter === "all" ? forAthlete : forAthlete.filter((i) => FILTER_OF[i.kind] === filter);
  const current = shown.find((i) => i.key === picked) ?? shown[0] ?? null;
  const counts = new Map<InboxFilter, number>(FILTERS.map((f) => [f.id, f.id === "all" ? forAthlete.length : forAthlete.filter((i) => FILTER_OF[i.kind] === f.id).length]));

  // What each athlete has waiting, for the roster's last column and its dot.
  const needs = useMemo(() => {
    const out = new Map<string, { count: number; tone: "miss" | "warn" | "ok" }>();
    for (const i of open) {
      if (i.kind === "pr") continue;
      const had = out.get(i.athleteId) ?? { count: 0, tone: "warn" as const };
      out.set(i.athleteId, { count: had.count + 1, tone: had.tone === "miss" || i.urgent ? "miss" : "warn" });
    }
    return out;
  }, [open]);
  const needsOf = (id: string) => needs.get(id) ?? { count: 0, tone: "ok" as const };

  const step = (by: 1 | -1) => {
    if (shown.length === 0) return;
    const at = current ? shown.indexOf(current) : -1;
    setPicked(shown[Math.min(shown.length - 1, Math.max(0, at + by))].key);
  };
  /** Opens the item after this one, as it leaves the list. */
  const moveOn = (item: InboxItem) => {
    const at = shown.indexOf(item);
    setPicked(shown[at + 1]?.key ?? shown[at - 1]?.key ?? null);
  };
  /** Takes a dealt-with item off the queue. */
  const clear = (item: InboxItem) => {
    moveOn(item);
    setCleared((c) => new Set(c).add(item.key));
  };
  const snooze = (item: InboxItem, forever = false) => {
    moveOn(item);
    setPref("inboxSnoozed", { ...liveSnoozes(snoozes, today), [item.key]: forever ? FOREVER : addDays(today, 1) });
  };
  const unsnooze = (item: InboxItem) => {
    moveOn(item);
    const rest = { ...snoozes };
    delete rest[item.key];
    setPref("inboxSnoozed", rest);
  };
  const finish = (item: InboxItem) => {
    const done = doneAction(item);
    if (!done) return;
    clear(item);
    start(async () => {
      await done();
      router.refresh();
    });
  };
  const focusAthlete = (id: string) => {
    setAthlete(id);
    setFilter("all");
    setShowSnoozed(false);
    setPicked(null);
    queue.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const q = query.trim().toLowerCase();
  const visible = rows
    .filter((r) => inView(r, view, needsOf(r.id).count))
    .filter((r) => q === "" || r.name.toLowerCase().includes(q) || (r.phase?.name.toLowerCase().includes(q) ?? false))
    .sort((a, b) => {
      const x = sortValue(a, sort, needsOf(a.id).count);
      const y = sortValue(b, sort, needsOf(b.id).count);
      const urgent = Number(needsOf(b.id).tone === "miss") - Number(needsOf(a.id).tone === "miss");
      if (sort === "needs" && urgent !== 0) return urgent;
      return typeof x === "string" ? x.localeCompare(y as string) : (y as number) - x || a.name.localeCompare(b.name);
    });
  const groups = grouped
    ? [...new Set(visible.map((r) => r.phase?.name ?? ""))].map((name) => ({ title: name || t("No program"), rows: visible.filter((r) => (r.phase?.name ?? "") === name) }))
    : [{ title: null, rows: visible }];

  const commands = useMemo<Command[]>(
    () => [
      { id: "inbox-next", group: "Overview", title: t("Next in the inbox"), keywords: "queue down j", run: () => step(1) },
      { id: "inbox-prev", group: "Overview", title: t("Previous in the inbox"), keywords: "queue up k", run: () => step(-1) },
      ...(current && doneAction(current)
        ? [{ id: "inbox-done", group: "Overview", title: t("Done: mark reviewed, read or seen"), keywords: "inbox clear e", run: () => finish(current) }]
        : []),
      ...(current
        ? [
            { id: "inbox-snooze", group: "Overview", title: t("Snooze till tomorrow"), keywords: "inbox later s", run: () => snooze(current) },
            { id: "inbox-open", group: "Overview", title: t("Open where it gets fixed"), keywords: "inbox go o", run: () => router.push(current.href) },
          ]
        : []),
      ...(current && (current.kind === "session" || current.kind === "message")
        ? [{ id: "inbox-reply", group: "Overview", title: t("Reply / write a note"), keywords: "inbox comment feedback r", run: () => reply.current?.focus() }]
        : []),
      {
        id: "inbox-snoozed",
        group: "Overview",
        title: showSnoozed ? t("Show the inbox") : t("Show snoozed items"),
        keywords: "inbox later hidden",
        run: () => setShowSnoozed((s) => !s),
      },
      ...(athlete ? [{ id: "inbox-everyone", group: "Overview", title: t("Inbox: show every athlete"), run: () => setAthlete(null) }] : []),
      ...ROSTER_VIEWS.map((v) => ({
        id: `roster-view-${v.id}`,
        group: "Overview",
        title: t("Roster: {view}", { view: t(v.label) }),
        keywords: "roster filter view",
        run: () => {
          setView(v.id);
          roster.current?.scrollIntoView({ behavior: "smooth", block: "start" });
        },
      })),
      {
        id: "roster-group",
        group: "Overview",
        title: grouped ? t("Roster: don't group by phase") : t("Roster: group by phase"),
        keywords: "roster group phase",
        run: () => setGrouped((g) => !g),
      },
      {
        id: "overview-search",
        group: "Overview",
        title: t("Search athletes"),
        keywords: "find filter roster",
        run: () => {
          roster.current?.scrollIntoView({ behavior: "smooth", block: "start" });
          search.current?.focus();
        },
      },
      ...rows.map(
        (r): Command => ({
          id: `overview-track-${r.id}`,
          group: "Athlete",
          title: r.phase
            ? t("Tracking for {name} · {phase} week {n}", { name: r.name, phase: r.phase.name, n: r.phase.week })
            : t("Tracking for {name}", { name: r.name }),
          kind: "athlete",
          run: () => router.push(r.href),
        }),
      ),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, current, shown, showSnoozed, athlete, grouped, snoozes, router],
  );
  useCommands("overview", commands);

  const urgent = open.filter((i) => i.urgent).length;
  const athleteName = athlete ? rows.find((r) => r.id === athlete)?.name : null;

  return (
    <>
      <section ref={queue} data-tour="inbox" aria-label={t("Needs you")} className="mt-5 scroll-mt-4">
        <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-2">
          <h2 className="text-[14px] font-semibold">{t("Needs you")}</h2>
          <span className="text-[13px] text-muted-2">
            {open.length === 0
              ? t("All caught up.")
              : urgent > 0
                ? t(urgent === open.length ? "{n}, all of them today." : "{n}, {u} of them today.", { n: open.length, u: urgent })
                : t("{n} waiting.", { n: open.length })}
            {snoozed.length > 0 && ` ${t("{n} snoozed.", { n: snoozed.length })}`}
          </span>
          {athleteName && (
            <button type="button" onClick={() => setAthlete(null)} className="btn" title={t("Show every athlete")}>
              {athleteName} <span aria-label={t("Show every athlete")} className="text-muted">×</span>
            </button>
          )}
          <div role="toolbar" aria-label={t("Filter")} className="seg ml-auto">
            {FILTERS.filter((f) => f.id === "all" || (counts.get(f.id) ?? 0) > 0).map((f) => (
              <button key={f.id} type="button" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
                {t(f.label)} <span className="tabular-nums">{counts.get(f.id)}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="grid border-y border-border lg:grid-cols-[minmax(320px,440px)_minmax(0,1fr)]">
          <div className="flex max-h-[520px] min-w-0 flex-col border-line lg:border-r">
            <ul aria-label={t("Queue")} className="min-h-0 flex-1 overflow-auto">
              {shown.length === 0 && (
                <li className="px-3 py-8 text-[12px] text-muted-2">{showSnoozed ? t("Nothing snoozed.") : t("Nothing here, all caught up.")}</li>
              )}
              {shown.map((item) => {
                const on = item === current;
                return (
                  <li key={item.key} className="border-b border-line">
                    <div
                      className={`flex cursor-pointer items-center gap-3 px-3 py-2 ${on ? "bg-seg" : "hover:bg-seg/60"} ${showSnoozed ? "opacity-70" : ""}`}
                      onClick={() => setPicked(item.key)}
                    >
                      <span className="flex min-w-0 flex-1 flex-col">
                        <button
                          type="button"
                          aria-current={on || undefined}
                          onClick={() => setPicked(item.key)}
                          className="truncate text-left text-[13px] font-semibold"
                        >
                          {item.athlete}
                        </button>
                        <span className="truncate text-[11.5px] text-muted-2">{item.text}</span>
                      </span>
                      <span className="flex shrink-0 flex-col items-end gap-0.5 text-[12px] text-muted">
                        <span className={item.urgent ? "text-miss" : ""}>{t(KIND_LABEL[item.kind])}</span>
                        <span suppressHydrationWarning className="text-[11px] text-muted-2">
                          {ago(item.at)}
                        </span>
                      </span>
                      {showSnoozed ? (
                        <button type="button" onClick={() => unsnooze(item)} className="btn shrink-0">
                          {t("Bring back")}
                        </button>
                      ) : item.kind === "meeting" && item.meetingId ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            clear(item);
                            start(() => answerAthleteMeeting(item.meetingId!, true).then(() => router.refresh()));
                          }}
                          className="btn-pri shrink-0"
                        >
                          {t("Accept")}
                        </button>
                      ) : item.kind === "move" && item.moveId ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            clear(item);
                            start(() => markMovesSeen(item.athleteId, [item.moveId!]).then(() => router.refresh()));
                          }}
                          className="btn shrink-0"
                        >
                          {t("Got it")}
                        </button>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
            <div className="flex items-center justify-between gap-3 px-3 py-2 text-[12px] text-muted">
              <button type="button" onClick={() => setShowSnoozed((s) => !s)} className="hover:text-foreground">
                {showSnoozed ? t("Back to the inbox") : t("Snoozed {n}", { n: snoozed.length })}
              </button>
              <span className="text-[11px] text-muted-2">
                J K {t("move")} · E {t("done")} · S {t("snooze")} · R {t("reply")}
              </span>
            </div>
          </div>

          {current ? (
            <InboxDetail
              key={current.key}
              item={current}
              replyRef={reply}
              onCleared={() => clear(current)}
              onSnooze={(forever) => (showSnoozed ? unsnooze(current) : snooze(current, forever))}
            />
          ) : (
            <div className="px-5 py-10 text-[12px] text-muted-2">{t("Pick something from the queue.")}</div>
          )}
        </div>
      </section>

      <section aria-label={t("Roster")} className="mt-7 scroll-mt-4">
        <div className="mb-2 flex flex-wrap items-center gap-3">
          <h2 className="text-[14px] font-semibold">{t("Roster")}</h2>
          <div role="tablist" aria-label={t("Views")} className="seg">
            {ROSTER_VIEWS.map((v) => {
              const n = rows.filter((r) => inView(r, v.id, needsOf(r.id).count)).length;
              if (v.id !== "all" && n === 0) return null;
              return (
                <button key={v.id} type="button" role="tab" aria-selected={view === v.id} onClick={() => setView(v.id)}>
                  {t(v.label)} <span className="tabular-nums">{n}</span>
                </button>
              );
            })}
          </div>
          <span className="flex-1" />
          <input
            ref={search}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("Search athletes")}
            aria-label={t("Search athletes")}
            className="field w-48 placeholder:text-muted-2"
          />
          <div role="group" aria-label={t("Group by phase")} className="seg">
            <button type="button" aria-pressed={grouped} onClick={() => setGrouped(true)}>
              {t("By phase")}
            </button>
            <button type="button" aria-pressed={!grouped} onClick={() => setGrouped(false)}>
              {t("None")}
            </button>
          </div>
        </div>
        {visible.length === 0 ? (
          <div className="border-y border-border py-6 text-[12px] text-muted-2">
            {rows.length === 0 ? t("No athletes yet.") : t("No athlete matches.")}
          </div>
        ) : (
          <RosterTable
            ref={roster}
            groups={groups}
            needs={needsOf}
            picked={current?.athleteId ?? null}
            onNeeds={focusAthlete}
            sort={sort}
            onSort={setSort}
            average={visible}
          />
        )}
      </section>
    </>
  );
}
