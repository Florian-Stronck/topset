import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createClient } from "@libsql/client";
import { migrateRemote } from "@/lib/cloud";
import { purgeSignInTries, purgeTombstones, TOMBSTONE_MS } from "@/lib/retention";

const config = { endpoint: "https://acc.r2.cloudflarestorage.com", bucket: "topset", region: "auto", accessKeyId: "k", secretAccessKey: "s" };

test("old tombstones and sign-in tries leave the server; recent ones and live rows stay", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "topset-retention-"));
  const client = createClient({ url: `file:${path.join(dir, "server.db").replace(/\\/g, "/")}` });
  await migrateRemote(client, path.join("prisma", "migrations"));
  const now = Date.parse("2027-06-01T00:00:00Z");
  const old = now - TOMBSTONE_MS - 1000;
  const recent = now - 1000;
  const iso = (ms: number) => new Date(ms).toISOString();
  await client.executeMultiple(`
    INSERT INTO "Coach" ("id", "username", "name") VALUES ('c', 'c', 'C');
    INSERT INTO "Athlete" ("id", "coachId", "name") VALUES ('a', 'c', 'Ann');
    INSERT INTO "BodyweightLog" ("id", "athleteId", "day", "weight", "updatedAt", "deletedAt") VALUES
      ('old-iso', 'a', '2026-01-01', 70, '${iso(old)}', '${iso(old)}'),
      ('old-ms', 'a', '2026-01-02', 71, ${old}, ${old}),
      ('recent', 'a', '2026-01-03', 72, '${iso(recent)}', '${iso(recent)}'),
      ('live', 'a', '2026-01-04', 73, '${iso(old)}', NULL);
    INSERT INTO "CheckinPhoto" ("id", "athleteId", "questionId", "day", "contentType", "size", "storageKey", "uploadedAt", "updatedAt", "deletedAt")
      VALUES ('p-old', 'a', 'q', '2026-01-01', 'image/jpeg', 1, 'p/a/old.jpg', 1, 1, ${old}),
             ('p-new', 'a', 'q', '2026-01-02', 'image/jpeg', 1, 'p/a/new.jpg', 1, 1, ${recent});
    INSERT INTO "LoginAttempt" ("key", "tries", "lastAt") VALUES ('ip:1.1.1.1', 3, '${iso(now - 60 * 60 * 1000)}'), ('ip:2.2.2.2', 1, '${iso(now - 60 * 1000)}');
  `);

  const deleted: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL) => {
    deleted.push(new URL(String(url)).pathname);
    return new Response(null, { status: 204 });
  }) as typeof fetch;
  try {
    assert.equal(await purgeTombstones(client, config, now), 3, "two old weigh-ins and the old photo");
    const ids = async (table: string) => (await client.execute(`SELECT "id" FROM "${table}" ORDER BY "id"`)).rows.map((r) => r.id);
    assert.deepEqual(await ids("BodyweightLog"), ["live", "recent"]);
    assert.deepEqual(await ids("CheckinPhoto"), ["p-new"]);
    assert.deepEqual(deleted, ["/topset/p/a/old.jpg"], "the old photo's file is deleted again, in case the first try missed");

    assert.equal(await purgeSignInTries(client, 15 * 60 * 1000, now), 1);
    assert.deepEqual((await client.execute(`SELECT "key" FROM "LoginAttempt"`)).rows.map((r) => r.key), ["ip:2.2.2.2"]);
  } finally {
    globalThis.fetch = realFetch;
    client.close();
  }
});
