/**
 * Topset MCP server: Claude Code reads the desktop app's database, and writes a week's
 * prescription through the running app (see "writes" below and mcp/README.md).
 *
 *   node mcp/topset-mcp.mts            (Node 24 runs TypeScript as is; `npx tsx` works too)
 *
 * Speaks MCP over stdio (newline-delimited JSON-RPC). It never opens the live topset.db:
 * Claude's desktop app is an MSIX package, and a process it starts that touches
 * %APPDATA%\topset can split topset.db from its -wal and corrupt it. So each call works on
 * a private copy of topset.db + topset.db-wal, refreshed whenever the originals change.
 *
 * TOPSET_DB overrides the database path. Sign-in secrets (password hashes, athlete links,
 * push keys) are never read out.
 */
import Database from "better-sqlite3";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";

type Row = Record<string, unknown>;
type Args = Record<string, unknown>;

const SOURCE = process.env.TOPSET_DB ?? path.join(process.env.APPDATA ?? "", "topset", "topset.db");
const COPY_DIR = path.join(tmpdir(), `topset-mcp-${process.pid}`);
const COPY = path.join(COPY_DIR, "topset.db");

// ---------------------------------------------------------------- the database copy

let db: Database.Database | null = null;
let copiedFrom = "";

const stamp = (file: string) => (existsSync(file) ? `${statSync(file).mtimeMs}:${statSync(file).size}` : "-");

function copyNow(): void {
  db?.close();
  db = null;
  mkdirSync(COPY_DIR, { recursive: true });
  for (const ext of ["-wal", "-shm"]) rmSync(COPY + ext, { force: true });
  copyFileSync(SOURCE, COPY);
  if (existsSync(SOURCE + "-wal")) copyFileSync(SOURCE + "-wal", COPY + "-wal");
  db = new Database(COPY);
  db.pragma("query_only = 1");
}

/** The copy, fresh as of the last change to topset.db or its -wal. */
function open(): Database.Database {
  if (!existsSync(SOURCE)) throw new Error(`No Topset database at ${SOURCE} (set TOPSET_DB).`);
  const now = stamp(SOURCE) + "|" + stamp(SOURCE + "-wal");
  if (!db || now !== copiedFrom) {
    copyNow();
    copiedFrom = now;
  }
  return db!;
}

/** Runs `fn` on the copy; a copy caught mid-write is taken again, up to three times. */
function withDb<T>(fn: (d: Database.Database) => T): T {
  for (let attempt = 1; ; attempt++) {
    try {
      return fn(open());
    } catch (error) {
      const code = (error as { code?: string }).code ?? "";
      if (attempt >= 3 || !/SQLITE_(CORRUPT|NOTADB|IOERR)/.test(code)) throw error;
      copiedFrom = "";
    }
  }
}

const all = (d: Database.Database, sql: string, ...params: unknown[]) => d.prepare(sql).all(...params) as Row[];
const one = (d: Database.Database, sql: string, ...params: unknown[]) => d.prepare(sql).get(...params) as Row | undefined;

// ---------------------------------------------------------------- helpers

const ymd = (v: unknown) => (typeof v === "string" ? v.slice(0, 10) : v == null ? null : new Date(Number(v)).toISOString().slice(0, 10));

function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const bool = (row: Row, ...keys: string[]) => {
  for (const k of keys) if (k in row) row[k] = row[k] === 1 || row[k] === true;
  return row;
};
const json = (v: unknown) => {
  if (typeof v !== "string" || v === "") return null;
  try {
    return JSON.parse(v);
  } catch {
    return v;
  }
};

/** An athlete by id or name (case ignored; a unique prefix will do). */
function athlete(d: Database.Database, ref: unknown): { id: string; name: string } {
  if (typeof ref !== "string" || !ref.trim()) throw new Error("Give `athlete`: an id or a name.");
  const want = ref.trim().toLowerCase();
  const list = all(d, `SELECT id, name FROM Athlete`) as { id: string; name: string }[];
  const hit =
    list.find((a) => a.id === ref) ??
    list.find((a) => String(a.name).toLowerCase() === want) ??
    (() => {
      const some = list.filter((a) => String(a.name).toLowerCase().startsWith(want));
      return some.length === 1 ? some[0] : undefined;
    })();
  if (!hit) throw new Error(`No athlete "${ref}". Athletes: ${list.map((a) => a.name).join(", ")}`);
  return hit;
}

