// Ranked season (/ranked, behind the village's Ranked gate when a season vault is configured; SeasonVaultV2): the
// open season's clock, projected pool and tickets, the rule in three lines, the standings exactly as the vault ranks
// them (with what each rank would get now), the prize table for the field so far, the player's own part (test cUSDT
// balance, faucet, the guided ticket, the careers it counts, locking in the score once the season has ended), closing
// an ended season (anyone, in pages), and the last closed season with its prizes. Every number comes from the chain.
// Everything but "your part" is readable without a wallet.
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { ErrorBox, Waiting, useWalletReady } from "../components/game/bits";
import { DrawnIcon, DrawnPart } from "../components/game/drawn";
import { NameEditor, NamePencil, PlayerName, useNaming } from "../components/game/names";
import { StatusBar } from "../components/StatusBar";
import { addressUrl, txUrl } from "../config";
import { isZeroHandle, noteOwnReceipt } from "../game/chain";
import { useAsync, useElapsed, useInterval, useTx } from "../game/hooks";
import { freePlayHatchOpen, isFirstGame } from "../game/model/career";
import { SEASON } from "../game/season/config";
import {
  chainNow,
  readBalanceHandle,
  readClaimed,
  readDripAmount,
  readIsOperator,
  readClosedWithTickets,
  readNextToClose,
  readNextToFinalize,
  readProjectedCarry,
  readPendingDeposits,
  readPhase,
  readPrizeOf,
  readPrizeTable,
  readRankedList,
  readSeasonPayouts,
  readSeasonInfo,
  readStandings,
  readTicketOf,
  readUncounted,
  readVaultParams,
  syncChainClock,
  type SeasonView,
  type StandingWithTicket,
  type VaultParams,
} from "../game/season/chain";
import { encryptValues } from "../fhe/api";
import {
  callTarget,
  closeSeason,
  depositFromReceipt,
  faucetTarget,
  ownBalance,
  paidProof,
  prepareWhenVisible,
  runTicket,
  tokenTarget,
  vaultTarget,
  type CloseProgress,
  type TicketRunDeps,
  type TicketTx,
} from "../game/season/flows";
import {
  closePlan,
  closedEntryText,
  closedLayout,
  nextSeasonClock,
  seasonEntry,
  type SeasonEntry,
  closedPoolLine,
  formatToken,
  formatTokenExact,
  formatTokenShort,
  lastCallText,
  lastFinishedSeason,
  myTicketState,
  nameSpot,
  myTicketText,
  pickSeasonToClose,
  poolNote,
  prizeGroups,
  rankedClock,
  rankedLayout,
  prizeNow,
  rankStandings,
  seasonAt,
  seasonStage,
  seasonWindow,
  rejectedText,
  shownSeason,
  stageText,
  ENCRYPTING_TEXT,
  earlierConfig,
  ticketLeftText,
  ticketRuleText,
  ticketStepText,
  ticketPlan,
  ticketResume,
  ticketRunMark,
  ticketRunStart,
  type RankedRow,
  type SeasonConfig,
  type StepState,
  type TicketFlow,
  type TicketRunStep,
  type VaultKind,
} from "../game/season/model";
import { relayConfirm } from "../game/season/relay";
import { useOwnCount } from "../game/season/useOwnCount";
import { confirm, sendPrepared } from "../game/tx";
import { useFirstGameOpen, useMine } from "../game/useMine";
import { playSound } from "../sound";
import { useIsGuest } from "../wallet/guest";
import { walletWords } from "../wallet/guestFlow";
import type { ConnectedWallet } from "../wallet/wallet";
import "../ranked.css";

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const nowSec = () => Math.floor(Date.now() / 1000);
const TOKEN = "test cUSDT";

type Overview = {
  params: VaultParams;
  open: boolean;
  season: number;
  info: SeasonView;
  rows: RankedRow<StandingWithTicket>[];
  prizes: bigint[];
  /** A closed season with prizes left to pay, else the vault's nextToClose (never an empty season). */
  toClose: number | null;
  /** The latest closed season that had tickets (skipped seasons never count; null beyond the look-back). */
  lastFinal: number | null;
  /** The pools of the empty seasons right before the open one, carried into it. */
  carry: bigint;
  /**
   * "closed": the season open on chain is past the config's entry limit. Then `season`, `info`, `rows` and `prizes`
   * are those of the last season players could enter (no ticket is sold, no open season of this vault is shown).
   */
  entry: SeasonEntry;
  /** When to read again: the end of the season open on chain, or the first season's opening. */
  rollAt: number;
};

async function loadOverview(cfg: SeasonConfig): Promise<Overview> {
  const [params, now] = await Promise.all([readVaultParams(cfg), syncChainClock()]);
  const at = seasonAt(now, params);
  const entry = seasonEntry(at, cfg);
  const season = entry.kind === "closed" ? entry.last : at.season;
  const [info, rows, prizes, next, nextClose, carry] = await Promise.all([
    readSeasonInfo(cfg, season),
    readStandings(cfg, season),
    readPrizeTable(cfg, season),
    readNextToFinalize(cfg),
    at.open ? readNextToClose(cfg) : Promise.resolve(null),
    entry.kind === "closed" ? Promise.resolve(0n) : readProjectedCarry(cfg, season),
  ]);
  // the last closed seasons that had tickets (bounded look-back; skipped seasons are remembered, not re-read)
  const closed = await readClosedWithTickets(cfg, next);
  const toClose = at.open ? pickSeasonToClose(closed, nextClose) : null;
  const rollAt = at.open ? seasonWindow(at.season, params).end : params.genesis;
  return { params, open: at.open, season, info, rows: rankStandings(rows), prizes, toClose, lastFinal: lastFinishedSeason(closed), carry, entry, rollAt };
}

