"use strict";

const { app, BrowserWindow, Menu, Tray, shell, dialog, ipcMain, nativeImage, safeStorage } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const net = require("node:net");
const { fork } = require("node:child_process");
const crypto = require("node:crypto");

const { migrate, ensureCoach } = require("./migrate");

const dev = !app.isPackaged;

/**
 * A test copy against the staging server (`npm run desktop:staging`): its own database and
 * Electron profile in this folder, never %APPDATA%, so it runs beside the real Topset and
 * can't touch its data. Before the single-instance lock, which lives in the profile.
 */
const testDir = dev && process.env.TOPSET_TEST_DIR ? path.resolve(process.env.TOPSET_TEST_DIR) : null;
if (testDir) app.setPath("userData", path.join(testDir, "electron"));

/** Started by Windows at sign-in: runs in the tray, synced and ready, until the coach opens it. */
const startHidden = process.argv.includes("--hidden");

/**
 * One Topset at a time: two would run two servers on one database. A second launch (the
 * Start menu while it sits in the tray) brings the running one forward instead.
 */
const primary = app.requestSingleInstanceLock();
if (!primary) app.quit();
app.on("second-instance", () => showWindow());


/**
 * Where the training data lives: %APPDATA%\Topset, which installer updates never touch.
 * A folder from the old zip build that already has its database beside Topset.exe keeps
 * using it there. `PORTABLE_EXECUTABLE_DIR` is set by the even older single-file build,
 * whose exe ran from a temporary unpack directory.
 */
function beside() {
  return path.join(process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(app.getPath("exe")), "topset.db");
}

function databaseFile() {
  if (testDir) return path.join(testDir, "topset.db");
  if (dev) return path.join(app.getAppPath(), "dev.db");
  if (fs.existsSync(beside())) return beside();
  return path.join(app.getPath("appData"), "Topset", "topset.db");
}

/** A path inside the app's own code — the main process and what it loads directly. */
function appFile(...segments) {
  return path.join(app.getAppPath(), ...segments);
}

// The built site and its migrations live under dot-directories in the source tree, which
// the packager's file globs skip. Packaged, they are copied in beside the app instead.
const serverDir = app.isPackaged
  ? path.join(process.resourcesPath, "server")
  : appFile(".next", "standalone");

const migrationsDir = app.isPackaged
  ? path.join(process.resourcesPath, "migrations")
  : appFile("prisma", "migrations");

/**
 * The coach's sign-in to a Topset server, if any: kept beside the database file rather than
 * in it, so a backup never carries it.
 */
function cloudFile() {
  return path.join(path.dirname(databaseFile()), "topset-cloud.json");
}

/**
 * The key the sign-in token in topset-cloud.json is sealed with (see `readConfig` in sync.ts),
 * kept beside it encrypted by Windows for this user: copied to another account or computer,
 * neither file opens. Made on first start; null where the OS can't encrypt (the token then
 * stays in clear, as before).
 */
function cloudKey() {
  if (!safeStorage.isEncryptionAvailable()) return null;
  const file = path.join(path.dirname(databaseFile()), "topset-cloud.key");
  try {
    if (fs.existsSync(file)) return safeStorage.decryptString(fs.readFileSync(file));
  } catch (error) {
    // Unreadable (another Windows user's, say): the sealed token can't open, so the coach signs
    // in again, under a new key.
    console.error("[topset] cloud key unreadable, making a new one", error);
  }
  try {
    const key = crypto.randomBytes(32).toString("hex");
    fs.writeFileSync(file, safeStorage.encryptString(key));
    return key;
  } catch (error) {
    console.error("[topset] cloud key", error);
    return null;
  }
}

/**
 * Before coach accounts, this file held the cloud database's own address and key. Nothing
 * reads those any more, and a key to every coach's data has no business on a desktop.
 */
function dropLegacyCloudKey() {
  try {
    const stored = JSON.parse(fs.readFileSync(cloudFile(), "utf8"));
    if (stored && stored.url && !stored.server) fs.rmSync(cloudFile(), { force: true });
  } catch {}
}

