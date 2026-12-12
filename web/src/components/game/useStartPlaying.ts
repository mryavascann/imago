// "Start your first game" from anywhere (How to play, ...): straight into the Nest's first-game flow, as the village's
// button does. A visitor without a wallet starts as a guest when guest play is open (its test ETH arrives while the
// story plays); a player whose first game is over is led to the Nest to hatch an egg.
import { useNavigate } from "react-router";
import { nestCtaLabel } from "../../game/model/village";
import { useFirstGameOpen } from "../../game/useMine";
import { guestEntryOpen, startGuest, useGuestGate } from "../../wallet/guest";
import { useWalletReady } from "./bits";

export function useStartPlaying(): { label: string; start: () => void } {
  const navigate = useNavigate();
  const { wallet } = useWalletReady();
  const firstOpen = useFirstGameOpen(wallet?.account);
  const gate = useGuestGate();
  const first = firstOpen.data !== false;
  return {
    label: nestCtaLabel(first),
    start: () => {
      if (!first) return void navigate("/nest", { viewTransition: true });
      if (!wallet && guestEntryOpen(gate)) void startGuest();
      void navigate("/nest", { state: { startFirstGame: true }, viewTransition: true });
    },
  };
}
