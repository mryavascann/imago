import { useMemo, useState } from "react";
import { NavLink, Outlet } from "react-router";
import { formatEther } from "ethers";
import { skinCss, useUi } from "../art/ui";
import { FAUCET_URL, addressUrl } from "../config";
import { useStore } from "../lib/store";
import { connect, disconnect, isSepolia, switchToSepolia, walletStore } from "../wallet/wallet";
import { DrawnIcon, DrawnPart } from "./game/drawn";

/** The game's places, as drawn icon buttons. "Notes" opens the battle notes of the creature in play (from the Nest). */
const NAV = [
  ["/", "Nest", "icon-nav-nest"],
  ["/notes", "Notes", "icon-nav-notes"],
  ["/watch", "Watch", "icon-nav-watch"],
  ["/how-to-play", "How to play", "icon-nav-help"],
] as const;

/** The drawn skin (panels, buttons, pills, tooltip, header band) from ui.json, as one style element. */
function UiSkin() {
  const ui = useUi();
  const css = useMemo(() => (ui ? skinCss(ui) : ""), [ui]);
  return css ? <style data-testid="ui-skin">{css}</style> : null;
}

export function Layout() {
  return (
    <div className="shell skin">
      <UiSkin />
      <header className="header">
        <NavLink to="/" className="brand" aria-label="Imago: back to the Nest">
          Imago
        </NavLink>
        <nav className="nav" aria-label="Main">
          {NAV.map(([to, label, icon]) => (
            <NavLink key={to} to={to} end={to === "/"} className="icon-btn nav-btn" title={label}>
              <DrawnIcon name={icon} />
              <span className="nav-label">{label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="header-right">
          <WalletButton />
        </div>
      </header>
      <WalletNotices />
      <main className="main">
        <Outlet />
      </main>
      <footer className="footer">
        <p>This project is not audited, endorsed or operated by Zama. Use at your own risk.</p>
        <p className="muted">
          Sepolia testnet
          {import.meta.env.DEV && (
            <>
              {" "}
              · <NavLink to="/dev/pipeline">Pipeline check</NavLink> · <NavLink to="/dev/diagnostics">Diagnostics</NavLink> ·{" "}
              <NavLink to="/dev/arena">Arena playground</NavLink> · <NavLink to="/dev/tutorial">Tutorial playground</NavLink> · <NavLink to="/dev/art">Art</NavLink>
            </>
          )}
        </p>
        <p className="muted small">
          Fonts: Lilita One and Fredoka, SIL Open Font License 1.1 (<a href="/licenses/lilita-one-OFL.txt">Lilita One</a>,{" "}
          <a href="/licenses/fredoka-OFL.txt">Fredoka</a>).
        </p>
      </footer>
    </div>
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

export function WalletButton() {
  const w = useStore(walletStore);
  const [open, setOpen] = useState(false);

  if (w.account) {
    return (
      <div className="wallet">
        <button className="wallet-btn" onClick={() => setOpen((o) => !o)} aria-expanded={open} title={w.account}>
          <DrawnIcon name="icon-wallet" />
          <span className="wallet-text">
            <span className="mono">{short(w.account)}</span>
            <small>{isSepolia(w) ? "Sepolia" : "Wrong network"}</small>
          </span>
        </button>
        {open && (
          <div className="menu panel slim" role="menu">
            <p className="small">
              <a href={addressUrl(w.account)} target="_blank" rel="noreferrer" className="mono">
                {short(w.account)}
              </a>{" "}
              · {w.balance === undefined ? "…" : `${Number(formatEther(w.balance)).toFixed(4)} ETH`} · <NetworkBadge />
            </p>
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
    <div className="wallet">
      <button className="wallet-btn" onClick={() => setOpen((o) => !o)} disabled={w.connecting} aria-expanded={open}>
        <DrawnIcon name="icon-wallet" />
        <span className="wallet-text">
          <span>{w.connecting ? "Connecting…" : "Connect wallet"}</span>
          <small>Sepolia</small>
        </span>
      </button>
      {open && (
        <div className="menu panel slim" role="menu">
          {w.wallets.length === 0 && <p className="muted">No browser wallet found. Install MetaMask or Rabby.</p>}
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

function WalletNotices() {
  const w = useStore(walletStore);
  return (
    <>
      {w.error && (
        <div className="notice error" role="alert">
          {w.error}{" "}
          <button className="link" onClick={() => walletStore.set((s) => ({ ...s, error: undefined }))}>
            Dismiss
          </button>
        </div>
      )}
      {w.account && !isSepolia(w) && (
        <div className="notice">
          Your wallet is on chain {w.chainId}. <NetworkBadge />
        </div>
      )}
      {w.account && isSepolia(w) && w.balance === 0n && (
        <div className="notice">
          You need Sepolia ETH to send transactions.{" "}
          <a href={FAUCET_URL} target="_blank" rel="noreferrer">
            Get some from the Sepolia faucet
          </a>
          .
        </div>
      )}
    </>
  );
}
