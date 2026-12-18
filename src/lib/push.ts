import webpush from "web-push";
import { getAthleteSchedule, type TokenAthlete } from "@/lib/athlete-queries";
// Also registers the request key `setRequestSettings` files settings under (see `holdSettings`).
import "@/lib/coach-settings";
import { LIFT_LABEL, parseRacks, rackFor, reminderFacts, type TaskOwner } from "@/lib/competition";
import { ymdOf } from "@/lib/dates";
import { tIn } from "@/lib/i18n";
import { prisma } from "@/lib/prisma";
import { pushServiceEndpoint, type PushKind } from "@/lib/push-kinds";
import { addDays, sessionOn } from "@/lib/schedule";
import { todayIn } from "@/lib/athlete-today";
import { isAthleteHost } from "@/lib/role";
import { parseSettings, setActiveSettings, setRequestSettings, type CoachSettings, type Language } from "@/lib/settings";
import { inZone, timeSpan } from "@/lib/meetings";
import { parseReminders, REMINDER_KINDS, reminderDay, reminderText } from "@/lib/meet-reminders";
import type { NewMeeting, NewNote } from "@/lib/sync-server";

/**
 * Push notifications for the athlete app: the coach's notes and plan changes, the morning
 * of a training day, and a meet coming up — each only to the phones that asked for that
 * kind. Standard Web Push, signed with the server's VAPID keys (`TOPSET_VAPID_PUBLIC_KEY` /
 * `TOPSET_VAPID_PRIVATE_KEY`); without them the athlete app doesn't offer notifications and
 * nothing is sent.
 */

/** What a phone needs to sign up; null when this server has no keys. */
export function vapidPublicKey(): string | null {
  return process.env.TOPSET_VAPID_PUBLIC_KEY || null;
}

function configured(): boolean {
  const pub = vapidPublicKey();
  const priv = process.env.TOPSET_VAPID_PRIVATE_KEY;
  const subject = process.env.TOPSET_VAPID_SUBJECT;
  if (!pub || !priv) return false;
  // Push services want a real way to reach whoever runs the server; some refuse a made-up one.
  if (!subject) {
    console.warn("Push is off: TOPSET_VAPID_SUBJECT (a mailto: or https: contact) is not set.");
    return false;
  }
  webpush.setVapidDetails(subject, pub, priv);
  return true;
}

/** What the service worker gets: enough to show the notification, and the icon's badge for notes. */
export type PushPayload = { title: string; body: string; url: string; tag: string; badge?: number };

type Sub = Awaited<ReturnType<typeof prisma.pushSubscription.findMany>>[number];

const PREVIEW = 140;

function preview(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > PREVIEW ? `${line.slice(0, PREVIEW - 1)}…` : line;
}

/**
 * The phones of one athlete that want this kind, signed up with their current link. Phones
 * on an old link are dropped on the way.
 */
async function phones(athleteId: string, token: string, kind: PushKind): Promise<Sub[]> {
  const subs = await prisma.pushSubscription.findMany({ where: { athleteId } });
  const stale = subs.filter((s) => s.token !== token).map((s) => s.id);
  if (stale.length) await prisma.pushSubscription.deleteMany({ where: { id: { in: stale } } });
  return subs.filter((s) => s.token === token && s[kind]);
}

/** Sends one payload to these phones; one its push service says is gone is dropped. */
async function send(subs: Sub[], payload: PushPayload): Promise<void> {
  // Sign-ups from before push services were checked may point anywhere; those are dropped.
  const gone = subs.filter((s) => !pushServiceEndpoint(s.endpoint)).map((s) => s.id);
  await Promise.all(
    subs.filter((s) => pushServiceEndpoint(s.endpoint)).map(async (s) => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), {
          TTL: 60 * 60 * 24,
          urgency: "normal",
        });
      } catch (error) {
        const status = (error as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) gone.push(s.id);
        else console.error("[topset] push failed", status ?? error);
      }
    }),
  );
  if (gone.length) await prisma.pushSubscription.deleteMany({ where: { id: { in: gone } } });
}

/** The coach behind some athletes: their name for the title, their language for the text. */
async function coachVoice(coachId: string): Promise<{ name: string; lang: Language } | null> {
  return voiceOf(await prisma.coach.findUnique({ where: { id: coachId }, select: { name: true, settings: true, disabledAt: true } }));
}

type CoachRow = { name: string; settings: string; disabledAt: Date | null };

