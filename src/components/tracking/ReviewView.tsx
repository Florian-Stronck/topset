"use client";

import { Select } from "@/components/Select";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AthleteLinkButton } from "@/components/AthleteLink";
import { useCoachActions } from "@/components/CoachActions";
import { PhoneClips } from "@/components/PhoneClips";
import { RowVideos } from "@/components/RowVideos";
import { formatAnswer, LOW_READINESS, readinessOf, type CheckinAnswerData, type CheckinQuestionData } from "@/lib/checkins";
import { dayStatus, daySets, offPlan, prescribedRpe, rpeDelta, type DayStatus, type OffPlan } from "@/lib/compliance";
import { formatDate, formatMoment, weekdayOf, weekdayOfDay } from "@/lib/dates";
import { useCommands, type Command } from "@/lib/commands";
import { plural, t, weekdayShort } from "@/lib/i18n";
import { estimate1RM, rpeTableFor, formatPrescription, maxesOf, oneRepMaxFor, resolveDay } from "@/lib/intensity";
import { colorOfTarget, setTrackingPref, tierShade, usePref } from "@/lib/prefs";
import { TIERS, tierLabel } from "@/lib/settings";
import type { AthleteCheckins, MessageData } from "@/lib/queries";
import { dateOfDay, weekOn } from "@/lib/schedule";
import { volumeText } from "@/lib/duration";
import { formatEffort, formatSet, rpeOf } from "@/lib/setlog";
import {
  attentionOf,
  keepRow,
  keepSession,
  LIFT_FILTERS,
  needsReview,
  REVIEW_FILTERS,
  sessionActivity,
  topSetOf,
  weekStats,
  type LiftFilter,
  type PreviousLog,
  type ReviewFilter,
  type RowFacts,
  type SessionFacts,
  type TopSet,
} from "@/lib/tracking";
import type { AthleteData, BlockData, DayData, RowData } from "@/lib/types";
import type { ClipView } from "@/lib/athlete-videos";
import type { VideoFile } from "@/lib/videos";

const FILTER_LABEL: Record<ReviewFilter, string> = {
  all: "All",
  unreviewed: "To review",
  offplan: "Off plan",
  missed: "Missed",
  prs: "PRs",
};

const LIFT_LABEL: Record<LiftFilter, string> = {
  all: "Every exercise",
  main: "Competition lifts",
  variations: "Variations",
  accessories: "Accessories",
};

const STATUS_LABEL: Record<DayStatus, string> = {
  done: "Done",
  partial: "Partly done",
  missed: "Missed",
  today: "Today",
  upcoming: "Still to come",
  rest: "Rest",
  none: "",
};

type Line = {
  row: RowData;
  target: number | null;
  /** The 1RM the row is trained off, for reading loads as %1RM. */
  oneRM: number | null;
  off: OffPlan | null;
  pr: boolean;
  top: TopSet | null;
  e1rm: number | null;
  previous: PreviousLog | null;
  facts: RowFacts;
};

type Session = {
  day: DayData;
  ymd: string;
  /** Where the plan put it, when the athlete moved it to `ymd`. */
  movedFrom: string | null;
  weekday: number;
  status: DayStatus;
  lines: Line[];
  kept: Line[];
  answers: CheckinAnswerData[];
  readiness: { score: number | null; low: { label: string; value: string }[] };
  unreviewed: boolean;
  messages: MessageData[];
  facts: SessionFacts;
};

const NO_MOVES: Record<string, string> = {};
const NO_PAUSED: string[] = [];

/**
 * Review: the open week's sessions, one card each, every exercise on one line — the plan,
 * what was done, the 1RM it implies against last time — opening to its sets, notes and
 * videos. The coach marks a session reviewed, or writes the athlete a note about it, which
 * marks it too. Filters and a count of what needs attention sit on top.
 */