export function Ranked() {
  if (!SEASON) return null;
  return <RankedSeason cfg={SEASON} />;
}

function RankedSeason({ cfg }: { cfg: SeasonConfig }) {
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  const ov = useAsync(() => loadOverview(cfg), [cfg.vault, tick]);
  // the standings follow the game: read again every 30 s
  useInterval(reload, 30_000, !!ov.data);
  const [now, setNow] = useState(chainNow());
  useInterval(() => setNow(chainNow()), 1000);
  const end = ov.data ? seasonWindow(ov.data.season, ov.data.params).end : 0;
  // the season turns over (or the first one opens): read the new one
  const rolled = !!ov.data && now >= ov.data.rollAt;
  useEffect(() => {
    if (rolled) reload();
  }, [rolled, reload]);

  if (ov.error && !ov.data) return <ErrorBox error={ov.error} onRetry={reload} />;
  if (!ov.data) return <Waiting reading text="Reading the season from Sepolia…" />;
  const d = ov.data;
  if (d.entry.kind === "closed") return <RankedClosed cfg={cfg} d={d} entry={d.entry} now={now} tick={tick} reload={reload} />;
  const lastCall = d.open ? lastCallText(end - now) : null;
  const poolExtra = poolNote({ seed: d.info.seed, carry: d.carry, closed: false });
  const lay = rankedLayout({ open: d.open, tickets: d.rows.length, lastFinal: d.lastFinal, earlier: cfg.earlier.length });
  const lastBeside = lay.lastBeside;
  const clock = rankedClock(now, d.params, d.season, d.open);
  return (
    <section className="page ranked">
      <header className="panel ranked-head">
        <h2>Ranked · Season {shownSeason(d.season, cfg.numberOffset)}</h2>
        <div className="ranked-stats">
          <span className="ranked-stat">
            <small>{clock.label}</small>
            <strong>{clock.text}</strong>
          </span>
          <span className="ranked-stat">
            <DrawnIcon name="icon-coin" className="ranked-stat-icon" />
            <small>Pool</small>
            <strong>
              {formatToken(d.info.pool)} <span className="unit">{TOKEN}</span>
            </strong>
          </span>
          <span className="ranked-stat">
            <DrawnIcon name="icon-ticket" className="ranked-stat-icon" />
            <small>Tickets</small>
            <strong>
              {d.info.confirmed}
              <span className="unit"> of {d.params.maxTickets}</span>
              {d.info.pendingTickets > 0 && <span className="unit"> + {d.info.pendingTickets} waiting for proof</span>}
            </strong>
          </span>
        </div>
        {lastCall && (
          <p className="ranked-lastcall" role="status">
            {lastCall}.
          </p>
        )}
        {d.open && poolExtra && <p className="small ranked-pool-note">Pool {poolExtra}.</p>}
        <p className="small ranked-note">
          <strong>Not real money: Sepolia test tokens.</strong>
          {cfg.trial && <> Trial instance (dev build): seasons of {Math.round(d.params.length / 60)} minutes.</>}
        </p>
      </header>

      <ul className="ranked-rule">
        <li>{ticketRuleText(d.params.price, d.params.careers, TOKEN)}</li>
        <li>The top half gets the ticket price back first; the rest of the pool goes to the top.</li>
        <li>Battles after the season ends do not count.</li>
      </ul>

      <div className="ranked-grid">
        {/* a new season with no ticket yet: the last finished one (its standings and payments) sits right beside the
            ticket button, not under everything */}
        <div className="ranked-main">
          <Standings rows={d.rows} prizes={d.prizes} careers={d.params.careers} />
          {lastBeside && <LastSeason cfg={cfg} season={d.lastFinal!} tick={tick} />}
          {lay.earlierBeside && cfg.earlier.map((e) => <EarlierLast key={e.vault} cfg={earlierConfig(cfg, e)} tick={tick} />)}
        </div>
        <div className="ranked-side">
          <YourPart cfg={cfg} ov={d} standings onChange={reload} />
          <Prizes prizes={d.prizes} confirmed={d.info.confirmed} />
        </div>
      </div>

      {d.toClose !== null && <CloseSeason key={d.toClose} cfg={cfg} season={d.toClose} onDone={reload} />}

      {d.lastFinal !== null && !lastBeside && <LastSeason cfg={cfg} season={d.lastFinal} tick={tick} />}
      {lay.earlierBelow && cfg.earlier.map((e) => <EarlierLast key={e.vault} cfg={earlierConfig(cfg, e)} tick={tick} />)}
    </section>
  );
}

/**
 * The vault's season open on chain is past the config's entry limit (seasonLastIndex): no ticket, no open season of
 * this vault. The headline names the next season players can enter (elsewhere) with its opening countdown; the last
 * season players could enter stays: its live standings and projected prizes until it is closed, its close control
 * (anyone), the player's lock-in, then its final table with the payout links.
 */
