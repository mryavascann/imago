// The village (/): the game's home, a scene with places to tap. Each place has its lettered drawn sign (and the
// notification dot when something waits there); taps and the pointer are resolved by visible pixels (art/hit.ts).
// The ONE primary call to action leads to the Arena (or to the Nest when there is no creature in play). The creature
// in play stands by the Nest with its idle frames. A newcomer also sees the "How it works" card (four drawn steps,
// the way to How to play) beside the call to action, until it is closed once or the player has played.
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Link, useNavigate } from "react-router";
import { decodeMask, hitTest, type HitMask, type HitTarget } from "../../art/hit";
import { arenaUrl, mirrorFor } from "../../art/manifest";
import { uiPart, uiUrl, useUi, type Rect } from "../../art/ui";
import { defaultSign, STANDIN_ICON, usePortrait, useVillageArt, type Piece, type Spot } from "../../art/village";
import { useArtName, useWalletReady } from "../../components/game/bits";
import { DrawnPart } from "../../components/game/drawn";
import { FheStatus } from "../../components/game/FheStatus";
import { HeartsDisplay } from "../../components/game/HeartsDisplay";
import { usePrefersReducedMotion } from "../../components/game/motion";
import { Sprite, useManifest } from "../../components/Sprite";
import { battleFlow, recordFor } from "../../game/battleFlow";
import { armedFor } from "../../game/model/armed";
import { LABEL } from "../../game/model/battleReport";
import { isFirstGame } from "../../game/model/career";
import { DISCLAIMER, REPO_LINK, REPO_URL } from "../../game/model/disclaimer";
import { placeHref, type Place } from "../../game/model/scene";
import { SEASON } from "../../game/season/config";
import { villageView, type VillageCreature } from "../../game/model/village";
import { armedStore, howCardDoneStore, markHowCardDone, seenStore } from "../../game/localState";
import { hasPlayed, howCardShows, playedHere } from "../../game/model/howItWorks";
import { HowItWorksCard } from "../../components/game/HowItWorks";
import { walletRemembered } from "../../wallet/wallet";
import { finished, inPlay, rowState, type Row } from "../../game/myCreatures";
import { useFirstGameOpen, useMine } from "../../game/useMine";
import { LIFESPAN } from "../../game/types";
import { useStore } from "../../lib/store";
import { playHover, playSound, usePanelSound } from "../../sound";
import { isTerminal } from "../../tx/status";
import { GuestChoice, GuestWaiting } from "../../components/game/GuestChoice";
import { ProgramLine } from "../../components/game/ProgramLine";
import { WatchInvite } from "../../components/game/WatchInvite";
import { guestBusy, guestEntryOpen, guestStore, useGuestGate } from "../../wallet/guest";

