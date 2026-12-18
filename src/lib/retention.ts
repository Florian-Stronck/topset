import type { Client } from "@libsql/client";
import { SESSION_IDLE_MS } from "@/lib/auth";
import { deleteObject, type StorageConfig } from "@/lib/storage";

/**
 * Deleted athlete data leaves the server for good once every computer has heard of the
 * delete. A delete is kept as a tombstone (`deletedAt`) so sync carries it; a computer that
 * missed it for this long has been signed out (SESSION_IDLE_MS) and takes the server's copy
 * when it signs in again, so it can't bring the row back.
 */
export const TOMBSTONE_MS = SESSION_IDLE_MS + 10 * 24 * 60 * 60 * 1000;

/** Every table that deletes by tombstone; the media ones also hold a file in storage. */
const TOMBSTONED = [
  "AthleteConsent",
  "AthleteVideo",
  "BodyweightLog",
  "CheckinAnswer",
  "CheckinPhoto",
  "CoachMessage",
  "Injury",
  "MeetTask",
  "Meeting",
  "NutritionLog",
  "SessionMove",
];
const MEDIA = new Set(["AthleteVideo", "CheckinPhoto"]);

/** `column` before `at`, whether the row's driver stored the time as ISO text or as epoch ms. */
const before = (column: string) =>
  `(("${column}" GLOB '[0-9][0-9][0-9][0-9]-*' AND "${column}" < ?) OR (typeof("${column}") IN ('integer', 'real') AND "${column}" < ?))`;

/** Hard-deletes tombstones older than TOMBSTONE_MS (and their files, if a delete missed one). */
export async function purgeTombstones(client: Client, storage: StorageConfig | null, now = Date.now()): Promise<number> {
  const cutoff = now - TOMBSTONE_MS;
  const args = [new Date(cutoff).toISOString(), cutoff];
  let purged = 0;
  for (const table of TOMBSTONED) {
    const where = `"deletedAt" IS NOT NULL AND ${before("deletedAt")}`;
    if (MEDIA.has(table) && storage) {
      const rs = await client.execute({ sql: `SELECT "storageKey" FROM "${table}" WHERE ${where}`, args });
      const keys = rs.rows.map((r) => String(r.storageKey));
      // Deleting a file that is already gone is fine: this only retries ones a delete missed.
      for (let i = 0; i < keys.length; i += 10) await Promise.allSettled(keys.slice(i, i + 10).map((key) => deleteObject(storage, key)));
    }
    purged += (await client.execute({ sql: `DELETE FROM "${table}" WHERE ${where}`, args })).rowsAffected;
  }
  return purged;
}

/**
 * Sign-in tries hold the caller's IP address; once the lockout window has passed they mean
 * nothing, so they go instead of piling up.
 */
export async function purgeSignInTries(client: Client, lockMs: number, now = Date.now()): Promise<number> {
  const cutoff = now - lockMs;
  return (await client.execute({ sql: `DELETE FROM "LoginAttempt" WHERE ${before("lastAt")}`, args: [new Date(cutoff).toISOString(), cutoff] })).rowsAffected;
}
