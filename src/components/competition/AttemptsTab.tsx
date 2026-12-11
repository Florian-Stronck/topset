"use client";

import { useCoachActions } from "@/components/CoachActions";
import { Fragment, useTransition } from "react";
import type { AttemptResult, MeetLift } from "@prisma/client";
import type { TopSet, TrainingFacts } from "@/app/competition/data";
import { NumberInput } from "@/components/cells";
import { ScoreToggle } from "@/components/competition/ScoreToggle";
import {
  best,
  currentAttempt,
  daysUntil,
  LIFT_LABEL,
  MEET_LIFTS,
  maxFor,
  meetScore,
  projectedTotal,
  scoreName,
  suggestion,
  THIRD_PLANS,
  thirdFor,
  total,
  totalLifts,
  totalOf,
  weightOf,
  type AttemptData,
  type MeetData,
  type ThirdPlan,
} from "@/lib/competition";
import { formatDate } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { LIFT_COLOR } from "@/lib/progress";
import type { AthleteData } from "@/lib/types";

const RESULT_CYCLE: Record<AttemptResult, AttemptResult> = {
  PENDING: "GOOD",
  GOOD: "MISS",
  MISS: "PENDING",
};

const RESULT_STYLE: Record<AttemptResult, string> = {
  PENDING: "border-border text-muted-2 hover:border-muted-2",
  GOOD: "border-ok/50 bg-ok/10 text-ok",
  MISS: "border-miss/50 bg-miss/10 text-miss",
};

const RESULT_LABEL: Record<AttemptResult, string> = {
  PENDING: "Not called yet",
  GOOD: "Good lift",
  MISS: "No lift",
};

/** Keys on a focused result button, for calling attempts without the mouse. */
const RESULT_KEYS: Record<string, AttemptResult> = {
  g: "GOOD",
  m: "MISS",
  Backspace: "PENDING",
  Delete: "PENDING",
};

const NUMBER_LABEL = ["Opener", "Second", "Third"];

const PLAN_LABEL: Record<ThirdPlan, string> = { safe: "Safe", planned: "Planned", push: "Push" };

const SPARK_KEY = { SQUAT: "squat", BENCH: "bench", DEADLIFT: "dead" } as const;

/** An opener is proven when it was lifted in training, or sits at 92% of the e1RM or under. */
const OPENER_SHARE = 0.92;

const pct = (weight: number | null, of: number | null) => (weight !== null && of ? Math.round((weight / of) * 100) : null);
const setText = (s: TopSet) => `${s.weight} × ${s.reps ?? 1}${s.rpe !== null ? ` @ ${s.rpe}` : ""}`;
const signed = (n: number) => `${n > 0 ? "+" : ""}${Math.round(n * 10) / 10}`;

