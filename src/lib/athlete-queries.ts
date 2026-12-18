import { cache } from "react";
import { formatPrescription, formatRamp, maxesOf, resolveDay } from "@/lib/intensity";
import { bodyweightEntry } from "@/lib/bodyweight";
import { parseRacks, rackFor, type Rack } from "@/lib/competition";
import { prisma } from "@/lib/prisma";
import { ymdOf } from "@/lib/dates";
import { shortDate } from "@/lib/athlete-format";
import { answerDay, asksOn, nutrientOf, questionData, type CheckinAnswerData, type CheckinQuestionData, type PhotoView } from "@/lib/checkins";
import { nutritionId, targetOn, targetSpan, type NutritionTarget, type TargetSpan } from "@/lib/nutrition";
import { byWhen, meetingData, type MeetingData } from "@/lib/meetings";
import { moveData, movesMap, type MoveData } from "@/lib/moves";
import { dateOfDay, sessionsOf, type Session } from "@/lib/schedule";
import type { SetLogData } from "@/lib/setlog";
import { retentionDays, type ClipView } from "@/lib/athlete-videos";
import { presign, storageConfig } from "@/lib/storage";

/**
 * Reads for the athlete app. Everything here starts from the athlete's access token, so
 * a link only ever opens its own athlete's plan.
 */

/** A token is long and random; anything short is not worth a database round trip. */
export function plausibleToken(token: string): boolean {
  return /^[A-Za-z0-9_-]{24,64}$/.test(token);
}

/** Once per request: the layout and the page both ask. */
export const getAthleteByToken = cache(async (token: string) => {
  if (!plausibleToken(token)) return null;
  return prisma.athlete.findUnique({
    // A coach the admin turned off takes their athletes' links with them.
    where: { accessToken: token, coach: { disabledAt: null } },
    select: { id: true, coachId: true, name: true, unit: true, squat1RM: true, bench1RM: true, dead1RM: true, variationPct: true, variationPcts: true, rpeTable: true, activeProgramId: true },
  });
});

export type TokenAthlete = NonNullable<Awaited<ReturnType<typeof getAthleteByToken>>>;

/**
 * Every phase of every program, down to its days but not what is in them: enough to lay
 * out the calendar. The rows of a day are read only for the days a page shows.
 */
async function phasesFor(athleteId: string) {
  return prisma.block.findMany({
    where: { athleteId },
    orderBy: { startDate: "asc" },
    select: {
      id: true,
      programId: true,
      phase: true,
      startDate: true,
      squat1RM: true,
      bench1RM: true,
      dead1RM: true,
      program: { select: { name: true } },
      weeks: {
        orderBy: { order: "asc" },
        select: {
          order: true,
          days: { orderBy: { index: "asc" }, select: { id: true, index: true, label: true, rest: true } },
        },
      },
    },
  });
}

type Phase = Awaited<ReturnType<typeof phasesFor>>[number];
type PhaseDay = Phase["weeks"][number]["days"][number];
export type ScheduledSession = Session<Phase, PhaseDay>;

/** The rows of these days, each with its logged sets. */
function rowsOf(dayIds: string[]) {
  return prisma.exerciseRow.findMany({
    where: { dayId: { in: dayIds } },
    orderBy: { order: "asc" },
    include: { logs: { orderBy: { setIndex: "asc" } } },
  });
}

type DayRow = Awaited<ReturnType<typeof rowsOf>>[number];

/** One exercise as the athlete sees it: what to do, set by set, and what they logged. */
export type AthleteRow = {
  id: string;
  exercise: string;
  target: string;
  sets: number | null;
  reps: number | null;
  /** The top of a rep range; null for a single number. */
  repsMax: number | null;
  /** Seconds per set, for a timed row. */
  duration: number | null;
  /** "RPE 8", "75%", "top −10%" — as the coach wrote it. */
  prescription: string;
  ramp: string | null;
  /** The load for each prescribed set, when it can be worked out. */
  loads: (number | null)[];
  tempo: string | null;
  restTime: string | null;
  coachNotes: string | null;
  videoUrl: string | null;
  athleteNotes: string | null;
  logs: SetLogData[];
  /** Videos the athlete sent of it; null when the server has nowhere to keep videos. */
  videos: ClipView[] | null;
  /** The same exercise the last time it was logged before this day, set by set. */
  lastTime: { date: string; sets: SetLogData[] } | null;
};