/** A coach row's voice; null for a coach who is gone or switched off. */
function voiceOf(coach: CoachRow | null): { name: string; lang: Language } | null {
  if (!coach || coach.disabledAt) return null;
  const lang = parseSettings(coach.settings).language;
  return { name: coach.name.trim() || tIn(lang, "Your coach"), lang };
}

// --- the coach's notes ----------------------------------------------------------------------

/** The voice of each athlete's own coach: shared or not, whoever wrote, it's the one they know. */
function voices() {
  const known = new Map<string, Promise<Awaited<ReturnType<typeof coachVoice>>>>();
  return (coachId: string) => {
    if (!known.has(coachId)) known.set(coachId, coachVoice(coachId));
    return known.get(coachId)!;
  };
}

/** Tells each athlete about the coach's new notes: one notification per note. */
export async function notifyNotes(notes: NewNote[]): Promise<void> {
  if (notes.length === 0 || !configured()) return;
  const voiceOf = voices();
  const athleteIds = [...new Set(notes.map((n) => n.athleteId))];
  const athletes = await prisma.athlete.findMany({
    where: { id: { in: athleteIds }, accessToken: { not: null } },
    select: { id: true, accessToken: true, coachId: true },
  });
  const unread = await prisma.coachMessage.groupBy({
    by: ["athleteId"],
    where: { athleteId: { in: athleteIds }, sender: "coach", deletedAt: null, readAt: null },
    _count: { _all: true },
  });
  const badge = new Map(unread.map((u) => [u.athleteId, u._count._all]));

  for (const a of athletes) {
    const token = a.accessToken!;
    const voice = await voiceOf(a.coachId);
    if (!voice) continue;
    const subs = await phones(a.id, token, "notes");
    if (subs.length === 0) continue;
    const theirs = notes.filter((n) => n.athleteId === a.id);
    for (const n of theirs) {
      await send(subs, {
        title: tIn(voice.lang, "{name} left you a note", { name: voice.name }),
        body: preview(n.body),
        url: `/a/${token}/inbox`,
        tag: `note-${n.id}`,
        badge: badge.get(a.id) ?? theirs.length,
      });
    }
  }
}

// --- meetings ---------------------------------------------------------------------------------

const MEETING_TITLE: Record<NewMeeting["news"], string> = {
  proposed: "{name} wants to meet",
  accepted: "{name} accepted your meeting",
  declined: "{name} can't make that meeting",
  cancelled: "{name} called off a meeting",
};

/**
 * Tells each athlete what the coach did with their meetings: one proposed, answered or
 * called off. Rides on the notes switch — it is the coach talking to them either way.
 */
export async function notifyMeetings(meetings: NewMeeting[]): Promise<void> {
  if (meetings.length === 0 || !configured()) return;
  const voiceOf = voices();
  const athletes = await prisma.athlete.findMany({
    where: { id: { in: [...new Set(meetings.map((m) => m.athleteId))] }, accessToken: { not: null } },
    select: { id: true, accessToken: true, coachId: true },
  });
  const rows = new Map(
    (await prisma.meeting.findMany({ where: { id: { in: meetings.map((m) => m.id) } }, select: { id: true, minutes: true, timeZone: true } })).map(
      (m) => [m.id, m],
    ),
  );
  for (const a of athletes) {
    const token = a.accessToken!;
    const voice = await voiceOf(a.coachId);
    if (!voice) continue;
    const subs = await phones(a.id, token, "notes");
    if (subs.length === 0) continue;
    for (const m of meetings.filter((x) => x.athleteId === a.id)) {
      const row = rows.get(m.id);
      // Each phone reads the time on its own clock.
      for (const sub of subs) {
        const at = inZone({ day: m.day, time: m.time, timeZone: row?.timeZone ?? null }, sub.timeZone) ?? m;
        await send([sub], {
          title: tIn(voice.lang, MEETING_TITLE[m.news], { name: voice.name }),
          body: `${at.day} · ${timeSpan(at.time, row?.minutes ?? 30)}`,
          url: `/a/${token}/inbox`,
          tag: `meeting-${m.id}`,
        });
      }
    }
  }
}

// --- plan changes -----------------------------------------------------------------------------

/** How long the coach has to have stopped editing a plan before the athlete hears. */
const PLAN_QUIET_MS = 5 * 60_000;
/** And at most this often, however the edits fall. */
const PLAN_EVERY_MS = 3 * 60 * 60_000;

