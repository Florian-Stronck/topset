"use client";

import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState, useTransition } from "react";
import { updateSettings } from "@/app/settings/actions";
import { addDictionary, dictCookie, hasDictionary, type ClientDictionary } from "@/lib/i18n";
import { resolveTheme, usePref } from "@/lib/prefs";
import { mergeSettings, setActiveSettings, type CoachSettings, type SettingsPatch } from "@/lib/settings";

type Ctx = {
  settings: CoachSettings;
  update: (patch: SettingsPatch) => void;
  saving: boolean;
};

const SettingsContext = createContext<Ctx | null>(null);

/**
 * Hands the coach's settings to every client component, and applies a change on screen
 * straight away while the server stores it.
 */
export function SettingsProvider({
  settings: fromServer,
  i18n,
  children,
}: {
  settings: CoachSettings;
  /** The page's language from `clientDictionary()` (i18n-server.ts): words only when not saved here. */
  i18n?: ClientDictionary;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [saving, startTransition] = useTransition();
  const [local, setLocal] = useState<CoachSettings | null>(null);
  // Changes sent and not yet stored. While any are, a server copy is older than the screen.
  const inFlight = useRef(0);
  const [busy, setBusy] = useState(false);

  // A fresh server copy supersedes whatever was shown optimistically — once it has everything.
  const [seen, setSeen] = useState(fromServer);
  if (seen !== fromServer) {
    setSeen(fromServer);
    if (!busy) setLocal(null);
  }

  const settings = local ?? fromServer;
  setActiveSettings(settings);
  // A language just picked reads in English until the refresh after saving brings its words.
  takeDictionary(i18n);
  useEffect(() => keepDictionary(i18n, () => router.refresh()), [i18n, router]);

  function update(patch: SettingsPatch) {
    // Onto the latest change, not this render's copy: two changes in a row both stick.
    setLocal((prev) => mergeSettings(prev ?? fromServer, patch));
    inFlight.current++;
    setBusy(true);
    startTransition(async () => {
      try {
        await updateSettings(patch);
      } finally {
        if (--inFlight.current === 0) {
          setBusy(false);
          router.refresh();
        }
      }
    });
  }

  return (
    <SettingsContext.Provider value={{ settings, update, saving }}>
      <ThemeSync />
      {children}
    </SettingsContext.Provider>
  );
}

const saved = (lang: string) => `topset-i18n-${lang}`;

/** The page's words: as sent, or the copy this browser saved when the server didn't send them. */
function takeDictionary(i18n: ClientDictionary | undefined) {
  if (!i18n || i18n.lang === "en") return;
  if (i18n.dict) return addDictionary(i18n.lang, i18n.dict);
  // On the server every language is loaded already.
  if (typeof window === "undefined" || hasDictionary(i18n.lang)) return;
  try {
    const copy = JSON.parse(localStorage.getItem(saved(i18n.lang)) ?? "null");
    if (copy?.version === i18n.version) addDictionary(i18n.lang, copy.dict);
  } catch {}
}

/**
 * Saves words the server sent, and tells it so through a cookie. If the server thought this
 * browser had them but it doesn't (storage cleared), drop the cookie and fetch the page again.
 */
function keepDictionary(i18n: ClientDictionary | undefined, refetch: () => void) {
  if (!i18n || i18n.lang === "en") return;
  const cookie = dictCookie(i18n.lang);
  try {
    if (i18n.dict) {
      localStorage.setItem(saved(i18n.lang), JSON.stringify({ version: i18n.version, dict: i18n.dict }));
      document.cookie = `${cookie}=${i18n.version}; path=/; max-age=31536000; samesite=lax`;
    } else if (!hasDictionary(i18n.lang)) {
      document.cookie = `${cookie}=; path=/; max-age=0`;
      refetch();
    }
  } catch {}
}

export function useSettings(): Ctx {
  const ctx = useContext(SettingsContext);
  if (!ctx) throw new Error("useSettings outside SettingsProvider");
  return ctx;
}

const ZOOM = { small: "0.9", medium: "1", large: "1.12" } as const;

/** The per-computer look — theme, accent, text size — written onto <html>. */
function ThemeSync() {
  const theme = usePref("theme");
  const accent = usePref("accent");
  const fontSize = usePref("fontSize");
  const density = usePref("density");

  useEffect(() => {
    const root = document.documentElement;
    const apply = () => {
      root.dataset.theme = resolveTheme(theme);
      // The phone's status bar and the browser's toolbar match the page.
      const bar = getComputedStyle(root).getPropertyValue("--background").trim();
      document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute("content", bar));
    };
    apply();
    root.dataset.density = density;
    root.style.setProperty("--accent", accent);
    root.style.setProperty("--accent-soft", `${accent}22`);
    document.body.style.zoom = ZOOM[fontSize];
    if (theme !== "system") return;
    // Following the device: switch when it does (sunset, say).
    const media = matchMedia("(prefers-color-scheme: light)");
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [theme, accent, fontSize, density]);

  return null;
}
