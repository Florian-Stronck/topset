import { parseRpeTable } from "@/lib/intensity";
import type { Metadata, Viewport } from "next";
import { notFound } from "next/navigation";
import { AthleteNav } from "@/components/athlete/AthleteNav";
import { Consent } from "@/components/athlete/Consent";
import { hasConsent } from "@/lib/consent";
import { AppBadge } from "@/components/athlete/Notifications";
import { RememberAthlete } from "@/components/athlete/RememberAthlete";
import { WriteSync } from "@/components/athlete/WriteSync";
import { SettingsProvider } from "@/components/SettingsProvider";
import { getAthleteByToken, unreadCount } from "@/lib/athlete-queries";
import { athleteToday } from "@/lib/athlete-today";
import { loadSettings } from "@/lib/coach-settings";
import { clientDictionary } from "@/lib/i18n-server";
import { forAthlete } from "@/lib/settings";

export const metadata: Metadata = {
  title: "Topset Check-in",
  manifest: "/a/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    title: "Topset",
    statusBarStyle: "black-translucent",
  },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#0a0a0c",
};

export default async function AthleteLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const athlete = await getAthleteByToken(token);
  if (!athlete) notFound();
  // The athlete sees their own coach's units, rounding, RPE chart and language.
  const [settings, unread, agreed] = await Promise.all([
    loadSettings(athlete.coachId),
    unreadCount(athlete.id, await athleteToday()),
    hasConsent(athlete.id),
  ]);

  return (
    <SettingsProvider settings={forAthlete(settings, parseRpeTable(athlete.rpeTable))} i18n={await clientDictionary(settings.language)}>
      <div className="mx-auto flex min-h-dvh w-full max-w-[560px] flex-col">
        <RememberAthlete token={token} />
        <WriteSync />
        <AppBadge unread={unread} />
        {agreed ? (
          <>
            <div className="flex-1 px-4 pb-28 pt-[max(16px,env(safe-area-inset-top))]">{children}</div>
            <AthleteNav token={token} unread={unread} />
          </>
        ) : (
          // Nothing of the app until the athlete has agreed (GDPR Art. 9).
          <div className="flex-1 px-4 pb-10 pt-[max(16px,env(safe-area-inset-top))]">
            <Consent token={token} />
          </div>
        )}
      </div>
    </SettingsProvider>
  );
}
