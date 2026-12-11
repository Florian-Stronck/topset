import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createClient } from "@libsql/client";
import { migrateRemote } from "@/lib/cloud";
import { purgeDownloadedMedia } from "@/lib/storage";

const config = { endpoint: "https://acc.r2.cloudflarestorage.com", bucket: "topset", region: "auto", accessKeyId: "k", secretAccessKey: "s" };

test("deletes only files whose 30 days after download are up, then stops asking for them", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "topset-purge-"));
  const client = createClient({ url: `file:${path.join(dir, "server.db").replace(/\\/g, "/")}` });
  await migrateRemote(client, path.join("prisma", "migrations"));
  const now = Date.now();
  await client.executeMultiple(`
    INSERT INTO "Coach" ("id", "username", "name") VALUES ('me', 'me', 'Me');
    INSERT INTO "Athlete" ("id", "coachId", "name") VALUES ('a1', 'me', 'Ann');
    INSERT INTO "AthleteVideo" ("id", "athleteId", "rowId", "day", "name", "contentType", "size", "storageKey", "uploadedAt", "updatedAt", "purgeAt")
      VALUES ('due', 'a1', 'r1', '2026-09-26', 'a.mp4', 'video/mp4', 1, 'v/a1/r1/due.mp4', 1, 1, ${now - 1}),
             ('later', 'a1', 'r1', '2026-09-26', 'b.mp4', 'video/mp4', 1, 'v/a1/r1/later.mp4', 1, 1, ${now + 86_400_000}),
             ('never', 'a1', 'r1', '2026-09-26', 'c.mp4', 'video/mp4', 1, 'v/a1/r1/never.mp4', 1, 1, NULL);
    INSERT INTO "CheckinPhoto" ("id", "athleteId", "questionId", "day", "contentType", "size", "storageKey", "uploadedAt", "updatedAt", "purgeAt")
      VALUES ('photo', 'a1', 'q1', '2026-09-26', 'image/jpeg', 1, 'p/a1/photo.jpg', 1, 1, ${now - 1});
  `);

  const deleted: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    assert.equal(init?.method, "DELETE");
    deleted.push(new URL(String(url)).pathname);
    return new Response(null, { status: 204 });
  }) as typeof fetch;
  try {
    assert.equal(await purgeDownloadedMedia(client, config, now), 2);
    assert.deepEqual(deleted.sort(), ["/topset/p/a1/photo.jpg", "/topset/v/a1/r1/due.mp4"]);
    // Done ones are cleared, so the next morning asks for nothing.
    assert.equal(await purgeDownloadedMedia(client, config, now), 0);
    const left = await client.execute(`SELECT "id" FROM "AthleteVideo" WHERE "purgeAt" IS NOT NULL`);
    assert.deepEqual(left.rows.map((r) => r.id), ["later"]);
  } finally {
    globalThis.fetch = realFetch;
    client.close();
  }
});
