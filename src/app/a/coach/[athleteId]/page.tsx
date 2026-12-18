import Link from "next/link";
import { redirect } from "next/navigation";
import { athletePage } from "@/app/a/coach/[athleteId]/athlete";
import { Heading } from "@/app/a/coach/parts";
import { row, td, th } from "@/app/a/coach/sheet";
import { athleteToday } from "@/lib/athlete-today";
import { latestReadiness } from "@/lib/checkins";
import { formatDate, weekdayOf, weekStartOf, ymdOf } from "@/lib/dates";
import { t, weekdayShort } from "@/lib/i18n";
import { startOfDay } from "@/lib/overview";
import { chatSummary, getAllPhasesForAthlete, getCheckins, getMoveMap, getNextMeets } from "@/lib/queries";
import { addDays, daysBetween, sessionsOf } from "@/lib/schedule";
import { activeSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

/** Where the views of the old one-page athlete screen went, for links and bookmarks from before. */
const MOVED: Record<string, string> = {
  review: "training",
  plan: "training?view=plan",
  progress: "body",
  wellness: "body?view=wellness",
  schedule: "schedule",
  meet: "meet",
  profile: "profile",
};

/** One athlete at a glance: today's session, the week, their maxes and the next meet. */
export default async function AthleteOverview({
  params,
  searchParams,
}: {
  params: Promise<{ athleteId: string }>;
  searchParams: Promise<{ view?: string }>;
}) {
  const { athleteId } = await params;
  const { view } = await searchParams;
  if (view === "chat") redirect(`/a/coach/chats?athlete=${athleteId}`);
  if (view && MOVED[view]) redirect(`/a/coach/${athleteId}/${MOVED[view]}`);

  const page = await athletePage(athleteId);
  if (!page) return null;
  const { athlete, unit } = page;
  const today = await athleteToday();
  const [phases, moveMap, checkinMap, meets, chats] = await Promise.all([
    getAllPhasesForAthlete(athlete.id),
    getMoveMap([athlete.id]),
    getCheckins([athlete.id]),
    getNextMeets([athlete.id], startOfDay(new Date())),
    chatSummary([athlete.id]),
  ]);
  type Phase = (typeof phases)[number];
  const sessions = sessionsOf<Phase["weeks"][number]["days"][number], Phase>(phases, moveMap, athlete.activeProgramId).filter((s) => !s.day.rest && s.day.rows.some((r) => r.exercise.trim() !== ""));
  const done = (s: (typeof sessions)[number]) => s.day.rows.some((r) => r.actualWeight !== null);
  const todays = sessions.find((s) => s.ymd === today);
  const start = weekStartOf(today, activeSettings().weekStart);
  const week = Array.from({ length: 7 }, (_, i) => {
    const ymd = addDays(start, i);
    const s = sessions.find((x) => x.ymd === ymd);
    const status = !s ? "rest" : done(s) ? "done" : ymd < today ? "missed" : "plan";
    return { ymd, status, today: ymd === today };
  });
  const checkins = checkinMap.get(athlete.id);
  const readiness = checkins ? latestReadiness(checkins.questions, checkins.answers) : null;
  const meet = meets.get(athlete.id);
  const unread = chats.get(athlete.id)?.unread ?? 0;
  const base = `/a/coach/${athlete.id}`;

  const STATUS: Record<string, { label: string; className: string }> = {
    done: { label: "done", className: "text-ok" },
    missed: { label: "missed", className: "text-miss" },
    plan: { label: "planned", className: "text-foreground" },
    rest: { label: "Rest", className: "text-muted-2" },
  };
  const facts = [
    readiness?.score != null ? (
      <span key="r" className={readiness.score <= 2 ? "text-warn" : ""}>
        {t("Readiness {n}/5", { n: readiness.score })} · {formatDate(readiness.day)}
      </span>
    ) : null,
    unread > 0 ? (
      <Link key="u" href={`/a/coach/chats?athlete=${athlete.id}`} className="text-accent">
        {t("New messages from {name}", { name: athlete.name })}
      </Link>
    ) : null,
    meet ? (
      <Link key="m" href={`${base}/meet`}>
        {meet.name}: {daysBetween(today, ymdOf(meet.date))} {t("days out")}
        {meet.weightClass && `, ${meet.weightClass}`}
      </Link>
    ) : null,
  ].filter(Boolean);
  const maxes = [
    ["Squat", athlete.squat1RM],
    ["Bench", athlete.bench1RM],
    ["Deadlift", athlete.dead1RM],
  ] as const;

  return (
    <div className="flex flex-col">
      {facts.length > 0 && (
        <p className="-mx-4 border-b border-line px-4 py-3 text-[13px] text-muted">
          {facts.map((f, i) => (
            <span key={i}>
              {i > 0 && ". "}
              {f}
            </span>
          ))}
        </p>
      )}

      <div className="mt-2">
        <Heading>{t("TODAY")}</Heading>
      </div>
      <Link href={`${base}/training`} className={row}>
        {todays ? (
          <>
            <span className="font-medium">{todays.day.label}</span>
            <span className="text-[13px] text-muted">
              {t("{done}/{of} exercises", {
                done: todays.day.rows.filter((r) => r.actualWeight !== null).length,
                of: todays.day.rows.filter((r) => r.exercise.trim() !== "").length,
              })}
            </span>
            {done(todays) && !todays.day.reviewedAt && <span className="ml-auto text-[12px] text-accent">{t("to review")}</span>}
          </>
        ) : (
          <span className="text-muted">{t("No session today.")}</span>
        )}
      </Link>

      <div className="mt-4">
        <Heading>{t("THIS WEEK")}</Heading>
      </div>
      <div className="-mx-4 grid grid-cols-7 border-b border-line">
        {week.map((d) => (
          <Link
            key={d.ymd}
            href={`${base}/training`}
            aria-label={`${formatDate(d.ymd)} · ${t(STATUS[d.status].label)}`}
            className={`flex flex-col items-center gap-0.5 border-b-2 py-2 ${d.today ? "border-accent" : "border-transparent"}`}
          >
            <span className="text-[11px] text-muted-2">{weekdayShort(weekdayOf(d.ymd)).slice(0, 2)}</span>
            <span className="text-[14px] font-medium tabular-nums">{Number(d.ymd.slice(8, 10))}</span>
            <span className={`text-[11px] ${STATUS[d.status].className}`}>{t(STATUS[d.status].label)}</span>
          </Link>
        ))}
      </div>

      <table className="-mx-4 mt-4 w-[calc(100%+2rem)] border-collapse text-[14px]">
        <thead>
          <tr>
            <th className={`${th} pl-4`}>{t("MAXES")}</th>
            <th className={`${th} pr-4 text-right`}>{unit}</th>
          </tr>
        </thead>
        <tbody>
          {maxes.map(([lift, max]) => (
            <tr key={lift}>
              <td className={`${td} pl-4`}>
                <Link href={`${base}/body`} className="block">
                  {t(lift)}
                </Link>
              </td>
              <td className={`${td} pr-4 text-right`}>{max ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