/**
 * The Topset server sleeps when nobody has used it for a while, and its first answer then
 * takes seconds. Knocking as the app launches wakes it while the database and the local
 * server get ready, so the first sync gets a quick answer. The reply doesn't matter.
 */
function wakeServer() {
  try {
    const { server, token } = JSON.parse(fs.readFileSync(cloudFile(), "utf8"));
    if (!server || !token) return;
    fetch(`${String(server).replace(/\/+$/, "")}/api/coach/sync?part=access`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(15000),
    }).catch(() => {});
  } catch {}
}

/**
 * The shell's own settings — zoom, starting with Windows — beside the database, so the app
 * opens the way it was left. Each write keeps the others.
 */
function shellSettingsFile() {
  return path.join(path.dirname(databaseFile()), "topset-settings.json");
}

function readShellSettings() {
  try {
    const parsed = JSON.parse(fs.readFileSync(shellSettingsFile(), "utf8"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeShellSettings(patch) {
  try {
    fs.writeFileSync(shellSettingsFile(), JSON.stringify({ ...readShellSettings(), ...patch }));
  } catch {}
}

function readZoom() {
  const { zoom } = readShellSettings();
  return typeof zoom === "number" ? zoom : 0;
}

function writeZoom(zoom) {
  writeShellSettings({ zoom });
}

/** On unless the coach turned it off in the tray menu. */
function startsWithWindows() {
  return readShellSettings().startWithWindows !== false;
}

/** Signs Topset in to start with Windows, in the tray. Dev runs leave Windows alone. */
function applyStartWithWindows(on) {
  if (dev) return;
  app.setLoginItemSettings({ openAtLogin: on, args: ["--hidden"] });
}

/**
 * Ctrl +/-/0 and ctrl+wheel. The menu bar is removed, and its accelerators with it, so
 * the keys are read off the window itself.
 */
function applyZoom(window) {
  const contents = window.webContents;
  let level = readZoom();

  const set = (next) => {
    level = Math.max(-5, Math.min(7, next));
    contents.setZoomLevel(level);
    writeZoom(level);
  };

  // Every page load starts back at zero, so it is re-applied each time.
  contents.on("did-finish-load", () => contents.setZoomLevel(level));

  contents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown" || !(input.control || input.meta)) return;

    if (input.key === "0") set(0);
    else if (input.key === "-" || input.key === "_") set(level - 0.5);
    else if (input.key === "=" || input.key === "+") set(level + 0.5);
    else return;

    event.preventDefault();
  });

  contents.on("zoom-changed", (event, direction) => {
    set(level + (direction === "in" ? 0.5 : -0.5));
    event.preventDefault();
  });
}

/**
 * The page's localStorage (sidebar state, the tutorial having been seen) is kept per
 * origin, and the port is part of the origin — so the same port every launch, and a
 * random one only if something else already holds it.
 */
const PREFERRED_PORT = 47315;

function freePort(preferred = PREFERRED_PORT) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", (error) => {
      if (preferred !== 0) resolve(freePort(0));
      else reject(error);
    });
    server.listen(preferred, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function waitForServer(port, child, output, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    let exited = false;
    // A server that dies while starting — a cloud database it can't reach, say — says why
    // on its way out; waiting out the timeout would only hide that.
    child.once("exit", (code) => {
      exited = true;
      reject(new Error(`The app's server stopped while starting (exit ${code}).\n\n${output().slice(-2000)}`));
    });
    const attempt = () => {
      if (exited) return;
      const socket = net.connect(port, "127.0.0.1");
      socket.once("connect", () => {
        socket.destroy();
        resolve();
      });
      socket.once("error", () => {
        socket.destroy();
        if (Date.now() > deadline) reject(new Error("The app's server did not start."));
        else setTimeout(attempt, 150);
      });
    };
    attempt();
  });
}

/** How long the splash waits for the first sync before opening on what this computer has. */
const FIRST_SYNC_WAIT_MS = 6000;

