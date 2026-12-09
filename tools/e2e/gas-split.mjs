// Splits the gas of recorded transactions into state gas (new storage slots) and execution gas, without a tracer.
// Usage: node gas-split.mjs --record <file with a `txs` array> [--out <file>] [--fresh] [--max-age <blocks>]
//   (the public RPC is not an archive node: run it within a few hours of the txs)
// Method, per tx (B = its block):
// - ACL contract (slots keyed by handle): exact. Every `Allowed(caller, account, handle)` and
//   `AllowedForDecryption(caller, handles)` event of the receipt names a slot of the ACL's ERC-7201 storage
//   (persistedAllowedPairs[handle][account], allowedForDecryption[handle]); eth_getStorageAt at B-1 and B tells if it
//   went 0 -> non-zero.
// - Every other contract (game, executor, ...): eth_createAccessList of the same call at B-1 lists the touched slots;
//   0 -> non-zero between B-1 and B = new. Handle-keyed slots of the simulation do not match the real run (handles
//   depend on the tx), which is why the ACL is counted from events; the game's own slots are positional.
// State gas = new slots x 97,920 (EIP-8037 as measured in this repo: 64 bytes x 1,530); execution gas = gasUsed -
// state gas. Other txs of the same block are ignored. Results already computed are kept unless --fresh.
import { existsSync, readFileSync } from "node:fs";
import { ethers } from "ethers";
import { connectProvider, parseArgs, shortError, writeJson } from "./lib.mjs";

const STATE_GAS_PER_SLOT = 97_920;
const ACL = "0xf0ffdc93b7e186bc2f8cb3daa75d86d1930a433d"; // Sepolia ACL proxy (FHEVM v0.14)
const ACL_STORAGE = 0xa688f31953c2015baaf8c0a488ee1ee22eb0e05273cc1fd31ea4cbee42febc00n; // ERC-7201 location of ACLStorage
const aclIface = new ethers.Interface([
  "event Allowed(address indexed caller, address indexed account, bytes32 handle)",
  "event AllowedForDecryption(address indexed caller, bytes32[] handlesList)",
]);
const coder = ethers.AbiCoder.defaultAbiCoder();
const mapSlot = (key, keyType, base) => ethers.keccak256(coder.encode([keyType, "uint256"], [key, base]));
const pairSlot = (handle, account) => mapSlot(account, "address", BigInt(mapSlot(handle, "bytes32", ACL_STORAGE)));
const decryptSlot = (handle) => mapSlot(handle, "bytes32", ACL_STORAGE + 1n);

const args = parseArgs(process.argv.slice(2));
const rec = JSON.parse(readFileSync(args.record, "utf8"));
const outFile = args.out ?? args.record.replace(/\.json$/, ".gas-split.json");
const fresh = { method: "ACL slots from the receipt's ACL events (exact); other contracts from eth_createAccessList at the parent block; 0 -> non-zero via eth_getStorageAt", stateGasPerSlot: STATE_GAS_PER_SLOT, txs: {} };
const done = existsSync(outFile) && !args.fresh ? JSON.parse(readFileSync(outFile, "utf8")) : fresh;
const { provider } = await connectProvider();
const head = await provider.getBlockNumber();
const hex = (n) => ethers.toQuantity(n);

async function countNew(address, keys, block) {
  let n = 0;
  for (let i = 0; i < keys.length; i += 20) {
    const part = keys.slice(i, i + 20);
    const res = await Promise.all(part.map((k) => Promise.all([provider.getStorage(address, k, block - 1), provider.getStorage(address, k, block)])));
    n += res.filter(([a, b]) => BigInt(a) === 0n && BigInt(b) !== 0n).length;
  }
  return n;
}

for (const t of rec.txs ?? []) {
  if (done.txs[t.tx]?.newSlots != null) continue;
  if (head - t.block > Number(args["max-age"] ?? 10_000)) {
    done.txs[t.tx] ??= { label: t.label, skipped: `block ${t.block} too old for a non-archive node (head ${head})` };
    continue;
  }
  try {
    const [tx, receipt] = await Promise.all([provider.getTransaction(t.tx), provider.getTransactionReceipt(t.tx)]);
    // ACL: exact slots from events
    const aclKeys = new Set();
    for (const log of receipt.logs) {
      if (log.address.toLowerCase() !== ACL) continue;
      const p = (() => { try { return aclIface.parseLog(log); } catch { return null; } })();
      if (p?.name === "Allowed") aclKeys.add(pairSlot(p.args.handle, p.args.account));
      if (p?.name === "AllowedForDecryption") for (const h of p.args.handlesList) aclKeys.add(decryptSlot(h));
    }
    const aclNew = await countNew(ACL, [...aclKeys], t.block);
    // other contracts: access list of the same call at the parent block
    const al = await provider.send("eth_createAccessList", [{ from: tx.from, to: tx.to, data: tx.data, gas: hex(tx.gasLimit) }, hex(t.block - 1)]);
    // reth reports "execution reverted" for `publish` from eth_createAccessList although eth_call of the same call at
    // the same block succeeds; the access list it returns is still complete, so it is used (and the note kept)
    let simulationNote;
    if (al.error) {
      const callOk = await provider.call({ from: tx.from, to: tx.to, data: tx.data, blockTag: t.block - 1 }).then(() => true, () => false);
      if (!callOk || !al.accessList?.length) throw new Error(`simulation at the parent block failed: ${al.error}`);
      simulationNote = `eth_createAccessList error "${al.error}", eth_call at the parent block succeeds; access list used`;
    }
    const perContract = { [ACL]: aclNew };
    for (const { address, storageKeys } of al.accessList) {
      if (address.toLowerCase() === ACL || !storageKeys.length) continue;
      const n = await countNew(address, storageKeys, t.block);
      if (n) perContract[address.toLowerCase()] = n;
    }
    const newSlots = Object.values(perContract).reduce((a, b) => a + b, 0);
    const stateGas = newSlots * STATE_GAS_PER_SLOT;
    done.txs[t.tx] = { label: t.label, block: t.block, gasUsed: t.gasUsed, aclEventSlots: aclKeys.size, newSlots, newSlotsPerContract: perContract, stateGas, executionGas: t.gasUsed - stateGas, executionPctOfCap: Number((((t.gasUsed - stateGas) / 16_777_216) * 100).toFixed(1)), ...(simulationNote ? { simulationNote } : {}) };
    console.log(`${t.label}: used ${t.gasUsed}  new slots ${newSlots} (ACL ${aclNew}/${aclKeys.size})  state ${stateGas}  execution ~${t.gasUsed - stateGas} (${done.txs[t.tx].executionPctOfCap}% of 2^24)`);
  } catch (err) {
    done.txs[t.tx] = { label: t.label, error: shortError(err) };
    console.log(`${t.label}: error ${shortError(err)}`);
  }
}
writeJson(outFile, done);
console.log(`written ${outFile}`);
provider.destroy();
