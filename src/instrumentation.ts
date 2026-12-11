/**
 * Runs once as the server starts. A desktop app signed in to a Topset server starts its
 * background sync here. It does not wait: the desktop shell holds its splash until told the
 * first sync is through (or gives up waiting), so the first page shows what athletes logged
 * while the app was closed. Offline, the app still opens and sync catches up later.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || !process.env.TOPSET_CLOUD_FILE) return;
  const { finalSync, startSync, syncLight } = await import("@/lib/sync");
  const { checkDatabase } = await import("@/lib/backup");
  void startSync().finally(() => {
    process.send?.("synced");
    checkDatabase("after the first sync");
  });
  setInterval(() => checkDatabase("hourly check"), 60 * 60 * 1000).unref();
  // The sync light for the tray, sent when it changes.
  let last = "";
  setInterval(() => {
    const l = syncLight();
    const status = !l.enabled ? "off" : l.error ? `error:${l.error}` : l.pending ? "saving" : "saved";
    if (status !== last) process.send?.({ status: (last = status) });
  }, 1000).unref();
  // The window is closing: the shell keeps this process alive until the last edits are up.
  process.on("message", (m) => {
    if (m === "quit")
      void finalSync().finally(() => {
        checkDatabase("closing");
        process.send?.("quit-ready");
      });
  });
}