/**
 * The server says when its first sync with the Topset server is through. Opening before
 * then shows the plan as it was at last close and lets athletes' logs pop in seconds
 * later; a slow or missing connection only delays the window by a few seconds.
 */
function firstSync(child) {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      child.off("message", onMessage);
      child.off("exit", done);
      resolve();
    };
    const onMessage = (m) => m === "synced" && done();
    const timer = setTimeout(done, FIRST_SYNC_WAIT_MS);
    child.on("message", onMessage);
    child.once("exit", done);
  });
}

const BACKUP_DEFAULTS = { enabled: true, everyDays: 1, keep: 14, folder: null };

/**
 * The coach's backup settings, read straight from the database before anything else has
 * it open. A database from before settings existed simply gets the defaults.
 */
function backupSettings(db) {
  try {
    const row = db.prepare(`SELECT settings FROM "Coach" LIMIT 1`).get();
    const stored = row ? JSON.parse(row.settings || "{}").backup : null;
    return { ...BACKUP_DEFAULTS, ...(stored || {}) };
  } catch {
    return BACKUP_DEFAULTS;
  }
}

function backupsDir(file, folder) {
  return folder && path.isAbsolute(folder) ? folder : path.join(path.dirname(file), "topset-backups");
}

function stamp() {
  return new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
}

/** A consistent copy, WAL and all — a plain file copy could miss unflushed writes. */
function snapshotTo(db, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.rmSync(dest, { force: true });
  try {
    db.prepare("VACUUM INTO ?").run(dest);
  } catch (error) {
    // A damaged database fails part way and leaves an empty file, which would pass for
    // today's backup and push a good one out of the rotation.
    fs.rmSync(dest, { force: true });
    throw error;
  }
}

/**
 * A restore uploaded from Settings waits beside the database as topset-restore.db. It is
 * swapped in here, before anything has the database open, and what it replaces is kept.
 */
function applyStagedRestore(Database, file) {
  const staged = path.join(path.dirname(file), "topset-restore.db");
  if (!fs.existsSync(staged)) return;

  if (fs.existsSync(file)) {
    const current = new Database(file);
    try {
      snapshotTo(current, path.join(backupsDir(file, backupSettings(current).folder), `topset-before-restore-${stamp()}.db`));
    } finally {
      current.close();
    }
  }

  for (const suffix of ["", "-wal", "-shm", "-journal"]) fs.rmSync(file + suffix, { force: true });
  fs.renameSync(staged, file);
}

/**
 * A copy every few days (daily by default), keeping as many as the coach asked for — in
 * their folder, or topset-backups beside the database. `write` makes the copy at the path
 * it is given; it is only called when one is due.
 */
async function rotateBackups(file, settings, write) {
  if (!settings.enabled) return;

  const dir = backupsDir(file, settings.folder);
  fs.mkdirSync(dir, { recursive: true });
  const dateOf = (f) => /^topset-(\d{4}-\d{2}-\d{2})\.db$/.exec(f)?.[1];
  const daily = () =>
    fs
      .readdirSync(dir)
      .filter((f) => dateOf(f))
      .sort((a, b) => dateOf(a).localeCompare(dateOf(b)));

  const newest = daily().at(-1);
  const every = Math.max(1, Number(settings.everyDays) || 1);
  const age = newest
    ? (Date.now() - new Date(dateOf(newest)).getTime()) / (24 * 60 * 60 * 1000)
    : Infinity;
  if (age >= every - 0.5) {
    const today = path.join(dir, `topset-${new Date().toISOString().slice(0, 10)}.db`);
    if (!fs.existsSync(today)) await write(today);
  }

  const keep = Math.max(1, Number(settings.keep) || 14);
  const all = daily();
  for (const old of all.slice(0, Math.max(0, all.length - keep))) {
    fs.rmSync(path.join(dir, old), { force: true });
  }
}

