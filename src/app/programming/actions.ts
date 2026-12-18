"use server";

import { assertCoach } from "@/lib/role";
import { revalidatePath } from "next/cache";
import type { IntensityType, Prisma, ProgField, ProgOp, Tier } from "@prisma/client";
import { loadSettings } from "@/lib/coach-settings";
import { phaseName, t } from "@/lib/i18n";
import { snapStart, weekdayOfDay } from "@/lib/dates";
import { isRestName, templateDays, trainingDayName } from "@/lib/days";
import { prisma } from "@/lib/prisma";
import {
  ATTEMPT_PATTERN,
  ATTEMPT_ROWS,
  attemptExercise,
  LIFT_LABEL,
  maxFor,
  planned,
} from "@/lib/competition";
import { fitIntensity, maxesOf, resolveDay } from "@/lib/intensity";
import { parseProgramFile } from "@/lib/program-file";
import { advance, project, type Rule } from "@/lib/progression";

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/** These all show up on more than one screen. */
function revalidateAll() {
  revalidatePath("/programming");
  revalidatePath("/tracking");
  revalidatePath("/overview");
  revalidatePath("/athletes");
}

export type CellPatch = {
  sets?: number | null;
  reps?: number | null;
  repsMax?: number | null;
  intensityType?: IntensityType;
  intensity?: number | null;
  intensityMax?: number | null;
  coachNotes?: string | null;
  tempo?: string | null;
  restTime?: string | null;
  videoUrl?: string | null;
  duration?: number | null;
  load?: number | null;
  actualWeight?: number | null;
  performedRpe?: number | null;
  athleteNotes?: string | null;
};

/** A row is one exercise in one week, so its prescription is just its own columns. */
export async function updateCell(rowId: string, patch: CellPatch) {
  assertCoach();
  // A new kind of intensity, or a number for it, has to fit the row's: every editor ends here.
  if (patch.intensityType !== undefined || patch.intensity !== undefined) {
    const current = await prisma.exerciseRow.findUniqueOrThrow({
      where: { id: rowId },
      select: { intensityType: true, intensity: true, intensityMax: true },
    });
    patch = fitIntensity(current, patch);
  }
  await prisma.exerciseRow.update({ where: { id: rowId }, data: patch });
  // Logging what was lifted is this week's business; changing the plan is every week's.
  if (Object.keys(patch).some((k) => (PLAN_FIELDS as readonly string[]).includes(k))) await syncFromRow(rowId);
  revalidatePath("/programming");
}

export async function updateRow(
  rowId: string,
  patch: { exercise?: string; target?: string; tier?: Tier },
) {
  assertCoach();
  await prisma.exerciseRow.update({ where: { id: rowId }, data: patch });
  await syncFromRow(rowId);
  revalidatePath("/programming");
}

export async function addRow(
  dayId: string,
  init: { id?: string; exercise?: string; target?: string; tier?: Tier } = {},
) {
  assertCoach();
  const last = await prisma.exerciseRow.findFirst({
    where: { dayId },
    orderBy: { order: "desc" },
  });
  const blank = await blankRow();

  await prisma.exerciseRow.create({
    data: {
      id: init.id,
      dayId,
      order: (last?.order ?? -1) + 1,
      ...blank,
      ...definedOf(init),
      exercise: init.exercise ?? "New exercise",
    },
  });
  await syncFromDay(dayId);
  revalidatePath("/programming");
}

/** One row's whole prescription, as the grid copies and pastes it. */
export type RowTemplate = {
  tier: Tier;
  target: string;
  exercise: string;
  rules: {
    order: number;
    field: ProgField;
    op: ProgOp;
    amount: number;
    everyWeeks: number;
    startWeek: number;
    endWeek: number | null;
    enabled: boolean;
  }[];
  sets: number | null;
  reps: number | null;
  repsMax: number | null;
  intensityType: IntensityType;
  intensity: number | null;
  intensityMax: number | null;
  rampStep: number | null;
  coachNotes: string | null;
  tempo: string | null;
  restTime: string | null;
  videoUrl: string | null;
  duration: number | null;
  load: number | null;
};

/** A new row as the coach set it up in Settings: tier, target and prescription. */
async function blankRow() {
  const { newRow } = await loadSettings();
  return { ...newRow };
}

function definedOf<T extends object>(obj: T): Partial<T> {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as Partial<T>;
}

/**
 * Frees the slot right after `afterOrder`. Rows move one at a time and from the
 * bottom up, so the slot each one lands in is always free under (dayId, order).
 */
async function openSlot(
  tx: Tx,
  dayId: string,
  afterOrder: number,
) {
  const later = await tx.exerciseRow.findMany({
    where: { dayId, order: { gt: afterOrder } },
    orderBy: { order: "desc" },
    select: { id: true, order: true },
  });
  for (const row of later) {
    await tx.exerciseRow.update({ where: { id: row.id }, data: { order: row.order + 1 } });
  }
}

/** Adds a row directly below `afterOrder` rather than at the end of the day. */
export async function insertRow(
  dayId: string,
  afterOrder: number,
  init: { id?: string; exercise?: string; target?: string; tier?: Tier } = {},
) {
  assertCoach();
  const blank = await blankRow();
  await prisma.$transaction(async (tx) => {
    await openSlot(tx, dayId, afterOrder);
    await tx.exerciseRow.create({
      data: {
        id: init.id,
        dayId,
        order: afterOrder + 1,
        ...blank,
        ...definedOf(init),
        exercise: init.exercise ?? "",
      },
    });
  });
  await syncFromDay(dayId);
  revalidatePath("/programming");
}

/** Copies a row, prescription and rules included, onto the line below it. */
export async function duplicateRow(rowId: string, id?: string) {
  assertCoach();
  const row = await prisma.exerciseRow.findUniqueOrThrow({
    where: { id: rowId },
    include: { rules: { orderBy: { order: "asc" } } },
  });

  await prisma.$transaction(async (tx) => {
    await openSlot(tx, row.dayId, row.order);
    await tx.exerciseRow.create({
      data: {
        id,
        dayId: row.dayId,
        order: row.order + 1,
        tier: row.tier,
        target: row.target,
        exercise: row.exercise,
        rules: {
          create: row.rules.map((rule) => ({
            order: rule.order,
            field: rule.field,
            op: rule.op,
            amount: rule.amount,
            everyWeeks: rule.everyWeeks,
            startWeek: rule.startWeek,
            endWeek: rule.endWeek,
            enabled: rule.enabled,
          })),
        },
        sets: row.sets,
        reps: row.reps,
        repsMax: row.repsMax ?? null,
        intensityType: row.intensityType,
        intensity: row.intensity,
        intensityMax: row.intensityMax,
        rampStep: row.rampStep,
        coachNotes: row.coachNotes,
        tempo: row.tempo,
        restTime: row.restTime,
        videoUrl: row.videoUrl,
        duration: row.duration,
        load: row.load,
      },
    });
  });
  await syncFromDay(row.dayId);
  revalidatePath("/programming");
}

/** Swaps a row with its neighbour inside the day. */
export async function moveRow(rowId: string, direction: "up" | "down") {
  assertCoach();
  const row = await prisma.exerciseRow.findUniqueOrThrow({
    where: { id: rowId },
    select: { id: true, dayId: true, order: true },
  });
  const neighbour = await prisma.exerciseRow.findFirst({
    where: {
      dayId: row.dayId,
      order: direction === "up" ? { lt: row.order } : { gt: row.order },
    },
    orderBy: { order: direction === "up" ? "desc" : "asc" },
    select: { id: true, order: true },
  });
  if (!neighbour) return;

  await prisma.$transaction(async (tx) => {
    // Park the row below every real slot first: (dayId, order) is unique.
    await tx.exerciseRow.update({ where: { id: row.id }, data: { order: -1 } });
    await tx.exerciseRow.update({ where: { id: neighbour.id }, data: { order: row.order } });
    await tx.exerciseRow.update({ where: { id: row.id }, data: { order: neighbour.order } });
  });
  await syncFromDay(row.dayId);
  revalidatePath("/programming");
}

/** Where rows sit: each by its id, on its day, at its place there. */
export type Placement = { id: string; dayId: string; order: number }[];

/**
 * Moves rows to `index` among the other rows of `dayId` — from that day or others — and
 * closes the gaps they leave. The rows keep their ids, so what the athlete logged on
 * them comes along. Returns where every row of the days touched sat before, for `placeRows`.
 */
export async function moveRowsTo(rowIds: string[], dayId: string, index: number) {
  assertCoach();
  const moving = await prisma.exerciseRow.findMany({ where: { id: { in: rowIds } }, select: { dayId: true } });
  const dayIds = [...new Set([dayId, ...moving.map((r) => r.dayId)])];
  const rows = await prisma.exerciseRow.findMany({
    where: { dayId: { in: dayIds } },
    orderBy: { order: "asc" },
    select: { id: true, dayId: true, order: true },
  });
  const moved = new Set(rowIds);
  const placement: Placement = [];
  for (const day of dayIds) {
    const stay = rows.filter((r) => r.dayId === day && !moved.has(r.id)).map((r) => r.id);
    // In the order asked for, which is the order they sat in on screen.
    if (day === dayId) stay.splice(Math.max(0, Math.min(index, stay.length)), 0, ...rowIds.filter((id) => rows.some((r) => r.id === id)));
    stay.forEach((id, order) => placement.push({ id, dayId: day, order }));
  }
  const lost = await placeRows(placement);
  return { was: rows, lost };
}

