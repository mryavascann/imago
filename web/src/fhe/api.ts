// FHE operations used by every screen. All errors come out typed (see errors.ts).
import type { Eip1193Provider } from "ethers";
import { describeError } from "../lib/time";
import { toFheError } from "./errors";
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

/** Public decryption with proof (single attempt; wrap in withDecryptRetry right after a receipt). */
export async function decryptPublic(handles: Hex[]): Promise<PublicDecryption> {
  const sdk = await getReadOnlySdk();
  const res = await sdk.decryption.decryptPublicValues(handles);
  return {
    clearValues: res.clearValues as Record<string, ClearValue>,
    abiEncodedClearValues: res.abiEncodedClearValues as Hex,
    decryptionProof: res.decryptionProof as Hex,
  };
}

/** Public decryption for display (no proof; values already seen are served from the SDK cache). */
export async function decryptPublicClear(handles: Hex[]): Promise<Record<string, ClearValue>> {
  const sdk = await getReadOnlySdk();
  return (await sdk.decryption.decryptPublicValues(handles, { proof: false })) as Record<string, ClearValue>;
}

/**
 * User decryption of values the connected account is allowed to read. The first call per account asks the wallet for
 * one gasless permit signature (EIP-712); the permit is kept in IndexedDB and reused afterwards.
 */
export async function decryptPrivate(ethereum: Eip1193Provider, items: { handle: Hex; contractAddress: Hex }[]) {
  const sdk = await getWalletSdk(ethereum);
  const res = await sdk.decryption.decryptValues(items.map((i) => ({ encryptedValue: i.handle, contractAddress: i.contractAddress })));
  return res as Record<string, ClearValue>;
}

/** Asks for the decryption permit up front (one signature), e.g. while a transaction confirms. */
export async function grantPermit(ethereum: Eip1193Provider, contracts: Hex[]): Promise<void> {
  try {
    const sdk = await getWalletSdk(ethereum);
    if (await sdk.permits.hasPermit(contracts)) return;
    await sdk.permits.grantPermit(contracts);
  } catch (err) {
    throw toFheError(err, "Permit");
  }
}

export async function hasPermit(ethereum: Eip1193Provider, contracts: Hex[]): Promise<boolean> {
  try {
    const sdk = await getWalletSdk(ethereum);
    return await sdk.permits.hasPermit(contracts);
  } catch (err) {
    console.warn("[fhe] hasPermit failed:", describeError(err));
    return false;
  }
}

/**
 * Wipes this browser's decryption permits and transport key pair of the connected account (the player pressed
 * Disconnect). Must run while the wallet still answers with that account. Never throws.
 */
export async function clearPermits(ethereum: Eip1193Provider): Promise<void> {
  try {
    const sdk = await getWalletSdk(ethereum);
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

export { withDecryptRetry };
export type { RetryOptions, RetryResult };
