// Shared test plumbing for ImagoGame (and its test-only subclass ImagoGameTestable): deployment with the linked
// BattleLib, encrypted inputs, hatch / seed / battle / settle wrappers, event parsing and ACL probes.
import assert from "node:assert/strict";
import { encrypt8 } from "./battle.js";
// @ts-expect-error plain ESM module with JSDoc types, no declaration file
import { unpackView, unpackSetup, diceList } from "../../../packages/rules/src/index.js";

type Conn = { ethers: any; fhevm: any };

export const LIB_KEY = "project/contracts/BattleLib.sol:BattleLib";
export const CAREER_KEY = "project/contracts/CareerLib.sol:CareerLib";
export const EXIT_KEY = "project/contracts/ExitLib.sol:ExitLib";
export const MODE = { firstGame: 0, free: 1, ranked: 2 } as const;
export const STATUS = { none: 0, active: 1, retired: 2 } as const;
export const END = { none: 0, finished: 1, fled: 2, timeout: 3, seedDone: 4, popped: 5, withPlayer: 6 } as const;
export const EVO = { none: 0, radiant: 1, plain: 2, scarred: 3 } as const;
export const SEED_KIND = { pool: 0, stock: 1, tutorial1: 2, tutorial2: 3, minted: 4 } as const;
export const AUTO_EVOLVED_AT = 7;
export const NO_EVOLVE = { evolve: false, guessElement: 0, guessAffinity: 0 };
export const VALID = [4, 4, 4, 4]; // a valid setup (sum 16, every stat <= 8)
export const INVALID = [8, 8, 8, 8]; // sum 32: the challenger loses; as a defender, any valid challenger wins
export const DAY = 24 * 60 * 60;

/** The deployable units: BattleLib, ExitLib, CareerLib (linked to both), then the game (linked to the last two). */
export async function deployLibs(conn: Conn, battleLib?: string) {
  const battle = battleLib ?? (await (await conn.ethers.deployContract("BattleLib")).getAddress());
  const exit = await (await conn.ethers.deployContract("ExitLib")).getAddress();
  const career = await (
    await conn.ethers.deployContract("CareerLib", { libraries: { [LIB_KEY]: battle, [EXIT_KEY]: exit } })
  ).getAddress();
  return { battle, exit, career } as { battle: string; exit: string; career: string };
}

export async function deployGame(conn: Conn, opts: { testable?: boolean; lib?: string } = {}) {
  const libs = await deployLibs(conn, opts.lib);
  const game = await conn.ethers.deployContract(opts.testable ? "ImagoGameTestable" : "ImagoGame", {
    libraries: { [CAREER_KEY]: libs.career, [EXIT_KEY]: libs.exit },
  });
  return new GameDriver(conn, game, (await game.getAddress()) as string, libs.battle);
}

export function parseEvents(contract: any, receipt: any, name: string): any[] {
  return receipt.logs
    .map((log: any) => {
      try {
        return contract.interface.parseLog(log);
      } catch {
        return null;
      }
    })
    .filter((e: any) => e?.name === name);
}

/** Matches a revert by custom error name (or its selector) in whatever shape the provider reports it. */
export async function rejectsWith(p: Promise<any>, contract: any, error: string) {
  const selector = contract.interface.getError(error)?.selector as string | undefined;
  await assert.rejects(p, (err: unknown) => {
    const data = JSON.stringify(err, Object.getOwnPropertyNames(err as object));
    return data.includes(error) || (!!selector && data.includes(selector.slice(2)));
  }, `expected revert ${error}`);
}

export class GameDriver {
  acl?: any;
  constructor(
    public conn: Conn,
    public game: any,
    public address: string,
    public lib: string,
  ) {}

  async tx(p: Promise<any>) {
    const receipt = await (await p).wait();
    assert.equal(receipt.status, 1);
    return receipt;
  }

  enc(owner: any, values: number[]) {
    return encrypt8(this.conn, this.address, owner.address, values);
  }

