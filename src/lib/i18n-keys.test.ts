import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import de from "@/lib/i18n/de";
import fr from "@/lib/i18n/fr";
import lb from "@/lib/i18n/lb";

// Every translated text must still appear in the code as a string literal: in a t() call, or
// in a table of labels that is translated at runtime. A key nothing uses is dead weight that
// ships to every browser in that language.
test("every translation key is still used in the code", () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!["node_modules", ".next", "i18n"].includes(e.name)) walk(p);
      } else if (/\.(ts|tsx|js|mjs|cjs|json)$/.test(e.name) && !e.name.endsWith(".test.ts")) files.push(p);
    }
  };
  for (const dir of ["src", "electron", "mcp", "scripts", "prisma"]) if (fs.existsSync(dir)) walk(dir);
  const code = files.map((f) => fs.readFileSync(f, "utf8")).join("\n");
  const used = (k: string) => [JSON.stringify(k), `'${k.replace(/'/g, "\\'")}'`, "`" + k + "`"].some((l) => code.includes(l));

  for (const [lang, dict] of Object.entries({ de, fr, lb })) {
    const dead = Object.keys(dict).filter((k) => !used(k));
    assert.deepEqual(dead, [], `${lang}: unused keys, delete them`);
  }
});
