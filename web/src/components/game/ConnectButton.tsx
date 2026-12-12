// A primary action that needs a wallet: without one, the button itself connects (one wallet found: at once; several:
// a short list above it). `onChoose` runs when a wallet is picked, so the screen can continue once it is connected
// (this button is usually replaced by then).
import { useState } from "react";
import { useStore } from "../../lib/store";
import { usePanelSound } from "../../sound";
import { connect, walletStore } from "../../wallet/wallet";
import { noWalletWords } from "../../wallet/guestFlow";
import { useTouchScreen } from "./touch";

const NO_WALLET_LIST = "No wallet found in this browser. On a phone, open this page in your wallet app's browser.";

/** `onGuest`: guest play is open here; a phone without a wallet offers it right beside the sentence. */
export function ConnectButton({ label, className = "", onChoose, onGuest }: { label: string; className?: string; onChoose?: () => void; onGuest?: () => void }) {
  const w = useStore(walletStore);
  const touch = useTouchScreen();
  const [choose, setChoose] = useState(false);
  usePanelSound(choose);
  const go = (i: number) => {
    const wallet = w.wallets[i];
    if (!wallet) return;
    setChoose(false);
    onChoose?.();
    void connect(wallet);
  };
  return (
    <span className="connect-start">
      <button className={className} disabled={w.connecting} onClick={() => (w.wallets.length === 1 ? go(0) : setChoose((c) => !c))} aria-expanded={choose}>
        {w.connecting ? "Connecting…" : label}
      </button>
      {choose && (
        <span className={`connect-list panel slim pop-in ${touch && w.wallets.length === 0 ? "no-wallet" : ""}`} role="menu">
          {w.wallets.length === 0 && touch ? (
            <>
              <span className="muted small">{noWalletWords({ phone: true, host: window.location.host, guest: !!onGuest })}</span>
              {onGuest && (
                <button
                  className="menu-item guest-item"
                  role="menuitem"
                  onClick={() => {
                    setChoose(false);
                    onGuest();
                  }}
                >
                  Play as guest
                </button>
              )}
            </>
          ) : w.wallets.length === 0 ? (
            <span className="muted small">{NO_WALLET_LIST}</span>
          ) : (
            w.wallets.map((wallet, i) => (
              <button key={wallet.info.uuid} className="menu-item" role="menuitem" onClick={() => go(i)}>
                {wallet.info.icon && <img src={wallet.info.icon} alt="" width={20} height={20} />}
                {wallet.info.name}
              </button>
            ))
          )}
        </span>
      )}
    </span>
  );
}
