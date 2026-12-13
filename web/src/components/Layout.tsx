// The game shell: ONE viewport-filling frame, no page scroll. A compact drawn header (brand, How to play, motion,
// full screen, wallet), then the game frame: a 16:9 scene area scaled to the window and letterboxed (landscape), or the
// whole area (portrait phones). Every route is a scene of it (game/model/scene.ts): the village and the battle lay
// out the scene themselves; every other place opens as a drawn window over the village with its own scroll.
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router";
import { formatEther } from "ethers";
import { skinCss, useUi } from "../art/ui";
import { ART_BASE, FAUCET_URL, addressUrl } from "../config";
import { sceneFor, type Scene } from "../game/model/scene";
import { useStore } from "../lib/store";
import { connect, disconnect, isGuest, isSepolia, switchToSepolia, walletStore } from "../wallet/wallet";
import { guestBusy, guestEntryOpen, guestStore, startGuest, useGuestGate } from "../wallet/guest";
import { CHOICE_GUEST, CHOICE_WALLET, noWalletWords } from "../wallet/guestFlow";
import { useTouchScreen } from "./game/touch";
import { GuestClosed, GuestWaiting } from "./game/GuestChoice";
import { DrawnIcon, DrawnPart } from "./game/drawn";
import { NameControl } from "./game/names";
import { motionToggle, setReducedMotion, usePrefersReducedMotion, useSystemReducedMotion } from "./game/motion";
import { useManifest } from "./Sprite";
import { arenaUrl } from "../art/manifest";
import { installSound, playError, routeChanged, setMusicHold, setMusicScene, usePanelSound } from "../sound";
import { SoundButton } from "./SoundButton";
import { EntryScreen } from "./game/EntryScreen";
import { Wordmark } from "./game/Wordmark";
import { shouldShowEntry } from "../game/model/entry";

/** The drawn skin (panels, buttons, pills, tooltip, header band) from ui.json, as one style element. */
function UiSkin() {
  const ui = useUi();
  const css = useMemo(() => (ui ? skinCss(ui) : ""), [ui]);
  return css ? <style data-testid="ui-skin">{css}</style> : null;
}

/** The entry screen was gone through since the page loaded (it does not come back on the way back to the village). */
let entryPassed = false;

/** After the entry screen: the focus goes into the village (an open sheet first, else its call to action). */
function focusVillage() {
  const shell = document.querySelector(".shell");
  const target =
    shell?.querySelector<HTMLElement>('[role="dialog"] button.primary') ??
    shell?.querySelector<HTMLElement>(".village-cta a, .village-cta button") ??
    shell?.querySelector<HTMLElement>(".scene-box button, .scene-box a[href]");
  target?.focus({ preventScroll: true });
}

