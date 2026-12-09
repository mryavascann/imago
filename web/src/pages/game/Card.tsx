// Card & verification (/card/:id): the creature's card (form still, look, class, record, card value and score)
// and, after retirement, the browser's recomputation of each battle from the publicly revealed values.
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { BackToNest, ErrorBox, Waiting, useArtName, useWalletReady } from "../../components/game/bits";
import { GameNav, type NextStep } from "../../components/game/GameNav";
import { HeartsDisplay } from "../../components/game/HeartsDisplay";
import { PoppedStamp } from "../../components/game/Popped";
import { CardFrame, type FrameKind } from "../../components/game/CardFrame";
import { ClassStamp, DrawnIcon, DrawnPart, ElementIcon, Encrypted, Lock } from "../../components/game/drawn";
import { useManifest } from "../../components/Sprite";
import { StatusBar } from "../../components/StatusBar";
import { addressUrl, txUrl } from "../../config";
import { findRetired, readCreature } from "../../game/chain";
import { GAME } from "../../game/deployment";
import { useAsync, useTx } from "../../game/hooks";
import { PATH_OF_AFFINITY } from "@imago/rules";
import type { Element } from "../../art/manifest";
import { EvolutionReveal } from "../../components/game/arena/EvolutionReveal";
import { artOf, FLED_TEXT, formatX2, heartsView, isFirstGame, lossesOf } from "../../game/model/career";
import { summarize } from "../../game/model/verify";
import { verifyCareer, type BattleRow, type Verification } from "../../game/verifyFlow";
import { CLASS_LABEL, ELEMENT_NAMES, LIFESPAN, SEED_KIND, STAT_NAMES, type Creature, type EndReason } from "../../game/types";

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
    return { c, retired };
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
  const { c, retired } = data.data;
  return <CardLoaded c={c} retired={retired} />;
}

function CardLoaded({ c, retired }: { c: Creature; retired: Awaited<ReturnType<typeof findRetired>> }) {
  // the verification result, once the panel below has it: 6/6 puts the drawn seal on the card
  const [verified, setVerified] = useState<{ verified: number; total: number } | null>(null);
  const next: NextStep | null =
    c.status === "active" && !c.seed
      ? { label: c.battlesPlayed >= LIFESPAN ? (isFirstGame(c) ? "Finish" : "Retire") : "Continue the career", to: `/setup/${c.id}` }
      : null;
  return (
    <section className="page card-page">
      <GameNav where={`Card of creature #${c.id}`} next={next} notes={c} />
      {c.status === "retired" && c.endReason === "fled" && <p className="notice fled">{FLED_TEXT}</p>}
      {c.status === "retired" && isFirstGame(c) && c.evoClass !== "none" && (
        <EvolutionReveal
          after={{ kind: "creature", element: (c.element & 3) as Element, path: PATH_OF_AFFINITY[c.guessAffinity] ?? "attack" }}
          cls={c.evoClass}
          element={c.element}
          creatureId={c.id}
          guesses={{ element: c.guessElement, affinity: c.guessAffinity }}
          note={c.evolvedAt > LIFESPAN ? "It evolved at the end of its life, with the guesses of its last battle. Retired: its whole nature is public now." : "Retired: its whole nature is public now."}
        />
      )}
      <CreatureCard c={c} verified={verified} />
      {retired && (
        <p className="muted">
          {retired.reason !== "fled" && END_TEXT[retired.reason]}{" "}
          <a href={txUrl(retired.txHash)} target="_blank" rel="noreferrer">
            Retirement on Etherscan
          </a>
        </p>
      )}
      {c.status === "retired" && !c.seed ? (
        <VerificationPanel c={c} onResult={setVerified} />
      ) : c.seed ? (
        <p className="muted">
          {c.status === "retired"
            ? c.reservedFor
              ? <>It only defended. Its nature and setup opened when it retired; the battle is verified on the card of <Link to={`/card/${c.reservedFor}`}>creature #{c.reservedFor}</Link>.</>
              : "It only defended. Its nature and setup opened when it retired."
            : "Seed creatures only defend; their setup opens when they retire."}
        </p>
      ) : (
        <p className="muted">
          Verification opens when this creature retires: its nature and every setup become public, and this page recomputes all {LIFESPAN} battles.{" "}
          {c.lastBattle ? <Link to={`/arena/${c.lastBattle}`}>Last battle</Link> : null}
        </p>
      )}
      <p className="muted">
        Contract:{" "}
        <a href={addressUrl(GAME)} target="_blank" rel="noreferrer" className="mono">
          {GAME}
        </a>
      </p>
    </section>
  );
}

