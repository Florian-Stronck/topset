/** Marks on a video: a moment, a note, and shapes drawn on that frame (see `VideoNote`). */

export type Shape = { kind: "pen" | "line" | "angle"; color: string; pts: [number, number][] };

export type VideoNoteData = { id: string; video: string; time: number; text: string; shapes: Shape[] };

export const MAX_SHAPES = 60;
export const MAX_POINTS = 400;
export const MAX_NOTE_TEXT = 500;
export const DRAW_COLORS = ["#ff3b30", "#ffd60a", "#30d158", "#ffffff"];

const unit = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1;

/** Shapes as stored: only known kinds, points inside the frame, a sane amount of each. */
export function cleanShapes(value: unknown): Shape[] {
  if (!Array.isArray(value)) return [];
  const out: Shape[] = [];
  for (const s of value.slice(0, MAX_SHAPES)) {
    if (!s || typeof s !== "object") continue;
    const { kind, color, pts } = s as Record<string, unknown>;
    if (kind !== "pen" && kind !== "line" && kind !== "angle") continue;
    if (typeof color !== "string" || !/^#[0-9a-f]{6}$/i.test(color) || !Array.isArray(pts)) continue;
    const clean = pts
      .slice(0, MAX_POINTS)
      .filter((p): p is [number, number] => Array.isArray(p) && unit(p[0]) && unit(p[1]))
      .map((p): [number, number] => [Math.round(p[0] * 1e4) / 1e4, Math.round(p[1] * 1e4) / 1e4]);
    // An angle is exactly three points: the two ends and the corner between them.
    if (kind === "angle" ? clean.length === 3 : clean.length >= (kind === "pen" ? 1 : 2)) out.push({ kind, color, pts: clean });
  }
  return out;
}

export function cleanText(value: unknown): string {
  return typeof value === "string" ? value.slice(0, MAX_NOTE_TEXT) : "";
}

export function parseShapes(json: string | null): Shape[] {
  try {
    return json ? cleanShapes(JSON.parse(json)) : [];
  } catch {
    return [];
  }
}

export function noteData(row: { id: string; video: string; time: number; text: string; drawing: string | null }): VideoNoteData {
  return { id: row.id, video: row.video, time: row.time, text: row.text, shapes: parseShapes(row.drawing) };
}

/** The angle at `b` between `a` and `c`, in degrees, for a frame `aspect` (width / height) wide. */
export function angleAt(a: [number, number], b: [number, number], c: [number, number], aspect: number): number {
  const u = [(a[0] - b[0]) * aspect, a[1] - b[1]];
  const v = [(c[0] - b[0]) * aspect, c[1] - b[1]];
  const cos = (u[0] * v[0] + u[1] * v[1]) / (Math.hypot(u[0], u[1]) * Math.hypot(v[0], v[1]) || 1);
  return (Math.acos(Math.min(1, Math.max(-1, cos))) * 180) / Math.PI;
}
