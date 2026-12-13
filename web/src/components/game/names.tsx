// Names on screen (names/names.ts): a player's name where a shortened address stood (the address stays in the
// tooltip and behind the Etherscan link), a creature's name before its kind and number, and the one small control
// that sets or clears a name. Without a name, or when the site keeps none, every place shows what it showed before.
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { addressUrl } from "../../config";
import { changeName, checkName, NAME_MAX, NAME_MIN, useCreatureName, useNamesStatus, usePlayerName, type NameKind } from "../../names/names";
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

/**
 * The control that names something of the connected wallet: closed, one small link ("Give it a name", or the name
 * and "Rename"); open, a field with live feedback, Save, Remove and Cancel. Hidden while the site keeps no names.
 * Only the owner sees it (the caller decides); a browser wallet is told first that it signs, for free.
 */
export function NameControl({ kind, target, label, changeLabel, className = "" }: { kind: NameKind; target: string | number; label: string; changeLabel: string; className?: string }) {
  const status = useNamesStatus();
  const { wallet, ready } = useWalletReady();
  const guest = useIsGuest();
  const player = usePlayerName(kind === "player" ? String(target) : null);
  const creature = useCreatureName(kind === "creature" ? Number(target) : null);
  const current = kind === "player" ? player : creature;
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const id = useId();
  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);
  if (status !== "on" || !wallet) return null;

  const close = () => {
    setOpen(false);
    setError(null);
    setTimeout(() => opener.current?.focus(), 0);
  };
  const save = async (name: string) => {
    setBusy(true);
    setError(null);
    const r = await changeName(wallet, kind, target, name);
    setBusy(false);
    if (r.ok) close();
    else setError(r.reason);
  };
  if (!open)
    return (
      <p className={`name-control ${className}`}>
        {/* a creature's name already heads its plate; a player's own name shows nowhere else near the control */}
        {current && kind === "player" && (
          <>
            <span className="name-current" title="Your name in the standings">
              Name: {current}
            </span>{" "}
            ·{" "}
          </>
        )}
        <button
          ref={opener}
          type="button"
          className="link"
          disabled={!ready}
          onClick={() => {
            setText(current ?? "");
            setOpen(true);
          }}
        >
          {current ? changeLabel : label}
        </button>
      </p>
    );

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
          close();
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
      <p id={`${id}-hint`} className={`name-hint small ${check && !check.ok ? "bad" : "muted"}`} role="status">
        {hint}
      </p>
      {!guest && <p className="small muted name-free">A free signature, no transaction.</p>}
      <div className="row name-edit-actions">
        <button type="submit" className="primary" disabled={!valid || busy}>
          {busy ? (guest ? "Saving…" : "Sign in your wallet…") : "Save"}
        </button>
        {current && (
          <button type="button" disabled={busy} onClick={() => void save("")}>
            Remove the name
          </button>
        )}
        <button type="button" className="link" disabled={busy} onClick={close}>
          Cancel
        </button>
      </div>
      {error && (
        <p className="error-text small" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
