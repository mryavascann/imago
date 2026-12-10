// Ranked season (/ranked, behind the village's Ranked gate when a season vault is configured): the open season's
// clock, pool and tickets, the rule in three lines, the standings exactly as the vault ranks them (with the prize each
// paying rank would get from the pool right now), the player's own part (test cUSDT balance, faucet, the guided ticket,
// the careers it counts), closing an ended season (anyone), and the closed seasons with their winners.
// Everything but "your part" is readable without a wallet.
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { ErrorBox, Waiting, useWalletReady } from "../components/game/bits";
import { DrawnIcon } from "../components/game/drawn";
import { StatusBar } from "../components/StatusBar";
import { txUrl } from "../config";
import { useAsync, useInterval, useTx } from "../game/hooks";
import { prepareGameTx } from "../game/tx";
import { sleep } from "../lib/time";
import { withRead } from "../chain/rpc";
import { freePlayHatchOpen } from "../game/model/career";
import { SEASON } from "../game/season/config";
import {
  readClaimed,
  readClosedSeasons,
  readIsOperator,
  readPendingDeposits,
  readDepositHandle,
  readSeasonInfo,
  readStandings,
  readTicketOf,
  readVaultParams,
  readWinners,
  mapLimited,
  type SeasonInfo,
  type VaultParams,
} from "../game/season/chain";
import { depositFromReceipt, faucetTarget, ownBalance, paidProof, RANKING_CHANGED, tokenTarget, vaultTarget } from "../game/season/flows";
import {
  countdownText,
  formatToken,
  initialTicketFlow,
  prizeSplit,
  rankStandings,
  seasonAt,
  seasonWindow,
  ticketFlowStep,
  ticketResume,
  type SeasonConfig,
  type StandingRow,
  type TicketFlow,
} from "../game/season/model";
import { useFirstGameOpen, useMine } from "../game/useMine";
import { playSound } from "../sound";
import { useIsGuest } from "../wallet/guest";
import { walletWords } from "../wallet/guestFlow";
import type { ConnectedWallet } from "../wallet/wallet";
import "../ranked.css";

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const nowSec = () => Math.floor(Date.now() / 1000);
/**
 * Seconds the chain's clock (the latest block's timestamp, which the vault uses) is behind this device's clock: the
 * season turns over, and a close is offered, only when the chain agrees.
 */
let chainLag = 0;
const chainNow = () => nowSec() - chainLag;
const TOKEN = "test cUSDT";

type Overview = {
  params: VaultParams;
  open: boolean;
  season: number;
  info: SeasonInfo;
  rows: StandingRow[];
  /** The oldest ended season that is not closed (seasons close in order), if any. */
  toClose: SeasonInfo | null;
};

async function loadOverview(cfg: SeasonConfig): Promise<Overview> {
  const params = await readVaultParams(cfg);
  const block = await withRead((p) => p.getBlock("latest"));
  if (block) chainLag = Math.max(0, nowSec() - block.timestamp);
  const at = seasonAt(chainNow(), params);
  const season = at.season;
  const [info, rows] = await Promise.all([readSeasonInfo(cfg, season), readStandings(cfg, season)]);
  // the oldest unclosed season before this one: walk back until a closed one (or season 0)
  let toClose: SeasonInfo | null = null;
  if (at.open) {
    for (let j = season - 1, k = 0; j >= 0 && k < 60; j--, k++) {
      const s = await readSeasonInfo(cfg, j);
      if (s.closed) break;
      toClose = s;
    }
  }
  return { params, open: at.open, season, info, rows: rankStandings(rows), toClose };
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
  // the season turns over: read the new one
  const rolled = !!ov.data && ov.data.open && now >= end;
  useEffect(() => {
    if (rolled) reload();
  }, [rolled, reload]);

  if (ov.error && !ov.data) return <ErrorBox error={ov.error} onRetry={reload} />;
  if (!ov.data) return <Waiting reading text="Reading the season from Sepolia…" />;
  const d = ov.data;
  const prizes = prizeSplit(d.info.pool, d.rows.length);
  return (
    <section className="page ranked">
      <header className="panel ranked-head">
        <h2>Ranked · Season {d.season}</h2>
        <div className="ranked-stats">
          <span className="ranked-stat">
            <small>Time left</small>
            <strong>{d.open ? countdownText(end - now) : "opens soon"}</strong>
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
              {d.info.pendingTickets > 0 && <span className="unit"> + {d.info.pendingTickets} waiting for proof</span>}
            </strong>
          </span>
        </div>
        {cfg.trial && <p className="small muted ranked-trial">Trial instance (dev build): seasons of {Math.round(d.params.length / 60)} minutes.</p>}
      </header>

      <ul className="ranked-rule">
        <li>
          Ticket: {formatToken(d.params.price)} {TOKEN}. 85% goes to the pool, 10% to the treasury, 5% to the next season.
        </li>
        <li>Your next {d.params.careers} careers after the ticket count. Prizes come only from tickets; nothing is minted.</li>
        <li>
          <strong>Not real money: Sepolia test tokens.</strong>
        </li>
      </ul>

      <div className="ranked-grid">
        <Standings rows={d.rows} prizes={prizes} careers={d.params.careers} />
        <YourPart cfg={cfg} ov={d} onChange={reload} />
      </div>

      {d.toClose && <CloseSeason cfg={cfg} target={d.toClose} onDone={reload} />}

      <PastSeasons cfg={cfg} tick={tick} />
    </section>
  );
}

