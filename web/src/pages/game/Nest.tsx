// The Nest (/nest): a PLACE, not a page. The painted nest clearing (assets/scenes/nest*.webp + nest*.json) fills the
// frame; the creature in play stands at the scene's foot point with its drawn idle frames (or the egg stands there and
// hatches in the scene). A small HUD plate carries the creature's hearts and record; ONE primary action sits in the calm
// band at the bottom (connect, start the first game, hatch, or the next battle); the album is the painted shelf on the
// left (icon + "Album") and opens a panel inside the scene. Nothing scrolls the page: panels scroll inside.
//
// Hatching is the primary action only when no creature is in play: a wallet that never hatched starts its FIRST GAME
// (mode 0: six tutorial-guided battles; the intro plays while the encryption library loads), everyone else hatches for
// free play (mode 1).
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { mirrorFor } from "../../art/manifest";
import { actionsUnderFoot, fitPortraitFoot, useNestArt } from "../../art/nestScene";
import { usePortrait } from "../../art/village";
import { CreatureStill, ErrorBox, Waiting, WalletHint, useArtName, useWalletReady } from "../../components/game/bits";
import { CardFrame } from "../../components/game/CardFrame";
import { ConnectButton } from "../../components/game/ConnectButton";
import { ClassStamp, DrawnIcon, DrawnPart } from "../../components/game/drawn";
import { EggSequence } from "../../components/game/EggSequence";
import { HeartsDisplay } from "../../components/game/HeartsDisplay";
import { usePrefersReducedMotion } from "../../components/game/motion";
import { NatureButton } from "../../components/game/NatureButton";
import { WAY_ICON, WayLink, Ways } from "../../components/game/Ways";
import { PoppedStamp } from "../../components/game/Popped";
import { TutorialIntro } from "../../components/game/tutorial/Tutorial";
import { CreatureName, NameEditor, NamePencil, creatureText, useNaming } from "../../components/game/names";
import { useCreatureName } from "../../names/names";
import { Sprite, Still, useManifest } from "../../components/Sprite";
import { StatusBar } from "../../components/StatusBar";
import { preloadFhe } from "../../fhe/sdk";
import { verifiedCache } from "../../game/cache";
import { battleFlow, recordFor } from "../../game/battleFlow";
import { noteCreatedId, readPoolCounts, readStock, readTotals } from "../../game/chain";
import { rowState, type Row } from "../../game/myCreatures";
import { invalidateMine, useFirstGameOpen, useMine } from "../../game/useMine";
import { useAsync, useInterval, useTx } from "../../game/hooks";
import { artOf, creatureLabel, FLED_TEXT, formatX2, freePlayHatchOpen, isFirstGame, nestHatchKind } from "../../game/model/career";
import { receiptEvents } from "../../game/tx";
import { CLASS_LABEL, LIFESPAN, MODE_FIRST_GAME, MODE_FREE } from "../../game/types";
import { useStore } from "../../lib/store";
import { usePanelSound } from "../../sound";
import { isTerminal } from "../../tx/status";
import { SEASON } from "../../game/season/config";
import { readVaultParams } from "../../game/season/chain";
import { readOwnSeasons } from "../../game/season/flows";
import { ticketCountsBadge } from "../../game/season/model";
import { GuestChoice, GuestWaiting } from "../../components/game/GuestChoice";
import { guestBusy, guestEntryOpen, guestStore, useGuestGate } from "../../wallet/guest";
import { walletWords } from "../../wallet/guestFlow";
import { isGuest } from "../../wallet/wallet";
import { firstGameIntro, HATCH_BEAT_MS, hatchWait } from "../../game/model/firstMinute";

