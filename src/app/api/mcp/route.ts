import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import type { IntensityType, Tier } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  addRow,
  addWeek,
  deleteRow,
  setWeekLock,
  updateCell,
  updateDay,
  updateRow,
  type CellPatch,
} from "@/app/programming/actions";

export const dynamic = "force-dynamic";

/**
 * Plan edits from the local MCP server (mcp/topset-mcp.mts), so Claude can write a week the
 * way the grid does: each op is one of the grid's own actions, and sync, the week chain,
 * later weeks and progression rules follow as they would for a click. Desktop app only, and
 * only with the key the app hands out beside its database each launch (electron/main.js).
 */

const TIERS: readonly Tier[] = ["PRIMARY", "SECONDARY", "VARIATION", "BACKOFF", "ACCESSORY"];
const INTENSITY_TYPES: readonly IntensityType[] = ["RPE", "RIR", "PERCENT", "WEIGHT", "RANGE", "BACKOFF"];
const NUMBER_FIELDS = ["sets", "reps", "repsMax", "intensity", "intensityMax", "rampStep", "duration", "load"] as const;
const TEXT_FIELDS = ["coachNotes", "tempo", "restTime", "videoUrl"] as const;
const INT_FIELDS = new Set(["sets", "reps", "repsMax", "duration"]);

type Args = Record<string, unknown>;
type McpOp = { op: string; args: Args };

const str = (v: unknown, what: string) => {
  if (typeof v !== "string" || v === "") throw new Error(`${what} is missing.`);
  return v;
};

/** The prescription fields of `args`, checked; anything else in it is ignored. */
function cellPatch(args: Args): CellPatch {
  const patch: Record<string, unknown> = {};
  for (const f of NUMBER_FIELDS) {
    if (!(f in args)) continue;
    const v = args[f];
    if (v !== null && (typeof v !== "number" || !Number.isFinite(v) || v < 0 || (INT_FIELDS.has(f) && !Number.isInteger(v)))) {
      throw new Error(`${f} must be a number or null.`);
    }
    patch[f] = v;
  }
  for (const f of TEXT_FIELDS) {
    if (!(f in args)) continue;
    if (args[f] !== null && typeof args[f] !== "string") throw new Error(`${f} must be text or null.`);
    patch[f] = args[f] === "" ? null : args[f];
  }
  if ("intensityType" in args) {
    if (!INTENSITY_TYPES.includes(args.intensityType as IntensityType)) throw new Error(`intensityType is one of ${INTENSITY_TYPES.join(", ")}.`);
    patch.intensityType = args.intensityType;
  }
  return patch as CellPatch;
}

function rowPatch(args: Args): { exercise?: string; target?: string; tier?: Tier } {
  const patch: { exercise?: string; target?: string; tier?: Tier } = {};
  if (typeof args.exercise === "string") patch.exercise = args.exercise;
  if (typeof args.target === "string") patch.target = args.target;
  if (args.tier !== undefined) {
    if (!TIERS.includes(args.tier as Tier)) throw new Error(`tier is one of ${TIERS.join(", ")}.`);
    patch.tier = args.tier as Tier;
  }
  return patch;
}

/** One op; returns what the caller needs to go on (a new row's id). */
async function run({ op, args }: McpOp): Promise<unknown> {
  switch (op) {
    case "updateCell": {
      const patch = cellPatch(args);
      if (Object.keys(patch).length) await updateCell(str(args.rowId, "rowId"), patch);
      return null;
    }
    case "updateRow": {
      const patch = rowPatch(args);
      if (Object.keys(patch).length) await updateRow(str(args.rowId, "rowId"), patch);
      return null;
    }
    case "addRow": {
      const dayId = str(args.dayId, "dayId");
      const id = crypto.randomUUID();
      await addRow(dayId, { id, ...rowPatch(args), exercise: typeof args.exercise === "string" ? args.exercise : "" });
      const patch = cellPatch(args);
      if (Object.keys(patch).length) await updateCell(id, patch);
      return { id };
    }
    case "deleteRow": {
      const rowId = str(args.rowId, "rowId");
      // What the athlete logged stays: a row with sets or results on it is not deleted from here.
      const row = await prisma.exerciseRow.findUnique({
        where: { id: rowId },
        select: { actualWeight: true, performedRpe: true, athleteNotes: true, _count: { select: { logs: true } } },
      });
      if (!row) return null;
      if (row._count.logs || row.actualWeight !== null || row.performedRpe !== null || row.athleteNotes) {
        throw new Error("That row has the athlete's results on it; delete it in Topset if you mean to.");
      }
      await deleteRow(rowId);
      return null;
    }
    case "updateDay": {
      const patch: { label?: string; rest?: boolean } = {};
      if (typeof args.label === "string") patch.label = args.label;
      if (typeof args.rest === "boolean") patch.rest = args.rest;
      if (Object.keys(patch).length) await updateDay(str(args.dayId, "dayId"), patch);
      return null;
    }
    case "setWeekLock":
      await setWeekLock(str(args.weekId, "weekId"), args.locked !== false);
      return null;
    case "addWeek":
      await addWeek(str(args.blockId, "blockId"));
      return null;
    default:
      throw new Error(`Unknown op ${op}.`);
  }
}

function authorised(request: Request): boolean {
  const key = process.env.TOPSET_MCP_KEY ?? "";
  const given = (request.headers.get("authorization") ?? "").replace(/^Bearer /, "");
  return key.length > 0 && given.length === key.length && timingSafeEqual(Buffer.from(given), Buffer.from(key));
}

/** `{ ops: McpOp[] }`, run in order; stops at the first that fails and says how far it got. */
export async function POST(request: Request) {
  if (process.env.TOPSET_DESKTOP !== "1" || !process.env.TOPSET_MCP_KEY) return new NextResponse(null, { status: 404 });
  if (!authorised(request)) return NextResponse.json({ ok: false, error: "Wrong key." }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { ops?: McpOp[] } | null;
  if (!Array.isArray(body?.ops)) return NextResponse.json({ ok: false, error: "Send { ops: [...] }." }, { status: 400 });
  const results: unknown[] = [];
  for (const op of body.ops) {
    try {
      results.push(await run({ op: String(op?.op), args: op?.args && typeof op.args === "object" ? op.args : {} }));
    } catch (error) {
      return NextResponse.json({ ok: false, done: results.length, results, error: String((error as Error).message ?? error) });
    }
  }
  return NextResponse.json({ ok: true, done: results.length, results });
}