export type AthleteSession = {
  ymd: string;
  /** Where the plan put it, when the athlete moved it. */
  movedFrom: string | null;
  dayId: string;
  label: string;
  program: string;
  phase: string;
  week: number;
  rows: AthleteRow[];
  /** Prescribed sets across the day, and how many are checked off. */
  prescribed: number;
  done: number;
};

/**
 * The athlete's finished sets, newest first. Names are matched in code, not here: SQLite
 * compares them case by case, and "Squat" and "squat" are the same lift.
 * ponytail: capped at the latest 2000 sets; an exercise last done further back shows nothing.
 */
async function earlierSets(athleteId: string) {
  const [logs, moves] = await Promise.all([
    prisma.setLog.findMany({
      where: { done: true, row: { day: { week: { block: { athleteId } } } } },
      orderBy: { loggedAt: "desc" },
      take: 2000,
      include: {
        row: { select: { exercise: true, dayId: true, day: { select: { index: true, week: { select: { order: true, block: { select: { startDate: true } } } } } } } },
      },
    }),
    movesFor(athleteId),
  ]);
  const moved = movesMap(moves);
  // Dated by the session they belong to, not by when they were typed in.
  return logs.map(({ row, ...log }) => ({
    name: sameName(row.exercise),
    ymd: moved.get(row.dayId) ?? dateOfDay(row.day.week.block.startDate, row.day.week.order, row.day.index),
    log: { ...log, loggedAt: log.loggedAt.toISOString() },
  }));
}

type EarlierSet = Awaited<ReturnType<typeof earlierSets>>[number];

const sameName = (exercise: string) => exercise.trim().toLowerCase();

/** The sets of the exercise's latest session before the day, in set order. */
function lastTimeOf(exercise: string, ymd: string, earlier: EarlierSet[]): AthleteRow["lastTime"] {
  const name = sameName(exercise);
  let latest: EarlierSet | null = null;
  for (const e of earlier) if (e.name === name && e.ymd < ymd && (!latest || e.ymd > latest.ymd)) latest = e;
  if (!latest) return null;
  const sets = earlier
    .filter((e) => e.log.rowId === latest.log.rowId)
    .map((e) => e.log)
    .sort((a, b) => a.setIndex - b.setIndex);
  return { date: shortDate(latest.ymd), sets };
}

function toSession(
  s: ScheduledSession,
  dayRows: DayRow[],
  athlete: TokenAthlete,
  clips: Map<string, ClipView[]> | null,
  earlier: EarlierSet[],
): AthleteSession {
  const maxes = maxesOf(s.block, athlete);
  const rows = dayRows.filter((r) => r.exercise.trim() !== "");
  const resolved = resolveDay(dayRows, maxes);

  const out: AthleteRow[] = rows.map((row) => {
    const r = resolved.get(row.id);
    const count = Math.max(1, row.sets ?? 1);
    const loads = Array.from({ length: count }, (_, i) => r?.ramp[i] ?? r?.weight ?? null);
    return {
      id: row.id,
      exercise: row.exercise,
      target: row.target,
      sets: row.sets,
      reps: row.reps,
      repsMax: row.repsMax,
      duration: row.duration,
      prescription: formatPrescription(row, athlete.unit),
      ramp: formatRamp(row, athlete.unit),
      loads,
      tempo: row.tempo,
      restTime: row.restTime,
      coachNotes: row.coachNotes,
      videoUrl: row.videoUrl,
      athleteNotes: row.athleteNotes,
      logs: row.logs.map((log) => ({ ...log, loggedAt: log.loggedAt.toISOString() })),
      videos: clips ? (clips.get(row.id) ?? []) : null,
      lastTime: lastTimeOf(row.exercise, s.ymd, earlier),
    };
  });

  return {
    ymd: s.ymd,
    movedFrom: s.movedFrom ?? null,
    dayId: s.day.id,
    label: s.day.label,
    program: s.block.program.name,
    phase: s.block.phase,
    week: s.week,
    rows: out,
    prescribed: out.reduce((n, r) => n + Math.max(1, r.sets ?? 1), 0),
    done: out.reduce((n, r) => n + r.logs.filter((l) => l.done).length, 0),
  };
}

export type SchedulePhase = Phase;

/** The athlete's whole calendar of training days, oldest first — dates only. */
export async function getAthleteSchedule(athlete: TokenAthlete): Promise<ScheduledSession[]> {
  return (await getAthleteCalendar(athlete)).sessions;
}