const NAMES: Record<Place, string> = { nest: "Nest", arena: "Arena", lab: "Lab", notes: LABEL.notes, hall: "Hall", rankedGate: "Ranked" };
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
  usePanelSound(ranked);

  const rows = mine.data ?? [];
  const current = inPlay(rows)[0] ?? null;
  const own = recordFor(flow.record, wallet?.account);
  const inFlight = !!own && !own.battleId && !isTerminal(own.action.phase);
  const newCards = finished(rows).filter((r) => !seen.cards.includes(r.c.id)).length;
  const view = villageView({
    connected: !!wallet,
    firstGameOpen: firstOpen.data !== false,
    inFlight,
    current: current ? villageCreature(current, armed, seen.notes[current.c.id] ?? 0) : null,
    newCards,
  });
  const loading = !!wallet && !mine.data;
  // no wallet and guest play open: the first game starts as a guest ("Connect wallet" beside it)
  const gate = useGuestGate();
  const guest = useStore(guestStore);
  const offerGuest = !wallet && guestEntryOpen(gate) && view.cta.place === "nest";
  // the Nest opens the first game's intro once the wallet (guest or connected) is ready
  const toFirstGame = () => navigate("/nest", { state: { startFirstGame: true }, viewTransition: true });
  // "How it works" (game/model/howItWorks.ts): a newcomer's card beside the call to action, put away for good once
  // closed or once this browser's wallet is known to have played
  const howDone = useStore(howCardDoneStore);
  const creatures = wallet ? (mine.data ? mine.data.length : null) : null;
  const firstGameOpen = wallet ? firstOpen.data : undefined;
  const played = !!wallet && hasPlayed({ creatures, firstGameOpen });
  useEffect(() => {
    if (played) markHowCardDone();
  }, [played]);
  const showHow = howCardShows({
    done: howDone,
    playedHere: playedHere(seen),
    wallet: wallet ? "connected" : walletRemembered() ? "reconnecting" : "none",
    creatures,
    firstGameOpen,
    ctaToNest: view.cta.place === "nest",
  });

  const go = (place: Place) => {
    // without a season vault the Ranked gate is chained: its small "coming next" note instead
    if (place === "rankedGate" && !SEASON) return setRanked((r) => !r);
    const to = placeHref(place, current?.c.id ?? null, !!SEASON);
    if (to) {
      playSound("ui-open");
      navigate(to, { viewTransition: true });
    }
  };

  // back to front by the foot point: the DOM order, the tab order and the drawing order
  const order = [...PLACES].sort((a, b) => art.layout[a].y - art.layout[b].y || art.layout[a].x - art.layout[b].x);
  const hit = usePlaceHit(order);
  const [hover, setHover] = useState<Place | null>(null);

  return (
    <div className={`village ${portrait ? "portrait" : "landscape"}`}>
      {/* the scene itself (16:9): it covers the frame between 4:3 and 16:9, cropped at the sides; places keep their
          scene-relative positions because they are laid out inside it. Pointer and touch land here and are resolved
          by visible pixels (the building drawn in front wins where it is opaque; a sign always wins for its place);
          the place buttons themselves are for the keyboard and screen readers. */}
      <div
        className={`village-stage ${hover ? "pointing" : ""}`}
        onPointerMove={(e) => {
          if (e.pointerType !== "mouse") return;
          const p = hit.at(e.clientX, e.clientY);
          if (p !== hover) {
            setHover(p);
            if (p) playHover();
          }
        }}
        onPointerLeave={() => setHover(null)}
        onClick={(e) => {
          if (e.detail === 0) return; // a keyboard click on a place button: the button handles it
          const p = hit.at(e.clientX, e.clientY);
          if (p) go(p);
        }}
      >
      <div className="village-bg" aria-hidden="true">
        {art.image ? <img src={art.image} alt="" draggable={false} /> : manifest && <img src={arenaUrl(manifest, 1)} alt="" draggable={false} />}
      </div>
      <h1 className="visually-hidden">Imago village</h1>
      {/* two layers: the buildings (back to front by their base), then every sign above all buildings */}
      {(["art", "sign"] as const).map((layer) =>
        order.map((p, i) => (
          <PlaceButton
            key={`${layer}-${p}`}
            layer={layer}
            place={p}
            spot={art.layout[p]}
            index={i}
            dot={view.dots[p]}
            primary={view.cta.place === p}
            hovered={hover === p}
            portrait={portrait}
            lab={p === "lab" ? view.lab : undefined}
            onClick={() => go(p)}
            refs={hit.refs}
          />
        )),
      )}
      {current && <NestCreature row={current} spot={art.layout.nest} />}
      </div>
      {ranked && (
        <div className="village-pop panel slim pop-in" role="dialog" aria-label="Ranked">
          <p>
            <strong>Coming next: ranked seasons.</strong> Seasons with tickets and a prize pool are planned; they are not open yet.
          </p>
          <button onClick={() => setRanked(false)}>Close</button>
        </div>
      )}
      {current && <CreatureChip row={current} />}
      {showHow && <HowItWorksCard onClose={markHowCardDone} onGuide={markHowCardDone} />}
      <div className="village-cta">
        {guestBusy(guest.phase) ? (
          <GuestWaiting />
        ) : offerGuest ? (
          <GuestChoice label={`${view.cta.label} →`} primaryClass="button primary big cta-btn" onReady={toFirstGame} onConnect={toFirstGame} eager />
        ) : loading ? (
          <span className="village-loading">Looking up your creatures…</span>
        ) : (
          // a wallet whose first game is open goes straight into its story (no second "Start" in the Nest)
          <Link to={view.cta.to} state={view.cta.place === "nest" && firstOpen.data === true ? { startFirstGame: true } : undefined} className="button primary big cta-btn" viewTransition>
            {view.cta.label} →
          </Link>
        )}
      </div>
      {!current && <WatchInvite className="village-watch" />}
      <div className="village-fhe">
        <FheStatus />
      </div>
      <p className="village-foot">
        {/* the program line with the way in (no creature yet), right above the disclaimer */}
        {!current && <ProgramLine />}
        <span className="village-disclaimer">
          {DISCLAIMER} ·{" "}
          <a href={REPO_URL} target="_blank" rel="noreferrer">
            {REPO_LINK}
          </a>
        </span>
      </p>
    </div>
  );
}

