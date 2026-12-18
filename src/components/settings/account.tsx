"use client";

import { fieldClass, Section, Row, TextField, Select, Switch, type Props } from "@/components/settings/parts";
import { useEffect, useState, useTransition } from "react";
import { updateAccount } from "@/app/settings/actions";
import { accountStatus, changePassword, createInvite, deleteInvite, deleteMyAccount, listCoaches, manageCoach, signedInComputers, signOutOtherComputers, type AccountStatus, type CoachListing, type InviteListing } from "@/app/settings/cloud-actions";
import { LANGUAGES, plural, t } from "@/lib/i18n";
import { formatMoment } from "@/lib/dates";
import { type CoachSettings } from "@/lib/settings";


export function Account({ name, settings, update }: Props & { name: string }) {
  const [, startTransition] = useTransition();
  const save = (patch: { name?: string }) =>
    startTransition(async () => {
      await updateAccount(patch);
    });

  return (
    <Section id="account" title="Profile">
      <Row label="Name">
        <TextField value={name} onCommit={(v) => save({ name: v })} width={220} />
      </Row>
      <Row label="Language">
        <Select
          value={settings.language}
          options={LANGUAGES.map((l) => [l.id, l.name])}
          onChange={(v) => {
            update({ language: v as CoachSettings["language"] });
            // Every screen reads its text once; a reload redraws them all in the new language.
            setTimeout(() => location.reload(), 400);
          }}
        />
      </Row>
      <Row label="Open on start">
        <Select
          value={settings.startScreen}
          options={[
            ["programming", t("Programming")],
            ["overview", t("Overview")],
            ["last", t("Where I left off")],
          ]}
          onChange={(v) => update({ startScreen: v as CoachSettings["startScreen"] })}
        />
      </Row>
      <Row label="Show the tutorial on first start">
        <Switch on={settings.showTutorial} onChange={(v) => update({ showTutorial: v })} />
      </Row>
    </Section>
  );
}

/**
 * The signed-in coach's password and sign-ins. A forgotten password goes through the admin:
 * they make a reset code, and "Forgot password?" on the sign-in form takes it.
 */
