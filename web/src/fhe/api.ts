// FHE operations used by every screen. All errors come out typed (see errors.ts).
import type { Eip1193Provider } from "ethers";
import { SEPOLIA_CHAIN_ID } from "../config";
import { describeError, withTimeout } from "../lib/time";
import { FheError, toFheError } from "./errors";
import { getReadOnlySdk, getWalletSdk, withEncryptSdk } from "./sdk";
import { withDecryptRetry, type RetryOptions, type RetryResult } from "./retry";

export type Hex = `0x${string}`;
export type EncryptType = "ebool" | "euint8" | "euint16" | "euint32" | "euint64";
export type ClearValue = bigint | boolean | string;

export type EncryptedInputs = { handles: Hex[]; inputProof: Hex };

/**
 * Encrypts values under one input proof, bound to (contract, user).
 * Without `ethereum` the read-only SDK is used (no wallet needed: the user address is only bound into the proof).
 */
export async function encryptValues(params: {
  values: { type: EncryptType; value: bigint | number | boolean }[];
  contractAddress: Hex;
  userAddress: Hex;
  ethereum?: Eip1193Provider;
}): Promise<EncryptedInputs> {
  try {
    const res = await withEncryptSdk((sdk) =>
      sdk.encrypt({
        values: params.values.map((v) => ({
          type: v.type,
          value: v.type === "ebool" ? Boolean(v.value) : BigInt(v.value as bigint | number),
        })) as never,
        contractAddress: params.contractAddress,
        userAddress: params.userAddress,
      }),
    );
    return { handles: [...res.encryptedValues] as Hex[], inputProof: res.inputProof as Hex };
  } catch (err) {
    throw toFheError(err, "Encryption failed");
  }
}

export type PublicDecryption = {
  clearValues: Record<string, ClearValue>;
  abiEncodedClearValues: Hex;
  /** KMS signatures: pass to the contract (e.g. `settle`) together with the clear values. */
  decryptionProof: Hex;
};

/** Aborting `signal` ends the request (and its polling) when its answer is no longer needed. */
type RequestOptions = { signal?: AbortSignal };

/** Public decryption with proof (single attempt; wrap in withDecryptRetry right after a receipt). */
export async function decryptPublic(handles: Hex[], opts: RequestOptions = {}): Promise<PublicDecryption> {
  const sdk = await getReadOnlySdk();
  const res = await sdk.decryption.decryptPublicValues(handles, opts);
  return {
    clearValues: res.clearValues as Record<string, ClearValue>,
    abiEncodedClearValues: res.abiEncodedClearValues as Hex,
    decryptionProof: res.decryptionProof as Hex,
  };
}

/** Public decryption for display (no proof; values already seen are served from the SDK cache). */
export async function decryptPublicClear(handles: Hex[], opts: RequestOptions = {}): Promise<Record<string, ClearValue>> {
  const sdk = await getReadOnlySdk();
  return (await sdk.decryption.decryptPublicValues(handles, { ...opts, proof: false })) as Record<string, ClearValue>;
}

/** A wallet answers "which account, which network" without a window; one that takes this long is not answering at all. */
const WALLET_ANSWER_MS = 10_000;

/**
 * The wallet's SDK with the account and network the wallet reports NOW. The SDK follows wallet events on its own, but
 * a lock, an account switch or a `disconnect` event (Phantom sends one when it loses its node) leaves it without an
 * account until the page is reloaded; asking the wallet costs nothing and opens no window.
 */
async function walletSdk(ethereum: Eip1193Provider, account?: Hex) {
  const sdk = await getWalletSdk(ethereum);
  let now: { address: string; chainId: number } | undefined;
  try {
    now = await withTimeout(Promise.resolve(sdk.signer?.refreshWalletAccount?.()), WALLET_ANSWER_MS, "Wallet");
  } catch (err) {
    throw new FheError("wallet", "Your wallet does not answer this page. Open it, or reload the page.", { cause: err });
  }
  if (!now) throw new FheError("no-wallet", "Your wallet is locked or no longer connected to this page. Open it and unlock it.");
  if (account && now.address.toLowerCase() !== account.toLowerCase())
    throw new FheError("no-wallet", "Your wallet is on another account now. Switch back to the account that owns this creature.");
  if (now.chainId !== SEPOLIA_CHAIN_ID) throw new FheError("wallet", "Your wallet is not on Sepolia.");
  return sdk;
}

/**
 * User decryption of values the connected account is allowed to read. The first call per account asks the wallet for
 * one gasless permit signature (EIP-712); the permit is kept in IndexedDB and reused afterwards.
 */
export async function decryptPrivate(ethereum: Eip1193Provider, items: { handle: Hex; contractAddress: Hex }[], opts: RequestOptions & { account?: Hex } = {}) {
  const sdk = await walletSdk(ethereum, opts.account);
  const res = await sdk.decryption.decryptValues(
    items.map((i) => ({ encryptedValue: i.handle, contractAddress: i.contractAddress })),
    { signal: opts.signal },
  );
  return res as Record<string, ClearValue>;
}

/** Asks for the decryption permit up front (one signature), e.g. while a transaction confirms. */
export async function grantPermit(ethereum: Eip1193Provider, contracts: Hex[], account?: Hex): Promise<void> {
  try {
    const sdk = await walletSdk(ethereum, account);
    if (await sdk.permits.hasPermit(contracts)) return;
    await sdk.permits.grantPermit(contracts);
  } catch (err) {
    throw toFheError(err, "Permit");
  }
}

/** Does this browser hold a valid permit for the wallet's account? No window. Throws when that cannot be told. */
export async function checkPermit(ethereum: Eip1193Provider, contracts: Hex[], account?: Hex): Promise<boolean> {
  return (await walletSdk(ethereum, account)).permits.hasPermit(contracts);
}

/**
 * Wipes this browser's decryption permits and transport key pair of the connected account (the player pressed
 * Disconnect). Must run while the wallet still answers with that account. Never throws.
 */
export async function clearPermits(ethereum: Eip1193Provider): Promise<void> {
  try {
    const sdk = await walletSdk(ethereum);
    await sdk.permits.clear();
  } catch (err) {
    console.warn("[fhe] clearing the permit failed:", describeError(err));
  }
}

/** Case-insensitive lookup of a handle in a clear-values record. */
export function pickClear(record: Record<string, ClearValue>, handle: string): ClearValue | undefined {
  const key = Object.keys(record).find((k) => k.toLowerCase() === handle.toLowerCase());
  return key === undefined ? undefined : record[key];
}

export { onSignatureAsked } from "./walletWatch";
export { withDecryptRetry };
export type { RetryOptions, RetryResult };
