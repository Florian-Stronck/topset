import { cookies } from "next/headers";
import { TZ_COOKIE } from "@/lib/athlete-cookies";

/**
 * Today as `YYYY-MM-DD` on the phone (athlete or coach). The hosted server runs on UTC, which is
 * the wrong day for part of every evening in Europe; the phone's zone comes in a cookie.
 */
export async function athleteToday(): Promise<string> {
  return todayIn((await cookies()).get(TZ_COOKIE)?.value ?? null);
}

/** Today as `YYYY-MM-DD` in a time zone; without one (or a bad one), on this machine's clock. */
export function todayIn(timeZone: string | null, now = new Date()): string {
  try {
    if (timeZone) return new Intl.DateTimeFormat("en-CA", { timeZone }).format(now);
  } catch {}
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