/**
 * Puts rows on the days and at the places given — how `moveRowsTo` is undone, with the
 * `lost` it returned. Returns what the athlete had logged in later weeks on rows the sync
 * took out, as `deleteRow` does.
 */
export async function placeRows(placement: Placement, lost: LoggedRow[] = []) {
  assertCoach();
  const days = await prisma.day.findMany({
    where: { id: { in: [...new Set(placement.map((p) => p.dayId))] } },
    select: { id: true, weekId: true, week: { select: { blockId: true } } },
  });
  if (days.length === 0) return [];
  const blockId = days[0].week.blockId;
  const logged = await loggedRows(blockId);
  await prisma.$transaction(async (tx) => {
    // Park every row below the real slots first: (dayId, order) is unique.
    for (const [i, p] of placement.entries()) {
      await tx.exerciseRow.update({ where: { id: p.id }, data: { dayId: p.dayId, order: -1 - i } });
    }
    for (const p of placement) await tx.exerciseRow.update({ where: { id: p.id }, data: { order: p.order } });
  });
  // Weeks link row to row by day and place, so the rows that moved are joined up again.
  await relinkChain(blockId);
  for (const weekId of new Set(days.map((d) => d.weekId))) await syncWeeks(weekId);
  if (lost.length > 0) await putBackLogged(days[0].id, lost);
  revalidatePath("/programming");
  const left = new Set(
    (await prisma.exerciseRow.findMany({ where: { id: { in: logged.map((r) => r.id) } }, select: { id: true } })).map((r) => r.id),
  );
  return logged.filter((r) => !left.has(r.id));
}

/** Puts a copied prescription on a row, its progression rules included. */
async function writeTemplate(tx: Tx, rowId: string, template: RowTemplate) {
  const { rules, ...prescription } = template;
  await tx.exerciseRow.update({ where: { id: rowId }, data: prescription });
  await tx.progressionRule.deleteMany({ where: { rowId } });
  if (rules.length > 0) {
    await tx.progressionRule.createMany({ data: rules.map((rule) => ({ ...rule, rowId })) });
  }
}

/**
 * Pastes copied rows the way a spreadsheet does, as one write: `update` rows take a
 * copy where they stand, `create` rows are added at the end of `dayId` in the order
 * given, and `remove` rows go again — which is how a paste is taken back.
 */
export async function pasteRows(
  dayId: string,
  write: {
    update?: { id: string; template: RowTemplate }[];
    create?: { id: string; template: RowTemplate }[];
    remove?: string[];
  },
) {
  assertCoach();
  await prisma.$transaction(async (tx) => {
    for (const id of write.remove ?? []) await removeRow(tx, id);
    for (const { id, template } of write.update ?? []) await writeTemplate(tx, id, template);

    const create = write.create ?? [];
    if (create.length === 0) return;
    const last = await tx.exerciseRow.findFirst({
      where: { dayId },
      orderBy: { order: "desc" },
      select: { order: true },
    });
    let order = (last?.order ?? -1) + 1;
    for (const { id, template } of create) {
      const { rules, ...prescription } = template;
      await tx.exerciseRow.create({
        data: { id, dayId, order: order++, ...prescription, rules: { create: rules } },
      });
    }
  });
  await syncFromDay(dayId);
  revalidatePath("/programming");
}

/**
 * Writes the meet day: nine attempt rows, one single each, at the weights planned on the
 * meet — or, where an attempt is still blank, at what the program's 1RMs suggest. Running
 * it again replaces those rows rather than stacking a second set on top, and anything else
 * already written on that day is left where it is.
 */
export async function fillMeetDay(dayId: string, meetId: string) {
  assertCoach();
  const [day, meet] = await Promise.all([
    prisma.day.findUniqueOrThrow({
      where: { id: dayId },
      include: {
        week: { include: { block: { include: { athlete: true, weeks: true } } } },
        rows: true,
      },
    }),
    prisma.meet.findUniqueOrThrow({ where: { id: meetId }, include: { attempts: true } }),
  ]);

  const block = day.week.block;
  const start = Date.UTC(
    block.startDate.getUTCFullYear(),
    block.startDate.getUTCMonth(),
    block.startDate.getUTCDate(),
  );
  const target = Date.UTC(
    meet.date.getUTCFullYear(),
    meet.date.getUTCMonth(),
    meet.date.getUTCDate(),
  );

  // Which week of the block this day is the meet in. Anything else means the caller is
  // pointing at a day the meet does not land on.
  const offset = (target - start) / (24 * 60 * 60 * 1000) - day.index;
  const week = offset / 7 + 1;
  if (!Number.isInteger(week) || week !== day.week.order || week > block.weeks.length) {
    return { ok: false as const, error: "That day is not the meet day." };
  }

  const maxes = maxesOf(block, block.athlete);
  const keep = day.rows.filter((row) => !ATTEMPT_PATTERN.test(row.exercise));
  const base = keep.reduce((max, row) => Math.max(max, row.order), -1);
  // The attempt rows written over, whole, and what is written — for an undo.
  const removed = await prisma.exerciseRow.findMany({
    where: { id: { in: day.rows.filter((r) => !keep.includes(r)).map((r) => r.id) } },
    include: { rules: true, logs: true },
  });
  const created: string[] = [];

  await prisma.$transaction(async (tx) => {
    await tx.exerciseRow.deleteMany({
      where: { id: { in: day.rows.filter((r) => !keep.includes(r)).map((r) => r.id) } },
    });
    if (day.rest) await tx.day.update({ where: { id: dayId }, data: { rest: false } });

    for (const [i, attempt] of ATTEMPT_ROWS.entries()) {
      const planned_ = maxFor(attempt.lift, maxes);
      const weight =
        meet.attempts.find((a) => a.lift === attempt.lift && a.number === attempt.number)
          ?.weight ?? planned(planned_, attempt.number, block.athlete.unit);

      // The day belongs to the meet's week alone, so these rows are singles outright.
      const row = await tx.exerciseRow.create({
        data: {
          dayId,
          order: base + 1 + i,
          tier: "PRIMARY",
          target: LIFT_LABEL[attempt.lift],
          exercise: attemptExercise(attempt.lift, attempt.number),
          sets: 1,
          reps: 1,
          intensityType: "WEIGHT",
          intensity: weight,
        },
      });
      created.push(row.id);
    }
  });

  revalidatePath("/programming");
  return { ok: true as const, week, undo: { dayId, wasRest: day.rest, removed, created } };
}

export type MeetFillUndo = Extract<Awaited<ReturnType<typeof fillMeetDay>>, { ok: true }>["undo"];

/** Undoes `fillMeetDay`: its rows out, the ones it replaced back in, the day as it was. */
export async function unfillMeetDay({ dayId, wasRest, removed, created }: MeetFillUndo) {
  assertCoach();
  const day = await prisma.day.findUniqueOrThrow({ where: { id: dayId }, select: { week: { select: { blockId: true } } } });
  await prisma.$transaction(async (tx) => {
    await tx.exerciseRow.deleteMany({ where: { id: { in: created } } });
    await tx.exerciseRow.createMany({ data: removed.map((r) => ({ ...bare(r, "rules", "logs"), fromId: null })) });
    const rules = removed.flatMap((r) => r.rules);
    const logs = removed.flatMap((r) => r.logs);
    if (rules.length > 0) await tx.progressionRule.createMany({ data: rules });
    if (logs.length > 0) await tx.setLog.createMany({ data: logs });
    if (wasRest) await tx.day.update({ where: { id: dayId }, data: { rest: true } });
  });
  await relinkChain(day.week.blockId);
  revalidatePath("/programming");
}

/**
 * Puts a deleted row back exactly where it was, id included, so an undo can be redone
 * and the two stacks keep pointing at the same row.
 */
export async function restoreRow(
  row: RowTemplate & { id: string; dayId: string; order: number; fromId: string | null },
  /** What `deleteRow` said the athlete had logged on the rows it took, to put back. */
  lost: LoggedRow[] = [],
) {
  assertCoach();
  await prisma.$transaction(async (tx) => {
    // The slot is usually still free — deleting a row leaves the others where they are.
    const clash = await tx.exerciseRow.findFirst({
      where: { dayId: row.dayId, order: row.order },
      select: { id: true },
    });
    if (clash) await openSlot(tx, row.dayId, row.order - 1);

    const { id, dayId, order, fromId, rules, ...prescription } = row;

    // Whatever `deleteRow` joined to this row's predecessor is its successor again. A
    // row that had no predecessor leaves nothing to look it up by, so the row sitting in
    // the same place a week later, still unlinked, is the one to rejoin.
    const day = await tx.day.findUniqueOrThrow({
      where: { id: dayId },
      select: { index: true, week: { select: { blockId: true, order: true } } },
    });

    const successor = fromId
      ? await tx.exerciseRow.findFirst({ where: { fromId }, select: { id: true } })
      : await tx.exerciseRow.findFirst({
          where: {
            fromId: null,
            order,
            day: {
              index: day.index,
              week: { blockId: day.week.blockId, order: day.week.order + 1 },
            },
          },
          select: { id: true },
        });

    if (successor) {
      await tx.exerciseRow.update({ where: { id: successor.id }, data: { fromId: null } });
    }

    await tx.exerciseRow.create({
      data: { id, dayId, order, fromId, ...prescription, rules: { create: rules } },
    });

    if (successor) {
      await tx.exerciseRow.update({ where: { id: successor.id }, data: { fromId: id } });
    }
  });
  await syncFromDay(row.dayId);
  if (lost.length > 0) await putBackLogged(row.dayId, lost);
  revalidatePath("/programming");
}

