// Fake data for the staging database (psc-staging), so a preview has something to click
// through. Runs from scripts/migrate-cloud.ts on preview builds only, after the migrations,
// and only into an empty staging database: once the coach exists it does nothing.
//
// Test sign-in for previews: coach / 12345678 (staging only; previews also sit behind
// Vercel Authentication).
import crypto from "node:crypto";
import type { PrismaClient, Tier, IntensityType } from "@prisma/client";
import { hashPassword } from "../src/lib/auth";

const USERNAME = "coach";
const PASSWORD = "12345678";

type Lift = { tier: Tier; target: string; exercise: string; sets: number; reps: number; type: IntensityType; at: number; pct?: number };

// pct: share of the competition max the working weight lands at, used for the logged sets.
const SESSIONS: { index: number; label: string; rows: Lift[] }[] = [
  {
    index: 0,
    label: "Squat / Bench",
    rows: [
      { tier: "PRIMARY", target: "Squat", exercise: "Back Squat", sets: 4, reps: 4, type: "RPE", at: 7.5, pct: 0.8 },
      { tier: "PRIMARY", target: "Bench", exercise: "Bench Press", sets: 4, reps: 5, type: "RPE", at: 7, pct: 0.78 },
      { tier: "ACCESSORY", target: "Back", exercise: "Chest-Supported Row", sets: 3, reps: 10, type: "RPE", at: 8 },
    ],
  },
  {
    index: 1,
    label: "Deadlift",
    rows: [
      { tier: "PRIMARY", target: "Deadlift", exercise: "Deadlift", sets: 3, reps: 3, type: "RPE", at: 8, pct: 0.85 },
      { tier: "VARIATION", target: "Squat", exercise: "Pause Squat", sets: 3, reps: 5, type: "PERCENT", at: 70, pct: 0.7 },
      { tier: "ACCESSORY", target: "Hamstrings", exercise: "Romanian Deadlift", sets: 3, reps: 8, type: "RPE", at: 7 },
    ],
  },
  {
    index: 3,
    label: "Bench / Squat",
    rows: [
      { tier: "PRIMARY", target: "Bench", exercise: "Bench Press", sets: 5, reps: 3, type: "RPE", at: 8, pct: 0.84 },
      { tier: "SECONDARY", target: "Squat", exercise: "Back Squat", sets: 3, reps: 6, type: "PERCENT", at: 72, pct: 0.72 },
      { tier: "ACCESSORY", target: "Triceps", exercise: "Dips", sets: 3, reps: 12, type: "RPE", at: 8 },
    ],
  },
  {
    index: 4,
    label: "Deadlift / Bench",
    rows: [
      { tier: "VARIATION", target: "Deadlift", exercise: "Deficit Deadlift", sets: 3, reps: 5, type: "PERCENT", at: 72, pct: 0.72 },
      { tier: "VARIATION", target: "Bench", exercise: "Close-Grip Bench", sets: 3, reps: 6, type: "RPE", at: 7, pct: 0.7 },
      { tier: "ACCESSORY", target: "Back", exercise: "Lat Pulldown", sets: 3, reps: 12, type: "RPE", at: 8 },
    ],
  },
];

const ATHLETES = [
  { name: "Lena Weber", unit: "KG" as const, sex: "F", squat: 150, bench: 87.5, dead: 182.5, bw: 63 },
  { name: "Tom Reuter", unit: "KG" as const, sex: "M", squat: 240, bench: 157.5, dead: 280, bw: 92 },
  { name: "Sofia Marques", unit: "KG" as const, sex: "F", squat: 125, bench: 70, dead: 150, bw: 57 },
  { name: "Jake Miller", unit: "LB" as const, sex: "M", squat: 455, bench: 315, dead: 550, bw: 198 },
];

const WEEKS = 6;
const WEEKS_DONE = 3; // weeks before the current one, fully logged

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);
const round = (w: number, unit: "KG" | "LB") => (unit === "KG" ? Math.round(w / 2.5) * 2.5 : Math.round(w / 5) * 5);

/** Deterministic noise, so every staging build seeds the same numbers. */
function noise(seed: string) {
  const h = crypto.createHash("sha1").update(seed).digest();
  return h[0] / 255; // 0..1
}