/** The one thing to do next with a creature in play. */
function primaryAction(r: Row, s: ReturnType<typeof rowState>): { label: string; to: string } | null {
  const c = r.c;
  if (c.status !== "active" || c.seed) return null;
  if (s.pending.kind === "unread") return { label: `Watch battle ${s.pending.battleNo}`, to: `/arena/${s.pending.battleId}` };
  if (s.projected.status === "fled") return { label: "Retire (it fled)", to: `/setup/${c.id}` };
  if (s.projected.battlesPlayed >= LIFESPAN) return { label: isFirstGame(c) ? "Finish the first game" : "Retire", to: `/setup/${c.id}` };
  if (r.rivalActive === false && c.lastBattleSettled) return { label: "Pick a new rival", to: `/setup/${c.id}` };
  return { label: `Battle ${s.projected.battlesPlayed + 1}`, to: `/setup/${c.id}` };
}

export function Nest() {
  const { wallet, ready } = useWalletReady();
  const navigate = useNavigate();
  const portrait = usePortrait();
  const art = useNestArt(portrait);
  const flow = useStore(battleFlow);
  const pool = useAsync(() => Promise.all([readPoolCounts(), readTotals(), readStock()]), []);
  useInterval(pool.reload, 30_000);
  const mine = useMine(wallet?.account);
  const firstOpen = useFirstGameOpen(wallet?.account);
  const hatch = useTx();
  const [intro, setIntro] = useState(false);
  const [albumOpen, setAlbumOpen] = useState(false);
  const [poolOpen, setPoolOpen] = useState(false);
  usePanelSound(albumOpen);
  usePanelSound(poolOpen);
  useEffect(preloadFhe, []);
  const [lastMode, setLastMode] = useState<number>(MODE_FREE);
  // "Connect wallet to start": once connected and its first game is known to be open, the intro opens by itself
  // (the village sends a guest, or a wallet just chosen there, with `startFirstGame`)
  const location = useLocation();
  const [startAfterConnect, setStartAfterConnect] = useState(() => !!(location.state as { startFirstGame?: boolean } | null)?.startFirstGame);
  const gate = useGuestGate();
  const guest = useStore(guestStore);
  // "Hatch your egg" pressed before the wallet could send: it hatches as soon as it can
  const [hatchWanted, setHatchWanted] = useState(false);
  // the story starts at once, also while a guest's test ETH is still on its way (game/model/firstMinute.ts); only the
  // hatch waits for the wallet
  useEffect(() => {
    const step = firstGameIntro({ wanted: startAfterConnect, connected: !!wallet, firstOpen: firstOpen.data, guestPhase: guest.phase });
    if (step === "open") setIntro(true);
    else if (step === "opened") {
      setStartAfterConnect(false);
      setIntro(true);
    } else if (step === "drop") {
      setStartAfterConnect(false);
      setIntro(false);
      setHatchWanted(false);
    }
  }, [startAfterConnect, wallet, firstOpen.data, guest.phase]);
  const waitFor = hatchWait({ connected: !!wallet, ready, guestPhase: guest.phase, firstOpen: firstOpen.data });
  useEffect(() => {
    if (!hatchWanted || waitFor !== null) return;
    setHatchWanted(false);
    if (firstOpen.data === true) void onHatch(MODE_FIRST_GAME);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hatchWanted, waitFor, firstOpen.data]);
  // guest play turned out closed while the story played: back to the Nest's choice
  useEffect(() => {
    if (guest.phase === "closed" && !wallet) {
      setIntro(false);
      setHatchWanted(false);
    }
  }, [guest.phase, wallet]);

  // a record of another account (started in this browser before a wallet switch) is not this player's battle
  const own = recordFor(flow.record, wallet?.account);
  const inFlight = own && !own.battleId && !isTerminal(own.action.phase) ? own : null;
  const active = (mine.data ?? []).filter((r) => r.c.status === "active" && !r.c.seed);
  const album = (mine.data ?? []).filter((r) => r.c.status !== "active" || r.c.seed);
  const [current, ...others] = active;
  // no wallet yet: a newcomer is shown the first game (the wallet's own answer decides once it is connected). While
  // the answer is unknown (a failed read) the first game is still what is shown (as the village does), never the
  // free-play hatch: pressing it waits for the answer and the intro opens once it says "open"
  const hatchKind = nestHatchKind(!!wallet, firstOpen.data);
  const firstGame = hatchKind !== "free-play";
  const firstUnknown = hatchKind === "unknown";
  // the open season's confirmed ticket counts the wallet's first careers after it: the next hatch, or none once full
  const ticket = useAsync(
    async () => (SEASON && wallet && !firstGame ? Promise.all([readOwnSeasons(SEASON, wallet.account), readVaultParams(SEASON)]) : null),
    [wallet?.account, firstGame, mine.data?.length],
  );
  const ticketBadge = ticket.data ? ticketCountsBadge(ticket.data[0].open, ticket.data[1].careers) : null;
  // the next hatch is one of the ticket's careers (a full ticket's chip says a new egg will not count: free play)
  const nextCounts = !!ticketBadge?.counts;
  // the broken egg shows for a moment before the first battle's screen (not after leaving the Nest)
  const toSetup = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(toSetup.current), []);

  const onHatch = async (mode: number) => {
    if (!wallet) return;
    setIntro(false);
    setLastMode(mode);
    const receipt = await hatch.run(wallet, "hatch", [mode]);
    if (!receipt) return;
    const ev = receiptEvents(receipt, "Hatched")[0];
    // the next screen reads the new creature at (or after) this receipt's block, and waits if the node is behind
    if (ev) noteCreatedId("creature", Number(ev.id));
    invalidateMine();
    mine.reload();
    pool.reload();
    firstOpen.reload();
    // the first battle's screen opens once the egg has broken open (eggBroken), never later than its animation
    if (ev) setHatchedId(Number(ev.id));
  };
  const [hatchedId, setHatchedId] = useState<number | null>(null);
  const [eggBroken, setEggBroken] = useState(false);
  useEffect(() => {
    if (hatchedId === null || !eggBroken || toSetup.current !== undefined) return;
    toSetup.current = setTimeout(() => navigate(`/setup/${hatchedId}`, { viewTransition: true }), HATCH_BEAT_MS);
  }, [hatchedId, eggBroken, navigate]);
  const noRivals = hatch.error?.code === "NoRivals";
  // the egg follows the hatch transaction: whole while signing, cracking once sent, broken when confirmed
  const phase = hatch.status?.phase;
  const eggStage: 1 | 2 | 3 | 4 = phase === "done" ? 4 : phase === "confirmed" ? 3 : phase === "sent" ? 2 : 1;
  const hatching = hatch.busy || phase === "done";
  // the egg stands in the scene while no creature is in play, and while one hatches
  const showEgg = !current || hatching;
  const hatchIsPrimary = !current && !inFlight;
  const loading = !!wallet && mine.loading && !mine.data;

  const s = current ? rowState(current) : null;
  const action = current && s ? primaryAction(current, s) : null;
  // the chip shows while a hatch is on offer (the primary action or "Hatch another egg"): that hatch is what it counts
  // (or, once the ticket is full, what it will not)
  const showTicket = !!ticketBadge && !loading && !hatching && (hatchIsPrimary || (!!wallet && freePlayHatchOpen((mine.data ?? []).map((r) => r.c), firstOpen.data)));

  const hatchButton = (primary: boolean) =>
    primary && guestBusy(guest.phase) ? (
      <GuestWaiting />
    ) : !wallet && guestEntryOpen(gate) ? (
      <GuestChoice label="Start your first game" primaryClass={primary ? "primary big" : ""} onReady={() => setStartAfterConnect(true)} onConnect={() => setStartAfterConnect(true)} eager />
    ) : !wallet ? (
      <ConnectButton label="Connect wallet to start" className={primary ? "primary big" : ""} onChoose={() => setStartAfterConnect(true)} />
    ) : firstGame ? (
      <button
        className={primary ? "primary big" : ""}
        disabled={!ready || hatch.busy || (firstUnknown && firstOpen.loading)}
        onClick={() => {
          if (!firstUnknown) return setIntro(true);
          setStartAfterConnect(true);
          firstOpen.reload();
        }}
      >
        {hatch.busy ? "Hatching…" : "Start your first game"}
      </button>
    ) : (
      <button className={primary ? "primary big" : ""} disabled={!ready || hatch.busy || firstOpen.loading} onClick={() => void onHatch(MODE_FREE)}>
        {hatch.busy ? "Hatching…" : primary ? "Hatch an egg" : nextCounts ? "Hatch another egg" : "Hatch another egg (free play)"}
      </button>
    );

  const L = art.layout;
  // portrait phones: the creature (or the egg) stands clear above the bottom actions and below the HUD plate
  const placeRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const hudRef = useRef<HTMLDivElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const [fit, setFit] = useState<ReturnType<typeof fitPortraitFoot> | null>(null);
  useLayoutEffect(() => {
    if (!portrait) return setFit(null);
    const measure = () => {
      const st = stageRef.current?.getBoundingClientRect();
      const hud = hudRef.current?.getBoundingClientRect();
      const bottom = bottomRef.current?.getBoundingClientRect();
      if (!st || !hud || !bottom) return;
      const next = fitPortraitFoot(L, { top: st.top, height: st.height }, { top: hud.bottom, bottom: bottom.top });
      setFit((f) => (f && f.footY === next.footY && f.creatureHeight === next.creatureHeight && f.eggHeight === next.eggHeight ? f : next));
    };
    measure();
    const ro = new ResizeObserver(measure);
    for (const el of [stageRef.current, hudRef.current, bottomRef.current]) if (el) ro.observe(el);
    return () => ro.disconnect();
  }, [portrait, L]);
  const stageVars = {
    "--foot-x": `${L.foot.x}%`,
    "--foot-y": `${fit?.footY ?? L.foot.y}%`,
    "--ch": fit?.creatureHeight ?? L.creatureHeight,
    "--eh": fit?.eggHeight ?? L.eggHeight,
    "--calm-top": `${L.calm.top}%`,
    "--calm-bottom": `${100 - L.calm.bottom}%`,
  } as CSSProperties;
  const shelf = { left: `${L.album.box.left}%`, top: `${L.album.box.top}%`, width: `${L.album.box.right - L.album.box.left}%`, height: `${L.album.box.bottom - L.album.box.top}%` } as CSSProperties;
  const words = hatchIsPrimary
    ? {
        title: firstGame ? "Your first game" : "Start a career",
        line: hatching
          ? eggStage === 4
            ? "It hatched!"
            : "Hatching…"
          : firstGame
            ? "Six battles, a short lesson before each."
            : nextCounts
              ? "One transaction hatches the egg; your first rival is picked at once."
              : "Free play: one transaction hatches the egg; your first rival is picked at once.",
      }
    : null;
  // landscape, a creature in play (no words of the moment): its next battle stands right under it, not in the corner
  const underCreature = !portrait && !showEgg && !!current && !words;
  const [actionsX, setActionsX] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (!underCreature) return setActionsX(null);
    const measure = () => {
      const place = placeRef.current?.getBoundingClientRect();
      const st = stageRef.current?.getBoundingClientRect();
      const bottom = bottomRef.current?.getBoundingClientRect();
      if (!place || !st || !bottom || !(place.width > 0)) return;
      const x = actionsUnderFoot(st.left - place.left + (L.foot.x / 100) * st.width, bottom.width, place.width, place.width * 0.02);
      setActionsX((v) => (v !== null && Math.abs(v - x) < 0.5 ? v : x));
    };
    measure();
    const ro = new ResizeObserver(measure);
    for (const el of [placeRef.current, stageRef.current, bottomRef.current]) if (el) ro.observe(el);
    return () => ro.disconnect();
  }, [underCreature, L]);

  return (
    <div className={`nest-place ${portrait ? "portrait" : "landscape"}`} style={stageVars} ref={placeRef}>
      <h1 className="visually-hidden">Nest</h1>
      {/* the painted place, cover-fitted like the village; the creature, the egg and the shelf are placed in it */}
      <div className="nest-stage" ref={stageRef}>
        <img className="nest-bg" src={art.image} alt="" draggable={false} />
        <button type="button" className="icon-btn nest-shelf" style={shelf} onClick={() => setAlbumOpen(true)} aria-haspopup="dialog" aria-label={`Album: ${album.length} card${album.length === 1 ? "" : "s"}`}>
          <span className="nest-shelf-sign">
            <DrawnIcon name={["icon-album", "icon-history"]} />
            <span>Album</span>
            {album.length > 0 && <span className="nest-shelf-count">{album.length}</span>}
          </span>
        </button>
        <div className="nest-foot" aria-hidden={!showEgg && !current ? true : undefined}>
          <DrawnPart name="ground-shadow" className="nest-shadow" />
          {showEgg ? (
            <EggSequence stage={hatching ? eggStage : 1} className={`nest-egg ${hatching ? "hatching" : ""}`} onDone={() => hatching && eggStage === 4 && setEggBroken(true)} />
          ) : (
            current && <NestCreature row={current} />
          )}
        </div>
      </div>

      {/* top HUD: the way back, the creature's plate; small drawn buttons on the right */}
      <div className="nest-hud-top" ref={hudRef}>
        <Link to="/" className="icon-btn hud-chip nest-back" viewTransition>
          <DrawnIcon name={["icon-back", "icon-nav-nest"]} />
          <span>Village</span>
        </Link>
        {current && s && <CreaturePlate row={current} />}
      </div>
      <div className="nest-hud-tools">
        {current && current.c.battlesPlayed > 0 && <HudLink to="/notes" icon="icon-nav-notes" label="Career notes" />}
        {current && <HudLink to={`/card/${current.c.id}`} icon="icon-trophy" label={`Card of creature #${current.c.id}`} />}
        <HudLink to="/how-to-play" icon="icon-nav-help" label="How to play" />
        <HudLink to="/hall" icon={["icon-leaderboard", "icon-trophy"]} label="Hall of verified careers" />
        {/* the ranked ticket counts the next hatch, or is full: a small chip (the sentence is its tooltip), never a line over the scene */}
        {showTicket && ticketBadge && (
          <Link to="/ranked" className="tag pool-tag nest-ticket-tag" data-testid="ticket-chip" title={ticketBadge.text} aria-label={ticketBadge.text} viewTransition>
            <DrawnIcon name="icon-ticket" />
            {ticketBadge.label}
          </Link>
        )}
        {pool.data && (
          <button type="button" className="tag pool-tag" data-testid="pool-counter" aria-expanded={poolOpen} onClick={() => setPoolOpen((o) => !o)}>
            {pool.data[0].players + pool.data[0].seeds} in the pool
          </button>
        )}
        {poolOpen && pool.data && (
          <div className="nest-pop panel slim pop-in" role="dialog" aria-label="The pool">
            <p className="small">
              <strong>{pool.data[0].players}</strong> player creatures and <strong>{pool.data[0].seeds}</strong> seed creatures are waiting to be challenged (
              {pool.data[0].unevolved} unevolved, {pool.data[0].evolved} evolved). <strong>{pool.data[2].count}</strong> sealed hunchlings are waiting to be
              reserved by a first game. {pool.data[1].creatures} hatched so far, {pool.data[1].battles} battles fought, {pool.data[1].radiant} Radiant evolutions.
            </p>
            <button onClick={() => setPoolOpen(false)}>Close</button>
          </div>
        )}
      </div>

      {inFlight ? (
        <div className="nest-banner panel slim pop-in">
          A battle of creature #{inFlight.creatureId} is on its way ({walletWords(isGuest()).inFlightPhase(inFlight.action.phase)}).{" "}
          <Link className="button primary" to="/arena/pending">
            Follow it in the Arena →
          </Link>
        </div>
      ) : null}

      {/* bottom band: the words of the moment and ONE primary action */}
      <div
        className={`nest-bottom ${underCreature ? "under-creature" : ""}`}
        ref={bottomRef}
        style={actionsX !== null ? ({ "--actions-x": `${actionsX}px` } as CSSProperties) : undefined}
      >
        {words && (
          <div className="nest-words">
            <h2 className="scene-title">{words.title}</h2>
            <p className="scene-line">{words.line}</p>
            {wallet && !hatching && walletWords(isGuest()).why("the hatch") && <p className="scene-line small nest-wallet-why">{walletWords(isGuest()).why("the hatch")}</p>}
          </div>
        )}
        <div className="nest-actions">
          {loading ? (
            <Waiting text="Looking up the creatures this wallet hatched…" />
          ) : hatchIsPrimary ? (
            hatchButton(true)
          ) : action ? (
            <Link className="button primary big" to={action.to} viewTransition>
              {action.label} →
            </Link>
          ) : null}
          {!loading && current && s?.pending.kind === "read" && (
            <Link className="button" to={`/arena/${s.pending.battleId}`}>
              Replay battle {s.pending.battleNo}
            </Link>
          )}
          {!loading && !hatchIsPrimary && wallet && freePlayHatchOpen((mine.data ?? []).map((r) => r.c), firstOpen.data) && hatchButton(false)}
        </div>
      </div>

      {/* the transaction and its problems, over the scene */}
      {!!(hatch.status || hatch.error || (wallet && !ready) || (wallet && mine.error) || (firstUnknown && firstOpen.error)) && !intro && (
        <div className="nest-status">
          {wallet && <WalletHint action="hatch an egg" />}
          {wallet && mine.error ? <ErrorBox error={mine.error} onRetry={mine.reload} /> : null}
          {firstUnknown && firstOpen.error ? <ErrorBox error={firstOpen.error} onRetry={firstOpen.reload} /> : null}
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
          {!!hatch.error && !noRivals && <ErrorBox error={hatch.error} onRetry={() => void onHatch(lastMode)} />}
        </div>
      )}
      {!!pool.error && !pool.data ? (
        <div className="nest-status">
          <ErrorBox error={pool.error} onRetry={pool.reload} />
        </div>
      ) : null}

      {intro && hatchKind !== "free-play" && !hatching && (
        <div className="nest-overlay" role="presentation">
          <TutorialIntro
            waiting={hatchWanted ? (waitFor ?? "Hatching…") : null}
            onDone={() => {
              if (waitFor === null && firstOpen.data === true) void onHatch(MODE_FIRST_GAME);
              else setHatchWanted(true);
            }}
          />
        </div>
      )}

      {albumOpen && <AlbumPanel album={album} others={wallet ? others : []} onClose={() => setAlbumOpen(false)} />}
    </div>
  );
}

