import { sameSecret } from "@/lib/auth";
import { cloudClient, cloudPrimary } from "@/lib/cloud";
import { dailyNotices, flushPlanNotices } from "@/lib/push";
import { purgeDownloadedMedia, storageConfig } from "@/lib/storage";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Once a morning (vercel.json, 05:00 UTC): training-day reminders, meets coming up, and any
 * plan change a coach left pending by closing the app. Also deletes from storage the videos
 * and photos coaches' desktop apps saved 30 days ago. Vercel Cron calls it with the
 * server's `CRON_SECRET`; without one set, nobody can.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !sameSecret(request.headers.get("authorization") ?? "", `Bearer ${secret}`)) {
    return new Response(null, { status: 401 });
  }
  await flushPlanNotices();
  const { sent } = await dailyNotices();
  const config = storageConfig();
  let purged = 0;
  if (config && cloudPrimary()) {
    const client = cloudClient();
    try {
      purged = await purgeDownloadedMedia(client, config);
    } finally {
      client.close();
    }
  }
  return Response.json({ ok: true, sent, purged });
}
