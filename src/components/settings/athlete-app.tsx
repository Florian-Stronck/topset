"use client";

import { fieldClass, Section, Row, TextField, type Props } from "@/components/settings/parts";
import { useEffect, useState, useTransition } from "react";
import { accountStatus, createAccount, resetPassword, signIn, signOut, syncEverything, type AccountStatus } from "@/app/settings/cloud-actions";
import { t } from "@/lib/i18n";


/**
 * The coach's account on the Topset server: signing in makes this computer sync its athletes
 * there, where their athletes check in. The admin also invites other coaches here.
 */
export function AthleteApp({ settings, update }: Props) {
  const [status, setStatus] = useState<AccountStatus | null>(null);
  const [mode, setMode] = useState<"signin" | "create" | "reset">("signin");
  const [server, setServer] = useState(settings.athleteAppUrl);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    let live = true;
    const load = () => accountStatus().then((s) => live && setStatus(s));
    load();
    // Keeps "last synced" moving while the page is open.
    const timer = setInterval(load, 5000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, []);

  function run(action: () => Promise<{ ok: boolean; message: string }>) {
    startTransition(async () => {
      const result = await action();
      setNote(result);
      if (result.ok) setPassword("");
      setStatus(await accountStatus());
    });
  }

  const signedIn = status?.signedIn ?? null;
  const syncLine = !signedIn
    ? null
    : status?.syncError
      ? t("Can't reach the server right now; your changes are safe here and go up once it's back. ({error})", {
          error: status.syncError,
        })
      : status?.lastSync
        ? t("Your changes go up within seconds and athletes' sets come down on their own. Last synced {time}.", {
            time: new Date(status.lastSync).toLocaleTimeString(),
          })
        : t("Syncing…");

  return (
    <Section
      id="athlete-app"
      title="Account and athlete app"
    >
      {status && !status.canSignIn ? (
        <Row label="Account" hint="Signing in works in the desktop app.">
          <span className="text-[12px] text-muted">{t("This computer only")}</span>
        </Row>
      ) : signedIn ? (
        <>
          <Row label="Signed in" hint={syncLine ?? undefined} warn={Boolean(status?.syncError)}>
            <div className="flex items-center gap-2">
              <span className="text-[12px] text-muted">
                {signedIn.username}
                {signedIn.isAdmin && ` · ${t("admin")}`}
              </span>
              <button
                type="button"
                disabled={pending}
                onClick={() => run(syncEverything)}
                className="rounded border border-border px-2.5 py-1 text-[12px] text-muted hover:border-accent hover:text-accent"
              >
                {t("Sync now")}
              </button>
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  if (window.confirm(t("Sign out? Your data stays on this computer; it just stops syncing."))) run(signOut);
                }}
                className="rounded border border-border px-2.5 py-1 text-[12px] text-muted hover:border-accent hover:text-accent"
              >
                {t("Sign out")}
              </button>
            </div>
          </Row>
          <Row label="Athlete app address">
            <TextField
              value={settings.athleteAppUrl}
              placeholder="https://topset-yourname.vercel.app"
              width={260}
              onCommit={(v) => update({ athleteAppUrl: v.replace(/\/+$/, "") })}
            />
          </Row>
          {note && (
            <Row label="" hint={t(note.message)} warn={!note.ok}>
              <span />
            </Row>
          )}
        </>
      ) : (
        <Row
          label={mode === "signin" ? "Sign in" : mode === "reset" ? "New password" : "Create account"}
          stacked
          hint={
            note
              ? t(note.message)
              : mode === "signin"
                ? "The server address comes from your admin, e.g. https://topset-yourname.vercel.app."
                : mode === "reset"
                  ? "Your admin makes a reset code in Settings → Coaches. Enter it with a new password of at least 8 characters. The admin uses the server's setup code (TOPSET_ADMIN_SETUP_CODE in the hosting settings) and can leave the username empty if it's forgotten too."
                  : "You need an invite code from your admin. Setting up the server yourself? Use its setup code."
          }
          warn={note?.ok === false}
        >
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              run(() =>
                mode === "signin"
                  ? signIn({ server, username, password })
                  : mode === "reset"
                    ? resetPassword({ server, username, code, password })
                    : createAccount({ server, username, password, name, code, acceptTerms }),
              );
            }}
          >
            <input
              value={server}
              onChange={(e) => setServer(e.target.value)}
              placeholder="https://topset-yourname.vercel.app"
              className={`${fieldClass} w-[240px]`}
            />
            <input
              value={username}
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              onChange={(e) => setUsername(e.target.value)}
              placeholder={t("Username")}
              className={`${fieldClass} w-[190px]`}
            />
            <input
              value={password}
              type="password"
              autoComplete={mode === "signin" ? "current-password" : "new-password"}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={mode === "reset" ? t("New password") : t("Password")}
              className={`${fieldClass} w-[150px]`}
            />
            {mode === "reset" && (
              <input
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder={t("Reset code")}
                className={`${fieldClass} w-[130px] uppercase`}
              />
            )}
            {mode === "create" && (
              <>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t("Your name")}
                  className={`${fieldClass} w-[150px]`}
                />
                <input
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder={t("Invite code")}
                  className={`${fieldClass} w-[130px] uppercase`}
                />
                <label className="flex basis-full items-center gap-2 text-[12px] text-muted">
                  <input type="checkbox" checked={acceptTerms} onChange={(e) => setAcceptTerms(e.target.checked)} />
                  <span>
                    {t("I accept the")}{" "}
                    <a href={`${server.trim().replace(/\/+$/, "") || "https://topset.cc"}/terms`} target="_blank" rel="noopener" className="underline underline-offset-2">
                      {t("terms and data processing agreement")}
                    </a>
                  </span>
                </label>
              </>
            )}
            <button
              type="submit"
              // An admin recovering with the setup code may not remember their username.
              disabled={pending || !server.trim() || (mode !== "reset" && !username.trim()) || !password || (mode === "create" && !acceptTerms)}
              className="rounded bg-accent px-2.5 py-1 text-[12px] font-medium text-white disabled:opacity-50"
            >
              {pending
                ? t("Checking…")
                : mode === "signin"
                  ? t("Sign in")
                  : mode === "reset"
                    ? t("Set password")
                    : t("Create account")}
            </button>
            <button
              type="button"
              onClick={() => {
                setMode(mode === "signin" ? "create" : "signin");
                setNote(null);
              }}
              className="text-[12px] text-muted-2 hover:text-accent"
            >
              {mode === "signin" ? t("New here? Create an account") : t("Have an account? Sign in")}
            </button>
            {mode === "signin" && (
              <button
                type="button"
                onClick={() => {
                  setMode("reset");
                  setNote(null);
                }}
                className="text-[12px] text-muted-2 hover:text-accent"
              >
                {t("Forgot password?")}
              </button>
            )}
          </form>
        </Row>
      )}
    </Section>
  );
}