function HudLink({ to, icon, label }: { to: string; icon: string | readonly string[]; label: string }) {
  return (
    <Link to={to} className="icon-btn hud-btn nest-tool" title={label} aria-label={label} viewTransition>
      <DrawnIcon name={icon} />
    </Link>
  );
}

/** The creature in play, standing at the scene's foot point with its drawn idle frames. */
function NestCreature({ row }: { row: Row }) {
  const { manifest } = useManifest();
  const reduced = usePrefersReducedMotion();
  const art = rowState(row).art;
  const name = useArtName(art.ref);
  const given = useCreatureName(row.c.id);
  if (!manifest) return null;
  return (
    <div className="nest-hero" role="img" aria-label={`${creatureText(name, row.c.id, given)} in the ${isFirstGame(row.c) ? "first game" : "nest"}`}>
      {art.look === "plain" ? (
        <Sprite creature={art.ref} look="plain" action="idle" mirror={mirrorFor(manifest, art.ref, "left")} paused={reduced} className="nest-hero-sprite" />
      ) : (
        <Still creature={art.ref} look={art.look} mirror={mirrorFor(manifest, art.ref, "left")} className="nest-hero-sprite" />
      )}
    </div>
  );
}

/** The small HUD plate: name, hearts, record, the one line that matters now, and the nature button. */
function CreaturePlate({ row }: { row: Row }) {
  const { c } = row;
  const s = rowState(row);
  const art = s.art;
  const name = useArtName(art.ref);
  const given = useCreatureName(c.id);
  const { wallet } = useWalletReady();
  const own = !!wallet && wallet.account.toLowerCase() === c.owner.toLowerCase();
  // optional and small: a pencil beside the title, never a step of the first game
  const canName = own && !c.seed;
  const naming = useNaming("creature", c.id);
  return (
    <section className="nest-plate panel slim" aria-label={creatureText(name, c.id, given)}>
      <p className="nest-plate-name">
        <CreatureName
          id={c.id}
          kind={name}
          plain={
            <>
              {name} <small>#{c.id}</small>
            </>
          }
        />{" "}
        {canName && <NamePencil naming={naming} className="nest-plate-pencil" />}{" "}
        {isFirstGame(c) && <span className="tag">first game</span>}
      </p>
      {canName && <NameEditor naming={naming} className="nest-plate-naming" />}
      <HeartsDisplay view={s.hearts} compact />
      <p className="nest-plate-line">
        Battle {s.fought}/{LIFESPAN} · <DrawnIcon name="icon-trophy" /> {s.wins} won
      </p>
      {s.toWatch && s.marker ? (
        <Link className="nest-plate-note strong to-watch" to={`/arena/${s.toWatch.battleId}`}>
          {s.marker}
        </Link>
      ) : s.pending.kind !== "none" ? (
        <p className={`nest-plate-note ${s.pending.kind === "unread" ? "strong" : ""}`}>{s.pending.text}</p>
      ) : s.projected.status === "fled" ? (
        <p className="nest-plate-note fled-line">{FLED_TEXT}</p>
      ) : (
        <p className={`nest-plate-note gate-line tone-${s.gate.tone}`}>Evolution: {s.gate.headline}.</p>
      )}
      <NatureButton creatureId={c.id} owner={c.owner} />
    </section>
  );
}

