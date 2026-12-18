import { prisma } from "@/lib/prisma";

/**
 * The privacy notice version the athlete app asks consent for. Raise it when the notice
 * (public/site/privacy.html) changes in a way athletes must agree to again.
 */
export const CONSENT_VERSION = 1;

/** The terms and data processing agreement (public/site/terms.html) a new coach accepts. */
export const TERMS_VERSION = 1;

/** Whether the athlete agreed to the current notice and hasn't withdrawn. */
export async function hasConsent(athleteId: string): Promise<boolean> {
  const n = await prisma.athleteConsent.count({ where: { athleteId, deletedAt: null, version: { gte: CONSENT_VERSION } } });
  return n > 0;
}

/** The athlete's live consent, for the coach to see; null when there is none. */
export function consentOf(athleteId: string) {
  return prisma.athleteConsent.findFirst({
    where: { athleteId, deletedAt: null },
    orderBy: { createdAt: "desc" },
    select: { day: true, version: true, guardian: true },
  });
}