function CreatureCard({ c, verified }: { c: Creature; verified: { verified: number; total: number } | null }) {
  const art = artOf(c);
  const name = useArtName(art.ref);
  const kind: FrameKind = c.evoClass === "none" ? "plain" : c.evoClass;
  const sixOfSix = !!verified && verified.total > 0 && verified.verified === verified.total;
  const kindLine = c.seed
    ? c.seedKind === SEED_KIND.tutorial1 || c.seedKind === SEED_KIND.tutorial2
      ? "Training rival of a first game"
      : c.seedKind === SEED_KIND.stock || c.seedKind === SEED_KIND.minted
        ? "Hunchling reserved for a first game"
        : "Seed creature"
    : c.evoClass !== "none"
      ? `${ELEMENT_NAMES[c.element]} imago`
      : c.evolvedAt
        ? "Evolving"
        : c.status === "retired"
          ? c.endReason === "fled"
            ? "Hunchling, fled before evolving"
            : "Hunchling, never evolved"
          : "Hunchling, nature hidden";
  return (
    <article className={`creature-card look-${c.popped ? "popped" : c.evoClass}`}>
      <CardFrame
        kind={kind}
        creature={art.ref}
        look={art.look}
        name={
          <>
            {name} <small>#{c.id}</small>
          </>
        }
        overlays={
          <>
            {c.evoClass !== "none" && !c.popped && <ClassStamp cls={c.evoClass} className="card-stamp" />}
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
            <DrawnIcon name="icon-trophy" /> {c.wins}–{lossesOf(c)} · score <strong>{formatX2(c.scoreX2)}</strong>
          </p>
        )}
      </CardFrame>
      <div className="panel card-body">
        <h1 className="card-title">
          {name} #{c.id}
        </h1>
        <p className="muted">
          {kindLine} · {c.status === "retired" ? "retired" : "active"} · owner{" "}
          <a href={addressUrl(c.owner)} target="_blank" rel="noreferrer" className="mono">
            {c.owner.slice(0, 8)}…
          </a>
        </p>
        {!c.seed && (
          <table className="kv">
            <tbody>
              <tr>
                <th>Record</th>
                <td>
                  {c.wins}–{lossesOf(c)} in {c.battlesPlayed} of {LIFESPAN} battles
                </td>
              </tr>
              <tr>
                <th>Hearts</th>
                <td>
                  <HeartsDisplay view={heartsView(c, null)} compact />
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
        {v.data.source === "events"
          ? "All values come from the contract's publication events: chain data alone."
          : "The revealed values were read by public decryption (with the KMS proof the contract checks)."}
      </p>
      <PublishBox v={v.data} onPublished={() => setAfterPublish((n) => n + 1)} />
      <details className="verify-details">
        <summary>Battle by battle: setups, dice and hits</summary>
      <table className="kv verify-table stack">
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
            <VerifyRow key={r.battle.id} r={r} arenaName={manifest?.arenas[String(r.battle.arena)]?.displayName} onChanged={v.reload} />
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
  if (v.rows.length === 0) return null;
  if (v.published)
    return (
      <p className="ok-text" data-testid="published">
        Published on-chain: anyone can verify this career from chain data alone (<Link to="/watch">Watch</Link>).
      </p>
    );
  const calls = v.publishCalls;
  const publishAll = async () => {
    if (!wallet) return;
    for (let k = done; k < calls.length; k++) {
      const x = calls[k]!;
      if (!(await tx.run(wallet, "publish", [x.creatureIds, x.battleIds, x.cleartexts, x.proof]))) return;
      setDone(k + 1);
    }
    onPublished();
  };
  return (
    <div className="notice publish-box">
      <p>
        <strong>Publish the proof on-chain (optional).</strong> One transaction{calls.length > 1 ? ` per part (${calls.length} parts)` : ""} writes these
        revealed values to the chain together with the decryption proof, which the contract checks. Then anyone can verify this career from chain data
        alone, without a decryption service — it appears on the Watch page.
      </p>
      <button disabled={!ready || tx.busy || calls.length === 0} onClick={() => void publishAll()}>
        {tx.busy ? "Publishing…" : "Publish the proof on-chain"}
      </button>
      {!wallet && <span className="muted"> Connect a wallet to send it.</span>}
      {tx.status && <StatusBar title="Publish" status={tx.status} first="awaiting-signature" withDecrypt={false} />}
      {tx.error && <ErrorBox error={tx.error} onRetry={() => void publishAll()} />}
    </div>
  );
}

const sideText = (s: { setup: number[]; focus: number } | null) => (s ? `${s.setup.join("-")} · ${STAT_NAMES[s.focus] ?? s.focus}` : "sealed");

function rivalLabel(d: Creature): string {
  if (d.seed && (d.seedKind === SEED_KIND.tutorial1 || d.seedKind === SEED_KIND.tutorial2)) return `training rival #${d.id}`;
  return `rival #${d.id}`;
}

function VerifyRow({ r, arenaName, onChanged }: { r: BattleRow; arenaName?: string; onChanged: () => void }) {
  const { wallet, ready } = useWalletReady();
  const tx = useTx();
  const sides = r.check.sides;
  const res = r.verdict.result;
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
        <td data-label="Result">
          <strong>{r.verdict.status}</strong>
          <br />
          <small>{r.verdict.reason}</small>
          {r.battle.settled && <small> Chain: {r.battle.challengerWins ? "won" : "lost"}.</small>}
        </td>
      </tr>
      {r.unlock && (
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
            {tx.status && <StatusBar title="Unlock" status={tx.status} first="awaiting-signature" withDecrypt={false} />}
            {tx.error && <ErrorBox error={tx.error} />}
          </td>
        </tr>
      )}
    </>
  );
}

