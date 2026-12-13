// Card & verification (/card/:id): the creature's card (form still, look, class, record, card value and score)
// and, after retirement, the browser's recomputation of each battle from the publicly revealed values.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router";
import { BackToNest, CopyNote, ErrorBox, Waiting, useArtName, useWalletReady } from "../../components/game/bits";
import { GameNav, type NextStep } from "../../components/game/GameNav";
import { HeartsDisplay } from "../../components/game/HeartsDisplay";
import { PoppedStamp } from "../../components/game/Popped";
import { WAY_ICON, WayLink, Ways } from "../../components/game/Ways";
import { CardFrame } from "../../components/game/CardFrame";
import { CreatureName, PlayerName } from "../../components/game/names";
import { ClassStamp, DrawnIcon, DrawnPart, ElementIcon, Encrypted, Lock, VerdictMark } from "../../components/game/drawn";
import { useManifest } from "../../components/Sprite";
import { StatusBar } from "../../components/StatusBar";
import { addressUrl, txUrl } from "../../config";
import { settlementCache, verifiedCache } from "../../game/cache";
import type { OwnView } from "../../game/model/ownView";
import { useOwnView } from "../../game/useOwnView";
import { findRetired, readCreature, readPendingBattle } from "../../game/chain";
import { GAME } from "../../game/deployment";
import { useAsync, useTx } from "../../game/hooks";
import { relayPublish } from "../../game/relayGame";
import { classMeaning, EvolutionReveal } from "../../components/game/arena/EvolutionReveal";
import { uiUrl, useUi } from "../../art/ui";
import { usePrefersReducedMotion } from "../../components/game/motion";
import { playSound, usePanelSound } from "../../sound";
import { evolutionSeen, markCardSeen, seenStore } from "../../game/localState";
import { artOf, careerOverEyebrow, carriedGuesses, FLED_TEXT, formatX2, heartsView, isFirstGame, lossesOf } from "../../game/model/career";
import { pendingNote, publishedNote, summarize } from "../../game/model/verify";
import { verifyCareer, type BattleRow, type Verification } from "../../game/verifyFlow";
import { invalidateWatchData } from "../Hall";
import { CLASS_LABEL, ELEMENT_NAMES, LIFESPAN, SEED_KIND, STAT_NAMES, type Creature, type EndReason } from "../../game/types";
import { useIsGuest } from "../../wallet/guest";
import { walletWords } from "../../wallet/guestFlow";

const END_TEXT: Record<EndReason, string> = {
  none: "",
  finished: "Retired after its sixth battle.",
  fled: FLED_TEXT,
  timeout: "Retired for inactivity.",
  seedDone: "Seed retired after its defences.",
  popped: "Popped: it sealed a setup that breaks the rules.",
  withPlayer: "A first-game rival: it retired with its player.",
};

export function Card() {
  const id = Number(useParams().id);
  const data = useAsync(async () => {
    const c = await readCreature(id);
    const retired = c.status === "retired" ? await findRetired(id) : null;
    const pending = c.status === "active" && !c.seed ? await readPendingBattle(id) : 0;
    return { c, retired, pending };
  }, [id]);
  if (!Number.isInteger(id) || id <= 0) return <ErrorBox error={new Error("This is not a creature number.")} />;
  if (data.error && !data.data)
    return (
      <section className="page">
        <BackToNest />
        <ErrorBox error={data.error} onRetry={data.reload} />
      </section>
    );
  if (!data.data)
    return (
      <section className="page">
        <BackToNest />
        <Waiting reading text={`Reading creature #${id} from Sepolia…`} />
      </section>
    );
  const { c, retired, pending } = data.data;
  return <CardLoaded c={c} retired={retired} pending={pending} />;
}

function CardLoaded({ c, retired, pending }: { c: Creature; retired: Awaited<ReturnType<typeof findRetired>>; pending: number }) {
  const { wallet } = useWalletReady();
  const own = !!wallet && wallet.account.toLowerCase() === c.owner.toLowerCase();
  useEffect(() => {
    if (own && c.status === "retired") markCardSeen(c.id);
  }, [own, c.id, c.status]);
  const [evoDone, setEvoDone] = useState(() => evolutionSeen(seenStore.get(), c.id));
  // a finished career opens on its reveal: nature, class stamp, score, then the verification, step by step
  // (the first game's evolution at the end of life happens with this very transaction: its scene comes first, once)
  if (own && c.status === "retired" && !c.seed && c.evoClass !== "none" && c.evolvedAt > LIFESPAN && !evoDone) return <LateEvolution c={c} cls={c.evoClass} onDone={() => setEvoDone(true)} />;
  if (c.status === "retired" && !c.seed) return <CareerReveal c={c} retired={retired} own={own} />;
  return <CardPlain c={c} retired={retired} pending={pending} own={own} />;
}

