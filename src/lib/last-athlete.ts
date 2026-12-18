import { cookies } from "next/headers";
import { LAST_ATHLETE_COOKIE } from "@/lib/athlete-cookies";

/** The athlete asked for, else the one the coach last had open, else the first. */
export async function pickAthlete<A extends { id: string }>(athletes: A[], asked?: string): Promise<A> {
  const last = (await cookies()).get(LAST_ATHLETE_COOKIE)?.value;
  return athletes.find((a) => a.id === asked) ?? athletes.find((a) => a.id === last) ?? athletes[0];
}
