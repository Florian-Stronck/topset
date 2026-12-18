// The desktop app as a test copy against the staging server: `npm run desktop:staging [branch]`.
// Builds the current code, then opens Electron with its own database in .staging/ (never the
// real Topset's data), syncing with the branch's Vercel preview on the psc-staging database.
import { execSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const dir = path.resolve(".staging");
fs.mkdirSync(dir, { recursive: true });

const branch = process.argv[2] || execSync("git branch --show-current").toString().trim();
if (branch === "master" || branch.startsWith("claude/")) {
  console.error(`"${branch}" has no preview (master is production; claude/* doesn't build). Pass a branch: npm run desktop:staging my-branch`);
  process.exit(1);
}
const slug = branch.toLowerCase().replace(/[^a-z0-9]/g, "-");
const server = `https://psc-git-${slug}-pcs25.vercel.app`;

// Previews sit behind Vercel Authentication; the desktop sync gets through with the project's
// "Protection Bypass for Automation" secret, kept in .staging/bypass (git-ignored).
const bypassFile = path.join(dir, "bypass");
const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET || (fs.existsSync(bypassFile) ? fs.readFileSync(bypassFile, "utf8").trim() : "");
if (!bypass) {
  console.error(`No bypass secret. Vercel → psc → Settings → Deployment Protection → Protection Bypass for Automation → Add,\nthen save it in ${bypassFile}`);
  process.exit(1);
}

// Signed in once, kept for good: every branch's preview shares the staging database, so the
// saved session works on all of them and only the address has to follow the branch.
const cloudFile = path.join(dir, "topset-cloud.json");
if (fs.existsSync(cloudFile)) {
  const cloud = JSON.parse(fs.readFileSync(cloudFile, "utf8"));
  if (cloud.server !== server) {
    console.log(`Switching the test copy's server: ${cloud.server} → ${server}`);
    fs.writeFileSync(cloudFile, JSON.stringify({ ...cloud, server }, null, 2));
  }
}

if (!process.argv.includes("--no-build")) {
  execSync("npx next build && node scripts/prepare-desktop.mjs", { stdio: "inherit" });
}

console.log(`
Topset test copy
  Database:  ${path.join(dir, "topset.db")}
  Server:    ${server}
  Sign in:   coach / 12345678  (Settings → Account, first time only)
`);

const electron = spawn("npx", ["electron", "."], {
  stdio: "inherit",
  shell: true,
  env: { ...process.env, TOPSET_TEST_DIR: dir, VERCEL_AUTOMATION_BYPASS_SECRET: bypass },
});
electron.on("exit", (code) => process.exit(code ?? 0));
