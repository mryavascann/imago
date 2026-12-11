// The Lab (/lab/:id): evolution as its own place, a reading desk. The gate (why closed / open / last chance), the
// evidence NEXT to the guesses (the notes of past battles side by side and how to read them, with the element wheel),
// the three outcomes with what each gives (every number from @imago/rules), and the two guesses. Choosing them ARMS
// evolution for the next battle: nothing is sent now; the Arena setup seals the guesses into that battle's
// transaction. In the first game's battle 6, an unevolved hunchling's end-of-life guesses are made here too.
import { cardValueX2, evolutionEffect } from "@imago/rules";
import { useEffect, useState } from "react";
import { Link, Navigate, useParams } from "react-router";
import { BackToNest, CreatureStill, ErrorBox, Waiting, useArtName, useWalletReady } from "../../components/game/bits";
import { ClassStamp, DrawnIcon, ElementIcon, StatIcon } from "../../components/game/drawn";
import { Fact, Facts, WAY_ICON } from "../../components/game/Ways";
import { GateBanner } from "../../components/game/GateBanner";
import { IconPicker } from "../../components/game/IconPicker";
import { NatureGuide } from "../../components/game/NatureGuide";
import { SignsStrip } from "../../components/game/SignsStrip";
import { HeartsDisplay } from "../../components/game/HeartsDisplay";
import { classMeaning } from "../../components/game/arena/EvolutionReveal";
import { settlementCache } from "../../game/cache";
import { readCreature, readPendingBattle } from "../../game/chain";
import { getSettlement } from "../../game/decrypt";
import { useAsync } from "../../game/hooks";
import { armEvolution, disarmEvolution, useArmed } from "../../game/localState";
import { armedFor, guessText, type ArmedEvolution } from "../../game/model/armed";
import { artOf, formatX2, gateFor, isFirstGame, projectCareer } from "../../game/model/career";
import { useOwnView } from "../../game/useOwnView";
import type { Settlement } from "../../game/model/settlement";
import { inPlay } from "../../game/myCreatures";
import { useMine } from "../../game/useMine";
import { CLASS_LABEL, ELEMENT_NAMES, LIFESPAN, STAT_NAMES, type Creature } from "../../game/types";
import { loadSigns } from "../../game/signs";

const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0");

export function Lab() {
  const param = useParams().id;
  const { wallet } = useWalletReady();
  const mine = useMine(param ? undefined : wallet?.account);
  if (!param) {
    const current = inPlay(mine.data ?? [])[0];
    if (current) return <Navigate to={`/lab/${current.c.id}`} replace />;
    if (wallet && !mine.data) return <Waiting reading text="Looking up your creature in play…" />;
    return (
      <section className="page lab">
        <div className="panel">
          <h2>The Lab is where a hunchling evolves</h2>
          <p>Hatch an egg in the Nest first. Once its evolution gate opens, you make your two guesses here.</p>
          <Link className="button primary" to="/nest">
            Go to the Nest
          </Link>
        </div>
      </section>
    );
  }
  return <LabFor id={Number(param)} key={param} />;
}

/** The previous battle's public result, when it is decided but not on-chain yet (same read as the Arena setup). */
function useSettlement(pending: number): { settlement: Settlement | null; error: unknown; retry: () => void } {
  const [settlement, setSettlement] = useState<Settlement | null>(() => (pending ? settlementCache.get(pending) : null));
  const [error, setError] = useState<unknown>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!pending || settlement) return;
    let live = true;
    setError(null);
    getSettlement(pending).then(
      (s) => live && setSettlement(s),
      (e) => live && setError(e),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending, tick]);
  return { settlement, error, retry: () => setTick((t) => t + 1) };
}

function LabFor({ id }: { id: number }) {
  const data = useAsync(async () => {
    const c = await readCreature(id);
    const pending = c.seed || c.status !== "active" ? 0 : await readPendingBattle(id);
    return { c, pending };
  }, [id]);
  if (!Number.isInteger(id) || id <= 0) return <ErrorBox error={new Error("This is not a creature number.")} />;
  if (data.error && !data.data) return <ErrorBox error={data.error} onRetry={data.reload} />;
  if (!data.data) return <Waiting reading text={`Reading creature #${id} from Sepolia…`} />;
  return <LabLoaded c={data.data.c} pending={data.data.pending} />;
}