const BUILDING: Record<Place, string> = {
  nest: "building-nest",
  arena: "building-arena",
  lab: "building-lab",
  notes: "building-notes",
  hall: "building-hall",
  // the open gate (no chain, doors open) once a season vault is configured
  rankedGate: SEASON ? "building-ranked" : "building-ranked-locked",
};
/** The lettered sign of each place (assets/ui); if one is missing, the plain board carries the name in code. */
const SIGN: Record<Place, string> = { nest: "sign-nest", arena: "sign-arena", lab: "sign-lab", notes: "sign-notes", hall: "sign-hall", rankedGate: "sign-ranked" };

type PlaceRefs = { art: Partial<Record<Place, HTMLElement | null>>; sign: Partial<Record<Place, HTMLElement | null>>; ribbon: Partial<Record<Place, HTMLElement | null>> };

/**
 * Pointer hit-testing for the places: measures where each building and sign is drawn right now and asks art/hit.ts
 * which one has a visible pixel under the pointer. Signs are drawn above every building and always count for their place.
 */
function usePlaceHit(order: Place[]) {
  const ui = useUi();
  const refs = useRef<PlaceRefs>({ art: {}, sign: {}, ribbon: {} });
  const masks = useMemo(() => {
    const out: Partial<Record<Place, HitMask | null>> = {};
    for (const p of PLACES) out[p] = decodeMask(ui?.parts[BUILDING[p]]?.mask);
    return out;
  }, [ui]);
  const at = (x: number, y: number): Place | null => {
    const targets: HitTarget<Place>[] = [];
    order.forEach((p, i) => {
      const a = refs.current.art[p];
      const s = refs.current.sign[p];
      if (a) targets.push({ id: p, rect: a.getBoundingClientRect(), mask: masks[p] ?? null, z: i });
      if (s) targets.push({ id: p, rect: s.getBoundingClientRect(), mask: null, z: 100 + i });
      const r = refs.current.ribbon[p];
      if (r) targets.push({ id: p, rect: r.getBoundingClientRect(), mask: null, z: 100 + i });
    });
    return hitTest(x, y, targets);
  };
  return { refs: refs.current, at };
}

