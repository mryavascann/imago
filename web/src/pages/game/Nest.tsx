// Nest (/): the game's home. The current creature comes first with ONE primary action (watch the last battle,
// prepare the next one, or finish); then the other creatures, the album and the pool. A battle on its way gets a
// banner. Hatching is the primary action only when no creature is in play: a wallet that never hatched starts its
// FIRST GAME (mode 0: six tutorial-guided battles; the intro plays while the encryption library loads), everyone
// else hatches for free play (mode 1).
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import { CreatureStill, ErrorBox, Waiting, WalletHint, useArtName, useWalletReady } from "../../components/game/bits";
import { DrawnIcon } from "../../components/game/drawn";
import { GameNav } from "../../components/game/GameNav";
import { MiniStage } from "../../components/game/MiniStage";
import { HeartsDisplay } from "../../components/game/HeartsDisplay";
import { NatureButton } from "../../components/game/NatureButton";
import { PoppedStamp } from "../../components/game/Popped";
import { TutorialIntro } from "../../components/game/tutorial/Tutorial";
import { StatusBar } from "../../components/StatusBar";
import { fheDiagnostics, preloadFhe } from "../../fhe/sdk";
import { battleFlow } from "../../game/battleFlow";
import { settlementCache, viewCache } from "../../game/cache";
import { findOwnedCreatures, noteCreatedId, readCreature, readFirstGameOpen, readPendingBattle, readPoolCounts, readStock, readTotals } from "../../game/chain";
import { useAsync, useInterval, useTx } from "../../game/hooks";
import {
  artOf,
  creatureLabel,
  FLED_TEXT,
  formatX2,
  gateFor,
  heartsView,
  isFirstGame,
  lossesOf,
  pendingState,
  projectCareer,
  type PendingState,
} from "../../game/model/career";
import { receiptEvents } from "../../game/tx";
import { CLASS_LABEL, LIFESPAN, MODE_FIRST_GAME, MODE_FREE, type Creature } from "../../game/types";
import { useStore } from "../../lib/store";
import { isTerminal } from "../../tx/status";

type Row = { c: Creature; pending: number; rivalActive?: boolean };

async function loadMine(account: string): Promise<Row[]> {
  const ids = await findOwnedCreatures(account as `0x${string}`);
  const rows = await Promise.all(
    ids.map(async (id) => {
      const c = await readCreature(id);
      const pending = c.status === "active" && !c.seed ? await readPendingBattle(id) : 0;
      let rivalActive: boolean | undefined;
      if (c.status === "active" && !c.seed && c.battlesPlayed < LIFESPAN) rivalActive = c.opponent !== 0;
      return { c, pending, rivalActive };
    }),
  );
  return rows.reverse();
}

/** What this browser knows about a creature's last fought battle: read or not, and its decided result. */
function rowState(r: Row) {
  const settlement = r.pending ? settlementCache.get(r.pending) : null;
  const read = !!settlement || (!!r.pending && !!viewCache.get(r.pending, "challenger"));
  const pending: PendingState = pendingState(r.c, r.pending, read);
  const projected = projectCareer(r.c, settlement?.values ?? null);
  return { pending, projected, hearts: heartsView(r.c, settlement ? projected : null), gate: gateFor(projected) };
}

/** The one thing to do next with a creature in play. */
function primaryAction(r: Row, s: ReturnType<typeof rowState>): { label: string; to: string } | null {
  const c = r.c;
  if (c.status !== "active" || c.seed) return null;
  if (s.pending.kind === "unread") return { label: `Watch battle ${s.pending.battleNo}`, to: `/arena/${s.pending.battleId}` };
  if (s.projected.status === "fled") return { label: "Retire (it fled)", to: `/setup/${c.id}` };
  if (s.projected.battlesPlayed >= LIFESPAN) return { label: isFirstGame(c) ? "Finish the first game" : "Retire", to: `/setup/${c.id}` };
  if (r.rivalActive === false && c.lastBattleSettled) return { label: "Pick a new rival", to: `/setup/${c.id}` };
  return { label: `Prepare battle ${s.projected.battlesPlayed + 1}`, to: `/setup/${c.id}` };
}

