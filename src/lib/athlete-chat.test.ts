import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createClient } from "@libsql/client";
import { migrateRemote } from "@/lib/cloud";

/** The open chat asks only for what changed: new, edited, read and deleted messages, by `updatedAt`. */
test("the chat's changed-since list", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "topset-chat-"));
  const url = `file:${path.join(dir, "server.db")}`;
  const client = createClient({ url });
  await migrateRemote(client, path.join("prisma", "migrations"));
  await client.executeMultiple(`
    INSERT INTO "Coach" ("id", "username", "name") VALUES ('anna', 'anna', 'Anna');
    INSERT INTO "Athlete" ("id", "coachId", "name") VALUES ('a1', 'anna', 'Ath');
  `);

  process.env.TURSO_DATABASE_URL = url;
  const { prisma } = await import("@/lib/prisma");
  const { inboxFor } = await import("@/lib/athlete-queries");

  const old = new Date("2026-10-01T08:00:00Z");
  for (const [i, id] of ["m1", "m2", "m3"].entries()) {
    await prisma.coachMessage.create({ data: { id, athleteId: "a1", day: "2026-10-01", body: id, createdAt: new Date(old.getTime() + i) } });
  }
  await prisma.coachMessage.updateMany({ where: {}, data: { updatedAt: old } });
  const since = new Date("2026-10-01T09:00:00Z");
  assert.deepEqual(await inboxFor("a1", undefined, since), [], "nothing changed");

  await prisma.coachMessage.update({ where: { id: "m1" }, data: { body: "edited" } });
  await prisma.coachMessage.updateMany({ where: { id: "m2" }, data: { readAt: new Date() } });
  await prisma.coachMessage.updateMany({ where: { id: "m3" }, data: { deletedAt: new Date() } });
  await prisma.coachMessage.create({ data: { id: "m4", athleteId: "a1", sender: "athlete", day: "2026-10-01", body: "new" } });

  const changes = await inboxFor("a1", undefined, since);
  assert.deepEqual(
    changes.map((m) => [m.id, m.body, m.read, m.deleted ?? false]),
    [
      ["m1", "edited", false, false],
      ["m2", "m2", true, false],
      ["m3", "m3", false, true],
      ["m4", "new", false, false],
    ],
  );
  // The whole list still leaves deleted messages out.
  assert.deepEqual((await inboxFor("a1")).map((m) => m.id), ["m1", "m2", "m4"]);
  await prisma.$disconnect();
});
