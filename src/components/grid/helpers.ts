
import type { IntensityType } from "@prisma/client";
import { fillForward, type RowTemplate } from "@/app/programming/actions";
import { parseKind } from "@/components/IntensityEditor";
import { parseIntensity } from "@/lib/intensity";
import { parseDuration } from "@/lib/duration";
import { parseReps } from "@/lib/reps";
import { formatDate, weekdayOf } from "@/lib/dates";
import { type Column } from "@/lib/prefs";
import { type Command } from "@/lib/commands";
import { WEEKDAYS, type BlockData, type DayData, type RowData } from "@/lib/types";
import { activeSettings } from "@/lib/settings";
import { t } from "@/lib/i18n";

/** The week's columns in the order they sit, left to right. */
export type WeekCol = "sets" | "reps" | "time" | "kind" | "intensity" | "load" | "tempo" | "rest" | "video" | "notes";

export const WEEK_COL_LABEL: Record<WeekCol, string> = {
  sets: "SETS",
  reps: "REPS",
  time: "TIME",
  kind: "TYPE",
  intensity: "INTENSITY",
  load: "WEIGHT",
  tempo: "TEMPO",
  rest: "REST",
  video: "VIDEO",
  notes: "COACH NOTES",
};

/** The columns a coach can switch off, as the Columns menu names them. */
export const COLUMN_NAMES: [Column, string][] = [
  ["progression", "PROGRESSION"],
  ["time", "TIME"],
  ["weight", "WEIGHT"],
  ["tempo", "TEMPO"],
  ["rest", "REST"],
  ["video", "VIDEO"],
  ["notes", "COACH NOTES"],
];

/** Where find and replace can look: the text a coach writes, by the column it is in. */
export const FIND_FIELDS = [
  ["exercise", "EXERCISE"],
  ["target", "TARGET"],
  ["coachNotes", "COACH NOTES"],
] as const;
export type FindField = (typeof FIND_FIELDS)[number][0];
/** What a find looks through: which columns, and this week or every week of the phase. */
export type FindIn = { fields: FindField[]; scope: "week" | "phase" };

/** The prescription field a text column edits. */
export const TEXT_FIELD = { notes: "coachNotes", tempo: "tempo", rest: "restTime", video: "videoUrl" } as const;

/** A keyboard column: the row's own two, then the week's. */
export type NavKey = "target" | "exercise" | "progression" | WeekCol;

/** What copying a column carries. TARGET brings the tier badge that sits in its cell. */
export const COL_FIELDS: Record<NavKey, readonly (keyof RowTemplate)[]> = {
  target: ["target", "tier"],
  exercise: ["exercise"],
  progression: ["rules"],
  sets: ["sets"],
  reps: ["reps", "repsMax"],
  time: ["duration"],
  kind: ["intensityType", "rampStep"],
  intensity: ["intensity", "intensityMax"],
  load: ["load"],
  tempo: ["tempo"],
  rest: ["restTime"],
  video: ["videoUrl"],
  notes: ["coachNotes"],
};

/**
 * What Ctrl+C or Alt+C last took out of the grid. Rows travel whole — intensity type,
 * ramp and progression rules too — so a paste is exact where the text alone would not
 * be. `cols` is null for whole rows; `text` is what went on the system clipboard, which
 * tells a paste of these rows from a paste of anything else.
 *
 * Kept outside the component so it survives switching week, program or athlete.
 */
export type RowClip = { rows: RowTemplate[]; cols: NavKey[] | null; text: string };
/** A day picked up from its menu — outlives the grid, so it pastes into another athlete or phase. */
export type DayClip = { id: string; label: string; move: boolean; dayLabel: string; rows: RowTemplate[] };
export let dayClipStore: DayClip | null = null;
export const dayClipListeners = new Set<() => void>();
export function setDayClip(clip: DayClip | null) {
  dayClipStore = clip;
  dayClipListeners.forEach((l) => l());
}
export function subscribeDayClip(l: () => void) {
  dayClipListeners.add(l);
  return () => void dayClipListeners.delete(l);
}

/**
 * The grid's columns for the coach's view settings. The left four are sticky and fixed
 * (PROGRESSION shrinks to nothing when hidden, so the offsets never move); the week
 * absorbs a wide display — INTENSITY a little and COACH NOTES most of it, or all of it
 * in notes when intensity is kept beside reps. A width the coach dragged a column to
 * (`widths`, by column key) replaces its own.
 */
