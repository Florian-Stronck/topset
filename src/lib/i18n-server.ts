import crypto from "node:crypto";
import { cookies } from "next/headers";
import { dictionary, dictCookie, type ClientDictionary } from "@/lib/i18n";
import type { Language } from "@/lib/settings";

const versions = new Map<Language, string>();

/** A short hash of a language's words, so the browser knows when its saved copy is stale. */
function versionOf(lang: Language): string {
  let v = versions.get(lang);
  if (!v) {
    v = crypto.createHash("sha1").update(JSON.stringify(dictionary(lang) ?? {})).digest("hex").slice(0, 10);
    versions.set(lang, v);
  }
  return v;
}

/**
 * What a layout hands `SettingsProvider` for the page's language. The browser keeps the words
 * in localStorage and says which version it holds in a cookie; while that matches, they aren't
 * sent again, so a page load or refresh carries no dictionary (~50 KB gzipped per language).
 */
export async function clientDictionary(lang: Language): Promise<ClientDictionary> {
  if (lang === "en") return { lang, version: "" };
  const version = versionOf(lang);
  const held = (await cookies()).get(dictCookie(lang))?.value;
  return held === version ? { lang, version } : { lang, version, dict: dictionary(lang) };
}