export function Layout() {
  const location = useLocation();
  const navigate = useNavigate();
  const { pathname } = location;
  const scene = sceneFor(pathname);
  // the entry screen (components/game/EntryScreen.tsx, game/model/entry.ts): over a fresh load of the village; the
  // village is mounted under it from the start but inert until the player enters. `?nointro` skips it; navigating to
  // `/?intro` (the dev art page has a link) plays it again.
  const [entry, setEntry] = useState(() => shouldShowEntry({ pathname, search: location.search, passed: entryPassed }));
  // how the village was revealed: its buildings pop in again (in-engine intro), or only its signs (the clip already shows the buildings)
  const [revealed, setRevealed] = useState<"engine" | "clip" | null>(null);
  const firstKey = useRef(location.key);
  useEffect(() => {
    if (location.key === firstKey.current) return;
    if (shouldShowEntry({ pathname, search: location.search, passed: true })) setEntry(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.key]);
  const entryGone = () => {
    entryPassed = true;
    setEntry(false);
  };
  // the focus goes into the village once the screen is gone and the shell is no longer inert (after that commit)
  const hadEntry = useRef(entry);
  useEffect(() => {
    if (hadEntry.current && !entry) focusVillage();
    hadEntry.current = entry;
  }, [entry]);
  const reduced = usePrefersReducedMotion();
  const shell = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    document.documentElement.classList.toggle("rm", reduced);
  }, [reduced]);
  // no scene music while the entry screen is up (its clip has its own sound): it starts as the player enters. Set
  // before the sound is installed, so a browser that lets the page sound at once does not start it either.
  useEffect(() => setMusicHold(entry), [entry]);
  // sound: the scene picks the music; a page change the player made sounds (back, open)
  useEffect(() => installSound(), []);
  const lastScene = useRef<Scene["id"] | null>(null);
  const lastPath = useRef<string | null>(null);
  useEffect(() => {
    setMusicScene(scene.id);
    if (lastPath.current !== null && lastPath.current !== pathname) routeChanged(lastScene.current ?? scene.id, scene.id);
    lastScene.current = scene.id;
    lastPath.current = pathname;
  }, [pathname, scene.id]);
  return (
    <>
    <div className={`shell skin ${revealed === "engine" ? "entry-reveal" : revealed === "clip" ? "entry-reveal-clip" : ""}`} ref={shell} inert={entry}>
      <UiSkin />
      <header className="header">
        <Link to="/" className="brand" aria-label="Imago: back to the village" viewTransition>
          <Wordmark small />
        </Link>
        <nav className="nav" aria-label="Main">
          <NavLink to="/how-to-play" className="icon-btn nav-btn" title="How to play" viewTransition>
            <DrawnIcon name="icon-nav-help" />
            <span className="nav-label">How to play</span>
          </NavLink>
        </nav>
        <div className="header-right">
          <SoundButton />
          <MotionButton />
          <FullscreenButton target={shell} />
          <WalletButton />
        </div>
      </header>
      <div className="game-frame">
        <div className={`scene-box scene-${scene.id} frame-${scene.frame}`}>
          {scene.frame === "window" ? (
            <SceneWindow scene={scene} key={scene.id} />
          ) : (
            <div className="scene-bare scene-enter" key={scene.id}>
              <Outlet />
            </div>
          )}
          <WalletNotices />
        </div>
      </div>
    </div>
    {entry && (
      <EntryScreen
        onLeaving={(from) => {
          setRevealed(from);
          // the village music comes in under the reveal (its cross-fade)
          setMusicHold(false);
        }}
        onGone={entryGone}
        onWatch={() => {
          entryGone();
          setMusicHold(false);
          navigate("/watch", { viewTransition: true });
        }}
      />
    )}
    </>
  );
}

/** A place's scene as a drawn window over the (dimmed) village: title bar with the way back, content scrolls inside. */
function SceneWindow({ scene }: { scene: Scene }) {
  const { manifest } = useManifest();
  const scroller = useRef<HTMLDivElement | null>(null);
  const { pathname } = useLocation();
  // a new screen inside the same place starts at its top
  useEffect(() => {
    scroller.current?.scrollTo({ top: 0 });
  }, [pathname]);
  // the place's own painted room (Lab, Hall), else the village dimmed behind the window; the forest arena if none is drawn
  const own = scene.id === "lab" || scene.id === "hall";
  const [missing, setMissing] = useState(false);
  const src = missing ? (manifest ? arenaUrl(manifest, 1) : null) : `${ART_BASE}/scenes/${own ? scene.id : "village"}.webp`;
  return (
    <>
      <div className={`scene-backdrop ${own && !missing ? "room" : ""}`} aria-hidden="true">
        {src && <img src={src} alt="" draggable={false} onError={() => setMissing(true)} />}
      </div>
      <section className={`scene-window scene-enter win-${scene.id}`} aria-label={scene.title}>
        <div className="scene-bar">
          <Link to="/" className="icon-btn scene-back" title="Back to the village" viewTransition>
            <DrawnIcon name={["icon-back", "icon-nav-nest"]} />
            <span>Village</span>
          </Link>
          <h1 className="scene-bar-title">{scene.title}</h1>
          <Link to="/" className="icon-btn scene-close" aria-label="Close" viewTransition>
            <DrawnIcon name={["icon-close"]} />
            <span className="close-x" aria-hidden="true">
              ×
            </span>
          </Link>
        </div>
        <div className="scene-scroll main" ref={scroller}>
          <Outlet />
        </div>
      </section>
    </>
  );
}