/** The album as a panel inside the scene: the other creatures in play, then past creatures as cards. Scrolls inside. */
function AlbumPanel({ album, others, onClose }: { album: Row[]; others: Row[]; onClose: () => void }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [onClose]);
  return (
    <div className="nest-overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <section className="nest-album panel pop-in" role="dialog" aria-modal="true" aria-label="Album">
        <header className="nest-album-head">
          <DrawnIcon name={["icon-album", "icon-history"]} />
          <h2>Album</h2>
          <button type="button" className="icon-btn panel-close" aria-label="Close the album" onClick={onClose} autoFocus>
            <DrawnIcon name="icon-close" />
          </button>
        </header>
        <div className="nest-album-scroll">
          {others.length > 0 && (
            <>
              <h3>Also in play</h3>
              <div className="creature-list">
                {others.map((r) => (
                  <CreatureRow key={r.c.id} row={r} />
                ))}
              </div>
            </>
          )}
          {album.length > 0 ? (
            <ul className="album-grid stagger">
              {[...album]
                .sort((a, b) => b.c.id - a.c.id)
                .map((r, i) => (
                  <AlbumCard key={r.c.id} row={r} index={i} />
                ))}
            </ul>
          ) : (
            <p className="nest-album-empty">No cards yet. A creature's card lands here when its career ends.</p>
          )}
        </div>
      </section>
    </div>
  );
}