export function Nest() {
  const { wallet, ready } = useWalletReady();
  const navigate = useNavigate();
  const flow = useStore(battleFlow);
  const fhe = useStore(fheDiagnostics);
  const pool = useAsync(() => Promise.all([readPoolCounts(), readTotals(), readStock()]), []);
  useInterval(pool.reload, 30_000);
  const mine = useAsync(() => (wallet ? loadMine(wallet.account) : Promise.resolve([] as Row[])), [wallet?.account]);
  const firstOpen = useAsync(async () => (wallet ? readFirstGameOpen(wallet.account) : false), [wallet?.account]);
  const hatch = useTx();
  const [intro, setIntro] = useState(false);
  useEffect(preloadFhe, []);
  const [lastMode, setLastMode] = useState<number>(MODE_FREE);

  const inFlight = flow.record && !flow.record.battleId && !isTerminal(flow.record.action.phase) ? flow.record : null;
  const active = (mine.data ?? []).filter((r) => r.c.status === "active" && !r.c.seed);
  const album = (mine.data ?? []).filter((r) => r.c.status !== "active" || r.c.seed);
  const [current, ...others] = active;
  // no wallet yet: a newcomer is shown the first game (the wallet's own answer decides once it is connected)
  const firstGame = !wallet || firstOpen.data === true;

  const onHatch = async (mode: number) => {
    if (!wallet) return;
    setIntro(false);
    setLastMode(mode);
    const receipt = await hatch.run(wallet, "hatch", [mode]);
    if (!receipt) return;
    const ev = receiptEvents(receipt, "Hatched")[0];
    // the next screen reads the new creature at (or after) this receipt's block, and waits if the node is behind
    if (ev) noteCreatedId("creature", Number(ev.id));
    mine.reload();
    pool.reload();
    firstOpen.reload();
    // let the broken egg show for a moment before the first battle's screen
    if (ev) setTimeout(() => navigate(`/setup/${Number(ev.id)}`), 900);
  };
  const noRivals = hatch.error?.code === "NoRivals";
  const hatchIsPrimary = !current && !inFlight;
  // the egg follows the hatch transaction: whole while signing, cracking once sent, broken when confirmed
  const phase = hatch.status?.phase;
  const eggStage: 1 | 2 | 3 = phase === "done" || phase === "confirmed" ? 3 : phase === "sent" ? 2 : 1;
  const hatching = hatch.busy || phase === "done";

  const hatchButton = firstGame ? (
    <button className={hatchIsPrimary ? "primary big" : ""} disabled={!ready || hatch.busy} onClick={() => setIntro(true)}>
      {hatch.busy ? "Hatching…" : "Start your first game"}
    </button>
  ) : (
    <button className={hatchIsPrimary ? "primary big" : ""} disabled={!ready || hatch.busy || firstOpen.loading} onClick={() => void onHatch(MODE_FREE)}>
      {hatch.busy ? "Hatching…" : hatchIsPrimary ? "Hatch an egg (free play)" : "Hatch another egg (free play)"}
    </button>
  );
  const comingSoon = (
    <button disabled title="Roadmap: live duels by invitation">
      Live matchmaking: coming soon
    </button>
  );

  return (
    <section className="page nest">
      {current && current.c.battlesPlayed > 0 && <GameNav home where={`Nest · creature #${current.c.id}`} notes={current.c} />}

      {inFlight && (
        <div className="notice resume">
          A battle of creature #{inFlight.creatureId} is on its way ({inFlight.action.phase.replace("-", " ")}).{" "}
          <Link className="button primary" to="/arena/pending">
            Follow it in the Arena →
          </Link>
        </div>
      )}

      {wallet && mine.loading && !mine.data && <Waiting text="Looking up the creatures this wallet hatched…" />}
      {wallet && mine.error ? <ErrorBox error={mine.error} onRetry={mine.reload} /> : null}

      {current && <CurrentCreature row={current} />}

      {intro && firstGame && !hatching ? (
        <TutorialIntro ready={fhe.status === "ready" || fhe.status === "failed"} onDone={() => void onHatch(MODE_FIRST_GAME)} />
      ) : (
        <div className={`hatch-block ${hatchIsPrimary ? "nest-scene" : ""}`}>
          {hatchIsPrimary && (
            <>
              <MiniStage arena={1} egg={hatching ? eggStage : 1} className={`nest-egg-stage ${hatching ? "hatching" : ""}`} label={hatching ? "Your egg is hatching" : "An egg in the nest"}>
                <div className="ms-words">
                  <h1 className="scene-title">{firstGame ? "Your first game" : "Start a career"}</h1>
                  <p className="scene-line">
                    {hatching
                      ? eggStage === 3
                        ? "It hatched!"
                        : "Hatching…"
                      : firstGame
                        ? "Six battles, a short lesson before each."
                        : "One transaction hatches the egg; your first rival is picked at once."}
                  </p>
                </div>
              </MiniStage>
              <div className="scene-actions">
                {hatchButton}
                {comingSoon}
              </div>
              <p className="scene-links">
                <Link to="/how-to-play">How to play</Link> · <Link to="/watch">Watch a verified career</Link>
              </p>
            </>
          )}
          {!hatchIsPrimary && (
            <div className="row hatch-row">
              {hatchButton}
              {comingSoon}
            </div>
          )}
          <WalletHint action="hatch an egg" />
          {hatch.status && !noRivals && <StatusBar title="Hatch" status={hatch.status} first="awaiting-signature" withDecrypt={false} />}
          {noRivals && (
            <div className="notice">
              <p>
                <strong>Waiting for rivals.</strong> No other player's creature is in the pool right now, so no career was started (nothing was sent). Try
                again in a little while.
              </p>
              <button onClick={() => void onHatch(MODE_FREE)} disabled={hatch.busy}>
                Check again
              </button>
            </div>
          )}
          {hatch.error && !noRivals && <ErrorBox error={hatch.error} onRetry={() => void onHatch(lastMode)} />}
        </div>
      )}

      {wallet && others.length > 0 && (
        <>
          <h2>Also in play</h2>
          <div className="creature-list">
            {others.map((r) => (
              <CreatureRow key={r.c.id} row={r} />
            ))}
          </div>
        </>
      )}
      {wallet && mine.data && mine.data.length === 0 && !firstGame && <p className="muted">No creatures yet. Hatch an egg to start a career.</p>}
      {album.length > 0 && (
        <>
          <h2>Album</h2>
          <div className="creature-list">
            {album.map((r) => (
              <CreatureRow key={r.c.id} row={r} />
            ))}
          </div>
        </>
      )}

      <div className="pool">
        {pool.data ? (
          <details className="pool-details">
            <summary>
              <span className="tag pool-tag" data-testid="pool-counter">
                <DrawnIcon name="icon-trophy" /> {pool.data[0].players + pool.data[0].seeds} in the pool · {pool.data[1].battles} battles fought
              </span>
            </summary>
            <p className="small">
              <strong>{pool.data[0].players}</strong> player creatures and <strong>{pool.data[0].seeds}</strong> seed creatures are waiting to be challenged (
              {pool.data[0].unevolved} unevolved, {pool.data[0].evolved} evolved). <strong>{pool.data[2].count}</strong> sealed hatchlings are waiting to be
              reserved by a first game. {pool.data[1].creatures} hatched so far, {pool.data[1].radiant} Radiant evolutions.
            </p>
          </details>
        ) : pool.error ? (
          <ErrorBox error={pool.error} onRetry={pool.reload} />
        ) : (
          <Waiting text="Reading the pool from Sepolia…" />
        )}
      </div>
    </section>
  );
}

