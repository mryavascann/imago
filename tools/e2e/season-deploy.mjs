// Deploys the TRIAL season contracts to Sepolia (not the public instance) and funds the faucet with real cUSDT.
//   --step info     read-only: token and underlying parameters, the deployer's balances
//   --step deploy   Faucet(cUSDT) and SeasonVault(game, cUSDT, treasury = deployer, price 10 cUSDT, careers 3,
//                   genesis = the latest block time at deployment, 1500 s seasons, 32 tickets); skipped if the record already has them
//   --step fund --tokens <n>   deployer mints n USDTMock, approves cUSDT (USDT-style: 0 first), wrap(faucet, n)
// Record: tools/e2e/deployments/sepolia-season-trial.json (or sepolia-season.json with `--instance public`: 24 h first
// season, 7-day seasons, the trial's faucet); measurements: docs/measurements/season-*.json
// Keys: deployerWallet() from lib.mjs only; nothing here prints a key.
import { connectProvider, deployerWallet, parseArgs, shortError, writeJson } from "./lib.mjs";
import { existsSync, readFileSync } from "node:fs";
import { assertSepolia, CUSDT, CUSDT_ABI, ethers, FAUCET_ART, GAME, INSTANCE, link, loadRecord, measurementFile, PARAMS, saveRecord, send, TRIAL_RECORD_FILE, USDT, USDT_ABI, VAULT_ART } from "./season-lib.mjs";

const args = parseArgs(process.argv.slice(2));
const step = String(args.step ?? "");
const { provider, rpcUrl } = await connectProvider();
await assertSepolia(provider);
const deployer = deployerWallet(provider);
const token = new ethers.Contract(CUSDT, CUSDT_ABI, deployer);
const usdt = new ethers.Contract(USDT, USDT_ABI, deployer);
const out = { kind: `season-deploy-${step}`, at: new Date().toISOString(), rpcUrl, txs: [] };
const outFile = measurementFile(`season-deploy-${step}`);
let rec = loadRecord() ?? { kind: `season-${INSTANCE}`, chainId: 11155111, game: GAME, token: CUSDT, underlying: USDT, treasury: deployer.address, params: { ...PARAMS, price: PARAMS.price.toString() } };

async function deploy(art, label, ctorArgs) {
  const f = new ethers.ContractFactory(art.abi, art.bytecode, deployer);
  const txReq = await f.getDeployTransaction(...ctorArgs);
  const est = await provider.estimateGas({ ...txReq, from: deployer.address });
  // contract creation is exempt from the 14 M rule (code-deposit state gas, EIP-8037); calls keep it (season-lib send)
  const t0 = performance.now();
  const c = await f.deploy(...ctorArgs, { gasLimit: (est * 12n) / 10n });
  const receipt = await c.deploymentTransaction().wait(1);
  const r = { label, tx: receipt.hash, address: await c.getAddress(), block: receipt.blockNumber, gasUsed: Number(receipt.gasUsed), effectiveGasPrice: (receipt.gasPrice ?? 0n).toString(), seconds: Number(((performance.now() - t0) / 1000).toFixed(1)) };
  out.txs.push(r);
  console.log(`  [deploy] ${label} at ${r.address}  tx ${r.tx}  gas ${r.gasUsed}`);
  return r;
}

