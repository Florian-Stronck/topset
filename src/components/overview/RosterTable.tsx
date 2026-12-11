"use client";

import Link from "next/link";
import { forwardRef, type ReactNode } from "react";
import { formatDate } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { latest, type RosterRow } from "@/lib/roster";

/** The saved views across the top of the roster. */
export type RosterView = "all" | "needs" | "training" | "meets" | "unplanned";
export const ROSTER_VIEWS: { id: RosterView; label: string }[] = [
  { id: "all", label: "All" },
  { id: "needs", label: "Needs you" },
  { id: "training", label: "Training today" },
  { id: "meets", label: "Meet within 8 weeks" },
  { id: "unplanned", label: "No program" },
];

export function inView(row: RosterRow, view: RosterView, needs: number): boolean {
  if (view === "needs") return needs > 0;
  if (view === "training") return row.training;
  if (view === "meets") return row.meet !== null && row.meet.days <= 56;
  if (view === "unplanned") return row.phase === null || row.phase.status === "done";
  return true;
}

export type RosterSort = "needs" | "name" | "week" | "rpe" | "readiness" | "squat" | "bench" | "dead" | "meet";

/** A week-by-week line; a week without data leaves a gap. Values run from `lo` to `hi`. */
function Spark({ values, lo, hi, tone, zero = false }: { values: (number | null)[]; lo: number; hi: number; tone: string; zero?: boolean }) {
  const w = 52;
  const h = 20;
  const x = (i: number) => 2 + (i * (w - 4)) / Math.max(1, values.length - 1);
  const y = (v: number) => h - 2 - ((Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo)) * (h - 4);
  const runs: string[] = [];
  let run: string[] = [];
  values.forEach((v, i) => {
    if (v === null) {
      if (run.length) runs.push(run.join(" "));
      run = [];
    } else run.push(`${x(i).toFixed(1)},${y(v).toFixed(1)}`);
  });
  if (run.length) runs.push(run.join(" "));
  return (
    <svg width={w} height={h} aria-hidden className={`shrink-0 ${tone}`}>
      {zero && <line x1={2} x2={w - 2} y1={y(0)} y2={y(0)} className="stroke-border" strokeDasharray="2 3" />}
      {runs.map((points, i) =>
        points.includes(" ") ? (
          <polyline key={i} points={points} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
        ) : (
          <circle key={i} cx={points.split(",")[0]} cy={points.split(",")[1]} r={1.5} fill="currentColor" />
        ),
      )}
    </svg>
  );
}