/** An evolution at the end of life, watched by its owner before the card opens (the card shows the evolved creature). */
function LateEvolution({ c, cls, onDone }: { c: Creature; cls: "radiant" | "plain" | "scarred"; onDone: () => void }) {
  return (
    <section className="page card-page">
      <div className="evo-host">
        <EvolutionReveal
          full
          after={artOf(c).ref}
          cls={cls}
          element={c.element}
          creatureId={c.id}
          guesses={{ element: c.guessElement, affinity: c.guessAffinity }}
          note="It evolved at the end of its life, with the guesses of its last battle. Retired: its whole nature is public now."
        >
          <button className="primary big" onClick={onDone}>
            To its card →
          </button>
        </EvolutionReveal>
      </div>
    </section>
  );
}

/** Counts a number up from 0 (reduced motion: shows it at once). */
function useCountUp(target: number, ms = 900, start = true): number {
  const reduced = usePrefersReducedMotion();
  const [v, setV] = useState(reduced ? target : 0);
  useEffect(() => {
    if (!start) return;
    if (reduced) return setV(target);
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const k = Math.min(1, (now - t0) / ms);
      setV(target * (1 - Math.pow(1 - k, 3)));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms, start, reduced]);
  return v;
}

/** A short drawn flipbook (fx-stamp-dust-1..3, fx-confetti-1..4), played once. */
function Flipbook({ prefix, frames, className }: { prefix: string; frames: number; className: string }) {
  const ui = useUi();
  const reduced = usePrefersReducedMotion();
  if (reduced) return null;
  const urls = Array.from({ length: frames }, (_, i) => uiUrl(ui, `${prefix}-${i + 1}`)).filter((u): u is string => !!u);
  return (
    <span className={`flipbook ${className}`} aria-hidden="true">
      {urls.map((u, i) => (
        <img key={u} src={u} alt="" draggable={false} style={{ animationDelay: `${300 + i * 100}ms` }} />
      ))}
    </span>
  );
}

const REVEAL_STEP_MS = 320;
/** Each battle's check-off sounds a little higher than the one before. */
const CHECK_RISE = 0.05;

