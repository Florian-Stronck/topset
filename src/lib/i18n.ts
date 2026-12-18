import type { Tier } from "@prisma/client";
import { activeSettings, DEFAULTS, type Language } from "@/lib/settings";

type Dictionary = Record<string, string>;

/**
 * The server holds every language. The browser holds only the one its page is in, handed
 * over by `SettingsProvider`: the three files are ~480 KB, too much for the athlete's phone.
 * `typeof window` is replaced at build time, so the browser bundle drops these requires.
 */
const DICTS: Partial<Record<Language, Dictionary>> =
  typeof window === "undefined"
    ? {
        /* eslint-disable @typescript-eslint/no-require-imports */
        de: require("./i18n/de").default,
        fr: require("./i18n/fr").default,
        lb: require("./i18n/lb").default,
        /* eslint-enable @typescript-eslint/no-require-imports */
      }
    : {};

/** The translations for a language, for the server to pass to the browser; none for English. */
export function dictionary(lang: Language): Dictionary | undefined {
  return DICTS[lang];
}

/** Keeps a language's translations the server sent, for `t` in the browser. */
export function addDictionary(lang: Language, dict: Dictionary | undefined) {
  if (dict) DICTS[lang] = dict;
}

export function hasDictionary(lang: Language): boolean {
  return lang === "en" || DICTS[lang] !== undefined;
}

/** A page's language as the server hands it over: the words only when the browser lacks them. */
export type ClientDictionary = { lang: Language; version: string; dict?: Dictionary };

/** The cookie that tells the server which version of a language the browser has saved. */
export const dictCookie = (lang: Language) => `topset-i18n-${lang}`;

export const LANGUAGES: { id: Language; name: string }[] = [
  { id: "en", name: "English" },
  { id: "de", name: "Deutsch" },
  { id: "fr", name: "Français" },
  { id: "lb", name: "Lëtzebuergesch" },
];

/** The browser locale for each language, for dates spelled out in full. */
export const LOCALE: Record<Language, string> = { en: "en-GB", de: "de-DE", fr: "fr-FR", lb: "lb-LU" };

/** "{n} week" or "{n} weeks", translated. */
export function plural(n: number, one: string, many: string): string {
  return t(n === 1 ? one : many, { n });
}

const WEEKDAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** A weekday's short name (0 = Monday) in the coach's language. */
export function weekdayShort(index: number): string {
  return t(WEEKDAY_SHORT[index]);
}

/**
 * The text in the coach's language. Keys are the English text itself, so an untranslated
 * string still reads fine; `{name}` placeholders are filled from `vars`.
 */
export function t(text: string, vars?: Record<string, string | number>): string {
  return tIn(activeSettings().language, text, vars);
}

/** `t` in a language named outright, for text written outside any page (a push notification). */
export function tIn(lang: Language, text: string, vars?: Record<string, string | number>): string {
  const out = DICTS[lang]?.[text] ?? text;
  if (!vars) return out;
  return out.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

/** What the coach calls a tier — the built-in names in their language, their own as typed. */
export function tierLabel(tier: Tier): string {
  const own = activeSettings().tiers[tier]?.label;
  if (!own || own === DEFAULTS.tiers[tier].label) return t(DEFAULTS.tiers[tier].label);
  return own;
}

/** The name the n-th phase of a program gets (0-based), translated while it is a default. */
export function phaseName(n: number): string {
  const own = activeSettings().phaseNames[n];
  if (!own) return t("Phase {n}", { n: n + 1 });
  return DEFAULTS.phaseNames.includes(own) ? t(own) : own;
}
