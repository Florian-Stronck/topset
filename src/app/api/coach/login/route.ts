import { createSession, normalizeUsername, verifyPassword } from "@/lib/auth";
import { cloudPrimary } from "@/lib/cloud";
import { allowSignIn, body, clearSignIn, clientIp, fail, json, locked, notFound, slowDown } from "@/lib/coach-api";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

/** Username and password in, a token for this desktop app out. */
export async function POST(request: Request) {
  if (!cloudPrimary()) return notFound();
  // `email` is what a desktop app from before usernames still sends.
  const input = await body<{ username?: string; email?: string; password?: string }>(request, 10_000);
  const username = normalizeUsername(String(input?.username ?? input?.email ?? ""));
  const password = String(input?.password ?? "");

  const ip = clientIp(request.headers);
  if (!(await allowSignIn(username, ip))) return locked();

  const coach = await prisma.coach.findUnique({ where: { username } });
  // Hash even for an unknown username, so the time taken doesn't tell which names exist.
  if (!(await verifyPassword(password, coach?.passwordHash)) || !coach) {
    await slowDown();
    return fail("Wrong username or password.", 401);
  }
  await clearSignIn(username, ip);
  if (coach.disabledAt) return fail("This account has been turned off. Ask your admin.", 403);
  const token = await createSession(coach.id);
  return json({ ok: true, token, coach: { id: coach.id, name: coach.name, username: coach.username, isAdmin: coach.isAdmin } });
}
