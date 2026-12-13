// How to play (/how-to-play): first the core idea in the four drawn steps of the village's "How it works" card
// (components/game/HowItWorks.tsx), then the detail: the first game as every new wallet plays it (training rivals,
// hearts, the evolution gate, end-of-life evolution, Finish and "6/6 verified", optional publication, /watch), the three outcomes, what is
// hidden from whom, and how the game runs without a game server. Short and visual, with the game's own drawings and
// drawn UI parts. Rule numbers come from @imago/rules. An in-game panel: the text is split into pages (drawn back/next
// buttons, step dots, left/right arrow keys, ?step=n in the address), each page sized to fit the window without scrolling.
import { cardValueX2, lastEvolutionBattle, LIFESPAN, MODES, SETUP_BUDGET, STAT_MAX } from "@imago/rules";
import { useEffect, useRef, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import { arenaUrl, type CreatureRef, type Element } from "../art/manifest";
import { uiUrl, useUi } from "../art/ui";
import { EvolutionOutcomes } from "../components/game/arena/EvolutionReveal";
import { ClassStamp, DrawnIcon, DrawnPart, StatIcon } from "../components/game/drawn";
import { HowSteps } from "../components/game/HowItWorks";
import { HOW_FOOT } from "../game/model/howItWorks";
import { markHowCardDone } from "../game/localState";
import { NatureGuide } from "../components/game/NatureGuide";
import { FIRST_GAME_HEARTS_LINE } from "../game/model/terms";
import { DISCLAIMER, REPO_LINK, REPO_URL } from "../game/model/disclaimer";
import { RuleCard } from "../components/game/RuleCard";
import { Term } from "../components/game/Term";
import { Still, useManifest } from "../components/Sprite";
import { formatX2 } from "../game/model/career";
import { useStartPlaying } from "../components/game/useStartPlaying";
import { clampPage, pageFromParam, pageKeyStep } from "../lib/pager";

const HUNCHLING: CreatureRef = { kind: "hatchling" };
const RIPTIDE: CreatureRef = { kind: "creature", element: 3, path: "attack" };
const FIRST = MODES.firstGame;
const FREE = MODES.free;
const GATE_FROM = (FIRST.gateOpensAfterBattle ?? LIFESPAN) + 1;

/** A drawn UI part (hearts, stickers), or nothing while the UI manifest loads. */
function Part({ name, className, alt = "" }: { name: string; className?: string; alt?: string }) {
  const ui = useUi();
  const src = uiUrl(ui, name);
  return src ? <img className={className} src={src} alt={alt} draggable={false} /> : null;
}

function Hearts({ full, cracked = 0 }: { full: number; cracked?: number }) {
  return (
    <span className="how-heart-row" role="img" aria-label={`${full} hearts${cracked ? `, ${cracked} lost` : ""}`}>
      {Array.from({ length: full }, (_, i) => (
        <Part key={`f${i}`} name="heart-full" className="heart-icon" />
      ))}
      {Array.from({ length: cracked }, (_, i) => (
        <Part key={`c${i}`} name="heart-cracked" className="heart-icon" />
      ))}
    </span>
  );
}

export function HowToPlay() {
  const { manifest } = useManifest();
  // a player who already played is led on as the village leads them ("Hatch an egg"), a newcomer straight into the
  // first game (the Nest's story starts at once, as from the village)
  const { label, start: startPlaying } = useStartPlaying();
  const startLabel = `${label} →`;
  // this page opens with the village's "How it works" steps: that card is not shown again in this browser
  useEffect(markHowCardDone, []);
  const radiantBase = cardValueX2("radiant", 0);
  const radiantPerBattle = cardValueX2("radiant", 1) - radiantBase;
  const pages: { title: string; body: ReactNode }[] = [
    {
      title: "How to play",
      body: (
        <>
          <header className="how-hero how-hero-four">
            <p className="eyebrow">How to play</p>
            <h1>Your hunchling's nature is hidden, even from you.</h1>
            <p className="lead">
              Read it from the way it fights, then evolve it with the right guess. {LIFESPAN} battles, one career, every result checkable.
            </p>
          </header>
          {/* the four steps of the village's "How it works" card, with the same drawings; the pages after this one go into detail */}
          <HowSteps variant="page" />
          <p className="how-four-foot">
            <span>{HOW_FOOT}</span>
            <button type="button" className="button primary big" onClick={startPlaying}>
              {startLabel}
            </button>
          </p>
        </>
      ),
    },
    {
      title: "Your first game",
      body: (
        <>
          <h2>Your first game</h2>
          <p className="muted">Every new wallet starts here: six battles, one new rule before each.</p>
          <ol className="how-loop">
            <li>
              <Still creature={HUNCHLING} size={110} />
              <div>
                <h3>Hatch</h3>
                <p>
                  One transaction hatches a hunchling. Its element and affinity are drawn encrypted on-chain.
                </p>
              </div>
            </li>
            <li>
              <div className="how-stats" aria-hidden="true">
                {[6, 3, 4, 3].map((v, i) => (
                  <span key={i}>
                    <StatIcon stat={i} /> {v}
                  </span>
                ))}
              </div>
              <div>
                <h3>Battles 1–2: training rivals</h3>
                <p>
                  Spread {SETUP_BUDGET} points (at most {STAT_MAX} per stat) and pick a <Term k="focus">focus</Term>. Your first two rivals are weakened
                  training creatures.
                </p>
              </div>
            </li>
            <li>
              <Hearts full={FIRST.hearts} />
              <div>
                <h3>{FIRST.hearts} hearts</h3>
                {/* a first game always evolves by the end: the same line as the hearts hint (game/model/terms.ts) */}
                <p>{FIRST_GAME_HEARTS_LINE}</p>
              </div>
            </li>
            <li>
              <Part name="sticker-attuned" className="how-sticker" alt="Attuned!" />
              <div>
                <h3>Read the signs</h3>
                <p>
                  <Term k="attuned">Attuned!</Term> means your focus is the hidden affinity. Your hits show as ranges next to{" "}
                  <Term k="expected">expected</Term>; “Very effective” compares your element with the rival's.
                </p>
              </div>
            </li>
          </ol>
        </>
      ),
    },
    {
      title: "Your first game, continued",
      body: (
        <>
          <h2>Your first game</h2>
          <ol className="how-loop" style={{ counterReset: "step 4" }}>
            <li>
              {manifest && <img className="how-arena" src={arenaUrl(manifest, 3 as Element)} alt={`The ${manifest.arenas["3"]?.displayName ?? "Water"} arena`} />}
              <div>
                <h3>Evolve when you're sure</h3>
                <p>
                  The gate opens after {FIRST.gateWins} wins, or from battle {GATE_FROM} anyway. Add evolution to a battle with two guesses: element and
                  affinity.
                </p>
              </div>
            </li>
            <li>
              <Still creature={RIPTIDE} look="radiant" size={110} />
              <div>
                <h3>Evolution at the end of its life</h3>
                <p>
                  Not evolved by battle {LIFESPAN}? That battle carries your two guesses, and your hunchling evolves at the end of its life.
                </p>
              </div>
            </li>
            <li>
              <Part name="seal-verified" className="how-seal" alt={`${LIFESPAN}/${LIFESPAN} verified`} />
              <div>
                <h3>Finish</h3>
                <p>
                  One transaction writes the last result and retires your creature: its nature and every sealed setup open, and your card shows “
                  {LIFESPAN}/{LIFESPAN} verified” right away.
                </p>
              </div>
            </li>
            <li>
              <Part name="icon-nav-watch" className="how-seal" alt="Watch" />
              <div>
                <h3>Publish, if you like</h3>
                <p>
                  One optional transaction puts the proof on-chain. Then anyone can replay and check your career in the Hall's <Link to="/watch">Replays</Link>, with no
                  wallet.
                </p>
              </div>
            </li>
          </ol>
        </>
      ),
    },
    {
      title: "Three ways to evolve",
      body: (
        <>
          <h2>Three ways to evolve</h2>
          <div className="how-evolve">
            <div className="how-outcomes">
              {(["radiant", "plain", "scarred"] as const).map((look) => (
                <figure key={look}>
                  <Still creature={RIPTIDE} look={look} size={150} />
                  <figcaption>
                    <ClassStamp cls={look} />
                  </figcaption>
                </figure>
              ))}
            </div>
            <div>
              <EvolutionOutcomes />
              <RuleCard
                title="Score"
                icon={<Part name="icon-trophy" className="icon" />}
                items={[
                  "Your score is wins plus the card.",
                  `A Radiant card is worth ${formatX2(radiantBase)}, plus ${formatX2(radiantPerBattle)} for every battle left when it evolved (that battle counts).`,
                  "So a confident early guess pays.",
                  "The form is the true element's imago: Power or Speed guess → attack form, Armor or HP → endurance form.",
                ]}
              />
            </div>
          </div>
        </>
      ),
    },
    {
      title: "After your first game",
      body: (
        <>
          <h2>After your first game</h2>
          <RuleCard
            title="Free play"
            items={[
              `${FREE.hearts} hearts; battles 1–${FREE.protectedBattles} are protected.`,
              `The gate opens after ${FREE.gateWins} wins; battle ${lastEvolutionBattle("free")} is the last that can carry evolution.`,
              "Your rivals are other players' creatures, their setups sealed.",
              "Here a hunchling that runs out of hearts before it evolves flees.",
            ]}
          />
        </>
      ),
    },
    {
      title: "What is hidden from whom",
      body: (
        <>
          <h2>What is hidden from whom</h2>
          <div className="how-layers">
            <div className="card">
              <h3>
                <Part name="icon-lock-closed" className="icon" /> 1 · Your nature
              </h3>
              <p>
                Hidden even from you until evolution. “Decrypt my nature” really asks, and is really refused: nobody holds the permission. Evolution opens
                the element and the class; the affinity opens only with a Radiant guess, or at retirement.
              </p>
            </div>
            <div className="card">
              <h3>
                <Part name="icon-lock-closed" className="icon" /> 2 · Both setups, in every battle
              </h3>
              <p>
                Your setup and the rival's are sealed before the battle and stay sealed after it, before and after evolution. While you are away, your last
                sealed setup defends for you.
              </p>
            </div>
            <div className="card">
              <h3>
                <Part name="icon-lock-open" className="icon" /> 3 · Each side's own view
              </h3>
              <p>
                You decrypt only your view: your hits, the hits you take, your own bar, your element's effect and “Attuned!”. The rival decrypts only its
                own. Everyone sees the winner.
              </p>
            </div>
          </div>
        </>
      ),
    },
    {
      title: "No game server",
      body: (
        <>
          <h2>No game server</h2>
          <RuleCard
            icon={<Part name="icon-lock-closed" className="icon" />}
            title="The rules run in an encrypted contract on Sepolia"
            items={[
              "It draws the nature and fights each battle on encrypted values.",
              "It makes public only what everyone sees, such as the winner.",
              "Your browser encrypts your setup and decrypts what you may see.",
              "At retirement nature and setups open; with both creatures retired the dice open too, and anyone can recompute the battle.",
            ]}
          />
        </>
      ),
    },
    {
      title: "Reading your nature",
      body: (
        <>
          <h2>Reading your nature</h2>
          <NatureGuide open />
        </>
      ),
    },
    {
      title: "Start your first game",
      body: (
        <>
          <p className="how-end">
            <button type="button" className="button primary big" onClick={startPlaying}>
              {startLabel}
            </button>{" "}
            <Link className="button" to="/watch">
              Watch a verified career
            </Link>
          </p>
          <footer className="how-foot muted small">
            <p>
              {DISCLAIMER} ·{" "}
              <a href={REPO_URL} target="_blank" rel="noreferrer">
                {REPO_LINK}
              </a>
            </p>
            <p>
              Updates:{" "}
              <a href="https://x.com/play_imago" target="_blank" rel="noreferrer">
                @play_imago
              </a>{" "}
              · Fonts: Lilita One and Fredoka, SIL Open Font License 1.1 (<a href="/licenses/lilita-one-OFL.txt">Lilita One</a>,{" "}
              <a href="/licenses/fredoka-OFL.txt">Fredoka</a>).
            </p>
            <p>
              Sound effects: <a href="/licenses/kenney-CC0.txt">Kenney (CC0)</a>.
            </p>
            {import.meta.env.DEV && (
              <p>
                Dev: <Link to="/dev/pipeline">Pipeline check</Link> · <Link to="/dev/diagnostics">Diagnostics</Link> · <Link to="/dev/arena">Arena playground</Link> ·{" "}
                <Link to="/dev/tutorial">Tutorial playground</Link> · <Link to="/dev/art">Art</Link>
              </p>
            )}
          </footer>
        </>
      ),
    },
  ];
  const [params, setParams] = useSearchParams();
  const page = pageFromParam(params.get("step"), pages.length);
  const last = page === pages.length - 1;
  const go = (i: number) => {
    const next = clampPage(i, pages.length);
    if (next !== page) setParams(next === 0 ? {} : { step: String(next + 1) }, { replace: true });
  };
  // the left and right arrow keys page too
  const goRef = useRef(go);
  goRef.current = go;
  const pageRef = useRef(page);
  pageRef.current = page;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const step = pageKeyStep({ key: e.key, altKey: e.altKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey, target: e.target as HTMLElement | null });
      if (step) {
        e.preventDefault();
        goRef.current(pageRef.current + step);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  // a new page starts at its top (phones scroll the window's content once, never inside a page)
  const root = useRef<HTMLElement | null>(null);
  useEffect(() => {
    root.current?.closest(".scene-scroll")?.scrollTo({ top: 0 });
  }, [page]);
  return (
    <section className="page how how-paged" ref={root}>
      <div className="how-page pop-in" key={page} role="group" aria-roledescription="page" aria-label={`${pages[page]!.title}, page ${page + 1} of ${pages.length}`}>
        {pages[page]!.body}
      </div>
      <nav className="how-pager" aria-label="How to play pages">
        <button type="button" className="how-prev" onClick={() => go(page - 1)} disabled={page === 0} aria-label="Previous page">
          <DrawnIcon name="icon-back" />
          <span>Back</span>
        </button>
        <ol className="how-steps">
          {pages.map((p, i) => (
            <li key={p.title}>
              <button type="button" className="how-step icon-btn" onClick={() => go(i)} aria-label={`Page ${i + 1}: ${p.title}`} aria-current={i === page ? "step" : undefined}>
                <DrawnPart name={i === page ? "step-dot-active" : i < page ? "step-dot-done" : "step-dot-todo"} />
              </button>
            </li>
          ))}
        </ol>
        <span className="how-count" aria-hidden="true">
          {page + 1}/{pages.length}
        </span>
        <button type="button" className="primary how-next" onClick={() => go(page + 1)} disabled={last} aria-label="Next page">
          <span>Next</span>
          <DrawnIcon name="icon-back" className="flip" />
        </button>
      </nav>
    </section>
  );
}
