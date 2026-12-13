// Injected wallets (EIP-1193) found through EIP-6963 discovery. MetaMask and Rabby are the targets; any compliant
// wallet works. Reads (balance) go through the public RPC, never through the wallet.
// The guest wallet (guestWallet.ts: a key kept in this browser) is one more EIP-1193 provider, connected through the
// same path; it is not in the discovered list, so the "Connect wallet" choices stay as they are.
import { getAddress, type Eip1193Provider } from "ethers";
import { RPC_URLS, EXPLORER_URL, SEPOLIA_CHAIN_ID, SEPOLIA_CHAIN_ID_HEX } from "../config";
import { noteAccountFunded, withRead } from "../chain/rpc";
import { createStore } from "../lib/store";
import { describeError } from "../lib/time";
import { createGuestProvider, hasGuestKey } from "./guestWallet";
import { clearPermits } from "../fhe/api";

export type Hex = `0x${string}`;

export type EventfulProvider = Eip1193Provider & {
  on?: (event: string, listener: (...args: never[]) => void) => void;
  removeListener?: (event: string, listener: (...args: never[]) => void) => void;
};

export type WalletInfo = { uuid: string; name: string; icon: string; rdns: string };
export type DetectedWallet = { info: WalletInfo; provider: EventfulProvider };

export type WalletState = {
  wallets: DetectedWallet[];
  selected?: DetectedWallet;
  account?: Hex;
  chainId?: number;
  connecting: boolean;
  error?: string;
  balance?: bigint;
};

export const walletStore = createStore<WalletState>({ wallets: [], connecting: false });

const REMEMBER_KEY = "imago:wallet";
const LEGACY_RDNS = "legacy.injected";

export const isSepolia = (s: Pick<WalletState, "chainId">) => s.chainId === SEPOLIA_CHAIN_ID;

/** The guest wallet's id in the wallet layer (remembered like any wallet's rdns). */
export const GUEST_RDNS = "imago.guest";
export const isGuest = (s: Pick<WalletState, "selected"> = walletStore.get()) => s.selected?.info.rdns === GUEST_RDNS;

/** The guest is connected, or is the remembered wallet still reconnecting after a reload. */
export const playingAsGuest = () =>
  isGuest() || (!walletStore.get().selected && typeof localStorage !== "undefined" && localStorage.getItem(REMEMBER_KEY) === GUEST_RDNS);

/** This browser remembers a wallet (guest or browser wallet) that is not connected yet: the silent reconnect may still bring it. */
export const walletRemembered = () => !walletStore.get().selected && typeof localStorage !== "undefined" && !!localStorage.getItem(REMEMBER_KEY);

let guest: DetectedWallet | null = null;
/** The guest wallet (its key is created on first use and kept in this browser). */
export function guestWallet(): DetectedWallet {
  if (!guest)
    guest = {
      info: { uuid: GUEST_RDNS, name: "Guest", icon: "", rdns: GUEST_RDNS },
      provider: createGuestProvider({ storage: localStorage, send: (method, params) => withRead((p) => p.send(method, params)) }),
    };
  return guest;
}

/** Connects the guest wallet (creating its key if needed); returns its address, or throws. */
export async function connectGuest(): Promise<Hex> {
  const w = guestWallet();
  if (walletStore.get().selected === w && walletStore.get().account) return walletStore.get().account!;
  await connect(w);
  const s = walletStore.get();
  if (s.selected !== w || !s.account) throw new Error(s.error ?? "The guest wallet did not connect.");
  return s.account;
}

/** Starts EIP-6963 discovery (idempotent). Falls back to window.ethereum when no wallet announces itself. */
let discovering = false;
export function startDiscovery() {
  if (discovering || typeof window === "undefined") return;
  discovering = true;
  // the guest was the last wallet: back at once, silently (its key is in this browser)
  if (localStorage.getItem(REMEMBER_KEY) === GUEST_RDNS && hasGuestKey()) {
    reconnectTried = true;
    void (async () => {
      try {
        const wallet = guestWallet();
        const { account, chainId } = await readState(wallet, "eth_accounts");
        if (!account || walletStore.get().selected) return;
        attach(wallet);
        walletStore.set((s) => ({ ...s, selected: wallet, account, chainId }));
        void refreshBalance();
      } catch (err) {
        console.warn("[wallet] guest reconnect failed:", describeError(err));
      }
    })();
  }
  window.addEventListener("eip6963:announceProvider", ((event: CustomEvent<DetectedWallet>) => {
    const { info, provider } = event.detail ?? ({} as DetectedWallet);
    if (!info?.uuid || !provider) return;
    walletStore.set((s) =>
      s.wallets.some((w) => w.info.uuid === info.uuid || w.provider === provider)
        ? s
        : { ...s, wallets: [...s.wallets.filter((w) => w.info.rdns !== LEGACY_RDNS), { info, provider }] },
    );
    maybeReconnect();
  }) as EventListener);
  window.dispatchEvent(new Event("eip6963:requestProvider"));
  setTimeout(() => {
    const legacy = (window as unknown as { ethereum?: EventfulProvider }).ethereum;
    if (legacy && walletStore.get().wallets.length === 0) {
      walletStore.set((s) => ({
        ...s,
        wallets: [{ info: { uuid: "legacy", name: "Browser wallet", icon: "", rdns: LEGACY_RDNS }, provider: legacy }],
      }));
      maybeReconnect();
    }
  }, 500);
}

let unsubscribe: (() => void) | null = null;