export function SignInSecurity() {
  const [status, setStatus] = useState<AccountStatus | null>(null);
  const [computers, setComputers] = useState<number | null>(null);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [deletePassword, setDeletePassword] = useState("");
  const [deleteNote, setDeleteNote] = useState<{ ok: boolean; message: string } | null>(null);
  const [note, setNote] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    let live = true;
    accountStatus().then((s) => {
      if (!live) return;
      setStatus(s);
      if (s.signedIn) signedInComputers().then((r) => live && setComputers(r.sessions ?? null));
    });
    return () => {
      live = false;
    };
  }, []);

  function run(action: () => Promise<{ ok: boolean; message: string }>, after?: () => void) {
    startTransition(async () => {
      const result = await action();
      setNote(result);
      if (result.ok) after?.();
      const r = await signedInComputers();
      setComputers(r.sessions ?? null);
    });
  }

  const mismatch = next !== "" && again !== "" && next !== again;

  return (
    <Section
      id="sign-in"
      title="Password and sign-in"
    >
      {!status?.signedIn ? (
        <Row label="Account" hint="Sign in under Account and athlete app first.">
          <span className="text-[12px] text-muted">{t("Not signed in")}</span>
        </Row>
      ) : (
        <>
          <Row
            label="Change password"
            stacked
            hint={
              mismatch
                ? t("The new passwords don't match.")
                : note
                  ? t(note.message)
                  : t("At least 8 characters. Every other computer signed in to your account is signed out.")
            }
            warn={mismatch || note?.ok === false}
          >
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                run(
                  () => changePassword(current, next),
                  () => {
                    setCurrent("");
                    setNext("");
                    setAgain("");
                  },
                );
              }}
            >
              <input
                type="password"
                autoComplete="current-password"
                value={current}
                onChange={(e) => setCurrent(e.target.value)}
                placeholder={t("Current password")}
                className={`${fieldClass} w-[170px]`}
              />
              <input
                type="password"
                autoComplete="new-password"
                value={next}
                onChange={(e) => setNext(e.target.value)}
                placeholder={t("New password")}
                className={`${fieldClass} w-[170px]`}
              />
              <input
                type="password"
                autoComplete="new-password"
                value={again}
                onChange={(e) => setAgain(e.target.value)}
                placeholder={t("New password again")}
                className={`${fieldClass} w-[170px]`}
              />
              <button
                type="submit"
                disabled={pending || !current || next.length < 8 || next !== again}
                className="rounded bg-accent px-2.5 py-1 text-[12px] font-medium text-white disabled:opacity-50"
              >
                {t("Change password")}
              </button>
            </form>
          </Row>
          <Row
            label="Signed-in computers"
          >
            <div className="flex items-center gap-2">
              <span className="text-[12px] text-muted">
                {computers === null ? "…" : plural(computers, "{n} computer", "{n} computers")}
              </span>
              <button
                type="button"
                disabled={pending || computers === null || computers <= 1}
                onClick={() => run(signOutOtherComputers)}
                className="rounded border border-border px-2.5 py-1 text-[12px] text-muted hover:border-accent hover:text-accent disabled:opacity-50"
              >
                {t("Sign out the others")}
              </button>
            </div>
          </Row>
          <Row
            label="Delete account"
            stacked
            hint={
              deleteNote
                ? t(deleteNote.message)
                : t(
                    "Deletes your account on the server and everything in it (athletes, programs, what they logged) and stops their links. Your data on this computer stays. Your username is free to sign up again.",
                  )
            }
            warn={deleteNote?.ok === false}
          >
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (!window.confirm(t("Delete your account and everything in it on the server? This can't be undone."))) return;
                startTransition(async () => {
                  const result = await deleteMyAccount(deletePassword);
                  setDeleteNote(result);
                  setDeletePassword("");
                  if (result.ok) setStatus(await accountStatus());
                });
              }}
            >
              <input
                type="password"
                autoComplete="current-password"
                value={deletePassword}
                onChange={(e) => setDeletePassword(e.target.value)}
                placeholder={t("Your password")}
                className={`${fieldClass} w-[170px]`}
              />
              <button
                type="submit"
                disabled={pending || !deletePassword}
                className="rounded border border-red-400/60 px-2.5 py-1 text-[12px] text-red-400 hover:bg-red-500/10 disabled:opacity-50"
              >
                {t("Delete my account")}
              </button>
            </form>
          </Row>
        </>
      )}
    </Section>
  );
}

/**
 * For the admin: every coach with an account, what they may do, and the invite codes still
 * open. Turning an account off keeps its data; it just can't sign in, sync, or keep its
 * athletes' links working until it's turned back on.
 */
