"use client";

import { t } from "@/lib/i18n";

/** A server hiccup (the database out of reach, say): say so and offer another go. */
export default function AthleteError({ retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <main className="grid min-h-[70dvh] place-items-center px-6 text-center">
      <div>
        <div className="text-[18px] font-semibold">{t("Something went wrong.")}</div>
        <p className="mt-2 text-[14px] text-muted">{t("Your training couldn't be loaded. Check your connection and try again.")}</p>
        <button
          type="button"
          onClick={() => retry()}
          className="mt-5 h-11 rounded-2xl bg-accent px-5 text-[14px] font-medium text-white active:opacity-80"
        >
          {t("Try again")}
        </button>
      </div>
    </main>
  );
}
