// The village view-model: which place has something waiting (a notification dot), how the Lab looks (dim while the
// gate is closed, glowing when it is open, flagged when evolution is armed) and the ONE primary call to action,
// which always leads to the Arena (or to the Nest when there is no creature in play).
import type { Place } from "./scene";

export type VillageCreature = {
  id: number;
  firstGame: boolean;
  /** The next battle number (1-6) once the last one is settled or decided. */
  nextBattle: number;
  /** A fought battle the player has not watched yet. */
  unread: { battleId: number; battleNo: number } | null;
  /** Six battles played (or fled): only the finish / retirement is left. */
  careerOver: boolean;
  fled: boolean;
  /** The rival left the pool: a new one must be picked. */
  needsRival: boolean;
  gateOpen: boolean;
  armed: boolean;
  /** Settled battles whose notes the player has not opened yet. */
  newNotes: number;
};

export type VillageState = {
  connected: boolean;
  /** The wallet has not played its first game yet (or no wallet: a newcomer). */
  firstGameOpen: boolean;
  /** A battle transaction of this browser is on its way. */
  inFlight: boolean;
  current: VillageCreature | null;
  /** Finished careers whose card (and verification) the player has not opened yet. */
  newCards: number;
};

export type LabLook = "dim" | "glow" | "armed";
/** The way to the Nest: a newcomer starts the first game, a returning player hatches an egg. */
export const nestCtaLabel = (firstGameOpen: boolean) => (firstGameOpen ? "Start your first game" : "Hatch an egg");

export type Cta = { place: Place; label: string; to: string };
export type VillageView = { dots: Record<Place, boolean>; lab: LabLook; cta: Cta };

export function villageView(s: VillageState): VillageView {
  const c = s.current;
  let cta: Cta;
  if (s.inFlight) cta = { place: "arena", label: "Follow your battle", to: "/arena/pending" };
  else if (!c) cta = { place: "nest", label: nestCtaLabel(s.firstGameOpen), to: "/nest" };
  else if (c.unread) cta = { place: "arena", label: `Watch battle ${c.unread.battleNo}`, to: `/arena/${c.unread.battleId}` };
  else if (c.careerOver) cta = { place: "arena", label: c.fled ? "Retire" : c.firstGame ? "Finish the first game" : "Retire", to: `/setup/${c.id}` };
  else if (c.needsRival) cta = { place: "arena", label: "Pick a new rival", to: `/setup/${c.id}` };
  else cta = { place: "arena", label: `Battle ${c.nextBattle}`, to: `/setup/${c.id}` };

  const lab: LabLook = c && !c.careerOver && c.gateOpen ? (c.armed ? "armed" : "glow") : "dim";
  const dots: Record<Place, boolean> = {
    nest: !c || s.newCards > 0,
    arena: s.inFlight || !!c?.unread || !!c?.careerOver,
    lab: lab === "glow",
    notes: !!c && c.newNotes > 0,
    hall: false,
    rankedGate: false,
  };
  return { dots, lab, cta };
}