/** A past creature as a small card in its drawn frame: class stamp, and the 6/6 seal once this browser verified it. */
function AlbumCard({ row, index }: { row: Row; index: number }) {
  const { c } = row;
  const art = artOf(c);
  const name = useArtName(art.ref);
  const given = useCreatureName(c.id);
  const v = verifiedCache.get(c.id);
  const sealed = !!v && v.total > 0 && v.verified === v.total;
  const cls = c.evoClass === "radiant" || c.evoClass === "plain" || c.evoClass === "scarred" ? c.evoClass : null;
  const line = c.seed
    ? `Seed · ${c.defenses} defences`
    : c.endReason === "fled"
      ? "Fled"
      : c.status === "retired"
        ? `${c.wins} won · score ${formatX2(c.scoreX2)}`
        : `${c.wins} won`;
  return (
    <li style={{ "--i": index } as CSSProperties}>
      <Link to={`/card/${c.id}`} className="album-card" viewTransition aria-label={`${creatureText(name, c.id, given)}: ${cls ? CLASS_LABEL[cls] + ", " : ""}${line}${sealed ? ", 6/6 verified" : ""}`}>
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
              {cls && <ClassStamp cls={cls} className="album-stamp" />}
              {c.popped ? (
                <PoppedStamp className="album-popped" />
              ) : !c.seed && c.status !== "active" ? (
                sealed ? (
                  <DrawnPart name="seal-verified" alt={`${v!.verified}/${v!.total} verified`} className="album-seal" />
                ) : (
                  <span className="album-pending" title="Not verified in this browser yet: open its card">
                    <DrawnPart name="mark-pending" alt="not verified here yet" />
                  </span>
                )
              ) : null}
            </>
          }
        />
        <span className="album-line">
          {line}
          {isFirstGame(c) && <span className="tag">first game</span>}
        </span>
      </Link>
    </li>
  );
}

