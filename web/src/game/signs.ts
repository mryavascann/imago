// The signs of a creature's own battles that this browser has seen (decrypted views kept in the view cache), for the
// "Career notes" strip. Battles never opened in this browser are not listed (their signs stay sealed).
import { expectedRange } from "@imago/rules";
import { setupCache, viewCache } from "./cache";
import { readBattle } from "./chain";
import { classAtBattle } from "./model/career";
import { ownerView, signsOf, type BattleSigns } from "./model/script";
import type { Creature } from "./types";

/** `hide`: a fought battle the player has not watched yet (its signs would tell its result): left out. */
export async function loadSigns(c: Creature, hide = 0): Promise<BattleSigns[]> {
  const ids = c.battles.slice(0, c.battlesPlayed).filter((id) => id && id !== hide);
  const out = await Promise.all(
    ids.map(async (id) => {
      const view = viewCache.get(id, "challenger");
      if (!view) return null;
      const b = await readBattle(id);
      const setup = setupCache.get(id);
      const cls = classAtBattle(c, b.battleNo);
      const ov = ownerView(view);
      const expected = setup ? expectedRange({ setup: setup.stats, evolution: cls, effectiveness: ov.effectiveness }) : null;
      return signsOf({
        battleId: id,
        battleNo: b.battleNo,
        arena: b.arena,
        view: ov,
        suppressAttuned: cls === "radiant",
        setup: setup?.stats,
        focus: setup?.focus,
        expected,
        won: b.settled ? b.challengerWins : undefined,
      });
    }),
  );
  return out.filter((x): x is BattleSigns => !!x);
}
