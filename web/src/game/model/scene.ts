// Scene resolution: every route of the app is shown as one scene of the game frame. The village is home; the other
// places open as scenes over it. Pure (route in, scene out), so deep links (/watch?creature=…, /card/:id,
// /setup/:id, /arena/:id) always land on the right scene.

/** The places of the village (each has a building and a sign). */
export type Place = "nest" | "arena" | "lab" | "notes" | "hall" | "rankedGate";

export type SceneId = "village" | "nest" | "setup" | "arena" | "lab" | "notes" | "hall" | "card" | "help" | "dev" | "ranked" | "missing";

export type Scene = {
  id: SceneId;
  /** "bare": the page lays out the whole scene itself (village, battle); "window": a drawn window with its own scroll. */
  frame: "bare" | "window";
  /** Title on the window's bar. */
  title: string;
  /** The village place this scene belongs to (its sign lights up; "back" returns to the village). */
  place: Place | null;
};

const S = (id: SceneId, frame: Scene["frame"], title: string, place: Place | null): Scene => ({ id, frame, title, place });

export function sceneFor(pathname: string): Scene {
  const path = pathname.replace(/\/+$/, "") || "/";
  const parts = path.split("/").filter(Boolean);
  const [head, arg] = parts;
  if (path === "/") return S("village", "bare", "Village", null);
  switch (head) {
    case "nest":
      return S("nest", "bare", "Nest", "nest");
    case "setup":
      return S("setup", "window", arg ? `Arena · prepare creature #${arg}` : "Arena", "arena");
    case "arena":
      return S("arena", "bare", "Arena", "arena");
    case "lab":
      return S("lab", "window", "Lab", "lab");
    case "notes":
      return S("notes", "window", "Career notes", "notes");
    case "hall":
    case "watch":
      return S("hall", "window", "Hall of verified careers", "hall");
    case "card":
      return S("card", "window", arg ? `Card of creature #${arg}` : "Card", "nest");
    case "ranked":
      return S("ranked", "window", "Ranked season", "rankedGate");
    case "how-to-play":
      return S("help", "window", "How to play", null);
    case "dev":
      return S("dev", "window", "Developer", null);
    default:
      return S("missing", "window", "Not found", null);
  }
}

/**
 * Where a place's sign leads. The Arena and the Lab need the creature in play; without one they open the Nest. The
 * Ranked gate opens the season screen only when a season vault is configured (`rankedOpen`); otherwise it leads nowhere.
 */
export function placeHref(place: Place, creatureId: number | null, rankedOpen = false): string | null {
  switch (place) {
    case "nest":
      return "/nest";
    case "arena":
      return creatureId ? `/setup/${creatureId}` : "/nest";
    case "lab":
      return creatureId ? `/lab/${creatureId}` : "/lab";
    case "notes":
      return "/notes";
    case "hall":
      return "/hall";
    case "rankedGate":
      return rankedOpen ? "/ranked" : null;
  }
}