function RankedClosed({ cfg, d, entry, now, tick, reload }: { cfg: SeasonConfig; d: Overview; entry: Extract<SeasonEntry, { kind: "closed" }>; now: number; tick: number; reload: () => void }) {
  const lay = closedLayout({ last: entry.last, lastFinal: d.lastFinal, earlier: cfg.earlier.length });
  const clock = nextSeasonClock(now, entry.opensAt);
  return (
    <section className="page ranked">
      <header className="panel ranked-head">
        <h2>Ranked · Season {entry.nextShown}</h2>
        <div className="ranked-stats">
          <span className="ranked-stat">
            <small>{clock.label}</small>
            <strong>{clock.text}</strong>
          </span>
        </div>
        <p className="small ranked-pool-note">{closedEntryText(entry, now)}</p>
        <p className="small ranked-note">
          <strong>Not real money: Sepolia test tokens.</strong>
          {cfg.trial && <> Trial instance (dev build) with an entry limit: the last season players may enter is {entry.lastShown}.</>}
        </p>
      </header>

      <ul className="ranked-rule">
        <li>{ticketRuleText(d.params.price, d.params.careers, TOKEN)}</li>
        <li>The top half gets the ticket price back first; the rest of the pool goes to the top.</li>
        <li>Battles after the season ends do not count.</li>
      </ul>

      <div className="ranked-grid">
        <div className="ranked-main">
          {lay.liveStandings && <Standings rows={d.rows} prizes={d.prizes} careers={d.params.careers} title={`Season ${entry.lastShown} standings`} ended />}
          {lay.lastBeside && <LastSeason cfg={cfg} season={d.lastFinal!} tick={tick} />}
          {lay.earlierBeside && cfg.earlier.map((e) => <EarlierLast key={e.vault} cfg={earlierConfig(cfg, e)} tick={tick} />)}
        </div>
        <div className="ranked-side">
          <YourPart cfg={cfg} ov={d} standings={lay.liveStandings} onChange={reload} />
          {lay.prizes && <Prizes prizes={d.prizes} confirmed={d.info.confirmed} title={`Season ${entry.lastShown} prizes`} />}
        </div>
      </div>

      {d.toClose !== null && <CloseSeason key={d.toClose} cfg={cfg} season={d.toClose} onDone={reload} />}
    </section>
  );
}

// ---- standings -------------------------------------------------------------------------------------------------------

