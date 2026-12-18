import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { AsyncLocalStorage } from "node:async_hooks";
import { createClient } from "@libsql/client";
import webpush from "web-push";
import { migrateRemote } from "@/lib/cloud";

/**
 * The morning run: training today on each phone's own calendar, meet reminders on the right
 * day, and each coach's settings for their own athletes while several are worked on at once.
 */
test("daily notices go to the right phones, on their own day, in their coach's settings", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "topset-push-"));
  const url = `file:${path.join(dir, "server.db").replace(/\\/g, "/")}`;
  const client = createClient({ url });
  await migrateRemote(client, path.join("prisma", "migrations"));
  // As Prisma writes DateTime to SQLite: ISO text, which date filters compare against.
  const mon = "'2026-03-09T00:00:00.000+00:00'";
  const good = (meet: string) =>
    ["SQUAT", "BENCH", "DEADLIFT"]
      .flatMap((lift, i) => [1, 2, 3].map((n) => `('${meet}-${lift}-${n}', '${meet}', '${lift}', ${n}, ${100 + i * 50 + n * 10}, 'GOOD')`))
      .join(", ");
  await client.executeMultiple(`
    INSERT INTO "Coach" ("id", "username", "name", "settings", "disabledAt") VALUES
      ('anna', 'anna', 'Anna', '{}', NULL),
      ('ben', 'ben', 'Ben', '{"totalLifts":["BENCH"]}', NULL),
      ('gone', 'gone', 'Gone', '{}', 0);
    INSERT INTO "Athlete" ("id", "coachId", "name", "accessToken") VALUES
      ('a1', 'anna', 'Ann', 'tokA'), ('b1', 'ben', 'Bob', 'tokB'), ('c1', 'gone', 'Cat', 'tokC'), ('d1', 'anna', 'Dan', NULL);
    INSERT INTO "Program" ("id", "athleteId", "name") VALUES ('p1', 'a1', 'Plan');
    INSERT INTO "Block" ("id", "athleteId", "programId", "phase", "startDate") VALUES ('b1', 'a1', 'p1', 'Base', ${mon});
    INSERT INTO "Week" ("id", "blockId", "order") VALUES ('w1', 'b1', 1);
    INSERT INTO "Day" ("id", "weekId", "index", "label") VALUES ('mon', 'w1', 0, 'Mon'), ('tue', 'w1', 1, 'Tue');
    INSERT INTO "ExerciseRow" ("id", "dayId", "order", "target", "exercise") VALUES ('r1', 'mon', 0, '', ''), ('r2', 'tue', 0, 'Squat', 'Squat');
    INSERT INTO "Competition" ("id", "coachId", "name", "date") VALUES ('ca', 'anna', 'Open', ${mon}), ('cb', 'ben', 'Cup', ${mon});
    INSERT INTO "Meet" ("id", "athleteId", "name", "date", "competitionId", "reminders") VALUES
      ('ma', 'a1', 'Open', ${mon}, 'ca', '{"on":{"results":true}}'),
      ('mb', 'b1', 'Cup', ${mon}, 'cb', '{"on":{"results":true}}');
    INSERT INTO "Attempt" ("id", "meetId", "lift", "number", "weight", "result") VALUES ${good("ma")}, ${good("mb")};
    INSERT INTO "PushSubscription" ("id", "athleteId", "token", "endpoint", "p256dh", "auth", "timeZone", "reminder", "meets") VALUES
      ('lux', 'a1', 'tokA', 'https://push/lux', 'k', 'a', 'Europe/Luxembourg', 1, 1),
      ('la', 'a1', 'tokA', 'https://push/la', 'k', 'a', 'America/Los_Angeles', 1, 1),
      ('mute', 'a1', 'tokA', 'https://push/mute', 'k', 'a', 'Europe/Luxembourg', 0, 0),
      ('old', 'a1', 'stale', 'https://push/old', 'k', 'a', 'Europe/Luxembourg', 1, 1),
      ('bob', 'b1', 'tokB', 'https://push/bob', 'k', 'a', 'Europe/Luxembourg', 1, 1),
      ('cat', 'c1', 'tokC', 'https://push/cat', 'k', 'a', 'Europe/Luxembourg', 1, 1),
      ('dan', 'd1', 'tokD', 'https://push/dan', 'k', 'a', 'Europe/Luxembourg', 1, 1);
  `);

  process.env.TURSO_DATABASE_URL = url;
  const keys = webpush.generateVAPIDKeys();
  process.env.TOPSET_VAPID_PUBLIC_KEY = keys.publicKey;
  process.env.TOPSET_VAPID_PRIVATE_KEY = keys.privateKey;
  process.env.TOPSET_VAPID_SUBJECT = "mailto:test@example.com";
  Object.assign(globalThis, { AsyncLocalStorage });
  const { workUnitAsyncStorage } = await import("next/dist/server/app-render/work-unit-async-storage.external");
  const { dailyNotices } = await import("@/lib/push");
  const { prisma } = await import("@/lib/prisma");

  const got: string[] = [];
  const deliver = async (subs: { id: string }[], p: { title: string; body: string; tag: string }) => {
    // Yields, so the athletes' runs interleave the way real sends do.
    await new Promise((r) => setTimeout(r, 1));
    for (const s of subs) got.push(`${s.id} ${p.tag} | ${p.title} | ${p.body}`);
  };
  const run = (at: string) => workUnitAsyncStorage.run({} as never, () => dailyNotices(new Date(at), deliver as never));

  // 05:00 UTC on Tuesday is 06:00 in Luxembourg: its phones get their morning. Los Angeles
  // (22:00 Monday there) gets nothing yet.
  const result = await run("2026-03-10T05:00:00Z");
  assert.deepEqual(got.sort(), [
    "bob meet-mb-results | Your results from Cup | Total 180 kg: Bench 180.",
    "lux meet-ma-results | Your results from Open | Total 540 kg: Squat 130, Bench 180, Deadlift 230.",
    "lux today-2026-03-10 | Training today: Tue | Plan, week 1. Tap to see your session.",
  ]);
  assert.deepEqual(result, { sent: 3, skipped: 2, failed: 0 }, "Cat's coach is off, Dan has no link");

  // 13:00 UTC on Monday is 06:00 in Los Angeles, meet day there: nothing to train, but the
  // meet-morning note. Luxembourg (14:00) gets nothing.
  got.length = 0;
  assert.deepEqual(await run("2026-03-09T13:00:00Z"), { sent: 1, skipped: 0, failed: 0 });
  assert.deepEqual(got, ["la meet-ma-morning | Meet day: Open | Trust your openers."]);

  // Any other hour sends nothing.
  got.length = 0;
  assert.deepEqual(await run("2026-03-10T09:00:00Z"), { sent: 0, skipped: 0, failed: 0 });
  assert.deepEqual(got, []);

  await prisma.$disconnect();
});
