// Cost tooling shared by the game cost test: cleartext-mirror gas (mock-only overhead), stubbing the mirror out to
// get production-path gas, and counting storage slots created by a transaction.

export const LIMIT_HCU = 20_000_000;
export const LIMIT_DEPTH = 5_000_000;
export const TX_GAS_CAP = 16_777_216;

export const MIRROR_SIGNATURES = [
  "recordCast(bytes32,bytes32,uint8)",
  "recordTrivialEncrypt(bytes32,uint256,uint8)",
  "recordVerifyInput(bytes32,bytes32,bytes,uint8)",
  "recordRand(bytes32,uint8,bytes16)",
  "recordRandBounded(bytes32,uint256,bytes16)",
  "recordBinaryOp(uint8,bytes32,bytes32,bytes32,bytes1,uint8)",
  "recordUnaryOp(uint8,bytes32,bytes32,uint8)",
  "recordTernaryOp(uint8,bytes32,bytes32,bytes32,bytes32)",
  "recordNaryOp(uint8,bytes32,bytes32,bytes32[],uint8)",
];

export function selectorsOf(ethers: any): Set<string> {
  return new Set(MIRROR_SIGNATURES.map((s) => ethers.id(s).slice(0, 10)));
}

/** Gas spent inside calls to the cleartext mirror, and the mirror's address, from a call trace. */
export async function mirrorGas(ethers: any, hash: string): Promise<{ gas: number; address?: string }> {
  const selectors = selectorsOf(ethers);
  const trace = await ethers.provider.send("debug_traceTransaction", [hash, { tracer: "callTracer" }]);
  let gas = 0;
  let address: string | undefined;
  const walk = (node: any) => {
    if (node.input && selectors.has(String(node.input).slice(0, 10)) && node.type === "CALL") {
      gas += Number(node.gasUsed);
      address = node.to;
      return;
    }
    for (const c of node.calls ?? []) walk(c);
  };
  walk(trace);
  return { gas, address };
}

/** Replaces the cleartext mirror (located from an FHE transaction) by STOP: production executor path only. */
export async function stubMirror(ethers: any, fheTxHash: string) {
  const { address } = await mirrorGas(ethers, fheTxHash);
  if (!address) throw new Error("cleartext mirror not found");
  await ethers.provider.send("hardhat_setCode", [address, "0x00"]);
}

/** Storage slots a transaction created (zero -> non-zero), per contract address. */
export async function newSlots(ethers: any, hash: string): Promise<Record<string, number>> {
  const diff = await ethers.provider.send("debug_traceTransaction", [hash, { tracer: "prestateTracer", tracerConfig: { diffMode: true } }]);
  const out: Record<string, number> = {};
  const zero = (v: string | undefined) => v === undefined || BigInt(v) === 0n;
  for (const [addr, post] of Object.entries<any>(diff.post ?? {})) {
    const pre = diff.pre?.[addr]?.storage ?? {};
    for (const [key, value] of Object.entries<string>(post.storage ?? {})) {
      if (zero(pre[key]) && !zero(value)) out[addr.toLowerCase()] = (out[addr.toLowerCase()] ?? 0) + 1;
    }
  }
  return out;
}
