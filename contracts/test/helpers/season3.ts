// Test plumbing for SeasonVaultV3: everything from season2.ts (config, reference payout, the V2 driver) with V3
// deployed instead of V2, on MockCUSDTCall (MockCUSDT + the deployed token's transfer-and-call), and the
// one-transaction ticket: `token.confidentialTransferAndCall(vault, encrypted amount, proof, "")`.
import { now } from "./season.js";
import { config, SeasonV2Driver, type V2Opts } from "./season2.js";

export * from "./season2.js";

type Conn = { ethers: any; fhevm: any };

export class SeasonV3Driver extends SeasonV2Driver {
  /** The one-transaction ticket: encrypts `amount` for the token (sender = wallet) and transfers it with the call. */
  async callTx(wallet: any, amount: bigint, to?: string, token?: any, at?: number) {
    const tk = token ?? this.token;
    const tokenAddress = await tk.getAddress();
    const { encryptedValues, inputProof } = await this.conn.fhevm.client.encryptValues({
      values: [{ type: "euint64", value: amount }],
      contractAddress: tokenAddress,
      userAddress: wallet.address,
    });
    if (at !== undefined) await this.conn.ethers.provider.send("evm_setNextBlockTimestamp", [at]); // the tx's own block
    return tk
      .connect(wallet)
      ["confidentialTransferAndCall(address,bytes32,bytes,bytes)"](to ?? (await this.address), String(encryptedValues[0]), inputProof, "0x");
  }

  /** Buys by transfer-and-call and returns the Deposited event (as `buy`). */
  async buyCall(wallet: any, amount: bigint = BigInt(this.priceValue)) {
    return this.depositEvent(await this.tx(this.callTx(wallet, amount)));
  }

  /** Buys by transfer-and-call and confirms (must be paid). */
  async ticketCall(wallet: any, amount?: bigint) {
    const d = await this.buyCall(wallet, amount);
    const c = await this.confirm(d.id);
    if (!c.paid) throw new Error("ticket not paid");
    return d.id;
  }

  priceValue = 0n;
}

export async function deploySeasonV3(
  conn: Conn,
  treasury: string,
  opts: V2Opts & { game?: string; genesisIn?: number; genesis?: number; token?: any } = {},
) {
  const token = opts.token ?? (await conn.ethers.deployContract("MockCUSDTCall"));
  const game = opts.game ? null : await conn.ethers.deployContract("MockGame");
  const gameAddress = opts.game ?? (await game.getAddress());
  const genesis = opts.genesis ?? (await now(conn)) + (opts.genesisIn ?? 100);
  const c = config(genesis, opts);
  const vault = await conn.ethers.deployContract("SeasonVaultV3", [gameAddress, await token.getAddress(), treasury, c]);
  const d = new SeasonV3Driver(conn, vault, token, game, treasury, genesis);
  d.priceValue = BigInt(c.price);
  return d;
}
