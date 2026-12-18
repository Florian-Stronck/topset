import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";
import { before, test } from "node:test";
import { createClient } from "@libsql/client";
import { migrateRemote } from "@/lib/cloud";

// The programming actions on a desktop database of their own: what the grid's delete, undo,
// fill and paste do to the weeks, their links (`fromId`) and the athlete's logged sets.

type Actions = typeof import("@/app/programming/actions");
type Prisma = (typeof import("@/lib/prisma"))["prisma"];
let actions: Actions;
let prisma: Prisma;
let run: <T>(fn: () => Promise<T>) => Promise<T>;

before(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "topset-programming-"));
  const file = path.join(dir, "topset.db").replace(/\\/g, "/");
  const client = createClient({ url: `file:${file}` });
  await migrateRemote(client, path.join("prisma", "migrations"));
  client.close();
  process.env.DATABASE_URL = `file:${file}`;
  delete process.env.TURSO_DATABASE_URL;
  Object.assign(globalThis, { AsyncLocalStorage });
  // revalidatePath wants Next's per-request store; a bare one is enough outside a server.
  const { workAsyncStorage } = await import("next/dist/server/app-render/work-async-storage.external");
  run = (fn) => workAsyncStorage.run({ incrementalCache: {}, route: "/test" } as never, fn);
  actions = await import("@/app/programming/actions");
  prisma = (await import("@/lib/prisma")).prisma;
  await prisma.coach.create({ data: { id: "coach", username: "coach", name: "Coach" } });
});

/** A phase of `weeks` weeks, Monday: Squat then Bench, each chained to the week before. */
async function phase(weeks = 3) {
  const athlete = await prisma.athlete.create({ data: { coachId: "coach", name: "Ann", squat1RM: 200 } });
  const program = await prisma.program.create({ data: { athleteId: athlete.id, name: "Plan" } });
  const block = await prisma.block.create({ data: { athleteId: athlete.id, programId: program.id, phase: "Base", startDate: new Date("2026-01-05") } });
  const rows: Record<string, string>[] = [];
  let before: Record<string, string> = {};
  for (let w = 1; w <= weeks; w++) {
    const week = await prisma.week.create({ data: { blockId: block.id, order: w } });
    const day = await prisma.day.create({ data: { weekId: week.id, index: 0, label: "Mon" } });
    const made: Record<string, string> = {};
    for (const [order, exercise] of ["Squat", "Bench"].entries()) {
      const row = await prisma.exerciseRow.create({
        data: { dayId: day.id, order, target: exercise, exercise, sets: 3, reps: 5, intensityType: "RPE", intensity: 7, fromId: before[exercise] ?? null },
      });
      made[exercise] = row.id;
    }
    rows.push(made);
    before = made;
  }
  return { athlete, program, block, rows };
}

const settings = (patch: object) => prisma.coach.update({ where: { id: "coach" }, data: { settings: JSON.stringify(patch) } });
const row = (id: string) => prisma.exerciseRow.findUnique({ where: { id }, include: { logs: true } });

test("deleting a week's row closes the gap: the week after joins the week before", async () => {
  await settings({ syncWeeks: false });
  const { rows } = await phase();
  await run(() => actions.deleteRow(rows[1].Squat));
  assert.equal(await row(rows[1].Squat), null);
  assert.equal((await row(rows[2].Squat))?.fromId, rows[0].Squat, "week 3's squat follows week 1's now");
  assert.ok(await row(rows[0].Squat), "the other weeks keep theirs");
});

test("delete and undo with weeks in sync: logged sets come back where they were", async () => {
  await settings({ syncWeeks: true });
  const { block, rows } = await phase();
  // The athlete logged week 2's squat.
  await prisma.setLog.create({ data: { rowId: rows[1].Squat, setIndex: 0, weight: 150, reps: 5, done: true } });
  const deleted = await prisma.exerciseRow.findUniqueOrThrow({ where: { id: rows[0].Squat }, include: { rules: true } });

  const lost = await run(() => actions.deleteRow(rows[0].Squat));
  const squats = () => prisma.exerciseRow.count({ where: { exercise: "Squat", day: { week: { blockId: block.id } } } });
  assert.equal(await squats(), 0, "the sync takes the squat out of every week");
  assert.equal(lost.length, 1, "week 2's logged squat goes to the undo");

  const { id, dayId, order, fromId, rules } = deleted;
  const { exercise, target, tier, sets, reps, intensityType, intensity } = deleted;
  await run(() => actions.restoreRow({ id, dayId, order, fromId, rules, exercise, target, tier, sets, reps, intensityType, intensity } as never, lost));
  assert.equal(await squats(), 3, "back in every week");
  const week2 = await prisma.exerciseRow.findFirstOrThrow({ where: { exercise: "Squat", day: { week: { blockId: block.id, order: 2 } } }, include: { logs: true } });
  assert.deepEqual(week2.logs.map((l) => [l.weight, l.reps, l.done]), [[150, 5, true]], "the athlete's set is back");
  assert.equal(week2.fromId, id, "week 2 follows week 1 again");
});

