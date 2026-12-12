// Guest play, the pure parts: reading the gas endpoint (`/api/drip`), the start flow (gate -> key -> gas -> funded)
// and the words a guest reads where a real wallet would be asked to confirm. The glue to the app is wallet/guest.ts.
import type { ActionPhase } from "../tx/status";

export const DRIP_URL = "/api/drip";
export const GUEST_CLOSED_TEXT = "Guest play is closed right now. Connect a wallet to play.";
export const GUEST_FUNDING_TEXT = "Playing as a guest: no wallet needed. Getting a little test ETH…";

export type Gate = { open: boolean; reason: string };
export type Drip = { ok: true; tx: string; amount: string } | { ok: false; reason: string };
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

async function readJson(res: Response): Promise<Record<string, unknown> | null> {
  if (!(res.headers.get("Content-Type") ?? "").includes("json")) return null;
  try {
    const body = (await res.json()) as unknown;
    return body && typeof body === "object" ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const withTimeout = (ms: number) => (typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? AbortSignal.timeout(ms) : undefined);

/** Is guest play open? Anything but a clear JSON "open: true" (no function, an HTML page, an error) is closed. */
export async function readGate(fetchFn: Fetch = (u, i) => fetch(u, i), timeoutMs = 8_000): Promise<Gate> {
  try {
    const res = await fetchFn(DRIP_URL, { method: "GET", cache: "no-store", signal: withTimeout(timeoutMs) });
    const body = res.ok ? await readJson(res) : null;
    if (body && body.open === true) return { open: true, reason: typeof body.reason === "string" ? body.reason : "ok" };
    return { open: false, reason: body && typeof body.reason === "string" ? body.reason : "unavailable" };
  } catch {
    return { open: false, reason: "unavailable" };
  }
}

/** Gaps before the gate is read again after an "unavailable" answer (a few tries, growing gaps, then it stays). */
export const GATE_RETRY_MS = [3_000, 8_000, 20_000] as const;

/**
 * When to read the gate again after `gate` (the `attempt`-th retry, from 0): only "unavailable" (no answer, or the
 * endpoint could not reach the chain) is network trouble worth another read; a real "closed" answer stays.
 */
export function gateRetryDelay(gate: Gate, attempt: number): number | null {
  if (gate.open || gate.reason !== "unavailable") return null;
  return GATE_RETRY_MS[attempt] ?? null;
}

/** Asks the endpoint to send test gas to `address` (the only thing sent). */
export async function askDrip(address: string, fetchFn: Fetch = (u, i) => fetch(u, i), timeoutMs = 45_000): Promise<Drip> {
  try {
    const res = await fetchFn(DRIP_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ address }),
      cache: "no-store",
      signal: withTimeout(timeoutMs),
    });
    const body = await readJson(res);
    if (res.ok && body?.ok === true && typeof body.tx === "string") return { ok: true, tx: body.tx, amount: String(body.amount ?? "") };
    return { ok: false, reason: body && typeof body.reason === "string" ? body.reason : "unavailable" };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}

export type GuestPhase = "idle" | "checking" | "funding" | "ready" | "closed";

export type GuestStartDeps = {
  /** The guest already stored in this browser (a returning guest), else null. */
  existing: string | null;
  gate: () => Promise<Gate>;
  /** Creates or loads the key and connects the guest; returns its address. */
  connect: () => Promise<string>;
  balance: (address: string) => Promise<bigint>;
  drip: (address: string) => Promise<Drip>;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  onPhase: (p: GuestPhase) => void;
  fundTimeoutMs: number;
  pollMs: number;
  /** A balance that pays for a game transaction: below it a guest asks for gas. */
  minBalance: bigint;
};

/** The endpoint's answers for an address that already holds ETH or already got its drip. */
const FUNDED_OR_INELIGIBLE = ["already dripped", "address not fresh"];

/**
 * Starts (or resumes) guest play. A returning guest with gas goes straight on; otherwise the endpoint must be open:
 * the key is made and connected, gas is asked for and the balance is watched until it arrives.
 */