  async hatchSeed(owner: any, setup: number[], focus: number, kind = 0): Promise<number> {
    const e = await this.enc(owner, [...setup, focus]);
    const receipt = await this.tx(
      kind === 0
        ? this.game.connect(owner).hatchSeed(e.handles, e.proof)
        : this.game.connect(owner).hatchSeedKind(kind, e.handles, e.proof),
    );
    return Number(parseEvents(this.game, receipt, "Hatched")[0].args.id);
  }

  async hatch(owner: any, mode: number = MODE.free): Promise<{ id: number; receipt: any }> {
    const receipt = await this.tx(this.game.connect(owner).hatch(mode));
    return { id: Number(parseEvents(this.game, receipt, "Hatched")[0].args.id), receipt };
  }

  /** Test-only subclass: the next nature draw (hatch, seed, tutorial seed; first in, first out) gets this nature. */
  async queueNature(owner: any, element: number, affinity: number) {
    const e = await this.enc(owner, [element, affinity]);
    await this.tx(this.game.connect(owner).queueNature(e.handles[0], e.handles[1], e.proof));
  }

  /** Test-only subclass: the next tutorial-seed focus draw gets this focus. */
  async queueFocus(owner: any, focus: number) {
    const e = await this.enc(owner, [focus]);
    await this.tx(this.game.connect(owner).queueFocus(e.handles[0], e.proof));
  }

  /** Test-only subclass: the next minted rival gets this setup table index (0..7). */
  async queueSetupIndex(owner: any, index: number) {
    const e = await this.enc(owner, [index]);
    await this.tx(this.game.connect(owner).queueSetupIndex(e.handles[0], e.proof));
  }

  /** Test-only subclass: the next battle uses these dice (hit x6, crit x3, coin x2). */
  async queueDice(owner: any, dice: { hit: number[]; crit: number[]; coin: number[] }) {
    const e = await this.enc(owner, [...dice.hit, ...dice.crit, ...dice.coin]);
    await this.tx(this.game.connect(owner).queueDice(e.handles, e.proof));
  }

  /** Public decryption of the settlement handles with the KMS proof (what the browser attaches). */
  async settlement(battleId: number): Promise<{ cleartexts: string; proof: string; values: any[] }> {
    const handles: string[] = [...(await this.game.settlementHandles(battleId))];
    const res = await this.conn.fhevm.client.decryptPublicValuesWithSignatures({ encryptedValues: handles });
    return {
      cleartexts: res.checkSignaturesArgs.abiEncodedCleartexts,
      proof: res.checkSignaturesArgs.decryptionProof,
      values: [...res.clearValues].map((v: any) => v.value),
    };
  }

  /** Settlement of the creature's pending battle, or empty bytes when nothing is pending. */
  async pendingSettlement(id: number) {
    const pending = Number(await this.game.pendingBattle(id));
    if (pending === 0) return { cleartexts: "0x", proof: "0x" };
    return this.settlement(pending);
  }

  async battle(
    owner: any,
    id: number,
    setup: number[],
    focus: number,
    evolve = NO_EVOLVE,
    settle?: { cleartexts: string; proof: string },
  ): Promise<{ receipt: any; battleId: number }> {
    const prev = settle ?? (await this.pendingSettlement(id));
    const e = await this.enc(owner, [...setup, focus]);
    const receipt = await this.tx(
      this.game.connect(owner).battle(id, e.handles, e.proof, evolve, prev.cleartexts, prev.proof),
    );
    return { receipt, battleId: Number(parseEvents(this.game, receipt, "BattleFought")[0].args.battleId) };
  }

  async settle(battleId: number, from: any) {
    const s = await this.settlement(battleId);
    return this.tx(this.game.connect(from).settle(battleId, s.cleartexts, s.proof));
  }