test("filling forward skips a locked week and never touches logged results", async () => {
  await settings({ syncWeeks: false });
  const { rows } = await phase();
  await prisma.week.updateMany({ where: { days: { some: { rows: { some: { id: rows[1].Squat } } } } }, data: { locked: true } });
  await prisma.exerciseRow.update({ where: { id: rows[2].Squat }, data: { actualWeight: 160 } });
  await prisma.exerciseRow.update({ where: { id: rows[0].Squat }, data: { sets: 5 } });

  const filled = await run(() => actions.fillForward([rows[0].Squat], ["sets"], "later"));
  assert.ok(filled);
  assert.equal((await row(rows[1].Squat))?.sets, 3, "the locked week keeps its own");
  assert.equal((await row(rows[2].Squat))?.sets, 5, "the week after it gets the change");
  assert.equal((await row(rows[2].Squat))?.actualWeight, 160, "what the athlete logged stays");

  await run(() => actions.undoFill(filled!));
  const week3 = await prisma.exerciseRow.findFirstOrThrow({ where: { order: 0, day: { week: { order: 3, blockId: filled!.blockId } } } });
  assert.equal(week3.sets, 3, "undo puts week 3 back");
});

test("pasting a phase into another program copies the plan, not the athlete's logs", async () => {
  await settings({ syncWeeks: false });
  const { athlete, block, rows } = await phase(2);
  await prisma.setLog.create({ data: { rowId: rows[0].Squat, setIndex: 0, weight: 140, reps: 5, done: true } });
  const other = await prisma.program.create({ data: { athleteId: athlete.id, name: "Next" } });

  const id = await run(() => actions.pastePhase(block.id, other.id));
  const copy = await prisma.block.findUniqueOrThrow({ where: { id }, include: { weeks: { include: { days: { include: { rows: { include: { logs: true } } } } } } } });
  assert.equal(copy.programId, other.id);
  assert.equal(copy.weeks.length, 2);
  const copied = copy.weeks.flatMap((w) => w.days.flatMap((d) => d.rows));
  assert.deepEqual(copied.map((r) => r.exercise).sort(), ["Bench", "Bench", "Squat", "Squat"]);
  assert.equal(copied.flatMap((r) => r.logs).length, 0, "no logged sets come along");
  const week2Squat = copy.weeks.find((w) => w.order === 2)!.days[0].rows.find((r) => r.exercise === "Squat")!;
  const week1Squat = copy.weeks.find((w) => w.order === 1)!.days[0].rows.find((r) => r.exercise === "Squat")!;
  assert.equal(week2Squat.fromId, week1Squat.id, "the copy's weeks are linked among themselves");

  await run(() => actions.unpastePhase(id));
  assert.equal(await prisma.block.count({ where: { id } }), 0, "undo takes the copy away");
  assert.equal(await prisma.setLog.count({ where: { rowId: rows[0].Squat } }), 1, "the original's logs are untouched");
});

test("archiving keeps a program and everything logged on it, and opens on a live one instead", async () => {
  await settings({ syncWeeks: false });
  const { athlete, program, rows } = await phase(1);
  await prisma.setLog.create({ data: { rowId: rows[0].Squat, setIndex: 0, weight: 120, reps: 5, done: true } });
  const live = await prisma.program.create({ data: { athleteId: athlete.id, name: "Next" } });

  await run(() => actions.archiveProgram(program.id, true));
  assert.ok((await prisma.program.findUniqueOrThrow({ where: { id: program.id } })).archivedAt, "archived");
  assert.equal(await prisma.setLog.count({ where: { rowId: rows[0].Squat } }), 1, "the athlete's sets stay");

  const { getWorkspace } = await import("@/lib/queries");
  assert.equal((await getWorkspace(athlete.id)).program?.id, live.id, "a screen opened without a program skips the archived one");

  await run(() => actions.archiveProgram(program.id, false));
  assert.equal((await prisma.program.findUniqueOrThrow({ where: { id: program.id } })).archivedAt, null, "back in the lists");
});