/** The calendar with the phases it was laid out from, rest weeks and all, and the sessions moved. */
export async function getAthleteCalendar(athlete: TokenAthlete): Promise<{ phases: Phase[]; sessions: ScheduledSession[] }> {
  const [phases, moves] = await Promise.all([phasesFor(athlete.id), movesFor(athlete.id)]);
  return { phases, sessions: sessionsOf<PhaseDay, Phase>(phases, movesMap(moves), athlete.activeProgramId) };
}

/** The sessions the athlete moved and hasn't moved back. */
export const movesFor = cache(async (athleteId: string): Promise<MoveData[]> => {
  const rows = await prisma.sessionMove.findMany({ where: { athleteId, deletedAt: null }, orderBy: { day: "asc" } });
  return rows.map(moveData);
});

/** Every meeting on file that is still standing, soonest first. */
export async function meetingsFor(athleteId: string): Promise<MeetingData[]> {
  const rows = await prisma.meeting.findMany({ where: { athleteId, deletedAt: null } });
  return rows.map(meetingData).sort(byWhen);
}

/** These days of the calendar in full: what to do, and what has been logged. */
export async function sessionsInFull(athlete: TokenAthlete, sessions: ScheduledSession[]): Promise<AthleteSession[]> {
  if (sessions.length === 0) return [];
  const byDay = new Map<string, DayRow[]>();
  // The athlete's clips and earlier sets are read alongside the rows, not after them.
  const [rows, videos, earlier] = await Promise.all([rowsOf(sessions.map((s) => s.day.id)), videosOf(athlete.id), earlierSets(athlete.id)]);
  for (const row of rows) {
    byDay.set(row.dayId, [...(byDay.get(row.dayId) ?? []), row]);
  }
  const clips = clipsOf(videos, new Set(rows.map((r) => r.id)));
  return sessions.map((s) => toSession(s, byDay.get(s.day.id) ?? [], athlete, clips, earlier));
}

/** How long a link to play a video works: long enough for a session at the gym. */
const PLAY_LINK_SECONDS = 6 * 60 * 60;

/** The athlete's videos still in storage; null when the server has no bucket. */
async function videosOf(athleteId: string) {
  if (!storageConfig()) return null;
  const since = new Date(Date.now() - retentionDays() * 86_400_000);
  return prisma.athleteVideo.findMany({
    where: { athleteId, deletedAt: null, uploadedAt: { gt: since } },
    orderBy: { uploadedAt: "asc" },
  });
}

type Video = NonNullable<Awaited<ReturnType<typeof videosOf>>>[number];

/**
 * The videos among these, each with a link to play it, per row; null when the server has
 * no bucket. Links are signed here, with no call to storage.
 */
function clipsOf(videos: Video[] | null, rowIds: Set<string>): Map<string, ClipView[]> | null {
  const config = storageConfig();
  if (!config || !videos) return null;
  const out = new Map<string, ClipView[]>();
  const keep = retentionDays();
  for (const v of videos) {
    if (!rowIds.has(v.rowId)) continue;
    const uploaded = v.uploadedAt ?? v.createdAt;
    const view: ClipView = {
      id: v.id,
      name: v.name,
      setIndex: v.setIndex,
      size: v.size,
      uploadedAt: uploaded.toISOString(),
      url: presign(config, { method: "GET", key: v.storageKey, expiresIn: PLAY_LINK_SECONDS }),
      daysLeft: Math.max(0, Math.ceil((uploaded.getTime() + keep * 86_400_000 - Date.now()) / 86_400_000)),
    };
    out.set(v.rowId, [...(out.get(v.rowId) ?? []), view]);
  }
  return out;
}

/** The athlete's clips on these rows, for the coach's phone; empty when the server has no bucket. */
export async function clipsFor(athleteId: string, rowIds: string[]): Promise<Record<string, ClipView[]>> {
  return Object.fromEntries(clipsOf(await videosOf(athleteId), new Set(rowIds)) ?? []);
}

/** Whether a row belongs to the athlete holding this token — the check before any write. */
export async function rowForToken(token: string, rowId: string) {
  if (!plausibleToken(token)) return null;
  return prisma.exerciseRow.findFirst({
    where: { id: rowId, day: { week: { block: { athlete: { accessToken: token, coach: { disabledAt: null } } } } } },
    select: { id: true, sets: true },
  });
}

/** The athlete's latest weigh-ins, newest first, as the app shows them. */
export async function recentBodyweight(athleteId: string, take = 30) {
  const rows = await prisma.bodyweightLog.findMany({
    where: { athleteId, deletedAt: null },
    orderBy: [{ day: "desc" }, { createdAt: "desc" }],
    take,
    select: { id: true, day: true, weight: true, note: true, source: true, createdAt: true },
  });
  return rows.map(bodyweightEntry);
}

