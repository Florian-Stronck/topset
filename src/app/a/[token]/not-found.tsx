import { loadSettings } from "@/lib/coach-settings";
import { t } from "@/lib/i18n";

/** A link that leads nowhere: revoked when the coach made a new one, or mistyped. */
export default async function AthleteNotFound() {
  // Whose link it was isn't known, so this is the settings the request already holds, if any.
  await loadSettings();
  return (
    <main className="grid min-h-[70dvh] place-items-center px-6 text-center">
      <div>
        <div className="text-[18px] font-semibold">{t("This link doesn't work anymore")}</div>
        <p className="mt-2 text-[14px] text-muted">{t("Ask your coach to send you a new link.")}</p>
      </div>
    </main>
  );
}
