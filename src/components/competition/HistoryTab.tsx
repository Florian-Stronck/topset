"use client";

import { useCoachActions } from "@/components/CoachActions";
import Link from "next/link";
import { ScoreToggle } from "@/components/competition/ScoreToggle";
import {
  best,
  daysUntil,
  LIFT_LABEL,
  MEET_LIFTS,
  maxFor,
  meetScore,
  ratesByNumber,
  scoreName,
  thirdsByLift,
  total,
  totalOf,
  weightOf,
  type MeetData,
  type Rate,
} from "@/lib/competition";
import { formatDate } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { daysBetween } from "@/lib/schedule";
import type { AthleteData } from "@/lib/types";

const share = (r: Rate) => (r.called === 0 ? 0 : r.made / r.called);
const round = (n: number) => Math.round(n * 10) / 10;

/** Every meet so far: the totals, every attempt, and what they say about picking the next ones. */
export function HistoryTab({
  athlete,
  meets,
  picked,
  today,
  scoring,
  onScoring,
  onNew,
}: {
  athlete: AthleteData;
  meets: MeetData[];
  picked: string;
  today: Date;
  scoring: "dots" | "gl";
  onScoring: (kind: "dots" | "gl") => void;
  /** Opens the new-meet form; null where meets can't be added. */
  onNew: (() => void) | null;
}) {
  const { meetHref } = useCoachActions();
  const unit = athlete.unit === "LB" ? "lb" : "kg";
  // Meets with something called, oldest first.
  const lifted = meets.filter((m) => m.attempts.some((a) => a.result !== "PENDING"));
  const scored = lifted.map((m) => {
    const sum = total(m.attempts);
    return { meet: m, total: sum, score: meetScore(sum, m.bodyweight, athlete.sex, athlete.unit, scoring) };
  });
  const addPast = onNew && (
    <button type="button" onClick={onNew} className="btn text-muted">
      {t("+ Add a past meet")}
    </button>
  );

  if (lifted.length === 0) {
    return (
      <div className="border-t border-line px-6 py-10 text-center">
        <p className="text-[13px] text-muted">{t("No meet lifted yet. Results show here once attempts are called good or missed.")}</p>
        {addPast && <div className="mt-3">{addPast}</div>}
      </div>
    );
  }

  const totals = scored.filter((s): s is typeof s & { total: number } => s.total !== null);
  const bestTotal = totals.reduce<(typeof totals)[number] | null>((a, b) => (!a || b.total > a.total ? b : a), null);
  const scores = scored.filter((s) => s.score !== null).map((s) => s.score as number);
  const rates = ratesByNumber(lifted);
  const all = rates.reduce((a, r) => ({ made: a.made + r.made, called: a.called + r.called }), { made: 0, called: 0 });
  const perYear = (() => {
    if (totals.length < 2) return null;
    const first = totals[0];
    const last = totals[totals.length - 1];
    const days = daysBetween(first.meet.date.slice(0, 10), last.meet.date.slice(0, 10));
    return days < 90 ? null : round(((last.total - first.total) / days) * 365.25);
  })();
  const everyPr = totals.length >= 2 && totals.every((s, i) => i === 0 || s.total > totals[i - 1].total);
  const next = meets.find((m) => daysUntil(m.date, today) >= 0 && !lifted.includes(m)) ?? null;
  const planned = next ? totalOf((l) => weightOf(next.attempts, l, 3)) : null;

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[13px] text-muted">
          {t(lifted.length === 1 ? "{n} meet since {date}" : "{n} meets since {date}", { n: lifted.length, date: formatDate(lifted[0].date, true) })}
        </span>
        <span className="flex-1" />
        {addPast}
        <ScoreToggle scoring={scoring} onScoring={onScoring} />
      </div>

      <p className="flex flex-wrap gap-x-5 gap-y-1 text-[13px]">
        {bestTotal && (
          <span>
            <span className="text-muted-2">{t("Best total")}</span>{" "}
            <b className="font-semibold">
              {bestTotal.total} {unit}
            </b>
            <span className="text-muted">
              , {bestTotal.meet.name}, {formatDate(bestTotal.meet.date, true)}
            </span>
          </span>
        )}
        {scores.length > 0 && (
          <span>
            <span className="text-muted-2">{t("Best {score}", { score: scoreName() })}</span> <b className="font-semibold">{Math.max(...scores).toFixed(1)}</b>
            {scores.length >= 2 && (
              <span className="text-muted">
                , {t("{n} since the first meet", { n: `${Math.max(...scores) - scores[0] >= 0 ? "+" : ""}${round(Math.max(...scores) - scores[0])}` })}
              </span>
            )}
          </span>
        )}
        <span>
          <span className="text-muted-2">{t("Attempts made")}</span>{" "}
          <b className="font-semibold">
            {all.made} / {all.called}
          </b>
          <span className="text-muted">, {t("{p}%, thirds {made} of {called}", { p: Math.round(share(all) * 100), made: rates[2].made, called: rates[2].called })}</span>
        </span>
        {perYear !== null && (
          <span>
            <span className="text-muted-2">{t("Total per year")}</span>{" "}
            <b className="font-semibold">
              {perYear > 0 ? "+" : ""}
              {perYear} {unit}
            </b>
            {everyPr && <span className="text-ok">, {t("Every meet a meet PR").toLowerCase()}</span>}
          </span>
        )}
      </p>

      <div className="grid items-start gap-x-12 gap-y-6 lg:grid-cols-2">
        <TotalsChart points={totals.map((s) => ({ total: s.total, score: s.score, date: s.meet.date }))} planned={planned} plannedScore={next ? meetScore(planned, next.bodyweight, athlete.sex, athlete.unit, scoring) : null} />
        <Lessons athlete={athlete} meets={lifted} rates={rates} unit={unit} />
      </div>

      <section aria-labelledby="h-every" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-baseline gap-3">
          <h2 id="h-every" className="text-[14px] font-semibold">
            {t("Every attempt")}
          </h2>
          <span className="text-[12px] text-muted-2">{t("Struck through: no lift")}</span>
        </div>
        <div className="overflow-x-auto">
          <table className="sheet min-w-[900px]">
            <thead>
              <tr>
                <th scope="col">{t("Meet")}</th>
                <th scope="col" className="num">{t("BW")}</th>
                {MEET_LIFTS.map((lift) => (
                  <th key={lift} scope="colgroup" colSpan={3} className="border-l border-line">
                    {t(LIFT_LABEL[lift])}
                  </th>
                ))}
                <th scope="col" className="num">{t("Total")}</th>
                <th scope="col" className="num">{scoreName()}</th>
              </tr>
            </thead>
            <tbody>
              {scored.toReversed().map(({ meet, total: sum, score }) => (
                <tr key={meet.id}>
                  <th scope="row" className={`text-left font-normal ${meet.id === picked ? "bg-seg font-medium" : ""}`}>
                    <Link href={meetHref(athlete.id, meet.id)} className="hover:text-accent">
                      <span className="font-medium">{meet.name}</span> <span className="text-[12px] text-muted-2">{formatDate(meet.date, true)}</span>
                    </Link>
                  </th>
                  <td className="num text-muted">{meet.bodyweight ?? ""}</td>
                  {MEET_LIFTS.flatMap((lift) =>
                    [1, 2, 3].map((number) => {
                      const a = meet.attempts.find((x) => x.lift === lift && x.number === number);
                      const style = a?.result === "GOOD" ? "" : a?.result === "MISS" ? "text-miss line-through" : "text-muted-2";
                      return (
                        <td key={`${lift}${number}`} className={`num w-[64px] ${number === 1 ? "border-l border-line" : ""} ${style}`}>
                          {a?.weight ?? ""}
                        </td>
                      );
                    }),
                  )}
                  <td className="num font-semibold">{sum ?? ""}</td>
                  <td className="num text-muted">{score === null ? "" : score.toFixed(1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

/** The total meet by meet, and the next meet's planned thirds dashed on the end. */
function TotalsChart({ points, planned, plannedScore }: { points: { total: number; score: number | null; date: string }[]; planned: number | null; plannedScore: number | null }) {
  const all = [...points.map((p) => ({ ...p, plan: false })), ...(planned !== null ? [{ total: planned, score: plannedScore, date: "", plan: true }] : [])];
  const values = all.map((p) => p.total);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const pad = Math.max(5, (hi - lo) * 0.15);
  const W = 640;
  const H = 170;
  const x = (i: number) => ((i + 0.5) * W) / all.length;
  const y = (v: number) => H - 8 - ((v - (lo - pad)) / (hi + pad - (lo - pad))) * (H - 16);
  const line = (from: number, to: number) => all.slice(from, to).map((p, i) => `${x(from + i).toFixed(1)},${y(p.total).toFixed(1)}`).join(" ");

  return (
    <section aria-labelledby="h-totals" className="min-w-0">
      <h2 id="h-totals" className="text-[14px] font-semibold">{t("Total, meet by meet")}</h2>
      {planned !== null && <p className="text-[12px] text-muted-2">{t("Dashed: the thirds planned for the next meet")}</p>}
      {all.length < 2 ? (
        <p className="mt-3 text-[12px] text-muted-2">{t("A line shows from the second total on.")}</p>
      ) : (
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="mt-2 h-[170px] w-full" role="img" aria-label={t("Total by meet, from {a} to {b}", { a: values[0], b: values[values.length - 1] })}>
          <polyline points={line(0, points.length)} fill="none" stroke="var(--accent)" strokeWidth={2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          {planned !== null && points.length > 0 && (
            <polyline points={line(points.length - 1, all.length)} fill="none" stroke="var(--accent)" strokeWidth={2} strokeDasharray="4 5" vectorEffect="non-scaling-stroke" />
          )}
        </svg>
      )}
      <div className="mt-1 grid gap-1 text-center text-[11px]" style={{ gridTemplateColumns: `repeat(${all.length}, minmax(0, 1fr))` }}>
        {all.map((p, i) => (
          <span key={i} className="flex flex-col">
            <span className={`text-[12.5px] font-semibold tabular-nums ${p.plan ? "text-muted" : ""}`}>{p.total}</span>
            <span className="tabular-nums text-muted">{p.score === null ? "" : p.score.toFixed(1)}</span>
            <span className="text-muted-2">{p.plan ? t("planned") : formatDate(p.date, true)}</span>
          </span>
        ))}
      </div>
    </section>
  );
}

/** How often each attempt goes, which lift's thirds to trust, and the platform against the gym. */
function Lessons({ athlete, meets, rates, unit }: { athlete: AthleteData; meets: MeetData[]; rates: Rate[]; unit: string }) {
  const thirds = thirdsByLift(meets);
  const judged = MEET_LIFTS.filter((l) => thirds[l].called >= 2).sort((a, b) => share(thirds[b]) - share(thirds[a]));
  const surest = judged[0];
  const shakiest = judged.length > 1 && share(thirds[judged[judged.length - 1]]) < share(thirds[surest]) ? judged[judged.length - 1] : null;
  const labels = [t("Openers"), t("Seconds"), t("Thirds")];

  return (
    <section aria-labelledby="h-lessons" className="min-w-0">
      <h2 id="h-lessons" className="text-[14px] font-semibold">{t("What the meets say")}</h2>
      <div className="mt-3 space-y-1.5">
        {rates.map((r, i) => (
          <div key={labels[i]} className="grid grid-cols-[64px_minmax(0,1fr)_44px] items-center gap-2.5 text-[12px]">
            <span className="text-muted">{labels[i]}</span>
            <span className="h-1.5 overflow-hidden bg-seg">
              <span className={`block h-1.5 ${share(r) >= 0.8 ? "bg-ok/70" : "bg-warn/70"}`} style={{ width: `${share(r) * 100}%` }} />
            </span>
            <span className="text-right tabular-nums">
              {r.made}/{r.called}
            </span>
          </div>
        ))}
      </div>
      <ul className="mt-3 space-y-2 text-[12.5px] leading-snug">
        {surest && (
          <li>
            <span>
              <span className="font-semibold">{t("{lift} thirds {made} of {called}.", { lift: t(LIFT_LABEL[surest]), made: thirds[surest].made, called: thirds[surest].called })}</span>{" "}
              <span className="text-muted">{t("The surest place to push for the total.")}</span>
            </span>
          </li>
        )}
        {shakiest && (
          <li>
            <span>
              <span className="font-semibold">{t("{lift} thirds {made} of {called}.", { lift: t(LIFT_LABEL[shakiest]), made: thirds[shakiest].made, called: thirds[shakiest].called })}</span>{" "}
              <span className="text-muted">{t("Keep this third close to the max on file.")}</span>
            </span>
          </li>
        )}
      </ul>
      <table className="sheet mt-3">
        <thead>
          <tr>
            <th>{t("Best")}</th>
            <th className="num">{t("On the platform")}</th>
            <th className="num">{t("1RM on file")}</th>
          </tr>
        </thead>
        <tbody>
          {MEET_LIFTS.map((lift) => {
            const made = meets.map((m) => best(m.attempts, lift)).filter((w): w is number => w !== null);
            return (
              <tr key={lift}>
                <td>{t(LIFT_LABEL[lift])}</td>
                <td className="num">{made.length ? `${Math.max(...made)} ${unit}` : ""}</td>
                <td className="num text-muted">{maxFor(lift, athlete) ?? ""}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