/** What the athlete logged on a row, and where the row sat — a week's copies come back with new ids. */
export type LoggedRow = Awaited<ReturnType<typeof loggedRows>>[number];

/** A row the athlete put anything on: sets, a weight, an RPE or a note. */
const HAS_RESULTS = [
  { logs: { some: {} } },
  { actualWeight: { not: null } },
  { performedRpe: { not: null } },
  { athleteNotes: { not: null } },
] satisfies Prisma.ExerciseRowWhereInput[];

/** Every row of a phase that the athlete logged anything on, by its place in the phase. */
async function loggedRows(blockId: string) {
  const rows = await prisma.exerciseRow.findMany({
    where: {
      day: { week: { blockId } },
      OR: HAS_RESULTS,
    },
    select: {
      id: true,
      order: true,
      actualWeight: true,
      performedRpe: true,
      athleteNotes: true,
      logs: true,
      day: { select: { index: true, week: { select: { order: true } } } },
    },
  });
  return rows.map(({ day, ...row }) => ({ ...row, week: day.week.order, dayIndex: day.index }));
}

/** Puts logs back on whichever rows now sit where the logged ones did. */
async function putBackLogged(dayId: string, lost: LoggedRow[]) {
  const { week } = await prisma.day.findUniqueOrThrow({ where: { id: dayId }, select: { week: { select: { blockId: true } } } });
  await prisma.$transaction(async (tx) => {
    for (const { week: order, dayIndex, order: slot, logs, actualWeight, performedRpe, athleteNotes } of lost) {
      const row = await tx.exerciseRow.findFirst({
        where: { order: slot, day: { index: dayIndex, week: { blockId: week.blockId, order } } },
        select: { id: true },
      });
      if (!row) continue;
      await tx.exerciseRow.update({ where: { id: row.id }, data: { actualWeight, performedRpe, athleteNotes } });
      await tx.setLog.deleteMany({ where: { rowId: row.id } });
      if (logs.length > 0) await tx.setLog.createMany({ data: logs.map((log) => ({ ...log, rowId: row.id })) });
    }
  });
}

/**
 * Deleting an exercise from one week closes the gap it leaves: the week after it joins
 * the week before it, so a progression written once still reaches the end of the phase.
 */
export async function deleteRow(rowId: string) {
  assertCoach();
  const gone = await prisma.exerciseRow.findUnique({
    where: { id: rowId },
    select: { dayId: true, day: { select: { week: { select: { blockId: true } } } } },
  });
  if (!gone) return [];
  // The sync takes this row out of the other weeks too; what was logged on any of them
  // goes back to the undo.
  const logged = await loggedRows(gone.day.week.blockId);
  await prisma.$transaction((tx) => removeRow(tx, rowId));
  await syncFromDay(gone.dayId);
  revalidatePath("/programming");
  const left = new Set(
    (await prisma.exerciseRow.findMany({ where: { id: { in: logged.map((r) => r.id) } }, select: { id: true } })).map((r) => r.id),
  );
  return logged.filter((r) => !left.has(r.id));
}

/**
 * `deleteRow` for where there is no undo (the coach's phone). Deletes nothing, and says so,
 * when the athlete has results on the row — or, while weeks sync, on that day of a later
 * week the sync would take the row out of as well. True when the row is gone.
 */
export async function deleteUnloggedRow(rowId: string) {
  assertCoach();
  const row = await prisma.exerciseRow.findUnique({
    where: { id: rowId },
    select: { day: { select: { index: true, week: { select: { blockId: true, order: true } } } } },
  });
  if (!row) return true;
  const { syncWeeks: synced } = await loadSettings();
  const { index, week } = row.day;
  // ponytail: any later logged row on that weekday counts, not only the ones the sync would take.
  const later = { day: { index, week: { blockId: week.blockId, locked: false, order: { gt: week.order } } } };
  const logged = await prisma.exerciseRow.count({
    where: { AND: [{ OR: synced ? [{ id: rowId }, later] : [{ id: rowId }] }, { OR: HAS_RESULTS }] },
  });
  if (logged > 0) return false;
  await deleteRow(rowId);
  return true;
}

/** Deletes a row and joins the week after it to the week before, as `deleteRow` says. */
async function removeRow(tx: Tx, rowId: string) {
  const row = await tx.exerciseRow.findUnique({ where: { id: rowId }, select: { fromId: true } });
  if (!row) return;
  const next = await tx.exerciseRow.findFirst({ where: { fromId: rowId }, select: { id: true } });

  // The delete frees the link first — `fromId` is unique, so it cannot be handed on
  // while the row that holds it is still there.
  await tx.exerciseRow.delete({ where: { id: rowId } });
  if (next) {
    await tx.exerciseRow.update({ where: { id: next.id }, data: { fromId: row.fromId } });
  }
}

export async function updateDay(dayId: string, patch: { label?: string; rest?: boolean }) {
  assertCoach();
  const data = { ...patch };
  // A day that was only ever called "Rest" needs a real name once it's trained on; it
  // takes the next session number in its week.
  if (patch.rest === false && patch.label === undefined) {
    await loadSettings();
    const day = await prisma.day.findUniqueOrThrow({
      where: { id: dayId },
      include: { week: { select: { block: { select: { startDate: true } } } } },
    });
    if (isRestName(day.label)) {
      const before = await prisma.day.count({
        where: { weekId: day.weekId, rest: false, index: { lt: day.index } },
      });
      data.label = trainingDayName(before + 1, weekdayOfDay(day.week.block.startDate, day.index));
    }
  }
  await prisma.day.update({ where: { id: dayId }, data });
  await syncFromDay(dayId);
  revalidatePath("/programming");
}

/**
 * Moves a day onto another: the two trade their rows, names and rest flags, so nothing
 * on the day moved onto is lost. Running it again puts them back.
 */
export async function swapDays(aId: string, bId: string) {
  assertCoach();
  if (aId === bId) return;
  const [a, b] = await Promise.all(
    [aId, bId].map((id) =>
      prisma.day.findUniqueOrThrow({ where: { id }, include: { rows: { select: { id: true, order: true } } } }),
    ),
  );
  await prisma.$transaction(async (tx) => {
    // Park every row below the real slots first: (dayId, order) is unique.
    for (const r of a.rows) await tx.exerciseRow.update({ where: { id: r.id }, data: { order: -1 - r.order, dayId: b.id } });
    for (const r of b.rows) await tx.exerciseRow.update({ where: { id: r.id }, data: { order: -1 - r.order, dayId: a.id } });
    for (const r of [...a.rows, ...b.rows]) await tx.exerciseRow.update({ where: { id: r.id }, data: { order: r.order } });
    await tx.day.update({ where: { id: a.id }, data: { label: b.label, rest: b.rest } });
    await tx.day.update({ where: { id: b.id }, data: { label: a.label, rest: a.rest } });
  });
  await syncFromDay(a.id);
  if (a.weekId !== b.weekId) await syncFromDay(b.id);
  revalidatePath("/programming");
}

/**
 * The next week of a phase, as a copy of the one before it: same days, same exercises,
 * same prescription. Each new row points back at the row it came from, so a rule written
 * once keeps driving the weeks that follow. From there the week is the coach's to change
 * — dropping an exercise or resting a day touches that week alone.
 */
export async function addWeek(blockId: string) {
  assertCoach();
  const newest = await prisma.week.findFirst({
    where: { blockId },
    orderBy: { order: "desc" },
    include: { days: { select: { index: true, rows: { select: { id: true, order: true } } } } },
  });
  // The chain runs week to week, so the new rows hang off the newest week's rows in the
  // same slot even when their content comes from an earlier, unlocked week.
  const slot = (dayIndex: number, order: number) => `${dayIndex}:${order}`;
  const newestRows = new Map(
    (newest?.days ?? []).flatMap((d) => d.rows.map((r) => [slot(d.index, r.order), r.id])),
  );
  // A locked week is usually a one-off (deload, taper), so the copy comes from the last
  // regular week — falling back to the newest if every week is locked.
  const last =
    (await prisma.week.findFirst({
      where: { blockId, locked: false },
      orderBy: { order: "desc" },
      include: { days: { orderBy: { index: "asc" }, include: { rows: { orderBy: { order: "asc" } } } } },
    })) ??
    (await prisma.week.findFirst({
      where: { blockId },
      orderBy: { order: "desc" },
      include: { days: { orderBy: { index: "asc" }, include: { rows: { orderBy: { order: "asc" } } } } },
    }));

  const order = (newest?.order ?? 0) + 1;
  await loadSettings();
  const block = await prisma.block.findUniqueOrThrow({ where: { id: blockId }, select: { startDate: true } });
  const blankDays = templateDays(block.startDate).map((d) => ({ ...d, rows: [] }));

  await prisma.$transaction(async (tx) => {
    const week = await tx.week.create({ data: { blockId, order } });

    // A phase with no weeks yet starts from a blank one rather than a copy.
    const source = last?.days ?? blankDays;

    for (const day of source) {
      const created = await tx.day.create({
        data: { weekId: week.id, index: day.index, label: day.label, rest: day.rest },
      });

      for (const row of day.rows) {
        await tx.exerciseRow.create({
          data: {
            dayId: created.id,
            order: row.order,
            tier: row.tier,
            target: row.target,
            exercise: row.exercise,
            sets: row.sets,
            reps: row.reps,
            repsMax: row.repsMax ?? null,
            intensityType: row.intensityType,
            intensity: row.intensity,
            intensityMax: row.intensityMax,
            rampStep: row.rampStep,
            coachNotes: row.coachNotes,
            tempo: row.tempo,
            restTime: row.restTime,
            videoUrl: row.videoUrl,
            duration: row.duration,
            load: row.load,
            fromId: newestRows.get(slot(day.index, row.order)) ?? null,
          },
        });
      }
    }
  });

  if (await rulesRunThemselves()) await applyAllProgressions(blockId);
  revalidatePath("/programming");
}

