// The entry screen's cinematic clip (assets/intro/intro.json, served at /art/intro/): delivered later by the art side.
// Until it is there the entry screen plays its in-engine intro. A missing file (404), the dev server or a static host
// answering with its HTML page, or a broken JSON all read as "no clip" (game/model/entry.ts parseIntroManifest).
import { ART_BASE } from "../config";
import { parseIntroManifest, type IntroManifest } from "../game/model/entry";

let cached: Promise<IntroManifest | null> | null = null;

export function loadIntroManifest(): Promise<IntroManifest | null> {
  cached ??= fetch(`${ART_BASE}/intro/intro.json`, { cache: "no-cache" })
    .then(async (r) => {
      if (!r.ok || !(r.headers.get("content-type") ?? "").includes("json")) return null;
      return parseIntroManifest(await r.json());
    })
    .catch(() => null);
  return cached;
}