function PlaceButton({
  layer,
  place,
  spot,
  index,
  dot,
  primary,
  hovered,
  portrait,
  lab,
  onClick,
  refs,
}: {
  /** "art": the building (the place's button for keyboards and screen readers); "sign": its sign, drawn above every building. */
  layer: "art" | "sign";
  place: Place;
  spot: Spot;
  index: number;
  dot: boolean;
  primary: boolean;
  hovered: boolean;
  portrait: boolean;
  lab?: "dim" | "glow" | "armed";
  onClick: () => void;
  refs: PlaceRefs;
}) {
  const ui = useUi();
  const locked = place === "rankedGate" && !SEASON;
  const building = BUILDING[place];
  const drawn = uiUrl(ui, building);
  const hover = drawn && !locked ? uiUrl(ui, `${building}-hover`) : null;
  const style = { "--x": `${spot.x}%`, "--y": `${spot.y}%`, "--w": `${spot.width}%`, "--i": index } as CSSProperties;
  const label = locked ? "Ranked: coming next" : `${NAMES[place]}${dot ? " (something is waiting)" : ""}${lab === "armed" ? " (evolution armed)" : ""}`;
  const cls = `icon-btn place place-${place} ${primary ? "primary-place" : ""} ${locked ? "locked" : ""} ${lab ? `lab-${lab}` : ""} ${hovered ? "hovered" : ""}`;
  if (layer === "sign") {
    const lettered = uiUrl(ui, SIGN[place]);
    const ribbon = uiUrl(ui, "ribbon-coming-next");
    const text = uiPart(ui, "sign-small")?.text as Rect | undefined;
    const sign = uiPart(ui, "sign-small");
    // the caption sits in the board's plain area between the gold corners (ui.json `text` of sign-small)
    const box: CSSProperties | undefined =
      text && sign ? { left: `${(text.x / sign.width) * 100}%`, top: `${(text.y / sign.height) * 100}%`, width: `${(text.width / sign.width) * 100}%`, height: `${(text.height / sign.height) * 100}%` } : undefined;
    // the sign hangs where the layout says (its ropes over the building's grass base); the ribbon under the Ranked sign
    const s = spot.sign ?? defaultSign(spot, portrait);
    const at = (p: Piece) => ({ left: `${p.x - p.width / 2}%`, top: `${p.top}%`, width: `${p.width}%` }) as CSSProperties;
    const r = spot.ribbon ?? { x: s.x, top: s.top + (portrait ? 6.6 : 8.2), width: s.width * 0.9 };
    return (
      <span className={`${cls} sign-layer`} style={{ "--i": index } as CSSProperties} aria-hidden="true">
        <span className={`place-sign ${lettered ? "lettered" : ""}`} style={at(s)} ref={(el) => void (refs.sign[place] = el)}>
          {lettered ? (
            <img className="place-sign-img" src={lettered} alt="" draggable={false} />
          ) : (
            <>
              <DrawnPart name={["sign-small", "nameplate-narrow"]} className="place-sign-img" />
              <span className="place-name" style={box}>
                <span>{NAMES[place]}</span>
              </span>
            </>
          )}
          {dot && <DrawnPart name="dot-notify" className="place-dot" />}
          {lab === "armed" && (
            <span className="place-flag armed-flag">
              <DrawnPart name="icon-log-first" className="flag-img" />
              <span className="tag">Armed</span>
            </span>
          )}
        </span>
        {locked && (
          <span className="coming-ribbon-spot" style={at(r)} ref={(el) => void (refs.ribbon[place] = el)}>
            {ribbon ? <img className="coming-ribbon drawn-ribbon" src={ribbon} alt="" draggable={false} /> : <span className="coming-ribbon tag">Coming next</span>}
          </span>
        )}
      </span>
    );
  }
  return (
    <button type="button" className={`${cls} art-layer`} style={style} onClick={onClick} aria-label={label}>
      <span className="place-art" ref={(el) => void (refs.art[place] = el)}>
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
  const art = rowState(row).art;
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
  const art = s.art;
  const name = useArtName(art.ref);
  return (
    <Link to="/nest" className="creature-chip panel slim" viewTransition>
      <span className="chip-name">
        {name} <small>#{row.c.id}</small>
      </span>
      <span className="chip-line">
        Battle {Math.min(s.projected.battlesPlayed + (s.projected.battlesPlayed < LIFESPAN ? 1 : 0), LIFESPAN)}/{LIFESPAN} · {s.wins} won
      </span>
      <HeartsDisplay view={s.hearts} compact />
      {s.marker && <span className="chip-watch to-watch">{s.marker}</span>}
    </Link>
  );
}
