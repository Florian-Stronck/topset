"use client";

import { useState, useTransition } from "react";
import { giveConsent, withdrawConsent } from "@/app/a/actions";
import { t } from "@/lib/i18n";

/**
 * Before the athlete app is used: what is stored and who sees it, and the athlete's explicit
 * consent for their health data (GDPR Art. 9), with a parent's agreement under 16.
 */
export function Consent({ token }: { token: string }) {
  const [age, setAge] = useState<"adult" | "guardian" | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [pending, start] = useTransition();
  const ready = age !== null && agreed && !pending;

  return (
    <div className="mx-auto max-w-[480px] py-6">
      <h1 className="text-[22px] font-semibold tracking-tight">{t("Before you start")}</h1>
      <div className="mt-4 space-y-3 text-[14px] leading-relaxed text-muted">
        <p>{t("What you log here (sets, bodyweight, nutrition, injuries, check-ins, photos and videos) is kept for your coaching. Your coach sees it, and any coach they share you with. Nobody else.")}</p>
        <p>{t("Your coach is responsible for your data. Topset stores it in the EU on their behalf and never sells or analyses it.")}</p>
        <p>{t("Bodyweight, nutrition, injuries and photos are health data, so we need your explicit consent. You can withdraw it at any time under Tools.")}</p>
        <a href="/privacy" target="_blank" rel="noopener" className="inline-block text-foreground underline underline-offset-4">
          {t("Read the full privacy notice")}
        </a>
      </div>

      <fieldset className="mt-6 space-y-2">
        <legend className="mb-2 text-[12px] uppercase tracking-[0.12em] text-muted-2">{t("Your age")}</legend>
        {(
          [
            ["adult", t("I am 16 or older")],
            ["guardian", t("I am under 16, and a parent or guardian agrees")],
          ] as const
        ).map(([value, label]) => (
          <label key={value} className={`flex items-center gap-3 rounded-2xl border px-4 py-3 text-[15px] ${age === value ? "border-accent bg-surface" : "border-border"}`}>
            <input type="radio" name="age" checked={age === value} onChange={() => setAge(value)} className="size-4 accent-[var(--accent)]" />
            {label}
          </label>
        ))}
      </fieldset>

      <label className="mt-4 flex items-start gap-3 text-[15px]">
        <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-1 size-4 shrink-0 accent-[var(--accent)]" />
        <span>{t("I agree that my data, health data included, is processed for my coaching as described.")}</span>
      </label>

      <button
        type="button"
        disabled={!ready}
        onClick={() => start(() => giveConsent(token, age === "guardian"))}
        className="mt-6 h-12 w-full rounded-2xl bg-accent text-[15px] font-semibold text-white disabled:opacity-40"
      >
        {pending ? t("Saving…") : t("Agree and continue")}
      </button>
    </div>
  );
}

/** Under Tools: takes consent back. The app then asks again before it can be used. */
export function WithdrawConsent({ token }: { token: string }) {
  const [sure, setSure] = useState(false);
  const [pending, start] = useTransition();
  return (
    <div className="rounded-2xl border border-border p-4">
      <div className="text-[15px] font-medium">{t("Your data")}</div>
      <p className="mt-1 text-[13px] text-muted">
        {t("You agreed to your data being processed for your coaching. Withdrawing stops the app until you agree again; ask your coach if you want your data deleted.")}{" "}
        <a href="/privacy" target="_blank" rel="noopener" className="underline underline-offset-4">
          {t("Privacy notice")}
        </a>
      </p>
      {sure ? (
        <div className="mt-3 flex gap-2">
          <button type="button" disabled={pending} onClick={() => start(() => withdrawConsent(token))} className="h-10 flex-1 rounded-xl bg-miss text-[14px] font-medium text-white disabled:opacity-50">
            {t("Withdraw consent")}
          </button>
          <button type="button" onClick={() => setSure(false)} className="h-10 flex-1 rounded-xl border border-border text-[14px]">
            {t("Cancel")}
          </button>
        </div>
      ) : (
        <button type="button" onClick={() => setSure(true)} className="mt-3 text-[13px] text-muted underline underline-offset-4">
          {t("Withdraw consent…")}
        </button>
      )}
    </div>
  );
}
