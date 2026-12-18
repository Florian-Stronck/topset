"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { ATHLETE_COOKIE, TZ_COOKIE } from "@/lib/athlete-cookies";

const YEAR = 60 * 60 * 24 * 365;

/**
 * Remembers whose page this phone opened, so the home-screen icon lands on it, and the
 * phone's time zone, so "today" on the server is the athlete's today.
 */
export function RememberAthlete({ token }: { token: string }) {
  useEffect(() => {
    document.cookie = `${ATHLETE_COOKIE}=${encodeURIComponent(token)}; path=/a; max-age=${YEAR}; samesite=lax`;
  }, [token]);
  return <RememberTimeZone />;
}

/**
 * The phone's time zone in a cookie for `athleteToday()`. The server renders before this
 * runs, so on a first visit (or after travelling) the page is redrawn once with the right day.
 */
export function RememberTimeZone() {
  const router = useRouter();
  useEffect(() => {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!tz) return;
    const value = encodeURIComponent(tz);
    const had = document.cookie.split("; ").find((c) => c.startsWith(`${TZ_COOKIE}=`))?.slice(TZ_COOKIE.length + 1);
    document.cookie = `${TZ_COOKIE}=${value}; path=/a; max-age=${YEAR}; samesite=lax`;
    if (had !== value) router.refresh();
  }, [router]);
  return null;
}