/** The local database's backup, taken before migrations run. */
function dailyBackup(db, file) {
  return rotateBackups(file, backupSettings(db), async (dest) => snapshotTo(db, dest));
}

/**
 * First start of an installed copy, with no data yet: offer to bring over a folder from the
 * zip build. It copies and never moves — the old folder stays exactly as it was, so it is
 * still there to go back to. The database goes through SQLite (WAL and all); everything
 * else beside it (sign-in, zoom, backups, videos, photos) is copied as is.
 */
async function offerImport(Database, file) {
  if (dev || fs.existsSync(file)) return;
  const { response } = await dialog.showMessageBox(window, {
    type: "question",
    buttons: ["Choose folder…", "Start empty"],
    defaultId: 0,
    cancelId: 1,
    message: "Bring over your data from an earlier Topset?",
    detail: "If you used Topset from an unzipped folder, pick that folder (the one with topset.db in it). It is copied, and the old folder is left as it is.",
  });
  if (response !== 0) return;

  for (;;) {
    const picked = await dialog.showOpenDialog(window, { title: "Folder with topset.db", properties: ["openDirectory"] });
    if (picked.canceled || !picked.filePaths[0]) return;
    const from = picked.filePaths[0];
    const source = path.join(from, "topset.db");
    if (!fs.existsSync(source)) {
      const again = await dialog.showMessageBox(window, {
        type: "warning",
        buttons: ["Pick another", "Start empty"],
        defaultId: 0,
        cancelId: 1,
        message: "There is no topset.db in that folder.",
      });
      if (again.response !== 0) return;
      continue;
    }

    fs.mkdirSync(path.dirname(file), { recursive: true });
    for (const name of fs.readdirSync(from)) {
      if (!/^topset-/.test(name) || name === "topset-error.log") continue;
      fs.cpSync(path.join(from, name), path.join(path.dirname(file), name), { recursive: true, force: false });
    }
    const db = new Database(source, { readonly: true, fileMustExist: true });
    try {
      // Last, so a copy that fails part-way leaves no database and the offer comes back.
      snapshotTo(db, file);
    } finally {
      db.close();
    }
    return;
  }
}

/**
 * The installer's finish page asks whether the tutorial should open on first start, and
 * leaves the answer ("0" or "1") in topset-tutorial beside the database (see
 * electron/installer.nsh). It becomes the coach's showTutorial setting, read once.
 */
function applyInstallerChoices(db, file) {
  const choice = path.join(path.dirname(file), "topset-tutorial");
  let value;
  try {
    value = fs.readFileSync(choice, "utf8").trim();
  } catch {
    return;
  }
  try {
    const row = db.prepare(`SELECT id, settings FROM "Coach" LIMIT 1`).get();
    if (row) {
      const settings = { ...JSON.parse(row.settings || "{}"), showTutorial: value !== "0" };
      db.prepare(`UPDATE "Coach" SET settings = ? WHERE id = ?`).run(JSON.stringify(settings), row.id);
    }
  } finally {
    fs.rmSync(choice, { force: true });
  }
}

/** Matches LOGO_MAX_PX in SettingsView: exports draw the logo at most 44 pt tall. */
const LOGO_MAX_PX = 220;

/**
 * Logos uploaded before Settings scaled them down sit full size, and every sync of a change
 * to them carries the lot: a 2460 px logo was ~215 KB. Scaled once here; sync carries the
 * smaller one up. A logo still inside the settings (dev.db, built by `prisma db push`, never
 * runs the coach_logo migration) moves to its own column on the way.
 */
