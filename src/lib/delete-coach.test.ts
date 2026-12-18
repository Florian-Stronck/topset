import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createClient } from "@libsql/client";
import { migrateRemote } from "@/lib/cloud";
import { applyPush, deleteCoach } from "@/lib/sync-server";

const config = { endpoint: "https://acc.r2.cloudflarestorage.com", bucket: "topset", region: "auto", accessKeyId: "k", secretAccessKey: "s" };

test("deleting a coach removes their athletes' files in storage and their plan change log", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "topset-delete-coach-"));
  const client = createClient({ url: `file:${path.join(dir, "server.db").replace(/\\/g, "/")}` });
  await migrateRemote(client, path.join("prisma", "migrations"));
  await client.executeMultiple(`
    INSERT INTO "Coach" ("id", "username", "name") VALUES ('me', 'me', 'Me'), ('you', 'you', 'You');
    INSERT INTO "Athlete" ("id", "coachId", "name") VALUES ('a1', 'me', 'Ann'), ('b1', 'you', 'Ben');
    INSERT INTO "AthleteVideo" ("id", "athleteId", "rowId", "day", "name", "contentType", "size", "storageKey", "uploadedAt", "updatedAt")
      VALUES ('v1', 'a1', 'r1', '2026-09-26', 'a.mp4', 'video/mp4', 1, 'v/a1/v1.mp4', 1, 1),
             ('v2', 'b1', 'r2', '2026-09-26', 'b.mp4', 'video/mp4', 1, 'v/b1/v2.mp4', 1, 1);
    INSERT INTO "CheckinPhoto" ("id", "athleteId", "questionId", "day", "contentType", "size", "storageKey", "uploadedAt", "updatedAt")
      VALUES ('p1', 'a1', 'q1', '2026-09-26', 'image/jpeg', 1, 'p/a1/p1.jpg', 1, 1);
    INSERT INTO "PlanChange" ("coachId", "table", "rowId", "athleteId", "at") VALUES ('me', 'Day', 'd1', 'a1', 0), ('you', 'Day', 'd2', 'b1', 0);
    INSERT INTO "PlanNotice" ("athleteId", "coachId") VALUES ('a1', 'me'), ('b1', 'you');
  `);

  const deleted: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    assert.equal(init?.method, "DELETE");
    deleted.push(new URL(String(url)).pathname);
    return new Response(null, { status: 204 });
  }) as typeof fetch;
  try {
    await deleteCoach(client, "me", config);
    assert.deepEqual(deleted.sort(), ["/topset/p/a1/p1.jpg", "/topset/v/a1/v1.mp4"]);
    const left = async (table: string) => (await client.execute(`SELECT "coachId" FROM "${table}"`)).rows.map((r) => r.coachId);
    assert.deepEqual(await left("PlanChange"), ["you"]);
    assert.deepEqual(await left("PlanNotice"), ["you"]);
  } finally {
    globalThis.fetch = realFetch;
    client.close();
  }
});

test("deleting one athlete from the desktop takes their files, phones and plan notices too", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "topset-delete-athlete-"));
  const client = createClient({ url: `file:${path.join(dir, "server.db").replace(/\\/g, "/")}` });
  await migrateRemote(client, path.join("prisma", "migrations"));
  await client.executeMultiple(`
    INSERT INTO "Coach" ("id", "username", "name") VALUES ('me', 'me', 'Me');
    INSERT INTO "Athlete" ("id", "coachId", "name") VALUES ('a1', 'me', 'Ann'), ('a2', 'me', 'Bea');
    INSERT INTO "AthleteVideo" ("id", "athleteId", "rowId", "day", "name", "contentType", "size", "storageKey", "uploadedAt", "updatedAt")
      VALUES ('v1', 'a1', 'r1', '2026-09-26', 'a.mp4', 'video/mp4', 1, 'v/a1/v1.mp4', 1, 1),
             ('v2', 'a2', 'r2', '2026-09-26', 'b.mp4', 'video/mp4', 1, 'v/a2/v2.mp4', 1, 1);
    INSERT INTO "PushSubscription" ("id", "athleteId", "token", "endpoint", "p256dh", "auth") VALUES
      ('s1', 'a1', 't1', 'https://push/1', 'k', 'a'), ('s2', 'a2', 't2', 'https://push/2', 'k', 'a');
    INSERT INTO "PlanNotice" ("athleteId", "coachId") VALUES ('a1', 'me'), ('a2', 'me');
  `);
  Object.assign(process.env, { TOPSET_R2_ACCOUNT_ID: "acc", TOPSET_VIDEO_BUCKET: "topset", TOPSET_VIDEO_ACCESS_KEY_ID: "k", TOPSET_VIDEO_SECRET_ACCESS_KEY: "s" });

  const deleted: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL) => {
    deleted.push(new URL(String(url)).pathname);
    return new Response(null, { status: 204 });
  }) as typeof fetch;
  try {
    assert.equal(await applyPush(client, "me", { tables: { Athlete: { upsert: [], remove: ["a1"] } }, athlete: [] }), null);
    assert.deepEqual(deleted, ["/topset/v/a1/v1.mp4"], "Ann's video file, not Bea's");
    const left = async (table: string) => (await client.execute(`SELECT "athleteId" FROM "${table}" ORDER BY 1`)).rows.map((r) => r.athleteId);
    assert.deepEqual(await left("AthleteVideo"), ["a2"]);
    assert.deepEqual(await left("PushSubscription"), ["a2"]);
    assert.deepEqual(await left("PlanNotice"), ["a2"]);
  } finally {
    globalThis.fetch = realFetch;
    client.close();
  }
});
