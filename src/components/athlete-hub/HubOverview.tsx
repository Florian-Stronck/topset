"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import type { HubData } from "@/app/athletes/hub";
import { updateAthlete, updateBlockMaxes } from "@/app/programming/actions";
import { KIND_STYLE, phaseKind } from "@/components/SeasonTimeline";
import { scoreName } from "@/lib/competition";
import type { DayStatus } from "@/lib/compliance";
import { formatDate, weekdayOf } from "@/lib/dates";
import { t, weekdayShort } from "@/lib/i18n";
import { LIFT_COLOR, LIFT_LABEL, LIFT_ORDER, type LiftKey } from "@/lib/progress";
import { latest, RAISE_MAX } from "@/lib/roster";

const section = "flex min-w-0 flex-col gap-1.5";
const h2 = "text-[14px] font-semibold";
const more = "ml-auto text-[12px] text-muted hover:text-foreground";
const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`);
const round1 = (n: number) => Math.round(n * 10) / 10;

const CELL: Record<DayStatus, string> = {
  done: "bg-ok/80",
  partial: "bg-ok/35",
  missed: "bg-miss/60",
  today: "bg-seg ring-1 ring-inset ring-accent",
  upcoming: "bg-seg ring-1 ring-inset ring-border",
  rest: "bg-seg",
  none: "bg-seg/50",
};

/**
 * A line through the values, gaps where there are none, and a dashed level to read it
 * against. Stretches to its box; the strokes keep their width.
 */
function Line({ values, level = null, color, height, label: name }: { values: (number | null)[]; level?: number | null; color: string; height: number; label: string }) {
  const known = values.filter((v): v is number => v !== null);
  if (known.length === 0) return <div style={{ height }} className="grid place-items-center text-[12px] text-muted-2">{t("Nothing logged yet")}</div>;
  const all = level === null ? known : [...known, level];
  const pad = (Math.max(...all) - Math.min(...all)) * 0.15 || 1;
  const lo = Math.min(...all) - pad;
  const hi = Math.max(...all) + pad;
  const W = 300;
  const x = (i: number) => (values.length === 1 ? W / 2 : (i * W) / (values.length - 1));
  const y = (v: number) => height - ((v - lo) / (hi - lo)) * height;
  const runs: string[][] = [[]];
  values.forEach((v, i) => (v === null ? runs.push([]) : runs[runs.length - 1].push(`${x(i).toFixed(1)},${y(v).toFixed(1)}`)));
  return (
    <svg viewBox={`0 0 ${W} ${height}`} preserveAspectRatio="none" style={{ height }} className="w-full overflow-visible" role="img" aria-label={name}>
      {level !== null && <line x1={0} x2={W} y1={y(level)} y2={y(level)} className="stroke-muted-2" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />}
      {runs
        .filter((r) => r.length > 0)
        .map((r, i) =>
          r.length === 1 ? (
            <circle key={i} cx={r[0].split(",")[0]} cy={r[0].split(",")[1]} r={2.5} fill={color} />
          ) : (
            <polyline key={i} points={r.join(" ")} fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          ),
        )}
    </svg>
  );
}

/**
 * The athlete hub's Overview: where they are in the plan, the next meet, how ready they've
 * felt, where the main lifts are heading — with a button to raise a max the training has
 * passed — then the training log, the latest sessions, PRs, bodyweight and what waits on
 * the coach.
 */
export function HubOverview({ data, sex, readOnly }: { data: HubData; sex: string | null; readOnly: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const { row, program } = data;
  const unit = row.unit;
  const done = row.done.filter((p): p is number => p !== null);
  const donePct = done.length === 0 ? null : Math.round(done.reduce((a, b) => a + b, 0) / done.length);

  const raise = (lift: LiftKey, value: number) =>
    start(async () => {
      const patch = lift === "squat" ? { squat1RM: value } : lift === "bench" ? { bench1RM: value } : { dead1RM: value };
      // The max the targets use: the phase's own when it has one, else the athlete's.
      if (row.lifts[lift].onPhase && row.phaseId) await updateBlockMaxes(row.phaseId, patch);
      else await updateAthlete(data.athleteId, patch);
      router.refresh();
    });

  const hasReadiness = !(data.readiness.avg7 === null && data.readiness.days.every((d) => d === null));
  const anyE1rm = LIFT_ORDER.some((l) => data.e1rm[l].some((v) => v !== null));

  return (
    <div className="grid items-start gap-x-12 gap-y-7 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-7">
        <section aria-labelledby="hub-now" className={section}>
          <h2 id="hub-now" className={h2}>
            {t("Now")}
          </h2>
          <table className="sheet">
            <tbody>
              {program && row.phase ? (
                <>
                  <tr>
                    <td className="w-[110px] text-muted">{t("Program")}</td>
                    <td>
                      <Link href={`/programming?athlete=${data.athleteId}`} className="hover:text-accent">
                        {program.name}
                      </Link>
                      <span className="text-muted">
                        {", "}
                        {t("week {n} of {of}", { n: program.week, of: program.of })}
                      </span>
                    </td>
                  </tr>
                  <tr>
                    <td className="align-top !pt-2.5 text-muted">{t("Phase")}</td>
                    <td className="!py-2">
                      {/* The phases as the Season tab draws them: a block each, today as a line, the meet as a diamond. */}
                      <div className="relative flex h-7" aria-label={t("{n} of {of} weeks gone by", { n: program.week, of: program.of })}>
                        {program.phases.map((p) => (
                          <Link
                            key={p.id}
                            href={`/programming?athlete=${data.athleteId}&phase=${p.id}`}
                            title={t("{name}, {n} weeks", { name: p.name, n: p.weeks })}
                            style={{ flex: p.weeks }}
                            className={`mx-px flex min-w-0 items-center overflow-hidden whitespace-nowrap rounded-[4px] border px-2 text-[11px] font-medium hover:brightness-125 ${KIND_STYLE[phaseKind(p.name)].className}`}
                          >
                            <span className="truncate">{p.name}</span>
                          </Link>
                        ))}
                        {(() => {
                          const at = program.phases.reduce((n, p) => n + p.weeks * p.done, 0) / Math.max(1, program.phases.reduce((n, p) => n + p.weeks, 0));
                          return at > 0 && at < 1 && <span aria-hidden className="pointer-events-none absolute -inset-y-1 w-0.5 bg-accent" style={{ left: `${at * 100}%` }} />;
                        })()}
                        {program.meetAt !== null && row.meet && (
                          <span
                            title={`${row.meet.name}, ${t("in {n} days", { n: row.meet.days })}`}
                            className="absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rotate-45 bg-cal-meet"
                            style={{ left: `${program.meetAt * 100}%` }}
                          />
                        )}
                      </div>
                      {(row.phase.status === "upcoming" || row.phase.status === "done") && (
                        <span className="text-[12px] text-muted-2">
                          {row.phase.status === "upcoming" ? t("starts {date}", { date: formatDate(row.phase.start) }) : t("finished")}
                        </span>
                      )}
                    </td>
                  </tr>
                  <tr>
                    <td className="text-muted">{t("Today")}</td>
                    <td>
                      {data.today ? (
                        <Link href={data.today.href} className="hover:text-accent">
                          {data.today.label}
                          <span className="text-muted">
                            {", "}
                            {data.today.done === 0 ? t("not logged yet") : t("{done}/{of} sets", { done: data.today.done, of: data.today.prescribed })}
                          </span>
                        </Link>
                      ) : (
                        <span className="text-muted-2">{t("Nothing on the plan today")}</span>
                      )}
                    </td>
                  </tr>
                </>
              ) : (
                <tr>
                  <td className="w-[110px] text-muted">{t("Program")}</td>
                  <td>
                    <Link href={`/programming?athlete=${data.athleteId}`} className="text-accent">
                      {t("Open programming")}
                    </Link>
                  </td>
                </tr>
              )}
              <tr>
                <td className="text-muted">{t("Next meet")}</td>
                <td>
                  <Link href={`/competition?athlete=${data.athleteId}`} className="hover:text-accent">
                    {row.meet ? (
                      <>
                        {row.meet.name}
                        <span className="text-muted">, {t("in {n} days", { n: row.meet.days })}</span>
                      </>
                    ) : (
                      <span className="text-muted-2">{t("Add one")}</span>
                    )}
                  </Link>
                </td>
              </tr>
              {data.projected && (
                <tr>
                  <td className="text-muted">{t("Total")}</td>
                  <td>
                    {data.projected.total} {unit}
                    <span className="text-muted">
                      {" "}
                      {t("from e1RMs")}
                      {data.onFileTotal !== null && `, ${t("{n} on file", { n: data.onFileTotal })}`}
                      {data.projected.score != null && `, ${scoreName()} ${round1(data.projected.score)}`}
                    </span>
                  </td>
                </tr>
              )}
              {row.bodyweight && (
                <tr>
                  <td className="text-muted">{t("Bodyweight")}</td>
                  <td>
                    {row.bodyweight.weight} {unit}
                    <span className={row.bodyweight.overClass !== null && row.bodyweight.overClass > 0 ? "text-warn" : "text-muted"}>
                      {row.bodyweight.change7 !== null && row.bodyweight.change7 !== 0 && `, ${signed(row.bodyweight.change7)} ${t("in 7 days")}`}
                      {row.meet?.weightClass && `, ${t("class {c}", { c: row.meet.weightClass })}`}
                      {row.bodyweight.overClass !== null &&
                        `, ${row.bodyweight.overClass > 0 ? t("{n} over", { n: row.bodyweight.overClass }) : t("{n} under", { n: round1(-row.bodyweight.overClass) })}`}
                    </span>
                  </td>
                </tr>
              )}
              <tr>
                <td className="align-top !pt-2.5 text-muted">{t("Readiness")}</td>
                <td className="!py-2">
                  {hasReadiness ? (
                    <Link href={`/tracking?athlete=${data.athleteId}&view=wellness#checkins`} className="flex items-center gap-3 hover:text-accent">
                      <span className="shrink-0 font-semibold">{data.readiness.avg7?.toFixed(1) ?? ""}</span>
                      <span className="w-[120px] shrink-0">
                        <Line values={data.readiness.days} level={3} color="var(--ok)" height={18} label={t("Readiness, last 14 days")} />
                      </span>
                      <span className="min-w-0 truncate text-[12px] text-muted">
                        {data.readiness.parts.map((p) => `${p.label.toLowerCase()} ${p.value.toFixed(1)}`).join(", ")}
                      </span>
                    </Link>
                  ) : (
                    <span className="text-muted-2">{t("No check-ins answered in two weeks.")}</span>
                  )}
                </td>
              </tr>
            </tbody>
          </table>
          {!sex && data.projected && <p className="text-[12px] text-muted-2">{t("Set the division on the Profile tab for a meet score.")}</p>}
        </section>

        <section aria-labelledby="hub-e1rm" className={section}>
          <h2 id="hub-e1rm" className={h2}>
            {t("Estimated 1RM")}
          </h2>
          <table className="sheet">
            <thead>
              <tr>
                <th>{t("Lift")}</th>
                <th className="num">{t("Max on file")}</th>
                <th className="num">{t("Best e1RM")}</th>
                <th className="num">{t("vs max")}</th>
                <th>{t("{n} weeks", { n: data.weeks.length })}</th>
              </tr>
            </thead>
            <tbody>
              {LIFT_ORDER.map((lift) => {
                const { e1rm, onFile } = row.lifts[lift];
                const now = latest(data.e1rm[lift]);
                const delta = now !== null && onFile ? round1((now / onFile - 1) * 100) : null;
                const canRaise = !readOnly && e1rm !== null && onFile !== null && e1rm >= onFile * RAISE_MAX;
                return (
                  <tr key={lift}>
                    <td>{t(LIFT_LABEL[lift])}</td>
                    <td className="num text-muted">{onFile ?? ""}</td>
                    <td className="num font-semibold">{now ?? ""}</td>
                    <td className={`num ${delta === null ? "" : delta >= 1 ? "text-ok" : "text-muted"}`}>
                      {delta !== null && `${signed(delta)}%`}
                      {canRaise && (
                        <button type="button" disabled={pending} onClick={() => raise(lift, e1rm)} className="btn ml-2 text-ok">
                          {t("Set max to {n} {u}", { n: e1rm, u: unit })}
                        </button>
                      )}
                    </td>
                    <td className="w-[120px]">
                      {data.e1rm[lift].some((v) => v !== null) && (
                        <Line values={data.e1rm[lift]} level={onFile} color={LIFT_COLOR[lift]} height={18} label={t("{lift} estimated 1RM by week", { lift: t(LIFT_LABEL[lift]) })} />
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!anyE1rm && <p className="text-[12px] text-muted-2">{t("Nothing logged in these {n} weeks.", { n: data.weeks.length })}</p>}
        </section>

        {data.items.length > 0 && (
          <section aria-labelledby="hub-eye" className={section}>
            <h2 id="hub-eye" className={h2}>
              {t("Keep an eye on")}
            </h2>
            <table className="sheet">
              <tbody>
                {data.items.map((i) => (
                  <tr key={i.key}>
                    <td className="whitespace-normal py-1.5">{i.text}</td>
                    <td className="num">
                      <Link href={i.href} className="text-[12px] text-muted hover:text-foreground">
                        {i.hrefLabel}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
      </div>

      <div className="flex min-w-0 flex-col gap-7">
        <section aria-labelledby="hub-log" className={section}>
          <div className="flex items-baseline gap-3">
            <h2 id="hub-log" className={h2}>
              {t("Training log")}
            </h2>
            {donePct !== null && <span className="text-[12px] text-muted-2">{t("{n}% of sets done", { n: donePct })}</span>}
          </div>
          <div className="flex gap-2 border-t border-border pt-2.5">
            <div className="grid grid-rows-[repeat(7,12px)] gap-[2px] text-[10px] leading-[12px] text-muted-2" aria-hidden>
              {(data.heat[0] ?? []).map((d) => (
                <span key={d.ymd}>{weekdayShort(weekdayOf(d.ymd)).slice(0, 2)}</span>
              ))}
            </div>
            <div className="grid gap-[2px]" style={{ gridTemplateColumns: `repeat(${data.heat.length}, 12px)` }}>
              {data.heat.map((week, i) => (
                <div key={i} className="grid grid-rows-[repeat(7,12px)] gap-[2px]">
                  {week.map((d) => (
                    <span key={d.ymd} title={`${formatDate(d.ymd)}${d.label ? `, ${d.label}` : ""}`} className={CELL[d.status]} />
                  ))}
                </div>
              ))}
            </div>
            <div className="ml-4 flex flex-col gap-1 text-[11.5px] text-muted">
              {(
                [
                  ["done", t("Done")],
                  ["partial", t("Part")],
                  ["missed", t("Missed")],
                ] as const
              ).map(([st, name]) => (
                <span key={st} className="flex items-center gap-1.5">
                  <span className={`size-2.5 ${CELL[st]}`} />
                  {name}
                </span>
              ))}
            </div>
          </div>
        </section>

        <section aria-labelledby="hub-sessions" className={section}>
          <div className="flex items-baseline gap-3">
            <h2 id="hub-sessions" className={h2}>
              {t("Recent sessions")}
            </h2>
            <Link href={`/tracking?athlete=${data.athleteId}`} className={more}>
              {t("All in Tracking")}
            </Link>
          </div>
          {data.sessions.length === 0 ? (
            <p className="border-t border-border pt-2 text-[12px] text-muted-2">{t("Nothing logged yet")}</p>
          ) : (
            <table className="sheet">
              <thead>
                <tr>
                  <th>{t("Date")}</th>
                  <th>{t("Session")}</th>
                  <th className="num">{t("Sets")}</th>
                  <th className="num">{t("RPE vs plan")}</th>
                  <th>{t("Status")}</th>
                </tr>
              </thead>
              <tbody>
                {data.sessions.map((s) => (
                  <tr key={s.dayId} className="hover:bg-seg/50">
                    <td className="text-muted">
                      {weekdayShort(weekdayOf(s.ymd))} {formatDate(s.ymd)}
                    </td>
                    <td className="max-w-[200px] truncate">
                      <Link href={s.href} className="hover:text-accent">
                        {s.label}
                      </Link>
                      <span className="text-muted">, {t("week {n}", { n: s.week })}</span>
                    </td>
                    <td className={`num ${s.done < s.prescribed ? "text-warn" : "text-muted"}`}>
                      {s.done}/{s.prescribed}
                    </td>
                    <td className={`num ${s.drift === null ? "" : Math.abs(s.drift) >= 1 ? "text-miss" : Math.abs(s.drift) >= 0.5 ? "text-warn" : "text-muted"}`}>
                      {s.drift === null ? "" : signed(s.drift)}
                    </td>
                    <td className={`text-[12px] ${s.reviewed ? "text-muted-2" : "text-accent"}`}>
                      {[s.reviewed ? t("Reviewed") : t("To review"), s.notes > 0 ? t(s.notes === 1 ? "{n} note" : "{n} notes", { n: s.notes }) : ""].filter(Boolean).join(", ")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        {data.prs.length > 0 && (
          <section aria-labelledby="hub-prs" className={section}>
            <h2 id="hub-prs" className={h2}>
              {t("Recent PRs")}
            </h2>
            <table className="sheet">
              <tbody>
                {data.prs.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <Link href={p.href} className="hover:text-accent">
                        {p.text}
                      </Link>
                    </td>
                    <td className="num text-muted">{formatDate(p.ymd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        {data.weights.length > 0 && (
          <section aria-labelledby="hub-bw" className={section}>
            <div className="flex items-baseline gap-3">
              <h2 id="hub-bw" className={h2}>
                {t("Bodyweight")}
              </h2>
              {row.meet?.limit != null && <span className="text-[12px] text-muted-2">{t("Dashed: the class limit, {n} {u}", { n: row.meet.limit, u: unit })}</span>}
            </div>
            <div className="border-t border-border pt-2">
              <Line values={data.weights.map((w) => w.weight)} level={row.meet?.limit ?? null} color="var(--foreground)" height={56} label={t("Bodyweight, last four weeks")} />
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
