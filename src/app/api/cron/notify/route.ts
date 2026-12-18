import { dropIdleSessions, sameSecret } from "@/lib/auth";
import { cloudClient, cloudPrimary } from "@/lib/cloud";
import { dailyNotices, flushPlanNotices } from "@/lib/push";
import { LOCK_MS } from "@/lib/coach-api";
import { purgeSignInTries, purgeTombstones } from "@/lib/retention";
import { purgeDownloadedMedia, storageConfig } from "@/lib/storage";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Every hour (vercel.json `schedules.notify`): training-day reminders and meets coming up for
 * the phones where it's 6 in the morning, and any plan change a coach left pending by closing
 * the app. Also deletes from storage the videos and photos coaches' desktop apps saved 30 days
 * ago. Vercel Schedules calls it with the server's `CRON_SECRET`; without one set, nobody can. Signed-in devices unused for 90 days
 * are signed out.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !sameSecret(request.headers.get("authorization") ?? "", `Bearer ${secret}`)) {
    return new Response(null, { status: 401 });
  }
  await flushPlanNotices();
  const daily = await dailyNotices();
  console.info("[topset] daily notices", daily);
  const config = storageConfig();
  let purged = 0;
  let forgotten = 0;
  if (cloudPrimary()) {
    const client = cloudClient();
    try {
      if (config) purged = await purgeDownloadedMedia(client, config);
      // Deleted athlete data and old sign-in tries (with their IP addresses) leave for good.
      forgotten = (await purgeTombstones(client, config)) + (await purgeSignInTries(client, LOCK_MS));
    } finally {
      client.close();
    }
  }
  const { count: signedOut } = await dropIdleSessions();
  return Response.json({ ok: true, ...daily, purged, forgotten, signedOut });
}