export function gridLayout(
  columns: Record<Column, boolean>,
  tight: boolean,
  timed: boolean,
  autoExW: number,
  widths: Record<string, number>,
) {
  // TIME shows when switched on, or on its own once any row of the phase is timed.
  const cols: WeekCol[] = ["sets", "reps", ...(columns.time || timed ? (["time"] as const) : []), "kind", "intensity"];
  if (columns.weight) cols.push("load");
  if (columns.tempo) cols.push("tempo");
  if (columns.rest) cols.push("rest");
  if (columns.video) cols.push("video");
  if (columns.notes) cols.push("notes");

  const width: Record<WeekCol, string> = {
    sets: "56px",
    reps: "56px",
    time: "64px",
    // The kind and the number are cells of their own, so each fills down without the other.
    kind: "56px",
    intensity: "72px",
    // The weight it all comes to, or a ramp ("90→100 kg").
    load: tight || !columns.notes ? "112px" : "minmax(112px,1fr)",
    tempo: "76px",
    rest: "76px",
    video: "140px",
    notes: tight ? "minmax(202px,1fr)" : "minmax(236px,2fr)",
  };
  if (!columns.notes && !tight) width.intensity = "minmax(144px,1fr)";
  for (const c of cols) if (widths[c]) width[c] = `${widths[c]}px`;

  const targetW = widths.target ?? 128;
  const exW = widths.exercise ?? autoExW;
  const exLeft = 40 + targetW;
  const progression = columns.progression ? (widths.progression ?? 164) : 0;
  return {
    cols,
    showProgression: columns.progression,
    leftWidth: exLeft + exW + progression,
    /** TARGET's width; EXERCISE's, where it starts, and where the column after it starts. */
    targetW,
    exW,
    exLeft,
    progLeft: exLeft + exW,
    template: `40px ${targetW}px ${exW}px ${progression}px ${cols.map((c) => width[c]).join(" ")}`,
    /** Keyboard columns: target, exercise, PROGRESSION when it shows, then the week's. */
    navKeys: ["target", "exercise", ...(columns.progression ? (["progression"] as const) : []), ...cols] as NavKey[],
    /** The keyboard column the week's first cell is. */
    weekStart: columns.progression ? 3 : 2,
  };
}


export type FillField = NonNullable<Parameters<typeof fillForward>[1]>[number];

/** The row fields each column holds, for filling it into later weeks. */
export const FILL_FIELDS: Record<NavKey, FillField[]> = {
  target: ["target"],
  exercise: ["exercise", "tier"],
  progression: [],
  sets: ["sets"],
  reps: ["reps", "repsMax"],
  time: ["duration"],
  kind: ["intensityType", "rampStep"],
  // A number means nothing without its kind, so the kind always comes along.
  intensity: ["intensityType", "intensity", "intensityMax"],
  load: ["load"],
  tempo: ["tempo"],
  rest: ["restTime"],
  video: ["videoUrl"],
  notes: ["coachNotes"],
};

/**
 * What text typed or pasted into a column means for its row, read the way a sheet's cell
 * would hold it: "3x5" in SETS or REPS is both, "80%" or "@8" in INTENSITY brings its kind,
 * a weight may carry its unit. Null when the column can't take the text.
 */
export function parseCell(col: NavKey, text: string, kind: IntensityType): Partial<RowTemplate> | null {
  const s = text.trim();
  if (col === "target") return { target: s || "General" };
  if (col === "exercise") return { exercise: s };
  if (col === "progression") return null;
  if (col === "kind") {
    // A kind is only ever replaced, never cleared.
    if (s === "") return {};
    const parsed = parseKind(s);
    return parsed ? { intensityType: parsed } : null;
  }
  if (col === "notes" || col === "tempo" || col === "rest" || col === "video") {
    return { [TEXT_FIELD[col]]: s || null } as Partial<RowTemplate>;
  }
  if (col === "sets" || col === "reps") {
    const both = /^(\d{1,2})\s*[x×*]\s*(.+)$/i.exec(s);
    if (both) {
      const reps = parseReps(both[2]);
      return reps && reps.reps !== null ? { sets: Number(both[1]), ...reps } : null;
    }
    if (col === "reps") return parseReps(s);
  }
  if (col === "time") {
    const duration = parseDuration(s);
    return duration === null && s !== "" ? null : { duration };
  }
  if (col === "intensity") return parseIntensity(s, kind);
  if (s === "") return { [col]: null };
  const n = /^(-?\d+(?:[.,]\d+)?)\s*(?:kg|lbs?)?$/i.exec(s);
  return n ? { [col]: Number(n[1].replace(",", ".")) } : null;
}

/** One cell to write: its slot, column and text — and, for a fill, the row it is filled from. */
export type CellWrite = { r: number; c: number; text: string; from?: number };

/** A row to write, by its id, and all that goes on it. */
export type Templated = { id: string; template: RowTemplate };

/** A cell's nav coordinates: its row slot and its column. */
export type Coord = [number, number];