function CurrentCreature({ row }: { row: Row }) {
  const { c } = row;
  const s = rowState(row);
  const art = artOf(c);
  const name = useArtName(art.ref);
  const action = primaryAction(row, s);
  return (
    <article className="panel current-creature">
      <MiniStage
        arena={c.arena}
        me={{ ref: art.ref, look: art.look, animate: art.look === "plain" }}
        className="current-stage"
        label={`${name} #${c.id} in the ${isFirstGame(c) ? "first game" : "nest"}`}
      >
        <span className="ms-name">
          {name} <small>#{c.id}</small>
        </span>
      </MiniStage>
      <div className="creature-info">
        <p className="eyebrow">{isFirstGame(c) ? "Your first game" : "Your current creature"}</p>
        <p className="current-hearts">
          <HeartsDisplay view={s.hearts} />
        </p>
        <p className="current-record">
          <span className="tag">
            Battle {s.projected.battlesPlayed}/{LIFESPAN}
          </span>{" "}
          <span className="tag">
            <DrawnIcon name="icon-trophy" /> {s.projected.wins} won
          </span>
        </p>
        {s.pending.kind !== "none" && <p className={s.pending.kind === "unread" ? "strong" : "muted"}>{s.pending.text}</p>}
        {s.projected.status === "fled" ? <p className="notice fled">{FLED_TEXT}</p> : <p className={`gate-line tone-${s.gate.tone}`}>Evolution: {s.gate.headline}.</p>}
        {action && (
          <Link className="button primary big current-action" to={action.to}>
            {action.label} →
          </Link>
        )}
        <div className="row small-actions">
          <Link className="button" to={`/card/${c.id}`}>
            Card
          </Link>
          {s.pending.kind === "read" && (
            <Link className="button" to={`/arena/${s.pending.battleId}`}>
              Replay battle {s.pending.battleNo}
            </Link>
          )}
          <NatureButton creatureId={c.id} owner={c.owner} />
        </div>
      </div>
    </article>
  );
}