function Standings({ rows, prizes, careers, title = "Standings", ended = false }: { rows: RankedRow<StandingWithTicket>[]; prizes: bigint[]; careers: number; title?: string; ended?: boolean }) {
  const { wallet } = useWalletReady();
  const me = wallet?.account.toLowerCase();
  // the player names themself right beside their own row (the editor opens under the table)
  const naming = useNaming("player", wallet?.account ?? "");
  const ownRow = !!me && rows.some((r) => r.wallet.toLowerCase() === me);
  return (
    <div className="panel ranked-standings">
      <h3>{title}</h3>
      {rows.length === 0 ? (
        <p className="muted">{ended ? "No ticket in this season." : "No ticket yet this season."}</p>
      ) : (
        <div className="ranked-table-scroll">
          <table className="kv rows ranked-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Player</th>
                <th>Score</th>
                <th>Careers</th>
                <th>Prize now</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const mine = me === r.wallet.toLowerCase();
                const prize = prizeNow(prizes, r.rank);
                return (
                  <tr key={r.wallet} className={`${mine ? "mine" : ""} ${r.rank === null ? "unranked" : ""}`}>
                    <td className="ranked-rank">{r.rank ?? "–"}</td>
                    <td>
                      <PlayerName address={r.wallet} fallback={<span className="mono" title={r.wallet}>{short(r.wallet)}</span>} /> {mine && <span className="tag you-tag">You</span>}
                      {mine && <NamePencil naming={naming} className="ranked-name-pencil" />}
                      {r.rank === null && <span className="ranked-not-yet muted">not ranked yet</span>}
                    </td>
                    <td className="ranked-score">{r.scoreX2 / 2}</td>
                    <td>
                      {r.creatures.length}/{careers}{" "}
                      {r.creatures.map((id, i) => (
                        <span key={id}>
                          {i > 0 && " "}
                          <Link to={`/card/${id}`} className="ranked-card-link">
                            #{id}
                          </Link>
                        </span>
                      ))}
                    </td>
                    <td>{prize !== null && prize > 0n ? formatTokenExact(prize) : "–"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {ownRow && <NameEditor naming={naming} className="ranked-name-edit" />}
      <p className="small muted">Score: the game's career score over the counted careers. Ties: more Radiant cards, then fewer Scarred, then the earlier ticket. A ticket ranks once one of its careers has fought.</p>
    </div>
  );
}

// ---- the prize table ---------------------------------------------------------------------------------------------------

function Prizes({ prizes, confirmed, title = "Prizes" }: { prizes: bigint[]; confirmed: number; title?: string }) {
  const groups = prizeGroups(prizes);
  return (
    <div className="panel ranked-prizes">
      <h3>{title}</h3>
      {groups.length === 0 ? (
        <p className="muted small">The table fills in as tickets are bought.</p>
      ) : (
        <>
          <ol className="ranked-prize-list">
            {groups.map((g) => (
              <li key={g.label}>
                <span className="ranked-prize-rank">{g.label}</span>
                <span className="ranked-prize-amount">
                  {formatTokenExact(g.amount)} <span className="unit">{TOKEN}</span>
                </span>
              </li>
            ))}
          </ol>
          <p className="small muted">
            {confirmed === 1 ? "If the one ticket so far plays" : `If all ${confirmed} tickets so far play`}, with the pool as it is now.
          </p>
        </>
      )}
    </div>
  );
}

// ---- your part -------------------------------------------------------------------------------------------------------

type Mine = { claimed: boolean; drip: bigint; flow: TicketFlow; past: string | null };

/** `standings`: the live standings are on the page (the player with a row names themself there). */
function YourPart({ cfg, ov, standings, onChange }: { cfg: SeasonConfig; ov: Overview; standings: boolean; onChange: () => void }) {
  const { wallet, ready, wrongNetwork } = useWalletReady();
  if (!wallet)
    return (
      <div className="panel ranked-you">
        <h3>Your part</h3>
        <p>Connect a wallet or play as a guest (top right) to get test cUSDT and buy a ticket.</p>
      </div>
    );
  if (wrongNetwork)
    return (
      <div className="panel ranked-you">
        <h3>Your part</h3>
        <p>Your wallet is not on Sepolia.</p>
      </div>
    );
  return <YourWallet key={wallet.account} cfg={cfg} ov={ov} standings={standings} wallet={wallet} ready={ready} onChange={onChange} />;
}

/** The player's ticket of the season before the open one, in one line (null without one). */
async function pastLine(cfg: SeasonConfig, season: number, wallet: ConnectedWallet["account"]): Promise<string | null> {
  if (season < 0) return null;
  const [t, info] = await Promise.all([readTicketOf(cfg, season, wallet), readSeasonInfo(cfg, season)]);
  if (t.state === 0) return null;
  const prize = info.finalized && t.rank > 0 ? await readPrizeOf(cfg, season, wallet) : 0n;
  const state = myTicketState(t, info, prize);
  // a confirmed ticket not counted yet has its own "Lock in my score" line
  return state.kind === "confirmed" ? null : myTicketText(shownSeason(season, cfg.numberOffset), state, TOKEN);
}

function YourWallet({ cfg, ov, standings, wallet, ready, onChange }: { cfg: SeasonConfig; ov: Overview; standings: boolean; wallet: ConnectedWallet; ready: boolean; onChange: () => void }) {
  const guest = useIsGuest();
  const naming = useNaming("player", wallet.account);
  const words = walletWords(guest);
  const [tick, setTick] = useState(0);
  // entry closed: no ticket to buy or finish here; only the last enterable season's line (ov.season is that season)
  const closed = ov.entry.kind === "closed";
  const canBuy = ov.open && !closed;
  const mine = useAsync(async (): Promise<Mine> => {
    const [claimed, drip, t, past] = await Promise.all([
      readClaimed(cfg, wallet.account),
      readDripAmount(cfg),
      closed ? Promise.resolve(null) : readTicketOf(cfg, ov.season, wallet.account),
      closed ? pastLine(cfg, ov.season, wallet.account) : ov.open ? pastLine(cfg, ov.season - 1, wallet.account) : Promise.resolve(null),
    ]);
    return { claimed, drip, flow: t ? ticketResume(t) : { step: "none" }, past };
  }, [wallet.account, ov.season, closed, tick]);
  const own = useOwnCount(cfg, wallet, ready);
  // a ticket was just counted: read the season lines again
  const toCount = own.toCount.length;
  const prevToCount = useRef(toCount);
  useEffect(() => {
    if (toCount < prevToCount.current) {
      setTick((t) => t + 1);
      onChange();
    }
    prevToCount.current = toCount;
  }, [toCount, onChange]);
  const tx = useTx();
  const [busy, setBusy] = useState(false);
  /** The checklist of the last ticket run (kept after it ends, until the next action). */
  const [steps, setSteps] = useState<TicketRunStep[] | null>(null);
  const [since, setSince] = useState<number | undefined>(undefined);
  const secs = useElapsed(busy ? since : undefined);
  /** A payment that did not arrive: whether the faucet was already claimed (it decides what to do next). */
  const [rejected, setRejected] = useState<{ claimed: boolean } | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [elapsed, setElapsed] = useState<number | null>(null);
  const refresh = () => {
    setTick((t) => t + 1);
    onChange();
  };

  // balance (hidden again on reload: kept in this component only)
  const [balance, setBalance] = useState<bigint | null>(null);
  const [balBusy, setBalBusy] = useState(false);
  const [balErr, setBalErr] = useState<unknown>(null);
  const showBalance = async () => {
    setBalBusy(true);
    setBalErr(null);
    try {
      setBalance(await ownBalance(cfg, wallet));
    } catch (e) {
      setBalErr(e);
    } finally {
      setBalBusy(false);
    }
  };

  const drip = async () => {
    setErr(null);
    setSteps(null);
    setRejected(null);
    setElapsed(null);
    const r = await tx.run(wallet, "drip", [], faucetTarget(cfg));
    if (r) {
      setBalance(null);
      refresh();
    }
  };

  /**
   * The whole ticket from what the chain shows now (so a retry continues where the last run stopped): the faucet if
   * the wallet never held the token, the operator right, the buy, the proof and `confirm`; or only the proof of a
   * pending ticket. A guest sends back to back, a browser wallet one transaction per receipt (its `confirm` is sent by
   * the site's gas function, /api/confirm; only if that cannot, by the wallet).
   */
  const buy = async () => {
    const t0 = Date.now();
    setBusy(true);
    setErr(null);
    setRejected(null);
    setElapsed(null);
    setSince(t0);
    setSteps(null);
    tx.reset();
    try {
      const [claimed, isOperator, handle, t] = await Promise.all([
        readClaimed(cfg, wallet.account),
        // a "call" vault takes the price in the buy itself: no operator right to read
        cfg.kind === "call" ? Promise.resolve(true) : readIsOperator(cfg, wallet.account),
        readBalanceHandle(cfg, wallet.account),
        readTicketOf(cfg, ov.season, wallet.account),
      ]);
      const flow = ticketResume(t);
      const plan = ticketPlan({ ticket: flow, claimed, isOperator, hasBalanceHandle: !isZeroHandle(handle), kind: cfg.kind });
      if (plan.length === 0) return;
      setSteps(ticketRunStart(plan));
      const { paid } = await runTicket(plan, ticketDeps(cfg, wallet, guest, ov.params.price, (id, state, hash) => setSteps((r) => r && ticketRunMark(r, id, state, hash))), flow.step === "proof" ? { depositId: flow.depositId!, paid: flow.paid as `0x${string}` } : undefined);
      if (!paid) setRejected({ claimed: claimed || plan.includes("faucet") });
      playSound(paid ? "stamp" : "error");
      setElapsed(Math.round((Date.now() - t0) / 1000));
      setBalance(null);
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
      refresh();
    }
  };

  // a guest finishes its pending ticket by itself (once per visit; the button stays for a retry)
  const autoFinish = useRef(false);
  const pendingNow = mine.data?.flow.step === "proof";
  useEffect(() => {
    if (!guest || !ready || !canBuy || !pendingNow || busy || autoFinish.current) return;
    autoFinish.current = true;
    void buy();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guest, ready, canBuy, pendingNow, busy]);

  const m = mine.data;
  const hasTicket = m?.flow.step === "confirmed" || (!!steps && !busy && !err && !rejected && steps.every((x) => x.state === "done"));
  const pending = m?.flow.step === "proof";
  const myRow = ov.rows.find((r) => r.wallet.toLowerCase() === wallet.account.toLowerCase());
  const myPrize = myRow ? prizeNow(ov.prizes, myRow.rank) : null;
  const careersDone = myRow?.creatures.length ?? 0;
  return (
    <div className="panel ranked-you">
      <h3>Your part</h3>
      {/* no row of the player's own in the standings yet: the pencil and its short label here */}
      {nameSpot({ standings, ownRow: !!myRow }) === "panel" && naming.shown && (
        <div className="ranked-name">
          <NamePencil naming={naming} text={naming.current ?? "Set your name"} />
          <NameEditor naming={naming} />
        </div>
      )}
      <div className="ranked-balance">
        {balance !== null ? (
          <p className="ranked-balance-line">
            <DrawnIcon name="icon-coin" className="ranked-line-icon" />
            <strong>
              {formatToken(balance)} {TOKEN}
            </strong>
          </p>
        ) : (
          <button className="ranked-wide" onClick={() => void showBalance()} disabled={balBusy}>
            <DrawnIcon name="icon-coin" className="btn-icon" />
            {balBusy ? "Decrypting…" : "Show balance"}
          </button>
        )}
        <span className="small muted">Only you can read your balance.</span>
      </div>
      {balBusy && <Waiting text={words.permitBusy} />}
      {!!balErr && <ErrorBox error={balErr} onRetry={() => void showBalance()} />}

      {/* tickets of ended seasons that wait to be counted: a guest's is counted by itself, a browser wallet's on a click */}
      {own.toCount.map((s) => (
        <div key={s.season} className="ranked-lockin">
          <p>
            Season {s.shown} has ended. {own.guest ? "Your score is being locked in." : "Lock in your score before playing on."}
          </p>
          {!own.guest && (
            <button className="primary" onClick={() => void own.count(s.season)} disabled={!ready || own.busy}>
              {own.busy ? "Locking in…" : "Lock in my score"}
            </button>
          )}
        </div>
      ))}
      {own.line && <Waiting text={own.line.text} since={own.line.since} />}
      {own.tx.status && own.toCount.length > 0 && <StatusBar title="Lock in my score" status={own.tx.status} first="awaiting-signature" withDecrypt={false} />}
      {!!own.tx.error && !own.busy && own.toCount.length > 0 && <ErrorBox error={own.tx.error} />}
      {!!own.error && !own.busy && <ErrorBox error={own.error} onRetry={own.reload} />}

      {mine.error && !m ? <ErrorBox error={mine.error} onRetry={() => setTick((t) => t + 1)} /> : null}
      {!m ? (
        <Waiting reading text="Reading your ticket…" />
      ) : (
        <>
          {m.past && <p className="small ranked-past-line">{m.past}</p>}
          {!m.claimed && (
            <div className="row">
              <button className="ranked-wide" onClick={() => void drip()} disabled={!ready || busy || tx.busy}>
                Get {formatTokenShort(m.drip)} {TOKEN}
              </button>
            </div>
          )}
          {hasTicket ? (
            <div className="ranked-ticket">
              <p>
                <DrawnIcon name="icon-ticket" className="ranked-line-icon" /> <strong>{ticketLeftText(ov.params.careers, careersDone)}</strong>
              </p>
              <p>
                {careersDone} of {ov.params.careers} careers so far
                {myRow && myRow.rank !== null ? (
                  <>
                    {" "}
                    · rank {myRow.rank} · score {myRow.scoreX2 / 2}
                    {myPrize !== null && myPrize > 0n && (
                      <>
                        {" "}
                        · now {formatTokenExact(myPrize)} {TOKEN}
                      </>
                    )}
                  </>
                ) : (
                  myRow && " · not ranked yet: fight one battle"
                )}
                .
              </p>
              {canBuy && careersDone < ov.params.careers && <StartCareer account={wallet.account} />}
            </div>
          ) : canBuy ? (
            <div className="row">
              {pending && !busy ? (
                <button className="primary ranked-wide" onClick={() => void buy()} disabled={!ready || tx.busy}>
                  <DrawnIcon name="icon-ticket" className="btn-icon ranked-ticket-icon" />
                  Finish your ticket
                </button>
              ) : (
                <button className="primary ranked-wide" onClick={() => void buy()} disabled={!ready || busy || tx.busy}>
                  <DrawnIcon name="icon-ticket" className="btn-icon ranked-ticket-icon" />
                  {busy ? "Buying…" : `Buy a ticket · ${formatTokenShort(ov.params.price)} cUSDT`}
                </button>
              )}
            </div>
          ) : null}
        </>
      )}
      {steps && <TicketSteps steps={steps} running={busy} secs={secs} kind={cfg.kind} />}
      {rejected && <p className="notice error">{rejectedText(rejected.claimed)}</p>}
      {tx.status && <StatusBar title="Get test cUSDT" status={tx.status} first="awaiting-signature" withDecrypt={false} />}
      {!!err && !busy && <ErrorBox error={err} onRetry={() => void buy()} />}
      {!!tx.error && !err && <ErrorBox error={tx.error} />}
      {elapsed !== null && <p className="small muted">Finished in {elapsed} s.</p>}
    </div>
  );
}

/**
 * The chain calls of a ticket run for this wallet (game/season/flows.ts runTicket). A "call" vault: the buy is the
 * token's transfer-and-call with the price encrypted in the browser for the token and this wallet.
 */
function ticketDeps(cfg: SeasonConfig, wallet: ConnectedWallet, guest: boolean, price: bigint, on: TicketRunDeps["on"]): TicketRunDeps {
  const oneTx = cfg.kind === "call";
  const target = (x: TicketTx) => (x === "faucet" ? faucetTarget(cfg) : x === "operator" ? tokenTarget(cfg) : x === "buy" && oneTx ? callTarget(cfg) : vaultTarget(cfg));
  const call = (x: TicketTx, args: unknown[]): [string, unknown[]] =>
    x === "faucet"
      ? ["drip", []]
      : x === "operator"
        ? ["setOperator", [cfg.vault, nowSec() + 30 * 24 * 3600]]
        : x === "buy"
          ? oneTx
            ? ["confidentialTransferAndCall", args]
            : ["buyTicket", []]
          : ["confirm", args];
  // a lagging node may not have our previous block yet: these errors are the ones that block removes
  const lag: Record<TicketTx, string[]> = { faucet: [], operator: [], buy: ["NotOperator"], confirm: ["UnknownDeposit"] };
  return {
    backToBack: guest,
    encode: (x, args) => {
      const [fn, a] = call(x, args);
      const t = target(x);
      return { to: t.to, data: t.iface.encodeFunctionData(fn, a) };
    },
    prepare: (x, args) => {
      const [fn, a] = call(x, args);
      return prepareWhenVisible(wallet, target(x), fn, a, lag[x]);
    },
    send: async (p) => {
      const hash = await sendPrepared(wallet, p);
      playSound("tx-sent");
      return hash;
    },
    receipt: async (hash) => {
      const r = await confirm(hash);
      // reads that follow (the ticket, the standings) see this block at least
      noteOwnReceipt(r.blockNumber);
      playSound("tx-confirmed");
      return r;
    },
    deposit: (r) => depositFromReceipt(cfg, r),
    proof: (paid) => paidProof(paid),
    // a browser wallet: the site's gas function sends confirm (no wallet window); a guest sends its own
    relayConfirm: guest ? undefined : (deposit, p) => relayConfirm(cfg.vault, deposit, p),
    encryptBuy: oneTx
      ? async () => {
          const t0 = performance.now();
          const enc = await encryptValues({ values: [{ type: "euint64", value: price }], contractAddress: cfg.token, userAddress: wallet.account });
          console.info(`[season] ticket price encrypted in ${Math.round(performance.now() - t0)} ms`);
          return [cfg.vault, enc.handles[0], enc.inputProof, "0x"];
        }
      : undefined,
    on,
  };
}

const DOT: Record<StepState, string> = { done: "step-dot-done", active: "step-dot-active", encrypting: "step-dot-active", failed: "step-dot-active", todo: "step-dot-todo" };
const DOT_ALT: Record<StepState, string> = { done: "Done", active: "In progress", encrypting: "Encrypting", failed: "Failed", todo: "To do" };

/** The ticket run as one checklist: a drawn dot per step, its transaction on Etherscan once sent, one clock. */
function TicketSteps({ steps, running, secs, kind }: { steps: TicketRunStep[]; running: boolean; secs: number; kind: VaultKind }) {
  const text = ticketStepText(kind);
  return (
    <div className="ticket-run" aria-live="polite">
      <ol className="ticket-steps">
        {steps.map((x) => (
          <li key={x.id} className={`ticket-step ${x.state}`} aria-current={x.state === "active" ? "step" : undefined}>
            <DrawnPart name={DOT[x.state]} alt={DOT_ALT[x.state]} className="ticket-dot" />
            <span className="ticket-step-label">{text[x.id]}</span>
            {x.state === "encrypting" && <span className="ticket-tx small muted">{ENCRYPTING_TEXT}</span>}
            {x.hash && (
              <a className="ticket-tx small mono" href={txUrl(x.hash)} target="_blank" rel="noreferrer" title="This transaction on Etherscan">
                {short(x.hash)}
              </a>
            )}
          </li>
        ))}
      </ol>
      <p className="small muted ticket-run-note">
        A few Sepolia blocks: about half a minute.{running && secs > 0 && <span className="ticket-clock"> {secs} s</span>}
      </p>
    </div>
  );
}

/** The way to the next career: the Nest's free-play hatch, once the first game is over. */
function StartCareer({ account }: { account: string }) {
  const mine = useMine(account);
  const first = useFirstGameOpen(account);
  if (!mine.data || first.data === undefined) return null;
  // a career already running: on with it (its battles are what the ticket counts)
  const running = mine.data.find((r) => r.c.status === "active" && !r.c.seed && !isFirstGame(r.c));
  if (running)
    return (
      <Link className="button primary ranked-wide" to={`/setup/${running.c.id}`}>
        Continue career #{running.c.id} →
      </Link>
    );
  const canHatch = freePlayHatchOpen(
    mine.data.map((r) => r.c),
    first.data,
  );
  if (!canHatch)
    return (
      <p>
        Finish your first game first. <Link to="/nest">Go to the Nest</Link>
      </p>
    );
  return (
    <Link className="button primary ranked-wide" to="/nest">
      Start a career →
    </Link>
  );
}

// ---- closing -------------------------------------------------------------------------------------------------------

const STEP_TEXT: Record<CloseProgress["step"], string> = { confirm: "Proving payments", count: "Counting tickets", finalize: "Fixing the ranking", pay: "Paying prizes" };

function CloseSeason({ cfg, season, onDone }: { cfg: SeasonConfig; season: number; onDone: () => void }) {
  const { wallet, ready } = useWalletReady();
  const shown = shownSeason(season, cfg.numberOffset);
  const [tick, setTick] = useState(0);
  const state = useAsync(async () => {
    const [info, ph, pending, uncounted] = await Promise.all([readSeasonInfo(cfg, season), readPhase(cfg, season), readPendingDeposits(cfg, season), readUncounted(cfg, season)]);
    const stage = seasonStage(ph, info.pendingTickets);
    const plan = closePlan({
      ended: true,
      previousFinalized: true,
      finalized: info.finalized,
      pendingDeposits: pending.length,
      uncounted: uncounted.length,
      paidRanks: info.paidRanks,
      payable: info.finalized ? ph.total : 0,
    });
    return { info, stage, plan };
  }, [cfg.vault, season, tick]);
  const tx = useTx();
  const [busy, setBusy] = useState(false);
  const [line, setLine] = useState<{ text: string; since?: number } | null>(null);
  const [progress, setProgress] = useState<CloseProgress | null>(null);
  const [err, setErr] = useState<unknown>(null);

  const close = async () => {
    if (!wallet) return;
    setBusy(true);
    setErr(null);
    try {
      const ok = await closeSeason(
        cfg,
        wallet,
        season,
        tx.run,
        (text, since) => setLine(text ? { text, since } : null),
        setProgress,
      );
      if (ok) {
        playSound("stamp");
        onDone();
      }
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
      setTick((t) => t + 1);
    }
  };

  const s = state.data;
  return (
    <div className="panel ranked-close">
      <h3>Season {shown} has ended</h3>
      {!s ? (
        state.error ? <ErrorBox error={state.error} onRetry={state.reload} /> : <Waiting reading text={`Reading season ${shown}…`} />
      ) : (
        <>
          <p>
            {stageText(s.stage)} Pool {formatToken(s.info.pool)} {TOKEN}
            {s.info.pendingTickets > 0 ? `, ${s.info.pendingTickets} ticket${s.info.pendingTickets === 1 ? "" : "s"} waiting for proof` : ""}. Anyone can close it: the vault checks the
            ranking against the game and pays the prizes into the winners' encrypted balances.
          </p>
          {wallet ? (
            <button className="primary" onClick={() => void close()} disabled={!ready || busy || tx.busy}>
              {busy ? "Closing…" : `Close season ${shown}`}
            </button>
          ) : (
            <p className="muted small">Connect a wallet or play as a guest to close it.</p>
          )}
        </>
      )}
      {progress && (
        <p className="small ranked-progress">
          {STEP_TEXT[progress.step]}
          {progress.step === "count" || progress.step === "pay" ? `: ${progress.done} of ${progress.total}` : ""}
        </p>
      )}
      {line && <Waiting text={line.text} since={line.since} />}
      {tx.status && <StatusBar title={`Close season ${shown}`} status={tx.status} first="awaiting-signature" withDecrypt={false} />}
      {!!err && <ErrorBox error={err} onRetry={() => void close()} />}
      {!!tx.error && !err && !busy && <ErrorBox error={tx.error} onRetry={() => void close()} />}
    </div>
  );
}

// ---- the last closed season ------------------------------------------------------------------------------------------

/**
 * The last finished season of an earlier vault (after a switch; read only): its standings, prizes and payout links,
 * so results of seasons run there stay visible. Nothing while it has no finished season.
 */
function EarlierLast({ cfg, tick }: { cfg: SeasonConfig; tick: number }) {
  const last = useAsync(async () => lastFinishedSeason(await readClosedWithTickets(cfg, await readNextToFinalize(cfg))), [cfg.vault, tick]);
  if (last.error && last.data === undefined) return <ErrorBox error={last.error} onRetry={last.reload} />;
  if (last.data === undefined || last.data === null) return null;
  return <LastSeason cfg={cfg} season={last.data} tick={tick} earlier />;
}

function LastSeason({ cfg, season, tick, earlier = false }: { cfg: SeasonConfig; season: number; tick: number; earlier?: boolean }) {
  const { wallet } = useWalletReady();
  const shown = shownSeason(season, cfg.numberOffset);
  const me = wallet?.account.toLowerCase();
  const last = useAsync(async () => {
    // the ticket price only for a vault's first season, whose pool the line shows in parts (closedPoolLine); unread, the plain line
    const price = season === 0 ? readVaultParams(cfg).then((p) => p.price, () => null) : null;
    const [info, ranked, prizes] = await Promise.all([readSeasonInfo(cfg, season), readRankedList(cfg, season), readPrizeTable(cfg, season)]);
    return { info, ranked, prizes, price: await price };
  }, [cfg.vault, season, tick]);
  const d = last.data;
  // the closing and paying transactions (from the vault's events since the season ended): read again only when a
  // rank gets paid; while loading or on an error the table shows "paid" without a link
  const txs = useAsync(async () => (d ? readSeasonPayouts(cfg, season, d.info.end) : null), [cfg.vault, season, d?.info.paidRanks, !!d]);
  const pay = txs.data ?? null;
  return (
    <div className="panel ranked-past">
      <div className="ranked-past-head">
        <h3>Season {shown}: final</h3>
        <a href={`${addressUrl(cfg.vault)}#events`} target="_blank" rel="noreferrer" className="small">
          {earlier ? `The earlier vault ${short(cfg.vault)} on Etherscan` : "The vault's events on Etherscan"}
        </a>
      </div>
      {last.error && !d ? <ErrorBox error={last.error} onRetry={last.reload} /> : null}
      {!d ? (
        !last.error && <Waiting reading text={`Reading season ${shown}…`} />
      ) : (
        <>
          <p className="small">
            {closedPoolLine({ season, pool: d.info.pool, seed: d.info.seed, confirmed: d.info.confirmed, ranked: d.info.ranked, price: d.price }, TOKEN)}
            {pay?.finalized && (
              <>
                {" "}
                <a href={txUrl(pay.finalized)} target="_blank" rel="noreferrer">
                  Ranking fixed in this transaction ↗
                </a>
              </>
            )}
          </p>
          {d.ranked.length === 0 ? (
            <p className="small muted">No ticket was ranked: the pool went on to the next season.</p>
          ) : (
            <div className="ranked-table-scroll">
              <table className="kv rows ranked-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Player</th>
                    <th>Prize</th>
                    <th>Paid</th>
                  </tr>
                </thead>
                <tbody>
                  {d.ranked.map((w, i) => {
                    const rank = i + 1;
                    const prize = d.prizes[i] ?? 0n;
                    const mine = me === w.toLowerCase();
                    return (
                      <tr key={w} className={mine ? "mine" : ""}>
                        <td className="ranked-rank">{rank}</td>
                        <td>
                          <PlayerName address={w} fallback={<span className="mono" title={w}>{short(w)}</span>} /> {mine && <span className="tag you-tag">You</span>}
                        </td>
                        <td>{prize > 0n ? formatTokenExact(prize) : "–"}</td>
                        <td className="small">
                          {prize === 0n ? (
                            ""
                          ) : rank > d.info.paidRanks ? (
                            "waiting"
                          ) : pay?.paid.get(rank) ? (
                            <a href={txUrl(pay.paid.get(rank)!)} target="_blank" rel="noreferrer" title="The payment on Etherscan">
                              paid ↗
                            </a>
                          ) : (
                            "paid"
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {d.ranked.length > 0 && <p className="small muted">Prizes are paid into the winners' encrypted balances.</p>}
        </>
      )}
    </div>
  );
}
