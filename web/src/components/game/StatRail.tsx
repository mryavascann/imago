// One stat of the setup as a drawn rail of eight sockets with gold point tokens. Tap a socket to fill the rail up to
// it, tap the last token to take it back, drag along the rail, or use the arrow keys (the rail is a slider). Every
// change goes through `onChange` with the wanted value; the caller clamps it with setStat (budget and maximum), so the
// rail can never produce an invalid setup. On narrow screens drawn − / + buttons beside the rail are the tap targets
// (CSS shows them only where the eight sockets are too small to tap).
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { uiPart, uiUrl, useUi } from "../../art/ui";
import { StatIcon } from "./drawn";
import { playSound } from "../../sound";

export function StatRail({
  stat,
  label,
  value,
  max,
  disabled,
  onChange,
}: {
  stat: number;
  label: string;
  value: number;
  /** Most this stat can take with the other stats as they are (shown as the reachable sockets). */
  max: number;
  disabled?: boolean;
  onChange: (value: number) => void;
}) {
  // the player's own changes sound (a token placed or taken back), only when the clamped value really changes
  const asked = useRef(-1e9);
  const ask = (v: number) => {
    asked.current = performance.now();
    onChange(v);
  };
  const ui = useUi();
  const rail = uiPart(ui, "socket-rail");
  const railUrl = uiUrl(ui, "socket-rail");
  const token = uiUrl(ui, "point-token");
  // the drawn − / + buttons (icon-minus / icon-plus); a glyph in Lilita stands in if one is missing
  const minus = uiUrl(ui, "icon-minus");
  const plus = uiUrl(ui, "icon-plus");
  const sockets = (rail?.sockets as [number, number][] | undefined) ?? Array.from({ length: 8 }, (_, k) => [((k + 0.5) / 8) * 900, 33] as [number, number]);
  const width = rail?.width ?? 900;
  const height = rail?.height ?? 67;
  const dragging = useRef(false);
  // a token taken back pops out of its socket (a different motion from the one settling in)
  const prev = useRef(value);
  const [leaving, setLeaving] = useState<{ to: number; id: number } | null>(null);
  useEffect(() => {
    if (value !== prev.current && performance.now() - asked.current < 500) playSound(value > prev.current ? "token-place" : "token-remove");
    if (value < prev.current) {
      setLeaving({ to: prev.current, id: Date.now() });
      const t = setTimeout(() => setLeaving(null), 260);
      prev.current = value;
      return () => clearTimeout(t);
    }
    prev.current = value;
  }, [value]);
  const ref = useRef<HTMLDivElement | null>(null);

  /** Socket nearest to a pointer position; -1 left of the first socket. */
  const socketAt = (clientX: number) => {
    const box = ref.current!.getBoundingClientRect();
    const x = ((clientX - box.left) / box.width) * width;
    const gap = sockets.length > 1 ? sockets[1]![0] - sockets[0]![0] : width / 8;
    if (x < sockets[0]![0] - gap / 2) return -1;
    let best = 0;
    for (let k = 1; k < sockets.length; k++) if (Math.abs(sockets[k]![0] - x) < Math.abs(sockets[best]![0] - x)) best = k;
    return best;
  };
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    const k = socketAt(e.clientX);
    // tapping the last token takes it back; any other socket fills the rail up to it
    ask(k === value - 1 ? k : k + 1);
    dragging.current = true;
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragging.current || disabled) return;
    const k = socketAt(e.clientX);
    if (k + 1 !== value) ask(k + 1);
  };
  const up = () => {
    dragging.current = false;
  };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    const next = { ArrowRight: value + 1, ArrowUp: value + 1, ArrowLeft: value - 1, ArrowDown: value - 1, Home: 0, End: 8 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    ask(Math.max(0, next));
  };

  return (
    <div className={`stat-row ${disabled ? "disabled" : ""}`}>
      <span className="stat-label">
        <StatIcon stat={stat} />
        <span className="stat-name">{label}</span>
      </span>
      <button
        type="button"
        className="rail-step minus"
        tabIndex={-1}
        aria-label={`Less ${label}`}
        disabled={disabled || value <= 0}
        onClick={() => ask(Math.max(0, value - 1))}
      >
        {minus ? <img src={minus} alt="" draggable={false} /> : <span aria-hidden="true">−</span>}
      </button>
      <div
        ref={ref}
        className="stat-rail"
        style={{ aspectRatio: `${width} / ${height}` }}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={8}
        aria-valuenow={value}
        aria-valuetext={`${value} of 8`}
        aria-disabled={disabled || undefined}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onKeyDown={key}
      >
        {railUrl && <img className="stat-rail-img" src={railUrl} alt="" draggable={false} />}
        {sockets.map(([x, y], k) => (
          <span
            key={k}
            className={`socket ${k < value ? "full" : k < max ? "open" : "closed"}`}
            style={{ left: `${(x / width) * 100}%`, top: `${(y / height) * 100}%` }}
            aria-hidden="true"
          >
            {k < value && token && <img src={token} alt="" draggable={false} />}
            {k >= value && leaving && k < leaving.to && token && <img key={`out-${leaving.id}`} className="token-out" src={token} alt="" draggable={false} />}
          </span>
        ))}
      </div>
      <button
        type="button"
        className="rail-step plus"
        tabIndex={-1}
        aria-label={`More ${label}`}
        disabled={disabled || value >= max}
        onClick={() => ask(value + 1)}
      >
        {plus ? <img src={plus} alt="" draggable={false} /> : <span aria-hidden="true">+</span>}
      </button>
      <span className="stat-value" aria-hidden="true">
        {value}
      </span>
    </div>
  );
}

/** The tokens still to place, drawn (the budget left), with the number for screen readers. */
export function TokenTray({ left, total }: { left: number; total: number }) {
  const ui = useUi();
  const token = uiUrl(ui, "point-token");
  const socket = uiUrl(ui, "token-socket");
  return (
    <div className="token-tray" role="status" aria-label={left === 0 ? `All ${total} points spread` : `${left} of ${total} points left`}>
      <span className="token-tray-tokens" aria-hidden="true">
        {Array.from({ length: Math.max(0, left) }, (_, k) => token && <img key={k} src={token} alt="" draggable={false} />)}
        {left === 0 && socket && <img src={socket} alt="" draggable={false} className="empty" />}
      </span>
      <span className="token-tray-text">{left === 0 ? `All ${total} points spread.` : `${left} point${left === 1 ? "" : "s"} left`}</span>
    </div>
  );
}