export type DayCheckin = {
  questions: CheckinQuestionData[];
  answers: CheckinAnswerData[];
  /** Photos on the answers; empty when the server has no bucket. */
  photos: PhotoView[];
  /** Whether photos can be sent at all. */
  photosOn: boolean;
  /** The phase's nutrition targets for the day, when the check-in asks about nutrition. */
  target: NutritionTarget | null;
};

/**
 * The check-in questions asked on a day, in the coach's order, with any answers given. The
 * nutrition questions' answers are read from the nutrition log, where they are kept.
 */
export async function checkinOn(athleteId: string, day: string): Promise<DayCheckin> {
  const config = storageConfig();
  const rows = await prisma.checkinQuestion.findMany({ where: { athleteId, archived: false }, orderBy: [{ order: "asc" }, { createdAt: "asc" }] });
  const questions = rows.map(questionData).filter((q) => asksOn(q, day));
  if (questions.length === 0) return { questions, answers: [], photos: [], photosOn: config !== null, target: null };
  const where = questions.map((q) => ({ questionId: q.id, day: answerDay(q, day) }));
  const asksNutrition = questions.some((q) => nutrientOf(q));
  const [answers, nutrition, photos, spans] = await Promise.all([
    prisma.checkinAnswer.findMany({ where: { deletedAt: null, OR: where }, select: { id: true, questionId: true, day: true, value: true } }),
    prisma.nutritionLog.findMany({ where: { id: { in: questions.map((q) => nutritionId(athleteId, answerDay(q, day))) }, deletedAt: null } }),
    config && questions.some((q) => q.config.photo)
      ? prisma.checkinPhoto.findMany({ where: { athleteId, deletedAt: null, uploadedAt: { not: null }, OR: where }, orderBy: { createdAt: "asc" } })
      : [],
    asksNutrition ? targetSpans(athleteId) : [],
  ]);
  for (const q of questions) {
    const n = nutrientOf(q);
    const filed = answerDay(q, day);
    const row = n && nutrition.find((r) => r.day === filed);
    if (n && row && row[n] !== null) answers.push({ id: `${row.id}-${n}`, questionId: q.id, day: filed, value: String(row[n]) });
  }
  return {
    questions,
    answers,
    photos: photos.map((p) => ({
      id: p.id,
      questionId: p.questionId,
      day: p.day,
      url: presign(config!, { method: "GET", key: p.storageKey, expiresIn: PLAY_LINK_SECONDS }),
    })),
    photosOn: config !== null,
    target: asksNutrition ? targetOn(spans, day) : null,
  };
}

/** The athlete's phases that set nutrition targets, as spans of days. */
async function targetSpans(athleteId: string): Promise<TargetSpan[]> {
  const phases = await prisma.block.findMany({
    where: { athleteId },
    select: { startDate: true, kcalTarget: true, proteinTarget: true, carbsTarget: true, fatTarget: true, _count: { select: { weeks: true } } },
  });
  return phases.map((p) => targetSpan({ ...p, weeks: p._count.weeks })).filter((s): s is TargetSpan => s !== null);
}

/** A chat message as the athlete app shows it, with the session it is about. */
export type InboxMessage = {
  id: string;
  sender: "coach" | "athlete";
  day: string;
  /** The session's name, when its day still exists. */
  label: string | null;
  body: string;
  read: boolean;
  createdAt: string;
  /** Moves on every edit, read or delete: the open chat asks for what changed after it. */
  updatedAt: string;
  /** Only in a `changedSince` answer: the message was deleted, drop it. */
  deleted?: true;
};

/**
 * The whole chat with the coach, oldest first — or, for some days, just the coach's notes
 * about those sessions, newest first. With `changedSince`, only the messages written, edited,
 * read or deleted since then, deleted ones included and marked.
 */