/** Remembers that these athletes' plans changed; `flushPlanNotices` tells them later. */
export async function notePlanChanges(coachId: string, athleteIds: Iterable<string>): Promise<void> {
  const now = new Date();
  for (const athleteId of athleteIds) {
    await prisma.planNotice.upsert({
      where: { athleteId },
      create: { athleteId, coachId, changedAt: now },
      update: { coachId, changedAt: now },
    });
  }
}

/**
 * Tells athletes whose plan changed and has sat still since: one coach's (as their desktop
 * app polls), or everyone's (the daily run). Each notice is claimed before it is sent, so
 * two runs at once send it once.
 */
export async function flushPlanNotices(coachId?: string): Promise<void> {
  const now = Date.now();
  const due = await prisma.planNotice.findMany({
    where: {
      ...(coachId ? { coachId } : {}),
      changedAt: { not: null, lte: new Date(now - PLAN_QUIET_MS) },
      OR: [{ sentAt: null }, { sentAt: { lte: new Date(now - PLAN_EVERY_MS) } }],
    },
  });
  if (due.length === 0) return;
  const ready = configured();
  const voices = new Map<string, Awaited<ReturnType<typeof coachVoice>>>();

  for (const notice of due) {
    const { count } = await prisma.planNotice.updateMany({
      where: { athleteId: notice.athleteId, changedAt: notice.changedAt },
      data: { changedAt: null, sentAt: new Date(now) },
    });
    if (count === 0 || !ready) continue;
    const athlete = await prisma.athlete.findUnique({ where: { id: notice.athleteId }, select: { accessToken: true, coachId: true } });
    if (!athlete?.accessToken) continue;
    if (!voices.has(athlete.coachId)) voices.set(athlete.coachId, await coachVoice(athlete.coachId));
    const voice = voices.get(athlete.coachId);
    if (!voice) continue;
    const subs = await phones(notice.athleteId, athlete.accessToken, "plan");
    if (subs.length === 0) continue;
    await send(subs, {
      title: tIn(voice.lang, "{name} updated your plan", { name: voice.name }),
      body: tIn(voice.lang, "Open the app to see what's new."),
      url: `/a/${athlete.accessToken}`,
      tag: "plan",
    });
  }
}

// --- the daily run: training today, meets coming up ------------------------------------------


/**
 * Makes a coach's settings the ones `activeSettings()` returns, as `loadSettings(coachId)`
 * would. On the server that slot is one per request, and the daily run is one request for
 * every coach: so it is set right before the synchronous code that reads it, never across
 * an await, where another coach's athlete could take it over.
 */
function holdSettings(settings: CoachSettings) {
  if (isAthleteHost()) setRequestSettings(settings);
  else setActiveSettings(settings);
}

/** How many athletes the daily run works on at once. */
const AT_ONCE = 5;

/** Runs `work` over `items`, at most `n` at a time. */
async function pool<T>(items: T[], n: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) await work(items[next++]);
    }),
  );
}

export type DailyResult = { sent: number; skipped: number; failed: number };

/**
 * Once a morning: each phone that wants it hears whether today is a training day, and the
 * reminders of a meet the athlete app shows (see `meet-reminders.ts`). Days are the phone's
 * own, from its time zone. `skipped` counts athletes with nobody to tell (no link, no phone
 * on it, no coach); `failed` those whose run threw, which no longer stops everyone after them.
 */
/** The local hour a phone's morning notices go out. */
const MORNING_HOUR = 6;

/** The hour (0-23) on a clock in `timeZone`; UTC's for a zone this runtime doesn't know. */
function hourIn(timeZone: string, now: Date): number {
  try {
    return Number(new Intl.DateTimeFormat("en-GB", { timeZone, hour: "numeric", hourCycle: "h23" }).format(now));
  } catch {
    return now.getUTCHours();
  }
}