/**
 * The writes that bring every chain in a phase up to date with the rules on its head —
 * or only the chains starting at `headIds`. The phase is read in one go and the chains
 * walked in memory, since a chain is only ever as long as the phase has weeks.
 */
async function progressionWrites(blockId: string, headIds?: string[]) {
  const block = await prisma.block.findUniqueOrThrow({
    where: { id: blockId },
    select: {
      squat1RM: true,
      bench1RM: true,
      dead1RM: true,
      athlete: {
        select: { unit: true, squat1RM: true, bench1RM: true, dead1RM: true, variationPct: true, variationPcts: true, rpeTable: true },
      },
      weeks: {
        select: {
          order: true,
          locked: true,
          days: { select: { rows: { include: { rules: true } } } },
        },
      },
    },
  });

  const unit = block.athlete.unit;
  // A weight rule on a row written as RPE or % starts from what week 1 works out to.
  const needsWeight = (row: { load: number | null; intensityType: IntensityType; rules: Rule[] }) =>
    row.load === null &&
    row.intensityType !== "WEIGHT" &&
    row.intensityType !== "RANGE" &&
    row.rules.some((r) => r.enabled && r.field === "LOAD");
  const startWeights = new Map<string, number | null>();
  if (block.weeks.some((w) => w.days.some((d) => d.rows.some(needsWeight)))) {
    await loadSettings();
    const maxes = maxesOf(block, block.athlete);
    for (const day of block.weeks.flatMap((w) => w.days)) {
      if (!day.rows.some(needsWeight)) continue;
      const resolved = resolveDay(day.rows, maxes);
      for (const row of day.rows) if (needsWeight(row)) startWeights.set(row.id, resolved.get(row.id)?.weight ?? null);
    }
  }
  const rows = block.weeks.flatMap((week) =>
    week.days.flatMap((day) => day.rows.map((row) => ({ ...row, week: week.order, locked: week.locked }))),
  );
  const byFrom = new Map(rows.filter((r) => r.fromId !== null).map((r) => [r.fromId!, r]));
  const heads = headIds
    ? rows.filter((r) => headIds.includes(r.id))
    : rows.filter((r) => r.rules.length > 0);

  const writes = [];
  for (const head of heads) {
    if (head.rules.length === 0) continue;
    // Everything the head says about *how* the set is written — the intensity type and
    // the ramp step — travels with the projected numbers. Without it a later week keeps
    // its own ramp (usually none), and an RPE projected into a week still typed as a
    // weight is read as kilos.
    const shape = { intensityType: head.intensityType, rampStep: head.rampStep };
    const seen = new Set([head.id]);

    for (let next = byFrom.get(head.id); next && !seen.has(next.id); next = byFrom.get(next.id)) {
      seen.add(next.id);
      // A locked week keeps whatever's in it — skip the write, but keep walking the
      // chain so weeks after it still project from the head as if it weren't there.
      if (next.locked) continue;
      // Rules count weeks from the head's own week, so a chain starting in week 2 still
      // fires on its second link.
      const base = startWeights.has(head.id) ? { ...head, load: startWeights.get(head.id) ?? null } : head;
      const data = { ...shape, ...project(base, head.rules, next.week - head.week + 1, unit) };
      // A week already holding what the rules say needs no write.
      const row = next as unknown as Record<string, unknown>;
      if (Object.entries(data).every(([k, v]) => row[k] === v)) continue;
      writes.push(prisma.exerciseRow.update({ where: { id: next.id }, data }));
    }
  }
  return writes;
}

/** Rewrites the weeks after this row from its rules. The row itself is the source. */
export async function applyProgression(rowId: string) {
  assertCoach();
  const row = await prisma.exerciseRow.findUnique({
    where: { id: rowId },
    select: { day: { select: { week: { select: { blockId: true } } } } },
  });
  if (!row) return;
  const writes = await progressionWrites(row.day.week.blockId, [rowId]);
  if (writes.length > 0) await prisma.$transaction(writes);
  revalidatePath("/programming");
}

/**
 * Whether rules rewrite later weeks on their own after a change. Off, the coach fills
 * weeks forward by hand (`fillForward`, `fillWeekForward`) and nothing moves otherwise.
 */
async function rulesRunThemselves() {
  return (await loadSettings()).autoRules;
}

/**
 * After a rule is added, changed or removed: the weeks after it follow when rules run
 * themselves, and the grid shows the rule either way — it reads rules from the page.
 */
async function ruleChanged(rowId: string) {
  if (await rulesRunThemselves()) await applyProgression(rowId);
  else revalidatePath("/programming");
}

export async function applyAllProgressions(blockId: string) {
  assertCoach();
  // Only chain heads carry rules; a row copied into a later week inherits by its link.
  const writes = await progressionWrites(blockId);
  if (writes.length > 0) await prisma.$transaction(writes);
  revalidatePath("/programming");
}

export async function addRule(rowId: string, rule: Omit<Rule, "id" | "order" | "enabled">) {
  assertCoach();
  const last = await prisma.progressionRule.findFirst({
    where: { rowId },
    orderBy: { order: "desc" },
  });

  const created = await prisma.progressionRule.create({
    data: { rowId, order: (last?.order ?? -1) + 1, ...rule },
  });
  await ruleChanged(rowId);
  return created.id;
}

/** Puts a deleted rule back as it was, id and place included. */
export async function restoreRule(rule: Rule & { rowId: string; order: number }) {
  assertCoach();
  await prisma.progressionRule.create({ data: rule });
  await ruleChanged(rule.rowId);
}

export async function updateRule(
  ruleId: string,
  patch: Partial<Pick<Rule, "amount" | "everyWeeks" | "startWeek" | "endWeek" | "enabled" | "field" | "op">>,
) {
  assertCoach();
  const rule = await prisma.progressionRule.update({ where: { id: ruleId }, data: patch });
  await ruleChanged(rule.rowId);
}

export async function deleteRule(ruleId: string) {
  assertCoach();
  const rule = await prisma.progressionRule.delete({ where: { id: ruleId } });
  await ruleChanged(rule.rowId);
  return rule;
}

/** A phase's weeks, each starting as the same set of days. */
function weeksOf(count: number, days: { index: number; label: string; rest: boolean }[]) {
  return {
    create: Array.from({ length: count }, (_, i) => ({
      order: i + 1,
      days: { create: days },
    })),
  };
}

async function athleteMaxes(athleteId: string) {
  return prisma.athlete.findUniqueOrThrow({
    where: { id: athleteId },
    select: { squat1RM: true, bench1RM: true, dead1RM: true },
  });
}

type Maxes = { squat1RM: number | null; bench1RM: number | null; dead1RM: number | null };

/**
 * A program is a name; it is created with its phases already in it, one after the other
 * from the start date. Every phase starts from the same maxes and then keeps its own copy.
 * A week a meet lands in comes locked, so progression never writes over the taper.
 */
export async function createProgram(input: {
  athleteId: string;
  name: string;
  startDate: string;
  phases: { phase: string; weeks: number }[];
  /** Left out, the athlete's current maxes. */
  maxes?: Maxes;
}) {
  assertCoach();
  await loadSettings();
  const max = (v: number | null) => (v !== null && Number.isFinite(v) && v > 0 ? v : null);
  const maxes = input.maxes
    ? { squat1RM: max(input.maxes.squat1RM), bench1RM: max(input.maxes.bench1RM), dead1RM: max(input.maxes.dead1RM) }
    : await athleteMaxes(input.athleteId);
  const meets = await prisma.meet.findMany({ where: { athleteId: input.athleteId }, select: { date: true } });
  const DAY = 24 * 60 * 60 * 1000;
  let start = new Date(snapStart(input.startDate)).getTime();

  const phases = (input.phases.length ? input.phases : [{ phase: "", weeks: 0 }]).map((p, order) => {
    const weeks = Math.min(52, Math.max(1, Math.round(p.weeks) || 1));
    const startDate = new Date(start);
    const days = templateDays(startDate);
    const from = start;
    start += weeks * 7 * DAY;
    return {
      athleteId: input.athleteId,
      order,
      phase: p.phase.trim() || phaseName(order),
      startDate,
      ...maxes,
      weeks: {
        create: Array.from({ length: weeks }, (_, i) => ({
          order: i + 1,
          locked: meets.some((m) => {
            const at = m.date.getTime() - (from + i * 7 * DAY);
            return at >= 0 && at < 7 * DAY;
          }),
          days: { create: days },
        })),
      },
    };
  });

  const program = await prisma.program.create({
    data: {
      athleteId: input.athleteId,
      name: input.name.trim() || "New program",
      phases: { create: phases },
    },
    include: { phases: { orderBy: { order: "asc" } } },
  });

  revalidateAll();
  return { programId: program.id, phaseId: program.phases[0].id };
}

