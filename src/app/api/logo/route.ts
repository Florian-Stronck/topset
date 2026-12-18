import { assertCoach } from "@/lib/role";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { myCoach } from "@/lib/me";
import { LOGO_STORED } from "@/lib/settings";

export const dynamic = "force-dynamic";

const MAX_BYTES = 2 * 1024 * 1024;
const TYPES = ["image/png", "image/jpeg"];

/**
 * The coach's logo lives in its own column, served and uploaded here: at up to 2 MB it has
 * no business travelling with the settings every page reads. Those only say whether there is
 * one (`branding.logo: "stored"`), for Settings to show it and for exports to fetch it.
 */
async function coach() {
  return prisma.coach.findFirstOrThrow({ where: await myCoach(), select: { id: true, settings: true } });
}

/** Writes the logo and the settings' word that there is one. */
async function store(logo: string | null) {
  const { id, settings } = await coach();
  let stored: { branding?: Record<string, unknown> } & Record<string, unknown> = {};
  try {
    stored = JSON.parse(settings);
  } catch {}
  stored.branding = { ...(stored.branding ?? {}), logo: logo && LOGO_STORED };
  await prisma.coach.update({ where: { id }, data: { logo, settings: JSON.stringify(stored) } });
}

export async function GET() {
  assertCoach();
  const row = await prisma.coach.findFirst({ where: await myCoach(), select: { logo: true } });
  const m = /^data:(image\/(?:png|jpeg));base64,(.+)$/.exec(row?.logo ?? "");
  if (!m) return new NextResponse(null, { status: 404 });
  return new NextResponse(new Uint8Array(Buffer.from(m[2], "base64")), {
    headers: { "Content-Type": m[1], "Cache-Control": "no-store" },
  });
}

export async function POST(request: Request) {
  assertCoach();
  const type = (request.headers.get("content-type") ?? "").split(";")[0].trim();
  if (!TYPES.includes(type)) {
    return NextResponse.json({ ok: false, error: "PNG or JPEG." }, { status: 400 });
  }
  const bytes = Buffer.from(await request.arrayBuffer());
  if (bytes.length === 0 || bytes.length > MAX_BYTES) {
    return NextResponse.json({ ok: false, error: "Pick an image under 2 MB." }, { status: 400 });
  }
  await store(`data:${type};base64,${bytes.toString("base64")}`);
  return NextResponse.json({ ok: true });
}

export async function DELETE() {
  assertCoach();
  await store(null);
  return NextResponse.json({ ok: true });
}