export async function runGuestStart(d: GuestStartDeps): Promise<"ready" | "closed"> {
  const end = (p: "ready" | "closed") => {
    d.onPhase(p);
    return p;
  };
  d.onPhase("checking");
  try {
    if (d.existing && (await d.balance(d.existing)) >= d.minBalance) {
      await d.connect();
      return end("ready");
    }
    if (!(await d.gate()).open) return end("closed");
    const address = await d.connect();
    const before = await d.balance(address);
    if (before >= d.minBalance) return end("ready");
    d.onPhase("funding");
    const drip = await d.drip(address);
    if (!drip.ok) {
      // "funded or not eligible": go on only if what it holds pays for a transaction
      if (FUNDED_OR_INELIGIBLE.includes(drip.reason) && (await d.balance(address)) >= d.minBalance) return end("ready");
      return end("closed");
    }
    // the amount varies with the base fee: any increase counts as arrived
    const t0 = d.now();
    while (d.now() - t0 < d.fundTimeoutMs) {
      await d.sleep(d.pollMs);
      try {
        if ((await d.balance(address)) > before) return end("ready");
      } catch {
        /* a failed read: try again at the next poll */
      }
    }
    return end("closed");
  } catch {
    return end("closed");
  }
}

// ---- topping a low guest up (GuestGasV2) -------------------------------------------------------------------------

/** GuestGasV2's constants: a full drip is GAMES_GAS x base fee, clamped to [MIN_DRIP, MAX_DRIP]. */
export const GUEST_GAS = { GAMES_GAS: 450_000_000n, MIN_DRIP: 300_000_000_000_000n, MAX_DRIP: 5_000_000_000_000_000n } as const;
/** At most one top-up request per this long (and never a loop). */
export const TOP_UP_GAP_MS = 10 * 60_000;

/** A full drip at this base fee (what the contract tops a low address up to). */
export function dripAmount(baseFee: bigint): bigint {
  const raw = GUEST_GAS.GAMES_GAS * baseFee;
  return raw < GUEST_GAS.MIN_DRIP ? GUEST_GAS.MIN_DRIP : raw > GUEST_GAS.MAX_DRIP ? GUEST_GAS.MAX_DRIP : raw;
}

/** The contract's "low" rule: balance x 4 < a full drip (only then may it top the address up). */
export const isLow = (balance: bigint, baseFee: bigint) => balance * 4n < dripAmount(baseFee);

export type TopUpDeps = {
  balance: () => Promise<bigint>;
  gate: () => Promise<Gate>;
  drip: () => Promise<Drip>;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  /** When the last top-up was asked for in this page (null: never). */
  lastAskAt: number | null;
  onAsk: (at: number) => void;
  onPhase: (p: GuestPhase) => void;
  /** The balance rose (a funding: nodes that have not seen it yet are retried for a while). */
  onFunded: () => void;
  pollMs: number;
  timeoutMs: number;
};

/**
 * Before a guest's transaction that may cost up to `need`: when the guest is low (the contract's rule at `baseFee`) or
 * cannot pay `need`, asks the endpoint once (at most one request per TOP_UP_GAP_MS) and waits until the balance rises.
 * "enough": go on (also when the endpoint says the address has enough); "topped": the top-up arrived; "short": no
 * top-up and not enough for this transaction (the caller shows the closed sentence).
 */