const doneTone = (p: number | null) => (p === null ? "bg-seg" : p >= 90 ? "bg-ok/80" : p >= 75 ? "bg-ok/40" : p >= 50 ? "bg-warn/70" : "bg-miss/60");
const driftTone = (d: number | null) => (d === null ? "text-muted-2" : Math.abs(d) >= 1 ? "text-miss" : Math.abs(d) >= 0.5 ? "text-warn" : "text-muted");
const readyTone = (r: number | null) => (r === null ? "text-muted-2" : r <= 2.5 ? "text-miss" : r < 3.5 ? "text-warn" : "text-muted");
const pctTone = (p: number | null) => (p === null ? "text-muted-2" : p >= 90 ? "text-ok" : p >= 70 ? "text-foreground" : "text-warn");
const changeTone = (c: number | null) => (c === null ? "text-muted-2" : c >= 0.5 ? "text-ok" : c < 0 ? "text-miss" : "text-warn");
const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`);

/** What sorting by a column compares; bigger first, except names and meets. */
export function sortValue(row: RosterRow, sort: RosterSort, needs: number): number | string {
  switch (sort) {
    case "needs":
      return needs;
    case "name":
      return row.name;
    case "week":
      return row.weekPct ?? -1;
    case "rpe":
      return Math.abs(latest(row.rpe) ?? 0);
    case "readiness":
      return -(latest(row.readiness) ?? 6);
    case "meet":
      return -(row.meet?.days ?? 9999);
    default:
      return row.lifts[sort].change ?? -999;
  }
}

/**
 * Every athlete as one row: six weeks of sets done, RPE against the plan and readiness over
 * eight, the main lifts' estimated maxes and where they're heading, bodyweight against the
 * next meet's class, and how many things wait in the inbox for them.
 */
export const RosterTable = forwardRef<
  HTMLDivElement,
  {
    groups: { title: string | null; rows: RosterRow[] }[];
    needs: (id: string) => { count: number; tone: "miss" | "warn" | "ok" };
    picked: string | null;
    onNeeds: (id: string) => void;
    sort: RosterSort;
    onSort: (sort: RosterSort) => void;
    average: RosterRow[];
  }
>(function RosterTable({ groups, needs, picked, onNeeds, sort, onSort, average }, ref) {
  const head = (label: string, by: RosterSort | null, right = false): ReactNode => (
    <th scope="col" className={right ? "num" : ""} aria-sort={by && sort === by ? "descending" : undefined}>
      {by ? (
        <button type="button" onClick={() => onSort(by)} aria-pressed={sort === by} className={`uppercase tracking-[inherit] hover:text-foreground ${sort === by ? "text-foreground" : ""}`}>
          {label}
          {sort === by && " ▾"}
        </button>
      ) : (
        label
      )}
    </th>
  );

  const mean = (values: (number | null)[]) => {
    const v = values.filter((x): x is number => x !== null);
    return v.length === 0 ? null : Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 10) / 10;
  };

  return (
    <div ref={ref} className="overflow-x-auto">
      <table aria-label={t("Roster")} className="sheet min-w-[1100px]">
        <thead>
          <tr>
            {head(t("Athlete"), "name")}
            {head(t("6 weeks done"), null)}
            {head(t("Week"), "week", true)}
            {head(t("RPE vs plan"), "rpe")}
            {head(t("Readiness"), "readiness")}
            {head(t("Squat e1RM"), "squat", true)}
            {head(t("Bench e1RM"), "bench", true)}
            {head(t("Dead e1RM"), "dead", true)}
            {head(t("Bodyweight"), null, true)}
            {head(t("Meet"), "meet", true)}
            {head(t("Needs"), "needs", true)}
          </tr>
        </thead>

        {groups.map((group) => (
          <tbody key={group.title ?? "all"}>
            {group.title !== null && (
              <tr>
                <td colSpan={11} className="!h-7 bg-background text-[12px] font-semibold">
                  {group.title} <span className="font-normal text-muted-2">{group.rows.length}</span>
                </td>
              </tr>
            )}
            {group.rows.map((row) => {
              const n = needs(row.id);
              const rpe = latest(row.rpe);
              const ready = latest(row.readiness);
              return (
                <tr key={row.id} className={picked === row.id ? "bg-seg" : "hover:bg-seg/50"}>
                  <td className="!h-10 max-w-[240px]">
                    <Link href={row.href} title={t("Tracking for {name}", { name: row.name })} className="block truncate font-semibold hover:text-accent">
                      {row.name}
                    </Link>
                    <span className="block truncate text-[11px] leading-tight text-muted-2">
                      {row.phase
                        ? `${row.phase.name}, ${
                            row.phase.status === "active"
                              ? t("week {n} of {of}", { n: row.phase.week, of: row.phase.of })
                              : row.phase.status === "upcoming"
                                ? t("starts {date}", { date: formatDate(row.phase.start) })
                                : t("finished")
                          }`
                        : t("No program")}
                      {row.lastLog && `, ${t("last log {date}", { date: formatDate(row.lastLog) })}`}
                    </span>
                  </td>
                  <td>
                    <span className="flex gap-[2px]">
                      {row.done.map((p, i) => (
                        <span
                          key={i}
                          title={`${i === row.done.length - 1 ? t("This week") : t("{n} weeks ago", { n: row.done.length - 1 - i })}: ${p === null ? t("nothing due") : `${p}%`}`}
                          className={`size-[10px] ${doneTone(p)}`}
                        />
                      ))}
                    </span>
                  </td>
                  <td className={`num ${pctTone(row.weekPct)}`}>{row.weekPct === null ? "" : `${row.weekPct}%`}</td>
                  <td title={t("Logged RPE against the plan, week by week")}>
                    <span className="flex items-center gap-1.5">
                      <Spark values={row.rpe} lo={-1.5} hi={1.5} tone={driftTone(rpe)} zero />
                      <span className={`tabular-nums ${driftTone(rpe)}`}>{rpe === null ? "" : signed(rpe)}</span>
                    </span>
                  </td>
                  <td title={t("Readiness out of 5, week by week")}>
                    <span className="flex items-center gap-1.5">
                      <Spark values={row.readiness} lo={1} hi={5} tone={readyTone(ready)} />
                      <span className={`tabular-nums ${readyTone(ready)}`}>{ready === null ? "" : ready.toFixed(1)}</span>
                    </span>
                  </td>
                  {(["squat", "bench", "dead"] as const).map((lift) => {
                    const l = row.lifts[lift];
                    return (
                      <td key={lift} className="num leading-tight" title={l.onFile !== null ? t("1RM on file: {n} {u}", { n: l.onFile, u: row.unit }) : undefined}>
                        {l.e1rm !== null && <span className="block">{l.e1rm}</span>}
                        {l.change !== null ? (
                          <span className={`block text-[11px] ${changeTone(l.change)}`}>{`${signed(l.change)}%`}</span>
                        ) : (
                          l.onFile !== null && <span className="block text-[11px] text-muted-2">{t("{n} on file", { n: l.onFile })}</span>
                        )}
                      </td>
                    );
                  })}
                  <td className="num leading-tight">
                    {row.bodyweight && (
                      <>
                        <span className="block">
                          {row.bodyweight.weight}
                          {row.bodyweight.change7 !== null && row.bodyweight.change7 !== 0 && (
                            <span className="ml-1 text-muted">{signed(row.bodyweight.change7)}</span>
                          )}
                        </span>
                        <span className={`block text-[11px] ${row.bodyweight.overClass !== null && row.bodyweight.overClass > 0 ? "text-warn" : "text-muted-2"}`}>
                          {row.bodyweight.overClass !== null && row.bodyweight.overClass > 0
                            ? t("+{n} over", { n: row.bodyweight.overClass })
                            : row.meet?.weightClass
                              ? t("in {class}", { class: row.meet.weightClass })
                              : row.bodyweight.age !== null && row.bodyweight.age > 0
                                ? t("{n}d ago", { n: row.bodyweight.age })
                                : t("7-day avg")}
                        </span>
                      </>
                    )}
                  </td>
                  <td
                    title={row.meet ? `${row.meet.name}${row.meet.weightClass ? `, ${row.meet.weightClass}` : ""}` : undefined}
                    className={`num ${row.meet && row.meet.days <= 14 ? "text-warn" : ""}`}
                  >
                    {!row.meet ? "" : row.meet.days === 0 ? t("today") : row.meet.days <= 21 ? t("{n}d", { n: row.meet.days }) : t("{n} wk", { n: Math.round(row.meet.days / 7) })}
                  </td>
                  <td className="num">
                    {n.count > 0 && (
                      <button
                        type="button"
                        onClick={() => onNeeds(row.id)}
                        title={t("Show only {name} in the inbox", { name: row.name })}
                        className={`px-1.5 py-0.5 font-semibold tabular-nums hover:underline ${n.tone === "miss" ? "text-accent" : "text-warn"}`}
                      >
                        {n.count}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        ))}

        {average.length > 1 && (
          <tbody>
            <tr className="text-[12px] text-muted">
              <td>{t("Average")}</td>
              <td>
                {(() => {
                  const m = mean(average.map((r) => latest(r.done)));
                  return m === null ? "" : t("{n}% this week", { n: Math.round(m) });
                })()}
              </td>
              <td />
              <td className="tabular-nums">
                {(() => {
                  const m = mean(average.map((r) => latest(r.rpe)));
                  return m === null ? "" : signed(m);
                })()}
              </td>
              <td className="tabular-nums">{mean(average.map((r) => latest(r.readiness)))?.toFixed(1) ?? ""}</td>
              {(["squat", "bench", "dead"] as const).map((lift) => {
                const m = mean(average.map((r) => r.lifts[lift].change));
                return (
                  <td key={lift} className={`num ${changeTone(m)}`}>
                    {m === null ? "" : `${signed(m)}%`}
                  </td>
                );
              })}
              <td colSpan={3} />
            </tr>
          </tbody>
        )}
      </table>
    </div>
  );
});