/** Rewrites rows wherever they sit in the phase, for an optimistic edit. */
export function mapRows(block: BlockData, fn: (row: RowData) => RowData): BlockData {
  return {
    ...block,
    weeks: block.weeks.map((week) => ({
      ...week,
      days: week.days.map((day) => ({ ...day, rows: day.rows.map(fn) })),
    })),
  };
}

/** A paste, or its undo, done to the grid on screen ahead of the server. */
export function pastedLocally(
  block: BlockData,
  dayId: string,
  write: {
    update?: { id: string; template: RowTemplate }[];
    create?: { id: string; template: RowTemplate }[];
    remove?: string[];
  },
): BlockData {
  const withRules = (template: RowTemplate) => ({
    ...template,
    rules: template.rules.map((rule) => ({ ...rule, id: crypto.randomUUID() })),
  });
  const updates = new Map((write.update ?? []).map((u) => [u.id, u.template]));
  const removed = new Set(write.remove ?? []);
  return {
    ...block,
    weeks: block.weeks.map((week) => ({
      ...week,
      days: week.days.map((day) => {
        let rows = day.rows
          .filter((r) => !removed.has(r.id))
          .map((r) => (updates.has(r.id) ? { ...r, ...withRules(updates.get(r.id)!) } : r));
        if (day.id === dayId) {
          for (const { id, template } of write.create ?? []) {
            rows = [...rows, { ...blankRow(id, { ...day, rows }), ...withRules(template) }];
          }
        }
        return { ...day, rows };
      }),
    })),
  };
}

/** A block of cells, by its corners. */
export type Box = { r1: number; r2: number; c1: number; c2: number };

export function rectOf(a: Coord, b: Coord): Box {
  return {
    r1: Math.min(a[0], b[0]),
    r2: Math.max(a[0], b[0]),
    c1: Math.min(a[1], b[1]),
    c2: Math.max(a[1], b[1]),
  };
}

export function dayOf(startDate: string, week: number, dayIndex = 0) {
  const d = new Date(startDate);
  d.setDate(d.getDate() + (week - 1) * 7 + dayIndex);
  return d;
}

/**
 * The calendar day a grid cell falls on, as yyyy-mm-dd. Done in UTC on purpose: meet
 * dates are stored at UTC midnight, and local arithmetic would put a coach west of
 * Greenwich on the day before.
 */
export function dayYmd(startDate: string, week: number, dayIndex: number) {
  const d = new Date(startDate);
  const midnight = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const shifted = midnight + ((week - 1) * 7 + dayIndex) * 24 * 60 * 60 * 1000;
  return new Date(shifted).toISOString().slice(0, 10);
}

export function weekDate(startDate: string, week: number) {
  return formatDate(dayOf(startDate, week));
}

export function fullDate(startDate: string, week: number, dayIndex: number) {
  const d = dayOf(startDate, week, dayIndex);
  return `${t(WEEKDAYS[weekdayOf(d)])} ${formatDate(d, true)}`;
}

/** The grid's palette commands for an athlete shared to view or review: none. */
export const NO_COMMANDS: Command[] = [];

/** What Alt+C puts on the clipboard: the row minus its identity and its place. */
export function rowTemplate(row: RowData): RowTemplate {
  return {
    tier: row.tier,
    target: row.target,
    exercise: row.exercise,
    rules: row.rules.map((rule) => ({
      order: rule.order,
      field: rule.field,
      op: rule.op,
      amount: rule.amount,
      everyWeeks: rule.everyWeeks,
      startWeek: rule.startWeek,
      endWeek: rule.endWeek,
      enabled: rule.enabled,
    })),
    sets: row.sets,
    reps: row.reps,
    repsMax: row.repsMax,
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
  };
}

/** An unnamed row: the grid treats it as the day's ghost and exports leave it out. */
export function isBlank(row: RowData | undefined) {
  return row !== undefined && row.exercise.trim() === "";
}

/** A row's optimistic shape, matching what `addRow` writes on the server. */
export function blankRow(id: string, day: DayData): RowData {
  const newRow = activeSettings().newRow;
  return {
    id,
    order: (day.rows[day.rows.length - 1]?.order ?? -1) + 1,
    rules: [],
    tier: newRow.tier,
    target: newRow.target,
    exercise: "",
    fromId: null,
    sets: newRow.sets,
    reps: newRow.reps,
    repsMax: null,
    intensityType: newRow.intensityType,
    intensity: newRow.intensity,
    intensityMax: null,
    rampStep: null,
    coachNotes: null,
    tempo: null,
    restTime: null,
    videoUrl: null,
    duration: null,
    load: null,
    actualWeight: null,
    performedRpe: null,
    athleteNotes: null,
  };
}
