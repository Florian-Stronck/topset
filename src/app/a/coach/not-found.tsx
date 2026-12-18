import Link from "next/link";
import { loadSettings } from "@/lib/coach-settings";
import { t } from "@/lib/i18n";

/** The coach's own phone app: an athlete or page outside their scope, not an athlete's dead link. */
export default async function CoachNotFound() {
  await loadSettings();
  return (
    <main className="grid min-h-[70dvh] place-items-center px-6 text-center">
      <div>
        <div className="text-[18px] font-semibold">{t("Not found.")}</div>
        <Link href="/a/coach" className="mt-3 inline-block text-[14px] text-muted underline">
          {t("Back")}
        </Link>
      </div>
    </main>
  );
}