export function AttemptsTab({
  athlete,
  meet,
  meets,
  training,
  weight,
  today,
  scoring,
  onScoring,
}: {
  athlete: AthleteData;
  meet: MeetData;
  meets: MeetData[];
  training: TrainingFacts | null;
  /** Bodyweight now, the class limit, and where the trend puts it at weigh-in. */
  weight: { current: number | null; limit: number | null; projected: number | null };
  today: Date;
  scoring: "dots" | "gl";
  onScoring: (kind: "dots" | "gl") => void;
}) {
  const { applyResultsAsMaxes, planFromMaxes, setThirds, updateMeet } = useCoachActions();
  const [, startTransition] = useTransition();
  const run = (action: () => Promise<unknown>) =>
    startTransition(() => {
      void action();
    });
  const unit = athlete.unit === "LB" ? "lb" : "kg";
  const upcoming = daysUntil(meet.date, today) >= 0;
  const attempts = meet.attempts;
  const current = currentAttempt(attempts);

  // Earlier meets: what the last one went like, and the best ever made on the platform.
  const before = meets.filter((m) => m.date < meet.date);
  const lastMeet = before.findLast((m) => m.attempts.some((a) => a.result !== "PENDING")) ?? null;
  const platformBest = (lift: MeetLift) => {
    const made = before.map((m) => best(m.attempts, lift)).filter((w): w is number => w !== null);
    return made.length ? Math.max(...made) : null;
  };
  const bestTotal = Math.max(0, ...before.map((m) => total(m.attempts) ?? 0)) || null;

  const bodyweight = meet.bodyweight ?? weight.current;
  const score = (sum: number | null) => meetScore(sum, bodyweight, athlete.sex, athlete.unit, scoring);
  const thirds = totalOf((l) => weightOf(attempts, l, 3));
  const pushed = totalOf((l) => thirdFor("push", maxFor(l, athlete), athlete.unit));
  const called = attempts.some((a) => a.result !== "PENDING");
  const actual = total(attempts);
  const projected = projectedTotal(attempts);
  const e1Total = training ? totalOf((l) => training.e1rm[l]) : null;
  const pastMax = training ? totalLifts().filter((l) => (training.e1rm[l] ?? 0) > (maxFor(l, athlete) ?? Infinity)) : [];
  const plan = THIRD_PLANS.find((p) =>
    MEET_LIFTS.every((l) => {
      const w = thirdFor(p, maxFor(l, athlete), athlete.unit);
      return w === null || w === weightOf(attempts, l, 3);
    }),
  );
  const hasMaxes = MEET_LIFTS.some((l) => maxFor(l, athlete) !== null);

  const thirdsScore = score(thirds);
  const goalNote =
    meet.goal === null
      ? { text: t("Set one to plan against"), tone: "text-muted-2" }
      : thirds !== null && thirds >= meet.goal
        ? { text: t("The planned thirds get there"), tone: "text-[color:var(--ok)]" }
        : pushed !== null && pushed >= meet.goal
          ? { text: t("Pushing every third gets there"), tone: "text-muted" }
          : pushed !== null
            ? { text: t("{n} {u} short with every third pushed", { n: Math.round((meet.goal - pushed) * 10) / 10, u: unit }), tone: "text-warn" }
            : { text: t("Needs a 1RM on every lift"), tone: "text-muted-2" };

  const tint: Record<MeetLift, string> = { SQUAT: "bg-[rgba(59,130,246,.06)]", BENCH: "bg-[rgba(62,207,142,.06)]", DEADLIFT: "bg-[rgba(239,83,80,.06)]" };
  const fact = "text-muted-2";

  return (
    <>
      <p className="flex flex-wrap items-baseline gap-x-5 gap-y-1 text-[13px]">
        {called ? (
          <span>
            <span className={fact}>{t("Total")}</span> <b className="font-semibold">{actual === null ? "" : `${actual} ${unit}`}</b>
            <span className="text-muted">
              {" "}
              {current === null && score(actual) !== null
                ? `${scoreName()} ${score(actual)!.toFixed(1)}`
                : projected === null
                  ? t("needs a good lift on every totalled lift")
                  : t("{n} if every attempt left goes", { n: projected })}
            </span>
          </span>
        ) : (
          <span>
            <span className={fact}>{t("Planned total")}</span>{" "}
            {thirds === null ? (
              <span className="text-muted-2">{t("needs a third on every lift")}</span>
            ) : (
              <>
                <b className="font-semibold">
                  {thirds} {unit}
                </b>
                {bestTotal !== null && <span className={thirds > bestTotal ? "text-ok" : "text-muted"}> {signed(thirds - bestTotal)}</span>}
                {thirdsScore !== null && (
                  <span className="text-muted">
                    , {scoreName()} {thirdsScore.toFixed(1)}
                  </span>
                )}
              </>
            )}
          </span>
        )}
        <span className="flex items-baseline gap-1">
          <span className={fact}>{t("Goal")}</span>
          <span data-focus="meet-goal" className="inline-block w-16 rounded-[4px] border border-transparent hover:border-border">
            <NumberInput value={meet.goal} align="left" placeholder={t("not set")} className="font-semibold" onCommit={(goal) => run(() => updateMeet(meet.id, { goal }))} />
          </span>
          {meet.goal !== null && <span className={goalNote.tone}>{goalNote.text}</span>}
        </span>
        {e1Total !== null && (
          <span title={pastMax.length > 0 ? t("{lifts} past the max on file", { lifts: pastMax.map((l) => t(LIFT_LABEL[l])).join(", ") }) : undefined}>
            <span className={fact}>{t("Training says")}</span>{" "}
            <b className={`font-semibold ${pastMax.length > 0 ? "text-ok" : ""}`}>
              {Math.round(e1Total * 2) / 2} {unit}
            </b>
          </span>
        )}
        {upcoming ? (
          weight.current !== null && (
            <span>
              <span className={fact}>{t("Bodyweight")}</span>{" "}
              <b className="font-semibold">
                {weight.current}
                {weight.limit !== null ? ` / ${weight.limit}` : ""} {unit}
              </b>
              <span className={weight.limit !== null && (weight.projected ?? weight.current) > weight.limit ? "text-warn" : "text-muted"}>
                {weight.projected !== null
                  ? `, ${t("on trend {w} {u} at weigh-in", { w: weight.projected, u: unit })}`
                  : weight.limit !== null
                    ? `, ${t(weight.current > weight.limit ? "{n} {u} over the class" : "{n} {u} under the class", { n: Math.round(Math.abs(weight.current - weight.limit) * 10) / 10, u: unit })}`
                    : ""}
              </span>
            </span>
          )
        ) : (
          <span>
            <span className={fact}>{t("Weighed in")}</span>{" "}
            {meet.bodyweight === null ? <span className="text-muted-2">{t("not yet")}</span> : <b className="font-semibold">{meet.bodyweight} {unit}</b>}
            {meet.weightClass && <span className="text-muted">, {t("class {c}", { c: meet.weightClass })}</span>}
          </span>
        )}
      </p>

      <section aria-labelledby="h-attempts" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <h2 id="h-attempts" className="text-[14px] font-semibold">
            {t("Attempts")}
          </h2>
          <span className="flex-1" />
          {hasMaxes && (
            <div role="group" aria-label={t("Plan every third")} className="seg">
              {THIRD_PLANS.map((p) => (
                <button key={p} type="button" aria-pressed={p === plan} onClick={() => run(() => setThirds(meet.id, p))}>
                  {t(PLAN_LABEL[p])}
                </button>
              ))}
            </div>
          )}
          <button type="button" onClick={() => run(() => planFromMaxes(meet.id))} title={t("Fill the blank attempts from the athlete's 1RMs")} className="btn">
            {t("Plan from 1RMs")}
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="sheet min-w-[980px]" title={t("% of the 1RM. G good, M miss on a focused result")}>
            <thead>
              <tr>
                <th>{t("Lift")}</th>
                <th className="num">1RM</th>
                <th className="num">e1RM</th>
                <th className="num">{t("Last meet")}</th>
                {[1, 2, 3].map((n) => (
                  <Fragment key={n}>
                    <th className="num border-l border-line">{t(NUMBER_LABEL[n - 1])}</th>
                    <th className="num">%</th>
                    <th className="w-8" aria-label={t("Result")} />
                  </Fragment>
                ))}
                <th className="border-l border-line">{t("Third options")}</th>
                <th className="num">{t("vs best")}</th>
              </tr>
            </thead>
            <tbody>
              {MEET_LIFTS.map((lift) => {
                const oneRM = maxFor(lift, athlete);
                const e1rm = training?.e1rm[lift] ?? null;
                const last = lastMeet ? lastMeet.attempts.filter((a) => a.lift === lift && a.result !== "PENDING") : [];
                const top = platformBest(lift);
                const third = weightOf(attempts, lift, 3);
                const opener = training?.heaviest[lift] ?? null;
                return (
                  <tr key={lift} className={tint[lift]}>
                    <td className="font-semibold">{t(LIFT_LABEL[lift])}</td>
                    <td className="num text-muted">{oneRM ?? ""}</td>
                    <td className="num">
                      <span className="inline-flex items-center gap-2">
                        {training && <Spark values={training.weekly[lift]} max={oneRM} color={LIFT_COLOR[SPARK_KEY[lift]]} label={t("{lift} e1RM, last 8 weeks", { lift: t(LIFT_LABEL[lift]) })} />}
                        {e1rm !== null && <span className={oneRM !== null && e1rm > oneRM ? "text-ok" : ""}>{Math.round(e1rm * 2) / 2}</span>}
                      </span>
                    </td>
                    <td
                      className="num text-muted"
                      title={lastMeet && last.length > 0 ? t("{made} of {called} made", { made: last.filter((a) => a.result === "GOOD").length, called: last.length }) : undefined}
                    >
                      {lastMeet && last.length > 0 ? (best(lastMeet.attempts, lift) ?? "") : ""}
                    </td>
                    {[1, 2, 3].map((number) => {
                      const w = weightOf(attempts, lift, number);
                      const note =
                        number === 1
                          ? opener && t("Heaviest lately: {set}, {date}", { set: setText(opener), date: formatDate(opener.ymd) })
                          : top !== null && w !== null
                            ? w > top
                              ? t("{n} on the platform best", { n: signed(w - top) })
                              : w === top
                                ? t("Ties the platform best")
                                : t("Platform best {n}", { n: top })
                            : null;
                      return (
                        <AttemptCell
                          key={number}
                          meet={meet}
                          lift={lift}
                          number={number}
                          oneRM={oneRM}
                          e1rm={e1rm}
                          athlete={athlete}
                          current={current?.lift === lift && current.number === number}
                          note={note}
                        />
                      );
                    })}
                    <td className="border-l border-line">
                      <ThirdOptions meet={meet} lift={lift} oneRM={oneRM} athlete={athlete} />
                    </td>
                    <td className={`num ${top !== null && third !== null && third > top ? "text-ok" : "text-muted"}`}>
                      {top !== null && third !== null ? signed(third - top) : ""}
                    </td>
                  </tr>
                );
              })}
              <tr>
                <td className="font-semibold">{t("Total")}</td>
                <td className="num text-muted">{totalOf((l) => maxFor(l, athlete)) ?? ""}</td>
                <td className="num">{e1Total !== null ? Math.round(e1Total * 2) / 2 : ""}</td>
                <td className="num text-muted">{lastMeet ? (total(lastMeet.attempts) ?? "") : ""}</td>
                {[1, 2, 3].map((n) => (
                  <Fragment key={n}>
                    <td className={`num border-l border-line ${n === 3 ? "font-semibold" : ""}`}>{totalOf((l) => weightOf(attempts, l, n)) ?? ""}</td>
                    <td />
                    <td />
                  </Fragment>
                ))}
                <td className="border-l border-line" />
                <td className={`num ${thirds !== null && bestTotal !== null && thirds > bestTotal ? "text-ok" : "text-muted"}`}>
                  {thirds !== null && bestTotal !== null ? signed(thirds - bestTotal) : ""}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        {actual !== null && (
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-[12px] text-muted">
              {totalLifts()
                .map((lift) => `${t(LIFT_LABEL[lift])} ${best(attempts, lift)}`)
                .join(", ")}{" "}
              {unit}
            </span>
            <button type="button" onClick={() => run(() => applyResultsAsMaxes(meet.id))} className="btn-pri ml-auto">
              {t("Save results as the new 1RMs")}
            </button>
          </div>
        )}
      </section>

      <div className="grid items-start gap-x-12 gap-y-6 lg:grid-cols-2">
        <Scenarios athlete={athlete} meet={meet} score={score} scoring={scoring} onScoring={onScoring} bodyweight={bodyweight} bestTotal={bestTotal} />
        {upcoming && training && <OpenerCheck attempts={attempts} training={training} unit={unit} />}
      </div>
    </>
  );
}