export function Coaches() {
  const [data, setData] = useState<{ coaches: CoachListing[]; invites: InviteListing[]; error?: string } | null>(null);
  const [label, setLabel] = useState("");
  const [fresh, setFresh] = useState<string | null>(null);
  const [reset, setReset] = useState<{ id: string; code: string; expiresAt: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    let live = true;
    listCoaches().then((d) => live && setData(d));
    return () => {
      live = false;
    };
  }, []);

  function act(run: () => Promise<{ error?: string }>) {
    startTransition(async () => {
      const result = await run();
      setError(result.error ?? null);
      setData(await listCoaches());
    });
  }

  const button =
    "rounded border border-border px-2 py-0.5 text-[11px] text-muted hover:border-accent hover:text-accent disabled:opacity-50";

  return (
    <Section id="coaches" title="Coaches">
      <Row label="Accounts" stacked hint={error ?? data?.error ?? undefined} warn={Boolean(error ?? data?.error)}>
        <div className="space-y-1.5">
          {data === null && <span className="text-[12px] text-muted">…</span>}
          {data?.coaches.map((c) => (
            <div key={c.id}>
              <div className="flex flex-wrap items-center gap-2 text-[12px]">
                <span className={`font-medium ${c.disabled ? "text-muted line-through" : ""}`}>{c.name}</span>
                <span className="text-muted-2">{c.username}</span>
                {c.isAdmin && <span className="rounded bg-surface-3 px-1.5 text-[10px] text-muted">{t("admin")}</span>}
                {c.disabled && <span className="rounded bg-accent-soft px-1.5 text-[10px] text-accent">{t("turned off")}</span>}
                <span className="ml-auto text-muted-2">{plural(c.athletes, "{n} athlete", "{n} athletes")}</span>
                {!c.disabled && (
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() =>
                      startTransition(async () => {
                        const made = await manageCoach(c.id, "reset");
                        setError(made.error ?? null);
                        if (made.code && made.expiresAt) setReset({ id: c.id, code: made.code, expiresAt: made.expiresAt });
                      })
                    }
                    className={button}
                  >
                    {t("Reset password")}
                  </button>
                )}
                {!c.isAdmin &&
                  (c.disabled ? (
                    <button type="button" disabled={pending} onClick={() => act(() => manageCoach(c.id, "restore"))} className={button}>
                      {t("Turn back on")}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => {
                        if (
                          window.confirm(
                            t(
                              "Turn off {name}'s account? They are signed out everywhere and their athletes' links stop working. Nothing is deleted, and you can turn it back on.",
                              { name: c.name },
                            ),
                          )
                        ) {
                          act(() => manageCoach(c.id, "revoke"));
                        }
                      }}
                      className={`${button} hover:!border-red-400 hover:!text-red-400`}
                    >
                      {t("Turn off")}
                    </button>
                  ))}
                {!c.isAdmin && (
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => {
                      if (
                        window.confirm(
                          t(
                            "Delete {name}'s account and everything in it: athletes, programs, what they logged? Their links stop and their username is free again. This can't be undone.",
                            { name: c.name },
                          ),
                        )
                      ) {
                        act(() => manageCoach(c.id, "delete"));
                      }
                    }}
                    className={`${button} !border-red-400/60 !text-red-400 hover:!bg-red-500/10`}
                  >
                    {t("Delete")}
                  </button>
                )}
              </div>
              {reset?.id === c.id && (
                <p className="mt-1 text-[12px] text-muted">
                  {t("Reset code for {name}:", { name: c.name })}{" "}
                  <code className="rounded bg-surface-3 px-1.5 py-0.5 font-mono text-foreground">{reset.code}</code>{" "}
                  {t("(works once, until {date}). They enter it under “Forgot password?” when signing in.", {
                    date: formatMoment(reset.expiresAt, true),
                  })}
                </p>
              )}
            </div>
          ))}
        </div>
      </Row>

      <Row
        label="Invite codes"
        stacked
        hint="A new coach enters the code when creating their account. Each works once, for two weeks."
      >
        <div className="space-y-1.5">
          {data?.invites.map((i) => (
            <div key={i.code} className="flex items-center gap-2 text-[12px] text-muted">
              <code className="rounded bg-surface-3 px-1.5 py-0.5 font-mono text-foreground">{i.code}</code>
              <span className="truncate">{i.note}</span>
              <span className="ml-auto text-muted-2">
                {t("open until {date}", { date: formatMoment(i.expiresAt) })}
              </span>
              <button type="button" disabled={pending} onClick={() => act(() => deleteInvite(i.code))} className={button}>
                {t("Withdraw")}
              </button>
            </div>
          ))}
          <div className="flex items-center gap-2 pt-1">
            <input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder={t("Who it's for (optional)")}
              className={`${fieldClass} w-[200px]`}
            />
            <button
              type="button"
              disabled={pending}
              onClick={() =>
                startTransition(async () => {
                  const made = await createInvite(label);
                  setError(made.error ?? null);
                  if (made.invite) {
                    setFresh(made.invite.code);
                    setLabel("");
                  }
                  setData(await listCoaches());
                })
              }
              className="rounded bg-accent px-2.5 py-1 text-[12px] font-medium text-white disabled:opacity-50"
            >
              {t("Invite a coach")}
            </button>
            {fresh && (
              <span className="text-[12px] text-muted">
                {t("New code:")} <code className="font-mono text-foreground">{fresh}</code>
              </span>
            )}
          </div>
        </div>
      </Row>
    </Section>
  );
}