function shrinkStoredLogo(db) {
  try {
    const row = db.prepare(`SELECT id, settings, logo FROM "Coach" LIMIT 1`).get();
    if (!row) return;
    const settings = JSON.parse(row.settings || "{}");
    const inSettings = settings.branding?.logo;
    const moving = typeof inSettings === "string" && inSettings.startsWith("data:");
    let logo = moving ? inSettings : row.logo;
    const m = typeof logo === "string" && /^data:image\/(png|jpeg);base64,/.exec(logo);
    if (m) {
      const image = nativeImage.createFromDataURL(logo);
      const { width, height } = image.getSize();
      const scale = Math.min(1, LOGO_MAX_PX / height, (LOGO_MAX_PX * 4) / width);
      if (height && scale < 1) {
        const small = image.resize({ width: Math.round(width * scale), height: Math.round(height * scale), quality: "best" });
        const bytes = m[1] === "png" ? small.toPNG() : small.toJPEG(90);
        const next = `data:image/${m[1]};base64,${bytes.toString("base64")}`;
        if (next.length < logo.length) logo = next;
      }
    }
    if (!moving && logo === row.logo) return;
    if (moving) settings.branding.logo = "stored";
    db.prepare(`UPDATE "Coach" SET settings = ?, logo = ? WHERE id = ?`).run(JSON.stringify(settings), logo, row.id);
  } catch (error) {
    // A logo that won't scale (or a dev.db without the column yet) stays as it was; it must
    // not keep the app from opening.
    console.error("[topset] logo shrink failed", error);
  }
}

/** Brings the database up to the schema this build expects before anything reads it. */
async function prepareDatabase(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });

  const Database = require(appFile("node_modules", "better-sqlite3"));
  await offerImport(Database, file);
  applyStagedRestore(Database, file);

  const existed = fs.existsSync(file);
  const db = new Database(file);
  try {
    if (existed) {
      try {
        await dailyBackup(db, file);
      } catch (error) {
        // A failed backup must not keep the app from opening.
        console.error("[topset] backup failed", error);
      }
    }
    // WAL sticks to the file. The app and the background sync each hold a connection, and
    // in WAL a read no longer waits on a write (or the other way round).
    db.pragma("journal_mode = WAL");
    db.pragma("foreign_keys = ON");
    // dev.db is built by `prisma db push`: it has the tables but no migration ledger, so
    // replaying the migrations over it fails on the first CREATE TABLE. A test copy's own
    // database (.staging) is made like an installed one, so it migrates.
    if (!dev || testDir) migrate(db, migrationsDir);
    ensureCoach(db);
    applyInstallerChoices(db, file);
    shrinkStoredLogo(db);
  } finally {
    db.close();
  }
}

let server = null;
let window = null;
let tray = null;
/** Set once the app is really going: until then, closing the window only hides it. */
let quitting = false;