export function ReviewView({
  block: initialBlock,
  athlete,
  initialWeek,
  today,
  videos,
  checkins,
  messages: initialMessages,
  moves = NO_MOVES,
  previous,
  show,
  hasLink,
  paused = NO_PAUSED,
}: {
  /** Sessions not trained because another program is active on their dates. */
  paused?: string[];
  block: BlockData;
  athlete: AthleteData;
  initialWeek: number;
  /** `YYYY-MM-DD` on this computer. */
  today: string;
  videos: Record<string, VideoFile[]>;
  checkins: AthleteCheckins;
  /** The coach's notes to this athlete, oldest first. */
  messages: MessageData[];
  /** Session → the day the athlete moved it to. */
  moves?: Record<string, string>;
  /** Per row, the last earlier time its exercise was logged. */
  previous: Record<string, PreviousLog>;
  /** A filter asked for in the link (from Overview, say). */
  show: ReviewFilter | null;
  hasLink: boolean;
}) {
  const { markReviewed, sendMessage, editMessage, deleteMessage, phone } = useCoachActions();
  const [block, setBlock] = useState(initialBlock);
  const [messages, setMessages] = useState(initialMessages);
  const [synced, setSynced] = useState({ block: initialBlock, messages: initialMessages });
  const [week, setWeekState] = useState(initialWeek);
  const router = useRouter();
  const [focused, setFocused] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [openRows, setOpenRows] = useState<Set<string>>(() => new Set());
  const [, startTransition] = useTransition();
  const prefs = usePref("tracking");

  // Fresh data from the server (a refresh, or an action's revalidation) replaces ours.
  if (synced.block !== initialBlock || synced.messages !== initialMessages) {
    if (synced.block.id !== initialBlock.id) setWeekState(initialWeek);
    setSynced({ block: initialBlock, messages: initialMessages });
    setBlock(initialBlock);
    setMessages(initialMessages);
  }

  // A filter in the link wins once, then the coach's own choice holds.
  useEffect(() => {
    if (!show) return;
    setTrackingPref({ filter: show });
    const params = new URLSearchParams(window.location.search);
    params.delete("show");
    window.history.replaceState(null, "", `?${params.toString()}`);
  }, [show]);

  const weekCount = block.weeks.length;
  const activeWeek = Math.min(Math.max(1, week), weekCount);
  const setWeek = (next: number | ((w: number) => number)) => {
    setWeekState((w) => {
      const value = Math.min(Math.max(1, typeof next === "function" ? next(w) : next), weekCount);
      const params = new URLSearchParams(window.location.search);
      params.set("week", String(value));
      window.history.replaceState(null, "", `?${params.toString()}`);
      return value;
    });
  };

  const unit = athlete.unit === "LB" ? "lb" : "kg";
  const maxes = maxesOf(block, athlete);
  const questions = checkins.questions;
  const weekly = useMemo(() => new Set(questions.filter((q) => q.cadence === "WEEKLY").map((q) => q.id)), [questions]);
  const answersByDay = useMemo(() => {
    const map = new Map<string, CheckinAnswerData[]>();
    for (const a of checkins.answers) map.set(a.day, [...(map.get(a.day) ?? []), a]);
    return map;
  }, [checkins.answers]);

  /** Every session of the phase, worked out once. */
  const sessionsByWeek = useMemo(() => {
    return block.weeks.map((w) =>
      w.days
        .filter((day) => !day.rest && day.rows.some((r) => r.exercise.trim() !== ""))
        .map((day): Session => {
          const planned = dateOfDay(block.startDate, w.order, day.index);
          const ymd = moves[day.id] ?? planned;
          const resolved = resolveDay(day.rows, maxes);
          const past = ymd < today;
          const lines = day.rows
            .filter((r) => r.exercise.trim() !== "")
            .map((row): Line => {
              const target = resolved.get(row.id)?.weight ?? null;
              const off = offPlan(row, target, past);
              const pr = row.logs?.some((l) => l.pr) ?? false;
              const top = topSetOf(row);
              return {
                row,
                target,
                oneRM: oneRepMaxFor(row.target, row.tier, maxes, row.exercise),
                off,
                pr,
                top,
                e1rm: top ? estimate1RM(top.weight, top.reps, top.rpe, athlete.unit, rpeTableFor(maxes)) : null,
                previous: previous[row.id] ?? null,
                facts: { tier: row.tier, off, pr },
              };
            });
          const kept = lines.filter((l) => keepRow(l.facts, prefs.filter, prefs.lifts));
          const answers = (answersByDay.get(ymd) ?? []).filter((a) => !weekly.has(a.questionId));
          const readiness = readinessOf(questions, answers);
          const activity = sessionActivity(day, answers);
          const unreviewed = needsReview(activity.hasWork, activity.last, day.reviewedAt ?? null);
          const status = dayStatus(ymd, today, daySets(day.rows), true);
          return {
            day,
            ymd,
            movedFrom: ymd === planned ? null : planned,
            weekday: ymd === planned ? weekdayOfDay(block.startDate, day.index) : weekdayOf(ymd),
            status,
            lines,
            kept,
            answers,
            readiness,
            unreviewed,
            messages: messages.filter((m) => m.sender === "coach" && (m.dayId === day.id || (m.dayId === null && m.day === ymd))),
            facts: { status, unreviewed, kept: kept.length, readiness: readiness.score },
          };
        }),
    );
  }, [answersByDay, athlete.unit, block, maxes, messages, moves, prefs.filter, prefs.lifts, previous, questions, today, weekly]);

  const sessions = sessionsByWeek[activeWeek - 1] ?? [];
  const shown = sessions.filter((s) => keepSession(s.facts, prefs.filter, prefs.showUpcoming));
  const attention = attentionOf(sessions.map((s) => ({ facts: s.facts, rows: s.lines.map((l) => l.facts) })));
  const stats = weekStats(block);
  const current = stats[activeWeek - 1];
  const anyLogged = block.weeks.some((w) => w.days.some((d) => d.rows.some((r) => r.actualWeight !== null || (r.logs?.length ?? 0) > 0)));
  const allSessions = sessionsByWeek.flatMap((list, i) => list.map((s) => ({ s, week: i + 1 })));

  const focusedSession = shown.find((s) => s.day.id === focused) ?? shown[0] ?? null;

  // Open on today's session, else the next one, when the week being trained is shown.
  const nowWeek = weekOn(block.startDate, weekCount, today);
  const openId = nowWeek === activeWeek ? shown.find((s) => s.ymd >= today)?.day.id : undefined;
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current || !openId) return;
    opened.current = true;
    setFocused(openId);
    document.getElementById(`session-${openId}`)?.scrollIntoView({ block: "start" });
  }, [openId]);

  function focusSession(dayId: string, weekOf?: number) {
    if (weekOf !== undefined && weekOf !== activeWeek) setWeek(weekOf);
    setFocused(dayId);
    setCollapsed((c) => {
      const next = new Set(c);
      next.delete(dayId);
      return next;
    });
    requestAnimationFrame(() => document.getElementById(`session-${dayId}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
  }

  function step(by: 1 | -1) {
    if (shown.length === 0) return;
    const at = focusedSession ? shown.findIndex((s) => s.day.id === focusedSession.day.id) : -1;
    const next = shown[Math.min(shown.length - 1, Math.max(0, at + by))];
    focusSession(next.day.id);
  }

  function setReviewed(dayIds: string[], on: boolean) {
    const stamp = on ? new Date().toISOString() : null;
    setBlock((b) => ({
      ...b,
      weeks: b.weeks.map((w) => ({ ...w, days: w.days.map((d) => (dayIds.includes(d.id) ? { ...d, reviewedAt: stamp } : d)) })),
    }));
    startTransition(async () => {
      await markReviewed(dayIds, on);
    });
  }

  function toggleCollapsed(dayId: string) {
    setCollapsed((c) => {
      const next = new Set(c);
      if (next.has(dayId)) next.delete(dayId);
      else next.add(dayId);
      return next;
    });
  }

  function toggleRow(rowId: string) {
    setOpenRows((o) => {
      const next = new Set(o);
      if (next.has(rowId)) next.delete(rowId);
      else next.add(rowId);
      return next;
    });
  }

  const commands = useMemo<Command[]>(() => {
    const list: Command[] = [
      { id: "week-prev", group: "Week", title: t("Previous week"), run: () => setWeek((w) => w - 1) },
      { id: "week-next", group: "Week", title: t("Next week"), run: () => setWeek((w) => w + 1) },
      {
        id: "go-today",
        group: "Go",
        title: t("Go to today"),
        keywords: "now current this week",
        run: () => {
          // Another phase holds today: the page opens on it, at today's week.
          if (!nowWeek) return router.push(`/tracking?athlete=${athlete.id}`);
          const s = sessionsByWeek[nowWeek - 1]?.find((x) => x.ymd >= today);
          if (s) focusSession(s.day.id, nowWeek);
          else setWeek(nowWeek);
        },
      },
      ...Array.from({ length: weekCount }, (_, i): Command => ({
        id: `week-${i + 1}`,
        group: "Week",
        title: t("Go to week {n}", { n: i + 1 }),
        kind: "week",
        run: () => setWeek(i + 1),
      })),
      ...allSessions.map(
        ({ s, week: w }): Command => ({
          id: `session-${s.day.id}`,
          group: "Session",
          title: `${t("Week {n}", { n: w })} · ${weekdayShort(s.weekday)} — ${s.day.label}`,
          keywords: `session ${s.ymd}`,
          kind: "week",
          run: () => focusSession(s.day.id, w),
        }),
      ),
      { id: "session-next", group: "Session", title: t("Next session"), run: () => step(1) },
      { id: "session-prev", group: "Session", title: t("Previous session"), run: () => step(-1) },
      {
        id: "session-expand",
        group: "Session",
        title: t("Expand / collapse the session"),
        run: () => focusedSession && toggleCollapsed(focusedSession.day.id),
      },
      {
        id: "session-expand-all",
        group: "Session",
        title: collapsed.size > 0 ? t("Expand every session") : t("Collapse every session"),
        run: () => setCollapsed(collapsed.size > 0 ? new Set() : new Set(shown.map((s) => s.day.id))),
      },
      {
        id: "session-videos",
        group: "Session",
        title: t("Videos for this session"),
        keywords: "video form check",
        run: () => {
          if (!focusedSession) return;
          setOpenRows((o) => new Set([...o, ...focusedSession.lines.filter((l) => (videos[l.row.id]?.length ?? 0) > 0 || l.top).map((l) => l.row.id)]));
        },
      },
      {
        id: "session-review",
        group: "Session",
        title: focusedSession && !focusedSession.unreviewed && focusedSession.day.reviewedAt ? t("Mark the session not reviewed") : t("Mark the session reviewed"),
        keywords: "review done seen",
        run: () => focusedSession && setReviewed([focusedSession.day.id], !(focusedSession.day.reviewedAt && !focusedSession.unreviewed)),
      },
      {
        id: "session-feedback",
        group: "Session",
        title: t("Write feedback for this session"),
        keywords: "message note athlete inbox comment",
        run: () => {
          if (!focusedSession) return;
          focusSession(focusedSession.day.id);
          // The box, or the button that opens it when there's no feedback yet.
          const id = focusedSession.day.id;
          requestAnimationFrame(() => {
            const box = document.getElementById(`feedback-${id}`) as HTMLTextAreaElement | null;
            if (box) box.focus();
            else document.getElementById(`write-feedback-${id}`)?.click();
          });
        },
      },
      {
        id: "session-next-unreviewed",
        group: "Session",
        title: t("Next session to review"),
        keywords: "review unreviewed inbox",
        run: () => {
          const at = allSessions.findIndex(({ s }) => s.day.id === focusedSession?.day.id);
          const order = [...allSessions.slice(at + 1), ...allSessions.slice(0, at + 1)];
          const next = order.find(({ s }) => s.unreviewed);
          if (next) focusSession(next.s.day.id, next.week);
        },
      },
      {
        id: "week-review-all",
        group: "Session",
        title: t("Mark the whole week reviewed"),
        run: () => setReviewed(sessions.filter((s) => s.status !== "upcoming").map((s) => s.day.id), true),
      },
      ...REVIEW_FILTERS.map(
        (f): Command => ({
          id: `track-filter-${f}`,
          group: "Filter",
          title:
            f === "all"
              ? t("Show every session")
              : f === "unreviewed"
                ? t("Show only sessions to review")
                : f === "offplan"
                  ? t("Show only off-plan exercises")
                  : f === "missed"
                    ? t("Show only missed exercises")
                    : t("Show only PRs"),
          keywords: "filter",
          run: () => setTrackingPref({ filter: f }),
        }),
      ),
      ...LIFT_FILTERS.map(
        (f): Command => ({
          id: `track-lifts-${f}`,
          group: "Filter",
          title: f === "all" ? t("Every exercise") : f === "main" ? t("Only competition lifts") : f === "variations" ? t("Only variations") : t("Only accessories"),
          keywords: "filter tier",
          run: () => setTrackingPref({ lifts: f }),
        }),
      ),
      {
        id: "track-toggle-sets",
        group: "Filter",
        title: prefs.expandAll ? t("Stop expanding every set") : t("Expand every set"),
        run: () => setTrackingPref({ expandAll: !prefs.expandAll }),
      },
      {
        id: "track-toggle-upcoming",
        group: "Filter",
        title: prefs.showUpcoming ? t("Hide sessions still to come") : t("Show sessions still to come"),
        run: () => setTrackingPref({ showUpcoming: !prefs.showUpcoming }),
      },
      {
        id: "track-toggle-cues",
        group: "Filter",
        title: prefs.showCues ? t("Hide coach notes, tempo and rest") : t("Show coach notes, tempo and rest"),
        run: () => setTrackingPref({ showCues: !prefs.showCues }),
      },
      {
        id: "track-attention",
        group: "Filter",
        title: t("Jump to what needs attention"),
        run: () => document.getElementById("review-attention")?.scrollIntoView({ block: "start", behavior: "smooth" }),
      },
    ];
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allSessions, collapsed, focusedSession, prefs, sessions, shown, videos, weekCount, activeWeek, nowWeek, sessionsByWeek, today, athlete.id, router]);
  useCommands("tracking-review", commands, 1);

  const sendFor = (s: Session) => async (body: string) => {
    const { message, reviewedAt } = await sendMessage(athlete.id, s.day.id, s.ymd, body);
    setMessages((m) => [...m, message]);
    setBlock((b) => ({
      ...b,
      weeks: b.weeks.map((w) => ({ ...w, days: w.days.map((d) => (d.id === s.day.id ? { ...d, reviewedAt } : d)) })),
    }));
  };

  const filterCount: Partial<Record<ReviewFilter, number>> = {
    unreviewed: attention.unreviewed,
    offplan: attention.offPlan,
    missed: attention.missed,
    prs: attention.prs,
  };
  // One column per set, as many as the busiest exercise on screen needs.
  const setCols = Math.max(1, ...shown.flatMap((s) => s.kept.map((l) => Math.max(l.row.sets ?? 0, (l.row.logs ?? []).length))));
  const lowReady = sessions.find((s) => s.readiness.score !== null && s.readiness.score <= LOW_READINESS);

  return (
    <div>
      {!anyLogged && (
        <div className="mt-4 flex flex-wrap items-center gap-3 text-[13px]">
          <span className="min-w-0 flex-1 text-muted">
            {t("Nothing logged in this phase yet")}.{" "}
            {t("Send {name} their check-in link and every set they log on their phone shows up here.", { name: athlete.name })}
          </span>
          {!phone && <AthleteLinkButton athleteId={athlete.id} name={athlete.name} hasLink={hasLink} />}
        </div>
      )}

      <WeekTiles weeks={sessionsByWeek} stats={stats} active={activeWeek} current={nowWeek} onSelect={setWeek} />
      {(() => {
        const n = (block.weeks[activeWeek - 1]?.days ?? []).filter((d) => paused.includes(d.id) && d.rows.some((r) => r.exercise.trim() !== "")).length;
        return n > 0 ? (
          <p className="mt-2 text-[12px] text-warn">
            {plural(n, "{n} session this week isn't trained: another program is active then.", "{n} sessions this week aren't trained: another program is active then.")}
          </p>
        ) : null;
      })()}

      <div id="review-attention" className="flex scroll-mt-4 flex-wrap items-center gap-3 py-3">
        <div role="group" aria-label={t("Filter")} className="seg">
          {REVIEW_FILTERS.map((f) => (
            <button key={f} type="button" aria-pressed={prefs.filter === f} onClick={() => setTrackingPref({ filter: f })}>
              {t(FILTER_LABEL[f])}
              {(filterCount[f] ?? 0) > 0 && <span className={`ml-1 tabular-nums ${f === "unreviewed" ? "text-accent" : ""}`}>{filterCount[f]}</span>}
            </button>
          ))}
        </div>
        <Select
          value={prefs.lifts}
          aria-label={t("Exercises")}
          onChange={(lifts) => setTrackingPref({ lifts })}
          options={LIFT_FILTERS.map((f) => ({ value: f, label: t(LIFT_LABEL[f]) }))}
          className="field flex items-center hover:border-muted-2"
        />
        <Toggle on={prefs.expandAll} onChange={(v) => setTrackingPref({ expandAll: v })} label={t("Every set")} />
        <Toggle on={prefs.showCues} onChange={(v) => setTrackingPref({ showCues: v })} label={t("Coach notes")} />
        <Toggle on={prefs.showUpcoming} onChange={(v) => setTrackingPref({ showUpcoming: v })} label={t("Still to come")} />
        {attention.lowReadiness > 0 && lowReady && (
          <button type="button" onClick={() => focusSession(lowReady.day.id)} className="text-[12px] text-warn hover:underline">
            {plural(attention.lowReadiness, "{n} low readiness", "{n} low readiness")}
          </button>
        )}
        {current && (
          <span className="ml-auto text-[12px] text-muted-2">
            {t("{done}/{of} sets", { done: current.setsDone, of: current.setsPrescribed })}
            {current.rpeDelta !== null && `, ${t("RPE {delta} vs plan", { delta: `${current.rpeDelta > 0 ? "+" : ""}${current.rpeDelta}` })}`}
            {current.tonnage > 0 && `, ${current.tonnage.toLocaleString()} ${unit}`}
          </span>
        )}
      </div>

      {shown.length === 0 ? (
        <div className="border-t border-border py-6 text-[12px] text-muted-2">
          {sessions.length === 0 ? t("No sessions in this week.") : t("Nothing here with these filters.")}
          {prefs.filter !== "all" && (
            <button type="button" onClick={() => setTrackingPref({ filter: "all" })} className="ml-2 text-accent hover:underline">
              {t("Show every session")}
            </button>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="sheet min-w-[760px]">
            <thead>
              <tr>
                <th>{t("Exercise")}</th>
                <th>{t("Plan")}</th>
                <th className="num">{unit}</th>
                {Array.from({ length: setCols }, (_, i) => (
                  <th key={i} className="w-[64px] border-l border-line">
                    {t("Set {n}", { n: i + 1 })}
                  </th>
                ))}
                <th className="num">e1RM</th>
                <th>{t("Off plan")}</th>
              </tr>
            </thead>
            {shown.map((s) => (
              <SessionCard
                key={s.day.id}
                session={s}
                unit={unit}
                athleteUnit={athlete.unit}
                sets={setCols}
                open={!collapsed.has(s.day.id)}
                onToggle={() => toggleCollapsed(s.day.id)}
                onFocus={() => setFocused(s.day.id)}
                questions={questions}
                videos={videos}
                openRows={openRows}
                expandAll={prefs.expandAll}
                showCues={prefs.showCues}
                onToggleRow={toggleRow}
                onReviewed={(on) => setReviewed([s.day.id], on)}
                onSend={sendFor(s)}
                onEdit={async (id, body) => {
                  const m = await editMessage(id, body);
                  setMessages((list) => list.map((x) => (x.id === id ? m : x)));
                }}
                onDelete={(id) => {
                  setMessages((list) => list.filter((x) => x.id !== id));
                  startTransition(() => deleteMessage(id));
                }}
              />
            ))}
          </table>
        </div>
      )}
    </div>
  );
}

function Toggle({ on, onChange, label }: { on: boolean; onChange: (on: boolean) => void; label: string }) {
  return (
    <label className="flex items-center gap-1.5 text-[12px] text-muted hover:text-foreground">
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} className="size-3.5 accent-[var(--accent)]" />
      {label}
    </label>
  );
}

/** The phase's weeks as tabs, each with how much of it was done and what waits for review. */
function WeekTiles({
  weeks,
  stats,
  active,
  current,
  onSelect,
}: {
  weeks: Session[][];
  stats: ReturnType<typeof weekStats>;
  active: number;
  /** The week being trained today, if it is in this phase. */
  current: number | null;
  onSelect: (week: number) => void;
}) {
  return (
    <div role="tablist" aria-label={t("Weeks")} className="flex gap-[22px] overflow-x-auto border-b border-line">
      {weeks.map((sessions, i) => {
        const stat = stats[i];
        const share = !stat || stat.setsPrescribed === 0 ? null : Math.round((stat.setsDone / stat.setsPrescribed) * 100);
        const on = i + 1 === active;
        const toReview = sessions.filter((s) => s.unreviewed).length;
        return (
          <button
            key={i}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onSelect(i + 1)}
            title={sessions.map((s) => `${weekdayShort(s.weekday)} ${s.day.label}: ${t(STATUS_LABEL[s.status])}`).join("\n")}
            className={`-mb-px flex shrink-0 items-baseline gap-1.5 border-b-2 py-2 text-[13px] ${on ? "border-foreground font-medium text-foreground" : "border-transparent text-muted hover:text-foreground"}`}
          >
            {t("Week {n}", { n: i + 1 })}
            {i + 1 === current && <span className="text-[11px] font-normal text-accent">{t("now")}</span>}
            {share !== null && <span className="text-[11px] font-normal tabular-nums text-muted-2">{share}%</span>}
            {toReview > 0 && <span className="text-[11px] font-normal tabular-nums text-accent">{toReview}</span>}
          </button>
        );
      })}
    </div>
  );
}

function SessionCard({
  session: s,
  unit,
  athleteUnit,
  sets,
  open,
  onToggle,
  onFocus,
  questions,
  videos,
  openRows,
  expandAll,
  showCues,
  onToggleRow,
  onReviewed,
  onSend,
  onEdit,
  onDelete,
}: {
  session: Session;
  unit: string;
  athleteUnit: AthleteData["unit"];
  /** How many set columns the table has. */
  sets: number;
  open: boolean;
  onToggle: () => void;
  onFocus: () => void;
  questions: CheckinQuestionData[];
  videos: Record<string, VideoFile[]>;
  openRows: Set<string>;
  expandAll: boolean;
  showCues: boolean;
  onToggleRow: (rowId: string) => void;
  onReviewed: (on: boolean) => void;
  onSend: (body: string) => Promise<void>;
  onEdit: (id: string, body: string) => Promise<void>;
  onDelete: (id: string) => void;
}) {
  const { clips } = useCoachActions();
  const reviewed = !s.unreviewed && !!s.day.reviewedAt;
  const low = s.readiness.score !== null && s.readiness.score <= LOW_READINESS;
  const yesNo = { yes: t("Yes"), no: t("No") };
  const answerText = s.answers
    .map((a) => {
      const q = questions.find((x) => x.id === a.questionId);
      return q ? `${q.label}: ${formatAnswer(q, a.value, yesNo)}` : null;
    })
    .filter(Boolean)
    .join(", ");
  const notes = s.answers.filter((a) => questions.find((q) => q.id === a.questionId)?.kind === "TEXT" && a.value);
  // The feedback box shows once asked for, or when there is feedback already.
  const [writing, setWriting] = useState(false);
  const feedback = s.status !== "upcoming" && (writing || s.messages.length > 0);
  const span = sets + 5;

  return (
    <tbody id={`session-${s.day.id}`} onMouseDown={onFocus} className="scroll-mt-4">
      <tr>
        <td colSpan={span} className="!h-auto border-b-border bg-background !pt-7 !pb-2">
          <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
            <button type="button" onClick={onToggle} aria-expanded={open} className="text-[14px] font-semibold hover:text-accent">
              {s.day.label}
            </button>
            <span className="text-[12px] text-muted" title={answerText || undefined}>
              {weekdayShort(s.weekday)} {formatDate(s.ymd)}
              {s.readiness.score !== null && (
                <span className={low ? "text-warn" : ""}>
                  , {t("readiness {n}", { n: s.readiness.score })}
                  {low && s.readiness.low.length > 0 && ` (${s.readiness.low.map((l) => `${l.label.toLowerCase()} ${l.value}`).join(", ")})`}
                </span>
              )}
              {s.status === "missed" || s.status === "partial" ? <span className={s.status === "missed" ? "text-miss" : "text-warn"}>, {t(STATUS_LABEL[s.status]).toLowerCase()}</span> : null}
              {s.movedFrom && (
                <span title={t("The athlete moved this session from {date}", { date: formatDate(s.movedFrom) })}>, {t("moved from {date}", { date: formatDate(s.movedFrom) })}</span>
              )}
            </span>
            {notes.map((a) => (
              <span key={a.id} className="max-w-[260px] truncate text-muted" title={a.value ?? ""}>
                “{a.value}”
              </span>
            ))}
            <span className="ml-auto flex items-center gap-3">
              {s.unreviewed && <span className="text-[12px] text-accent">{t("to review")}</span>}
              {s.status !== "upcoming" && !feedback && (
                <button id={`write-feedback-${s.day.id}`} type="button" onClick={() => setWriting(true)} className="text-[12px] text-muted hover:text-foreground">
                  {t("Write feedback")}
                </button>
              )}
              {s.status !== "upcoming" && (
                <button
                  type="button"
                  onClick={() => onReviewed(!reviewed)}
                  title={reviewed ? t("Reviewed. Click to mark it not reviewed") : t("Mark reviewed")}
                  className={reviewed ? "text-[12px] text-ok hover:underline" : "btn"}
                >
                  {reviewed ? t("Reviewed") : t("Mark reviewed")}
                </button>
              )}
            </span>
          </div>
        </td>
      </tr>

      {open && (
        <>
          {s.kept.map((line) => (
            <ExerciseLine
              key={line.row.id}
              line={line}
              unit={unit}
              athleteUnit={athleteUnit}
              sets={sets}
              videos={videos[line.row.id] ?? []}
              clips={clips[line.row.id] ?? []}
              open={expandAll || openRows.has(line.row.id)}
              showCues={showCues}
              onToggle={() => onToggleRow(line.row.id)}
            />
          ))}
          {s.kept.length < s.lines.length && (
            <tr>
              <td colSpan={span} className="!h-7 text-[12px] text-muted-2">
                {t("{n} more hidden by the filters", { n: s.lines.length - s.kept.length })}
              </td>
            </tr>
          )}
          {feedback && (
            <tr>
              <td colSpan={span} className="!py-2">
                <Feedback session={s} autoFocus={writing} onSend={onSend} onEdit={onEdit} onDelete={onDelete} />
              </td>
            </tr>
          )}
        </>
      )}
    </tbody>
  );
}

/** "82%" — a load as a share of the 1RM it is trained off; null without one. */
function pctText(weight: number | null, oneRM: number | null): string | null {
  return weight === null || !oneRM ? null : `${Math.round((weight / oneRM) * 100)}%`;
}

/** "RIR 2 (@8)" — the effort as logged, an RIR with the RPE it counts as. */
function effortText(log: { rpe: number | null; rir: number | null }): string {
  const logged = formatEffort(log);
  return log.rpe === null && log.rir !== null ? `${logged} (@${rpeOf(log)})` : logged;
}

function ExerciseLine({
  line,
  unit,
  athleteUnit,
  sets,
  videos,
  clips,
  open,
  showCues,
  onToggle,
}: {
  line: Line;
  unit: string;
  athleteUnit: AthleteData["unit"];
  sets: number;
  videos: VideoFile[];
  clips: ClipView[];
  open: boolean;
  showCues: boolean;
  onToggle: () => void;
}) {
  const { row, target, oneRM, off, pr, e1rm, previous } = line;
  const { phone } = useCoachActions();
  const count = phone ? clips.length : videos.length;
  const logs = row.logs ?? [];
  const doneLogs = logs.filter((l) => l.done);
  const weights = new Set(doneLogs.map((l) => l.weight));
  // One weight for every set goes in the kg column; otherwise each set carries its own.
  const oneWeight = row.duration === null && weights.size <= 1;
  const weight = doneLogs.length > 0 ? (oneWeight ? doneLogs[0].weight : null) : row.actualWeight;
  const planned = prescribedRpe(row);
  const under = off?.reasons.includes("under") ?? false;
  // The planned weight sits under the weight column's hover, not in the plan, so it reads once.
  const plan = `${volumeText(row)} @ ${formatPrescription(row, athleteUnit)}`;
  // Tinted and badged the way the programming grid has it.
  const targetColors = usePref("targetColors");
  const tierColors = usePref("tierColors");
  const own = colorOfTarget(targetColors, row.target);
  const tint = own === null ? null : tierShade(own, row.tier);
  const delta = e1rm !== null && previous?.e1rm != null ? Math.round((e1rm - previous.e1rm) * 10) / 10 : null;
  const cues = [row.coachNotes, row.tempo && `${t("Tempo")} ${row.tempo}`, row.restTime && `${t("Rest")} ${row.restTime}`].filter(Boolean).join(", ");
  const span = sets + 5;
  return (
    <>
      <tr
        onClick={onToggle}
        aria-expanded={open}
        style={tint ? ({ "--tint": tint } as React.CSSProperties) : undefined}
        className={`cursor-pointer ${tint ? "bg-[color-mix(in_srgb,var(--tint)_9%,transparent)] hover:bg-[color-mix(in_srgb,var(--tint)_14%,transparent)]" : "hover:bg-seg/50"}`}
      >
        <td className="max-w-[260px] !py-1.5">
          <span className="flex items-center gap-2">
            <span
              title={tierLabel(row.tier)}
              style={{ backgroundColor: own === null ? tierColors[row.tier] : tierShade(own, row.tier) }}
              className={`grid size-[18px] shrink-0 place-items-center rounded-[4px] text-[10px] font-semibold text-white ${!tint && row.tier === "ACCESSORY" ? "opacity-40" : ""}`}
            >
              {TIERS.indexOf(row.tier) + 1}
            </span>
            <span className="truncate">{row.exercise}</span>
            {pr && (
              <span title={t("The athlete flagged a PR")} className="shrink-0 text-[11px] font-semibold text-pr">
                {t("PR")}
              </span>
            )}
            {count > 0 && <span className="shrink-0 text-[11px] text-muted-2">{plural(count, "{n} video", "{n} videos")}</span>}
          </span>
          {row.athleteNotes && <span className="block truncate pl-[26px] text-[11.5px] text-muted">“{row.athleteNotes}”</span>}
          {showCues && cues && <span className="block truncate pl-[26px] text-[11px] text-muted-2">{cues}</span>}
        </td>
        <td className="text-muted">{plan}</td>
        <td className={`num ${under ? "text-warn" : ""}`} title={target !== null ? t("Planned {w} {u}", { w: target, u: unit }) : undefined}>
          {weight ?? ""}
        </td>
        {Array.from({ length: sets }, (_, i) => {
          const l = logs.find((x) => x.setIndex === i);
          if (!l || !l.done) return <td key={i} className="border-l border-line" />;
          const rpe = l.rpe ?? (l.rir !== null ? rpeOf(l) : null);
          const over = planned !== null && rpe !== null && rpe - planned > 1;
          const lift = row.duration !== null ? formatSet(l) : oneWeight ? `${l.reps ?? ""}` : `${l.weight ?? ""}×${l.reps ?? ""}`;
          return (
            <td key={i} className={`whitespace-nowrap border-l border-line ${l.pr ? "text-pr" : ""}`}>
              {lift}
              {row.duration === null && (l.rpe !== null || l.rir !== null) && <span className={over ? "text-warn" : "text-muted-2"}> {formatEffort(l)}</span>}
            </td>
          );
        })}
        <td className="num" title={e1rm !== null ? t("Estimated 1RM from the top set") : undefined}>
          {e1rm ?? ""}
          {delta !== null && delta !== 0 && <span className={`ml-1 text-[11px] ${delta > 0 ? "text-ok" : "text-muted-2"}`}>{delta > 0 ? `+${delta}` : delta}</span>}
        </td>
        <td className="text-[12px]">
          {off?.level === "miss" ? <span className="text-miss">{t("not done")}</span> : off && off.level === "warn" ? <OffChip off={off} row={row} target={target} /> : null}
        </td>
      </tr>

      {open && (
        <tr>
          <td colSpan={span} className="!h-auto bg-background !py-2.5">
            <div className="grid gap-4 md:grid-cols-2">
              <div className="min-w-0 text-[12px] text-muted">
                {logs.some((l) => !l.done) && (
                  <div>{t("Not done: {sets}", { sets: logs.filter((l) => !l.done).map((l) => t("set {n}", { n: l.setIndex + 1 })).join(", ") })}</div>
                )}
                {logs.length === 0 && row.actualWeight === null && <div className="text-muted-2">{t("No sets logged.")}</div>}
                {logs.some((l) => l.rpe === null && l.rir !== null) && <div>{logs.filter((l) => l.done).map((l) => effortText(l)).join(", ")}</div>}
                {previous && (
                  <div className="text-muted-2">
                    {t("Last time ({date})", { date: formatDate(previous.ymd) })}: {previous.weight} {unit}
                    {previous.reps !== null && ` × ${previous.reps}`}
                    {previous.rpe !== null && ` @${previous.rpe}`}
                    {pctText(previous.weight, oneRM) && `, ${pctText(previous.weight, oneRM)}`}
                    {previous.e1rm !== null && `, ${t("e1RM")} ${previous.e1rm}`}
                  </div>
                )}
                {cues && <div className="text-muted-2">{cues}</div>}
              </div>
              <div className="min-w-0 space-y-2">
                {!row.athleteNotes && <div className="text-[12px] text-muted-2">{t("No note from the athlete.")}</div>}
                {phone ? <PhoneClips clips={clips} /> : <RowVideos rowId={row.id} exercise={row.exercise} videos={videos} />}
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

function OffChip({ off, row, target }: { off: OffPlan; row: RowData; target: number | null }) {
  const parts = off.reasons.map((reason) => {
    if (reason === "under" && target !== null && row.actualWeight !== null) {
      return t("{n}% light", { n: Math.round((1 - row.actualWeight / target) * 100) });
    }
    if (reason === "rpe") {
      const delta = rpeDelta(row);
      return delta === null ? "" : t("RPE +{n}", { n: Math.round(delta * 10) / 10 });
    }
    return "";
  });
  const text = parts.filter(Boolean).join(", ");
  if (!text) return null;
  return <span className="whitespace-nowrap text-warn">{text}</span>;
}

/** The coach's notes on the session, and the box to write the next one. */
function Feedback({
  session: s,
  autoFocus = false,
  onSend,
  onEdit,
  onDelete,
}: {
  session: Session;
  /** Put the cursor in the box: the coach just asked to write. */
  autoFocus?: boolean;
  onSend: (body: string) => Promise<void>;
  onEdit: (id: string, body: string) => Promise<void>;
  onDelete: (id: string) => void;
}) {
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit() {
    const body = draft.trim();
    if (!body || pending) return;
    setError(null);
    startTransition(async () => {
      try {
        if (editing) await onEdit(editing, body);
        else await onSend(body);
        setDraft("");
        setEditing(null);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    });
  }

  return (
    <div>
      {s.messages.length > 0 && (
        <ul className="mb-2 space-y-1.5">
          {s.messages.map((m) => (
            <li key={m.id} className="group flex items-start gap-2 text-[12px]">
              <span className="shrink-0 text-muted-2">{t("You")}</span>
              <span className="min-w-0 flex-1 whitespace-pre-wrap text-foreground">{m.body}</span>
              <span className="shrink-0 text-[11px] text-muted-2" title={formatMoment(m.createdAt, true)}>
                {m.readAt ? t("read") : t("not read yet")}
              </span>
              <button
                type="button"
                onClick={() => {
                  setEditing(m.id);
                  setDraft(m.body);
                  requestAnimationFrame(() => (document.getElementById(`feedback-${s.day.id}`) as HTMLTextAreaElement | null)?.focus());
                }}
                className="shrink-0 text-[11px] text-muted-2 opacity-0 hover:text-foreground group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
              >
                {t("Edit")}
              </button>
              <button type="button" onClick={() => onDelete(m.id)} className="shrink-0 text-[11px] text-muted-2 opacity-0 hover:text-miss group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100">
                {t("Delete")}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
        <textarea
          id={`feedback-${s.day.id}`}
          autoFocus={autoFocus}
          value={draft}
          rows={draft.includes("\n") ? 3 : 1}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              submit();
            }
            if (e.key === "Escape" && editing) {
              setEditing(null);
              setDraft("");
            }
          }}
          placeholder={t("Feedback, goes to their chat")}
          className="min-h-[30px] flex-1 resize-y rounded-[4px] border border-border bg-background px-2 py-1 text-[12px] outline-none placeholder:text-muted-2 focus:border-accent"
        />
        <button
          type="button"
          onClick={submit}
          disabled={!draft.trim() || pending}
          title={t("Ctrl+Enter")}
          className="btn shrink-0"
        >
          {editing ? t("Save") : t("Send and mark reviewed")}
        </button>
      </div>
      {error && <div className="mt-1 text-[11px] text-miss">{error}</div>}
    </div>
  );
}