  async creature(id: number) {
    const v = await this.game.getCreature(id);
    return {
      owner: v.owner as string,
      mode: Number(v.mode),
      status: Number(v.status),
      endReason: Number(v.endReason),
      seed: v.seed as boolean,
      battlesPlayed: Number(v.battlesPlayed),
      wins: Number(v.wins),
      hearts: Number(v.hearts),
      defenses: Number(v.defenses),
      opponent: Number(v.opponent),
      arena: Number(v.arena),
      inPool: v.inPool as boolean,
      evolvedAt: Number(v.evolvedAt),
      evoClass: Number(v.evoClass),
      guessElement: Number(v.guessElement),
      guessAffinity: Number(v.guessAffinity),
      element: Number(v.element),
      form: Number(v.form),
      cardX2: Number(v.cardX2),
      scoreX2: Number(v.scoreX2),
      lastBattle: Number(v.lastBattle),
      lastBattleSettled: v.lastBattleSettled as boolean,
      popped: v.popped as boolean,
      setupBattle: Number(v.setupBattle),
      battles: [...v.battles].map(Number),
      candidates: [...v.candidates].map(Number),
      seedKind: Number(v.seedKind),
      reservedFor: Number(v.reservedFor),
    };
  }

  /** Public decryption of `publishHandles(creatureIds, battleIds)` with the KMS proof. */
  async publication(creatureIds: number[], battleIds: number[]) {
    const handles: string[] = [...(await this.game.publishHandles(creatureIds, battleIds))];
    const res = await this.conn.fhevm.client.decryptPublicValuesWithSignatures({ encryptedValues: handles });
    return {
      handles,
      cleartexts: res.checkSignaturesArgs.abiEncodedCleartexts as string,
      proof: res.checkSignaturesArgs.decryptionProof as string,
      values: [...res.clearValues].map((v: any) => Number(v.value)), // packed values fit in 2^53
    };
  }

  async pools() {
    return {
      unevolved: [...(await this.game.getPool(false))].map(Number),
      evolved: [...(await this.game.getPool(true))].map(Number),
    };
  }

  // ---- ACL probes (ACL contract of the mock protocol) ----

  async aclContract() {
    if (!this.acl) {
      const cfg = await this.conn.fhevm.getCoprocessorConfig(this.address);
      this.acl = new this.conn.ethers.Contract(
        cfg.ACLAddress,
        [
          "function persistAllowed(bytes32 handle, address account) view returns (bool)",
          "function isAllowedForDecryption(bytes32 handle) view returns (bool)",
        ],
        this.conn.ethers.provider,
      );
    }
    return this.acl;
  }

  async allowed(handle: string, account: string): Promise<boolean> {
    return (await this.aclContract()).persistAllowed(handle, account);
  }

  async isPublic(handle: string): Promise<boolean> {
    return (await this.aclContract()).isAllowedForDecryption(handle);
  }

  // ---- decryption as a user (permit-based) and as the public ----

  async decryptOptions() {
    const latest = await this.conn.ethers.provider.getBlock("latest");
    return { validity: { startTimestamp: Math.min(latest.timestamp, Math.floor(Date.now() / 1000)) - 60, durationDays: 30 } }; // long enough for tests that move the chain clock forward
  }

  async userDecrypt8(handle: string, user: string): Promise<number> {
    const options = await this.decryptOptions();
    return Number(await this.conn.fhevm.helpers.decryptUint8({ euint8: handle, contractAddress: this.address, userAddress: user, options }));
  }

  async publicDecrypt8(handle: string): Promise<number> {
    return Number(await this.conn.fhevm.helpers.decryptPublicUint8({ euint8: handle }));
  }

  async publicDecryptBool(handle: string): Promise<boolean> {
    return this.conn.fhevm.helpers.decryptPublicBool({ ebool: handle });
  }

  async userDecrypt16(handle: string, user: string): Promise<number> {
    const options = await this.decryptOptions();
    return Number(await this.conn.fhevm.helpers.decryptUint16({ euint16: handle, contractAddress: this.address, userAddress: user, options }));
  }

