// Card & verification (/card/:id): the creature's card (form still, look, class, record, card value and score)
// and, after retirement, the browser's recomputation of each battle from the publicly revealed values.
import { useState } from "react";
import { Link, useParams } from "react-router";
import { BackToNest, CreatureStill, ErrorBox, Waiting, useArtName, useWalletReady } from "../../components/game/bits";
import { GameNav, type NextStep } from "../../components/game/GameNav";
import { HeartsDisplay } from "../../components/game/HeartsDisplay";
import { PoppedStamp } from "../../components/game/Popped";
import { useManifest } from "../../components/Sprite";
import { StatusBar } from "../../components/StatusBar";
import { addressUrl, txUrl } from "../../config";
import { findRetired, readCreature } from "../../game/chain";
import { GAME } from "../../game/deployment";
import { useAsync, useTx } from "../../game/hooks";
import { artOf, FLED_TEXT, formatX2, heartsView, lossesOf } from "../../game/model/career";
import { summarize } from "../../game/model/verify";
import { verifyCareer, type BattleRow } from "../../game/verifyFlow";
import { CLASS_LABEL, ELEMENT_NAMES, LIFESPAN, STAT_NAMES, type Creature, type EndReason } from "../../game/types";

const END_TEXT: Record<EndReason, string> = {
  none: "",
  finished: "Retired after its sixth battle.",
  fled: FLED_TEXT,
  timeout: "Retired for inactivity.",
  seedDone: "Seed retired after its defences.",
  popped: "Popped: it sealed a setup that breaks the rules.",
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
        <Waiting text={`Reading creature #${id} from Sepolia…`} />
      </section>
    );
  const { c, retired } = data.data;
  const next: NextStep | null =
    c.status === "active" && !c.seed ? { label: c.battlesPlayed >= LIFESPAN ? "Retire" : "Continue the career", to: `/setup/${c.id}` } : null;
  return (
    <section className="page card-page">
      <GameNav where={`Card of creature #${c.id}`} next={next} />
      {c.status === "retired" && c.endReason === "fled" && <p className="notice fled">{FLED_TEXT}</p>}
      <CreatureCard c={c} />
      {retired && (
        <p className="muted">
          {retired.reason !== "fled" && END_TEXT[retired.reason]}{" "}
          <a href={txUrl(retired.txHash)} target="_blank" rel="noreferrer">
            Retirement on Etherscan
          </a>
        </p>
      )}
      {c.status === "retired" && !c.seed ? (
        <VerificationPanel c={c} />
      ) : c.seed ? (
        <p className="muted">Seed creatures only defend; their setup opens when they retire.</p>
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

function CreatureCard({ c }: { c: Creature }) {
  const art = artOf(c);
  const name = useArtName(art.ref);
  const look = c.popped ? "popped" : c.evoClass;
  return (
    <article className={`creature-card look-${look}`}>
      <div className="card-art">
        <CreatureStill refx={art.ref} look={art.look} size={220} />
        {c.evoClass !== "none" && <span className={`stamp ${c.evoClass}`}>{CLASS_LABEL[c.evoClass]}</span>}
        {c.popped && <PoppedStamp />}
      </div>
      <div className="card-body">
        <h1>
          {name} #{c.id}
        </h1>
        <p className="muted">
          {c.seed
            ? "Seed creature"
            : c.evoClass !== "none"
              ? `${ELEMENT_NAMES[c.element]} imago`
              : c.evolvedAt
                ? "Evolving"
                : c.status === "retired"
                  ? c.endReason === "fled"
                    ? "Hunchling, fled before evolving"
                    : "Hunchling, never evolved"
                  : "Hunchling, nature hidden"}{" "}
          ·{" "}
          {c.status === "retired" ? "retired" : "active"} · owner{" "}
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
                <th>Evolution</th>
                <td>
                  {c.evoClass !== "none"
                    ? `${CLASS_LABEL[c.evoClass]} in battle ${c.evolvedAt} (guessed ${ELEMENT_NAMES[c.guessElement]} / ${STAT_NAMES[c.guessAffinity]})`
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

function VerificationPanel({ c }: { c: Creature }) {
  const [progress, setProgress] = useState("Starting…");
  const v = useAsync(() => verifyCareer(c, setProgress), [c.id]);
  const { manifest } = useManifest();
  if (v.error && !v.data) return <ErrorBox error={v.error} onRetry={v.reload} />;
  if (!v.data) return <Waiting text={progress || "Verifying…"} />;
  const s = summarize(v.data.rows.map((r) => r.verdict));
  return (
    <div className="card verification">
      <h2 className={s.mismatch ? "error-text" : s.verified === s.total ? "ok-text" : ""}>
        {s.verified}/{s.total} verified
        {s.pending > 0 && <small className="muted"> · {s.pending} pending</small>}
        {s.mismatch > 0 && <small> · {s.mismatch} mismatch</small>}
      </h2>
      <p>
        Revealed nature: <strong>{ELEMENT_NAMES[v.data.nature.element]}</strong>, affinity <strong>{STAT_NAMES[v.data.nature.affinity]}</strong>.
        {v.data.evolution && (
          <>
            {" "}
            Evolution class {v.data.evolution.ok ? "matches" : "does NOT match"} the guesses ({CLASS_LABEL[v.data.evolution.expected as "radiant"]}).
          </>
        )}
      </p>
      <p className="muted">
        Every battle is recomputed in your browser with the game's rule module from the values the chain made public, and compared with the winner the
        chain recorded{v.data.rows.some((r) => r.evidence.ownView) ? " (and with the private view this browser decrypted)" : ""}.
      </p>
      <table className="kv verify-table">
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
    </div>
  );
}

const sideText = (s: { setup: number[]; focus: number } | null) => (s ? `${s.setup.join("-")} · ${STAT_NAMES[s.focus] ?? s.focus}` : "sealed");

function VerifyRow({ r, arenaName, onChanged }: { r: BattleRow; arenaName?: string; onChanged: () => void }) {
  const { wallet, ready } = useWalletReady();
  const tx = useTx();
  const e = r.evidence;
  const res = r.verdict.result;
  return (
    <>
      <tr className={`verdict-${r.verdict.status}`}>
        <td>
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
        <td>{arenaName ?? r.battle.arena}</td>
        <td>
          #{r.battle.challenger} {sideText(e.challenger)}
          <br />
          rival #{r.defender.id} {sideText(e.defender)}
        </td>
        <td>{e.dice ? `${e.dice.hits.join(" ")} · ${e.dice.crits.join(" ")} · ${e.dice.coins.join(" ")}` : "sealed"}</td>
        <td>{res ? res.strikeHits.slice(0, res.strikeCount).join(", ") : "–"}</td>
        <td>
          <strong>{r.verdict.status}</strong>
          <br />
          <small>{r.verdict.reason}</small>
          {e.chain.settled && <small> Chain: {e.chain.challengerWins ? "won" : "lost"}.</small>}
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
