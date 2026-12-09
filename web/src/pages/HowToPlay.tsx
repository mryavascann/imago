// How to play (/how-to-play): the loop, the three outcomes, hearts and fleeing, what is hidden from whom, and how
// the game runs without a game server. Short and visual, with the game's own drawings. Rule numbers come from
// @imago/rules.
import { cardValueX2, lastEvolutionBattle, LIFESPAN, MODES, SETUP_BUDGET, STAT_MAX } from "@imago/rules";
import { Link } from "react-router";
import { arenaUrl, type CreatureRef, type Element } from "../art/manifest";
import { uiUrl, useUi } from "../art/ui";
import { EvolutionOutcomes } from "../components/game/arena/EvolutionReveal";
import { ElementWheel, NatureGuide } from "../components/game/NatureGuide";
import { ELEMENT_SIGNS } from "../game/model/terms";
import { Term } from "../components/game/Term";
import { Sprite, Still, useManifest } from "../components/Sprite";
import { formatX2 } from "../game/model/career";

const HUNCHLING: CreatureRef = { kind: "hatchling" };
const EMBERMOTH: CreatureRef = { kind: "creature", element: 0, path: "attack" };
const FREE = MODES.free;

export function HowToPlay() {
  const { manifest } = useManifest();
  const ui = useUi();
  const radiantBase = cardValueX2("radiant", 0);
  const radiantPerBattle = cardValueX2("radiant", 1) - radiantBase;
  return (
    <section className="page how">
      <header className="how-hero">
        <div>
          <p className="eyebrow">How to play</p>
          <h1>Your creature's nature is hidden, even from you.</h1>
          <p className="lead">
            Raise a hunchling, read its nature from the way it fights, and evolve it with the right guess. {LIFESPAN} battles, one career, every
            result checkable.
          </p>
          <Link className="button primary big" to="/">
            Go to your nest →
          </Link>
        </div>
        <Sprite creature={HUNCHLING} action="idle" size={220} className="how-hero-art" />
      </header>

      <h2>The loop</h2>
      <ol className="how-loop">
        <li>
          <Still creature={HUNCHLING} size={110} />
          <div>
            <h3>Hatch</h3>
            <p>
              Your hunchling gets an element (Fire, Grass, Earth or Water) and an affinity (Power, Armor, Speed or HP), drawn encrypted. Nobody can read
              them.
            </p>
          </div>
        </li>
        <li>
          <div className="how-stats" aria-hidden="true">
            <span>P 6</span>
            <span>A 3</span>
            <span>S 4</span>
            <span>HP 3</span>
          </div>
          <div>
            <h3>Set up</h3>
            <p>
              Before each battle spread {SETUP_BUDGET} points over the four stats (at most {STAT_MAX} each) and pick a <Term k="focus">focus</Term>. If
              the focus is the hidden affinity, that stat gets a bonus.
            </p>
          </div>
        </li>
        <li>
          {manifest && <img className="how-arena" src={arenaUrl(manifest, 1 as Element)} alt="The Forest arena" />}
          <div>
            <h3>Watch</h3>
            <p>
              Three rounds, the faster creature strikes first. You see your hits and the hits you take as ranges (“12–13”), and your own HP bar. The
              rival's bar is never shown.
            </p>
          </div>
        </li>
        <li>
          <div className="how-sign" aria-hidden="true">
            Attuned!
          </div>
          <div>
            <h3>Read the signs</h3>
            <p>
              <Term k="attuned">Attuned!</Term>, hits above <Term k="expected">expected</Term>, “Very effective”, striking first: each is a clue to your
              element or affinity. Your notes keep them side by side.
            </p>
          </div>
        </li>
        <li>
          <Still creature={EMBERMOTH} look="radiant" size={110} />
          <div>
            <h3>Evolve</h3>
            <p>
              After {FREE.gateWins} wins, add evolution to a battle with two guesses: element and affinity. The form appears and its class is stamped.
            </p>
          </div>
        </li>
        <li>
          <div className="how-sign verified" aria-hidden="true">
            {LIFESPAN}/{LIFESPAN} verified
          </div>
          <div>
            <h3>Retire and verify</h3>
            <p>
              After {LIFESPAN} battles your creature retires. Its nature and every sealed setup open, and your browser recomputes every battle from the
              public values.
            </p>
          </div>
        </li>
      </ol>

      <h2>Three ways to evolve</h2>
      <div className="how-outcomes">
        {(["radiant", "plain", "scarred"] as const).map((look) => (
          <figure key={look}>
            <Still creature={EMBERMOTH} look={look} size={150} />
            <figcaption>
              <span className={`stamp ${look}`}>{look === "radiant" ? "Radiant" : look === "plain" ? "Plain" : "Scarred"}</span>
            </figcaption>
          </figure>
        ))}
      </div>
      <EvolutionOutcomes />
      <p className="muted">
        Your score is wins plus the card. A Radiant card is worth {formatX2(radiantBase)} plus {formatX2(radiantPerBattle)} for every battle left when it
        evolved (counting that battle), so a confident early guess pays. The form is the true element's imago; a Power or Speed guess gives the attack
        form, Armor or HP the endurance form.
      </p>

      <h2>Reading your element: two separate signs</h2>
      <ol className="element-rules">
        {ELEMENT_SIGNS.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>
      <ElementWheel />

      <h2>Hearts, and fleeing</h2>
      <div className="how-hearts">
        <p className="hearts big-hearts" role="img" aria-label={`${FREE.hearts} hearts`}>
          {Array.from({ length: FREE.hearts }, (_, i) => {
            const src = uiUrl(ui, "heart-full");
            return src ? <img key={i} className="heart-icon" src={src} alt="" draggable={false} /> : null;
          })}
        </p>
        <p>
          You start with {FREE.hearts} <Term k="hearts">hearts</Term>. A lost battle costs one, except battles 1–{FREE.protectedBattles}, which are{" "}
          <Term k="protected">protected</Term>. A hunchling that runs out of hearts before it evolves <strong>flees</strong>: its career ends with an
          empty card. An evolved creature never flees. Battle {lastEvolutionBattle("free")} is the last battle that can carry evolution.
        </p>
      </div>

      <h2>What is hidden from whom</h2>
      <div className="how-layers">
        <div className="card">
          <h3>1 · Your nature</h3>
          <p>
            Hidden even from you until evolution. “Decrypt my nature” really asks, and is really refused: nobody holds the permission. Evolution opens
            the element and the class; the affinity opens only with a Radiant guess, or at retirement.
          </p>
        </div>
        <div className="card">
          <h3>2 · Both setups, in every battle</h3>
          <p>
            Your setup and the rival's are sealed before the battle and stay sealed after it, before and after evolution. While you are away, your last
            sealed setup defends for you.
          </p>
        </div>
        <div className="card">
          <h3>3 · Each side's own view</h3>
          <p>
            You decrypt only your view: your hits, the hits you take, your own bar, your element's effect and “Attuned!”. The rival decrypts only its
            own. Everyone sees the winner.
          </p>
        </div>
      </div>

      <h2>No game server</h2>
      <p>
        There is no game server. The rules run inside an encrypted smart contract on Sepolia: it draws the nature, fights the battle on encrypted
        values and makes public only what the game shows everyone, such as the winner. Your browser encrypts your setup and decrypts what you are allowed to see. When both creatures of a
        battle retire, its dice open too, and anyone can recompute it.
      </p>

      <h2>Reading your nature</h2>
      <NatureGuide open />

      <p className="how-end">
        <Link className="button primary big" to="/">
          Go to your nest →
        </Link>
      </p>
    </section>
  );
}
