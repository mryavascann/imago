// Turns any failure (contract revert, wallet, RPC, relayer) into one actionable message for the screen.
import type { Interface } from "ethers";
import { classifyError } from "../fhe/errors";
import { describeError } from "../lib/time";
import { gameInterface } from "./chain";
import { GameError } from "./gameError";

/** What the screen offers next to the message. */
export type ErrorAction = "retry" | "switch-network" | "get-eth" | "rematch" | "reload" | "connect";

/** `final`: the answer will not change (an id that does not exist), so the screen offers no retry and no detail. */
export type Explained = { message: string; actions: ErrorAction[]; code?: string; final?: boolean };

/** Revert data of a contract call, in whatever shape the provider or wallet reports it. */
function revertData(err: unknown): string | null {
  let e = err as Record<string, unknown> | undefined;
  for (let i = 0; e && i < 6; i++) {
    for (const v of [e.data, (e.info as { error?: { data?: unknown } })?.error?.data, (e.error as { data?: unknown })?.data]) {
      if (typeof v === "string" && /^0x[0-9a-fA-F]{8}/.test(v)) return v;
      if (v && typeof v === "object" && typeof (v as { data?: unknown }).data === "string") return (v as { data: string }).data;
    }
    e = (e.cause ?? e.error) as Record<string, unknown> | undefined;
  }
  const m = /(0x[0-9a-fA-F]{8,})/.exec(describeError(err));
  return m ? m[1]! : null;
}

/** Name of a custom error of `iface` (another contract than the game), if the failure is one. */
export function contractErrorName(err: unknown, iface: Interface): string | null {
  const data = revertData(err);
  if (!data) return null;
  try {
    return iface.parseError(data)?.name ?? null;
  } catch {
    return null;
  }
}

/** Name of the game contract's custom error, if the failure is one. */
export function gameErrorName(err: unknown): string | null {
  if (err instanceof GameError) return err.code;
  const data = revertData(err);
  if (!data) return null;
  try {
    return gameInterface.parseError(data)?.name ?? null;
  } catch {
    return null;
  }
}

export { GameError };

const GAME_MESSAGES: Record<string, Explained> = {
  NoRivals: { message: "No rival is waiting in the pool right now. Waiting for rivals: try again in a little while.", actions: ["retry"] },
  NoOpponent: { message: "Your pre-selected rival has left the pool. Pick a new rival (no battle is lost).", actions: ["rematch"] },
  OpponentStillAvailable: { message: "Your rival is still in the pool; no new rival is needed.", actions: ["reload"] },
  CareerOver: { message: "This creature's career is over: settle its last battle to retire it.", actions: ["reload"] },
  GateClosed: { message: "The evolution gate is closed for this battle.", actions: ["reload"] },
  BadGuess: { message: "Each guess must be one of the four options (in battle 6 of a first game both end-of-life guesses are needed).", actions: [] },
  NotOwner: { message: "This creature belongs to another wallet. Switch to the owner's account.", actions: ["connect"] },
  SeedsDoNotChallenge: { message: "Seed creatures only defend; they never challenge.", actions: [] },
  AlreadySettled: { message: "This battle is already settled on-chain.", actions: ["reload"] },
  NotRetirable: { message: "This creature cannot retire yet: its career is still running.", actions: ["reload"] },
  NotBothRetired: { message: "The dice open only when both creatures of the battle are retired.", actions: ["reload"] },
  DiceAlreadyRevealed: { message: "The dice of this battle are already public.", actions: ["reload"] },
  UnknownCreature: { message: "There is no creature with this number.", actions: [], final: true },
  UnknownBattle: { message: "There is no battle with this number.", actions: [], final: true },
  ModeNotOpen: { message: "This game mode is not open yet.", actions: [] },
  AlreadyPopped: { message: "This creature was already popped.", actions: ["reload"] },
  SetupValid: { message: "This seed's setup is valid: it cannot be popped.", actions: [] },
  NotASeed: { message: "Only seed creatures can be popped this way.", actions: [] },
  InvalidSetup: { message: "This setup is not valid: spread exactly 16 points, at most 8 per stat, and pick a focus.", actions: [] },
  FirstGameUsed: { message: "This wallet has already started its first game. Start a free-play career instead.", actions: ["reload"] },
  NothingToPublish: { message: "One of these rivals was never fought, so it has nothing to publish.", actions: [] },
  NotRetired: { message: "Values open only once the creature has retired.", actions: ["reload"] },
  SeedReserved: { message: "This rival is reserved for a first game and retires with its player.", actions: [] },
  BadSeedKind: { message: "Unknown seed kind.", actions: [] },
  WrongNetwork: { message: "Your wallet is not on Sepolia.", actions: ["switch-network"] },
  NoWallet: { message: "Connect a wallet to do this.", actions: ["connect"] },
};

export function explainError(err: unknown): Explained {
  const name = gameErrorName(err);
  if (name && GAME_MESSAGES[name]) return { ...GAME_MESSAGES[name]!, code: name };
  if (err instanceof GameError) return { message: err.message, actions: ["retry"], code: err.code };
  const text = describeError(err);
  const kind = classifyError(err);
  if (kind === "rejected") return { message: "You rejected the request in the wallet. Nothing was sent.", actions: ["retry"] };
  if (kind === "wallet" && /not on Sepolia/.test(text)) return { ...GAME_MESSAGES.WrongNetwork!, code: "WrongNetwork" };
  if (kind === "wallet") return { message: "Your wallet could not sign this request. Answer anything still open in it, then try again.", actions: ["retry"] };
  if (/insufficient funds|exceeds balance|gas required exceeds/i.test(text))
    return { message: "Not enough Sepolia ETH to pay for the transaction.", actions: ["get-eth", "retry"] };
  if (/chain ?id|wrong network|does not match the target chain/i.test(text)) return { message: "Your wallet is on the wrong network.", actions: ["switch-network"] };
  if (kind === "timeout") return { message: `${text} The network is slow right now.`, actions: ["retry"] };
  if (kind === "not-entitled") return { message: `The relayer says this value is not decryptable yet (${text}).`, actions: ["retry"] };
  if (kind === "transient") return { message: `Network trouble: ${text}`, actions: ["retry"] };
  // an RPC error the provider library could not classify (a node's own refusal, e.g. history it has pruned)
  if (/could not coalesce|UNKNOWN_ERROR|pruned history/i.test(text)) return { message: "A Sepolia node could not answer this request. Try again in a moment.", actions: ["retry"] };
  return { message: text, actions: ["retry"] };
}
