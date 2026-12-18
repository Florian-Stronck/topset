import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createClient } from "@libsql/client";
import { migrateRemote } from "@/lib/cloud";

test("sign-in lockout: per address, per address across names, per name from anywhere", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "topset-lockout-"));
  const url = `file:${path.join(dir, "server.db").replace(/\\/g, "/")}`;
  const client = createClient({ url });
  await migrateRemote(client, path.join("prisma", "migrations"));
  client.close();
  process.env.TURSO_DATABASE_URL = url;
  const { allowSignIn, allowTry, clearSignIn } = await import("@/lib/coach-api");
  const { prisma } = await import("@/lib/prisma");

  const tries = async (n: number, name: string, ip: string) => {
    let last = true;
    for (let i = 0; i < n; i++) last = await allowSignIn(name, ip);
    return last;
  };

  // Ten wrong tries from one address are allowed; the eleventh is not.
  assert.equal(await tries(10, "anna", "1.1.1.1"), true);
  assert.equal(await allowSignIn("anna", "1.1.1.1"), false);
  // Anna herself, from another address, still gets in: a stranger can't lock her out.
  assert.equal(await allowSignIn("anna", "2.2.2.2"), true);

  // A right password starts her counts again.
  await clearSignIn("anna", "1.1.1.1");
  assert.equal(await allowSignIn("anna", "1.1.1.1"), true);

  // One address trying a password on many names stops at fifty.
  for (let i = 0; i < 50; i++) await allowSignIn(`user${i}`, "3.3.3.3");
  assert.equal(await allowSignIn("one-more", "3.3.3.3"), false);

  // The lock lifts once 15 minutes pass without a try.
  for (let i = 0; i < 11; i++) await allowTry("k");
  assert.equal(await allowTry("k"), false);
  await prisma.loginAttempt.updateMany({ where: { key: "k" }, data: { lastAt: new Date(Date.now() - 16 * 60 * 1000) } });
  assert.equal(await allowTry("k"), true);

  await prisma.$disconnect();
});