function LabLoaded({ c, pending }: { c: Creature; pending: number }) {
  const { wallet } = useWalletReady();
  const isOwner = !!wallet && wallet.account.toLowerCase() === c.owner.toLowerCase();
  const { settlement, error, retry } = useSettlement(pending);
  const projected = projectCareer(c, pending ? (settlement?.values ?? null) : null);
  const gate = gateFor(projected);
  // what the player may see: the last battle's result stays hidden until it is watched
  const view = useOwnView(c, pending, settlement?.values ?? null, isOwner);
  const art = artOf(c);
  const name = useArtName(art.ref);
  const hide = view.toWatch?.battleId ?? 0;
  const signs = useAsync(() => loadSigns(c, hide), [c.id, c.battlesPlayed, hide]);
  const nextBattle = projected.battlesPlayed + 1;
  const first = isFirstGame(c);
  const endOfLife = first && nextBattle === LIFESPAN && !projected.evolution;
  const armedRaw = useArmed(c.id);
  const armed = armedFor(armedRaw, c.id, nextBattle);
  const [el, setEl] = useState(armed?.guessElement ?? 0);
  const [aff, setAff] = useState(armed?.guessAffinity ?? 0);
  const [when, setWhen] = useState<ArmedEvolution["when"]>(armed?.when ?? (endOfLife ? "endOfLife" : "now"));
  const remaining = when === "now" ? LIFESPAN - nextBattle + 1 : 0;

  if (c.seed) return <Navigate to={`/card/${c.id}`} replace />;
  const decided = !pending || !!settlement;
  const canArm = isOwner && decided && !view.masked && gate.open && projected.status === "active";
  const shown = view.career;
  const evolved = shown.evolution && shown.evolution.class !== "none" ? shown.evolution.class : c.evoClass !== "none" ? c.evoClass : null;
  const toWatch = view.toWatch && view.marker ? { ...view.toWatch, marker: view.marker } : null;
  const changed = !!armed && (armed.guessElement !== el || armed.guessAffinity !== aff || armed.when !== when) && canArm;

  return (
    <section className="page lab">
      <div className="lab-head panel slim">
        <CreatureStill refx={art.ref} look={art.look} size={84} />
        <div>
          <h2>
            {name} #{c.id}
          </h2>
          <Facts>
            <HeartsDisplay view={view.hearts} compact />
            <Fact icon={WAY_ICON.card}>
              {view.wins} won of {shown.battlesPlayed}
            </Fact>
            {toWatch ? (
              <Link className="to-watch" to={`/arena/${toWatch.battleId}`}>
                {toWatch.marker}
              </Link>
            ) : (
              projected.status === "active" &&
              projected.battlesPlayed < LIFESPAN && (
                <Fact strong>
                  next: battle {nextBattle} of {LIFESPAN}
                </Fact>
              )
            )}
          </Facts>
        </div>
        {isOwner && c.status === "active" && projected.battlesPlayed < LIFESPAN && (
          <Link className="button game-btn" to={`/setup/${c.id}`} viewTransition>
            <DrawnIcon name={WAY_ICON.arena} />
            To the Arena →
          </Link>
        )}
      </div>

      {pending > 0 && !settlement && (error ? <ErrorBox error={error} onRetry={retry} /> : <Waiting text="Reading the result of your last battle (public decryption with proof)…" />)}
      {c.status !== "active" && <p className="notice">This career is over. {evolved ? `It evolved: ${CLASS_LABEL[evolved]}.` : "It never evolved."}</p>}
      {c.status === "active" && !evolved && !toWatch && <GateBanner gate={gate} />}

      {evolved ? (
        <div className="panel lab-evolved">
          <ClassStamp cls={evolved} className="lab-stamp stamp-slam" />
          <p>
            <strong>{CLASS_LABEL[evolved]}.</strong> {classMeaning(evolved)}
          </p>
          <p className="muted">Its guesses were {guessText({ guessElement: c.guessElement, guessAffinity: c.guessAffinity })}.</p>
        </div>
      ) : (
        c.status === "active" && (
          <div className="lab-desk">
            <div className="lab-evidence">
              <SignsStrip signs={signs.data ?? []} loading={signs.loading} toWatch={toWatch} />
              <NatureGuide open />
            </div>
            <div className="lab-guess panel">
              <h2>Your two guesses</h2>
              <p className="muted small">
                {endOfLife
                  ? "Battle 6 is your last battle. Your hunchling evolves either in it, or at the end of its life with these guesses."
                  : "Guess your hunchling's hidden element and affinity. Read your notes first: the evidence is on the left."}
              </p>
              <IconPicker
                label="Element"
                options={ELEMENT_NAMES.map((n, i) => ({ name: n, icon: <ElementIcon element={i} /> }))}
                value={el}
                disabled={!canArm}
                onChange={setEl}
              />
              <IconPicker
                label="Affinity"
                options={STAT_NAMES.map((n, i) => ({ name: n, icon: <StatIcon stat={i} /> }))}
                value={aff}
                disabled={!canArm}
                onChange={setAff}
              />
              {endOfLife && (
                <div className="row when-row" role="radiogroup" aria-label="When it evolves">
                  <button role="radio" aria-checked={when === "endOfLife"} className={when === "endOfLife" ? "on" : ""} disabled={!canArm} onClick={() => setWhen("endOfLife")}>
                    At the end of its life
                  </button>
                  <button role="radio" aria-checked={when === "now"} className={when === "now" ? "on" : ""} disabled={!canArm} onClick={() => setWhen("now")}>
                    In battle 6 (fight evolved)
                  </button>
                </div>
              )}
              <Outcomes remaining={remaining} />
              <p className="lab-seal-note">
                Nothing is sent now. The guesses wait in this browser and are sealed into your battle {nextBattle} transaction when you start it from the Arena.
                The guesses become public with that battle.
              </p>
              {armed ? (
                <div className="armed-box pop-in" role="status">
                  <p>
                    <strong>{armed.when === "now" ? "Evolution armed" : "End-of-life guesses set"}:</strong> {guessText(armed)} — for battle {nextBattle}.
                  </p>
                  <div className="row">
                    {changed && (
                      <button className="primary" onClick={() => armEvolution({ creatureId: c.id, forBattle: nextBattle, guessElement: el, guessAffinity: aff, when })}>
                        Change to {ELEMENT_NAMES[el]} / {STAT_NAMES[aff]}
                      </button>
                    )}
                    {/* one primary at a time: the change while there is one to save, else the way on */}
                    <Link className={changed ? "button game-btn" : "button primary game-btn"} to={`/setup/${c.id}`} viewTransition>
                      <DrawnIcon name={WAY_ICON.arena} />
                      To the Arena →
                    </Link>
                    {!endOfLife && <button className="game-btn" onClick={() => disarmEvolution(c.id)}>Disarm</button>}
                  </div>
                </div>
              ) : (
                <button
                  className="primary big"
                  disabled={!canArm}
                  onClick={() => armEvolution({ creatureId: c.id, forBattle: nextBattle, guessElement: el, guessAffinity: aff, when })}
                >
                  {endOfLife && when === "endOfLife" ? `Set the guesses: ${ELEMENT_NAMES[el]} / ${STAT_NAMES[aff]}` : `Arm evolution for battle ${nextBattle}`}
                </button>
              )}
              {toWatch ? (
                <p className="muted small">
                  The guesses open once you have watched battle {toWatch.battleNo}:{" "}
                  <Link className="to-watch" to={`/arena/${toWatch.battleId}`}>
                    {toWatch.marker}
                  </Link>
                  .
                </p>
              ) : (
                !gate.open && <p className="muted small">The guesses open with the gate: {gate.headline.toLowerCase()}.</p>
              )}
              {!isOwner && <p className="muted small">Connect the wallet that owns this creature to choose its guesses.</p>}
            </div>
          </div>
        )
      )}
      {c.status === "active" && evolved && <BackToNest />}
    </section>
  );
}

