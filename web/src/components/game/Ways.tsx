// The quiet ways out of a panel (Card, Notes, Village, the battle again...): a drawn icon before each word, no pill,
// grouped on their own line under the panel's game actions, so the one primary action and the game's own buttons
// stand out and a way out is found by its picture. Facts: the short pieces of a status line (hearts, record, next
// battle) as separate chips instead of one sentence. Layout and sizes in styles.css (.ways, .way, .facts).
import type { ReactNode } from "react";
import { Link } from "react-router";
import { DrawnIcon } from "./drawn";

type Icon = string | readonly string[];

/** The drawn icons of the usual ways (a list shows the first one drawn). */
export const WAY_ICON = {
  village: ["icon-back", "icon-nav-nest"],
  card: "icon-trophy",
  notes: "icon-nav-notes",
  replay: ["icon-history", "icon-nav-watch"],
  hall: ["icon-leaderboard", "icon-trophy"],
  arena: "icon-arena",
  lab: "icon-lab",
} as const satisfies Record<string, Icon>;

/** A line of ways out, apart from the actions above it. */
export function Ways({ label = "Go to", children }: { label?: string; children: ReactNode }) {
  return (
    <nav className="ways" aria-label={label}>
      {children}
    </nav>
  );
}

/** One way out: a drawn icon and its word, as a link. */
export function WayLink({ to, icon, title, viewTransition, children }: { to: string; icon: Icon; title?: string; viewTransition?: boolean; children: ReactNode }) {
  return (
    <Link className="icon-btn way" to={to} title={title} viewTransition={viewTransition}>
      <DrawnIcon name={icon} />
      <span>{children}</span>
    </Link>
  );
}

/** One way out that stays on the page (a button). */
export function WayButton({ onClick, icon, children }: { onClick: () => void; icon: Icon; children: ReactNode }) {
  return (
    <button type="button" className="icon-btn way" onClick={onClick}>
      <DrawnIcon name={icon} />
      <span>{children}</span>
    </button>
  );
}

/** A status line as separate short pieces. */
export function Facts({ children }: { children: ReactNode }) {
  return <div className="facts">{children}</div>;
}

/** One short fact in the drawn pill (an optional drawn icon first). */
export function Fact({ icon, strong = false, children }: { icon?: Icon; strong?: boolean; children: ReactNode }) {
  return (
    <span className={`tag fact ${strong ? "fact-strong" : ""}`}>
      {icon && <DrawnIcon name={icon} />}
      <span>{children}</span>
    </span>
  );
}
