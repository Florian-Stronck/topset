"use client";

import { useMemo, useState, useTransition } from "react";
import { Sheet } from "@/app/a/coach/PlanSheets";
import { useCoachActions } from "@/components/CoachActions";
import { PhoneClips } from "@/components/PhoneClips";
import { readinessOf } from "@/lib/checkins";
import { dayStatus, daySets, offPlan, prescribedRpe } from "@/lib/compliance";
import { formatDate, weekdayOf } from "@/lib/dates";
import { volumeText } from "@/lib/duration";
import { plural, t, tierLabel, weekdayShort } from "@/lib/i18n";
import { estimate1RM, formatPrescription, maxesOf, resolveDay, rpeTableFor } from "@/lib/intensity";
import type { AthleteCheckins, MessageData } from "@/lib/queries";
import { sessionDate } from "@/lib/schedule";
import { formatEffort, formatSet, rpeOf } from "@/lib/setlog";
import { colorOfTarget, tierShade, usePref } from "@/lib/prefs";
import { TIERS } from "@/lib/settings";
import type { ClipView } from "@/lib/athlete-videos";
import { topSetOf, unreviewedDays, type PreviousLog } from "@/lib/tracking";
import type { AthleteData, BlockData, RowData } from "@/lib/types";

type Filter = "all" | "unreviewed" | "offplan" | "missed" | "prs";

const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "unreviewed", label: "To review" },
  { id: "offplan", label: "Off plan" },
  { id: "missed", label: "Missed" },
  { id: "prs", label: "PRs" },
];

/**
 * Review on the coach's phone: a week strip of sessions, one session at a time below it —
 * each exercise's plan, what was done and its e1RM, opening to the sets, the athlete's note
 * and videos — and the note and Reviewed mark pinned at the bottom. Filters sit in a sheet.
 */