/**
 * The next phase of a program. It starts the day after the one before it ends and takes
 * the athlete's current maxes — which is the point of phases having their own: the block
 * already written keeps the numbers it was written against.
 */
export async function addPhase(programId: string, input: { phase?: string; weeks?: number } = {}) {
  assertCoach();
  const program = await prisma.program.findUniqueOrThrow({
    where: { id: programId },
    include: { phases: { orderBy: { order: "asc" }, include: { weeks: true } } },
  });

  const last = program.phases[program.phases.length - 1];
  const start = last
    ? new Date(last.startDate.getTime() + last.weeks.length * 7 * 24 * 60 * 60 * 1000)
    : new Date();

  const settings = await loadSettings();
  const maxes = await athleteMaxes(program.athleteId);
  // The eating carries on from the phase before until the coach changes it.
  const targets = last
    ? { kcalTarget: last.kcalTarget, proteinTarget: last.proteinTarget, carbsTarget: last.carbsTarget, fatTarget: last.fatTarget }
    : {};
  const weeks = Math.min(52, Math.max(1, Math.round(input.weeks ?? settings.phaseWeeks)));
  const nth = program.phases.length;

  const phase = await prisma.block.create({
    data: {
      athleteId: program.athleteId,
      programId,
      order: (last?.order ?? -1) + 1,
      phase: input.phase?.trim() || phaseName(nth),
      startDate: start,
      ...maxes,
      ...targets,
      weeks: weeksOf(weeks, templateDays(start)),
    },
  });

  revalidateAll();
  return phase.id;
}

export async function updateProgram(programId: string, patch: { name?: string }) {
  assertCoach();
  await prisma.program.update({
    where: { id: programId },
    data: patch.name === undefined ? {} : { name: patch.name.trim() || "Untitled program" },
  });
  revalidateAll();
}

/**
 * Archives a program, or brings it back: out of the program lists, nothing deleted. Its
 * sessions and logs stay in Tracking and the athlete's history, its days on the calendar.
 */
export async function archiveProgram(programId: string, archived: boolean) {
  assertCoach();
  await prisma.program.update({ where: { id: programId }, data: { archivedAt: archived ? new Date() : null } });
  revalidateAll();
}

/**
 * Deletes a program with its phases, for good: only offered for an archived one. Returns all
 * of it, logged sets included, for the undo.
 */
export async function deleteProgram(programId: string) {
  assertCoach();
  const snapshot = await prisma.program.findUnique({
    where: { id: programId },
    include: { phases: { include: { weeks: { include: WEEK_TREE } } } },
  });
  if (!snapshot) return null;
  await prisma.program.delete({ where: { id: programId } });
  revalidateAll();
  return snapshot;
}

export type ProgramSnapshot = NonNullable<Awaited<ReturnType<typeof deleteProgram>>>;

/** Undoes `deleteProgram`: the program and every phase back under their own ids. */
export async function restoreProgram({ phases, ...program }: ProgramSnapshot) {
  assertCoach();
  await prisma.$transaction(async (tx) => {
    await tx.program.create({ data: program });
    for (const { weeks, ...block } of phases) {
      await tx.block.create({ data: block });
      await recreateWeeks(tx, weeks);
    }
  });
  for (const block of phases) await relinkChain(block.id);
  revalidateAll();
}

/** How many sessions of a program the athlete logged anything on — what a delete would take. */
export async function loggedSessions(programId: string) {
  assertCoach();
  return prisma.day.count({ where: { week: { block: { programId } }, rows: { some: { OR: HAS_RESULTS } } } });
}

/** A phase's own settings: what it is called and when it runs. */
export async function updateBlock(blockId: string, patch: { phase?: string; startDate?: string }) {
  assertCoach();
  const { startDate, phase } = patch;
  await loadSettings();
  await prisma.block.update({
    where: { id: blockId },
    data: {
      ...(phase !== undefined ? { phase: phase.trim() || "Phase" } : {}),
      ...(startDate ? { startDate: new Date(snapStart(startDate)) } : {}),
    },
  });
  revalidateAll();
}

/**
 * Reads a `.topset.json` file into a new program for this athlete, phases and all. The file
 * is parsed and checked by `parseProgramFile` first — it came from outside, so nothing in
 * it is taken on trust — and it only ever creates, never touches an existing program.
 */
export async function importProgram(
  athleteId: string,
  contents: string,
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  assertCoach();
  // Returned rather than thrown: a thrown message is redacted in production, and the
  // whole point of the check is telling the coach what is wrong with their file.
  let file;
  try {
    file = parseProgramFile(contents);
  } catch (cause) {
    return { ok: false, error: cause instanceof Error ? cause.message : "Unreadable file." };
  }
  if (file.phases.length === 0) return { ok: false, error: "That file has no phases in it." };

  // Every week comes with its own days and rows, and keeps its lock.
  const program = await prisma.program.create({
    data: {
      athleteId,
      name: file.name.trim() || "Imported program",
      phases: {
        create: file.phases.map((phase, order) => ({
          athleteId,
          order,
          phase: phase.phase,
          startDate: new Date(phase.startDate),
          squat1RM: phase.squat1RM,
          bench1RM: phase.bench1RM,
          dead1RM: phase.dead1RM,
          weeks: {
            create: phase.weeks.map((week) => ({
              order: week.week,
              locked: week.locked,
              days: {
                create: week.days.map((day) => ({
                  index: day.index,
                  label: day.label,
                  rest: day.rest,
                  rows: {
                    create: day.rows.map(({ rules, ...row }) => ({
                      ...row,
                      rules: rules.length > 0 ? { create: rules } : undefined,
                    })),
                  },
                })),
              },
            })),
          },
        })),
      },
    },
    include: { phases: { orderBy: { order: "asc" } } },
  });

  // Nested creates cannot point rows at each other, so the chain is linked afterwards.
  for (const phase of program.phases) await relinkChain(phase.id);

  revalidateAll();
  return { ok: true, id: program.phases[0].id };
}

/**
 * Re-points every row at the matching row in the week before it, matching on the day and
 * the position in it. Used wherever weeks are built or renumbered in bulk.
 */
async function relinkChain(blockId: string) {
  const weeks = await prisma.week.findMany({
    where: { blockId },
    orderBy: { order: "asc" },
    include: { days: { include: { rows: true } } },
  });

  const slot = (dayIndex: number, order: number) => `${dayIndex}:${order}`;

  const changes = weeks.slice(1).flatMap((week, i) => {
    const before = new Map(
      weeks[i].days.flatMap((d) => d.rows.map((r) => [slot(d.index, r.order), r.id])),
    );
    return week.days.flatMap((day) =>
      day.rows
        .map((row) => ({ id: row.id, was: row.fromId, fromId: before.get(slot(day.index, row.order)) ?? null }))
        .filter((c) => c.was !== c.fromId),
    );
  });
  if (changes.length === 0) return;

  // fromId is unique, so every changed link is let go before any is set. One transaction
  // rather than one commit per row: an imported program can have hundreds of them.
  await prisma.$transaction([
    ...changes
      .filter((c) => c.was !== null)
      .map((c) => prisma.exerciseRow.update({ where: { id: c.id }, data: { fromId: null } })),
    ...changes
      .filter((c) => c.fromId !== null)
      .map((c) => prisma.exerciseRow.update({ where: { id: c.id }, data: { fromId: c.fromId } })),
  ]);
}

/** Deletes one phase. The program stays, even when that was its last phase. */
/** Deletes a phase, and returns all of it — weeks, rows, rules, logged sets — so it can be undone. */
export async function deleteBlock(blockId: string) {
  assertCoach();
  const snapshot = await prisma.block.findUnique({ where: { id: blockId }, include: { weeks: { include: WEEK_TREE } } });
  if (!snapshot) return null;
  await prisma.block.delete({ where: { id: blockId } });
  revalidateAll();
  return snapshot;
}

export type BlockSnapshot = NonNullable<Awaited<ReturnType<typeof deleteBlock>>>;

/** Undoes `deleteBlock`: the phase back in its program under its own ids. */
export async function restoreBlock({ weeks, ...block }: BlockSnapshot) {
  assertCoach();
  await prisma.$transaction(async (tx) => {
    await tx.block.create({ data: block });
    await recreateWeeks(tx, weeks);
  });
  await relinkChain(block.id);
  revalidateAll();
}

/** A record without the relations nested in it, for writing back with createMany. */
function bare<T extends object, K extends keyof T>(record: T, ...keys: K[]): Omit<T, K> {
  const out = { ...record };
  for (const key of keys) delete out[key];
  return out;
}

/** A week with everything under it, logged sets included — what an undo needs to put it back. */
const WEEK_TREE = { days: { include: { rows: { include: { rules: true, logs: true } } } } } as const;

