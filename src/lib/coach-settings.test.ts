import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { AsyncLocalStorage } from "node:async_hooks";
import { createClient } from "@libsql/client";
import { migrateRemote } from "@/lib/cloud";

/**
 * On the server a coach's settings hold for their own request — in a server action or route
 * handler too, where React's render cache isn't there — and never leak into another's.
 */
test("server settings follow the request outside a render", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "topset-settings-"));
  const url = `file:${path.join(dir, "server.db")}`;
  const client = createClient({ url });
  await migrateRemote(client, path.join("prisma", "migrations"));
  await client.executeMultiple(`
    INSERT INTO "Coach" ("id", "username", "name", "settings") VALUES
      ('anna', 'anna', 'Anna', '{"language":"de","roundKg":5}'),
      ('ben', 'ben', 'Ben', '{"language":"fr","roundKg":1}');
  `);

  process.env.TURSO_DATABASE_URL = url;
  // What the Next server sets up before any of its request stores exist.
  Object.assign(globalThis, { AsyncLocalStorage });
  const { workUnitAsyncStorage } = await import("next/dist/server/app-render/work-unit-async-storage.external");
  const { loadSettings } = await import("@/lib/coach-settings");
  const { activeSettings, DEFAULTS } = await import("@/lib/settings");
  const { prisma } = await import("@/lib/prisma");

  // Two actions at once, each its own request store, as Next gives them.
  const action = (coachId: string) =>
    workUnitAsyncStorage.run({} as never, async () => {
      await loadSettings(coachId);
      await new Promise((r) => setTimeout(r, 5));
      // A helper further down asks again without naming the coach.
      const again = await loadSettings();
      return [activeSettings().language, again.roundKg] as const;
    });
  assert.deepEqual(await Promise.all([action("anna"), action("ben")]), [["de", 5], ["fr", 1]]);
  assert.equal(activeSettings(), DEFAULTS, "outside any request, nobody's");

  await prisma.$disconnect();
});