function CareerReveal({ c, retired, own }: { c: Creature; retired: Awaited<ReturnType<typeof findRetired>>; own: boolean }) {
  const reduced = usePrefersReducedMotion();
  const art = artOf(c);
  const name = useArtName(art.ref);
  const [progress, setProgress] = useState("Reading the battles of this career from Sepolia…");
  const [afterPublish, setAfterPublish] = useState(0);
  const v = useAsync(() => verifyCareer(c, setProgress, { expectPublished: afterPublish > 0 }), [c.id, afterPublish]);
  const [evidence, setEvidence] = useState(false);
  // the evidence takes the reveal's place in the window (one view at a time, no scroll inside a scroll): start at its top
  const root = useRef<HTMLElement | null>(null);
  useEffect(() => {
    root.current?.closest(".scene-scroll")?.scrollTo({ top: 0 });
  }, [evidence]);
  // the card and its stamp come first, then the score, then the battles are checked off one by one
  const [phase, setPhase] = useState(reduced ? 3 : 0);
  useEffect(() => {
    if (reduced) return;
    const stamped = !!(c.evoClass !== "none" || c.popped);
    const t = [
      setTimeout(() => {
        setPhase(1);
        if (stamped) playSound("stamp");
      }, 500),
      setTimeout(() => setPhase(2), 1300),
      setTimeout(() => setPhase(3), 2100),
    ];
    return () => t.forEach(clearTimeout);
  }, [reduced]);
  const rows = v.data?.rows ?? [];
  const [checked, setChecked] = useState(0);
  useEffect(() => {
    if (!v.data || phase < 3) return;
    if (reduced) return setChecked(rows.length);
    setChecked(0);
    let k = 0;
    const t = setInterval(() => {
      k += 1;
      setChecked(k);
      if (k <= rows.length) playSound("check-tick", { rate: 1 + (k - 1) * CHECK_RISE, vary: false });
      if (k >= rows.length) clearInterval(t);
    }, REVEAL_STEP_MS);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v.data, phase >= 3, reduced]);
  const s = v.data ? summarize(rows.map((r) => r.verdict)) : null;
  const allChecked = !!s && checked >= rows.length;
  const sixOfSix = allChecked && s!.total > 0 && s!.verified === s!.total;
  // the album (Nest) shows the drawn seal for careers this browser verified
  const verifiedCount = allChecked ? s!.verified : null;
  const totalCount = allChecked ? s!.total : null;
  useEffect(() => {
    if (verifiedCount !== null && totalCount !== null) verifiedCache.set(c.id, { verified: verifiedCount, total: totalCount });
  }, [c.id, verifiedCount, totalCount]);
  const score = useCountUp(c.scoreX2 / 2, 900, phase >= 2);
  const shownScore = Number.isInteger(c.scoreX2 / 2) ? String(Math.round(score)) : score.toFixed(1);
  // the count-up ticks as the number changes (live only: a reduced-motion reveal shows it at once)
  const lastScore = useRef(shownScore);
  useEffect(() => {
    if (lastScore.current === shownScore) return;
    lastScore.current = shownScore;
    if (!reduced) playSound("score-tick");
  }, [shownScore, reduced]);
  // the six-of-six seal lands: once per career shown
  const sealed = useRef(false);
  useEffect(() => {
    if (!sixOfSix || sealed.current) return;
    sealed.current = true;
    playSound("sting-verified");
  }, [sixOfSix]);
  usePanelSound(evidence);
  const cls = c.evoClass !== "none" ? c.evoClass : null;
  const evolvedLine = cls
    ? c.evolvedAt > LIFESPAN
      ? "It evolved at the end of its life, with the guesses of its last battle."
      : `It evolved in battle ${c.evolvedAt}.`
    : c.endReason === "fled"
      ? FLED_TEXT
      : "It never evolved.";
  const nature = v.data?.nature;
  const opening = !v.data && !v.error;
  return (
    <section className={`page card-page reveal-page ${evidence && v.data ? "showing-evidence" : ""}`} ref={root}>
      {evidence && v.data ? (
        <div className="panel verification evidence-panel pop-in">
          <div className="evidence-head">
            <button className="primary" onClick={() => setEvidence(false)} aria-expanded={evidence}>
              Hide the evidence
            </button>
          </div>
          {/* re-reading after a publish (or failing to): said here too, not only in the card view */}
          {v.error ? <ErrorBox error={v.error} onRetry={v.reload} /> : v.loading ? <Waiting reading text={progress} /> : null}
          <Evidence data={v.data} onPublished={() => setAfterPublish((n) => n + 1)} onChanged={v.reload} />
        </div>
      ) : (
        <div className="reveal">
          <div className={`reveal-card ${phase >= 1 ? "flipped" : ""}`}>
            <CardFrame
              cls={c.evoClass}
              creature={art.ref}
              look={art.look}
              name={
                <CreatureName
                  id={c.id}
                  kind={name}
                  plain={
                    <>
                      {name} <small>#{c.id}</small>
                    </>
                  }
                />
              }
              overlays={
                <>
                  {cls && !c.popped && phase >= 1 && (
                    <span className="stamp-holder">
                      <ClassStamp cls={cls} className="card-stamp stamp-slam" />
                      <Flipbook prefix="fx-stamp-dust" frames={3} className="stamp-dust" />
                    </span>
                  )}
                  {c.popped && <PoppedStamp className="card-stamp" />}
                  {sixOfSix ? (
                    <span className="seal-holder">
                      <DrawnPart name="seal-verified" alt={`${s!.verified}/${s!.total} verified`} className="card-seal stamp-slam" />
                      <Flipbook prefix="fx-confetti" frames={4} className="seal-confetti" />
                    </span>
                  ) : (
                    <DrawnPart name="badge-pending" alt="Verification in progress" className="card-seal pending" />
                  )}
                </>
              }
            >
              <p>{cls ? `${ELEMENT_NAMES[c.element]} imago` : "Hunchling"}</p>
              <p>
                <DrawnIcon name="icon-trophy" /> {c.wins}–{lossesOf(c)} · score <strong>{formatX2(c.scoreX2)}</strong>
              </p>
            </CardFrame>
          </div>
          <div className="reveal-side panel">
            <p className="eyebrow">{careerOverEyebrow(c, own)}</p>
            <h2 className="reveal-title">
              <CreatureName id={c.id} kind={name} plain={`${name} #${c.id}`} />
              {cls ? ` · ${CLASS_LABEL[cls]}` : ""}
            </h2>
            <p className={`reveal-line ${phase >= 1 ? "in" : ""}`}>
              {evolvedLine} {cls && classMeaning(cls)}
            </p>
            {nature && (
              <p className="reveal-line in">
                <Lock open /> Its nature, now public: <ElementIcon element={nature.element} /> <strong>{ELEMENT_NAMES[nature.element]}</strong>, affinity{" "}
                <strong>{STAT_NAMES[nature.affinity]}</strong>
                {carriedGuesses(c) && ` (guessed ${ELEMENT_NAMES[c.guessElement]} / ${STAT_NAMES[c.guessAffinity]})`}.
              </p>
            )}
            <div className={`reveal-score ${phase >= 2 ? "in" : ""}`} aria-label={`Career score ${formatX2(c.scoreX2)}`}>
              <span className="score-num">{shownScore}</span>
              <span className="score-parts">
                career score = {c.wins} {c.wins === 1 ? "win" : "wins"} + card {formatX2(c.cardX2)}
              </span>
            </div>
            <ol className="verify-steps" aria-live="polite">
              <li className={opening ? "active" : "done"}>
                <span className="vs-dot" aria-hidden="true" />
                {opening ? progress || "Opening the sealed values…" : "Sealed values opened"}
              </li>
              <li className={!v.data ? "todo" : allChecked ? "done" : "active"}>
                <span className="vs-dot" aria-hidden="true" />
                {!v.data
                  ? "Recomputing every battle in your browser"
                  : allChecked
                    ? `Recomputed ${rows.length} battles in your browser`
                    : `Recomputing battle ${Math.min(checked + 1, rows.length)} of ${rows.length}…`}
                {v.data && (
                  <span className="vs-marks">
                    {rows.map((r, i) => (
                      <span key={r.battle.id} className={`vs-mark ${i < checked ? "on" : ""}`}>
                        {i < checked && <VerdictMark status={r.verdict.status} />}
                      </span>
                    ))}
                  </span>
                )}
              </li>
              <li className={!allChecked ? "todo" : sixOfSix ? "done big" : "warn"}>
                <span className="vs-dot" aria-hidden="true" />
                {s && allChecked ? (
                  <strong data-testid="verified-headline">
                    {s.verified}/{s.total} verified
                    {s.pending > 0 && ` · ${s.pending} pending`}
                    {s.mismatch > 0 && ` · ${s.mismatch} mismatch`}
                  </strong>
                ) : (
                  "Verified seal"
                )}
              </li>
            </ol>
            {s && allChecked && s.pending > 0 && <p className="muted small pending-note">{pendingNote(rowsForNote(rows))}</p>}
            {v.error ? <ErrorBox error={v.error} onRetry={v.reload} /> : null}
            {v.data && allChecked && v.data.copyTo != null && <CopyNote toBlock={v.data.copyTo} />}
            {v.data && allChecked && !v.data.published && !evidence && (
              <p className="publish-hint pop-in">
                <strong>{rows.length === LIFESPAN ? "Put it in the Hall:" : "Share the proof:"}</strong> publish the proof on-chain (one optional transaction), then anyone can verify this career from chain data
                alone.{" "}
                <button className="primary" onClick={() => setEvidence(true)}>
                  Publish…
                </button>
              </p>
            )}
            {v.data?.published && s && <p className="ok-text small">{publishedNote(s, LIFESPAN)}</p>}
            <div className="row reveal-actions">
              <button className={allChecked ? "primary game-btn" : "game-btn"} disabled={!v.data} onClick={() => setEvidence((e) => !e)} aria-expanded={evidence}>
                {evidence ? "Hide the evidence" : "See the evidence"}
              </button>
            </div>
            <Ways>
              <WayLink to={`/watch?creature=${c.id}`} icon={WAY_ICON.replay}>
                Replays
              </WayLink>
              <WayLink to="/hall" icon={WAY_ICON.hall}>
                Hall
              </WayLink>
              <WayLink to="/" icon={WAY_ICON.village} viewTransition>
                Village
              </WayLink>
            </Ways>
            {retired && (
              <p className="muted small">
                {retired.reason !== "fled" && END_TEXT[retired.reason]}{" "}
                <a href={txUrl(retired.txHash)} target="_blank" rel="noreferrer">
                  Retirement on Etherscan
                </a>
              </p>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

function Evidence({ data, onPublished, onChanged }: { data: Verification; onPublished: () => void; onChanged: () => void }) {
  const { manifest } = useManifest();
  return (
    <>
      <h2>The evidence</h2>
      <p className="muted">
        Every battle is recomputed in your browser with the game's rule module from the values the chain made public, and compared with the winner the
        chain recorded.{" "}
        {data.source !== "events"
          ? "The revealed values were read by public decryption (with the KMS proof the contract checks)."
          : data.copyTo == null && "All values come from the contract's publication events: chain data alone."}
        {data.evolution && <> Evolution class {data.evolution.ok ? "matches" : "does NOT match"} the guesses.</>}
      </p>
      {data.copyTo != null && <CopyNote toBlock={data.copyTo} />}
      <PublishBox v={data} onPublished={onPublished} />
      <DiceBox rows={data.rows} onChanged={onChanged} />
      <div className="table-scroll">
        <table className="kv verify-table stack rows">
          <thead>
            <tr>
              <th>Battle</th>
              <th>Arena</th>
              <th>Setups (P-A-S-HP · focus)</th>
              <th>Dice (hits · crits · coins)</th>
              <th>Hits (strike order)</th>
              <th>Result</th>
            </tr>
          </thead>
          <tbody>
            {data.rows.map((r) => (
              <VerifyRow key={r.battle.id} r={r} diceAbove={diceToReveal(data.rows).length > 1} arenaName={manifest?.arenas[String(r.battle.arena)]?.displayName} onChanged={onChanged} />
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">
        Contract:{" "}
        <a href={addressUrl(GAME)} target="_blank" rel="noreferrer" className="mono">
          {GAME}
        </a>
      </p>
    </>
  );
}

function CardPlain({ c, retired, pending, own }: { c: Creature; retired: Awaited<ReturnType<typeof findRetired>>; pending: number; own: boolean }) {
  // the verification result, once the panel below has it: 6/6 puts the drawn seal on the card
  const [verified, setVerified] = useState<{ verified: number; total: number } | null>(null);
  // the owner's creature in play: its last battle's result shows only once watched; anyone else sees the chain
  const ownActive = own && c.status === "active" && !c.seed;
  const view = useOwnView(c, ownActive ? pending : 0, ownActive && pending ? (settlementCache.get(pending)?.values ?? null) : null, ownActive);
  const toWatch = view.toWatch && view.marker ? { ...view.toWatch, marker: view.marker } : null;
  // only the owner can go on with it (a visitor's "Continue" would lead to a setup screen that is not theirs)
  const next: NextStep | null =
    ownActive
      ? { label: c.battlesPlayed >= LIFESPAN ? (isFirstGame(c) ? "Finish" : "Retire") : "Continue the career", to: `/setup/${c.id}` }
      : null;
  return (
    <section className="page card-page">
      <GameNav where={`Card of creature #${c.id}`} next={next} notes={c} toWatch={toWatch} />
      {c.status === "retired" && c.endReason === "fled" && <p className="notice fled">{FLED_TEXT}</p>}
      <CreatureCard c={c} verified={verified} view={ownActive ? view : null}>
        {retired && (
          <p className="muted">
            {retired.reason !== "fled" && END_TEXT[retired.reason]}{" "}
            <a href={txUrl(retired.txHash)} target="_blank" rel="noreferrer">
              Retirement on Etherscan
            </a>
          </p>
        )}
        {c.seed ? (
          <p className="muted">
            {c.status === "retired"
              ? c.reservedFor
                ? <>It only defended. Its nature and setup opened when it retired; the battle is verified on the card of <Link to={`/card/${c.reservedFor}`}>creature #{c.reservedFor}</Link>.</>
                : "It only defended. Its nature and setup opened when it retired."
              : "Seed creatures only defend; their setup opens when they retire."}
          </p>
        ) : c.status !== "retired" ? (
          <p className="muted">
            Verification opens when this creature retires: its nature and every setup become public, and this page recomputes all {LIFESPAN} battles.{" "}
            {c.lastBattle ? <Link to={`/arena/${c.lastBattle}`}>Last battle</Link> : null}
          </p>
        ) : null}
        <p className="muted small card-contract">
          Contract:{" "}
          <a href={addressUrl(GAME)} target="_blank" rel="noreferrer" className="mono">
            {GAME}
          </a>
        </p>
      </CreatureCard>
      {c.status === "retired" && !c.seed && (
        <VerificationPanel
          c={c}
          onResult={(v) => {
            setVerified(v);
            if (v) verifiedCache.set(c.id, v);
          }}
        />
      )}
    </section>
  );
}

function CreatureCard({
  c,
  verified,
  view = null,
  children,
}: {
  c: Creature;
  verified: { verified: number; total: number } | null;
  /** The owner's creature in play, as its player may see it now (else the chain as it is). */
  view?: OwnView | null;
  /** More lines at the foot of the card's panel. */
  children?: ReactNode;
}) {
  const wins = view ? view.wins : c.wins;
  const losses = view ? view.losses : lossesOf(c);
  const played = view ? view.career.battlesPlayed : c.battlesPlayed;
  const marker = view?.toWatch && view.marker ? { ...view.toWatch, text: view.marker } : null;
  // the look as its owner may see it now: an evolution watched here shows before the chain writes it
  const art = view ? view.art : artOf(c);
  const name = useArtName(art.ref);
  const cls = c.evoClass !== "none" ? c.evoClass : art.ref.kind === "creature" ? (view?.career.evolution?.class ?? "none") : "none";
  const sixOfSix = !!verified && verified.total > 0 && verified.verified === verified.total;
  const kindLine = c.seed
    ? c.seedKind === SEED_KIND.tutorial1 || c.seedKind === SEED_KIND.tutorial2
      ? "Training rival of a first game"
      : c.seedKind === SEED_KIND.stock || c.seedKind === SEED_KIND.minted
        ? "Hunchling reserved for a first game"
        : "Seed creature"
    : cls !== "none"
      ? `${ELEMENT_NAMES[art.ref.kind === "creature" ? art.ref.element : c.element]} imago`
      : c.evolvedAt
        ? "Evolving"
        : c.status === "retired"
          ? c.endReason === "fled"
            ? "Hunchling, fled before evolving"
            : "Hunchling, never evolved"
          : "Hunchling, nature hidden";
  return (
    <article className={`creature-card look-${c.popped ? "popped" : cls}`}>
      <CardFrame
        cls={cls}
        creature={art.ref}
        look={art.look}
        name={
          <CreatureName
            id={c.id}
            kind={name}
            plain={
              <>
                {name} <small>#{c.id}</small>
              </>
            }
          />
        }
        overlays={
          <>
            {cls !== "none" && !c.popped && <ClassStamp cls={cls} className="card-stamp" />}
            {c.popped && (
              <>
                <DrawnPart name="band-admin" alt="ADMIN" className="card-admin" />
                <PoppedStamp className="card-stamp" />
              </>
            )}
            {!c.seed &&
              (sixOfSix ? (
                <DrawnPart name="seal-verified" alt={`${verified!.verified}/${verified!.total} verified`} className="card-seal" />
              ) : (
                <DrawnPart name="badge-pending" alt="Verification pending" className="card-seal pending" />
              ))}
          </>
        }
      >
        <p>{kindLine}</p>
        {!c.seed && (
          <p>
            <DrawnIcon name="icon-trophy" /> {wins}–{losses} · score <strong>{formatX2(c.scoreX2)}</strong>
          </p>
        )}
      </CardFrame>
      <div className="panel card-body">
        <h1 className="card-title">
          <CreatureName id={c.id} kind={name} plain={`${name} #${c.id}`} />
        </h1>
        <p className="muted">
          {kindLine} · {c.status === "retired" ? "retired" : "active"} · owner{" "}
          <PlayerName
            address={c.owner}
            fallback={
              <a href={addressUrl(c.owner)} target="_blank" rel="noreferrer" className="mono" title={c.owner}>
                {c.owner.slice(0, 8)}…
              </a>
            }
          />
        </p>
        {!c.seed && (
          <table className="kv">
            <tbody>
              <tr>
                <th>Record</th>
                <td>
                  {wins}–{losses} in {played} of {LIFESPAN} battles
                  {marker && (
                    <>
                      {" · "}
                      <Link className="to-watch" to={`/arena/${marker.battleId}`}>
                        {marker.text}
                      </Link>
                    </>
                  )}
                </td>
              </tr>
              <tr>
                <th>Hearts</th>
                <td>
                  <HeartsDisplay view={view ? view.hearts : heartsView(c, null)} compact />
                </td>
              </tr>
              <tr>
                <th>Nature</th>
                <td>
                  {c.evoClass !== "none" || c.status === "retired" ? (
                    <span className="opened">
                      <Lock open />{" "}
                      {c.evoClass !== "none" ? (
                        <>
                          <ElementIcon element={c.element} /> {ELEMENT_NAMES[c.element]}
                        </>
                      ) : (
                        "opened at retirement"
                      )}
                    </span>
                  ) : (
                    <Encrypted what="Element and affinity" caption={false} />
                  )}
                </td>
              </tr>
              <tr>
                <th>Evolution</th>
                <td>
                  {c.evoClass !== "none"
                    ? `${CLASS_LABEL[c.evoClass]} ${c.evolvedAt > LIFESPAN ? "at the end of its life" : `in battle ${c.evolvedAt}`} (guessed ${ELEMENT_NAMES[c.guessElement]} / ${STAT_NAMES[c.guessAffinity]})`
                    : c.evolvedAt
                      ? `Attached to battle ${c.evolvedAt}, not settled yet`
                      : "Not evolved"}
                </td>
              </tr>
              <tr>
                <th>Card value</th>
                <td>{formatX2(c.cardX2)}</td>
              </tr>
              <tr>
                <th>Score (wins + card)</th>
                <td>
                  <strong>{formatX2(c.scoreX2)}</strong>
                </td>
              </tr>
            </tbody>
          </table>
        )}
        {c.seed && <p>{c.defenses} defences.</p>}
        {children}
      </div>
    </article>
  );
}

function VerificationPanel({ c, onResult }: { c: Creature; onResult: (r: { verified: number; total: number }) => void }) {
  const [progress, setProgress] = useState("Starting…");
  // right after our own publish: re-read (pinned to its receipt block) and verify from the publication events
  const [afterPublish, setAfterPublish] = useState(0);
  const v = useAsync(() => verifyCareer(c, setProgress, { expectPublished: afterPublish > 0 }), [c.id, afterPublish]);
  const { manifest } = useManifest();
  // a failure stays on screen (with "Try again" and the technical detail), also when an older result is shown
  if (v.error) return <ErrorBox error={v.error} onRetry={v.reload} />;
  if (!v.data || v.loading) return <Waiting reading text={progress || "Verifying…"} />;
  const s = summarize(v.data.rows.map((r) => r.verdict));
  const nature = v.data.nature;
  return (
    <div className="panel verification">
      <ReportResult verified={s.verified} total={s.total} onResult={onResult} />
      <h2 className={s.mismatch ? "error-text" : s.verified === s.total ? "ok-text" : ""} data-testid="verified-headline">
        {s.verified}/{s.total} verified
        {s.pending > 0 && <small className="muted"> · {s.pending} pending</small>}
        {s.mismatch > 0 && <small> · {s.mismatch} mismatch</small>}
      </h2>
      {s.pending > 0 && <p className="muted pending-note">{pendingNote(rowsForNote(v.data.rows))}</p>}
      {nature && (
        <p>
          Revealed nature: <strong>{ELEMENT_NAMES[nature.element]}</strong>, affinity <strong>{STAT_NAMES[nature.affinity]}</strong>.
          {v.data.evolution && (
            <>
              {" "}
              Evolution class {v.data.evolution.ok ? "matches" : "does NOT match"} the guesses ({CLASS_LABEL[v.data.evolution.expected as "radiant"]}).
            </>
          )}
        </p>
      )}
      <p className="muted">
        Every battle is recomputed in your browser with the game's rule module from the values the chain made public, and compared with the winner the
        chain recorded.{" "}
        {v.data.source !== "events"
          ? "The revealed values were read by public decryption (with the KMS proof the contract checks)."
          : v.data.copyTo == null && "All values come from the contract's publication events: chain data alone."}
      </p>
      {v.data.copyTo != null && <CopyNote toBlock={v.data.copyTo} />}
      <PublishBox v={v.data} onPublished={() => setAfterPublish((n) => n + 1)} />
      <DiceBox rows={v.data.rows} onChanged={v.reload} />
      <details className="verify-details">
        <summary>Battle by battle: setups, dice and hits</summary>
      <table className="kv verify-table stack rows">
        <thead>
          <tr>
            <th>Battle</th>
            <th>Arena</th>
            <th>Setups (P-A-S-HP · focus)</th>
            <th>Dice (hits · crits · coins)</th>
            <th>Hits (strike order)</th>
            <th>Result</th>
          </tr>
        </thead>
        <tbody>
          {v.data.rows.map((r) => (
            <VerifyRow key={r.battle.id} r={r} diceAbove={diceToReveal(v.data!.rows).length > 1} arenaName={manifest?.arenas[String(r.battle.arena)]?.displayName} onChanged={v.reload} />
          ))}
        </tbody>
      </table>
      </details>
    </div>
  );
}

/** Hands the verification count up to the card (once per new result). */
function ReportResult({ verified, total, onResult }: { verified: number; total: number; onResult: (r: { verified: number; total: number }) => void }) {
  useEffect(() => onResult({ verified, total }), [verified, total, onResult]);
  return null;
}

/** "Publish the proof on-chain": optional, one transaction per ≤ 50 handles (a first game: one). */
function PublishBox({ v, onPublished }: { v: Verification; onPublished: () => void }) {
  const { wallet, ready } = useWalletReady();
  const tx = useTx();
  const [done, setDone] = useState(0);
  // sent from here: stays "published" while the card reads the chain again (no second "Publish" meanwhile)
  const [sent, setSent] = useState(false);
  const words = walletWords(useIsGuest());
  // a new reading of the chain starts over: what it still misses (dice opened since) is another publication
  useEffect(() => {
    setDone(0);
    setSent(false);
  }, [v]);
  if (v.rows.length === 0) return null;
  if (v.published || sent)
    return (
      <p className="ok-text" data-testid="published">
        Published on-chain{v.copyTo == null && ": anyone can verify this career from chain data alone"} (<Link to="/watch">Replays</Link>).
      </p>
    );
  const calls = v.publishCalls;
  const career = v.rows[0]!.battle.challenger;
  const how = calls.length > 1 ? words.sentForYouEach : words.sentForYou;
  const publishAll = async () => {
    if (!wallet) return;
    for (let k = done; k < calls.length; k++) {
      const x = calls[k]!;
      if (!(await tx.run(wallet, "publish", [x.creatureIds, x.battleIds, x.cleartexts, x.proof], undefined, () => relayPublish(career, x)))) return;
      setDone(k + 1);
    }
    setSent(true);
    invalidateWatchData();
    onPublished();
  };
  return (
    <div className="notice publish-box">
      <p>
        <strong>Publish the proof on-chain (optional).</strong> One transaction{calls.length > 1 ? ` per part (${calls.length} parts)` : ""} writes these
        revealed values to the chain together with the decryption proof, which the contract checks. Then anyone can verify this career from chain data
        alone, without a decryption service — it appears in the Replays, and the Hall lists the careers whose {LIFESPAN} battles are all verified.
      </p>
      <button disabled={!ready || tx.busy || calls.length === 0} onClick={() => void publishAll()}>
        {tx.busy ? "Publishing…" : "Publish the proof on-chain"}
      </button>
      {wallet && how && <p className="muted small">{how}</p>}
      {!wallet && <span className="muted"> Connect a wallet to send it.</span>}
      {tx.status && <StatusBar title="Publish" status={tx.status} first="awaiting-signature" withDecrypt={false} />}
      {tx.error && <ErrorBox error={tx.error} onRetry={() => void publishAll()} />}
    </div>
  );
}

/** The battles of a career whose dice can open now (both creatures retired). */
const diceToReveal = (rows: readonly BattleRow[]) => rows.flatMap((r) => (r.unlock?.kind === "revealDice" ? [r.unlock.battleId] : []));

/** Two or more battles whose dice can open: one click opens them one after the other (one opens from its own row). */
function DiceBox({ rows, onChanged }: { rows: readonly BattleRow[]; onChanged: () => void }) {
  const { wallet, ready } = useWalletReady();
  const tx = useTx();
  const [opened, setOpened] = useState<number[]>([]);
  const how = walletWords(useIsGuest()).sentForYouEach;
  const battles = diceToReveal(rows);
  if (battles.length < 2) return null;
  const left = battles.filter((id) => !opened.includes(id));
  const revealAll = async () => {
    if (!wallet) return;
    for (const id of left) {
      if (!(await tx.run(wallet, "revealDice", [id]))) return;
      setOpened((xs) => [...xs, id]);
    }
    onChanged();
  };
  return (
    <div className="notice publish-box">
      <p>
        <strong>The dice of {battles.length} battles can be revealed now.</strong> Both creatures of each battle are retired; one transaction per battle,
        anyone may send it. Then this page verifies those battles too.
      </p>
      <button disabled={!ready || tx.busy || left.length === 0} onClick={() => void revealAll()}>
        {tx.busy
          ? `Revealing battle #${left[0]} (${battles.length - left.length + 1} of ${battles.length})…`
          : left.length === 0
            ? "Reading the dice…"
            : `Reveal the dice of ${left.length} ${left.length === 1 ? "battle" : "battles"}`}
      </button>
      {wallet && how && <p className="muted small">{how}</p>}
      {!wallet && <span className="muted"> Connect a wallet to send it.</span>}
      {tx.status && <StatusBar title="Reveal the dice" status={tx.status} first="awaiting-signature" withDecrypt={false} />}
      {tx.error && <ErrorBox error={tx.error} onRetry={() => void revealAll()} />}
    </div>
  );
}

/** The rows as the pending line needs them: is the rival of a pending battle still playing? */
const rowsForNote = (rows: readonly BattleRow[]) => rows.map((r) => ({ status: r.verdict.status, rivalPlaying: r.defender.status !== "retired" }));

const sideText = (s: { setup: number[]; focus: number } | null) => (s ? `${s.setup.join("-")} · ${STAT_NAMES[s.focus] ?? s.focus}` : "sealed");

function rivalLabel(d: Creature): string {
  if (d.seed && (d.seedKind === SEED_KIND.tutorial1 || d.seedKind === SEED_KIND.tutorial2)) return `training rival #${d.id}`;
  return `rival #${d.id}`;
}

/** `diceAbove`: several dice can open, so the box above the table opens them all (this row has no button for its own). */
function VerifyRow({ r, diceAbove, arenaName, onChanged }: { r: BattleRow; diceAbove: boolean; arenaName?: string; onChanged: () => void }) {
  const { wallet, ready } = useWalletReady();
  const tx = useTx();
  const sides = r.check.sides;
  const res = r.verdict.result;
  const words = walletWords(useIsGuest());
  const unlockWhy = r.unlock?.kind === "revealDice" ? words.sentForYou : words.why("the retirement");
  const dice = r.verdict.status === "pending" ? null : sides.dice;
  return (
    <>
      <tr className={`verdict-${r.verdict.status}`}>
        <td data-label="Battle">
          <Link to={`/arena/${r.battle.id}`}>
            {r.battle.battleNo}. #{r.battle.id}
          </Link>
          {r.txHash && (
            <>
              {" "}
              <a href={txUrl(r.txHash)} target="_blank" rel="noreferrer" title="Battle transaction on Etherscan">
                tx
              </a>
            </>
          )}
        </td>
        <td data-label="Arena">{arenaName ?? r.battle.arena}</td>
        <td data-label="Setups">
          #{r.battle.challenger} {sideText(sides.challenger)}
          <br />
          {rivalLabel(r.defender)} {sideText(r.verdict.status === "pending" && r.defender.status !== "retired" ? null : sides.defender)}
        </td>
        <td data-label="Dice">{dice ? `${dice.hits.join(" ")} · ${dice.crits.join(" ")} · ${dice.coins.join(" ")}` : "sealed"}</td>
        <td data-label="Hits">{res ? res.strikeHits.slice(0, res.strikeCount).join(", ") : "–"}</td>
        <td data-label="Result" className="verdict-cell">
          <VerdictMark status={r.verdict.status} />
          <small title={r.verdict.reason}>{r.verdict.reason}</small>
          {r.battle.settled && <small> Chain: {r.battle.challengerWins ? "won" : "lost"}.</small>}
        </td>
      </tr>
      {r.unlock && !(diceAbove && r.unlock.kind === "revealDice") && (
        <tr>
          <td colSpan={6}>
            {r.unlock.kind === "revealDice" ? (
              <button disabled={!ready || tx.busy} onClick={async () => wallet && (await tx.run(wallet, "revealDice", [r.battle.id])) && onChanged()}>
                Reveal the dice of battle #{r.battle.id}
              </button>
            ) : (
              <button disabled={!ready || tx.busy} onClick={async () => wallet && (await tx.run(wallet, "retire", [r.unlock!.kind === "retireInactive" ? r.unlock!.creatureId : 0])) && onChanged()}>
                Retire inactive rival #{r.defender.id} (no move for 7 days)
              </button>
            )}
            {!wallet && <span className="muted"> Connect a wallet to send it.</span>}
            {wallet && unlockWhy && <span className="muted small"> {unlockWhy}</span>}
            {tx.status && <StatusBar title="Unlock" status={tx.status} first="awaiting-signature" withDecrypt={false} />}
            {tx.error && <ErrorBox error={tx.error} />}
          </td>
        </tr>
      )}
    </>
  );
}