/** The best weekly e1RM as a line, with the max on file dashed across it. */
function Spark({ values, max, color, label }: { values: (number | null)[]; max: number | null; color: string; label: string }) {
  const points = values.map((v, i) => [i, v] as const).filter((p): p is readonly [number, number] => p[1] !== null);
  if (points.length < 2) return null;
  const all = [...points.map((p) => p[1]), ...(max !== null ? [max] : [])];
  const lo = Math.min(...all) - 1;
  const hi = Math.max(...all) + 1;
  const x = (i: number) => (i / (values.length - 1)) * 160;
  const y = (v: number) => 30 - ((v - lo) / (hi - lo)) * 26;
  return (
    <svg viewBox="0 0 160 32" preserveAspectRatio="none" className="h-4 w-[56px]" role="img" aria-label={label}>
      {max !== null && <line x1={0} x2={160} y1={y(max)} y2={y(max)} stroke="var(--muted-2)" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />}
      <polyline
        points={points.map(([i, v]) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ")}
        fill="none"
        stroke={color}
        strokeWidth={1.5}
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

function AttemptCell({
  meet,
  lift,
  number,
  oneRM,
  e1rm,
  athlete,
  current,
  note,
}: {
  meet: MeetData;
  lift: MeetLift;
  number: number;
  oneRM: number | null;
  e1rm: number | null;
  athlete: AthleteData;
  current: boolean;
  note: string | null;
}) {
  const { updateAttempt } = useCoachActions();
  const [, startTransition] = useTransition();
  const attempt =
    meet.attempts.find((a) => a.lift === lift && a.number === number) ??
    ({ id: `${meet.id}-${lift}-${number}`, lift, number, weight: null, result: "PENDING" } satisfies AttemptData);
  const hint = suggestion(meet.attempts, lift, number, oneRM, athlete.unit);
  const of1RM = pct(attempt.weight, oneRM);
  const ofE1 = pct(attempt.weight, e1rm);

  const save = (patch: { weight?: number | null; result?: AttemptResult }) =>
    startTransition(() => {
      void updateAttempt(meet.id, lift, number, patch);
    });

  return (
    <>
      <td title={note ?? undefined} className={`w-[84px] border-l border-line !px-1 ${current ? "shadow-[inset_0_0_0_1px_var(--accent)]" : ""}`}>
        <NumberInput value={attempt.weight} align="right" placeholder={hint === null ? "" : String(hint)} className="font-semibold" onCommit={(weight) => save({ weight })} />
      </td>
      <td
        className={`num w-[52px] text-[12px] ${of1RM !== null && of1RM > 100 ? "text-ok" : "text-muted-2"}`}
        title={ofE1 !== null ? t("{n}% of the training e1RM", { n: ofE1 }) : undefined}
      >
        {of1RM ?? ""}
      </td>
      <td className="w-8 !px-1">
        <button
          type="button"
          title={t("Pending → good → miss")}
          aria-label={t(RESULT_LABEL[attempt.result])}
          onClick={() => save({ result: RESULT_CYCLE[attempt.result] })}
          onKeyDown={(e) => {
            const result = RESULT_KEYS[e.key];
            if (!result || e.ctrlKey || e.metaKey || e.altKey) return;
            e.preventDefault();
            save({ result });
          }}
          className={`grid size-[22px] place-items-center rounded-[4px] border text-[12px] font-semibold ${RESULT_STYLE[attempt.result]}`}
        >
          {attempt.result === "GOOD" ? "✓" : attempt.result === "MISS" ? "✕" : ""}
        </button>
      </td>
    </>
  );
}

/** The third worked out three ways from the 1RM; one click takes it. Gone once the third is called. */
function ThirdOptions({ meet, lift, oneRM, athlete }: { meet: MeetData; lift: MeetLift; oneRM: number | null; athlete: AthleteData }) {
  const { updateAttempt } = useCoachActions();
  const [, startTransition] = useTransition();
  const attempt = meet.attempts.find((a) => a.lift === lift && a.number === 3);
  if (attempt && attempt.result !== "PENDING") return null;
  const choices = THIRD_PLANS.map((p) => ({ plan: p, weight: thirdFor(p, oneRM, athlete.unit) })).filter((c) => c.weight !== null);
  if (choices.length === 0) return null;
  return (
    <span role="group" aria-label={t("Third attempt")} className="flex gap-1">
      {choices.map(({ plan, weight }) => {
        const on = weight === (attempt?.weight ?? null);
        return (
          <button
            key={plan}
            type="button"
            aria-pressed={on}
            title={t(PLAN_LABEL[plan])}
            onClick={() =>
              startTransition(() => {
                void updateAttempt(meet.id, lift, 3, { weight });
              })
            }
            className={`rounded-[4px] border px-1.5 text-[12px] tabular-nums ${on ? "border-foreground text-foreground underline underline-offset-2" : "border-border text-muted hover:text-foreground"}`}
          >
            {weight}
          </button>
        );
      })}
    </span>
  );
}

/** What the total comes to depending on how far the athlete gets, against the goal and the best. */
function Scenarios({
  athlete,
  meet,
  score,
  scoring,
  onScoring,
  bodyweight,
  bestTotal,
}: {
  athlete: AthleteData;
  meet: MeetData;
  score: (sum: number | null) => number | null;
  scoring: "dots" | "gl";
  onScoring: (kind: "dots" | "gl") => void;
  bodyweight: number | null;
  bestTotal: number | null;
}) {
  const unit = athlete.unit === "LB" ? "lb" : "kg";
  const at = (n: number) => totalOf((l) => weightOf(meet.attempts, l, n));
  const plan = (p: ThirdPlan) => totalOf((l) => thirdFor(p, maxFor(l, athlete), athlete.unit));
  const rows = [
    { label: t("Openers only"), total: at(1), main: false },
    { label: t("Through seconds"), total: at(2), main: false },
    { label: t("Thirds as planned"), total: at(3), main: true },
    { label: t("Every third safe"), total: plan("safe"), main: false },
    { label: t("Every third pushed"), total: plan("push"), main: false },
  ].filter((r): r is { label: string; total: number; main: boolean } => r.total !== null);
  const scored = score(1) !== null;

  return (
    <section aria-labelledby="h-totals" className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="h-totals" className="text-[14px] font-semibold">
          {t("If it goes like this")}
        </h2>
        <span className="text-[12px] text-muted-2">
          {scored
            ? t("{score} at {w} {u}", { score: scoreName(), w: bodyweight ?? "", u: unit })
            : !athlete.sex
              ? t("set the division on the athlete's card")
              : t("needs a bodyweight")}
        </span>
        <span className="flex-1" />
        <ScoreToggle scoring={scoring} onScoring={onScoring} />
      </div>
      {rows.length === 0 ? (
        <p className="border-t border-border pt-2 text-[12px] text-muted-2">{t("Fill in the attempts to see what they add up to.")}</p>
      ) : (
        <table className="sheet">
          <thead>
            <tr>
              <th>{t("Scenario")}</th>
              <th className="num">{t("Total")}</th>
              <th className="num">{scoreName()}</th>
              {meet.goal !== null && <th className="num">{t("vs goal")}</th>}
              {bestTotal !== null && <th className="num">{t("vs best")}</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const sc = score(r.total);
              return (
                <tr key={r.label} className={r.main ? "bg-accent/[0.08]" : ""}>
                  <td className={r.main ? "font-medium" : "text-muted"}>{r.label}</td>
                  <td className="num font-semibold">{r.total}</td>
                  <td className="num text-muted">{sc === null ? "" : sc.toFixed(1)}</td>
                  {meet.goal !== null && <td className={`num ${r.total >= meet.goal ? "text-ok" : "text-muted"}`}>{signed(r.total - meet.goal)}</td>}
                  {bestTotal !== null && <td className={`num ${r.total > bestTotal ? "text-ok" : "text-muted"}`}>{signed(r.total - bestTotal)}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** Each opener against the heaviest training of the last six weeks: proven, or a guess. */
function OpenerCheck({ attempts, training, unit }: { attempts: AttemptData[]; training: TrainingFacts; unit: string }) {
  const lines = MEET_LIFTS.flatMap((lift) => {
    const opener = weightOf(attempts, lift, 1);
    if (opener === null) return [];
    const top = training.heaviest[lift];
    const e1rm = training.e1rm[lift];
    const ok = (top !== null && top.weight >= opener) || (e1rm !== null && opener <= e1rm * OPENER_SHARE);
    return [{ lift, opener, ok, top, share: pct(opener, e1rm) }];
  });

  return (
    <section aria-labelledby="h-openers" className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-baseline gap-3">
        <h2 id="h-openers" className="text-[14px] font-semibold">
          {t("Opener check")}
        </h2>
        <span className="text-[12px] text-muted-2">{t("The heaviest set of the last six weeks against each opener")}</span>
      </div>
      {lines.length === 0 ? (
        <p className="border-t border-border pt-2 text-[12px] text-muted-2">{t("No openers yet.")}</p>
      ) : (
        <table className="sheet">
          <thead>
            <tr>
              <th>{t("Lift")}</th>
              <th className="num">{t("Opener")}</th>
              <th>{t("Heaviest lately")}</th>
              <th className="num">% e1RM</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.lift}>
                <td>{t(LIFT_LABEL[l.lift])}</td>
                <td className="num font-semibold">
                  {l.opener} {unit}
                </td>
                <td className="text-muted">{l.top ? `${setText(l.top)}, ${formatDate(l.top.ymd)}` : ""}</td>
                <td className="num text-muted">{l.share ?? ""}</td>
                <td className={l.ok ? "text-ok" : "text-warn"}>{l.ok ? t("proven") : t("not proven yet")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