// ---- standings -------------------------------------------------------------------------------------------------------

function Standings({ rows, prizes, careers }: { rows: StandingRow[]; prizes: bigint[]; careers: number }) {
  const { wallet } = useWalletReady();
  const me = wallet?.account.toLowerCase();
  return (
    <div className="panel ranked-standings">
      <h3>Standings</h3>
      {rows.length === 0 ? (
        <p className="muted">No ticket yet this season.</p>
      ) : (
        <div className="ranked-table-scroll">
          <table className="kv rows ranked-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Wallet</th>
                <th>Score</th>
                <th>Careers</th>
                <th>Prize now</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const mine = me === r.wallet.toLowerCase();
                return (
                  <tr key={r.wallet} className={mine ? "mine" : ""}>
                    <td className="ranked-rank">{i + 1}</td>
                    <td>
                      <span className="mono">{short(r.wallet)}</span> {mine && <span className="tag you-tag">You</span>}
                    </td>
                    <td className="ranked-score">{r.scoreX2 / 2}</td>
                    <td>
                      {r.counted.length}/{careers}{" "}
                      {r.counted.map((id) => (
                        <Link key={id} to={`/card/${id}`} className="ranked-card-link">
                          #{id}
                        </Link>
                      ))}
                    </td>
                    <td>{prizes[i] !== undefined ? `${formatToken(prizes[i]!)}` : "–"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="small muted">Score: the game's career score summed over the counted careers. Ties: more Radiant cards, then fewer Scarred, then the earlier ticket.</p>
    </div>
  );
}

// ---- your part -------------------------------------------------------------------------------------------------------

type Mine = { claimed: boolean; isOperator: boolean; flow: TicketFlow };

function YourPart({ cfg, ov, onChange }: { cfg: SeasonConfig; ov: Overview; onChange: () => void }) {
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
  return <YourWallet key={wallet.account} cfg={cfg} ov={ov} wallet={wallet} ready={ready} onChange={onChange} />;
}

function YourWallet({ cfg, ov, wallet, ready, onChange }: { cfg: SeasonConfig; ov: Overview; wallet: ConnectedWallet; ready: boolean; onChange: () => void }) {
  const guest = useIsGuest();
  const words = walletWords(guest);
  const [tick, setTick] = useState(0);
  const mine = useAsync(async (): Promise<Mine> => {
    const [claimed, isOperator, t] = await Promise.all([readClaimed(cfg, wallet.account), readIsOperator(cfg, wallet.account), readTicketOf(cfg, ov.season, wallet.account)]);
    return { claimed, isOperator, flow: ticketResume(t) };
  }, [wallet.account, ov.season, tick]);
  const tx = useTx();
  const [busy, setBusy] = useState(false);
  const [line, setLine] = useState<{ text: string; since?: number } | null>(null);
  const [result, setResult] = useState<"confirmed" | "rejected" | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [elapsed, setElapsed] = useState<number | null>(null);
  const t0 = useRef(0);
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
    const r = await tx.run(wallet, "drip", [], faucetTarget(cfg));
    if (r) {
      setBalance(null);
      refresh();
    }
  };

  /** The proof, then `confirm`: from a buy just sent, or from a pending ticket found after a reload. */
  const finish = async (s: TicketFlow) => {
    setLine({ text: "Waiting for the proof that the payment arrived…", since: Date.now() });
    const p = await paidProof(s.paid as `0x${string}`);
    s = ticketFlowStep(s, { type: "proof", value: p.value });
    setLine({ text: p.value ? "The payment arrived. Recording the ticket…" : "The payment did not arrive. Recording that…" });
    const args = [s.depositId, p.cleartexts, p.proof];
    await untilVisible(wallet, cfg, "confirm", args, "UnknownDeposit");
    const r = await tx.run(wallet, "confirm", args, vaultTarget(cfg));
    if (!r) return;
    s = ticketFlowStep(s, { type: "confirmed" });
    setResult(s.step === "confirmed" ? "confirmed" : "rejected");
    playSound(s.step === "confirmed" ? "stamp" : "error");
    setElapsed(Math.round((Date.now() - t0.current) / 1000));
    setBalance(null);
    refresh();
  };

  const run = async (from: TicketFlow) => {
    setBusy(true);
    setErr(null);
    setResult(null);
    setElapsed(null);
    t0.current = Date.now();
    try {
      let s = from;
      if (s.step === "operator") {
        setLine({ text: "Letting the season take the ticket price from your balance (for one hour)…" });
        const r = await tx.run(wallet, "setOperator", [cfg.vault, nowSec() + 3600], tokenTarget(cfg));
        if (!r) return;
        s = ticketFlowStep(s, { type: "operator-done" });
        // a load-balanced RPC node may not have the operator block yet: the buy's estimate would say NotOperator
        await untilVisible(wallet, cfg, "buyTicket", [], "NotOperator");
      }
      if (s.step === "buying") {
        setLine({ text: "Buying the ticket…" });
        const r = await tx.run(wallet, "buyTicket", [], vaultTarget(cfg));
        if (!r) return;
        const dep = depositFromReceipt(cfg, r);
        if (!dep) throw new Error("The ticket's receipt has no deposit.");
        s = ticketFlowStep(s, { type: "bought", ...dep });
      }
      if (s.step === "proof") await finish(s);
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
      setLine(null);
    }
  };

  const m = mine.data;
  const hasTicket = m?.flow.step === "confirmed";
  const pending = m?.flow.step === "proof";
  const myRow = ov.rows.findIndex((r) => r.wallet.toLowerCase() === wallet.account.toLowerCase());
  return (
    <div className="panel ranked-you">
      <h3>Your part</h3>
      <div className="ranked-balance">
        <DrawnIcon name="icon-coin" className="ranked-line-icon" />
        {balance !== null ? (
          <strong>
            {formatToken(balance)} {TOKEN}
          </strong>
        ) : (
          <button onClick={() => void showBalance()} disabled={balBusy}>
            {balBusy ? "Decrypting…" : "Show my balance"}
          </button>
        )}
        <span className="small muted">Only you can read your balance.</span>
      </div>
      {balBusy && <Waiting text={words.permitBusy} />}
      {!!balErr && <ErrorBox error={balErr} onRetry={() => void showBalance()} />}

      {mine.error && !m ? <ErrorBox error={mine.error} onRetry={() => setTick((t) => t + 1)} /> : null}
      {!m ? (
        <Waiting reading text="Reading your ticket…" />
      ) : (
        <>
          {!m.claimed && (
            <div className="row">
              <button onClick={() => void drip()} disabled={!ready || busy || tx.busy}>
                Get 50 {TOKEN}
              </button>
            </div>
          )}
          {hasTicket || result === "confirmed" ? (
            <div className="ranked-ticket">
              <p>
                <DrawnIcon name="icon-ticket" className="ranked-line-icon" /> <strong>Your ticket counts your next {ov.params.careers} careers.</strong>
                {myRow >= 0 && (
                  <>
                    {" "}
                    Rank {myRow + 1} · score {ov.rows[myRow]!.scoreX2 / 2} · {ov.rows[myRow]!.counted.length}/{ov.params.careers} careers.
                  </>
                )}
              </p>
              <StartCareer account={wallet.account} />
            </div>
          ) : ov.open ? (
            <div className="row">
              {pending && !busy ? (
                <button className="primary" onClick={() => void run(m.flow)} disabled={!ready}>
                  Finish your ticket
                </button>
              ) : (
                <button className="primary" onClick={() => void run(initialTicketFlow({ ticket: "none", isOperator: m.isOperator }))} disabled={!ready || busy || tx.busy}>
                  <DrawnIcon name="icon-ticket" className="btn-icon" /> {busy ? "Buying…" : `Buy a ticket (${formatToken(ov.params.price)} ${TOKEN})`}
                </button>
              )}
            </div>
          ) : null}
          {result === "rejected" && <p className="notice error">The payment did not arrive: no ticket. Get test cUSDT and try again.</p>}
        </>
      )}
      {line && <Waiting text={line.text} since={line.since} />}
      {tx.status && <StatusBar title={busy ? "Ticket" : "Transaction"} status={tx.status} first="awaiting-signature" withDecrypt={false} />}
      {!!err && <ErrorBox error={err} onRetry={() => setTick((t) => t + 1)} retryLabel="Read again" />}
      {!!tx.error && !err && <ErrorBox error={tx.error} />}
      {elapsed !== null && <p className="small muted">Finished in {elapsed} s.</p>}
    </div>
  );
}

/**
 * Right after our own transaction a load-balanced RPC node may not have its block yet: an estimate there fails with
 * the error the new state removes (`NotOperator` before the operator block, `UnknownDeposit` before the buy block).
 * Waits (up to ~20 s) until the estimate of `fn` no longer fails with `code`; any other answer goes on to the send.
 */
async function untilVisible(w: ConnectedWallet, cfg: SeasonConfig, fn: string, args: unknown[], code: string) {
  for (let k = 0; k < 12; k++) {
    try {
      await prepareGameTx(w, fn, args, vaultTarget(cfg));
      return;
    } catch (e) {
      if ((e as { code?: string }).code !== code) return;
      await sleep(1_700);
    }
  }
}

/** The way to the next career: the Nest's free-play hatch, once the first game is over. */
function StartCareer({ account }: { account: string }) {
  const mine = useMine(account);
  const first = useFirstGameOpen(account);
  if (!mine.data || first.data === undefined) return null;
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
    <Link className="button primary" to="/nest">
      Start a career →
    </Link>
  );
}

// ---- closing -------------------------------------------------------------------------------------------------------

function CloseSeason({ cfg, target, onDone }: { cfg: SeasonConfig; target: SeasonInfo; onDone: () => void }) {
  const { wallet, ready } = useWalletReady();
  const tx = useTx();
  const [busy, setBusy] = useState(false);
  const [line, setLine] = useState<{ text: string; since?: number } | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [changed, setChanged] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  const close = async () => {
    if (!wallet) return;
    setBusy(true);
    setErr(null);
    setChanged(false);
    try {
      const pending = await readPendingDeposits(cfg, target.season);
      for (const id of pending) {
        setLine({ text: `Resolving a payment of season ${target.season}: waiting for its proof…`, since: Date.now() });
        const p = await paidProof(await readDepositHandle(cfg, id));
        setLine({ text: `Recording that payment (${p.value ? "it arrived" : "it did not arrive"})…` });
        const r = await tx.run(wallet, "confirm", [id, p.cleartexts, p.proof], vaultTarget(cfg));
        if (!r) return;
      }
      setLine({ text: "Computing the ranking from the chain…" });
      const ranked = rankStandings(await readStandings(cfg, target.season)).map((r) => r.wallet);
      setLine({ text: `Closing season ${target.season} and paying the prizes…` });
      const r = await tx.run(wallet, "closeSeason", [target.season, ranked], vaultTarget(cfg));
      if (!r) return;
      playSound("stamp");
      setDone(r.hash);
      onDone();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
      setLine(null);
    }
  };

  // the standings moved between the ranking and the close: offer it again with a fresh ranking
  const code = tx.error?.code;
  useEffect(() => {
    if (code && RANKING_CHANGED.has(code)) setChanged(true);
  }, [code]);

  return (
    <div className="panel ranked-close">
      <h3>Season {target.season}: ended, waiting to be closed</h3>
      <p>
        Pool {formatToken(target.pool)} {TOKEN} · {target.confirmed} ticket{target.confirmed === 1 ? "" : "s"}
        {target.pendingTickets > 0 ? ` · ${target.pendingTickets} waiting for proof` : ""}. Anyone can close it: the vault checks the ranking against the game and pays the prizes into the
        winners' encrypted balances in the same transaction.
      </p>
      {wallet ? (
        <button className="primary" onClick={() => void close()} disabled={!ready || busy || tx.busy}>
          {busy ? "Closing…" : changed ? `Close season ${target.season} (ranking computed again)` : `Close season ${target.season}`}
        </button>
      ) : (
        <p className="muted small">Connect a wallet or play as a guest to close it.</p>
      )}
      {changed && !busy && <p className="small">The standings changed while closing. The ranking will be computed again.</p>}
      {line && <Waiting text={line.text} since={line.since} />}
      {tx.status && <StatusBar title={`Close season ${target.season}`} status={tx.status} first="awaiting-signature" withDecrypt={false} />}
      {!!err && <ErrorBox error={err} onRetry={() => void close()} />}
      {!!tx.error && !err && !changed && <ErrorBox error={tx.error} />}
      {done && (
        <p className="small">
          Closed.{" "}
          <a href={txUrl(done)} target="_blank" rel="noreferrer">
            Closing transaction on Etherscan
          </a>
        </p>
      )}
    </div>
  );
}

// ---- past seasons ------------------------------------------------------------------------------------------------------

const PAST_SHOWN = 8;

function PastSeasons({ cfg, tick }: { cfg: SeasonConfig; tick: number }) {
  const { wallet } = useWalletReady();
  const me = wallet?.account.toLowerCase();
  const past = useAsync(async () => {
    const closed = (await readClosedSeasons(cfg)).slice(0, PAST_SHOWN);
    const winners = await mapLimited(closed, 3, (c) => readWinners(cfg, c.season));
    return closed.map((c, i) => ({ ...c, winners: winners[i]! }));
  }, [cfg.vault, tick]);
  return (
    <div className="panel ranked-past">
      <h3>Past seasons</h3>
      {past.error && !past.data ? <ErrorBox error={past.error} onRetry={past.reload} /> : null}
      {!past.data ? (
        !past.error && <Waiting reading text="Reading the closed seasons…" />
      ) : past.data.length === 0 ? (
        <p className="muted">No season closed yet.</p>
      ) : (
        <ol className="ranked-past-list">
          {past.data.map((s) => (
            <li key={s.season}>
              <div className="ranked-past-head">
                <strong>Season {s.season}</strong>
                <span>
                  {s.tickets} ticket{s.tickets === 1 ? "" : "s"} · pool {formatToken(s.pool)} {TOKEN}
                </span>
                <a href={txUrl(s.txHash)} target="_blank" rel="noreferrer" className="small">
                  Closing transaction
                </a>
              </div>
              {s.winners.length > 0 ? (
                <ol className="ranked-winners">
                  {s.winners.map((w, i) => (
                    <li key={w.wallet}>
                      {i + 1}. <span className="mono">{short(w.wallet)}</span> {me === w.wallet.toLowerCase() && <span className="tag you-tag">You</span>}{" "}
                      <strong>
                        {formatToken(w.amount)} {TOKEN}
                      </strong>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="small muted">No ticket: the pool went on to the next season.</p>
              )}
            </li>
          ))}
        </ol>
      )}
      {past.data && past.data.some((s) => s.winners.length > 0) && <p className="small muted">Prizes were paid into the winners' encrypted balances.</p>}
    </div>
  );
}