export async function dailyNotices(now = new Date(), deliver: typeof send = send): Promise<DailyResult> {
  const result: DailyResult = { sent: 0, skipped: 0, failed: 0 };
  if (!configured()) return result;
  // The run is hourly: each phone gets its morning notices once, in the hour its own clock
  // shows MORNING_HOUR. A phone that never said its zone counts as UTC.
  const subs = (await prisma.pushSubscription.findMany({ where: { OR: [{ reminder: true }, { meets: true }] } })).filter(
    (s) => hourIn(s.timeZone ?? "UTC", now) === MORNING_HOUR,
  );
  if (subs.length === 0) return result;
  const byAthlete = new Map<string, Sub[]>();
  for (const s of subs) byAthlete.set(s.athleteId, [...(byAthlete.get(s.athleteId) ?? []), s]);

  const athletes = await prisma.athlete.findMany({
    where: { id: { in: [...byAthlete.keys()] }, accessToken: { not: null } },
    select: { id: true, coachId: true, name: true, unit: true, squat1RM: true, bench1RM: true, dead1RM: true, variationPct: true, variationPcts: true, rpeTable: true, activeProgramId: true, accessToken: true, racks: true },
  });
  const coaches = new Map(
    (
      await prisma.coach.findMany({
        where: { id: { in: [...new Set(athletes.map((a) => a.coachId))] } },
        select: { id: true, name: true, settings: true, disabledAt: true },
      })
    ).map((c) => [c.id, { voice: voiceOf(c), settings: parseSettings(c.settings) }]),
  );
  const todo = athletes.flatMap((athlete) => {
    const token = athlete.accessToken!;
    const live = byAthlete.get(athlete.id)!.filter((s) => s.token === token);
    const coach = coaches.get(athlete.coachId);
    return live.length && coach?.voice ? [{ athlete, token, live, voice: coach.voice, settings: coach.settings }] : [];
  });
  result.skipped = byAthlete.size - todo.length;

  // Only meets the athlete app shows, from the day after the meet back to two weeks out.
  const from = addDays(todayIn("UTC", now), -2);
  const meets = await prisma.meet.findMany({
    where: { athleteId: { in: todo.filter((x) => x.live.some((s) => s.meets)).map((x) => x.athlete.id) }, shared: true, date: { gte: new Date(`${from}T00:00:00Z`) } },
    include: { attempts: true },
  });
  const tasks = meets.length ? await prisma.meetTask.findMany({ where: { meetId: { in: meets.map((m) => m.id) }, deletedAt: null } }) : [];

  await pool(todo, AT_ONCE, async ({ athlete, token, live, voice, settings }) => {
    try {
      const reminders = live.filter((s) => s.reminder);
      if (reminders.length) {
        const schedule = await getAthleteSchedule(athlete as TokenAthlete);
        const planned = new Map<string, Promise<number>>();
        for (const s of reminders) {
          const today = todayIn(s.timeZone ?? "UTC", now);
          const session = sessionOn(schedule, today);
          if (!session) continue;
          const dayId = session.day.id;
          if (!planned.has(dayId)) planned.set(dayId, prisma.exerciseRow.count({ where: { dayId, exercise: { not: "" } } }));
          if ((await planned.get(dayId)) === 0) continue;
          await deliver([s], {
            title: tIn(voice.lang, "Training today: {label}", { label: session.day.label }),
            body: tIn(voice.lang, "{program}, week {n}. Tap to see your session.", { program: session.block.program.name, n: session.week }),
            url: `/a/${token}`,
            tag: `today-${today}`,
          });
          result.sent++;
        }
      }

      const meetPhones = live.filter((s) => s.meets);
      const theirs = meetPhones.length ? meets.filter((m) => m.athleteId === athlete.id) : [];
      if (theirs.length === 0) return;
      const say = (text: string, vars?: Record<string, string | number>) => tIn(voice.lang, text, vars);
      // Every text is worked out here, with no await in between: the coach's settings (which
      // lifts make the total) are held in a slot the other athletes of this run share.
      holdSettings(settings);
      const out: { s: Sub; payload: PushPayload }[] = [];
      for (const meet of theirs) {
        const day = ymdOf(meet.date);
        const on = parseReminders(meet.reminders);
        const facts = reminderFacts(
          { ...meet, date: day, attempts: meet.attempts, racks: rackFor(parseRacks(athlete.racks), meet.rackBrand) },
          tasks.filter((x) => x.meetId === meet.id).map((x) => ({ text: x.text, owner: x.owner as TaskOwner, done: x.done })),
          athlete.unit,
          (lift) => say(LIFT_LABEL[lift]),
        );
        for (const kind of REMINDER_KINDS) {
          if (!on.on[kind]) continue;
          const text = on.text[kind] ?? reminderText(kind, facts, say);
          if (!text) continue;
          for (const s of meetPhones) {
            if (todayIn(s.timeZone ?? "UTC", now) !== reminderDay(kind, day)) continue;
            out.push({ s, payload: { ...text, url: `/a/${token}/meet`, tag: `meet-${meet.id}-${kind}` } });
          }
        }
      }
      for (const { s, payload } of out) {
        await deliver([s], payload);
        result.sent++;
      }
    } catch (error) {
      result.failed++;
      console.error("[topset] daily notices failed for an athlete", athlete.id, error);
    }
  });
  return result;
}
