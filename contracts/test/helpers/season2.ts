// Test plumbing for SeasonVaultV2: deployment with MockGame (or the real game) and MockCUSDT, a driver that reuses
// the v1 SeasonDriver (funding, deposits, proofs, balances) with V2's views, the three closing phases, and the
// reference payout rule (a verbatim port of `payoutEInt` from tools/sim/season-economy.mjs: that module runs its
// simulation on import, so it is not imported here).
import { now, SeasonDriver, PRICE, FIRST_LENGTH, LENGTH, CAREERS } from "./season.js";

type Conn = { ethers: any; fhevm: any };

export const PAID_BPS = 5000;
export const PODIUM = [60, 35, 25];
export const BAND_BPS = [100, 500, 1000, 3000, 5000];
export const BAND_WEIGHT = [12, 7, 4, 2, 1];
export const MAX_TICKETS_V2 = 200;
/** The weights the owner deploys with: the lowest band gets exactly the ticket price back (weight 0). */
export const DEPLOY_BAND_WEIGHT = [12, 7, 4, 2, 0];
export const DEPLOY_BANDS = [
  { abs: 1, w: 60 }, { abs: 2, w: 35 }, { abs: 3, w: 25 },
  { bps: 100, w: 12 }, { bps: 500, w: 7 }, { bps: 1000, w: 4 }, { bps: 3000, w: 2 }, { bps: 5000, w: 0 },
];

/** Reference bands in the simulation's shape. */
export const E_BANDS = [
  { abs: 1, w: 60 }, { abs: 2, w: 35 }, { abs: 3, w: 25 },
  { bps: 100, w: 12 }, { bps: 500, w: 7 }, { bps: 1000, w: 4 }, { bps: 3000, w: 2 }, { bps: 5000, w: 1 },
];

/** Verbatim port of payoutEInt (tools/sim/season-economy.mjs). */
export function payoutEInt(N: number, pool: bigint, B: bigint, bands: any[] = E_BANDS, paidBps = PAID_BPS) {
  const n = BigInt(N);
  const k = Number((n * BigInt(paidBps) + 9999n) / 10000n);
  const prizes: bigint[] = new Array(N).fill(0n);
  if (N === 0) return { prizes, dust: pool };
  const kk = BigInt(k);
  const floor = kk * B <= pool ? B : pool / kk;
  const R = pool - kk * floor;
  const w: bigint[] = new Array(k).fill(0n);
  let prev = 0;
  for (const b of bands) {
    const lim = b.abs != null ? b.abs : Number((n * BigInt(b.bps) + 9999n) / 10000n);
    const up = Math.min(k, Math.max(prev, lim));
    for (let i = prev; i < up; i++) w[i] = BigInt(b.w);
    prev = up;
  }
  const sw = w.reduce((a, b) => a + b, 0n);
  let paid = 0n;
  for (let i = 0; i < k; i++) {
    prizes[i] = floor + (sw > 0n ? (R * w[i]) / sw : 0n);
    paid += prizes[i];
  }
  return { prizes, dust: pool - paid };
}

export type V2Opts = { price?: bigint; maxTickets?: number; careers?: number; bandWeight?: number[]; seedPerSeason?: bigint };

export function config(genesis: number, o: V2Opts = {}) {
  return {
    price: o.price ?? PRICE,
    careers: o.careers ?? CAREERS,
    genesis,
    firstLength: FIRST_LENGTH,
    length: LENGTH,
    maxTickets: o.maxTickets ?? MAX_TICKETS_V2,
    paidBps: PAID_BPS,
    podiumWeight: PODIUM,
    bandBps: BAND_BPS,
    bandWeight: o.bandWeight ?? BAND_WEIGHT,
    seedPerSeason: o.seedPerSeason ?? 0n,
  };
}

export class SeasonV2Driver extends SeasonDriver {
  async info(season: number): Promise<any> {
    const i = await this.vault.seasonInfo(season);
    return {
      start: Number(i.start),
      end: Number(i.end),
      confirmed: Number(i.confirmed),
      pending: Number(i.pendingTickets),
      pool: BigInt(i.pool),
      seed: BigInt(i.seed),
      closed: i.finalized as boolean,
      finalized: i.finalized as boolean,
      counted: Number(i.countedTickets),
      played: Number(i.playedTickets),
      ranked: Number(i.ranked),
      paidRanks: Number(i.paidRanks),
    };
  }

  async standing(season: number, wallet: string): Promise<any> {
    const s = await this.vault.standing(season, wallet);
    return { scoreX2: Number(s.scoreX2), radiant: Number(s.radiant), scarred: Number(s.scarred), counted: [...s.creatures].map(Number), played: s.played as boolean, unsettled: Number(s.unsettled) };
  }

  /** The ranking `finalize` accepts: counted, played tickets by their stored key (best first). */
  async rankingV2(season: number): Promise<string[]> {
    const list: string[] = [...(await this.vault.ticketList(season))];
    const rows: { w: string; key: bigint }[] = [];
    for (const w of list) {
      const t = await this.vault.ticketOf(season, w);
      if (t.counted && t.played) rows.push({ w, key: BigInt(t.key) });
    }
    rows.sort((a, b) => (b.key > a.key ? 1 : b.key < a.key ? -1 : 0));
    return rows.map((r) => r.w);
  }

  async countAll(season: number, page = 50) {
    const left: string[] = [...(await this.vault.uncounted(season))];
    for (let i = 0; i < left.length; i += page) await this.tx(this.vault.count(season, left.slice(i, i + page)));
  }

  async closeAll(season: number, page = 10) {
    await this.countAll(season);
    await this.tx(this.vault.finalize(season, await this.rankingV2(season)));
    for (;;) {
      const p = await this.vault.phase(season);
      if (Number(p.done) >= Number(p.total)) break;
      await this.tx(this.vault.pay(season, page));
    }
  }
}

export async function deploySeasonV2(conn: Conn, treasury: string, opts: V2Opts & { game?: string; genesisIn?: number; token?: any } = {}) {
  const token = opts.token ?? (await conn.ethers.deployContract("MockCUSDT"));
  const game = opts.game ? null : await conn.ethers.deployContract("MockGame");
  const gameAddress = opts.game ?? (await game.getAddress());
  const genesis = (await now(conn)) + (opts.genesisIn ?? 100);
  const vault = await conn.ethers.deployContract("SeasonVaultV2", [gameAddress, await token.getAddress(), treasury, config(genesis, opts)]);
  return new SeasonV2Driver(conn, vault, token, game, treasury, genesis);
}