// Never selected: Athlete.accessToken/viewToken, Coach.passwordHash/resetCodeHash, push keys.
const ATHLETE_COLS = `a.id, a.name, a.unit, a.sex, a.squat1RM, a.bench1RM, a.dead1RM, a.variationPct, a.variationPcts,
  a.rpeTable, a.notes, a.racks, a.activeProgramId, a.coachId, c.name AS coachName`;

/** Phases with their week count and date span. */
function phases(d: Database.Database, athleteId: string): Row[] {
  return all(
    d,
    `SELECT b.id, b.athleteId, b.programId, p.name AS program, b."order", b.phase, b.startDate, b.squat1RM, b.bench1RM, b.dead1RM,
       b.kcalTarget, b.proteinTarget, b.carbsTarget, b.fatTarget,
       (SELECT COUNT(*) FROM Week w WHERE w.blockId = b.id) AS weeks
     FROM Block b JOIN Program p ON p.id = b.programId
     WHERE b.athleteId = ? ORDER BY b.startDate, b."order"`,
    athleteId,
  ).map((b) => {
    const start = ymd(b.startDate)!;
    return { ...b, startDate: start, endDate: addDays(start, Number(b.weeks) * 7 - 1) };
  });
}

/**
 * The phase running on `day`, as the app picks it (src/lib/schedule.ts `programOn`): the
 * athlete's active program, else the program that started last; within it, the phase that
 * started last.
 */
function phaseOn(list: Row[], day: string, active: unknown): Row | undefined {
  const running = list.filter((b) => String(b.startDate) <= day && day <= String(b.endDate));
  if (!running.length) return undefined;
  const firstStart = new Map<string, string>();
  for (const b of list) {
    const id = String(b.programId);
    if (!firstStart.has(id) || String(b.startDate) < firstStart.get(id)!) firstStart.set(id, String(b.startDate));
  }
  const programs = [...new Set(running.map((b) => String(b.programId)))];
  const owner = programs.includes(String(active))
    ? String(active)
    : programs.sort((x, y) => firstStart.get(y)!.localeCompare(firstStart.get(x)!))[0];
  return running.filter((b) => b.programId === owner).sort((x, y) => String(y.startDate).localeCompare(String(x.startDate)))[0];
}

// ---------------------------------------------------------------- tools

type WeekView = {
  phase: Row;
  week: number;
  weekId: string;
  locked: boolean;
  days: (Row & { id: string; date: string; label: string; rest: boolean; rows: (Row & { id: string; logged: Row[] })[] })[];
};

/** One week, picked by `athlete` + `date` or `blockId` + `week` (see get_week). */
function readWeek(args: Args): WeekView {
  return withDb((d) => {
    let block: Row | undefined;
    let week: number;
    if (typeof args.blockId === "string") {
      const owner = one(d, `SELECT athleteId FROM Block WHERE id = ?`, args.blockId);
      if (!owner) throw new Error(`No phase ${args.blockId}.`);
      block = phases(d, String(owner.athleteId)).find((b) => b.id === args.blockId);
      week = Number(args.week ?? 1);
    } else {
      if (!isDay(args.date)) throw new Error("Give `athlete` + `date` (YYYY-MM-DD), or `blockId` + `week`.");
      const { id } = athlete(d, args.athlete);
      const active = one(d, `SELECT activeProgramId FROM Athlete WHERE id = ?`, id)?.activeProgramId;
      block = phaseOn(phases(d, id), args.date, active);
      if (!block) throw new Error(`No phase runs on ${args.date}. See list_blocks.`);
      week = Math.floor((Date.parse(args.date) - Date.parse(String(block.startDate))) / (7 * 86_400_000)) + 1;
    }
    const w = one(d, `SELECT id, "order", locked FROM Week WHERE blockId = ? AND "order" = ?`, block!.id, week);
    if (!w) throw new Error(`Phase "${block!.phase}" has no week ${week} (it has ${block!.weeks}).`);
    const moves = new Map(
      all(d, `SELECT dayId, day, reason FROM SessionMove WHERE athleteId = ? AND deletedAt IS NULL`, block!.athleteId)
        .map((m) => [m.dayId, m]),
    );
    const days = all(d, `SELECT id, "index", label, rest, reviewedAt FROM Day WHERE weekId = ? ORDER BY "index"`, w.id).map((day) => {
      const rows = all(
        d,
        `SELECT id, "order", tier, target, exercise, sets, reps, repsMax, intensityType, intensity, intensityMax, rampStep,
           load, duration, tempo, restTime, coachNotes, videoUrl, actualWeight, performedRpe, athleteNotes, fromId
         FROM ExerciseRow WHERE dayId = ? ORDER BY "order"`,
        day.id,
      ).map((r) => ({
        ...r,
        logged: all(
          d,
          `SELECT setIndex, weight, reps, rpe, rir, seconds, done, pr, loggedAt FROM SetLog WHERE rowId = ? ORDER BY setIndex`,
          r.id,
        ).map((s) => bool(s, "done", "pr")),
      }));
      const move = moves.get(day.id);
      return {
        ...bool(day, "rest"),
        date: addDays(String(block!.startDate), (week - 1) * 7 + Number(day.index)),
        movedTo: move ? { day: move.day, reason: move.reason } : undefined,
        rows,
      };
    });
    return { phase: block!, week, weekId: String(w.id), locked: w.locked === 1, days } as unknown as WeekView;
  });
}

