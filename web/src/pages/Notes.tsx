// Career notes (/notes): the battle history. The current career's signs as a board (each battle side by side: your hits
// against "expected", the hits you took, the element effect, "Attuned!"), then the past careers of this wallet with
// their cards. Reading them for a guess happens in the Lab, which shows the same board next to the guesses.
import { useEffect } from "react";
import { Link } from "react-router";
import { CreatureStill, ErrorBox, Waiting, WalletHint, useArtName, useWalletReady } from "../components/game/bits";
import { ClassStamp } from "../components/game/drawn";
import { SignsStrip } from "../components/game/SignsStrip";
import { useAsync } from "../game/hooks";
import { markNotesSeen, seenStore } from "../game/localState";
import { artOf, formatX2, isFirstGame, lossesOf } from "../game/model/career";
import { finished, inPlay, rowState, type Row } from "../game/myCreatures";
import { useStore } from "../lib/store";
import { loadSigns } from "../game/signs";
import { useMine } from "../game/useMine";
import type { Creature } from "../game/types";
import { LIFESPAN } from "../game/types";

export function Notes() {
  const { wallet } = useWalletReady();
  const mine = useMine(wallet?.account);
  const rows = mine.data ?? [];
  const active = inPlay(rows);
  const past = finished(rows).map((r) => r.c);
  return (
    <section className="page notes">
      {!wallet && <WalletHint action="see your career notes" />}
      {wallet && mine.loading && !mine.data && <Waiting reading text="Looking up your creatures…" />}
      {wallet && mine.error ? <ErrorBox error={mine.error} onRetry={mine.reload} /> : null}
      {wallet && mine.data && active.length === 0 && (
        <div className="panel">
          <p>No creature in play. Career notes start with your first battle.</p>
          <Link className="button primary" to="/nest">
            Go to the Nest
          </Link>
        </div>
      )}
      {active.map((r) => (
        <CreatureNotes key={r.c.id} row={r} />
      ))}
      {past.length > 0 && (
        <>
          <h2>Past careers</h2>
          <ol className="past-list stagger">
            {past.map((c, i) => (
              <PastCareer key={c.id} c={c} i={i} />
            ))}
          </ol>
        </>
      )}
    </section>
  );
}

function CreatureNotes({ row }: { row: Row }) {
  const { c } = row;
  const art = artOf(c);
  const name = useArtName(art.ref);
  // a fought battle not watched yet keeps its signs out of the notes (they would tell its result)
  useStore(seenStore);
  const v = rowState(row);
  const toWatch = v.toWatch && v.marker ? { ...v.toWatch, marker: v.marker } : null;
  const hide = toWatch?.battleId ?? 0;
  const signs = useAsync(() => loadSigns(c, hide), [c.id, c.battlesPlayed, hide]);
  useEffect(() => {
    if (signs.data) markNotesSeen(c.id, c.battlesPlayed);
  }, [signs.data, c.id, c.battlesPlayed]);
  return (
    <article className="panel notes-creature">
      <div className="notes-head">
        <CreatureStill refx={art.ref} look={art.look} size={72} />
        <h2>
          {name} #{c.id} · battle {c.battlesPlayed}/{LIFESPAN}
        </h2>
        <Link className="button" to={`/lab/${c.id}`}>
          Read them in the Lab
        </Link>
      </div>
      {c.battlesPlayed === 0 ? <p className="muted">No battle yet.</p> : <SignsStrip signs={signs.data ?? []} loading={signs.loading} toWatch={toWatch} />}
    </article>
  );
}

function PastCareer({ c, i }: { c: Creature; i: number }) {
  const art = artOf(c);
  const name = useArtName(art.ref);
  return (
    <li className="panel slim past-row" style={{ "--i": i } as React.CSSProperties}>
      <CreatureStill refx={art.ref} look={art.look} size={64} />
      <span>
        <strong>
          {name} #{c.id}
        </strong>{" "}
        <span className="tag">{isFirstGame(c) ? "First game" : "Free play"}</span>
        <br />
        <span className="small">
          {c.wins}–{lossesOf(c)} · score {formatX2(c.scoreX2)}
        </span>
      </span>
      {c.evoClass !== "none" && <ClassStamp cls={c.evoClass} className="hall-stamp" />}
      <Link className="button" to={`/card/${c.id}`}>
        Card
      </Link>
    </li>
  );
}
