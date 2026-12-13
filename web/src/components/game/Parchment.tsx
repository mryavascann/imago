// The parchment: in-between information (a lesson before a battle) flies onto the screen on an aged sheet, is read,
// and closed. One sheet at a time, over everything (portalled into the shell, so it also shows in fullscreen).
// - Art: the drawn sheet (`parchment`, `parchment-portrait` on portrait phones, its `safe` writing box, an optional
//   `parchment-seal`) when ui.json has it, else a CSS stand-in of the same proportions (art/parchment.ts).
// - Motion: flies in from the upper right and settles (about half a second); flies off in a quarter second, then
//   `onClose` runs. Reduced motion (system or the header switch): a plain fade.
// - Text: sized to the sheet so the longest lesson fits without an inner scrollbar (fitFont).
// - A modal dialog: focus moves to the primary button and returns on close; Tab stays inside; Esc closes. A click on
//   the dim backdrop does NOT close it by default: a stray tap while it flies in would dismiss a one-time lesson.
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { fitFont, insetsToCss, pickSheet } from "../../art/parchment";
import { uiUrl, useUi } from "../../art/ui";
import { usePortrait } from "../../art/village";
import { playSound } from "../../sound";
import { PAPER_CLOSE, PAPER_OPEN } from "../../sound/clicks";
import { usePrefersReducedMotion } from "./motion";

/** Text size range of the sheet (px); the body is set at the largest that fits, headings scale with it. */
const MIN_PX = 11;
const MAX_PX = 24;
/** How long the sheet takes to leave before `onClose` runs (ms); matches parchment.css. */
const LEAVE_MS = 260;
const LEAVE_CALM_MS = 170;

export type ParchmentProps = {
  /** Small line above the title (e.g. "Battle 1 of 6 · before the battle"). */
  eyebrow?: ReactNode;
  title: ReactNode;
  children: ReactNode;
  /**
   * Label of the primary button (closes the sheet). null: no primary button yet, the sheet's action is in its body
   * (focus goes to the first control there); the button takes the focus when it appears.
   */
  closeLabel?: string | null;
  /** Runs once the sheet has left the screen (after the closing motion). */
  onClose: () => void;
  /** An optional second action: closes the sheet too, then runs its own callback instead of `onClose`. */
  secondary?: { label: string; onClick: () => void };
  /** Close on a click on the dim backdrop (off by default, see above). */
  closeOnBackdrop?: boolean;
  className?: string;
};