type Tool = {
  description: string;
  properties: Record<string, object>;
  required?: string[];
  /** Changes the plan (through the app); the rest only read. */
  writes?: boolean;
  run: (args: Args) => unknown;
};

const athleteProp = { type: "string", description: "Athlete id or name (case ignored; a unique prefix works)." };
const dayProp = (what: string) => ({ type: "string", description: `${what}, YYYY-MM-DD.` });

const TOOLS: Record<string, Tool> = {
  list_athletes: {
    description: "Every athlete in the Topset desktop database: id, name, unit, sex, competition maxes, active program.",
    properties: {},
    run: () =>
      withDb((d) =>
        all(
          d,
          `SELECT a.id, a.name, a.unit, a.sex, a.squat1RM, a.bench1RM, a.dead1RM, a.activeProgramId, c.name AS coachName
           FROM Athlete a JOIN Coach c ON c.id = a.coachId ORDER BY a.name`,
        ),
      ),
  },

  get_athlete: {
    description:
      "One athlete: maxes, coach notes, variation drop-offs, RPE table (theirs, else the coach's), injuries, recent bodyweight, programs.",
    properties: {
      athlete: athleteProp,
      bodyweightDays: { type: "number", description: "How many days of weigh-ins to return (default 42)." },
    },
    required: ["athlete"],
    run: (args) =>
      withDb((d) => {
        const { id } = athlete(d, args.athlete);
        const a = one(d, `SELECT ${ATHLETE_COLS} FROM Athlete a JOIN Coach c ON c.id = a.coachId WHERE a.id = ?`, id)!;
        const coach = one(d, `SELECT settings FROM Coach WHERE id = ?`, a.coachId);
        const coachSettings = (json(coach?.settings) ?? {}) as Row;
        const days = Number(args.bodyweightDays) > 0 ? Number(args.bodyweightDays) : 42;
        const since = addDays(new Date().toISOString().slice(0, 10), -days);
        return {
          ...a,
          variationPcts: json(a.variationPcts),
          racks: json(a.racks),
          rpeTable: json(a.rpeTable) ?? coachSettings.rpeTable ?? null,
          rpeTableSource: a.rpeTable ? "athlete" : coachSettings.rpeTable ? "coach" : "app default",
          coachVariationPct: coachSettings.variationPct ?? null,
          injuries: all(
            d,
            `SELECT id, area, side, day, endDay, severity, note, source FROM Injury
             WHERE athleteId = ? AND deletedAt IS NULL ORDER BY day DESC`,
            id,
          ),
          bodyweight: all(
            d,
            `SELECT day, weight, note, source FROM BodyweightLog
             WHERE athleteId = ? AND deletedAt IS NULL AND day >= ? ORDER BY day`,
            id,
            since,
          ),
          programs: all(d, `SELECT id, name, createdAt FROM Program WHERE athleteId = ? ORDER BY createdAt`, id),
        };
      }),
  },

  list_blocks: {
    description:
      "An athlete's phases (Topset calls them blocks), oldest first: program name, phase name, start/end date, week count, the maxes the phase was written against, nutrition targets.",
    properties: { athlete: athleteProp },
    required: ["athlete"],
    run: (args) =>
      withDb((d) => {
        const { id } = athlete(d, args.athlete);
        const active = one(d, `SELECT activeProgramId FROM Athlete WHERE id = ?`, id)?.activeProgramId;
        return phases(d, id).map((b) => ({ ...b, activeProgram: b.programId === active }));
      }),
  },

  get_week: {
    description:
      "One week of training: each day (date, label, rest, reviewed) with its exercise rows — the prescription (sets, reps, intensity, load, notes) and what the athlete did (actualWeight, performedRpe, athleteNotes, and every logged set). Pick it by `athlete` + `date` (any day in the week), or by `blockId` + `week`.",
    properties: {
      athlete: athleteProp,
      date: dayProp("Any day in the week wanted"),
      blockId: { type: "string", description: "A phase id from list_blocks (instead of athlete + date)." },
      week: { type: "number", description: "1-based week of that phase." },
    },
    run: readWeek,
  },

  list_meets: {
    description: "Meets (one athlete's entry in a competition) with their attempts, newest first. Leave `athlete` out for every athlete.",
    properties: {
      athlete: athleteProp,
      upcoming: { type: "boolean", description: "Only meets from today on." },
    },
    run: (args) =>
      withDb((d) => {
        const who = args.athlete ? String(athlete(d, args.athlete).id) : null;
        const today = new Date().toISOString().slice(0, 10);
        return all(
          d,
          `SELECT m.id, m.athleteId, a.name AS athleteName, m.name, m.federation, m.weightClass, m.bodyweight, m.date, m.goal,
             m.venue, m.weighInDay, m.weighInTime, m.startTime, m.session, m.rackBrand, m.shared, m.shareAttempts, m.competitionId
           FROM Meet m JOIN Athlete a ON a.id = m.athleteId
           WHERE (? IS NULL OR m.athleteId = ?) ORDER BY m.date DESC`,
          who,
          who,
        )
          .map((m): Row => ({ ...bool(m, "shared", "shareAttempts"), date: ymd(m.date) }))
          .filter((m) => !args.upcoming || String(m.date) >= today)
          .map((m) => ({
            ...m,
            attempts: all(d, `SELECT lift, number, weight, result FROM Attempt WHERE meetId = ? ORDER BY lift, number`, m.id),
          }));
      }),
  },

  get_messages: {
    description:
      "The chat between coach and athlete (session notes included), oldest first, filed by day. Optional `from` / `to` (YYYY-MM-DD, inclusive); default the last 30 days.",
    properties: { athlete: athleteProp, from: dayProp("First day"), to: dayProp("Last day") },
    required: ["athlete"],
    run: (args) =>
      withDb((d) => {
        const { id } = athlete(d, args.athlete);
        const to = isDay(args.to) ? args.to : "9999-12-31";
        const from = isDay(args.from) ? args.from : addDays(new Date().toISOString().slice(0, 10), -30);
        return all(
          d,
          `SELECT m.day, m.sender, m.body, m.readAt, m.createdAt, m.dayId, m.rowId, r.exercise
           FROM CoachMessage m LEFT JOIN ExerciseRow r ON r.id = m.rowId
           WHERE m.athleteId = ? AND m.deletedAt IS NULL AND m.day BETWEEN ? AND ?
           ORDER BY m.day, m.createdAt`,
          id,
          from,
          to,
        );
      }),
  },
};