/** Writes back weeks as a delete found them, under their own ids; relinkChain rejoins the chain after. */
async function recreateWeeks(tx: Tx, weeks: WeekSnapshot["week"][]) {
  const days = weeks.flatMap((w) => w.days);
  const rows = days.flatMap((d) => d.rows);
  await tx.week.createMany({ data: weeks.map((w) => bare(w, "days")) });
  await tx.day.createMany({ data: days.map((d) => bare(d, "rows")) });
  await tx.exerciseRow.createMany({ data: rows.map((r) => ({ ...bare(r, "rules", "logs"), fromId: null })) });
  const rules = rows.flatMap((r) => r.rules);
  const logs = rows.flatMap((r) => r.logs);
  if (rules.length > 0) await tx.progressionRule.createMany({ data: rules });
  if (logs.length > 0) await tx.setLog.createMany({ data: logs });
}

/** Everything `deleteWeek` takes away, for `restoreWeek` to put back as it was. */
export type WeekSnapshot = NonNullable<Awaited<ReturnType<typeof deleteWeek>>>;

/**
 * Drops a week and slides every later week down, keeping week numbers contiguous.
 * Returns what it removed — the week whole, logged sets included, and the rule weeks it
 * shifted — so the delete can be undone.
 */
export async function deleteWeek(blockId: string, week: number) {
  assertCoach();
  const weeks = await prisma.week.findMany({
    where: { blockId },
    orderBy: { order: "asc" },
    include: { days: { select: { rows: { select: { id: true } } } } },
  });
  if (weeks.length <= 1) return null;

  const doomed = weeks.find((w) => w.order === week);
  if (!doomed) return null;

  const rowIds = weeks.flatMap((w) => w.days.flatMap((d) => d.rows.map((r) => r.id)));
  const snapshot = {
    week: await prisma.week.findUniqueOrThrow({ where: { id: doomed.id }, include: WEEK_TREE }),
    rules: await prisma.progressionRule.findMany({
      where: { rowId: { in: rowIds } },
      select: { id: true, startWeek: true, endWeek: true },
    }),
  };

  await prisma.$transaction(async (tx) => {
    // Its days and rows go with it, and the rows that pointed at them are unlinked by
    // the schema; relinkChain below joins the two sides back up.
    await tx.week.delete({ where: { id: doomed.id } });

    // Park them out of the way first: (blockId, order) is unique.
    for (const later of weeks.filter((w) => w.order > week)) {
      await tx.week.update({ where: { id: later.id }, data: { order: -later.order } });
    }
    for (const later of weeks.filter((w) => w.order > week)) {
      await tx.week.update({ where: { id: later.id }, data: { order: later.order - 1 } });
    }

    await tx.progressionRule.updateMany({
      where: { rowId: { in: rowIds }, startWeek: { gt: week } },
      data: { startWeek: { decrement: 1 } },
    });
    await tx.progressionRule.updateMany({
      where: { rowId: { in: rowIds }, endWeek: { gt: week } },
      data: { endWeek: { decrement: 1 } },
    });
    await tx.progressionRule.updateMany({
      where: { rowId: { in: rowIds }, startWeek: { lt: 2 } },
      data: { startWeek: 2 },
    });
  });

  await relinkChain(blockId);
  revalidatePath("/programming");
  return snapshot;
}

/** Undoes `deleteWeek`: the week back in its place under its own ids, so links to its rows hold. */
export async function restoreWeek(blockId: string, { week, rules }: WeekSnapshot) {
  assertCoach();
  const later = await prisma.week.findMany({
    where: { blockId, order: { gte: week.order } },
    select: { id: true, order: true },
  });

  await prisma.$transaction(async (tx) => {
    // Park them out of the way first: (blockId, order) is unique.
    for (const w of later) await tx.week.update({ where: { id: w.id }, data: { order: -w.order } });
    for (const w of later) await tx.week.update({ where: { id: w.id }, data: { order: w.order + 1 } });

    await recreateWeeks(tx, [week]);

    // The rule weeks the delete shifted, as they were.
    for (const rule of rules) {
      await tx.progressionRule.updateMany({
        where: { id: rule.id },
        data: { startWeek: rule.startWeek, endWeek: rule.endWeek },
      });
    }
  });

  await relinkChain(blockId);
  revalidatePath("/programming");
}

type PlanField = (typeof PLAN_FIELDS)[number];

/** What a fill changed: the weeks it wrote into, as they were before, so it can be undone. */
export type FillResult = {
  blockId: string;
  snapshot: WeekSnapshot["week"][];
  /** Rows written, counted once per week. */
  filled: number;
  /** Locked weeks the fill went past without touching. */
  skipped: number;
};

/**
 * Fills rows of one week forward by hand: into the week after it, or into every later
 * week. Fields a rule drives step on from this week's own value (`advance`), so an edit
 * made here travels on; every other field picked is copied. A slot with no row gets one.
 * Locked weeks and meet attempts are left alone, and logged results are never touched.
 */
export async function fillForward(
  rowIds: string[],
  fields: PlanField[] | null,
  scope: "next" | "later",
): Promise<FillResult | null> {
  assertCoach();
  if (rowIds.length === 0) return null;
  const first = await prisma.exerciseRow.findUnique({ where: { id: rowIds[0] }, select: { day: { select: { weekId: true } } } });
  if (!first) return null;
  return fillFrom(first.day.weekId, new Set(rowIds), fields ?? [...PLAN_FIELDS], scope);
}

/**
 * The whole week into every later week: its days and rows, everything written on them,
 * rows the source no longer has dropped — what "Carry edits into later weeks" does on its
 * own, on a click instead. Rule-driven fields step on from this week.
 */
export async function fillWeekForward(weekId: string): Promise<FillResult | null> {
  assertCoach();
  return fillFrom(weekId, null, [...PLAN_FIELDS], "later");
}

/** Undoes a fill: the weeks it wrote into go back as they were, rows it made gone. */
export async function undoFill({ blockId, snapshot }: Pick<FillResult, "blockId" | "snapshot">) {
  assertCoach();
  if (snapshot.length === 0) return;
  await prisma.$transaction(async (tx) => {
    await tx.week.deleteMany({ where: { id: { in: snapshot.map((w) => w.id) } } });
    await recreateWeeks(tx, snapshot);
  });
  await relinkChain(blockId);
  revalidatePath("/programming");
}

/** `only` null is the whole week, structure included. */
async function fillFrom(
  weekId: string,
  only: Set<string> | null,
  fields: PlanField[],
  scope: "next" | "later",
): Promise<FillResult | null> {
  const source = await prisma.week.findUnique({
    where: { id: weekId },
    include: {
      block: { select: { athlete: { select: { unit: true } } } },
      days: { include: { rows: { orderBy: { order: "asc" } } } },
    },
  });
  if (!source) return null;
  const whole = only === null;
  const later = await prisma.week.findMany({
    where: { blockId: source.blockId, order: { gt: source.order } },
    orderBy: { order: "asc" },
    include: { days: { include: { rows: true } } },
  });
  const reach = scope === "next" ? later.filter((w) => w.order === source.order + 1) : later;
  const open = reach.filter((w) => !w.locked);
  const result: FillResult = { blockId: source.blockId, snapshot: [], filled: 0, skipped: reach.length - open.length };
  if (open.length === 0) return result;
  result.snapshot = await prisma.week.findMany({ where: { id: { in: open.map((w) => w.id) } }, include: WEEK_TREE });

  // A row's rules sit on the nearest row up its chain that carries any; weeks count from there.
  const chain = await prisma.exerciseRow.findMany({
    where: { day: { week: { blockId: source.blockId } } },
    select: { id: true, fromId: true, rules: true, day: { select: { week: { select: { order: true } } } } },
  });
  const byId = new Map(chain.map((r) => [r.id, r]));
  const rulesOf = (rowId: string) => {
    const seen = new Set<string>();
    for (let r = byId.get(rowId); r && !seen.has(r.id); r = r.fromId ? byId.get(r.fromId) : undefined) {
      seen.add(r.id);
      if (r.rules.length > 0) return { rules: r.rules, head: r.day.week.order };
    }
    return { rules: [], head: source.order };
  };

  const unit = source.block.athlete.unit;
  const isAttempt = (exercise: string) => ATTEMPT_PATTERN.test(exercise);

  await prisma.$transaction(async (tx) => {
    for (const week of open) {
      for (const sDay of source.days) {
        const sources = sDay.rows.filter((r) => !isAttempt(r.exercise) && (whole || only.has(r.id)));
        if (sources.length === 0 && !whole) continue;

        let tDay = week.days.find((d) => d.index === sDay.index);
        if (!tDay) {
          const made = await tx.day.create({ data: { weekId: week.id, index: sDay.index, label: sDay.label, rest: sDay.rest } });
          tDay = { ...made, rows: [] };
        } else if (whole && (tDay.label !== sDay.label || tDay.rest !== sDay.rest)) {
          await tx.day.update({ where: { id: tDay.id }, data: { label: sDay.label, rest: sDay.rest } });
        }

        if (whole) {
          // Rows the source no longer has go, so their slots are free.
          const keep = new Set(sources.map((r) => r.order));
          for (const r of tDay.rows) {
            if (!keep.has(r.order) && !isAttempt(r.exercise)) await tx.exerciseRow.delete({ where: { id: r.id } });
          }
        }

        for (const s of sources) {
          const target = tDay.rows.find((r) => r.order === s.order);
          if (target && isAttempt(target.exercise)) continue;
          const { rules, head } = rulesOf(s.id);
          const moved: Record<string, unknown> = advance(s, rules, source.order - head + 1, week.order - head + 1, unit);
          const data: Record<string, unknown> = {};
          for (const f of fields) {
            const value = f in moved ? moved[f] : s[f];
            if (!target || target[f] !== value) data[f] = value;
          }
          if (target) {
            if (Object.keys(data).length > 0) await tx.exerciseRow.update({ where: { id: target.id }, data });
          } else {
            const base = Object.fromEntries(PLAN_FIELDS.map((f) => [f, s[f]]));
            await tx.exerciseRow.create({
              data: { ...base, ...data, dayId: tDay.id, order: s.order } as Parameters<typeof tx.exerciseRow.create>[0]["data"],
            });
          }
          result.filled++;
        }
      }
    }
  });

  await relinkChain(source.blockId);
  revalidatePath("/programming");
  return result;
}