  async userDecrypt64(handle: string, user: string): Promise<bigint> {
    const options = await this.decryptOptions();
    return BigInt(await this.conn.fhevm.helpers.decryptUint64({ euint64: handle, contractAddress: this.address, userAddress: user, options }));
  }

  async publicDecrypt32(handle: string): Promise<number> {
    return Number(await this.conn.fhevm.helpers.decryptPublicUint32({ euint32: handle }));
  }

  async publicDecrypt64(handle: string): Promise<bigint> {
    return BigInt(await this.conn.fhevm.helpers.decryptPublicUint64({ euint64: handle }));
  }

  /** Public decryption of a packed setup handle: [Power, Armor, Speed, Vitality, focus]. */
  async publicSetup(handle: string): Promise<number[]> {
    return unpackSetup(await this.publicDecrypt64(handle));
  }

  /** Public decryption of a packed dice handle: hit x6, crit x3, coin x2. */
  async publicDice(handle: string): Promise<number[]> {
    return diceList(await this.publicDecrypt32(handle));
  }

  /** The view handles of a battle, from its `BattleHandles` event (they are not stored). */
  async battleHandles(battleId: number): Promise<{ winner: string; shared: string; ownChallenger: string; ownDefender: string; setup: string; dice: string; defenderValid: string }> {
    const logs = await this.game.queryFilter(this.game.filters.BattleHandles(battleId));
    if (logs.length !== 1) throw new Error(`BattleHandles(${battleId}): ${logs.length} events`);
    const a = logs[0].args;
    return { winner: a.winner, shared: a.shared, ownChallenger: a.ownChallenger, ownDefender: a.ownDefender, setup: a.setup, dice: a.dice, defenderValid: a.defenderValid };
  }

  /** The decoded view of a battle as its two owners decrypt it (challenger: shared + own; defender: own). */
  async userView(battleId: number, challengerOwner: string, defenderOwner?: string) {
    const h = await this.battleHandles(battleId);
    const shared = await this.userDecrypt64(h.shared, challengerOwner);
    const ownChallenger = await this.userDecrypt16(h.ownChallenger, challengerOwner);
    const ownDefender = defenderOwner ? await this.userDecrypt8(h.ownDefender, defenderOwner) : undefined;
    return unpackView({ shared, ownChallenger, ownDefender });
  }

  /** The decoded view read from the mock's cleartext store (bypasses the ACL; contract-owned defenders). */
  async cleartextView(battleId: number) {
    const h = await this.battleHandles(battleId);
    const db = this.conn.fhevm.cleartextDb;
    return unpackView({
      shared: await db.readUint64({ euint64: h.shared }),
      ownChallenger: await db.readUint16({ euint16: h.ownChallenger }),
      ownDefender: await db.readUint8({ euint8: h.ownDefender }),
    });
  }

  // ---- cleartext DB (mock only; bypasses the ACL; used to choose guesses in scripted tests) ----

  async natureOf(id: number): Promise<{ element: number; affinity: number }> {
    const h = await this.game.getCreatureHandles(id);
    return {
      element: Number(await this.conn.fhevm.cleartextDb.readUint8({ euint8: h.nature.element })),
      affinity: Number(await this.conn.fhevm.cleartextDb.readUint8({ euint8: h.nature.affinity })),
    };
  }
}

/** Public guesses that produce the requested evolution class for a known nature. */
export function guessesFor(element: number, affinity: number, evo: "radiant" | "plain" | "scarred") {
  if (evo === "radiant") return { evolve: true, guessElement: element, guessAffinity: affinity };
  if (evo === "plain") return { evolve: true, guessElement: element, guessAffinity: (affinity + 1) % 4 };
  return { evolve: true, guessElement: (element + 1) % 4, guessAffinity: affinity };
}

export async function increaseTime(conn: Conn, seconds: number) {
  await conn.ethers.provider.send("evm_increaseTime", [seconds]);
  await conn.ethers.provider.send("evm_mine", []);
}