export async function inboxFor(athleteId: string, days?: string[], changedSince?: Date): Promise<InboxMessage[]> {
  const rows = await prisma.coachMessage.findMany({
    where: {
      athleteId,
      ...(changedSince ? { updatedAt: { gte: changedSince } } : { deletedAt: null }),
      ...(days ? { day: { in: days }, sender: "coach" } : {}),
    },
    orderBy: days ? [{ day: "desc" }, { createdAt: "desc" }] : { createdAt: "asc" },
  });
  const dayIds = [...new Set(rows.map((r) => r.dayId).filter((id): id is string => id !== null))];
  const labels = new Map(
    dayIds.length ? (await prisma.day.findMany({ where: { id: { in: dayIds } }, select: { id: true, label: true } })).map((d) => [d.id, d.label]) : [],
  );
  return rows.map((r) => ({
    id: r.id,
    sender: r.sender === "athlete" ? "athlete" : "coach",
    day: r.day,
    label: r.dayId ? (labels.get(r.dayId) ?? null) : null,
    body: r.body,
    read: r.readAt !== null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    ...(r.deletedAt ? { deleted: true as const } : {}),
  }));
}

/** How many of the coach's messages the athlete hasn't opened yet, and meetings waiting on their answer. */
export async function unreadCount(athleteId: string, today?: string): Promise<number> {
  const [notes, meetings] = await Promise.all([
    prisma.coachMessage.count({ where: { athleteId, sender: "coach", deletedAt: null, readAt: null } }),
    prisma.meeting.count({
      where: { athleteId, deletedAt: null, status: "PROPOSED", proposedBy: "coach", ...(today ? { day: { gte: today } } : {}) },
    }),
  ]);
  return notes + meetings;
}

/** A competition as the athlete app's calendar shows it. */
export type AthleteMeet = {
  id: string;
  ymd: string;
  name: string;
  federation: string | null;
  weightClass: string | null;
  attempts: { lift: "SQUAT" | "BENCH" | "DEADLIFT"; number: number; weight: number | null; result: "PENDING" | "GOOD" | "MISS" }[];
};

/** The athlete's competitions, oldest first, with their attempts. */
export async function meetsFor(athleteId: string): Promise<AthleteMeet[]> {
  const rows = await prisma.meet.findMany({
    where: { athleteId },
    orderBy: { date: "asc" },
    include: { attempts: { orderBy: [{ lift: "asc" }, { number: "asc" }] } },
  });
  return rows.map((m) => ({
    id: m.id,
    ymd: ymdOf(m.date),
    name: m.name,
    federation: m.federation,
    weightClass: m.weightClass,
    attempts: m.attempts.map((a) => ({ lift: a.lift, number: a.number, weight: a.weight, result: a.result })),
  }));
}

/** The meet the athlete app shows: where and when, the attempts if the coach shares them, and the checklist. */
export type MeetView = {
  id: string;
  name: string;
  ymd: string;
  federation: string | null;
  weightClass: string | null;
  venue: string | null;
  /** Weigh-in day, the meet's own when the coach set none. */
  weighInDay: string;
  weighInTime: string | null;
  startTime: string | null;
  session: string | null;
  /** The brand of rack, and the athlete's heights on it. */
  rackBrand: string | null;
  racks: Rack;
  /** Null unless the coach shows the attempts. */
  attempts: { lift: "SQUAT" | "BENCH" | "DEADLIFT"; number: number; weight: number | null }[] | null;
  tasks: { id: string; text: string; owner: "athlete" | "coach"; done: boolean }[];
};

/** The next meet the coach shows in the athlete app, today's included; null when there is none. */
export async function nextMeetFor(athleteId: string, today: string): Promise<MeetView | null> {
  const meet = await prisma.meet.findFirst({
    where: { athleteId, shared: true, date: { gte: new Date(`${today}T00:00:00Z`) } },
    orderBy: { date: "asc" },
    include: { attempts: { orderBy: [{ lift: "asc" }, { number: "asc" }] }, athlete: { select: { racks: true } } },
  });
  if (!meet) return null;
  const tasks = await prisma.meetTask.findMany({ where: { meetId: meet.id, deletedAt: null }, orderBy: [{ order: "asc" }, { createdAt: "asc" }] });
  const ymd = ymdOf(meet.date);
  return {
    id: meet.id,
    name: meet.name,
    ymd,
    federation: meet.federation,
    weightClass: meet.weightClass,
    venue: meet.venue,
    weighInDay: meet.weighInDay ?? ymd,
    weighInTime: meet.weighInTime,
    startTime: meet.startTime,
    session: meet.session,
    rackBrand: meet.rackBrand,
    racks: rackFor(parseRacks(meet.athlete.racks), meet.rackBrand),
    attempts: meet.shareAttempts ? meet.attempts.map((a) => ({ lift: a.lift, number: a.number, weight: a.weight })) : null,
    tasks: tasks.map((x) => ({ id: x.id, text: x.text, owner: x.owner === "athlete" ? "athlete" : "coach", done: x.done })),
  };
}
