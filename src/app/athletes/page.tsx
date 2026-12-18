import { pickAthlete } from "@/lib/last-athlete";
import { loadHub } from "@/app/athletes/hub";
import { Roster, type RosterEntry } from "@/components/Roster";
import { Sidebar } from "@/components/Sidebar";
import { ATHLETE_TABS, type AthleteTab } from "@/lib/athlete-tabs";
import { bodyweightSummary, dailyWeights } from "@/lib/bodyweight";
import { getActiveInjuries, getBodyweights, getNextMeets, getRoster } from "@/lib/queries";
import { formatDate, overlapWinner, phaseOverlaps, programStatus, today as calendarToday, ymdOf } from "@/lib/dates";
import { addDays, daysBetween, programOn } from "@/lib/schedule";
import { injuryLabel } from "@/lib/injuries";
import { parseRacks } from "@/lib/competition";
import { questionData } from "@/lib/checkins";
import { loadSettings } from "@/lib/coach-settings";
import { prisma } from "@/lib/prisma";
import { checkinStatus } from "@/lib/overview";
import { readConfig, syncEnabled } from "@/lib/sync";

export const dynamic = "force-dynamic";

/**
 * One athlete at a time, in tabs: Overview, Profile and Athlete app. `?new=1` opens the
 * add-athlete form straight away — the palette's "New athlete…"; `?link=`, `?phone=` and
 * `?share=1` open the Athlete app tab with the check-in link, the phone link or the share panel showing.
 */
export default async function AthletesPage({
  searchParams,
}: {
  searchParams: Promise<{ new?: string; link?: string; phone?: string; n?: string; athlete?: string; share?: string; code?: string; tab?: string }>;
}) {
  await loadSettings();
  const params = await searchParams;
  const { coach, athletes, lastCheckin } = await getRoster();
  // Links only reach a phone once sync is set up; the Overview asks the same.
  const linksOn = syncEnabled();
  // Sharing happens on the server, so it needs a sign-in.
  const signedIn = Boolean(readConfig());
  // The other coaches' names, as sync last brought them.
  const names = new Map((await prisma.coach.findMany({ select: { id: true, name: true } })).map((c) => [c.id, c.name]));
  const today = ymdOf(calendarToday());
  const ids = athletes.map((a) => a.id);
  const picked = params.athlete ?? params.link ?? params.phone ?? (athletes.length ? (await pickAthlete(athletes)).id : undefined);
  const tab: AthleteTab =
    params.link || params.phone || params.share === "1" ? "app" : ATHLETE_TABS.includes(params.tab as AthleteTab) ? (params.tab as AthleteTab) : "overview";
  const [consents, meets, injuries, weighIns, hub] = await Promise.all([
    prisma.athleteConsent.findMany({ where: { athleteId: { in: ids }, deletedAt: null }, select: { athleteId: true, day: true, guardian: true } }),
    getNextMeets(ids, new Date(`${today}T00:00:00`)),
    getActiveInjuries(ids, today),
    getBodyweights(ids, addDays(today, -21)),
    tab === "overview" && picked ? loadHub(picked, new Date()) : null,
  ]);

  const entries: RosterEntry[] = athletes.map((a) => {
    const pairs = phaseOverlaps(
      a.programs.flatMap((p) => p.phases.map((x) => ({ programId: p.id, startDate: x.startDate, weeks: x._count.weeks }))),
      calendarToday(),
    );
    const overlapping = new Set(pairs.flatMap((o) => [o.earlier, o.later]));
    const spans = a.programs.map((p) => ({ id: p.id, phases: p.phases.map((x) => ({ startDate: x.startDate, weeks: x._count.weeks })) }));
    const winner = overlapWinner(spans, overlapping, a.activeProgramId);
    const owner = programOn(spans.flatMap((p) => p.phases.map((x) => ({ programId: p.id, ...x }))), today, a.activeProgramId);
    return {
    id: a.id,
    name: a.name,
    unit: a.unit,
    squat1RM: a.squat1RM,
    bench1RM: a.bench1RM,
    dead1RM: a.dead1RM,
    variationPct: a.variationPct,
    variationPcts: a.variationPcts,
    rpeTable: a.rpeTable,
    sex: a.sex,
    activeProgramId: a.activeProgramId,
    hasLink: a.accessToken !== null,
    consent: (() => {
      const c = consents.find((x) => x.athleteId === a.id);
      return c ? { since: formatDate(c.day), guardian: c.guardian } : null;
    })(),
    checkin: checkinStatus(lastCheckin.get(a.id) ?? null, { hasLink: a.accessToken !== null, linksOn }),
    share: a.share,
    sharedWith: a.shares
      .filter((s) => s.coachId !== coach.id)
      .map((s) => ({ coachId: s.coachId, name: names.get(s.coachId) ?? s.coachId, role: s.role })),
    questions: a.questions.map(questionData),
    notes: a.notes,
    racks: parseRacks(a.racks),
    nextMeet: (() => {
      const m = meets.get(a.id);
      return m ? { name: m.name, date: formatDate(m.date), days: daysBetween(today, ymdOf(m.date)), weightClass: m.weightClass } : null;
    })(),
    injuries: (injuries.get(a.id) ?? []).map((i) => ({ label: injuryLabel(i), severity: i.severity, since: formatDate(i.day) })),
    bodyweight: (() => {
      const s = bodyweightSummary(dailyWeights(weighIns.get(a.id) ?? []), today);
      return s.avg7 !== null ? { weight: Math.round(s.avg7 * 10) / 10, avg: true } : s.latest ? { weight: s.latest.weight, avg: false } : null;
    })(),
    programs: a.programs.map((p, i) => {
      const first = p.phases[0];
      const last = p.phases[p.phases.length - 1];
      const start = first ? ymdOf(first.startDate) : null;
      // The day after the last phase's last week.
      const end = last ? addDays(ymdOf(last.startDate), last._count.weeks * 7) : null;
      return {
        id: p.id,
        name: p.name,
        firstPhaseId: first?.id ?? null,
        phases: p.phases.length,
        weeks: p.phases.reduce((n, phase) => n + phase._count.weeks, 0),
        dates: start && end ? `${formatDate(start)} – ${formatDate(addDays(end, -1))}` : null,
        // Only one program trains at a time; one that loses an overlap is paused.
        status: programStatus(spans[i], today, overlapping, winner, owner),
        // Where it overlaps another: whether it is the one trained then.
        trained: overlapping.has(p.id) ? p.id === winner : null,
        overlapping: overlapping.has(p.id),
      } as const;
    }),
    };
  });

  return (
    <div className="flex h-screen">
      <Sidebar athletes={athletes} coachUsername={coach.username} coachName={coach.name} section="athletes" activeAthleteId={picked} />
      <main className="min-w-0 flex-1 overflow-auto">
        <Roster
          athletes={entries}
          signedIn={signedIn}
          picked={picked}
          tab={tab}
          hub={hub}
          today={today}
          openNew={params.new === "1"}
          openLink={params.link}
          openPhone={params.phone}
          openShare={params.share === "1"}
          openCode={params.code === "1"}
          nonce={params.n}
        />
      </main>
    </div>
  );
}
