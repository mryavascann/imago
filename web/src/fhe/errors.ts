// Typed outcomes for the FHE layer. Classification works on codes and messages only, so this module does not
// load the SDK (the SDK is loaded lazily, see sdk.ts).

export type FheErrorKind =
  /** The account (or the public) is not on the value's ACL: right after a receipt this is usually temporary. */
  | "not-entitled"
  /** The user declined a wallet prompt (signature or transaction). Never retried. */
  | "rejected"
  /** Gave up after the retry window. */
  | "timeout"
  /** Needs a connected wallet. */
  | "no-wallet"
  /** The wallet could not do what it was asked (sign, be on Sepolia): only the player can change that. Never retried. */
  | "wallet"
  /** Relayer / RPC / network trouble: worth retrying. */
  | "transient"
  | "unknown";

export class FheError extends Error {
  readonly kind: FheErrorKind;
  readonly attempts?: number;
  constructor(kind: FheErrorKind, message: string, options?: { cause?: unknown; attempts?: number }) {
    super(message, options?.cause === undefined ? undefined : { cause: options.cause });
    this.name = "FheError";
    this.kind = kind;
    this.attempts = options?.attempts;
  }
}

/** The value is not decryptable by this actor. For a value sealed by design this is the expected outcome. */
export class NotEntitledError extends FheError {
  constructor(message: string, options?: { cause?: unknown; attempts?: number }) {
    super("not-entitled", message, options);
    this.name = "NotEntitledError";
  }
}

export class DecryptTimeoutError extends FheError {
  constructor(message: string, options?: { cause?: unknown; attempts?: number }) {
    super("timeout", message, options);
    this.name = "DecryptTimeoutError";
  }
}

export class UserRejectedError extends FheError {
  constructor(message = "Request rejected in the wallet.", options?: { cause?: unknown }) {
    super("rejected", message, options);
    this.name = "UserRejectedError";
  }
}

function texts(err: unknown): { codes: string[]; text: string } {
  const codes: string[] = [];
  const msgs: string[] = [];
  let e = err as { code?: unknown; name?: string; message?: string; shortMessage?: string; cause?: unknown; info?: { error?: { code?: unknown } } } | undefined;
  for (let i = 0; e && i < 5; i++) {
    if (e.code !== undefined) codes.push(String(e.code));
    if (e.info?.error?.code !== undefined) codes.push(String(e.info.error.code));
    if (e.name) msgs.push(e.name);
    msgs.push(e.shortMessage ?? e.message ?? String(e));
    e = e.cause as typeof e;
  }
  return { codes, text: msgs.join(" | ") };
}

const NOT_ENTITLED_RE = /not.?entitled|not allowed for public decryption|not authorized|not allowed to (user )?decrypt/i;
const REJECTED_RE = /user rejected|user denied|rejected the request|ACTION_REJECTED|denied transaction signature/i;

/** The wallet says another request of this page is still open in it (EIP-1474 -32002). */
export function walletBusy(err: unknown): boolean {
  let e = err as { code?: unknown; rpcCode?: unknown; error?: { code?: unknown }; message?: string; cause?: unknown } | undefined;
  for (let i = 0; e && i < 6; i++) {
    if ([e.code, e.rpcCode, e.error?.code].some((c) => Number(c) === -32002) || /-32002\b/.test(e.message ?? "")) return true;
    e = e.cause as typeof e;
  }
  return false;
}

/** Maps any thrown value to an {@link FheErrorKind}. */
export function classifyError(err: unknown): FheErrorKind {
  if (err instanceof FheError) return err.kind;
  const { codes, text } = texts(err);
  if (codes.some((c) => c === "SIGNING_REJECTED" || c === "ACTION_REJECTED" || c === "4001") || REJECTED_RE.test(text))
    return "rejected";
  // the SDK uses one code for every failure around a signature: only one that names the wallet's request is the wallet's
  if (codes.includes("SIGNING_FAILED") && /eth_signTypedData|signTypedData/.test(text)) return "wallet";
  if (codes.includes("NOT_ENTITLED") || NOT_ENTITLED_RE.test(text)) return "not-entitled";
  if (codes.some((c) => c === "SIGNER_NOT_CONFIGURED" || c === "WALLET_NOT_CONNECTED" || c === "WALLET_ACCOUNT_NOT_READY") || /SignerNotConfigured|WalletNotConnected/.test(text))
    return "no-wallet";
  if (
    codes.some((c) => c === "RELAYER_REQUEST_FAILED" || c === "RPC_RATE_LIMITED" || c === "NETWORK_ERROR" || c === "TIMEOUT") ||
    /timeout|fetch|network|503|502|504|429|ECONN|not (yet )?(ready|found)|propagat/i.test(text)
  )
    return "transient";
  return "unknown";
}

/** Wraps any error into a typed FheError (keeps typed ones as they are). */
export function toFheError(err: unknown, context?: string): FheError {
  if (err instanceof FheError) return err;
  const kind = classifyError(err);
  const base = (err as Error)?.message ?? String(err);
  const message = context ? `${context}: ${base}` : base;
  if (kind === "not-entitled") return new NotEntitledError(message, { cause: err });
  if (kind === "rejected") return new UserRejectedError("Request rejected in the wallet.", { cause: err });
  return new FheError(kind, message, { cause: err });
}