export async function seedStaging(prisma: PrismaClient): Promise<string> {
  if (await prisma.coach.findUnique({ where: { username: USERNAME } })) return "Staging already seeded.";

  const coach = await prisma.coach.create({
    data: { username: USERNAME, name: "Staging Coach", isAdmin: true, passwordHash: await hashPassword(PASSWORD) },
  });

  // The current week's Monday, UTC: the phases start WEEKS_DONE weeks before it.
  const today = new Date(new Date().toISOString().slice(0, 10));
  const monday = addDays(today, -((today.getUTCDay() + 6) % 7));
  const start = addDays(monday, -7 * WEEKS_DONE);

  for (const a of ATHLETES) {
    const athlete = await prisma.athlete.create({
      data: {
        coachId: coach.id,
        name: a.name,
        unit: a.unit,
        sex: a.sex,
        squat1RM: a.squat,
        bench1RM: a.bench,
        dead1RM: a.dead,
        accessToken: crypto.randomBytes(18).toString("base64url"),
      },
    });
    const max: Record<string, number> = { Squat: a.squat, Bench: a.bench, Deadlift: a.dead };

    const program = await prisma.program.create({ data: { athleteId: athlete.id, name: "Spring Meet Prep" } });
    await prisma.athlete.update({ where: { id: athlete.id }, data: { activeProgramId: program.id } });
    const block = await prisma.block.create({
      data: {
        athleteId: athlete.id,
        programId: program.id,
        order: 0,
        phase: "Strength",
        startDate: start,
        squat1RM: a.squat,
        bench1RM: a.bench,
        dead1RM: a.dead,
      },
    });

    let previous = new Map<string, string>();
    for (let w = 0; w < WEEKS; w++) {
      const week = await prisma.week.create({ data: { blockId: block.id, order: w + 1 } });
      const next = new Map<string, string>();
      for (let i = 0; i < 7; i++) {
        const session = SESSIONS.find((s) => s.index === i);
        const date = addDays(start, w * 7 + i);
        const day = await prisma.day.create({
          data: { weekId: week.id, index: i, label: session?.label ?? "Rest", rest: !session },
        });
        if (!session) continue;
        // Past sessions are logged; the odd one is skipped, so "missed" shows up too.
        const logged = date < today && noise(`${a.name}${w}${i}skip`) > 0.12;

        for (const [order, lift] of session.rows.entries()) {
          const key = `${i}:${order}`;
          const at = lift.type === "PERCENT" ? lift.at + w * 2 : lift.at + w * 0.25;
          const row = await prisma.exerciseRow.create({
            data: {
              dayId: day.id,
              order,
              tier: lift.tier,
              target: lift.target,
              exercise: lift.exercise,
              sets: lift.sets,
              reps: lift.reps,
              intensityType: lift.type,
              intensity: at,
              coachNotes: w === 0 && order === 0 ? "Same setup every rep. Film the top set." : null,
              fromId: previous.get(key) ?? null,
            },
          });
          next.set(key, row.id);
          if (!logged) continue;

          const base = lift.pct && max[lift.target] ? max[lift.target] * (lift.pct + w * 0.015) : null;
          await prisma.setLog.createMany({
            data: Array.from({ length: lift.sets }, (_, s) => {
              const n = noise(`${a.name}${w}${i}${order}${s}`);
              return {
                rowId: row.id,
                setIndex: s,
                weight: base ? round(base, a.unit) : null,
                reps: lift.reps - (n > 0.9 ? 1 : 0),
                rpe: lift.type === "RPE" ? Math.round((lift.at + w * 0.25 + (n - 0.5)) * 2) / 2 : null,
                done: true,
                pr: w === WEEKS_DONE - 1 && order === 0 && s === 0 && n > 0.6,
              };
            }),
          });
          await prisma.exerciseRow.update({
            where: { id: row.id },
            data: { actualWeight: base ? round(base, a.unit) : null, performedRpe: lift.type === "RPE" ? at : null },
          });
        }
      }
      previous = next;
    }

    // A month of weigh-ins, most mornings, drifting down a little toward the meet.
    await prisma.bodyweightLog.createMany({
      data: Array.from({ length: 30 }, (_, k) => k)
        .filter((k) => noise(`${a.name}bw${k}`) > 0.2)
        .map((k) => ({
          athleteId: athlete.id,
          day: ymd(addDays(today, -k)),
          weight: Math.round((a.bw + k * 0.03 * (a.unit === "LB" ? 2.2 : 1) + (noise(`${a.name}bwn${k}`) - 0.5)) * 10) / 10,
        })),
    });

    await prisma.coachMessage.createMany({
      data: [
        { athleteId: athlete.id, sender: "coach", day: ymd(addDays(today, -6)), body: "Good week. Keep the top sets honest, RPE matters more than the number." },
        { athleteId: athlete.id, sender: "athlete", day: ymd(addDays(today, -5)), body: "Squats felt fast, bench was grindy on the last set." },
        { athleteId: athlete.id, sender: "coach", day: ymd(addDays(today, -4)), body: "Noted. Pause the first rep of each bench set this week." },
      ],
    });
  }

  await prisma.injury.create({
    data: {
      athleteId: (await prisma.athlete.findFirstOrThrow({ where: { name: "Tom Reuter" } })).id,
      area: "low-back",
      day: ymd(addDays(today, -9)),
      severity: 2,
      note: "Tight after deadlifts, fine once warm",
    },
  });

  return `Seeded staging: coach "${USERNAME}" with ${ATHLETES.length} athletes, ${WEEKS}-week programs, ${WEEKS_DONE} weeks logged.`;
}