function showWindow() {
  if (!window) return;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

/** The sync light, as the server last sent it: "saved", "saving", "error:<why>", or off. */
function statusText(status) {
  if (status === "saved") return "All changes saved";
  if (status === "saving") return "Saving…";
  if (status?.startsWith("error:")) return `Not synced: ${status.slice(6)}`;
  return null;
}

/** The tray icon: Topset keeps running and syncing there while its window is closed. */
function makeTray() {
  tray = new Tray(path.join(__dirname, "icon.ico"));
  updateTray(null);
  tray.on("click", showWindow);
}

function updateTray(status) {
  const text = statusText(status);
  // Windows cuts tooltips at 127 characters.
  tray.setToolTip(text ? `Topset — ${text}`.slice(0, 127) : "Topset");
  tray.setContextMenu(
    Menu.buildFromTemplate([
      ...(text ? [{ label: text, enabled: false }, { type: "separator" }] : []),
      { label: "Open Topset", click: showWindow },
      { type: "separator" },
      {
        label: "Start with Windows",
        type: "checkbox",
        checked: startsWithWindows(),
        click: (item) => {
          writeShellSettings({ startWithWindows: item.checked });
          applyStartWithWindows(item.checked);
        },
      },
      { type: "separator" },
      { label: "Quit Topset", click: () => app.quit() },
    ]),
  );
}

/** The window, on screen immediately with the splash in it — or hidden, when Windows started it. */
function openWindow() {
  window = new BrowserWindow({
    width: 1440,
    height: 900,
    show: !startHidden,
    backgroundColor: "#0a0a0c",
    title: "Topset",
    icon: path.join(__dirname, "icon.ico"),
    webPreferences: { contextIsolation: true, nodeIntegration: false, preload: path.join(__dirname, "preload.js") },
  });

  window.removeMenu();
  applyZoom(window);

  // Anything aimed off the app — an export, a link — belongs in the real browser. Only
  // web links, though: a program file from someone else can carry any URL, and the OS
  // would happily open a file:// share or a protocol handler for it.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  // Same for a plain link or a page moving itself: only the app's own server loads in here
  // (it has the preload bridge); anything else goes to the browser, or nowhere.
  window.webContents.on("will-navigate", (event, url) => {
    if (new URL(url).origin === new URL(window.webContents.getURL()).origin) return;
    event.preventDefault();
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
  });

  // The X puts Topset in the tray; it keeps syncing there and opens again at once.
  window.on("close", (event) => {
    if (quitting) return;
    event.preventDefault();
    window.hide();
  });
  // Shutting down or signing out: let Windows close it rather than hiding and holding things up.
  window.on("session-end", () => {
    quitting = true;
  });

  return window;
}

/**
 * Started by a packaged (MSIX) app — Claude's desktop app, say — Topset runs inside that
 * app's container, where Windows sends new files in %APPDATA% to a private copy while
 * existing ones stay shared. The database's main file and its WAL then land on different
 * sides, and SQLite merges pages from two versions of it: that is how it was corrupted,
 * several times. A probe file shows it: written here, it turns up under the other app's
 * LocalCache. Returns that app's folder name, or null.
 */
function containedBy(dataDir) {
  if (dev || !process.env.LOCALAPPDATA) return null;
  const probe = `topset-probe-${process.pid}-${Date.now()}`;
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, probe), "");
    const packages = path.join(process.env.LOCALAPPDATA, "Packages");
    const rel = path.relative(app.getPath("appData"), dataDir);
    for (const name of fs.existsSync(packages) ? fs.readdirSync(packages) : []) {
      if (fs.existsSync(path.join(packages, name, "LocalCache", "Roaming", rel, probe))) return name;
    }
    return null;
  } catch {
    return null;
  } finally {
    try {
      fs.rmSync(path.join(dataDir, probe), { force: true });
    } catch {}
  }
}

async function start() {
  const container = containedBy(path.dirname(databaseFile()));
  if (container) {
    await showDialog({
      message: "Open Topset from the Start menu",
      detail: `Topset was started from inside another app (${container.split("_")[0]}), where it can't safely open your data. Nothing was changed.`,
    });
    app.quit();
    return;
  }
  wakeServer();
  openWindow();
  makeTray();
  applyStartWithWindows(startsWithWindows());

  // Window is on screen (backgroundColor painted) the instant it's created; the splash
  // loads into it after. Waiting on show() first would leave the screen empty for as
  // long as the site takes to boot, which reads as nothing having happened at all.
  await window.loadFile(path.join(__dirname, "splash.html"));

  const file = databaseFile();
  await prepareDatabase(file);
  dropLegacyCloudKey();

  const port = await freePort();
  // For the local MCP server (mcp/topset-mcp.mts): a new key each launch, handed to it in a
  // file beside the database once the server is up. Only a caller that can read that file
  // can write through /api/mcp.
  const mcpKey = crypto.randomBytes(32).toString("hex");

  // The standalone build is a plain Node server; Electron runs it as one rather than
  // shipping a second copy of Node beside it.
  server = fork(path.join(serverDir, "server.js"), [], {
    cwd: serverDir,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: "1",
      NODE_ENV: "production",
      DATABASE_URL: `file:${file}`,
      TOPSET_DESKTOP: "1",
      // Sent with every sync, so the server can turn away a copy too old for it.
      TOPSET_APP_VERSION: app.getVersion(),
      TOPSET_CLOUD_FILE: cloudFile(),
      TOPSET_CLOUD_KEY: cloudKey() ?? "",
      // A desktop app never works on the server's database, whatever the shell has set.
      TURSO_DATABASE_URL: "",
      TURSO_AUTH_TOKEN: "",
      PORT: String(port),
      HOSTNAME: "127.0.0.1",
      TOPSET_MCP_KEY: mcpKey,
    },
    stdio: ["ignore", "pipe", "pipe", "ipc"],
  });

  server.on("message", (m) => m?.status && tray && updateTray(m.status));
  server.once("exit", () => tray && updateTray(null));

  let output = "";
  server.stdout?.on("data", (d) => {
    output = (output + d).slice(-8000);
    process.stdout.write(`[topset] ${d}`);
  });
  server.stderr?.on("data", (d) => {
    output = (output + d).slice(-8000);
    process.stderr.write(`[topset] ${d}`);
  });

  await waitForServer(port, server, () => output);
  try {
    fs.writeFileSync(path.join(path.dirname(file), "topset-mcp.json"), JSON.stringify({ port, key: mcpKey }));
  } catch (error) {
    console.error("[topset] could not write topset-mcp.json:", error);
  }
  await firstSync(server);
  // The root picks the screen: Settings' "Open on start", or wherever the coach left off.
  await window.loadURL(`http://127.0.0.1:${port}/`);

  watchForUpdates();
}

