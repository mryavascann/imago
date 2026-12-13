// Hall (/hall, and /watch for replays): finished careers verified from chain data alone. Two boards:
// "Hall of verified careers" (only careers verified 6/6, ranked by career score; ties: the earlier finish ranks
// higher; every row tagged First game / Free play) and "Replays" (what /watch always showed: the careers, their
// verification and every battle replayed). Ranked seasons are "Coming next" and not shown here.
import { useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import { CopyNote, CreatureStill, ErrorBox, Waiting, useArtName, useWalletReady } from "../components/game/bits";
import { ClassStamp, DrawnIcon, DrawnPart } from "../components/game/drawn";
import { PlayerName } from "../components/game/names";
import { uiUrl, useUi } from "../art/ui";
import { useAsync, type Async } from "../game/hooks";
import { artOf, formatX2 } from "../game/model/career";
import { rankHall, type HallFilter } from "../game/model/hall";
import { careersFromEvents, showcase, type WatchCareer, type WatchCreature } from "../game/model/watch";
import { scanWatchEvents, type ScanProgress } from "../game/watchData";
import { Watch } from "./Watch";
import { SEASON } from "../game/season/config";

export type WatchData = { careers: WatchCareer[]; best: WatchCareer | null; head: number; /** the saved copy's last block when it was used */ copyTo: number | null };

let cached: WatchData | null = null;

/** Forget the events read this visit (after a publish): the Hall reads them again on its next visit. */
export function invalidateWatchData() {
  cached = null;
}

/** The game's events read once per visit (Hall and Replays share them); "Read new blocks" reads again. */
export function useWatchData(): Async<WatchData> & { progress: ScanProgress | null } {
  const [progress, setProgress] = useState<ScanProgress | null>(null);
  const [fresh, setFresh] = useState(0);
  const a = useAsync(async () => {
    if (cached && fresh === 0) return cached;
    const scan = await scanWatchEvents(setProgress);
    const careers = careersFromEvents(scan.events);
    cached = { careers, best: showcase(careers), head: scan.head, copyTo: scan.copyTo };
    return cached;
  }, [fresh]);
  return { ...a, reload: () => setFresh((n) => n + 1), progress };
}

export function Hall() {
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const replays = pathname.startsWith("/watch") || params.has("creature") || params.has("career");
  const data = useWatchData();
  return (
    <section className="page hall">
      <div className="tabs" role="tablist" aria-label="Hall">
        <button role="tab" aria-selected={!replays} className={!replays ? "on" : ""} onClick={() => navigate("/hall")}>
          <DrawnIcon name={["icon-leaderboard", "icon-trophy"]} /> Hall of verified careers
        </button>
        <button role="tab" aria-selected={replays} className={replays ? "on" : ""} onClick={() => navigate("/watch")}>
          <DrawnIcon name={["icon-history", "icon-nav-watch"]} /> Replays
        </button>
      </div>
      {replays ? <Watch data={data} /> : <Ranking data={data} />}
    </section>
  );
}

/** The mode of a career: the drawn FIRST GAME badge, or a plain pill for free play. */
function ModeTag({ mode }: { mode: "firstGame" | "free" }) {
  const ui = useUi();
  if (mode === "firstGame" && uiUrl(ui, "badge-first-game")) return <DrawnPart name="badge-first-game" alt="First game" className="mode-badge" />;
  return <span className="tag">{mode === "firstGame" ? "First game" : "Free play"}</span>;
}

const FILTERS: [HallFilter, string][] = [
  ["all", "All"],
  ["firstGame", "First game"],
  ["free", "Free play"],
];

/** The creature as its card shows it: the still in its class look. */
function HallPortrait({ creature }: { creature?: WatchCreature }) {
  if (!creature) return <span className="hall-portrait" />;
  const art = artOf(creature);
  return (
    <span className="hall-portrait" aria-hidden="true">
      <CreatureStill refx={art.ref} look={art.look} size={52} />
    </span>
  );
}

/** "Thornspring #22", the name its card uses. */
function HallName({ creature, id }: { creature?: WatchCreature; id: number }) {
  const name = useArtName(creature ? artOf(creature).ref : { kind: "hatchling" });
  return (
    <strong>
      {creature ? name : "Creature"} #{id}
    </strong>
  );
}

function Ranking({ data }: { data: ReturnType<typeof useWatchData> }) {
  const { wallet } = useWalletReady();
  const [filter, setFilter] = useState<HallFilter>("all");
  if (data.error && !data.data) return <ErrorBox error={data.error} onRetry={data.reload} />;
  if (!data.data)
    return (
      <Waiting
        text={
          data.progress
            ? `Reading the game's events from Sepolia (blocks ${data.progress.from.toLocaleString("en-US")}–${data.progress.to.toLocaleString("en-US")} of ${data.progress.head.toLocaleString("en-US")})…`
            : "Reading the game's events from Sepolia…"
        }
      />
    );
  const rows = rankHall(data.data.careers, filter);
  const byId = new Map(data.data.careers.map((c) => [c.creature.id, c.creature]));
  const me = wallet?.account.toLowerCase();
  return (
    <>
      <p className="lead">
        Finished careers whose six battles were all recomputed in your browser from published chain data and matched the chain. Ranked by career score (wins
        + card); on a tie, the career that finished first ranks higher.
      </p>
      {data.data.copyTo !== null && <CopyNote toBlock={data.data.copyTo} />}
      <div className="row filter-row" role="group" aria-label="Mode">
        {FILTERS.map(([f, label]) => (
          <button key={f} className={filter === f ? "on" : ""} aria-pressed={filter === f} onClick={() => setFilter(f)}>
            {label}
          </button>
        ))}
      </div>
      {rows.length === 0 ? (
        <div className="panel">
          <p>No career verified 6/6 {filter === "all" ? "yet" : "in this mode yet"}. A player enters the Hall by finishing a career and publishing its proof from its card.</p>
        </div>
      ) : (
        <ol className="hall-list stagger">
          {rows.map((r, i) => (
            <li key={r.creatureId} className={`hall-row panel slim rank-${r.rank} ${me && r.owner.toLowerCase() === me ? "mine" : ""}`} style={{ "--i": i } as React.CSSProperties}>
              <span className="hall-rank">{r.rank}</span>
              <HallPortrait creature={byId.get(r.creatureId)} />
              <span className="hall-who">
                <HallName creature={byId.get(r.creatureId)} id={r.creatureId} />
                {me && r.owner.toLowerCase() === me && <span className="tag you-tag">You</span>}
                <ModeTag mode={r.mode} />
                <PlayerName address={r.owner} className="small" fallback={<span className="muted small mono" title={r.owner}>{r.owner.slice(0, 8)}…</span>} />
              </span>
              <span className="hall-class">{r.cls !== "none" ? <ClassStamp cls={r.cls} className="hall-stamp" /> : <span className="muted">unevolved</span>}</span>
              <span className="hall-score">
                <small>score</small> {formatX2(r.scoreX2)}
              </span>
              <span className="hall-actions">
                <Link className="button" to={`/watch?creature=${r.creatureId}`}>
                  Replay
                </Link>
                <Link className="button" to={`/card/${r.creatureId}`}>
                  Card
                </Link>
              </span>
            </li>
          ))}
        </ol>
      )}
      <p className="muted small">
        Events read up to block {data.data.head.toLocaleString("en-US")}.{" "}
        <button className="link" onClick={data.reload}>
          Read new blocks
        </button>{" "}
        {SEASON ? (
          <>
            · Ranked seasons: <Link to="/ranked">{SEASON.lastIndex === undefined ? "open the current season" : "see the seasons"}</Link>.
          </>
        ) : (
          "· Ranked seasons with tickets and a prize pool: coming next, not open yet."
        )}
      </p>
    </>
  );
}