/** The three outcomes and what each gives, with the numbers of the rules. */
function Outcomes({ remaining }: { remaining: number }) {
  const r = evolutionEffect("radiant");
  const p = evolutionEffect("plain");
  const s = evolutionEffect("scarred");
  const card = (cls: "radiant" | "plain" | "scarred", rem = 0) => formatX2(cardValueX2(cls, rem));
  return (
    <ul className="outcomes lab-outcomes">
      <li className="o-radiant">
        <ClassStamp cls="radiant" className="outcome-stamp" />
        <span>
          <strong>Radiant</strong> · both right. The focus bonus becomes permanent, every hit {signed(r.hit)}. Card 3 + 0.5 × remaining battles
          {remaining > 0 ? ` (= ${card("radiant", remaining)} if it evolves now)` : ` (= ${card("radiant", 0)} at the end of its life)`}.
        </span>
      </li>
      <li className="o-plain">
        <ClassStamp cls="plain" className="outcome-stamp" />
        <span>
          <strong>Plain</strong> · element right, affinity wrong. {signed(p.hp)} HP for the rest of its career. Card {signed(Number(card("plain")))}.
        </span>
      </li>
      <li className="o-scarred">
        <ClassStamp cls="scarred" className="outcome-stamp" />
        <span>
          <strong>Scarred</strong> · element wrong. {signed(s.hp)} HP for good. Card {signed(Number(card("scarred")))}.
        </span>
      </li>
    </ul>
  );
}
