// The village (/): the game's home, a scene with places to tap. Each place has a drawn sign and a notification dot
// when something waits there; the ONE primary call to action leads to the Arena (or to the Nest when there is no
// creature in play). The creature in play stands by the Nest with its idle frames.
import { useState, type CSSProperties } from "react";
import { Link, useNavigate } from "react-router";
import { arenaUrl, mirrorFor } from "../../art/manifest";
import { uiUrl, useUi } from "../../art/ui";
import { STANDIN_ICON, usePortrait, useVillageArt, type Spot } from "../../art/village";
import { useArtName, useWalletReady } from "../../components/game/bits";
import { DrawnPart } from "../../components/game/drawn";
import { FheStatus } from "../../components/game/FheStatus";
import { HeartsDisplay } from "../../components/game/HeartsDisplay";
import { usePrefersReducedMotion } from "../../components/game/motion";
import { Sprite, useManifest } from "../../components/Sprite";
import { battleFlow } from "../../game/battleFlow";
import { armedFor } from "../../game/model/armed";
import { artOf, isFirstGame } from "../../game/model/career";
import { placeHref, type Place } from "../../game/model/scene";
import { villageView, type VillageCreature } from "../../game/model/village";
import { armedStore, seenStore } from "../../game/localState";
import { finished, inPlay, rowState, type Row } from "../../game/myCreatures";
import { useFirstGameOpen, useMine } from "../../game/useMine";
import { LIFESPAN } from "../../game/types";
import { useStore } from "../../lib/store";
import { isTerminal } from "../../tx/status";

const NAMES: Record<Place, string> = { nest: "Nest", arena: "Arena", lab: "Lab", notes: "Notes", hall: "Hall", rankedGate: "Ranked" };
const PLACES: Place[] = ["nest", "arena", "lab", "notes", "hall", "rankedGate"];

function villageCreature(r: Row, armed: ReturnType<typeof armedStore.get>, notesSeen: number): VillageCreature {
  const s = rowState(r);
  const next = s.projected.battlesPlayed + 1;
  return {
    id: r.c.id,
    firstGame: isFirstGame(r.c),
    nextBattle: Math.min(next, LIFESPAN),
    unread: s.pending.kind === "unread" ? { battleId: s.pending.battleId, battleNo: s.pending.battleNo } : null,
    careerOver: s.projected.status !== "active" || s.projected.battlesPlayed >= LIFESPAN,
    fled: s.projected.status === "fled",
    needsRival: r.rivalActive === false && r.c.lastBattleSettled,
    gateOpen: s.gate.open,
    armed: !!armedFor(armed[r.c.id], r.c.id, next),
    newNotes: Math.max(0, r.c.battlesPlayed - notesSeen),
  };
}

export function Village() {
  const { wallet } = useWalletReady();
  const navigate = useNavigate();
  const mine = useMine(wallet?.account);
  const firstOpen = useFirstGameOpen(wallet?.account);
  const flow = useStore(battleFlow);
  const armed = useStore(armedStore);
  const seen = useStore(seenStore);
  const portrait = usePortrait();
  const art = useVillageArt(portrait);
  const { manifest } = useManifest();
  const [ranked, setRanked] = useState(false);

  const rows = mine.data ?? [];
  const current = inPlay(rows)[0] ?? null;
  const inFlight = !!flow.record && !flow.record.battleId && !isTerminal(flow.record.action.phase);
  const newCards = finished(rows).filter((r) => !seen.cards.includes(r.c.id)).length;
  const view = villageView({
    connected: !!wallet,
    firstGameOpen: firstOpen.data !== false,
    inFlight,
    current: current ? villageCreature(current, armed, seen.notes[current.c.id] ?? 0) : null,
    newCards,
  });
  const loading = !!wallet && !mine.data;

  const go = (place: Place) => {
    if (place === "rankedGate") return setRanked((r) => !r);
    const to = placeHref(place, current?.c.id ?? null);
    if (to) navigate(to, { viewTransition: true });
  };

  return (
    <div className={`village ${portrait ? "portrait" : "landscape"}`}>
      {/* the scene itself (16:9): it covers the frame between 4:3 and 16:9, cropped at the sides; places keep their
          scene-relative positions because they are laid out inside it */}
      <div className="village-stage">
      <div className="village-bg" aria-hidden="true">
        {art.image ? <img src={art.image} alt="" draggable={false} /> : manifest && <img src={arenaUrl(manifest, 1)} alt="" draggable={false} />}
      </div>
      <h1 className="visually-hidden">Imago village</h1>
      {/* two layers: the buildings (back to front by their base), then every sign above all buildings */}
      {(["art", "sign"] as const).map((layer) =>
        [...PLACES]
          .sort((a, b) => art.layout[a].y - art.layout[b].y)
          .map((p, i) => (
            <PlaceButton
              key={`${layer}-${p}`}
              layer={layer}
              place={p}
              spot={art.layout[p]}
              index={i}
              dot={view.dots[p]}
              primary={view.cta.place === p}
              lab={p === "lab" ? view.lab : undefined}
              onClick={() => go(p)}
            />
          )),
      )}
      {current && <NestCreature row={current} spot={art.layout.nest} />}
      </div>
      {ranked && (
        <div className="village-pop panel slim pop-in" role="dialog" aria-label="Ranked">
          <p>
            <strong>Coming next: ranked seasons.</strong> Seasons with tickets and a weekly pool are planned; they are not open yet.
          </p>
          <button onClick={() => setRanked(false)}>Close</button>
        </div>
      )}
      {current && <CreatureChip row={current} />}
      <div className="village-cta">
        {loading ? (
          <span className="village-loading">Looking up your creatures…</span>
        ) : (
          <Link to={view.cta.to} className="button primary big cta-btn" viewTransition>
            {view.cta.label} →
          </Link>
        )}
      </div>
      <div className="village-fhe">
        <FheStatus />
      </div>
      <p className="village-foot">
        Sepolia testnet · not audited, endorsed or operated by Zama · <Link to="/how-to-play">How to play</Link> · <Link to="/hall">Hall</Link>
      </p>
    </div>
  );
}