/**
 * Locks or unlocks a week. A locked week is left alone by progression rules. Unlocking
 * it re-applies progressions, so it catches back up with whatever it missed.
 */
export async function setWeekLock(weekId: string, locked: boolean) {
  assertCoach();
  const week = await prisma.week.update({ where: { id: weekId }, data: { locked } });
  if (!locked && (await rulesRunThemselves())) await applyAllProgressions(week.blockId);
  revalidatePath("/programming");
}

export async function updateAthlete(
  athleteId: string,
  patch: { squat1RM?: number | null; bench1RM?: number | null; dead1RM?: number | null },
) {
  assertCoach();
  await prisma.athlete.update({ where: { id: athleteId }, data: patch });
  revalidatePath("/programming");
  revalidatePath("/athletes");
  revalidatePath("/overview");
}

/**
 * The maxes one program is written against. Editing them rewrites that program's target
 * weights and nothing else — the athlete's own 1RMs, and every other block, stay put.
 */
/**
 * Starts a phase the day the one before it ends, closing a break or undoing an overlap.
 * Every later phase moves by the same amount, so the spacing after it is kept.
 */
export async function closePhaseGap(phaseId: string) {
  assertCoach();
  const phase = await prisma.block.findUniqueOrThrow({ where: { id: phaseId } });
  const phases = await prisma.block.findMany({
    where: { programId: phase.programId },
    orderBy: { order: "asc" },
    include: { _count: { select: { weeks: true } } },
  });

  const i = phases.findIndex((p) => p.id === phaseId);
  const prev = phases[i - 1];
  if (!prev) return [];

  const end = prev.startDate.getTime() + prev._count.weeks * 7 * 24 * 60 * 60 * 1000;
  const shift = end - phase.startDate.getTime();
  if (shift === 0) return [];
  // Where the moved phases started, for an undo.
  const before = phases.slice(i).map((p) => ({ id: p.id, startDate: p.startDate }));

  await prisma.$transaction(
    phases.slice(i).map((p) =>
      prisma.block.update({
        where: { id: p.id },
        data: { startDate: new Date(p.startDate.getTime() + shift) },
      }),
    ),
  );
  revalidateAll();
  return before;
}

/** Puts phases back on the start dates they had — the undo of `closePhaseGap`. */
export async function setPhaseStarts(starts: { id: string; startDate: Date }[]) {
  assertCoach();
  await prisma.$transaction(
    starts.map((p) => prisma.block.update({ where: { id: p.id }, data: { startDate: p.startDate } })),
  );
  revalidateAll();
}

export type PhaseTargets = { kcalTarget?: number | null; proteinTarget?: number | null; carbsTarget?: number | null; fatTarget?: number | null };

/** A phase's macro targets, per day; null clears one. */
export async function updateBlockTargets(blockId: string, patch: PhaseTargets) {
  assertCoach();
  const clean = (v: number | null | undefined, max: number) =>
    v === undefined ? undefined : v === null || !Number.isFinite(v) || v <= 0 || v > max ? null : Math.round(v);
  await prisma.block.update({
    where: { id: blockId },
    data: {
      kcalTarget: clean(patch.kcalTarget, 20000),
      proteinTarget: clean(patch.proteinTarget, 2000),
      carbsTarget: clean(patch.carbsTarget, 2000),
      fatTarget: clean(patch.fatTarget, 2000),
    },
  });
  revalidatePath("/programming");
  revalidatePath("/tracking");
}

export async function updateBlockMaxes(
  blockId: string,
  patch: { squat1RM?: number | null; bench1RM?: number | null; dead1RM?: number | null },
) {
  assertCoach();
  await prisma.block.update({ where: { id: blockId }, data: patch });
  revalidatePath("/programming");
  revalidatePath("/tracking");
}

const DAY = 24 * 60 * 60 * 1000;

const PHASE_TREE = {
  weeks: {
    orderBy: { order: "asc" as const },
    include: {
      days: {
        orderBy: { index: "asc" as const },
        include: { rows: { orderBy: { order: "asc" as const }, include: { rules: { orderBy: { order: "asc" as const } } } } },
      },
    },
  },
};

/**
 * Pastes a copy of a phase into a program — the same program or any other athlete's —
 * right after `afterPhaseId`, or at the end. It starts the day the phase before it ends,
 * and the phases after it move back by its length so nothing overlaps. Pasted for the
 * same athlete it keeps the maxes it was written against; for another athlete it takes
 * theirs. Rows stay chained week to week, so progressions carry on working.
 */
export async function pastePhase(sourcePhaseId: string, targetProgramId: string, afterPhaseId?: string) {
  assertCoach();
  await loadSettings();
  const source = await prisma.block.findUniqueOrThrow({ where: { id: sourcePhaseId }, include: PHASE_TREE });
  const program = await prisma.program.findUniqueOrThrow({
    where: { id: targetProgramId },
    include: { athlete: true, phases: { orderBy: { order: "asc" }, include: { _count: { select: { weeks: true } } } } },
  });

  const phases = program.phases;
  const at = afterPhaseId ? phases.findIndex((p) => p.id === afterPhaseId) + 1 : phases.length;
  const before = phases[at - 1];
  const start = before
    ? new Date(before.startDate.getTime() + before._count.weeks * 7 * DAY)
    : new Date(snapStart(new Date().toISOString()));
  const length = source.weeks.length * 7 * DAY;
  const sameAthlete = source.athleteId === program.athleteId;
  const maxes = sameAthlete
    ? { squat1RM: source.squat1RM, bench1RM: source.bench1RM, dead1RM: source.dead1RM }
    : { squat1RM: program.athlete.squat1RM, bench1RM: program.athlete.bench1RM, dead1RM: program.athlete.dead1RM };
  const name =
    source.programId === targetProgramId ? t("{name} (copy)", { name: source.phase }) : source.phase;

  const id = await prisma.$transaction(async (tx) => {
    // Everything from the paste point on moves one place and one phase-length later.
    for (const later of phases.slice(at).reverse()) {
      await tx.block.update({
        where: { id: later.id },
        data: { order: later.order + 1, startDate: new Date(later.startDate.getTime() + length) },
      });
    }
    const phase = await tx.block.create({
      data: {
        athleteId: program.athleteId,
        programId: targetProgramId,
        order: before ? before.order + 1 : 0,
        phase: name,
        startDate: start,
        ...maxes,
        // Targets are about the athlete's body, so another athlete starts without them.
        ...(sameAthlete
          ? { kcalTarget: source.kcalTarget, proteinTarget: source.proteinTarget, carbsTarget: source.carbsTarget, fatTarget: source.fatTarget }
          : {}),
      },
    });
    let previous = new Map<string, string>();
    for (const week of source.weeks) {
      previous = await copyWeekInto(tx, week, phase.id, week.order, previous, true);
    }
    return phase.id;
  });

  revalidateAll();
  return id;
}

type WeekTree = Awaited<ReturnType<typeof loadWeek>>;

function loadWeek(weekId: string) {
  return prisma.week.findUniqueOrThrow({ where: { id: weekId }, include: PHASE_TREE.weeks.include });
}

/**
 * Writes a copy of `week` into `blockId` as week `order`. Each row hangs off the row in
 * the same slot of `previous` (day index : row order → row id), and the map of the new
 * rows is returned for the week after it.
 */
async function copyWeekInto(
  tx: Tx,
  week: WeekTree,
  blockId: string,
  order: number,
  previous: Map<string, string>,
  withRules: boolean,
) {
  const created = await tx.week.create({ data: { blockId, order, locked: week.locked } });
  const next = new Map<string, string>();
  for (const day of week.days) {
    const newDay = await tx.day.create({
      data: { weekId: created.id, index: day.index, label: day.label, rest: day.rest },
    });
    for (const row of day.rows) {
      const slot = `${day.index}:${row.order}`;
      const made = await tx.exerciseRow.create({
        data: {
          dayId: newDay.id,
          order: row.order,
          tier: row.tier,
          target: row.target,
          exercise: row.exercise,
          sets: row.sets,
          reps: row.reps,
          repsMax: row.repsMax ?? null,
          intensityType: row.intensityType,
          intensity: row.intensity,
          intensityMax: row.intensityMax,
          rampStep: row.rampStep,
          coachNotes: row.coachNotes,
          tempo: row.tempo,
          restTime: row.restTime,
          videoUrl: row.videoUrl,
          duration: row.duration,
          load: row.load,
          fromId: previous.get(slot) ?? null,
          rules:
            withRules && row.rules.length > 0
              ? {
                  create: row.rules.map((r) => ({
                    order: r.order,
                    field: r.field,
                    op: r.op,
                    amount: r.amount,
                    everyWeeks: r.everyWeeks,
                    startWeek: r.startWeek,
                    endWeek: r.endWeek,
                    enabled: r.enabled,
                  })),
                }
              : undefined,
        },
      });
      next.set(slot, made.id);
    }
  }
  return next;
}

