// Notes (/notes): the battle notes of the creatures in play, one tap from the header on every screen. The same
// notes as the "Battle notes" button of the game navigation, for each active creature of the connected wallet.
import { Link } from "react-router";
import { CreatureStill, ErrorBox, Waiting, WalletHint, useArtName, useWalletReady } from "../components/game/bits";
import { DrawnIcon } from "../components/game/drawn";
import { NatureGuide } from "../components/game/NatureGuide";
import { SignsStrip } from "../components/game/SignsStrip";
import { findOwnedCreatures, readCreature } from "../game/chain";
import { useAsync } from "../game/hooks";
import { artOf } from "../game/model/career";
import { loadSigns } from "../game/signs";
import type { Creature } from "../game/types";
import { LIFESPAN } from "../game/types";

async function loadActive(account: string): Promise<Creature[]> {
  const ids = await findOwnedCreatures(account as `0x${string}`);
  const all = await Promise.all(ids.map((id) => readCreature(id)));
  return all.filter((c) => c.status === "active" && !c.seed).reverse();
}

export function Notes() {
  const { wallet } = useWalletReady();
  const mine = useAsync(() => (wallet ? loadActive(wallet.account) : Promise.resolve([] as Creature[])), [wallet?.account]);
  return (
    <section className="page notes">
      <h1 className="page-title">
        <DrawnIcon name="icon-nav-notes" className="title-icon" /> Battle notes
      </h1>
      <p className="lead">What each battle showed: your hits against “expected”, the hits you took, the element effect and “Attuned!”.</p>
      {!wallet && <WalletHint action="see the notes of your creature" />}
      {wallet && mine.loading && !mine.data && <Waiting reading text="Looking up your creatures in play…" />}
      {wallet && mine.error ? <ErrorBox error={mine.error} onRetry={mine.reload} /> : null}
      {wallet && mine.data && mine.data.length === 0 && (
        <div className="panel">
          <p>No creature in play. Notes start with your first battle.</p>
          <Link className="button primary" to="/">
            Go to the Nest
          </Link>
        </div>
      )}
      {mine.data?.map((c) => <CreatureNotes key={c.id} c={c} />)}
      <NatureGuide />
    </section>
  );
}

function CreatureNotes({ c }: { c: Creature }) {
  const art = artOf(c);
  const name = useArtName(art.ref);
  const signs = useAsync(() => loadSigns(c), [c.id, c.battlesPlayed]);
  return (
    <article className="panel notes-creature">
      <div className="notes-head">
        <CreatureStill refx={art.ref} look={art.look} size={72} />
        <h2>
          {name} #{c.id} · battle {c.battlesPlayed}/{LIFESPAN}
        </h2>
        <Link className="button" to={`/setup/${c.id}`}>
          Open
        </Link>
      </div>
      {c.battlesPlayed === 0 ? <p className="muted">No battle yet.</p> : <SignsStrip signs={signs.data ?? []} loading={signs.loading} />}
    </article>
  );
}
