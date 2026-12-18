import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { createClient } from "@libsql/client";
import { migrateRemote } from "@/lib/cloud";

const MIGRATION = "20261217090000_coach_logo";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "topset-logo-migration-"));

// Windows can still hold the SQLite file after close; a leftover temp dir is harmless.
after(() => {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {}
});

test("a logo in the settings moves to its own column, and the settings keep only that there is one", async () => {
  const before = path.join(dir, "before");
  for (const name of fs.readdirSync(path.join("prisma", "migrations"))) {
    if (name >= MIGRATION || !name.match(/^\d/)) continue;
    fs.cpSync(path.join("prisma", "migrations", name), path.join(before, name), { recursive: true });
  }
  const client = createClient({ url: `file:${path.join(dir, "db.sqlite").replace(/\\/g, "/")}` });
  await migrateRemote(client, before);
  const logo = `data:image/png;base64,${"A".repeat(100_000)}`;
  await client.execute({
    sql: `INSERT INTO "Coach" ("id", "username", "name", "settings") VALUES ('a', 'a', 'A', ?), ('b', 'b', 'B', ?), ('c', 'c', 'C', 'not json')`,
    args: [JSON.stringify({ branding: { name: "Iron", logo }, decimals: 1 }), JSON.stringify({ branding: { logo: null } })],
  });
  await migrateRemote(client, path.join("prisma", "migrations"));

  const rows = (await client.execute(`SELECT "id", "logo", "settings" FROM "Coach" ORDER BY "id"`)).rows;
  assert.equal(rows[0].logo, logo);
  assert.deepEqual(JSON.parse(String(rows[0].settings)), { branding: { name: "Iron", logo: "stored" }, decimals: 1 });
  assert.equal(rows[1].logo, null);
  assert.deepEqual(JSON.parse(String(rows[1].settings)), { branding: { logo: null } });
  assert.deepEqual([rows[2].logo, rows[2].settings], [null, "not json"]);
  client.close();
});
