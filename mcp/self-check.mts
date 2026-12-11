/**
 * Starts the Topset MCP server and calls every tool once against the real database (through
 * the server's own copy). Fails on any error, and on any secret in the output.
 *
 *   node mcp/self-check.mts
 */
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const server = spawn(process.execPath, [fileURLToPath(new URL("./topset-mcp.mts", import.meta.url))], {
  stdio: ["pipe", "pipe", "inherit"],
});
const waiting = new Map<number, (msg: { result?: Record<string, unknown>; error?: unknown }) => void>();
createInterface({ input: server.stdout! }).on("line", (line) => {
  const msg = JSON.parse(line);
  waiting.get(msg.id)?.(msg);
});
let next = 1;
function call(method: string, params: object = {}) {
  const id = next++;
  return new Promise<Record<string, unknown>>((resolve, reject) => {
    waiting.set(id, (msg) => (msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result!)));
    server.stdin!.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });
}
async function tool(name: string, args: object = {}) {
  const result = (await call("tools/call", { name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
  const text = result.content[0].text;
  assert.ok(!result.isError, `${name}: ${text}`);
  assert.doesNotMatch(text, /accessToken|viewToken|passwordHash|resetCodeHash|p256dh|"token"/, `${name} leaks a secret`);
  console.log(`ok ${name} (${text.length} chars)`);
  return JSON.parse(text);
}

const init = await call("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "self-check", version: "0" } });
assert.equal((init.serverInfo as { name: string }).name, "topset");
const { tools } = (await call("tools/list")) as { tools: { name: string }[] };
assert.deepEqual(tools.map((t) => t.name).sort(), ["add_week", "get_athlete", "get_messages", "get_week", "list_athletes", "list_blocks", "list_meets", "set_week", "update_row"]);

const athletes = await tool("list_athletes");
assert.ok(athletes.length > 0, "no athletes");
// The athlete with the most phases, so get_week has something to read.
let who = athletes[0];
let blocks: { id: string; startDate: string; weeks: number }[] = [];
for (const a of athletes) {
  const b = await tool("list_blocks", { athlete: a.id });
  if (b.length > blocks.length) [who, blocks] = [a, b];
}
const detail = await tool("get_athlete", { athlete: who.name });
assert.equal(detail.id, who.id);
if (blocks.length) {
  const last = blocks[blocks.length - 1];
  const byBlock = await tool("get_week", { blockId: last.id, week: 1 });
  assert.equal(byBlock.days.length > 0, true);
  const byDate = await tool("get_week", { athlete: who.id, date: byBlock.days[0].date });
  // Another program can own that date (the app's programOn); otherwise it is the same week.
  if (byDate.phase.id === last.id) assert.equal(byDate.weekId, byBlock.weekId);

  // Writes, as dry runs only: they say what would change and write nothing.
  const day = byBlock.days.find((d: { rest: boolean }) => !d.rest) ?? byBlock.days[0];
  const plan = await tool("set_week", {
    blockId: last.id,
    week: 1,
    lock: false,
    days: [{ date: day.date, rows: [{ exercise: "Self-check squat", sets: 3, reps: 2, intensity: 7 }] }],
  });
  assert.equal(plan.dryRun, true);
  assert.ok(plan.changes.length > 0, "set_week planned nothing");
  if (day.rows[0]) assert.equal((await tool("update_row", { rowId: day.rows[0].id, sets: 99 })).dryRun, true);
  assert.equal((await tool("add_week", { blockId: last.id })).dryRun, true);
}
await tool("list_meets");
await tool("list_meets", { athlete: who.id, upcoming: true });
await tool("get_messages", { athlete: who.id, from: "2000-01-01" });

const bad = (await call("tools/call", { name: "get_athlete", arguments: { athlete: "no such athlete zzz" } })) as { isError?: boolean };
assert.equal(bad.isError, true);
server.stdin!.end();
console.log("self-check passed");
