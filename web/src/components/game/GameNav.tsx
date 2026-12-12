// Persistent game navigation: back to the Nest (the game's home) on the left, where you are in the middle, then
// "Career notes" (the signs of the creature's earlier battles, once it has fought) and the next step on the right.
// Sticks to the top of the screen while scrolling, so the notes are one click away in the same place on every screen.
import { useState } from "react";
import { usePanelSound } from "../../sound";
import { Link } from "react-router";
import { useAsync } from "../../game/hooks";
import { loadSigns } from "../../game/signs";
import type { Creature } from "../../game/types";
import { DrawnIcon } from "./drawn";
import { SignsStrip } from "./SignsStrip";

export type NextStep = { label: string; to?: string; onClick?: () => void; disabled?: boolean; title?: string };

export type ToWatch = { battleId: number; battleNo: number; marker: string };

export function GameNav({
  where,
  next,
  notes,
  toWatch = null,
  home = false,
}: {
  where?: string;
  next?: NextStep | null;
  /** Creature whose battle notes the nav offers. */
  notes?: Creature | null;
  /** The player's fought battle not watched yet: its signs stay out of the notes. */
  toWatch?: ToWatch | null;
  /** On the Nest itself (no back link). */
  home?: boolean;
}) {
  const [open, setOpen] = useState(false);
  usePanelSound(open);
  const showNotes = !!notes && notes.battlesPlayed > 0;
  return (
    <nav className="game-nav" aria-label="Game">
      {!home && (
        <Link to="/" className="game-nav-home icon-btn" title="Back to the village">
          <DrawnIcon name={["icon-back", "icon-nav-nest"]} /> <span>Village</span>
        </Link>
      )}
      {where && <span className="game-nav-where">{where}</span>}
      <span className="game-nav-right">
        {showNotes && (
          <button type="button" className={`game-nav-notes ${open ? "on" : ""}`} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            <DrawnIcon name="icon-nav-notes" /> Career notes{open ? " ▴" : " ▾"}
          </button>
        )}
        {next &&
          (next.to ? (
            <Link to={next.to} className="button primary game-nav-next" title={next.title}>
              {next.label} →
            </Link>
          ) : (
            <button type="button" className="primary game-nav-next" onClick={next.onClick} disabled={next.disabled} title={next.title}>
              {next.label} →
            </button>
          ))}
      </span>
      {showNotes && open && <NotesPanel c={notes!} toWatch={toWatch} onClose={() => setOpen(false)} />}
    </nav>
  );
}

function NotesPanel({ c, toWatch, onClose }: { c: Creature; toWatch: ToWatch | null; onClose: () => void }) {
  const hide = toWatch?.battleId ?? 0;
  const signs = useAsync(() => loadSigns(c, hide), [c.id, c.battlesPlayed, hide]);
  return (
    <div className="game-nav-panel" role="region" aria-label={`Career notes of creature #${c.id}`}>
      <SignsStrip signs={signs.data ?? []} loading={signs.loading} toWatch={toWatch} />
      <button type="button" className="link" onClick={onClose}>
        Close the career notes
      </button>
    </div>
  );
}
