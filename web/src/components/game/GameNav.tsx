// Persistent game navigation: back to the Nest (the game's home) on the left, where you are in the middle, and the
// next step on the right. Sticks to the top of the screen while scrolling.
import { Link } from "react-router";

export type NextStep = { label: string; to?: string; onClick?: () => void; disabled?: boolean; title?: string };

export function GameNav({ where, next }: { where?: string; next?: NextStep | null }) {
  return (
    <nav className="game-nav" aria-label="Game">
      <Link to="/" className="game-nav-home">
        ← Nest
      </Link>
      {where && <span className="game-nav-where">{where}</span>}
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
    </nav>
  );
}
