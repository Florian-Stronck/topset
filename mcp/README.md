# Topset MCP server

A local MCP server (stdio) so Claude Code can read the coaching data in the desktop app's
database, and write a week's prescription through the running app.

```
node mcp/topset-mcp.mts      # the server (Node 24 runs .mts as is; `npx tsx` also works)
node mcp/self-check.mts      # calls every tool once against the real database
```

Registered in a project's `.mcp.json`:

```json
{ "mcpServers": { "topset": { "command": "node", "args": ["C:/path/to/topset/mcp/topset-mcp.mts"] } } }
```

`TOPSET_DB` overrides the database (default `%APPDATA%\topset\topset.db`). It needs
`better-sqlite3`, already a dependency: run it from a checkout with `node_modules`.

**Data protection.** What a tool returns, athletes' health data included (bodyweight, injuries,
check-ins), goes to the AI provider your MCP client uses (for Claude Code: Anthropic, a US company).
As the coach you are the controller of that data: only connect it if your athletes' consent and your
agreement with that provider cover it.

## Read tools

| Tool | What it returns |
| --- | --- |
| `list_athletes` | id, name, unit, sex, competition maxes, active program |
| `get_athlete` | maxes, coach notes, drop-offs, RPE table (theirs, else the coach's), injuries, recent bodyweight, programs |
| `list_blocks` | phases: program, phase name, start/end date, weeks, the maxes the phase was written against, nutrition targets |
| `get_week` | by `athlete` + `date` or `blockId` + `week`: days with date, label, rest, moves, rows with prescription, `actualWeight`/`performedRpe`/`athleteNotes` and the logged sets |
| `list_meets` | meet entries with attempts; one athlete or all, optionally upcoming only |
| `get_messages` | the coach–athlete chat for a date range |

An athlete is named by id or by name (case ignored, unique prefix works). Weights are in
the athlete's unit. Which phase owns a date follows `programOn` in `src/lib/schedule.ts`.

**It never opens the live database.** Claude's desktop app is an MSIX package: a process it
starts that touches `%APPDATA%\topset` can end up with `topset.db` and its `-wal` on two sides
of Windows' file virtualisation, which is what corrupted the database five times in 2026. So
the server copies `topset.db` + `topset.db-wal` into its own temp folder whenever either
changes and reads the copy (a copy caught mid-write is taken again). Password hashes, reset
codes, athlete links (`accessToken`, `viewToken`) and push keys are never selected.

## Write tools

| Tool | Does |
| --- | --- |
| `set_week` | for each day given, its rows become exactly the rows listed (matched by position: changed in place, added, extra ones deleted; fields left out are cleared). Locks the week first (`lock`, default true). Rows with the athlete's results are never deleted or renamed. |
| `update_row` | some fields of one row, by id from `get_week` |
| `add_week` | a week at the end of a phase, as the grid's + Week |

All three are **dry runs unless `dryRun: false`**: they list what would change, so Claude can
show the coach first. They need Topset open (a build with `/api/mcp`); otherwise they say so.

## How writes work

The goal: Claude writes prescriptions into a week, a taper week say, and they reach the grid,
the athlete's phone and the coach's other computers like an edit made by hand.

### How a desktop edit travels

- The app only writes its local `topset.db`. `src/lib/sync.ts` pushes every 250 ms when
  `PRAGMA data_version` moves, which it does for writes by any connection, this app's or not.
- What goes up is found by diffing: each coach-owned row is hashed (`coachSignature`) and
  compared to the hash last sent, kept per row in `SyncSent`. New or changed rows go up whole,
  ids in `SyncSent` but no longer in the table go up as deletes. `SyncMeta.planRev` is how far
  this computer has read the server's `PlanChange` log (edits from other computers and from
  coaches the athlete is shared with).
- `ExerciseRow.actualWeight/performedRpe/athleteNotes` and `SetLog` are the athlete's; they
  only come down. The merged tables (`CoachMessage`, `BodyweightLog`, `Injury`, …) merge row by
  row on `updatedAt`, deletes as tombstones (`deletedAt`).
- Ids are cuids made by Prisma (`@default(cuid())`), there is no database default.
- `ExerciseRow.fromId` links a row to the same exercise in the week before; it is unique,
  progression rules walk it, and deleting a row hands its successor the deleted row's link.
- An edit to a week runs `syncWeeks` (`src/app/programming/actions.ts`): with the
  `syncWeeks` setting on, every unlocked later week is made the same, and progression rules
  rewrite the fields they drive. Locked weeks keep their own.

So a raw SQL write into `topset.db` from outside would sync (the diff finds it), but:

1. **It must not come from here.** Writing `%APPDATA%\topset` from a process Claude started is
   the corruption above. This alone rules out raw SQL from the MCP server.
2. It would skip the app's rules: `fitIntensity`, `fromId` relinking, `syncWeeks`, progression
   rules, the unique `(dayId, order)` slots, page revalidation.

### The app writes, the MCP server asks

`src/app/api/mcp/route.ts` is a local endpoint on the desktop app's own server
(`127.0.0.1:47315`), there only when `TOPSET_DESKTOP=1`. It runs the existing actions in
`src/app/programming/actions.ts` (`updateCell`, `updateRow`, `addRow`, `deleteRow`,
`updateDay`, `addWeek`, `setWeekLock`), so every write is the same as a click and sync, chains,
rules and the grid all follow. Each launch, `electron/main.js` makes a random key, hands it to
the server and writes `{ port, key }` to `topset-mcp.json` beside `topset.db`; the MCP server
reads that file (reading is safe) and sends the key as a bearer token, so no other page or
process can write. If Topset isn't running, the write tools say so: nothing is queued.

Tested end to end against a copy of the database with `next dev` (`TOPSET_DESKTOP=1`, sync
off): adding, changing and deleting rows, renaming a day, locking, a wrong key (401), bad
values refused.

Not offered: deleting phases or programs, changing maxes. The endpoint doesn't check shares:
an edit to an athlete shared with the coach as view/review is bounced by sync and comes back
as the server has it (`readOnlyAthletes` in `src/lib/sync.ts`).

Not done: an "edited by Claude" mark in the grid; messages to the athlete; an open grid page
shows the change on its next refresh.