// ---------------------------------------------------------------- writes (through the app)

/**
 * Writes never touch the database from here (see the top of the file). They go to the running
 * desktop app's /api/mcp, which runs the grid's own actions, so sync, the week chain, later
 * weeks and progression rules follow as for a click. The app leaves its port and a key for
 * this launch in topset-mcp.json beside the database.
 */
type Op = { op: string; args: Row };

async function post(ops: Op[]): Promise<{ ok: boolean; done: number; results: unknown[]; error?: string }> {
  const file = path.join(path.dirname(SOURCE), "topset-mcp.json");
  if (!existsSync(file)) throw new Error("Topset hasn't been opened with writes turned on yet (needs a build with /api/mcp). Open Topset from the Start menu.");
  const { port, key } = JSON.parse(readFileSync(file, "utf8")) as { port: number; key: string };
  let response: Response;
  try {
    response = await fetch(`http://127.0.0.1:${port}/api/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({ ops }),
    });
  } catch {
    throw new Error("Topset isn't running. Open it from the Start menu, then try again.");
  }
  if (response.status === 404) throw new Error("This Topset is too old for writes from Claude.");
  if (response.status === 401) throw new Error("Topset turned the key down: it was restarted since. Try again.");
  return (await response.json()) as { ok: boolean; done: number; results: unknown[]; error?: string };
}

const TIERS = ["PRIMARY", "SECONDARY", "VARIATION", "BACKOFF", "ACCESSORY"];
const INTENSITY_TYPES = ["RPE", "RIR", "PERCENT", "WEIGHT", "RANGE", "BACKOFF"];
/** The prescription, as `set_week` writes it whole: anything left out is cleared. */
const PRESCRIPTION = ["sets", "reps", "repsMax", "intensity", "intensityMax", "rampStep", "load", "duration", "tempo", "restTime", "coachNotes", "videoUrl"];

const rowSchema = {
  type: "object",
  properties: {
    exercise: { type: "string" },
    tier: { type: "string", enum: TIERS },
    target: { type: "string", description: "Muscle group / target column." },
    sets: { type: ["number", "null"] },
    reps: { type: ["number", "null"], description: "Reps, or the bottom of a range." },
    repsMax: { type: ["number", "null"], description: "Top of a rep range (8–10); null for one number." },
    intensityType: { type: "string", enum: INTENSITY_TYPES, description: "Default RPE." },
    intensity: { type: ["number", "null"], description: "RPE 8, RIR 2, 75 (%), a weight, or the backoff % drop." },
    intensityMax: { type: ["number", "null"], description: "Top of an intensity range." },
    rampStep: { type: ["number", "null"] },
    load: { type: ["number", "null"], description: "A typed weight that overrides the intensity's." },
    duration: { type: ["number", "null"], description: "Seconds per set, for timed rows." },
    tempo: { type: ["string", "null"] },
    restTime: { type: ["string", "null"] },
    coachNotes: { type: ["string", "null"] },
    videoUrl: { type: ["string", "null"] },
  },
  required: ["exercise"],
};

const hasResults = (r: Row & { logged: Row[] }) => r.logged.length > 0 || r.actualWeight != null || r.performedRpe != null || !!r.athleteNotes;

/** The ops that make week `w` look like `days`, and a readable list of what changes. */
function planWeek(w: WeekView, days: Row[], lock: boolean): { ops: Op[]; changes: string[] } {
  const ops: Op[] = [];
  const changes: string[] = [];
  // Locked first: an edit inside a locked week stays there instead of being copied to later weeks.
  if (lock && !w.locked) {
    ops.push({ op: "setWeekLock", args: { weekId: w.weekId, locked: true } });
    changes.push(`lock week ${w.week}`);
  }
  for (const input of days) {
    const day = w.days.find((d) => (isDay(input.date) ? d.date === input.date : Number(d.index) === Number(input.index)));
    if (!day) throw new Error(`Week ${w.week} has no day ${input.date ?? input.index} (it runs ${w.days[0]?.date} to ${w.days.at(-1)?.date}).`);
    const dayPatch: Row = {};
    if (typeof input.label === "string" && input.label !== day.label) dayPatch.label = input.label;
    if (typeof input.rest === "boolean" && input.rest !== day.rest) dayPatch.rest = input.rest;
    if (Object.keys(dayPatch).length) {
      ops.push({ op: "updateDay", args: { dayId: day.id, ...dayPatch } });
      changes.push(`${day.date}: day ${JSON.stringify(dayPatch)}`);
    }
    if (!Array.isArray(input.rows)) continue;
    const rows = input.rows as Row[];
    rows.forEach((want, i) => {
      if (typeof want.exercise !== "string" || !want.exercise.trim()) throw new Error(`${day.date} row ${i + 1}: exercise is missing.`);
      if (want.tier !== undefined && !TIERS.includes(String(want.tier))) throw new Error(`${day.date} row ${i + 1}: tier is one of ${TIERS.join(", ")}.`);
      const cells: Row = { intensityType: want.intensityType ?? "RPE" };
      for (const f of PRESCRIPTION) cells[f] = want[f] ?? null;
      const have = day.rows[i];
      if (!have) {
        ops.push({ op: "addRow", args: { dayId: day.id, exercise: want.exercise, tier: want.tier, target: want.target, ...cells } });
        changes.push(`${day.date}: add ${want.exercise} ${JSON.stringify(cells)}`);
        return;
      }
      const rowPatch: Row = {};
      for (const f of ["exercise", "tier", "target"]) if (want[f] !== undefined && want[f] !== have[f]) rowPatch[f] = want[f];
      if (rowPatch.exercise !== undefined && hasResults(have)) {
        throw new Error(`${day.date} row ${i + 1} (${have.exercise}) has the athlete's results on it; it can't become ${want.exercise}.`);
      }
      const cellPatch = Object.fromEntries(Object.entries(cells).filter(([f, v]) => v !== have[f]));
      if (Object.keys(rowPatch).length) ops.push({ op: "updateRow", args: { rowId: have.id, ...rowPatch } });
      if (Object.keys(cellPatch).length) ops.push({ op: "updateCell", args: { rowId: have.id, ...cellPatch } });
      if (Object.keys(rowPatch).length || Object.keys(cellPatch).length) {
        const was = Object.fromEntries(Object.keys({ ...rowPatch, ...cellPatch }).map((f) => [f, have[f]]));
        changes.push(`${day.date}: ${have.exercise} ${JSON.stringify(was)} -> ${JSON.stringify({ ...rowPatch, ...cellPatch })}`);
      }
    });
    for (const extra of day.rows.slice(rows.length)) {
      if (hasResults(extra)) throw new Error(`${day.date}: ${extra.exercise} has the athlete's results on it and would be deleted; list it too.`);
      ops.push({ op: "deleteRow", args: { rowId: extra.id } });
      changes.push(`${day.date}: delete ${extra.exercise}`);
    }
  }
  return { ops, changes };
}