function PlaceButton({
  layer,
  place,
  spot,
  index,
  dot,
  primary,
  lab,
  onClick,
}: {
  /** "art": the building (the place's button for keyboards and screen readers); "sign": its sign, drawn above every building. */
  layer: "art" | "sign";
  place: Place;
  spot: Spot;
  index: number;
  dot: boolean;
  primary: boolean;
  lab?: "dim" | "glow" | "armed";
  onClick: () => void;
}) {
  const ui = useUi();
  const locked = place === "rankedGate";
  const building = locked ? "building-ranked-locked" : `building-${place}`;
  const drawn = uiUrl(ui, building);
  const hover = drawn && !locked ? uiUrl(ui, `${building}-hover`) : null;
  const style = { "--x": `${spot.x}%`, "--y": `${spot.y}%`, "--w": `${spot.width}%`, "--i": index } as CSSProperties;
  const label = locked ? "Ranked: coming next" : `${NAMES[place]}${dot ? " (something is waiting)" : ""}${lab === "armed" ? " (evolution armed)" : ""}`;
  const cls = `icon-btn place place-${place} ${primary ? "primary-place" : ""} ${locked ? "locked" : ""} ${lab ? `lab-${lab}` : ""}`;
  if (layer === "sign")
    return (
      <button type="button" className={`${cls} sign-layer`} style={style} onClick={onClick} aria-hidden="true" tabIndex={-1}>
        <span className="place-sign">
          <DrawnPart name={["sign-small", "nameplate-narrow"]} className="place-sign-img" />
          <span className="place-name">{NAMES[place]}</span>
          {dot && <span className="place-dot" aria-hidden="true" />}
        </span>
        {lab === "armed" && (
          <span className="place-flag armed-flag">
            <DrawnPart name="icon-log-first" className="flag-img" />
            <span className="tag">Armed</span>
          </span>
        )}
        {locked && <span className="place-flag tag muted-tag">Coming next</span>}
      </button>
    );
  return (
    <button type="button" className={`${cls} art-layer`} style={style} onClick={onClick} aria-label={label}>
      <span className="place-art">
        <DrawnPart name="ground-shadow" className="place-shadow" />
        {drawn ? (
          <>
            <img className="place-building" src={drawn} alt="" draggable={false} />
            {hover && <img className="place-building hover" src={hover} alt="" draggable={false} />}
          </>
        ) : (
          <DrawnPart name={STANDIN_ICON[place]} className="place-standin" />
        )}
        {locked && !drawn && <DrawnPart name="icon-lock-closed" className="place-lock" />}
      </span>
    </button>
  );
}

/** The creature in play, standing beside the Nest with its drawn idle frames. */
function NestCreature({ row, spot }: { row: Row; spot: Spot }) {
  const { manifest } = useManifest();
  const reduced = usePrefersReducedMotion();
  const art = artOf(row.c);
  if (!manifest) return null;
  const side = spot.x > 55 ? -0.55 : 0.55;
  const style = { "--x": `${spot.x + spot.width * side}%`, "--y": `${spot.y - 1}%`, "--w": `${spot.width * 0.7}%` } as CSSProperties;
  return (
    <div className="nest-creature" style={style} aria-hidden="true">
      <DrawnPart name="ground-shadow" className="place-shadow" />
      <Sprite creature={art.ref} look="plain" action="idle" mirror={mirrorFor(manifest, art.ref, "left")} paused={reduced} className="nest-creature-sprite" />
    </div>
  );
}

function CreatureChip({ row }: { row: Row }) {
  const s = rowState(row);
  const art = artOf(row.c);
  const name = useArtName(art.ref);
  return (
    <Link to="/nest" className="creature-chip panel slim" viewTransition>
      <span className="chip-name">
        {name} <small>#{row.c.id}</small>
      </span>
      <span className="chip-line">
        Battle {Math.min(s.projected.battlesPlayed + (s.projected.battlesPlayed < LIFESPAN ? 1 : 0), LIFESPAN)}/{LIFESPAN} · {s.projected.wins} won
      </span>
      <HeartsDisplay view={s.hearts} compact />
    </Link>
  );
}
