import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { assertCoach } from "@/lib/role";

const live = { where: { deletedAt: null } } as const;

/**
 * Everything kept about one athlete, as one JSON file: what the coach hands over when the
 * athlete asks for their data (GDPR access and portability). Photos and videos are listed,
 * not attached. The link's secret is left out.
 */
export async function GET(request: Request) {
  assertCoach();
  const id = new URL(request.url).searchParams.get("athleteId");
  if (!id) return NextResponse.json({ error: "athleteId is required" }, { status: 400 });

  const athlete = await prisma.athlete.findUnique({
    where: { id },
    omit: { accessToken: true, viewToken: true },
    include: {
      programs: {
        include: {
          phases: {
            orderBy: { order: "asc" },
            include: {
              weeks: {
                orderBy: { order: "asc" },
                include: { days: { orderBy: { index: "asc" }, include: { rows: { orderBy: { order: "asc" }, include: { logs: true, rules: true } } } } },
              },
            },
          },
        },
      },
      meets: { include: { attempts: true } },
      bodyweights: live,
      nutrition: live,
      injuries: live,
      questions: true,
      answers: live,
      messages: live,
      meetings: live,
      moves: live,
      meetTasks: live,
      videos: { ...live, omit: { storageKey: true } },
      photos: { ...live, omit: { storageKey: true } },
    },
  });
  if (!athlete) return NextResponse.json({ error: "No such athlete." }, { status: 404 });

  const name = `${athlete.name.replace(/[^\p{L}\p{N} _-]/gu, "").trim() || "athlete"} data ${new Date().toISOString().slice(0, 10)}.json`;
  return new NextResponse(JSON.stringify({ exportedAt: new Date().toISOString(), athlete }, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name.replace(/[^\x20-\x7e]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name)}`,
    },
  });
}