/** Sends `ops` unless it's a dry run; either way says what changes. */
async function apply(ops: Op[], changes: string[], dryRun: unknown, after: () => unknown) {
  if (dryRun !== false) return { dryRun: true, changes, note: "Nothing written. Show the coach these changes; call again with dryRun: false to write them." };
  if (!ops.length) return { written: 0, changes: [] };
  const result = await post(ops);
  if (!result.ok) throw new Error(`Stopped after ${result.done} of ${ops.length} changes: ${result.error}`);
  return { written: result.done, changes, now: after() };
}

const dryRunProp = { type: "boolean", description: "Default true: only say what would change. false writes it." };
const weekProps = {
  athlete: athleteProp,
  date: dayProp("Any day in the week"),
  blockId: { type: "string", description: "A phase id from list_blocks (instead of athlete + date)." },
  week: { type: "number", description: "1-based week of that phase." },
};

Object.assign(TOOLS, {
  set_week: {
    writes: true,
    description:
      "Writes a week's prescription in the running Topset app, as the grid would. For each day given (by `date`, or 0-based `index` from the phase start), its rows become exactly the rows listed, in order: matched by position, changed in place, new ones added, extra ones deleted; fields left out are cleared (intensityType defaults to RPE). Days not given are left alone. Rows with the athlete's logged results are never deleted or renamed. Locks the week first (`lock`, default true) so the edit isn't copied to later weeks and progression rules leave it alone. Dry run by default.",
    properties: {
      ...weekProps,
      days: {
        type: "array",
        items: {
          type: "object",
          properties: {
            date: { type: "string" },
            index: { type: "number" },
            label: { type: "string" },
            rest: { type: "boolean" },
            rows: { type: "array", items: rowSchema },
          },
        },
      },
      lock: { type: "boolean", description: "Default true." },
      dryRun: dryRunProp,
    },
    required: ["days"],
    run: async (args: Args) => {
      if (!Array.isArray(args.days)) throw new Error("Give `days`.");
      const w = readWeek(args);
      const { ops, changes } = planWeek(w, args.days as Row[], args.lock !== false);
      return apply(ops, changes, args.dryRun, () => readWeek({ blockId: w.phase.id, week: w.week }));
    },
  },

  update_row: {
    writes: true,
    description:
      "Changes some fields of one exercise row (id from get_week), leaving the rest. In an unlocked week, the app copies the change to later unlocked weeks as the grid does. Dry run by default.",
    properties: { rowId: { type: "string" }, ...rowSchema.properties, dryRun: dryRunProp },
    required: ["rowId"],
    run: async (args: Args) => {
      const have = withDb((d) => one(d, `SELECT * FROM ExerciseRow WHERE id = ?`, args.rowId));
      if (!have) throw new Error(`No row ${args.rowId}.`);
      const pick = (fields: string[]) => Object.fromEntries(fields.filter((f) => f in args && args[f] !== have[f]).map((f) => [f, args[f]]));
      const rowPatch = pick(["exercise", "tier", "target"]);
      const cellPatch = pick(["intensityType", ...PRESCRIPTION]);
      const ops: Op[] = [];
      if (Object.keys(rowPatch).length) ops.push({ op: "updateRow", args: { rowId: have.id, ...rowPatch } });
      if (Object.keys(cellPatch).length) ops.push({ op: "updateCell", args: { rowId: have.id, ...cellPatch } });
      const was = Object.fromEntries(Object.keys({ ...rowPatch, ...cellPatch }).map((f) => [f, have[f]]));
      const changes = ops.length ? [`${have.exercise} ${JSON.stringify(was)} -> ${JSON.stringify({ ...rowPatch, ...cellPatch })}`] : [];
      return apply(ops, changes, args.dryRun, () => withDb((d) => one(d, `SELECT * FROM ExerciseRow WHERE id = ?`, have.id)));
    },
  },

  add_week: {
    writes: true,
    description: "Adds a week at the end of a phase, copied from its last regular week as the grid's + Week does; fill it with set_week. Dry run by default.",
    properties: { blockId: { type: "string" }, dryRun: dryRunProp },
    required: ["blockId"],
    run: async (args: Args) => {
      const weeks = withDb((d) => one(d, `SELECT COUNT(*) AS n FROM Week WHERE blockId = ?`, args.blockId))?.n;
      if (!weeks) throw new Error(`No phase ${args.blockId}.`);
      return apply([{ op: "addWeek", args: { blockId: args.blockId } }], [`add week ${Number(weeks) + 1}`], args.dryRun, () =>
        readWeek({ blockId: args.blockId, week: Number(weeks) + 1 }),
      );
    },
  },
} satisfies Record<string, Tool>);

