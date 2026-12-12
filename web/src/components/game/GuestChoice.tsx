// The first-game choice for a visitor with no wallet connected, while guest play is open: the primary button starts
// as a guest (a key made in this browser, test gas from the game, no wallet window); "Connect wallet" stays beside it.
// While the guest's gas is on its way, a drawn line says so. One line under the two says the trade-off (no wallet
// windows and a key in this browser, or the creature in your wallet and a confirmation for each move).
import { useStore } from "../../lib/store";
import { CHOICE_GUEST, CHOICE_WALLET, GUEST_CLOSED_TEXT, GUEST_FUNDING_TEXT } from "../../wallet/guestFlow";
import { dismissGuestClosed, guestStore, startGuest } from "../../wallet/guest";
import { ConnectButton } from "./ConnectButton";
import { Waiting } from "./bits";

export function GuestChoice({
  label,
  primaryClass,
  onReady,
  onConnect,
  eager = false,
}: {
  label: string;
  primaryClass: string;
  onReady: () => void;
  onConnect?: () => void;
  /** Go on at once while the guest's test ETH is still arriving (the next screen waits for it where it must). */
  eager?: boolean;
}) {
  const asGuest = async () => {
    const started = startGuest();
    if (eager) return onReady();
    if ((await started) === "ready") onReady();
  };
  return (
    <span className="guest-choice">
      <button className={primaryClass} onClick={asGuest}>
        {label}
      </button>
      <ConnectButton label="Connect wallet" className="guest-alt" onChoose={onConnect} onGuest={() => void asGuest()} />
      <span className="guest-choice-why small muted" data-testid="guest-choice-why">
        <span>{CHOICE_GUEST}</span> <span>{CHOICE_WALLET}</span>
      </span>
    </span>
  );
}

/** The drawn line while the guest wallet is made and its test gas arrives. */
export function GuestWaiting() {
  const g = useStore(guestStore);
  return (
    <div className="guest-wait panel slim pop-in" data-testid="guest-wait">
      <Waiting text={g.phase === "funding" ? GUEST_FUNDING_TEXT : "Getting your guest wallet ready…"} />
    </div>
  );
}

/** The one plain sentence when guest play is closed (after a guest start that got no gas). */
export function GuestClosed() {
  return (
    <p className="guest-closed panel slim pop-in" role="status">
      {GUEST_CLOSED_TEXT}{" "}
      <button className="link" onClick={dismissGuestClosed}>
        OK
      </button>
    </p>
  );
}