const UPDATE_EVERY_MS = 4 * 60 * 60 * 1000;

const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/**
 * A message in the app's own colours instead of the Windows dialog. Resolves with the index
 * of the button pressed; closing the window (Esc, the X) answers the last button, which is
 * always the "no" one. Buttons are links to topset-dialog:<n>, caught before they navigate.
 */
function showDialog({ message, detail, buttons = ["OK"] }) {
  return new Promise((resolve) => {
    // Over the app when it is on screen; on its own when Topset sits in the tray.
    const over = window?.isVisible() ? window : undefined;
    const win = new BrowserWindow({
      parent: over,
      modal: !!over,
      width: 420,
      height: 180,
      useContentSize: true,
      show: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      backgroundColor: "#121216",
      title: "Topset",
      icon: path.join(__dirname, "icon.ico"),
    });
    win.removeMenu();
    let answer = buttons.length - 1;
    const actions = buttons
      .map((b, i) => `<a href="topset-dialog:${i}" class="${i === 0 ? "primary" : ""}">${escapeHtml(b)}</a>`)
      .join("");
    const html = `<!doctype html><meta charset="utf-8"><style>
      *{box-sizing:border-box}
      body{margin:0;padding:22px 24px 20px;background:#121216;color:#e8e8ec;font:13px/1.5 ui-sans-serif,system-ui,"Segoe UI",sans-serif;-webkit-user-select:none;user-select:none;overflow:hidden}
      .mark{font-size:12px;font-weight:700;letter-spacing:-.02em;color:#8b8b98;margin-bottom:12px}.mark span{color:#e5365a}
      h1{margin:0 0 6px;font-size:15px;font-weight:600;letter-spacing:-.01em}
      p{margin:0;color:#8b8b98}
      .actions{display:flex;flex-direction:row-reverse;gap:8px;margin-top:20px}
      a{padding:6px 14px;border-radius:6px;border:1px solid #26262e;background:#17171c;color:#e8e8ec;text-decoration:none;outline:none}
      a:hover{background:#1e1e24}a:focus-visible{border-color:#e5365a}
      a.primary{background:#e5365a;border-color:#e5365a;color:#fff}a.primary:hover{background:#ee4668}
    </style><body><div class="mark"><span>T</span>opset</div><h1>${escapeHtml(message)}</h1>${detail ? `<p>${escapeHtml(detail)}</p>` : ""}<div class="actions">${actions}</div>`;
    win.webContents.on("will-navigate", (event, url) => {
      event.preventDefault();
      const n = /^topset-dialog:(\d+)$/.exec(url);
      if (n) {
        answer = Number(n[1]);
        win.close();
      }
    });
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.on("closed", () => resolve(answer));
    win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`).then(async () => {
      const h = await win.webContents.executeJavaScript("document.body.scrollHeight");
      win.setContentSize(420, h);
      win.show();
    });
  });
}

/**
 * Installed copies check GitHub for new releases and download them in the background, then
 * ask only whether to restart now. Only the changed parts of the installer come down (electron-builder's blockmaps), and it
 * installs over the existing copy; the data in %APPDATA%\Topset is never touched. Only an
 * installed copy has app-update.yml, so dev and the old zip folders never check.
 */
function watchForUpdates() {
  if (dev || !fs.existsSync(path.join(process.resourcesPath, "app-update.yml"))) return;
  const { autoUpdater } = require("electron-updater");
  // Comes down silently while the coach works; the only question is when to restart.
  autoUpdater.autoDownload = true;
  // Once put off, not asked again until the next start.
  let asked = false;

  autoUpdater.on("error", (error) => console.error("[topset] update check failed", error));
  autoUpdater.on("update-downloaded", async ({ version }) => {
    if (asked) return;
    asked = true;
    const response = await showDialog({
      buttons: ["Restart now", "Later"],
      message: `Topset ${version} is ready`,
      detail: "Restart to update now, or it installs the next time you quit Topset from the tray.",
    });
    // Silent, then reopen: without these the wizard (oneClick is off) would pop up.
    if (response === 0) autoUpdater.quitAndInstall(true, true);
  });

  const check = () => autoUpdater.checkForUpdates().catch(() => {});
  check();
  // Coaches leave it open for days.
  setInterval(check, UPDATE_EVERY_MS);

  // "Check for updates" from the palette: asks again even if declined, and says so when
  // there is nothing new.
  ipcMain.removeHandler("check-for-updates");
  ipcMain.handle("check-for-updates", async () => {
    asked = false;
    try {
      const result = await autoUpdater.checkForUpdates();
      if (!result?.isUpdateAvailable) {
        await showDialog({ message: "Topset is up to date", detail: `You have ${app.getVersion()}.` });
      }
    } catch (error) {
      await showDialog({ message: "Could not check for updates", detail: String(error?.message || error) });
    }
  });
}

// Until watchForUpdates takes it over: dev and the old zip folders can't update themselves.
ipcMain.handle("check-for-updates", () =>
  showDialog({
    message: "This copy doesn't update itself",
    detail: "Only an installed Topset checks for updates. Download the installer from the Releases page.",
  }),
);

app.whenReady().then(() =>
  // A second launch only hands over to the first one (second-instance above).
  primary &&
  start().catch((error) => {
    const detail = String(error?.stack || error);
    // Written as well as shown: a dialog is gone the moment it is dismissed, and this
    // is the only account of what happened on someone else's machine.
    try {
      fs.writeFileSync(
        path.join(path.dirname(databaseFile()), "topset-error.log"),
        `${new Date().toISOString()}\n${detail}\n`,
      );
    } catch {}
    dialog.showErrorBox("Topset could not start", detail);
    app.quit();
  }),
);

/** How long a closed app stays behind, out of sight, to get the last edits up on slow wifi. */
const LAST_SYNC_WAIT_MS = 20000;
let lastSyncDone = false;

/**
 * Closing right after an edit used to kill the server before its next push. Now the windows go
 * at once, the server sends what's left, and only then does the app really quit. Offline or
 * past the wait, the rest goes up at the next start, as before.
 */
app.on("before-quit", (event) => {
  quitting = true;
  if (lastSyncDone || !server || server.exitCode !== null || !server.connected) return;
  event.preventDefault();
  lastSyncDone = true;
  for (const w of BrowserWindow.getAllWindows()) w.hide();
  const done = () => {
    clearTimeout(timer);
    server.off("message", onMessage);
    app.quit();
  };
  const onMessage = (m) => m === "quit-ready" && done();
  const timer = setTimeout(done, LAST_SYNC_WAIT_MS);
  server.on("message", onMessage);
  server.once("exit", done);
  server.send("quit");
});

app.on("window-all-closed", () => app.quit());
app.on("quit", () => server?.kill());
