import { cloudClient } from "@/lib/cloud";
import { ownedIdsSql } from "@/lib/coach-scope";
import { body, fail, json, withCoach } from "@/lib/coach-api";
import { presign, storageConfig } from "@/lib/storage";

export const dynamic = "force-dynamic";

/** How long a download link works: long enough for a big file on a slow line. */
const DOWNLOAD_LINK_SECONDS = 60 * 60;
const MAX_IDS = 100;
/** How long storage keeps a file once a desktop app has its copy. */
const KEEP_AFTER_DOWNLOAD_MS = 30 * 86_400_000;

const idList = (value: unknown) =>
  Array.isArray(value) ? value.filter((id): id is string => typeof id === "string").slice(0, MAX_IDS) : [];

/**
 * Download links for videos and check-in photos the coach's athletes sent, for their
 * desktop app to keep a copy: `{ ids }` in, `{ urls: { id: link } }` out. Only the coach's own athletes' files
 * that finished uploading and weren't taken back get one; the file's place in storage is
 * read from the server's row, never taken from the request.
 *
 * `{ downloaded: ids }` tells the server the app has saved those files: each one's `purgeAt`
 * is set 30 days out, the first time only, and the daily cron deletes it from storage then.
 * Only the athlete's own coach counts: a coach they're shared with doesn't start the clock.
 */
export async function POST(request: Request) {
  return withCoach(request, async (coach) => {
    const config = storageConfig();
    if (!config) return json({ ok: true, urls: {} });
    const payload = await body<{ ids?: unknown; downloaded?: unknown }>(request);
    const downloaded = idList(payload?.downloaded);
    if (downloaded.length > 0) {
      const client = cloudClient();
      try {
        const marks = downloaded.map(() => "?").join(", ");
        await client.batch(
          ["AthleteVideo", "CheckinPhoto"].map((table) => ({
            sql:
              `UPDATE "${table}" SET "purgeAt" = ? WHERE "purgeAt" IS NULL AND "id" IN (${marks}) ` +
              `AND "id" IN (${ownedIdsSql(table)})`,
            args: [Date.now() + KEEP_AFTER_DOWNLOAD_MS, ...downloaded, coach.id],
          })),
          "write",
        );
      } finally {
        client.close();
      }
      return json({ ok: true });
    }
    const ids = idList(payload?.ids);
    if (ids.length === 0) return fail("No videos asked for.");

    const client = cloudClient();
    try {
      const pick = (table: string) =>
        `SELECT "id", "storageKey" FROM "${table}" WHERE "id" IN (${ids.map(() => "?").join(", ")}) ` +
        `AND "uploadedAt" IS NOT NULL AND "deletedAt" IS NULL AND "id" IN (${ownedIdsSql(table, true)})`;
      const rs = await client.execute({
        sql: `${pick("AthleteVideo")} UNION ALL ${pick("CheckinPhoto")}`,
        args: [...ids, coach.id, ...ids, coach.id],
      });
      const urls: Record<string, string> = {};
      for (const row of rs.rows) {
        urls[String(row.id)] = presign(config, { method: "GET", key: String(row.storageKey), expiresIn: DOWNLOAD_LINK_SECONDS });
      }
      return json({ ok: true, urls });
    } finally {
      client.close();
    }
  });
}