// ---------------------------------------------------------------- MCP over stdio

function send(message: object): void {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
}

async function handle(msg: { id?: number | string; method?: string; params?: Row }): Promise<void> {
  const { id, method, params } = msg;
  if (id === undefined) return; // notifications (initialized, cancelled) need no answer
  switch (method) {
    case "initialize":
      return send({
        id,
        result: {
          protocolVersion: (params?.protocolVersion as string) ?? "2025-06-18",
          capabilities: { tools: {} },
          serverInfo: { name: "topset", version: "0.1.0" },
          instructions:
            "Read-only view of the Topset coaching database (a fresh copy per change). Weights are in the athlete's unit. Start with list_athletes, then list_blocks / get_week.",
        },
      });
    case "ping":
      return send({ id, result: {} });
    case "tools/list":
      return send({
        id,
        result: {
          tools: Object.entries(TOOLS).map(([name, t]) => ({
            name,
            description: t.description,
            inputSchema: { type: "object", properties: t.properties, required: t.required ?? [] },
            annotations: { readOnlyHint: !t.writes },
          })),
        },
      });
    case "tools/call": {
      const tool = TOOLS[String(params?.name)];
      if (!tool) return send({ id, error: { code: -32602, message: `Unknown tool ${params?.name}` } });
      try {
        const out = await tool.run((params?.arguments as Args) ?? {});
        return send({ id, result: { content: [{ type: "text", text: JSON.stringify(out, null, 1) }] } });
      } catch (error) {
        return send({ id, result: { isError: true, content: [{ type: "text", text: String((error as Error).message ?? error) }] } });
      }
    }
    default:
      return send({ id, error: { code: -32601, message: `Method not found: ${method}` } });
  }
}

/** Calls still running: a write in flight finishes (and answers) before the server exits. */
const pending = new Set<Promise<void>>();

createInterface({ input: process.stdin }).on("line", (line) => {
  if (!line.trim()) return;
  try {
    const job = handle(JSON.parse(line)).finally(() => pending.delete(job));
    pending.add(job);
  } catch {
    send({ id: null, error: { code: -32700, message: "Parse error" } });
  }
});

const cleanup = () => {
  db?.close();
  rmSync(COPY_DIR, { recursive: true, force: true });
};
process.stdin.on("end", async () => {
  await Promise.allSettled([...pending]);
  cleanup();
  process.exit(0);
});
process.on("SIGTERM", () => {
  cleanup();
  process.exit(0);
});
