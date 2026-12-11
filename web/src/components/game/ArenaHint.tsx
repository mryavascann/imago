// The element an arena favours, shown next to the arena's name: the element's drawn icon and a two-word caption
// ("Grass +5"); the full sentence is the accessible name and the tooltip. A fixed public fact about the arena, the
// same for every player: it never says anything about a creature's own hidden element.
import { ELEMENT_ICON } from "../../art/ui";
import { arenaHint } from "../../game/model/arenaElement";
import { DrawnIcon } from "./drawn";

export function ArenaHint({ arena, arenaName, className = "" }: { arena: number; arenaName: string; className?: string }) {
  if (!Number.isInteger(arena) || arena < 0 || arena >= ELEMENT_ICON.length) return null;
  const h = arenaHint(arena, arenaName);
  return (
    <span className={`arena-hint ${className}`} role="img" aria-label={h.full} title={h.full}>
      <DrawnIcon name={ELEMENT_ICON[h.element]!} className="arena-hint-icon" />
      <span className="arena-hint-text" aria-hidden="true">
        {h.short}
      </span>
    </span>
  );
}