/**
 * Pastes a copy of a week into a phase right after week `afterOrder` (or at the end),
 * moving the weeks behind it up by one. Its rows join the chain between the weeks
 * either side, like a week added with "+ add week". Rules stay with the rows they were
 * written on, as they do for an added week.
 */
export async function pasteWeek(sourceWeekId: string, targetBlockId: string, afterOrder?: number) {
  assertCoach();
  const source = await loadWeek(sourceWeekId);
  const weeks = await prisma.week.findMany({
    where: { blockId: targetBlockId },
    orderBy: { order: "asc" },
    include: { days: { select: { index: true, rows: { select: { id: true, order: true } } } } },
  });
  const at = afterOrder ?? weeks.length;
  const slots = (w: (typeof weeks)[number] | undefined) =>
    new Map<string, string>((w?.days ?? []).flatMap((d) => d.rows.map((r) => [`${d.index}:${r.order}`, r.id] as [string, string])));
  const before = slots(weeks.find((w) => w.order === at));
  const after = weeks.find((w) => w.order === at + 1);

  await prisma.$transaction(async (tx) => {
    // The week behind the gap lets go of its links first: fromId is unique.
    const afterRows = after ? after.days.flatMap((d) => d.rows.map((r) => ({ id: r.id, slot: `${d.index}:${r.order}` }))) : [];
    for (const r of afterRows) await tx.exerciseRow.update({ where: { id: r.id }, data: { fromId: null } });

    for (const w of weeks.filter((w) => w.order > at).reverse()) {
      await tx.week.update({ where: { id: w.id }, data: { order: w.order + 1 } });
    }
    const made = await copyWeekInto(tx, source, targetBlockId, at + 1, before, false);

    // Rows behind the gap follow the pasted week where it has the same slot, and keep
    // following the week before it where it doesn't.
    for (const r of afterRows) {
      const from = made.get(r.slot) ?? before.get(r.slot);
      if (from) await tx.exerciseRow.update({ where: { id: r.id }, data: { fromId: from } });
    }
  });

  revalidatePath("/programming");
  return at + 1;
}

/**
 * Takes a pasted phase back out: deletes it and pulls the phases after it forward by
 * its length, undoing the room `pastePhase` made. Undo for a paste or a duplicate.
 */
export async function unpastePhase(phaseId: string) {
  assertCoach();
  const phase = await prisma.block.findUnique({
    where: { id: phaseId },
    include: { _count: { select: { weeks: true } } },
  });
  if (!phase) return;
  const length = phase._count.weeks * 7 * DAY;
  const later = await prisma.block.findMany({
    where: { programId: phase.programId, order: { gt: phase.order } },
    orderBy: { order: "asc" },
  });
  await prisma.$transaction([
    prisma.block.delete({ where: { id: phaseId } }),
    ...later.map((p) =>
      prisma.block.update({
        where: { id: p.id },
        data: { order: p.order - 1, startDate: new Date(p.startDate.getTime() - length) },
      }),
    ),
  ]);
  revalidateAll();
}

/** What "the same week" means: everything the coach wrote, nothing the athlete logged. */
const PLAN_FIELDS = [
  "tier",
  "target",
  "exercise",
  "sets",
  "reps",
  "repsMax",
  "intensityType",
  "intensity",
  "intensityMax",
  "rampStep",
  "coachNotes",
  "tempo",
  "restTime",
  "videoUrl",
  "duration",
  "load",
] as const;

/** Fields a progression rule on that field writes — those keep coming from the rule. */
const RULED: Record<ProgField, readonly (typeof PLAN_FIELDS)[number][]> = {
  SETS: ["sets"],
  REPS: ["reps", "repsMax"],
  INTENSITY: ["intensityType", "intensity", "intensityMax", "rampStep", "load"],
  DURATION: ["duration"],
  LOAD: ["load", "intensity", "intensityMax"],
};

/**
 * Makes every unlocked week after this one the same as it: day names and rest days, the
 * rows in each day, and everything written on them. Weeks before it keep what they were
 * planned — an injury swap or intensity change in week 3 holds from week 3 on, and the
 * weeks already trained still show what was prescribed. Locked weeks keep their own, and
 * an edit inside a locked week stays there.
 * Fields a progression rule drives are left to the rule, which runs again at the end,
 * and meet-attempt rows stay on the day of their meet. Logged results are never touched.
 */
async function syncWeeks(weekId: string) {
  const settings = await loadSettings();
  if (!settings.syncWeeks) {
    // The weeks aren't copied across, but rules still carry an edit to week 1 forward —
    // unless the coach fills weeks forward by hand.
    if (!settings.autoRules) return;
    const week = await prisma.week.findUnique({ where: { id: weekId }, select: { blockId: true } });
    const writes = week ? await progressionWrites(week.blockId) : [];
    if (writes.length > 0) await prisma.$transaction(writes);
    return;
  }
  const source = await prisma.week.findUnique({
    where: { id: weekId },
    include: { days: { include: { rows: { orderBy: { order: "asc" } } } } },
  });
  if (!source || source.locked) return;

  const weeks = await prisma.week.findMany({
    where: { blockId: source.blockId, locked: false, order: { gt: source.order } },
    include: { days: { include: { rows: { include: { rules: true } } } } },
  });
  if (weeks.length === 0) return;

  // Per slot (day : row order), the fields any rule in that chain governs.
  const slot = (dayIndex: number, order: number) => `${dayIndex}:${order}`;
  const ruled = new Map<string, Set<string>>();
  const allRows = await prisma.exerciseRow.findMany({
    where: { day: { week: { blockId: source.blockId } }, rules: { some: { enabled: true } } },
    include: { rules: true, day: { select: { index: true } } },
  });
  for (const row of allRows) {
    const set = ruled.get(slot(row.day.index, row.order)) ?? new Set<string>();
    for (const rule of row.rules) if (rule.enabled) RULED[rule.field].forEach((f) => set.add(f));
    ruled.set(slot(row.day.index, row.order), set);
  }

  const isAttempt = (exercise: string) => ATTEMPT_PATTERN.test(exercise);

  await prisma.$transaction(async (tx) => {
    for (const week of weeks) {
      for (const sDay of source.days) {
        let tDay = week.days.find((d) => d.index === sDay.index);
        if (!tDay) {
          const made = await tx.day.create({
            data: { weekId: week.id, index: sDay.index, label: sDay.label, rest: sDay.rest },
          });
          tDay = { ...made, rows: [] };
        } else if (tDay.label !== sDay.label || tDay.rest !== sDay.rest) {
          await tx.day.update({ where: { id: tDay.id }, data: { label: sDay.label, rest: sDay.rest } });
        }

        const sources = sDay.rows.filter((r) => !isAttempt(r.exercise));
        const keep = new Set(sources.map((r) => r.order));
        const targets = tDay.rows.filter((r) => !isAttempt(r.exercise));

        // Rows this week has and the source doesn't go first, so their slots are free.
        for (const r of targets) {
          if (!keep.has(r.order)) await tx.exerciseRow.delete({ where: { id: r.id } });
        }
        const bySlot = new Map(targets.filter((r) => keep.has(r.order)).map((r) => [r.order, r]));
        const taken = new Set(tDay.rows.filter((r) => isAttempt(r.exercise)).map((r) => r.order));

        for (const s of sources) {
          if (taken.has(s.order)) continue;
          const skip = ruled.get(slot(sDay.index, s.order)) ?? new Set<string>();
          const t = bySlot.get(s.order);
          const data: Record<string, unknown> = {};
          for (const f of PLAN_FIELDS) {
            if (t && skip.has(f)) continue;
            if (!t || t[f] !== s[f]) data[f] = s[f];
          }
          if (t) {
            if (Object.keys(data).length > 0) await tx.exerciseRow.update({ where: { id: t.id }, data });
          } else {
            await tx.exerciseRow.create({
              data: { ...(data as object), dayId: tDay.id, order: s.order } as Parameters<typeof tx.exerciseRow.create>[0]["data"],
            });
          }
        }
      }
    }
  });

  await relinkChain(source.blockId);
  if (!settings.autoRules) return;
  // Rule-driven fields were left alone above; this writes them from the rules again.
  const writes = await progressionWrites(source.blockId);
  if (writes.length > 0) await prisma.$transaction(writes);
}

async function syncFromRow(rowId: string) {
  const row = await prisma.exerciseRow.findUnique({ where: { id: rowId }, select: { day: { select: { weekId: true } } } });
  if (row) await syncWeeks(row.day.weekId);
}

async function syncFromDay(dayId: string) {
  const day = await prisma.day.findUnique({ where: { id: dayId }, select: { weekId: true } });
  if (day) await syncWeeks(day.weekId);
}
