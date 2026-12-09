import { useState } from "react";
import { NavLink, Outlet } from "react-router";
import { formatEther } from "ethers";
import { FAUCET_URL, addressUrl } from "../config";
import { useStore } from "../lib/store";
import { connect, disconnect, isSepolia, switchToSepolia, walletStore } from "../wallet/wallet";

const NAV = [
  ["/", "Nest"],
  ["/watch", "Watch"],
  ["/how-to-play", "How to play"],
] as const;

export function Layout() {
  return (
    <div className="shell">
      <header className="header">
        <NavLink to="/" className="brand">
          Imago
        </NavLink>
        <nav className="nav">
          {NAV.map(([to, label]) => (
            <NavLink key={to} to={to} end={to === "/"}>
              {label}
            </NavLink>
          ))}
        </nav>
        <div className="header-right">
          <NetworkBadge />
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
          Sepolia testnet · <NavLink to="/dev/pipeline">Pipeline check</NavLink> · <NavLink to="/dev/diagnostics">Diagnostics</NavLink>
          {import.meta.env.DEV && (
            <>
              {" "}
              · <NavLink to="/dev/arena">Arena playground</NavLink> · <NavLink to="/dev/tutorial">Tutorial playground</NavLink> ·{" "}
              <NavLink to="/dev/art">Art</NavLink>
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
      Wrong network · Switch to Sepolia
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
        <a href={addressUrl(w.account)} target="_blank" rel="noreferrer" className="mono" title={w.account}>
          {short(w.account)}
        </a>
        <span className="muted">{w.balance === undefined ? "…" : `${Number(formatEther(w.balance)).toFixed(4)} ETH`}</span>
        <button className="link" onClick={() => void disconnect()}>
          Disconnect
        </button>
      </div>
    );
  }
  return (
    <div className="wallet">
      <button onClick={() => setOpen((o) => !o)} disabled={w.connecting}>
        {w.connecting ? "Connecting…" : "Connect wallet"}
      </button>
      {open && (
        <div className="menu" role="menu">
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