export function PhoneReview({
  block,
  athlete,
  today,
  initialWeek,
  checkins,
  messages: initialMessages,
  moves,
  previous,
}: {
  block: BlockData;
  athlete: AthleteData;
  today: string;
  initialWeek: number;
  checkins: AthleteCheckins;
  messages: MessageData[];
  moves: Record<string, string>;
  previous: Record<string, PreviousLog>;
}) {
  const { markReviewed, sendMessage, deleteMessage, clips } = useCoachActions();
  const unit = athlete.unit === "LB" ? "lb" : "kg";
  const moveMap = useMemo(() => new Map(Object.entries(moves)), [moves]);
  const [weekNo, setWeekNo] = useState(Math.min(Math.max(1, initialWeek), block.weeks.length));
  const [reviewed, setReviewed] = useState<Record<string, string | null>>({});
  const [messages, setMessages] = useState(initialMessages);
  const [synced, setSynced] = useState(initialMessages);
  const [filter, setFilter] = useState<Filter>("all");
  const [sheet, setSheet] = useState(false);
  const [everySet, setEverySet] = useState(false);
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (synced !== initialMessages) {
    setSynced(initialMessages);
    setMessages(initialMessages);
  }

  const maxes = maxesOf(block, athlete);
  const table = rpeTableFor(athlete);
  const unreviewed = useMemo(() => unreviewedDays(block, checkins.answers, moveMap), [block, checkins.answers, moveMap]);
  const week = block.weeks.find((w) => w.order === weekNo) ?? block.weeks[0];

  const days = week.days.map((day) => {
    const ymd = sessionDate(block.startDate, week.order, day, moveMap);
    const rows = day.rows.filter((r) => r.exercise.trim() !== "").sort((a, b) => a.order - b.order);
    const training = !day.rest && rows.length > 0;
    const sets = daySets(rows);
    const status = dayStatus(ymd, today, training ? sets : null, true);
    const targets = resolveDay(rows, maxes);
    const off = rows.some((r) => offPlan(r, targets.get(r.id)?.weight ?? null, ymd < today)?.level === "warn");
    const pr = rows.some((r) => r.logs?.some((l) => l.pr));
    const isReviewed = day.id in reviewed ? reviewed[day.id] !== null : !unreviewed.has(day.id) && !!day.reviewedAt;
    const toReview = day.id in reviewed ? reviewed[day.id] === null && unreviewed.has(day.id) : unreviewed.has(day.id);
    const match = filter === "all" || (filter === "unreviewed" ? toReview : filter === "offplan" ? off : filter === "missed" ? status === "missed" : pr);
    return { day, ymd, rows, training, sets, status, targets, off, pr, isReviewed, toReview, match };
  });
  const pickDefault = () => (days.find((d) => d.ymd === today && d.training) ?? days.find((d) => d.toReview) ?? days.find((d) => d.training) ?? days[0])?.day.id;
  const [picked, setPicked] = useState<string | undefined>(pickDefault);
  const s = days.find((d) => d.day.id === picked) ?? days.find((d) => d.day.id === pickDefault())!;

  const answers = checkins.answers.filter((a) => a.day === s.ymd);
  const readiness = answers.length ? readinessOf(checkins.questions, answers).score : null;
  const notes = messages.filter((m) => m.dayId === s.day.id && m.sender === "coach");
  const videos = s.rows.reduce((n, r) => n + (clips[r.id]?.length ?? 0), 0);
  // One column per set, as many as this session's busiest exercise needs, as on the desktop.
  const setCols = Math.max(1, ...s.rows.map((r) => Math.max(r.sets ?? 0, (r.logs ?? []).length)));

  function goWeek(by: number) {
    const next = Math.min(Math.max(1, weekNo + by), block.weeks.length);
    setWeekNo(next);
    setPicked(undefined);
  }

  function run(write: () => Promise<void>) {
    setError(null);
    start(async () => {
      try {
        await write();
      } catch (e) {
        setError(t(e instanceof Error ? e.message : "Something went wrong."));
      }
    });
  }

  function submit() {
    const body = draft.trim();
    if (body) {
      run(async () => {
        const { message, reviewedAt } = await sendMessage(athlete.id, s.day.id, s.ymd, body);
        setMessages((m) => [...m, message]);
        setReviewed((r) => ({ ...r, [s.day.id]: reviewedAt }));
        setDraft("");
      });
    } else {
      const on = !s.isReviewed;
      setReviewed((r) => ({ ...r, [s.day.id]: on ? new Date().toISOString() : null }));
      run(async () => void (await markReviewed([s.day.id], on)));
    }
  }

  const chip = s.isReviewed
    ? { text: t("Reviewed"), cls: "text-ok" }
    : s.status === "missed"
      ? { text: t("missed"), cls: "text-miss" }
      : s.toReview
        ? { text: t("to review"), cls: "text-accent" }
        : s.status === "upcoming" || s.status === "today"
          ? { text: t("Still to come"), cls: "text-muted" }
          : null;
  /** A day's date in the strip, coloured by how it went. */
  const TONE: Record<string, string> = { done: "text-ok", partial: "text-warn", missed: "text-miss", today: "text-foreground", upcoming: "text-foreground", rest: "text-muted-2", none: "text-muted-2" };
  const facts = s.training
    ? [
        readiness !== null ? <span key="r" className={readiness <= 2 ? "text-warn" : ""}>{t("Readiness {n}/5", { n: readiness })}</span> : null,
        <span key="s">{t("{done}/{of} sets done", { done: s.sets.done, of: s.sets.prescribed })}</span>,
        s.pr ? <span key="p" className="text-pr">{t("PRs")}</span> : null,
        videos > 0 ? <span key="v">{t(videos === 1 ? "{n} video" : "{n} videos", { n: videos })}</span> : null,
      ].filter(Boolean)
    : [];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <button type="button" onClick={() => goWeek(-1)} disabled={weekNo <= 1} aria-label={t("Previous week")} className="grid size-11 place-items-center text-[20px] text-muted disabled:opacity-30">
          ‹
        </button>
        <span className="text-[13px] font-medium">{t("Week {n}", { n: week.order })}</span>
        <span className="flex items-center gap-1">
          <button type="button" onClick={() => goWeek(1)} disabled={weekNo >= block.weeks.length} aria-label={t("Next week")} className="grid size-11 place-items-center text-[20px] text-muted disabled:opacity-30">
            ›
          </button>
          <button type="button" onClick={() => setSheet(true)} className={`btn flex h-9 items-center gap-1.5 ${filter === "all" ? "text-muted" : "border-accent text-accent"}`}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
              <path d="M4 6h16M7 12h10M10 18h4" />
            </svg>
            {filter === "all" ? t("Filter") : t(FILTERS.find((f) => f.id === filter)!.label)}
          </button>
        </span>
      </div>

      <div role="group" aria-label={t("Session")} className="-mx-4 -mt-3 grid grid-cols-7 border-b border-line" data-no-swipe>
        {days.map((d) => (
          <button
            key={d.day.id}
            type="button"
            onClick={() => setPicked(d.day.id)}
            aria-pressed={d.day.id === s.day.id}
            className={`-mb-px flex h-14 flex-col items-center justify-center gap-0.5 border-b-2 ${d.day.id === s.day.id ? "border-accent" : "border-transparent"} ${d.match ? "" : "opacity-35"}`}
          >
            <span className="text-[11px] text-muted-2">{weekdayShort(weekdayOf(d.ymd)).slice(0, 2)}</span>
            <span className={`text-[14px] font-medium tabular-nums ${d.toReview ? "text-accent" : TONE[d.status]}`}>{Number(d.ymd.slice(8, 10))}</span>
          </button>
        ))}
      </div>

      <div>
        <div className="flex items-baseline gap-2">
          <h2 className="min-w-0 truncate text-[16px] font-semibold">{s.training ? s.day.label : t("Rest day")}</h2>
          <span className="shrink-0 text-[12px] text-muted">
            {weekdayShort(weekdayOf(s.ymd))} {formatDate(s.ymd)}
            {s.ymd === today && `, ${t("today")}`}
          </span>
          {chip && <span className={`ml-auto shrink-0 text-[12px] ${chip.cls}`}>{chip.text}</span>}
        </div>
        {facts.length > 0 && (
          <p className="mt-0.5 text-[12px] text-muted">
            {facts.map((f, i) => (
              <span key={i}>
                {i > 0 && ". "}
                {f}
              </span>
            ))}
          </p>
        )}
      </div>

      {s.rows.length > 0 && (
        <div className="-mx-4 overflow-x-auto [scrollbar-width:none]">
          {/* Its own box scrolls it, so not the layout's rule for wide sheets. */}
          <table className="sheet" style={{ display: "table" }}>
            <thead>
              <tr>
                <th className="!pl-4">{t("Exercise")}</th>
                <th className="num !px-1.5">{unit}</th>
                {Array.from({ length: setCols }, (_, i) => (
                  <th key={i} className={`w-9 border-l border-line !px-0 text-center ${i === setCols - 1 ? "!pr-2" : ""}`}>
                    {i + 1}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {s.rows.map((row) => (
                <ExerciseLine
                  key={row.id}
                  row={row}
                  unit={unit}
                  athlete={athlete}
                  sets={setCols}
                  target={s.targets.get(row.id)?.weight ?? null}
                  missed={s.ymd < today}
                  previous={previous[row.id]}
                  clips={clips[row.id] ?? []}
                  table={table}
                  open={everySet || open.has(row.id)}
                  onToggle={() => setOpen((o) => (o.has(row.id) ? new Set([...o].filter((x) => x !== row.id)) : new Set([...o, row.id])))}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {notes.length > 0 && (
        <ul className="-mx-4">
          {notes.map((m) => (
            <li key={m.id} className="flex items-start gap-2 border-b border-line px-4 py-2.5 text-[14px]">
              <span className="min-w-0 flex-1 whitespace-pre-wrap">{m.body}</span>
              <button
                type="button"
                onClick={() => {
                  setMessages((list) => list.filter((x) => x.id !== m.id));
                  run(() => deleteMessage(m.id));
                }}
                className="shrink-0 text-[12px] text-muted"
              >
                {t("Delete")}
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && <p className="text-[13px] text-miss">{error}</p>}

      {s.training && s.status !== "upcoming" && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
          className="sticky bottom-[calc(56px+env(safe-area-inset-bottom))] -mx-4 mt-1 flex gap-2 border-t border-line bg-background px-4 py-2"
        >
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={t("Note for {name}", { name: athlete.name.split(" ")[0] })}
            aria-label={t("Note for {name}", { name: athlete.name.split(" ")[0] })}
            className="h-11 min-w-0 flex-1 rounded border border-border bg-background px-2.5 text-[15px] outline-none focus:border-accent"
          />
          <button
            type="submit"
            disabled={pending}
            className={`h-11 shrink-0 rounded px-3.5 text-[13px] font-medium disabled:opacity-60 ${s.isReviewed && !draft.trim() ? "border border-ok text-ok" : "bg-accent text-white"}`}
          >
            {draft.trim() ? t("Send") : s.isReviewed ? `✓ ${t("Reviewed")}` : t("Mark reviewed")}
          </button>
        </form>
      )}

      {sheet && (
        <Sheet title={t("Show sessions")} onClose={() => setSheet(false)}>
          <div role="group" aria-label={t("Filter")} className="seg">
            {FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                aria-pressed={filter === f.id}
                onClick={() => {
                  setFilter(f.id);
                  const first = days.find((d) => f.id === "all" || (f.id === "unreviewed" ? d.toReview : f.id === "offplan" ? d.off : f.id === "missed" ? d.status === "missed" : d.pr));
                  if (first) setPicked(first.day.id);
                }}
                className="h-9 px-3 text-[13px]"
              >
                {t(f.label)}
              </button>
            ))}
          </div>
          <label className="-mx-5 flex min-h-12 items-center justify-between border-y border-line px-5 text-[14px]">
            {t("Every set")}
            <input type="checkbox" checked={everySet} onChange={(e) => setEverySet(e.target.checked)} className="size-5 accent-[var(--accent)]" />
          </label>
          <button type="button" onClick={() => setSheet(false)} className="btn-pri h-11 text-[14px]">
            {t("Done")}
          </button>
        </Sheet>
      )}
    </div>
  );
}

/**
 * One exercise as the desktop's Review has it: tier badge and lift tint as in the programming
 * grid, the plan, the weight, a column per set, the e1RM against last time. A tap opens what
 * didn't fit: sets not done, last time, the athlete's note and videos.
 */
function ExerciseLine({
  row,
  unit,
  athlete,
  sets,
  target,
  missed,
  previous,
  clips,
  table,
  open,
  onToggle,
}: {
  row: RowData;
  unit: string;
  athlete: AthleteData;
  sets: number;
  target: number | null;
  missed: boolean;
  previous: PreviousLog | undefined;
  clips: ClipView[];
  table: ReturnType<typeof rpeTableFor>;
  open: boolean;
  onToggle: () => void;
}) {
  const targetColors = usePref("targetColors");
  const tierColors = usePref("tierColors");
  const own = colorOfTarget(targetColors, row.target);
  const tint = own === null ? null : tierShade(own, row.tier);
  const logs = row.logs ?? [];
  const doneLogs = logs.filter((l) => l.done);
  // One weight for every set goes in the weight column; otherwise each set carries its own.
  const oneWeight = row.duration === null && new Set(doneLogs.map((l) => l.weight)).size <= 1;
  const weight = doneLogs.length > 0 ? (oneWeight ? doneLogs[0].weight : null) : row.actualWeight;
  const planned = prescribedRpe(row);
  const top = topSetOf(row);
  const e1rm = top ? estimate1RM(top.weight, top.reps, top.rpe, athlete.unit, table) : null;
  const delta = e1rm !== null && previous?.e1rm != null ? Math.round((e1rm - previous.e1rm) * 10) / 10 : null;
  const pr = logs.some((l) => l.pr);
  const nothing = doneLogs.length === 0 && row.actualWeight === null;
  return (
    <>
      <tr
        onClick={onToggle}
        aria-expanded={open}
        style={tint ? ({ "--tint": tint } as React.CSSProperties) : undefined}
        className={`cursor-pointer ${tint ? "bg-[color-mix(in_srgb,var(--tint)_9%,transparent)]" : ""}`}
      >
        <td className="!h-auto !py-2 !pl-4">
          <span className="flex min-w-0 items-center gap-2">
            <span
              title={tierLabel(row.tier)}
              style={{ backgroundColor: own === null ? tierColors[row.tier] : tierShade(own, row.tier) }}
              className={`grid size-[18px] shrink-0 place-items-center rounded-[4px] text-[10px] font-semibold text-white ${!tint && row.tier === "ACCESSORY" ? "opacity-40" : ""}`}
            >
              {TIERS.indexOf(row.tier) + 1}
            </span>
            <span className="min-w-0 leading-tight">{row.exercise}</span>
            {pr && <span className="shrink-0 text-[11px] font-semibold text-pr">{t("PR")}</span>}
          </span>
          {/* The plan, the e1RM against last time and the videos: the desktop's own columns, under the name. */}
          <span className="mt-0.5 block pl-[26px] text-[11.5px] leading-snug text-muted-2">
            {volumeText(row)} @ {formatPrescription(row, athlete.unit)}
            {e1rm !== null && (
              <>
                {" · "}
                {t("e1RM")} {e1rm}
                {delta !== null && delta !== 0 && <span className={delta > 0 ? "text-ok" : ""}> {delta > 0 ? `+${delta}` : delta}</span>}
              </>
            )}
            {clips.length > 0 && ` · ${plural(clips.length, "{n} video", "{n} videos")}`}
          </span>
        </td>
        <td className="num !px-1.5">{weight ?? ""}</td>
        {nothing ? (
          <td colSpan={sets} className={`border-l border-line text-[12px] ${missed ? "text-miss" : "text-muted-2"}`}>
            {missed ? t("not done") : ""}
          </td>
        ) : (
          Array.from({ length: sets }, (_, i) => {
            const l = logs.find((x) => x.setIndex === i);
            if (!l || !l.done) return <td key={i} className="border-l border-line !px-0" />;
            const rpe = l.rpe ?? (l.rir !== null ? rpeOf(l) : null);
            const over = planned !== null && rpe !== null && rpe - planned > 1;
            const lift = row.duration !== null ? formatSet(l) : oneWeight ? `${l.reps ?? ""}` : `${l.weight ?? ""}×${l.reps ?? ""}`;
            return (
              <td key={i} className={`whitespace-nowrap border-l border-line !px-0 text-center leading-tight ${i === sets - 1 ? "!pr-2" : ""} ${l.pr ? "text-pr" : ""}`}>
                {lift}
                {row.duration === null && (l.rpe !== null || l.rir !== null) && <span className={`block text-[10.5px] ${over ? "text-warn" : "text-muted-2"}`}>{formatEffort(l)}</span>}
              </td>
            );
          })
        )}
      </tr>
      {open && (
        <tr>
          <td colSpan={sets + 2} className="!h-auto bg-background !py-2.5 !pl-4">
            <div className="flex flex-col gap-1.5 text-[12px] text-muted">
              {logs.some((l) => !l.done) && <span>{t("Not done: {sets}", { sets: logs.filter((l) => !l.done).map((l) => t("set {n}", { n: l.setIndex + 1 })).join(", ") })}</span>}
              {logs.length === 0 && row.actualWeight === null && <span className="text-muted-2">{t("No sets logged.")}</span>}
              {target !== null && row.intensityType !== "WEIGHT" && <span className="text-muted-2">{t("Planned {w} {u}", { w: target, u: unit })}</span>}
              {previous && (
                <span className="text-muted-2">
                  {t("Last time ({date})", { date: formatDate(previous.ymd) })}: {previous.weight} {unit}
                  {previous.reps !== null && ` × ${previous.reps}`}
                </span>
              )}
              {row.athleteNotes && <span className="italic">“{row.athleteNotes}”</span>}
              {clips.length > 0 && <PhoneClips clips={clips} />}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