const FOCUSABLE = 'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function Parchment({ eyebrow, title, children, closeLabel = "Got it", onClose, secondary, closeOnBackdrop = false, className = "" }: ParchmentProps) {
  const ui = useUi();
  const portrait = usePortrait();
  const calm = usePrefersReducedMotion();
  const sheet = pickSheet(ui, portrait);
  const art = sheet.part ? uiUrl(ui, sheet.part) : null;
  const seal = uiUrl(ui, "parchment-seal");
  const titleId = useId();
  const [leaving, setLeaving] = useState(false);
  const primary = useRef<HTMLButtonElement | null>(null);
  const dialog = useRef<HTMLDivElement | null>(null);
  const safe = useRef<HTMLDivElement | null>(null);
  const text = useRef<HTMLDivElement | null>(null);
  const [tight, setTight] = useState(false);
  const opened = useRef(false);
  const before = useRef<HTMLElement | null>(null);
  // the shell (so the sheet also shows in fullscreen), looked up once mounted: on the very first render of the app
  // the shell is not in the document yet, and moving a portal later would rebuild the sheet and drop its focus
  const [host, setHost] = useState<Element | null>(null);
  useLayoutEffect(() => setHost(document.querySelector(".shell") ?? document.body), []);

  // open: the paper sound (once, also under StrictMode's double effects), focus on the button; focus goes back on close
  useEffect(() => {
    if (!host) return;
    if (!opened.current) {
      opened.current = true;
      before.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      playSound([...PAPER_OPEN]);
    }
    const first = primary.current ?? dialog.current?.querySelector<HTMLElement>(`.parchment-body :is(${FOCUSABLE}), .parchment-actions :is(${FOCUSABLE})`);
    first?.focus({ preventScroll: true });
    return () => {
      const b = before.current;
      if (b && b.isConnected && b !== document.body) b.focus({ preventScroll: true });
    };
  }, [host]);
  // a primary button that appears later (the action in the body is done) takes the focus
  const hasPrimary = closeLabel !== null;
  const hadPrimary = useRef(hasPrimary);
  useEffect(() => {
    if (hasPrimary && !hadPrimary.current) primary.current?.focus({ preventScroll: true });
    hadPrimary.current = hasPrimary;
  }, [hasPrimary]);

  const leave = useCallback(
    (then: () => void) => {
      if (leaving) return;
      setLeaving(true);
      playSound([...PAPER_CLOSE]);
      window.setTimeout(then, calm ? LEAVE_CALM_MS : LEAVE_MS);
    },
    [leaving, calm],
  );
  const close = useCallback(() => leave(onClose), [leave, onClose]);

  useEffect(() => {
    const esc = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    window.addEventListener("keydown", esc, true);
    return () => window.removeEventListener("keydown", esc, true);
  }, [close]);

  // Tab and Shift+Tab stay on the sheet
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Tab" || !dialog.current) return;
    const items = [...dialog.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    if (!items.length) return;
    const first = items[0]!;
    const last = items[items.length - 1]!;
    const at = document.activeElement;
    if (e.shiftKey && (at === first || !dialog.current.contains(at))) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (at === last || !dialog.current.contains(at))) {
      e.preventDefault();
      first.focus();
    }
  };

  // the text at the largest size that fits the writing area (layout sizes ignore the flight's transform)
  useLayoutEffect(() => {
    const box = safe.current;
    const inner = text.current;
    if (!box || !inner) return;
    const fits = (px: number) => {
      inner.style.fontSize = `${px}px`;
      return inner.scrollHeight <= box.clientHeight + 1 && inner.scrollWidth <= box.clientWidth + 1;
    };
    const fit = () => {
      if (!box.clientHeight) return;
      const px = fitFont(MIN_PX, MAX_PX, fits);
      setTight(!fits(px));
    };
    fit();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(fit) : null;
    ro?.observe(box);
    let live = true;
    void document.fonts?.ready.then(() => live && fit());
    return () => {
      live = false;
      ro?.disconnect();
    };
  }, [host, sheet.part, sheet.aspect, portrait, children, title, eyebrow]);

  if (!host) return null;
  return createPortal(
    <div
      className={`parchment-root ${leaving ? "leaving" : ""} ${calm ? "calm" : ""} ${className}`}
      onMouseDown={closeOnBackdrop ? (e) => e.target === e.currentTarget && close() : undefined}
      data-testid="parchment"
    >
      <div className="parchment-dim" aria-hidden="true" />
      <div
        ref={dialog}
        className={`parchment-sheet ${sheet.portrait ? "portrait" : "landscape"} ${art ? "drawn" : "stand-in"}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        style={{ ["--aspect" as string]: String(sheet.aspect) }}
        onKeyDown={onKeyDown}
      >
        {art ? <img className="parchment-art" src={art} alt="" draggable={false} aria-hidden="true" /> : <div className="parchment-paper" aria-hidden="true" />}
        <div ref={safe} className={`parchment-safe ${tight ? "tight" : ""}`} style={insetsToCss(sheet.insets)}>
          <div ref={text} className="parchment-text">
            {eyebrow && <p className="parchment-eyebrow">{eyebrow}</p>}
            <h2 id={titleId} className="parchment-title">
              {title}
            </h2>
            <div className="parchment-body">{children}</div>
            <div className="parchment-actions">
              {secondary && (
                <button type="button" className="link" onClick={() => leave(secondary.onClick)}>
                  {secondary.label}
                </button>
              )}
              {closeLabel !== null && (
                <button ref={primary} type="button" className="primary" onClick={close}>
                  {closeLabel}
                </button>
              )}
            </div>
          </div>
        </div>
        {seal && <img className="parchment-seal" src={seal} alt="" draggable={false} aria-hidden="true" />}
      </div>
      {!art && (
        <svg className="parchment-defs" width="0" height="0" aria-hidden="true" focusable="false">
          <filter id="parchment-rough" x="-5%" y="-5%" width="110%" height="110%">
            <feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="3" seed="7" result="n" />
            <feDisplacementMap in="SourceGraphic" in2="n" scale="11" xChannelSelector="R" yChannelSelector="G" />
          </filter>
        </svg>
      )}
    </div>,
    host,
  );
}
