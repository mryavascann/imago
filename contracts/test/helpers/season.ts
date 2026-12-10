// Shared test plumbing for the season contracts: deployment of SeasonVault with a MockGame (or the real game) and
// the MockCUSDT token, funding and operator rights, deposits with their public payment proof, confirmation,
// balances read from the mock's cleartext store, and the expected ranking.
import assert from "node:assert/strict";
import { parseEvents } from "./game.js";

type Conn = { ethers: any; fhevm: any };

export const TOKEN = 1_000_000n; // 6 decimals
export const PRICE = 10n * TOKEN;
export const DRIP = 50n * TOKEN;
export const FIRST_LENGTH = 86_400;
export const LENGTH = 604_800;
export const CAREERS = 3;
export const SCAN = CAREERS + 5;
export const MAX_TICKETS = 32;
export const EVO = { none: 0, radiant: 1, plain: 2, scarred: 3 } as const;
export const TICKET = { none: 0, pending: 1, confirmed: 2 } as const;
export const FAR = 2n ** 47n; // operator expiry far in the future (uint48)

export async function now(conn: Conn): Promise<number> {
  return Number((await conn.ethers.provider.getBlock("latest")).timestamp);
}

/** Sets the timestamp of the next block (and mines one block at it). */
export async function setTime(conn: Conn, t: number) {
  await conn.ethers.provider.send("evm_setNextBlockTimestamp", [t]);
  await conn.ethers.provider.send("evm_mine", []);
}

export class SeasonDriver {
  constructor(
    public conn: Conn,
    public vault: any,
    public token: any,
    public game: any,
    public treasury: string,
    public genesis: number,
  ) {}

  get address(): Promise<string> {
    return this.vault.getAddress();
  }

  async tx(p: Promise<any>) {
    const receipt = await (await p).wait();
    assert.equal(receipt.status, 1);
    return receipt;
  }

  /** Mints `amount` to the wallet and makes the vault its operator. */
  async fund(wallet: any, amount: bigint, operator = true) {
    if (amount > 0n) await this.tx(this.token.mint(wallet.address, amount));
    if (operator) await this.tx(this.token.connect(wallet).setOperator(await this.address, FAR));
  }

  /** Balance from the mock's cleartext store (bypasses the ACL); 0 for a never-initialized balance. */
  async balance(account: string): Promise<bigint> {
    const h = await this.token.confidentialBalanceOf(account);
    if (BigInt(h) === 0n) return 0n;
    return BigInt(await this.conn.fhevm.cleartextDb.readUint64({ euint64: h }));
  }

  depositEvent(receipt: any) {
    const e = parseEvents(this.vault, receipt, "Deposited")[0];
    return { id: Number(e.args.depositId), season: Number(e.args.season), paid: e.args.paid as string, receipt };
  }

  async buy(wallet: any) {
    return this.depositEvent(await this.tx(this.vault.connect(wallet).buyTicket()));
  }

  async sponsor(wallet: any, amount: bigint) {
    return this.depositEvent(await this.tx(this.vault.connect(wallet).sponsor(amount)));
  }

  /** KMS public decryption of a deposit's `paid` handle with its proof. */
  async proof(handle: string): Promise<{ cleartexts: string; proof: string; value: boolean }> {
    const res = await this.conn.fhevm.client.decryptPublicValuesWithSignatures({ encryptedValues: [handle] });
    return {
      cleartexts: res.checkSignaturesArgs.abiEncodedCleartexts,
      proof: res.checkSignaturesArgs.decryptionProof,
      value: Boolean([...res.clearValues][0].value),
    };
  }

  async confirm(id: number, from?: any) {
    const d = await this.vault.getDeposit(id);
    const p = await this.proof(d.paid);
    const v = from ? this.vault.connect(from) : this.vault;
    const receipt = await this.tx(v.confirm(id, p.cleartexts, p.proof));
    return { receipt, paid: p.value };
  }

  /** Buys and confirms a ticket for a funded wallet. */
  async ticket(wallet: any) {
    const d = await this.buy(wallet);
    const c = await this.confirm(d.id);
    assert.equal(c.paid, true, "ticket paid");
    return d.id;
  }

  async info(season: number) {
    const i = await this.vault.seasonInfo(season);
    return {
      start: Number(i.start),
      end: Number(i.end),
      confirmed: Number(i.confirmed),
      pending: Number(i.pendingTickets),
      pool: BigInt(i.pool),
      closed: i.closed as boolean,
    };
  }

  async standing(season: number, wallet: string) {
    const s = await this.vault.standing(season, wallet);
    return { scoreX2: Number(s.scoreX2), radiant: Number(s.radiant), scarred: Number(s.scarred), counted: [...s.counted].map(Number) };
  }

  /** The ranking `closeSeason` accepts: score desc, more radiant, fewer scarred, earlier ticket. */
  async ranking(season: number): Promise<string[]> {
    const list: string[] = [...(await this.vault.ticketList(season))];
    const rows = await Promise.all(
      list.map(async (w) => ({ w, s: await this.standing(season, w), order: Number((await this.vault.ticketOf(season, w)).order) })),
    );
    rows.sort((a, b) => b.s.scoreX2 - a.s.scoreX2 || b.s.radiant - a.s.radiant || a.s.scarred - b.s.scarred || a.order - b.order);
    return rows.map((r) => r.w);
  }

  seasonStart(k: number) {
    return k === 0 ? this.genesis : this.genesis + FIRST_LENGTH + (k - 1) * LENGTH;
  }

  seasonEnd(k: number) {
    return this.genesis + FIRST_LENGTH + k * LENGTH;
  }
}

export async function deploySeason(
  conn: Conn,
  treasury: string,
  opts: { game?: string; genesisIn?: number; price?: bigint; careers?: number; maxTickets?: number } = {},
) {
  const token = await conn.ethers.deployContract("MockCUSDT");
  const game = opts.game ? null : await conn.ethers.deployContract("MockGame");
  const gameAddress = opts.game ?? (await game.getAddress());
  const genesis = (await now(conn)) + (opts.genesisIn ?? 100);
  const vault = await conn.ethers.deployContract("SeasonVault", [
    gameAddress,
    await token.getAddress(),
    treasury,
    opts.price ?? PRICE,
    opts.careers ?? CAREERS,
    genesis,
    FIRST_LENGTH,
    LENGTH,
    opts.maxTickets ?? MAX_TICKETS,
  ]);
  return new SeasonDriver(conn, vault, token, game, treasury, genesis);
}

/** Prize split of `pool` among `n` tickets (floor), as the vault computes it. */
export function prizes(pool: bigint, n: number): bigint[] {
  const bps = n === 0 ? [] : n === 1 ? [10_000n] : n === 2 ? [6_500n, 3_500n] : [5_000n, 3_000n, 2_000n];
  return bps.map((b) => (pool * b) / 10_000n);
}
