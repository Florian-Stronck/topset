import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

test("the sign-in token is sealed with the desktop's key, and an old clear one gets sealed", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "topset-cloud-token-"));
  const file = path.join(dir, "topset-cloud.json");
  process.env.TOPSET_CLOUD_FILE = file;
  process.env.TOPSET_CLOUD_KEY = crypto.randomBytes(32).toString("hex");
  const { readConfig, writeConfig } = await import("@/lib/sync");
  const config = { server: "https://x", token: "secret-token", coachId: "c", username: "u", name: "U", isAdmin: false };

  writeConfig(config);
  const saved = fs.readFileSync(file, "utf8");
  assert.ok(!saved.includes("secret-token"), "the file must not hold the token in clear");
  assert.equal(readConfig()?.token, "secret-token");

  // Written by an older version, in clear: read as before, then sealed.
  fs.writeFileSync(file, JSON.stringify(config));
  assert.equal(readConfig()?.token, "secret-token");
  assert.ok(!fs.readFileSync(file, "utf8").includes("secret-token"));

  // Another key (another Windows user): the token doesn't open, so not signed in.
  process.env.TOPSET_CLOUD_KEY = crypto.randomBytes(32).toString("hex");
  assert.equal(readConfig(), null);

  // No key at all (plain `next dev`): clear, as before.
  process.env.TOPSET_CLOUD_KEY = "";
  writeConfig(config);
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).token, "secret-token");
});