try {
  if (step === "info") {
    out.cusdt = { decimals: Number(await token.decimals()) };
    try {
      out.cusdt.underlying = await token.underlying();
    } catch (e) {
      out.cusdt.underlying = `n/a: ${shortError(e).slice(0, 80)}`;
    }
    try {
      out.cusdt.rate = (await token.rate()).toString();
    } catch (e) {
      out.cusdt.rate = `n/a: ${shortError(e).slice(0, 80)}`;
    }
    out.usdt = { decimals: Number(await usdt.decimals()), deployerBalance: (await usdt.balanceOf(deployer.address)).toString(), allowanceToCusdt: (await usdt.allowance(deployer.address, CUSDT)).toString() };
    out.deployerEth = ethers.formatEther(await provider.getBalance(deployer.address));
    out.feeData = Object.fromEntries(Object.entries(await provider.getFeeData()).filter(([, v]) => v !== null).map(([k, v]) => [k, v.toString()]));
    out.record = rec;
    console.log(JSON.stringify(out, null, 2));
  } else if (step === "deploy") {
    // the public season uses the faucet the trial already deployed and funded (one drip per wallet, any vault)
    if (!rec.faucet && INSTANCE === "public" && existsSync(TRIAL_RECORD_FILE)) {
      rec.faucet = JSON.parse(readFileSync(TRIAL_RECORD_FILE, "utf8")).faucet;
      saveRecord(rec);
    }
    if (!rec.faucet) {
      rec.faucet = await deploy(FAUCET_ART, "Faucet", [CUSDT]);
      saveRecord(rec);
    } else console.log(`  Faucet already at ${rec.faucet.address}`);
    if (!rec.vault) {
      const genesis = (await provider.getBlock("latest")).timestamp; // the moment of deployment
      const ctor = [GAME, CUSDT, deployer.address, PARAMS.price, PARAMS.careers, genesis, PARAMS.firstLength, PARAMS.length, PARAMS.maxTickets];
      rec.vault = { ...(await deploy(VAULT_ART, `SeasonVault (${INSTANCE})`, ctor)), genesis };
      saveRecord(rec);
    } else console.log(`  SeasonVault already at ${rec.vault.address}`);
    const v = new ethers.Contract(rec.vault.address, VAULT_ART.abi, provider);
    out.check = { game: await v.game(), token: await v.token(), treasury: await v.treasury(), price: (await v.price()).toString(), genesis: Number(await v.genesis()), length: Number(await v.length()), listGas: Number(await v.LIST_GAS()) };
    out.links = { faucet: link("address", rec.faucet.address), vault: link("address", rec.vault.address) };
    console.log(JSON.stringify(out.check));
  } else if (step === "fund") {
    if (!rec.faucet) throw new Error("deploy first");
    const n = BigInt(args.tokens ?? 0);
    if (n <= 0n || n > 1_000_000n) throw new Error("give --tokens <1..1000000>");
    const dec = Number(await usdt.decimals());
    const amount = n * 10n ** BigInt(dec);
    if ((rec.funding ?? []).some((f) => f.amount === amount.toString()) && !args.again) {
      console.log("  already funded with this amount (use --again to add more)");
    } else {
      if ((await usdt.balanceOf(deployer.address)) < amount) await send(out.txs, usdt, `USDTMock mint ${n}`, "mint", [deployer.address, amount]);
      const allowance = await usdt.allowance(deployer.address, CUSDT);
      if (allowance !== amount) {
        if (allowance !== 0n) await send(out.txs, usdt, "USDTMock approve(cUSDT, 0)", "approve", [CUSDT, 0n]);
        await send(out.txs, usdt, `USDTMock approve(cUSDT, ${n})`, "approve", [CUSDT, amount]);
      }
      await send(out.txs, token, `cUSDT wrap(faucet, ${n})`, "wrap", [rec.faucet.address, amount]);
      (rec.funding ??= []).push({ amount: amount.toString(), txs: out.txs.map((t) => t.tx) });
      saveRecord(rec);
    }
    out.faucetBalanceHandle = await token.confidentialBalanceOf(rec.faucet.address);
    console.log(`  faucet balance handle ${out.faucetBalanceHandle}`);
    if (BigInt(out.faucetBalanceHandle) === 0n) throw new Error("faucet has no balance handle after wrapping");
  } else {
    throw new Error("unknown --step (info | deploy | fund)");
  }
} catch (err) {
  out.fatal = shortError(err);
  console.error(`FATAL: ${out.fatal}`);
}
writeJson(outFile, out);
console.log(`written ${outFile}`);
provider.destroy();
process.exit(out.fatal ? 1 : 0);