function CreatureRow({ row }: { row: Row }) {
  const { c, rivalActive } = row;
  const s = rowState(row);
  const art = artOf(c);
  const name = useArtName(art.ref);
  const label = creatureLabel(c, rivalActive);
  const action = primaryAction(row, s);
  const evo =
    c.evoClass !== "none"
      ? c.evolvedAt > LIFESPAN
        ? `${CLASS_LABEL[c.evoClass]} (evolved at the end of its life)`
        : `${CLASS_LABEL[c.evoClass]} (evolved in battle ${c.evolvedAt})`
      : c.evolvedAt
        ? `Evolving in battle ${c.evolvedAt}`
        : "Not evolved";
  return (
    <article className={`creature-row ${label.replace(/ /g, "-")}`}>
      <CreatureStill refx={art.ref} look={art.look} size={96} />
      <div className="creature-info">
        <h3>
          {name} #{c.id} <span className="tag">{label}</span> {isFirstGame(c) && <span className="tag">first game</span>} {c.popped && <PoppedStamp />}
        </h3>
        {!c.seed && (
          <p>
            <HeartsDisplay view={s.hearts} compact /> · battle {c.battlesPlayed}/{LIFESPAN} · {c.wins} won, {lossesOf(c)} lost · {evo}
            {c.status === "retired" && <> · score {formatX2(c.scoreX2)}</>}
          </p>
        )}
        {c.endReason === "fled" && <p className="fled-line">{FLED_TEXT}</p>}
        {s.pending.kind !== "none" && <p className="muted">{s.pending.text}</p>}
        {c.seed && <p className="muted">Seed creature · {c.defenses} defences</p>}
        <div className="row">
          {action && (
            <Link className="button primary" to={action.to}>
              {action.label}
            </Link>
          )}
          <Link className="button" to={`/card/${c.id}`}>
            Card
          </Link>
          {c.status === "active" && !c.seed && <NatureButton creatureId={c.id} owner={c.owner} />}
        </div>
      </div>
    </article>
  );
}
