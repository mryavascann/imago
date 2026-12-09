// Nest (/): wallet, pool counter, "Hatch an egg", the wallet's creatures and a resume banner for pending battles.
import { Link, useNavigate } from "react-router";
import { ErrorBox, Hearts, CreatureStill, Waiting, WalletHint, useArtName, useWalletReady } from "../../components/game/bits";
import { NatureButton } from "../../components/game/NatureButton";
import { PoppedStamp } from "../../components/game/Popped";
import { StatusBar } from "../../components/StatusBar";
import { battleFlow } from "../../game/battleFlow";
import { findOwnedCreatures, readCreature, readPendingBattle, readPoolCounts, readTotals } from "../../game/chain";
import { useAsync, useInterval, useTx } from "../../game/hooks";
import { artOf, creatureLabel, formatX2, lossesOf } from "../../game/model/career";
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

export function Nest() {
  const { wallet, ready } = useWalletReady();
  const navigate = useNavigate();
  const flow = useStore(battleFlow);
  const pool = useAsync(() => Promise.all([readPoolCounts(), readTotals()]), []);
  useInterval(pool.reload, 30_000);
  const mine = useAsync(() => (wallet ? loadMine(wallet.account) : Promise.resolve([] as Row[])), [wallet?.account]);
  const hatch = useTx();

  const inFlight = flow.record && !flow.record.battleId && !isTerminal(flow.record.action.phase) ? flow.record : null;
  const pendingRows = (mine.data ?? []).filter((r) => r.pending);
  const active = (mine.data ?? []).filter((r) => r.c.status === "active" && !r.c.seed);
  const album = (mine.data ?? []).filter((r) => r.c.status !== "active" || r.c.seed);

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

  return (
    <section className="page nest">
      <h1>Your nest</h1>
      <p className="lead">
        Hatch a hunchling. Its element and affinity are drawn on-chain, encrypted: nobody knows them, not even you. Battle other players' sealed
        creatures, read the signs, and evolve it with the right guess.
      </p>

      <div className="pool card">
        <h2>The pool</h2>
        {pool.data ? (
          <p>
            <strong>{pool.data[0].players}</strong> player creatures and <strong>{pool.data[0].seeds}</strong> seed creatures are waiting to be
            challenged ({pool.data[0].unevolved} unevolved, {pool.data[0].evolved} evolved). {pool.data[1].creatures} hatched so far,{" "}
            {pool.data[1].battles} battles fought, {pool.data[1].radiant} Radiant evolutions.
          </p>
        ) : pool.error ? (
          <ErrorBox error={pool.error} onRetry={pool.reload} />
        ) : (
          <Waiting text="Reading the pool from Sepolia…" />
        )}
      </div>

      {inFlight && (
        <div className="notice resume">
          A battle of creature #{inFlight.creatureId} is on its way ({inFlight.action.phase.replace("-", " ")}).{" "}
          <Link to="/arena/pending">Follow it in the Arena</Link>
        </div>
      )}
      {pendingRows.map((r) => (
        <div className="notice resume" key={r.c.id}>
          Battle #{r.pending} of creature #{r.c.id} is fought; its result is waiting to be read. <Link to={`/arena/${r.pending}`}>Open the Arena</Link>
        </div>
      ))}

      <div className="row hatch-row">
        <button className="primary" disabled={!ready || hatch.busy} onClick={() => void onHatch()}>
          {hatch.busy ? "Hatching…" : "Hatch an egg"}
        </button>
        <button disabled title="Roadmap: live duels by invitation">
          Live matchmaking: coming soon
        </button>
        <Link to="/how-to-play">How to play</Link>
      </div>
      <WalletHint action="hatch an egg" />
      {hatch.status && !noRivals && <StatusBar title="Hatch" status={hatch.status} first="awaiting-signature" withDecrypt={false} />}
      {noRivals && (
        <div className="notice">
          <p>
            <strong>Waiting for rivals.</strong> No other player's creature is in the pool right now, so no career was started (nothing was sent).
            Try again in a little while.
          </p>
          <button onClick={() => void onHatch()} disabled={hatch.busy}>
            Check again
          </button>
        </div>
      )}
      {hatch.error && !noRivals && <ErrorBox error={hatch.error} onRetry={() => void onHatch()} />}

      {wallet && (
        <>
          <h2>Your creatures</h2>
          {mine.loading && !mine.data && <Waiting text="Looking up the creatures this wallet hatched…" />}
          {mine.error ? <ErrorBox error={mine.error} onRetry={mine.reload} /> : null}
          {mine.data && mine.data.length === 0 && <p className="muted">No creatures yet. Hatch an egg to start a career.</p>}
          <div className="creature-list">
            {active.map((r) => (
              <CreatureRow key={r.c.id} row={r} />
            ))}
          </div>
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
        </>
      )}
    </section>
  );
}

function CreatureRow({ row }: { row: Row }) {
  const { c, pending, rivalActive } = row;
  const art = artOf(c);
  const name = useArtName(art.ref);
  const label = creatureLabel(c, rivalActive);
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
            <Hearts hearts={c.hearts} /> · battle {c.battlesPlayed}/{LIFESPAN} · {c.wins} won, {lossesOf(c)} lost · {evo}
            {c.status === "retired" && <> · score {formatX2(c.scoreX2)}</>}
          </p>
        )}
        {c.seed && <p className="muted">Seed creature · {c.defenses} defences</p>}
        <div className="row">
          {pending ? (
            <Link className="button" to={`/arena/${pending}`}>
              See battle #{pending}
            </Link>
          ) : c.status === "active" && !c.seed ? (
            <Link className="button primary" to={`/setup/${c.id}`}>
              {c.battlesPlayed >= LIFESPAN ? "Retire" : `Prepare battle ${c.battlesPlayed + 1}`}
            </Link>
          ) : null}
          <Link to={`/card/${c.id}`}>Card</Link>
          {c.status === "active" && !c.seed && <NatureButton creatureId={c.id} owner={c.owner} />}
        </div>
      </div>
    </article>
  );
}