/** Full screen on the game frame (Fullscreen API). Hidden where the browser has none (iPhone Safari). */
function FullscreenButton({ target }: { target: React.RefObject<HTMLDivElement | null> }) {
  const [on, setOn] = useState(() => typeof document !== "undefined" && !!document.fullscreenElement);
  useEffect(() => {
    const sync = () => setOn(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);
  if (typeof document === "undefined" || !document.fullscreenEnabled) return null;
  const toggle = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void target.current?.requestFullscreen({ navigationUI: "hide" }).catch(() => undefined);
  };
  const label = on ? "Leave full screen" : "Full screen";
  return (
    <button type="button" className="icon-btn hud-btn fullscreen-btn" onClick={toggle} title={label} aria-label={label} aria-pressed={on}>
      <DrawnIcon name={on ? ["icon-fullscreen-exit"] : ["icon-fullscreen"]} />
      <span className={`fs-glyph ${on ? "on" : ""}`} aria-hidden="true" />
    </button>
  );
}

/** The game's own motion switch (the system setting still wins when it asks for less motion). */
function MotionButton() {
  const own = useStore(motionToggle);
  const system = useSystemReducedMotion();
  const reduced = own || system;
  const label = system ? "Reduced motion (system setting)" : reduced ? "Motion: reduced. Turn effects on" : "Motion: on. Reduce effects";
  return (
    <button type="button" className={`icon-btn hud-btn motion-btn ${reduced ? "off" : ""}`} onClick={() => setReducedMotion(!own)} disabled={system} title={label} aria-label={label} aria-pressed={!reduced}>
      <DrawnIcon name={reduced ? "icon-motion-off" : "icon-motion-on"} />
      <span className="motion-glyph" aria-hidden="true">
        {reduced ? "≡" : "≋"}
      </span>
    </button>
  );
}

export function NetworkBadge() {
  const w = useStore(walletStore);
  if (!w.account) return <span className="badge">Sepolia</span>;
  if (isSepolia(w)) return <span className="badge ok">Sepolia</span>;
  return (
    <button className="badge warn" onClick={() => void switchToSepolia()} title={`Wallet is on chain ${w.chainId}`}>
      <DrawnPart name="badge-wrong-network" className="wrong-network-badge" alt="" /> Wrong network · Switch to Sepolia
    </button>
  );
}

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

const guestShort = (a: string) => `${a.slice(0, 4)}…${a.slice(-2)}`;

export function WalletButton() {
  const w = useStore(walletStore);
  const gate = useGuestGate();
  // a phone's browser has no wallet extension: the menu says where to open the site instead (desktop: unchanged)
  const touch = useTouchScreen();
  const [open, setOpen] = useState(false);
  usePanelSound(open);
  const ref = useRef<HTMLDivElement | null>(null);
  // a tap outside closes the menu (touch screens have no hover)
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);

  if (w.account) {
    const guest = isGuest(w);
    const name = guest ? `Guest ${guestShort(w.account)}` : short(w.account);
    return (
      <div className="wallet" ref={ref}>
        <button className={`wallet-btn ${guest ? "guest" : ""}`} onClick={() => setOpen((o) => !o)} aria-expanded={open} title={w.account} aria-label={guest ? `Guest wallet ${short(w.account)}` : `Wallet ${short(w.account)}`}>
          <DrawnIcon name="icon-wallet" />
          <span className="wallet-text addr">
            <span className={guest ? "guest-name" : "mono"}>{name}</span>
            <small>{isSepolia(w) ? "Sepolia" : "Wrong network"}</small>
          </span>
        </button>
        {open && (
          <div className="menu panel slim pop-in" role="menu">
            {guest && <p className="small guest-note">Your guest wallet lives in this browser (test network). Clearing site data loses it.</p>}
            <p className="small">
              <a href={addressUrl(w.account)} target="_blank" rel="noreferrer" className="mono">
                {short(w.account)}
              </a>{" "}
              · {w.balance === undefined ? "…" : `${Number(formatEther(w.balance)).toFixed(4)} ETH`} · <NetworkBadge />
            </p>
            <NameControl kind="player" target={w.account} label="Show a name in the standings" changeLabel="Change" className="menu-name" />
            <button
              onClick={() => {
                setOpen(false);
                void disconnect();
              }}
            >
              Disconnect
            </button>
          </div>
        )}
      </div>
    );
  }
  return (
    <div className="wallet" ref={ref}>
      <button className="wallet-btn" onClick={() => setOpen((o) => !o)} disabled={w.connecting} aria-expanded={open} aria-label={w.connecting ? "Connecting wallet" : "Connect wallet"}>
        <DrawnIcon name="icon-wallet" />
        <span className="wallet-text">
          <span>{w.connecting ? "Connecting…" : "Connect wallet"}</span>
          <small>Sepolia</small>
        </span>
      </button>
      {open && (
        <div className={`menu panel slim pop-in ${touch && w.wallets.length === 0 ? "no-wallet" : ""}`} role="menu">
          {guestEntryOpen(gate) && (
            <button
              className="menu-item guest-item"
              onClick={() => {
                setOpen(false);
                void startGuest();
              }}
            >
              Play as guest
            </button>
          )}
          {guestEntryOpen(gate) && !(touch && w.wallets.length === 0) && (
            <p className="small muted menu-why">
              <span>{CHOICE_GUEST}</span> <span>{CHOICE_WALLET}</span>
            </p>
          )}
          {w.wallets.length === 0 && (
            <p className="muted no-wallet-line">{noWalletWords({ phone: touch, host: window.location.host, guest: guestEntryOpen(gate) })}</p>
          )}
          {w.wallets.map((wallet) => (
            <button
              key={wallet.info.uuid}
              className="menu-item"
              onClick={() => {
                setOpen(false);
                void connect(wallet);
              }}
            >
              {wallet.info.icon && <img src={wallet.info.icon} alt="" width={20} height={20} />}
              {wallet.info.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Wallet messages float over the scene (they never push it down). */
function WalletNotices() {
  const w = useStore(walletStore);
  const g = useStore(guestStore);
  const { pathname } = useLocation();
  const guest = isGuest(w);
  useEffect(() => {
    if (w.error) playError();
  }, [w.error]);
  const items = [];
  if (w.error)
    items.push(
      <div key="err" className="notice error toast" role="alert">
        {w.error}{" "}
        <button className="link" onClick={() => walletStore.set((s) => ({ ...s, error: undefined }))}>
          Dismiss
        </button>
      </div>,
    );
  if (w.account && !isSepolia(w))
    items.push(
      <div key="net" className="notice toast">
        Your wallet is on chain {w.chainId}. <NetworkBadge />
      </div>,
    );
  // guest play: the gas line where the screen itself does not show it (the village and the Nest do), and the one
  // sentence when it is closed
  if (guestBusy(g.phase) && pathname !== "/" && pathname !== "/nest")
    items.push(<GuestWaiting key="guest" />);
  if (g.phase === "closed") items.push(<GuestClosed key="guest-closed" />);
  if (w.account && isSepolia(w) && w.balance === 0n && !guest)
    items.push(
      <div key="eth" className="notice toast">
        You need Sepolia ETH to send transactions.{" "}
        <a href={FAUCET_URL} target="_blank" rel="noreferrer">
          Get some from the Sepolia faucet
        </a>
        .
      </div>,
    );
  return items.length ? <div className="toasts">{items}</div> : null;
}
