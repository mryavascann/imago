// Nest (/): the game's home. The current creature comes first with ONE primary action (watch the last battle,
// prepare the next one, or retire); then the other creatures, the album and the pool. A battle on its way gets a
// banner. Hatching is the primary action only when no creature is in play.
import { Link, useNavigate } from "react-router";
import { CreatureStill, ErrorBox, Waiting, WalletHint, useArtName, useWalletReady } from "../../components/game/bits";
import { HeartsDisplay } from "../../components/game/HeartsDisplay";
import { NatureButton } from "../../components/game/NatureButton";
import { PoppedStamp } from "../../components/game/Popped";
import { StatusBar } from "../../components/StatusBar";
import { battleFlow } from "../../game/battleFlow";
import { settlementCache, viewCache } from "../../game/cache";
import { findOwnedCreatures, readCreature, readPendingBattle, readPoolCounts, readTotals } from "../../game/chain";
import { useAsync, useInterval, useTx } from "../../game/hooks";
import {
  artOf,
  creatureLabel,
  FLED_TEXT,
  formatX2,
  gateFor,
  heartsView,
  lossesOf,
  pendingState,
  projectCareer,
  type PendingState,
} from "../../game/model/career";
import { receiptEvents } from "../../game/tx";
import { CLASS_LABEL, LIFESPAN, MODE_FREE, type Creature } from "../../game/types";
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
      if (c.status === "active" && c.opponent) rivalActive = (await readCreature(c.opponent)).status === "active";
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
  if (s.projected.battlesPlayed >= LIFESPAN) return { label: "Retire", to: `/setup/${c.id}` };
  if (r.rivalActive === false || (c.opponent === 0 && c.lastBattleSettled)) return { label: "Pick a new rival", to: `/setup/${c.id}` };
  return { label: `Prepare battle ${s.projected.battlesPlayed + 1}`, to: `/setup/${c.id}` };
}

export function Nest() {
  const { wallet, ready } = useWalletReady();
  const navigate = useNavigate();
  const flow = useStore(battleFlow);
  const pool = useAsync(() => Promise.all([readPoolCounts(), readTotals()]), []);
  useInterval(pool.reload, 30_000);
  const mine = useAsync(() => (wallet ? loadMine(wallet.account) : Promise.resolve([] as Row[])), [wallet?.account]);
  const hatch = useTx();

  const inFlight = flow.record && !flow.record.battleId && !isTerminal(flow.record.action.phase) ? flow.record : null;
  const active = (mine.data ?? []).filter((r) => r.c.status === "active" && !r.c.seed);
  const album = (mine.data ?? []).filter((r) => r.c.status !== "active" || r.c.seed);
  const [current, ...others] = active;

  const onHatch = async () => {
    if (!wallet) return;
    const receipt = await hatch.run(wallet, "hatch", [MODE_FREE]);
    if (!receipt) return;
    const ev = receiptEvents(receipt, "Hatched")[0];
    mine.reload();
    pool.reload();
    if (ev) navigate(`/setup/${Number(ev.id)}`);
  };
  const noRivals = hatch.error?.code === "NoRivals";
  const hatchIsPrimary = !current && !inFlight;

  return (
    <section className="page nest">
      <h1>Your nest</h1>
      <p className="lead">
        Hatch a hunchling. Its element and affinity are sealed by encryption: nobody knows them, not even you. Battle, read the signs, and evolve it with
        the right guess. <Link to="/how-to-play">How to play</Link>
      </p>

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

      <div className={`hatch-block ${hatchIsPrimary ? "card hero" : ""}`}>
        {hatchIsPrimary && (
          <>
            <h2>Start a career</h2>
            <p>Hatching takes one transaction. Your first rival and arena are picked at once, so the first battle is ready right after.</p>
          </>
        )}
        <div className="row hatch-row">
          <button className={hatchIsPrimary ? "primary big" : ""} disabled={!ready || hatch.busy} onClick={() => void onHatch()}>
            {hatch.busy ? "Hatching…" : hatchIsPrimary ? "Hatch an egg" : "Hatch another egg"}
          </button>
          <button disabled title="Roadmap: live duels by invitation">
            Live matchmaking: coming soon
          </button>
        </div>
        <WalletHint action="hatch an egg" />
        {hatch.status && !noRivals && <StatusBar title="Hatch" status={hatch.status} first="awaiting-signature" withDecrypt={false} />}
        {noRivals && (
          <div className="notice">
            <p>
              <strong>Waiting for rivals.</strong> No other player's creature is in the pool right now, so no career was started (nothing was sent). Try
              again in a little while.
            </p>
            <button onClick={() => void onHatch()} disabled={hatch.busy}>
              Check again
            </button>
          </div>
        )}
        {hatch.error && !noRivals && <ErrorBox error={hatch.error} onRetry={() => void onHatch()} />}
      </div>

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
      {wallet && mine.data && mine.data.length === 0 && <p className="muted">No creatures yet. Hatch an egg to start a career.</p>}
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

      <div className="pool card quiet">
        <h2>The pool</h2>
        {pool.data ? (
          <p>
            <strong>{pool.data[0].players}</strong> player creatures and <strong>{pool.data[0].seeds}</strong> seed creatures are waiting to be challenged (
            {pool.data[0].unevolved} unevolved, {pool.data[0].evolved} evolved). {pool.data[1].creatures} hatched so far, {pool.data[1].battles} battles
            fought, {pool.data[1].radiant} Radiant evolutions.
          </p>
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
    <article className="card hero current-creature">
      <CreatureStill refx={art.ref} look={art.look} size={180} />
      <div className="creature-info">
        <p className="eyebrow">Your current creature</p>
        <h2>
          {name} #{c.id}
        </h2>
        <p>
          <HeartsDisplay view={s.hearts} /> · battle {s.projected.battlesPlayed}/{LIFESPAN} · {s.projected.wins} won
        </p>
        {s.pending.kind !== "none" && <p className={s.pending.kind === "unread" ? "strong" : "muted"}>{s.pending.text}</p>}
        {s.projected.status === "fled" ? <p className="notice fled">{FLED_TEXT}</p> : <p className={`gate-line tone-${s.gate.tone}`}>Evolution: {s.gate.headline}.</p>}
        <div className="row">
          {action && (
            <Link className="button primary big" to={action.to}>
              {action.label} →
            </Link>
          )}
          <Link to={`/card/${c.id}`}>Card</Link>
          {s.pending.kind === "read" && <Link to={`/arena/${s.pending.battleId}`}>Replay battle {s.pending.battleNo}</Link>}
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
      ? `${CLASS_LABEL[c.evoClass]} (evolved in battle ${c.evolvedAt})`
      : c.evolvedAt
        ? `Evolving in battle ${c.evolvedAt}`
        : "Not evolved";
  return (
    <article className={`creature-row ${label.replace(/ /g, "-")}`}>
      <CreatureStill refx={art.ref} look={art.look} size={96} />
      <div className="creature-info">
        <h3>
          {name} #{c.id} <span className="tag">{label}</span> {c.popped && <PoppedStamp />}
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
          <Link to={`/card/${c.id}`}>Card</Link>
          {c.status === "active" && !c.seed && <NatureButton creatureId={c.id} owner={c.owner} />}
        </div>
      </div>
    </article>
  );
}