function CreatureRow({ row }: { row: Row }) {
  const { c, rivalActive } = row;
  const s = rowState(row);
  const art = s.art;
  const name = useArtName(art.ref);
  const label = creatureLabel(c, rivalActive);
  // an evolution watched here but not written on-chain yet shows as the class it decided
  const shownClass = c.evoClass !== "none" ? c.evoClass : art.ref.kind === "creature" ? (s.career.evolution?.class ?? "none") : "none";
  const action = primaryAction(row, s);
  const evo =
    shownClass !== "none"
      ? c.evolvedAt > LIFESPAN || !c.evolvedAt
        ? `${CLASS_LABEL[shownClass]} (evolved at the end of its life)`
        : `${CLASS_LABEL[shownClass]} (evolved in battle ${c.evolvedAt})`
      : c.evolvedAt
        ? `Evolving in battle ${c.evolvedAt}`
        : "Not evolved";
  return (
    <article className={`creature-row ${label.replace(/ /g, "-")}`}>
      <CreatureStill refx={art.ref} look={art.look} size={96} />
      <div className="creature-info">
        <h3>
          <CreatureName id={c.id} kind={name} plain={`${name} #${c.id}`} /> <span className="tag">{label}</span> {isFirstGame(c) && <span className="tag">first game</span>} {c.popped && <PoppedStamp />}
        </h3>
        {!c.seed && (
          <p>
            <HeartsDisplay view={s.hearts} compact /> · battle {c.battlesPlayed}/{LIFESPAN} · {s.wins} won, {s.losses} lost · {evo}
            {c.status === "retired" && <> · score {formatX2(c.scoreX2)}</>}
          </p>
        )}
        {c.endReason === "fled" && <p className="fled-line">{FLED_TEXT}</p>}
        {s.toWatch && s.marker ? (
          <p>
            <Link className="to-watch" to={`/arena/${s.toWatch.battleId}`}>
              {s.marker}
            </Link>
          </p>
        ) : (
          s.pending.kind !== "none" && <p className="muted">{s.pending.text}</p>
        )}
        {c.seed && <p className="muted">Seed creature · {c.defenses} defences</p>}
        <div className="row">
          {action && (
            <Link className="button primary" to={action.to}>
              {action.label}
            </Link>
          )}
          {c.status === "active" && !c.seed && <NatureButton creatureId={c.id} owner={c.owner} />}
        </div>
        <Ways>
          <WayLink to={`/card/${c.id}`} icon={WAY_ICON.card}>
            Card
          </WayLink>
        </Ways>
      </div>
    </article>
  );
}