export async function topUpIfLow(need: bigint, baseFee: bigint, d: TopUpDeps): Promise<"enough" | "topped" | "short"> {
  // a failed read cannot tell: go on (the transaction then pays or fails as it would without this check)
  let before: bigint;
  try {
    before = await d.balance();
  } catch {
    return "enough";
  }
  const pays = before >= need;
  if (!isLow(before, baseFee) && pays) return "enough";
  const fallback = pays ? "enough" : "short";
  if (d.lastAskAt !== null && d.now() - d.lastAskAt < TOP_UP_GAP_MS) return fallback;
  d.onAsk(d.now());
  if (!(await d.gate().catch(() => ({ open: false, reason: "unavailable" }))).open) return fallback;
  d.onPhase("funding");
  try {
    const r = await d.drip();
    if (!r.ok) return r.reason === "address has enough" ? "enough" : fallback;
    const t0 = d.now();
    while (d.now() - t0 < d.timeoutMs) {
      await d.sleep(d.pollMs);
      const b = await d.balance().catch(() => before);
      if (b > before) {
        d.onFunded();
        return "topped";
      }
    }
    return fallback;
  } finally {
    d.onPhase("idle");
  }
}

/** The difference between the two ways to play, said where a new player chooses (no nagging, said once there). */
export const CHOICE_GUEST = "Guest: no wallet windows; the key stays in this browser.";
export const CHOICE_WALLET = "Your wallet: the creature belongs to your wallet, and your wallet confirms each move.";

/** "Connect wallet" in a browser without any wallet: a desktop's sentence. */
export const NO_WALLET_DESKTOP =
  "No wallet found in this browser. On a phone, open this page in your wallet app's browser (MetaMask, Rabby, Coinbase Wallet).";

/**
 * The same on a phone (a browser like Chrome on Android has no wallet extension): where to open the site instead, and
 * the guest way when guest play is open (its button stands right beside the sentence). `host`: the site's own address.
 */
export function noWalletWords({ phone, host, guest }: { phone: boolean; host: string; guest: boolean }): string {
  if (!phone) return NO_WALLET_DESKTOP;
  return `No wallet app here. Open ${host} in your wallet app's own browser (MetaMask, Phantom)${guest ? ", or play as a guest" : ""}.`;
}

/** The one quiet line on narrow touch screens: the game is made for a desktop browser. */
export const DESKTOP_NOTE = "Best on a desktop browser. On a phone, play as a guest.";

/**
 * The words of the places that ask a real wallet to confirm. A real wallet reads today's text unchanged; a guest's
 * wallet signs at once in the browser, so it reads what is happening instead.
 */
export function walletWords(guest: boolean) {
  return {
    /** The steps strip's socket under "awaiting-signature". */
    stepSign: guest ? "Signing" : "Sign",
    /** The plain steps' label of "awaiting-signature". */
    phaseSign: guest ? "Signing" : "Awaiting signature",
    battleChecking: guest ? "Checking the transaction…" : "Checking the transaction, then opening your wallet…",
    battleConfirm: guest ? "Sending the battle…" : "Confirm the battle in your wallet…",
    arenaAwaiting: guest ? "Sending the battle…" : "Waiting for you to confirm the battle in your wallet…",
    permitBusy: guest ? "Signing the decrypt permit…" : "Sign the decrypt permit in your wallet (gasless)…",
    /** Under a step that the site's gas functions send for a wallet: settle, publish, revealDice (null for a guest). */
    sentForYou: guest ? null : "The game sends this Sepolia testnet transaction for you: no wallet window, unless that fails.",
    /** The same for several in a row from one click. */
    sentForYouEach: guest ? null : "The game sends these Sepolia testnet transactions for you, one after the other: no wallet window, unless that fails.",
    /**
     * The one line before a wallet window opens: what it is for and that it is a testnet transaction (null for a guest:
     * no window). `what`: "the battle", "the hatch", …
     */
    why: (what: string) => (guest ? null : `Your wallet opens to confirm ${what}: a Sepolia testnet transaction, paid in test ETH.`),
    reloadedBeforeSent: guest
      ? "The page was reloaded before the battle was sent. If it went out, it will appear on the Nest; otherwise start again."
      : "The page was reloaded before the battle was sent. If you still confirm it in the wallet, it will appear on the Nest; otherwise start again.",
    /** A battle on its way, as the Nest's banner names its phase. */
    inFlightPhase: (phase: ActionPhase) => (guest && phase === "awaiting-signature" ? "sending" : phase.replace("-", " ")),
  };
}
