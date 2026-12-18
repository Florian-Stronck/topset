import crypto from "node:crypto";
import { prisma } from "@/lib/prisma";

/**
 * Coach accounts on the Topset server. A desktop app signs in once with username and password
 * and keeps a long-lived token; the server only ever stores hashes of either.
 */

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 32 } as const;

function scrypt(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    crypto.scrypt(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p }, (err, key) =>
      err ? reject(err) : resolve(key),
    ),
  );
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt);
  return `scrypt$${salt.toString("base64")}$${key.toString("base64")}`;
}

/** Hashed against when there is no account, so a missing username takes as long as a wrong password. */
const DUMMY_SALT = crypto.randomBytes(16);

export async function verifyPassword(password: string, stored: string | null | undefined): Promise<boolean> {
  const [kind, salt, hash] = (stored ?? "").split("$");
  if (kind !== "scrypt" || !salt || !hash) {
    await scrypt(password, DUMMY_SALT);
    return false;
  }
  const key = await scrypt(password, Buffer.from(salt, "base64"));
  const want = Buffer.from(hash, "base64");
  return key.length === want.length && crypto.timingSafeEqual(key, want);
}

export const MIN_PASSWORD = 8;

/**
 * A username as it is stored: trimmed and lowercase, so `Anna` and `anna` are one account.
 * Someone typing the email they used to sign in with gets the part before the @, which is
 * what their account was renamed to when usernames replaced emails.
 */
export function normalizeUsername(input: string): string {
  const name = input.trim().toLowerCase();
  const at = name.indexOf("@");
  return at > 0 ? name.slice(0, at) : name;
}

/** Letters, digits, dots, dashes and underscores; 2 to 32 of them. */
export function validUsername(username: string): boolean {
  return /^[a-z0-9._-]{2,32}$/.test(username);
}

export const sha256 = (text: string) => crypto.createHash("sha256").update(text).digest("hex");

/** How long a signed-in device may go unused before it has to sign in again. */
export const SESSION_IDLE_MS = 90 * 24 * 60 * 60 * 1000;

/** Sessions past `SESSION_IDLE_MS`, cleared by the daily run so they don't pile up. */
export const dropIdleSessions = () =>
  prisma.coachSession.deleteMany({ where: { lastUsedAt: { lt: new Date(Date.now() - SESSION_IDLE_MS) } } });

/** A new sign-in for a coach; the token is returned once and only its hash is kept. */
export async function createSession(coachId: string): Promise<string> {
  const token = crypto.randomBytes(32).toString("base64url");
  await prisma.coachSession.create({ data: { coachId, tokenHash: sha256(token) } });
  return token;
}

export type SessionCoach = { id: string; name: string; username: string; isAdmin: boolean; sessionId: string };

/** The coach a request is signed in as, from its `Authorization: Bearer …` header. */
export async function coachFromRequest(request: Request): Promise<SessionCoach | null> {
  const token = /^Bearer (\S+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
  return token ? coachFromToken(token) : null;
}

/** The coach a session token belongs to: a desktop app's, or the cookie of a phone signed in on the server. */
export async function coachFromToken(token: string): Promise<SessionCoach | null> {
  const session = await prisma.coachSession.findUnique({
    where: { tokenHash: sha256(token) },
    include: { coach: { select: { id: true, name: true, username: true, isAdmin: true, disabledAt: true } } },
  });
  // A turned-off account has its sessions deleted too; this is the belt to those braces.
  if (!session || session.coach.disabledAt) return null;
  // A device not used for 90 days signs in again: a lost laptop or phone doesn't stay in forever.
  if (Date.now() - session.lastUsedAt.getTime() > SESSION_IDLE_MS) {
    await prisma.coachSession.deleteMany({ where: { id: session.id } });
    return null;
  }
  // Kept roughly current without a write on every sync.
  if (Date.now() - session.lastUsedAt.getTime() > 60 * 60 * 1000) {
    await prisma.coachSession.update({ where: { id: session.id }, data: { lastUsedAt: new Date() } });
  }
  const { id, name, username, isAdmin } = session.coach;
  return { id, name, username, isAdmin, sessionId: session.id };
}

/** A short code a person can read out or type: no 0/O or 1/I to mix up. */
export function inviteCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.randomBytes(10);
  const chars = [...bytes].map((b) => alphabet[b % alphabet.length]);
  return `${chars.slice(0, 5).join("")}-${chars.slice(5).join("")}`;
}

/** Compares a secret in constant time, so a wrong guess says nothing about the right one. */
export function sameSecret(a: string, b: string): boolean {
  const x = Buffer.from(sha256(a));
  const y = Buffer.from(sha256(b));
  return crypto.timingSafeEqual(x, y);
}
