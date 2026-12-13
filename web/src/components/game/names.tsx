// Names on screen (names/names.ts): a player's name where a shortened address stood (the address stays in the
// tooltip and behind the Etherscan link), a creature's name before its kind and number, and the small pencil that
// opens the editor that sets or clears a name (the Nest plate's title, the player's own row in Ranked). Without a
// name, or when the site keeps none, every place shows what it showed before.
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { addressUrl } from "../../config";
import { changeName, checkName, NAME_MAX, NAME_MIN, pencilLabel, useCreatureName, useNamesStatus, usePlayerName, type NameKind } from "../../names/names";
import { useIsGuest } from "../../wallet/guest";
import { useWalletReady } from "./bits";

/** The player's name (an Etherscan link with the address as its tooltip), else `fallback` as before. */
export function PlayerName({ address, fallback, className = "" }: { address: string; fallback: ReactNode; className?: string }) {
  const name = usePlayerName(address);
  if (!name) return <>{fallback}</>;
  return (
    <a href={addressUrl(address)} target="_blank" rel="noreferrer" className={`player-name ${className}`} title={address}>
      {name}
    </a>
  );
}

/** "Ember · Embermoth #226" (kind and number smaller) for a named creature, else `plain` as before. */
export function CreatureName({ id, kind, plain }: { id: number; kind: string; plain: ReactNode }) {
  const given = useCreatureName(id);
  if (!given) return <>{plain}</>;
  return (
    <>
      <span className="given-name">{given}</span>{" "}
      <small className="given-kind">
        <span className="given-dot">· </span>
        {kind} #{id}
      </small>
    </>
  );
}

/** The same as one line of text (labels, the battle log). */
export const creatureText = (kind: string, id: number, given: string | null) => (given ? `${given} · ${kind} #${id}` : `${kind} #${id}`);

/** The naming of one thing of the connected wallet: whether it can be named here, its name now, and the editor's state. */
export function useNaming(kind: NameKind, target: string | number) {
  const status = useNamesStatus();
  const { wallet, ready } = useWalletReady();
  const player = usePlayerName(kind === "player" ? String(target) : null);
  const creature = useCreatureName(kind === "creature" ? Number(target) : null);
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement | null>(null);
  // hidden while the site keeps no names, and without a wallet to sign
  const shown = status === "on" && !!wallet;
  return {
    kind,
    target,
    wallet,
    ready,
    shown,
    current: kind === "player" ? player : creature,
    open: open && shown,
    opener,
    start: () => setOpen(true),
    close: () => {
      setOpen(false);
      setTimeout(() => opener.current?.focus(), 0);
    },
  };
}
export type Naming = ReturnType<typeof useNaming>;

/** A small drawn-style pencil (ink line, like the HUD's outlines); decorative, the button carries the words. */
export function PencilGlyph() {
  return (
    <svg className="pencil-glyph" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M4 20l1.2-4.6L15.6 5a2.1 2.1 0 0 1 3 0l.4.4a2.1 2.1 0 0 1 0 3L8.6 18.8z" />
      <path d="M13.8 6.8l3.4 3.4M5.2 15.4l3.4 3.4" />
    </svg>
  );
}

/**
 * The pencil that opens the editor (only the owner sees it: the caller decides). Its words ("Give it a name",
 * "Change your name", ...) are its tooltip and accessible name; `text` adds a short visible label beside the pencil.
 */
export function NamePencil({ naming, text, className = "" }: { naming: Naming; text?: string; className?: string }) {
  if (!naming.shown) return null;
  const words = pencilLabel(naming.kind, !!naming.current);
  return (
    <button
      ref={naming.opener}
      type="button"
      className={`name-pencil ${text ? "with-text" : ""} ${className}`}
      title={words}
      aria-label={text && naming.current ? `${words}: ${naming.current}` : words}
      aria-expanded={naming.open}
      disabled={!naming.ready}
      onClick={() => (naming.open ? naming.close() : naming.start())}
    >
      <PencilGlyph />
      {text && <span className="name-pencil-text">{text}</span>}
    </button>
  );
}

/** The open editor: a field with live feedback, Save, Remove and Cancel; a browser wallet is told first that it signs, for free. */
export function NameEditor({ naming, className = "" }: { naming: Naming; className?: string }) {
  if (!naming.open || !naming.wallet) return null;
  return <NameForm key={`${naming.kind}:${naming.target}`} naming={naming} wallet={naming.wallet} className={className} />;
}

function NameForm({ naming, wallet, className }: { naming: Naming; wallet: NonNullable<Naming["wallet"]>; className: string }) {
  const { kind, target, current } = naming;
  const guest = useIsGuest();
  const [text, setText] = useState(current ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement | null>(null);
  const id = useId();
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  const save = async (name: string) => {
    setBusy(true);
    setError(null);
    const r = await changeName(wallet, kind, target, name);
    setBusy(false);
    if (r.ok) naming.close();
    else setError(r.reason);
  };
  const check = text === "" ? null : checkName(text);
  const valid = !!check && check.ok && text !== current;
  const hint = check && !check.ok ? check.reason : `${text.length}/${NAME_MAX}`;
  return (
    <form
      className={`name-edit ${className}`}
      onSubmit={(e) => {
        e.preventDefault();
        if (valid && !busy) void save(text);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          naming.close();
        }
      }}
    >
      <label htmlFor={id} className="name-edit-label">
        {kind === "player" ? "Your name in the standings" : "Its name"}
      </label>
      <input
        id={id}
        ref={input}
        value={text}
        maxLength={NAME_MAX}
        autoComplete="off"
        spellCheck={false}
        placeholder={`${NAME_MIN}-${NAME_MAX} letters`}
        aria-describedby={`${id}-hint`}
        aria-invalid={!!check && !check.ok}
        disabled={busy}
        onChange={(e) => {
          setText(e.target.value);
          setError(null);
        }}
      />
      <p id={`${id}-hint`} className={`name-hint ${check && !check.ok ? "bad" : ""}`} role="status">
        {hint}
      </p>
      {!guest && <p className="name-free">A free signature, no transaction.</p>}
      <div className="name-edit-actions">
        <button type="submit" className="primary" disabled={!valid || busy}>
          {busy ? (guest ? "Saving…" : "Sign in your wallet…") : "Save"}
        </button>
        {current && (
          <button type="button" disabled={busy} onClick={() => void save("")}>
            Remove
          </button>
        )}
        <button type="button" disabled={busy} onClick={naming.close}>
          Cancel
        </button>
      </div>
      {error && (
        <p className="name-error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