function attach(wallet: DetectedWallet) {
  unsubscribe?.();
  const p = wallet.provider;
  const onAccounts = (accounts: string[]) => {
    const account = accounts?.[0] ? (getAddress(accounts[0]) as Hex) : undefined;
    walletStore.set((s) => ({ ...s, account, balance: undefined }));
    if (!account) forget();
    else void refreshBalance();
  };
  const onChain = (chainId: string) => walletStore.set((s) => ({ ...s, chainId: Number(BigInt(chainId)) }));
  p.on?.("accountsChanged", onAccounts as never);
  p.on?.("chainChanged", onChain as never);
  unsubscribe = () => {
    p.removeListener?.("accountsChanged", onAccounts as never);
    p.removeListener?.("chainChanged", onChain as never);
  };
}

async function readState(wallet: DetectedWallet, method: "eth_requestAccounts" | "eth_accounts") {
  const accounts = (await wallet.provider.request({ method })) as string[];
  const chainId = (await wallet.provider.request({ method: "eth_chainId" })) as string;
  return { account: accounts?.[0] ? (getAddress(accounts[0]) as Hex) : undefined, chainId: Number(BigInt(chainId)) };
}

export async function connect(wallet: DetectedWallet) {
  walletStore.set((s) => ({ ...s, connecting: true, error: undefined }));
  try {
    const { account, chainId } = await readState(wallet, "eth_requestAccounts");
    if (!account) throw new Error("The wallet returned no account.");
    attach(wallet);
    localStorage.setItem(REMEMBER_KEY, wallet.info.rdns);
    walletStore.set((s) => ({ ...s, selected: wallet, account, chainId, connecting: false }));
    void refreshBalance();
  } catch (err) {
    const code = (err as { code?: number }).code;
    walletStore.set((s) => ({
      ...s,
      connecting: false,
      error: code === 4001 ? "Connection request rejected in the wallet." : describeError(err),
    }));
  }
}

let reconnectTried = false;
function maybeReconnect() {
  if (reconnectTried || walletStore.get().selected) return;
  const rdns = localStorage.getItem(REMEMBER_KEY);
  const wallet = rdns ? walletStore.get().wallets.find((w) => w.info.rdns === rdns) : undefined;
  if (!wallet) return;
  reconnectTried = true;
  void (async () => {
    try {
      const { account, chainId } = await readState(wallet, "eth_accounts");
      if (!account) return;
      attach(wallet);
      walletStore.set((s) => ({ ...s, selected: wallet, account, chainId }));
      void refreshBalance();
    } catch (err) {
      console.warn("[wallet] silent reconnect failed:", describeError(err));
    }
  })();
}

function forget() {
  unsubscribe?.();
  unsubscribe = null;
  localStorage.removeItem(REMEMBER_KEY);
  walletStore.set((s) => ({ ...s, selected: undefined, account: undefined, chainId: undefined, balance: undefined }));
}

/** How long Disconnect waits for the permit to be wiped before it revokes the wallet's permission anyway. */
const CLEAR_PERMIT_MS = 10_000;

/**
 * Forgets the wallet in this app, wipes this browser's decryption permit of a real wallet's account (while the wallet
 * still answers with it: before the permission goes), and asks the wallet to drop the permission where supported.
 * A guest keeps its permit with its key.
 */
export async function disconnect() {
  const s = walletStore.get();
  const p = s.selected?.provider;
  const guest = isGuest(s);
  forget();
  if (p && !guest) await Promise.race([clearPermits(p), new Promise((r) => setTimeout(r, CLEAR_PERMIT_MS))]);
  try {
    await p?.request({ method: "wallet_revokePermissions", params: [{ eth_accounts: {} }] });
  } catch {
    /* not supported by every wallet */
  }
}

export async function switchToSepolia() {
  const p = walletStore.get().selected?.provider;
  if (!p) return;
  walletStore.set((s) => ({ ...s, error: undefined }));
  try {
    await p.request({ method: "wallet_switchEthereumChain", params: [{ chainId: SEPOLIA_CHAIN_ID_HEX }] });
  } catch (err) {
    const code = (err as { code?: number; data?: { originalError?: { code?: number } } }).code;
    const nested = (err as { data?: { originalError?: { code?: number } } }).data?.originalError?.code;
    if (code === 4902 || nested === 4902) {
      try {
        await p.request({
          method: "wallet_addEthereumChain",
          params: [
            {
              chainId: SEPOLIA_CHAIN_ID_HEX,
              chainName: "Sepolia",
              nativeCurrency: { name: "Sepolia Ether", symbol: "ETH", decimals: 18 },
              rpcUrls: [...RPC_URLS],
              blockExplorerUrls: [EXPLORER_URL],
            },
          ],
        });
        return;
      } catch (addErr) {
        walletStore.set((s) => ({ ...s, error: describeError(addErr) }));
        return;
      }
    }
    walletStore.set((s) => ({ ...s, error: code === 4001 ? "Network switch rejected in the wallet." : describeError(err) }));
  }
}

export async function refreshBalance() {
  const account = walletStore.get().account;
  if (!account) return;
  try {
    const balance = await withRead((p) => p.getBalance(account));
    if (walletStore.get().account !== account) return;
    // just funded (0 -> positive): a node that has not seen the funding is retried for a while (chain/catchUp.ts)
    if (walletStore.get().balance === 0n && balance > 0n) noteAccountFunded();
    walletStore.set((s) => ({ ...s, balance }));
  } catch (err) {
    console.warn("[wallet] balance read failed:", describeError(err));
  }
}

export type ConnectedWallet = { ethereum: EventfulProvider; account: Hex; chainId: number };

/** The connected wallet, or null. */
export function connectedWallet(s: WalletState = walletStore.get()): ConnectedWallet | null {
  return s.selected && s.account && s.chainId !== undefined ? { ethereum: s.selected.provider, account: s.account, chainId: s.chainId } : null;
}
