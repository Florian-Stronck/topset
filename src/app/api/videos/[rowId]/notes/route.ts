import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { assertCoach } from "@/lib/role";
import { cleanShapes, cleanText, noteData } from "@/lib/video-notes";
import { safeName, safeRowId } from "@/lib/videos";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ rowId: string }> };

const bad = () => NextResponse.json({ ok: false }, { status: 400 });

/** The marks on one exercise's videos. */
export async function GET(_request: Request, { params }: Params) {
  assertCoach();
  const { rowId } = await params;
  if (!safeRowId(rowId)) return new NextResponse(null, { status: 404 });
  const rows = await prisma.videoNote.findMany({ where: { rowId }, orderBy: [{ video: "asc" }, { time: "asc" }] });
  return NextResponse.json({ notes: rows.map(noteData) });
}

/** Adds a mark (`video`, `time`), or changes one (`id`, then `text` and/or `shapes`). */
export async function POST(request: Request, { params }: Params) {
  assertCoach();
  const { rowId } = await params;
  if (!safeRowId(rowId)) return bad();
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return bad();

  if (typeof body.id === "string") {
    const data: { text?: string; drawing?: string | null } = {};
    if ("text" in body) data.text = cleanText(body.text);
    if ("shapes" in body) {
      const shapes = cleanShapes(body.shapes);
      data.drawing = shapes.length ? JSON.stringify(shapes) : null;
    }
    const { count } = await prisma.videoNote.updateMany({ where: { id: body.id, rowId }, data });
    if (!count) return NextResponse.json({ ok: false }, { status: 404 });
    return NextResponse.json({ ok: true, note: noteData((await prisma.videoNote.findUniqueOrThrow({ where: { id: body.id } }))) });
  }

  const video = typeof body.video === "string" ? safeName(body.video) : null;
  const time = body.time;
  if (!video || typeof time !== "number" || !Number.isFinite(time) || time < 0 || time > 86_400) return bad();
  if (!(await prisma.exerciseRow.findUnique({ where: { id: rowId }, select: { id: true } }))) return bad();
  const shapes = cleanShapes(body.shapes);
  const row = await prisma.videoNote.create({
    data: { rowId, video, time: Math.round(time * 1000) / 1000, text: cleanText(body.text), drawing: shapes.length ? JSON.stringify(shapes) : null },
  });
  return NextResponse.json({ ok: true, note: noteData(row) });
}

/** Deletes one mark (`?id=`). */
export async function DELETE(request: Request, { params }: Params) {
  assertCoach();
  const { rowId } = await params;
  const id = new URL(request.url).searchParams.get("id") ?? "";
  const { count } = await prisma.videoNote.deleteMany({ where: { id, rowId } });
  return NextResponse.json({ ok: count > 0 });
}
