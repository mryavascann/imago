// Dev playground (/dev/tutorial): steps through the six first-game lessons with engine-generated battles, so the
// copy and the feel can be reviewed without a wallet. Uses the same playback, reveal and tutorial components the
// first-game flow will use. Nothing touches the chain.
import { applyBattle, expectedRange, MODES, newCareer, PATH_OF_AFFINITY, type Career } from "@imago/rules";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { type CreatureRef, type Element } from "../../art/manifest";
import { BattlePlayback } from "../../components/game/arena/BattlePlayback";
import { EvolutionOutcomes, EvolutionReveal } from "../../components/game/arena/EvolutionReveal";
import { useArtName, useWalletReady } from "../../components/game/bits";
import { GateBanner } from "../../components/game/GateBanner";
import { NotEntitledNotice } from "../../components/game/NatureButton";
import { FocusFeedback } from "../../components/game/NatureGuide";
import { SignsStrip } from "../../components/game/SignsStrip";
import { Term } from "../../components/game/Term";
import { Highlight, LessonCard, LessonParchment, NatureStep, TutorialIntro } from "../../components/game/tutorial/Tutorial";
import { forgetLessonSeen, markLessonSeen, useLessonSeen } from "../../game/localState";
import { useManifest } from "../../components/Sprite";
import { gateFor } from "../../game/model/career";
import { clueFor, outcomeOf } from "../../game/model/outcome";
import { signsOf, type BattleSigns } from "../../game/model/script";
import { BUDGET, maxFor, pointsLeft, setStat, type Stats } from "../../game/model/setup";
import { Encrypted, StatIcon } from "../../components/game/drawn";
import { IconPicker } from "../../components/game/IconPicker";
import { MiniStage } from "../../components/game/MiniStage";
import { StatRail, TokenTray } from "../../components/game/StatRail";
import { ANY_SCENARIO, replayWithSetup, simulate } from "../../game/model/sim";
import { LESSONS, lessonSheetOpen, type Lesson } from "../../game/model/tutorial";
import { ELEMENT_NAMES, LIFESPAN, STAT_NAMES } from "../../game/types";

type Phase = "before" | "battle" | "after";

/** A first-game career after `n` battles, all won (the gate texts of the lessons). */
function careerAfter(n: number): Career {
  let c = newCareer("firstGame");
  for (let i = 0; i < n; i++) c = applyBattle(c, { won: i !== 1 });
  return c;
}

/** Every lesson text a sheet can carry, longest first (title and sentences), to review the parchment at its extremes. */
type SheetPick = { lesson: Lesson; phase: "before" | "after" };
const SHEETS = LESSONS.flatMap((lesson) =>
  (["before", "after"] as const).map((phase) => ({ lesson, phase, length: [lesson.title, ...(phase === "before" ? lesson.before : lesson.after)].join(" ").length })),
).sort((a, b) => b.length - a.length);
const LONGEST = SHEETS[0]!;
const SHORTEST = SHEETS[SHEETS.length - 1]!;
/** A creature id no game uses: the "like Setup" sheet stores its dismissal exactly as Setup does (markLessonSeen). */
const DEV_CREATURE = 990001;

function sheetFromParam(v: string | null): SheetPick | null {
  return v === "longest" ? LONGEST : v === "shortest" ? SHORTEST : null;
}

/**
 * The parchment sheet on demand: the longest and the shortest lesson, one that behaves like Setup's (persisted), and
 * the nature step with a real attempt (`?sheet=nature&creature=<id>`: a creature of the connected wallet; nothing is
 * remembered for it).
 */
function ParchmentDev({ initial, persisted, nature: natureCreature }: { initial: SheetPick | null; persisted: boolean; nature: number | null }) {
  const [sheet, setSheet] = useState<SheetPick | null>(initial);
  const [nature, setNature] = useState(natureCreature !== null);
  const { wallet } = useWalletReady();
  const [likeSetup, setLikeSetup] = useState(persisted);
  const seen = useLessonSeen(DEV_CREATURE, LONGEST.lesson.battle);
  const setupOpen = likeSetup && lessonSheetOpen({ lesson: LONGEST.lesson, careerOver: false, isOwner: true, seen, busy: false });
  return (
    <div className="row lesson-steps" aria-label="Parchment">
      <span className="muted small">Parchment:</span>
      <button onClick={() => setSheet(LONGEST)}>
        Longest (battle {LONGEST.lesson.battle}, {LONGEST.phase})
      </button>
      <button onClick={() => setSheet(SHORTEST)}>
        Shortest (battle {SHORTEST.lesson.battle}, {SHORTEST.phase})
      </button>
      <button onClick={() => setLikeSetup(true)}>Like Setup (once)</button>
      {natureCreature !== null && <button onClick={() => setNature(true)}>Nature step (creature #{natureCreature})</button>}
      <button onClick={() => forgetLessonSeen(DEV_CREATURE)}>Forget it was read</button>
      <span className="muted small" data-testid="parchment-seen">
        {seen ? "read" : "not read"}
      </span>
      {nature && natureCreature !== null && wallet && <NatureStep creatureId={natureCreature} owner={wallet.account} onDone={() => setNature(false)} />}
      {sheet && <LessonParchment key={`${sheet.lesson.battle}-${sheet.phase}`} lesson={sheet.lesson} phase={sheet.phase} onClose={() => setSheet(null)} />}
      {!sheet && setupOpen && (
        <LessonParchment
          lesson={LONGEST.lesson}
          phase="before"
          onClose={() => {
            markLessonSeen(DEV_CREATURE, LONGEST.lesson.battle);
            setLikeSetup(false);
          }}
        />
      )}
    </div>
  );
}

export function DevTutorial() {
  const [params] = useSearchParams();
  const sheetParam = params.get("sheet");
  const [intro, setIntro] = useState(!sheetParam);
  const [n, setN] = useState(0);
  const [phase, setPhase] = useState<Phase>("before");
  const [stats, setStats] = useState<Stats>([6, 3, 4, 3]);
  const [focus, setFocus] = useState(0);
  const [seed, setSeed] = useState(1);
  const [notes, setNotes] = useState<Record<number, BattleSigns>>({});
  const lesson = LESSONS[n]!;
  const { manifest } = useManifest();

  useEffect(() => {
    setPhase("before");
    if (lesson.suggestedSetup) setStats([...lesson.suggestedSetup] as Stats);
  }, [n, lesson.suggestedSetup]);

  // battle 1: the tutorial picks the focus (the highest stat of the suggested setup)
  const tutorialFocus = lesson.suggestedSetup ? lesson.suggestedSetup.indexOf(Math.max(...lesson.suggestedSetup)) : 0;
  // The lesson's battle is drawn ONCE per lesson and seed (arena, rival, natures, dice), as the chain fixes them
  // before the setup is sealed; editing the setup or focus then only replays that same battle.
  const base = useMemo(
    () =>
      simulate({
        ...ANY_SCENARIO,
        seed: seed * 10 + lesson.battle,
        ...lesson.devScenario,
        mySetup: lesson.suggestedSetup ? [...lesson.suggestedSetup] : undefined,
        myFocus: lesson.focusHidden ? tutorialFocus : undefined,
      }),
    [seed, lesson, tutorialFocus],
  );
  const battle = useMemo(
    () => (base && pointsLeft(stats) === 0 ? replayWithSetup(base, stats, lesson.focusHidden ? tutorialFocus : focus) : null),
    [base, stats, focus, lesson.focusHidden, tutorialFocus],
  );
  // "expected" is introduced in battle 3: the first two battles play without it
  const steps = useMemo(
    () => (!battle ? [] : lesson.battle >= 2 ? battle.steps : battle.steps.map((s) => (s.kind === "strike" ? { ...s, expected: null } : s))),
    [battle, lesson.battle],
  );
  const evolvedRef: CreatureRef | null = battle?.evolution
    ? { kind: "creature", element: (battle.evolution.element & 3) as Element, path: PATH_OF_AFFINITY[battle.evolution.guessAffinity] ?? "attack" }
    : null;
  const meRef: CreatureRef = evolvedRef ?? { kind: "hatchling" };
  const meName = useArtName(meRef);
  const arena = battle?.input.arena ?? 0;
  const expected = pointsLeft(stats) === 0 ? expectedRange({ setup: stats }) : null;
  const gate = gateFor(careerAfter(lesson.battle - 1));
  const showExpected = lesson.battle >= 2;

  const on = (id: string) => (phase === "before" ? lesson.highlight === id : lesson.afterHighlight === id);

  const finishBattle = () => {
    if (battle)
      setNotes((x) => ({
        ...x,
        [lesson.battle]: signsOf({
          battleId: lesson.battle,
          battleNo: lesson.battle,
          arena: battle.input.arena,
          view: battle.view,
          suppressAttuned: battle.input.challenger.evolution === "radiant",
          setup: battle.input.challenger.setup,
          focus: battle.input.challenger.focus,
          expected: battle.expected,
          won: battle.result.challengerWins,
        }),
      }));
    setPhase("after");
  };

  if (intro)
    return (
      <section className="page dev-page">
        <p className="dev-badge">Dev playground · first-game tutorial · engine battles in this browser · nothing is sent to the chain</p>
        <TutorialIntro onDone={() => setIntro(false)} />
      </section>
    );

  return (
    <section className="page dev-page tutorial-page">
      <p className="dev-badge">Dev playground · first-game tutorial · engine battles in this browser · nothing is sent to the chain</p>
      <ParchmentDev
        initial={sheetFromParam(sheetParam)}
        persisted={sheetParam === "setup"}
        nature={sheetParam === "nature" && Number(params.get("creature")) > 0 ? Number(params.get("creature")) : null}
      />
      <div className="row lesson-steps" role="tablist" aria-label="Lessons">
        <button onClick={() => setIntro(true)}>Intro</button>
        {LESSONS.map((l, i) => (
          <button key={l.battle} role="tab" aria-selected={i === n} className={i === n ? "on" : ""} onClick={() => setN(i)}>
            Battle {l.battle}
          </button>
        ))}
        <button onClick={() => setSeed((s) => s + 1)} title="Draw a different battle for the same lesson">
          Another battle
        </button>
      </div>

      <h1>
        Battle {lesson.battle} of {LIFESPAN}: {lesson.title}
      </h1>
      {phase === "before" && <LessonCard lesson={lesson} phase="before" />}

      {phase === "before" && (
        <div className="card mock-setup">
          <div>
            <Highlight on={on("arena")}>
              <MiniStage arena={arena} rival={{ ref: { kind: "hatchling" }, look: "plain" }} className="rival-stage" label={`The rival in the ${manifest?.arenas[String(arena)]?.displayName ?? ""} arena`}>
                <span className="ms-arena-name">
                  <Term k="arena">Arena</Term>: {manifest?.arenas[String(arena)]?.displayName ?? "…"}
                </span>
                <span className="ms-sealed">
                  <Encrypted what="Nature" />
                  <Encrypted what="Setup" />
                </span>
              </MiniStage>
            </Highlight>
            <div>
              <Highlight on={on("stats")}>
                <div>
                  <h3>Your setup</h3>
                  <div className="stat-rails">
                    {STAT_NAMES.map((label, i) => (
                      <StatRail key={label} stat={i} label={label} value={stats[i] ?? 0} max={maxFor(stats, i)} onChange={(v) => setStats((s) => setStat(s, i, v))} />
                    ))}
                  </div>
                  <TokenTray left={pointsLeft(stats)} total={BUDGET} />
                  {lesson.suggestedSetup && <p className="muted small">The tutorial suggested this spread; change it if you like.</p>}
                </div>
              </Highlight>
              {lesson.focusHidden ? (
                <>
                  <p className="muted">The tutorial picked your focus for this battle: {STAT_NAMES[tutorialFocus]}.</p>
                  <FocusFeedback focus={tutorialFocus} />
                </>
              ) : (
                <Highlight on={on("focus")}>
                  <IconPicker label="Focus" options={STAT_NAMES.map((name, i) => ({ name, icon: <StatIcon stat={i} /> }))} value={focus} onChange={setFocus} />
                  <FocusFeedback focus={focus} />
                </Highlight>
              )}
              {showExpected && expected && (
                <Highlight on={on("expected")}>
                  <p className="expected">
                    <Term k="expected">Expected</Term> hit: <strong>{expected.label}</strong>
                  </p>
                </Highlight>
              )}
            </div>
          </div>
          {lesson.battle >= 4 && (
            <Highlight on={on("gate") || on("evolve")}>
              <GateBanner gate={gate}>
                {lesson.battle === 5 && battle?.evolution && (
                  <div className="guesses">
                    <p>
                      Evolve this battle · element guess <strong>{ELEMENT_NAMES[battle.evolution.guessElement]}</strong> · affinity guess{" "}
                      <strong>{STAT_NAMES[battle.evolution.guessAffinity]}</strong> (drawn for the demo)
                    </p>
                    <EvolutionOutcomes />
                  </div>
                )}
              </GateBanner>
            </Highlight>
          )}
          <div className="row">
            <button className="primary big" disabled={!battle} onClick={() => setPhase("battle")}>
              Seal and battle (simulated)
            </button>
            {!battle && <span className="muted">Spread all 16 points to seal.</span>}
          </div>
          <p className="muted small">First-game mode: {MODES.firstGame.hearts} hearts, battles 1–{MODES.firstGame.protectedBattles} protected.</p>
        </div>
      )}

      {phase !== "before" && battle && (
        <>
          {battle.evolution && evolvedRef && (
            <EvolutionReveal after={evolvedRef} cls={battle.evolution.cls} element={battle.evolution.element} guesses={{ element: battle.evolution.guessElement, affinity: battle.evolution.guessAffinity }} />
          )}
          <BattlePlayback
            key={`${n}-${seed}`}
            arena={battle.input.arena}
            me={{ ref: meRef, look: battle.evolution?.cls ?? "plain", name: meName }}
            rival={{ ref: { kind: "hatchling" }, look: "plain", name: "Hunchling", tag: lesson.devScenario.rival?.startsWith("tutorial") ? "Training rival" : undefined }}
            hearts={{
              max: MODES.firstGame.hearts,
              before: careerAfter(lesson.battle - 1).hearts,
              after: applyBattle(careerAfter(lesson.battle - 1), { won: battle.result.challengerWins }).hearts,
            }}
            steps={steps}
            battle={`lesson-${n}-${seed}`}
            clue={clueFor({ firstGame: true, battleNo: lesson.battle, role: "challenger" })}
            outcome={outcomeOf({ steps: battle.steps, won: battle.result.challengerWins, role: "challenger", hpLeft: battle.hpLeft })}
            onDone={finishBattle}
          />
        </>
      )}

      {phase === "after" && (
        <>
          <LessonCard lesson={lesson} phase="after" onNext={n < LESSONS.length - 1 ? () => setN(n + 1) : undefined} nextLabel={`On to battle ${lesson.battle + 1}`} />
          {lesson.afterHighlight === "nature" && (
            <Highlight on>
              <div className="card">
                <button disabled>Decrypt my nature</button>
                <NotEntitledNotice message="(in the game this line is the relayer's own answer)" />
              </div>
            </Highlight>
          )}
          {lesson.afterHighlight === "signs" && (
            <Highlight on>
              <SignsStrip signs={Object.values(notes).sort((a, b) => a.battleNo - b.battleNo)} loading={false} />
            </Highlight>
          )}
          {lesson.afterHighlight === "gate" && (
            <Highlight on>
              <GateBanner gate={gateFor(careerAfter(lesson.battle))} />
            </Highlight>
          )}
          {lesson.highlight === "retire" && (
            <Highlight on>
              <div className="card verification">
                <h2 className="ok-text">
                  {LIFESPAN}/{LIFESPAN} verified
                </h2>
                <p className="muted">On the real card this line comes from recomputing every battle in your browser.</p>
              </div>
            </Highlight>
          )}
        </>
      )}
    </section>
  );
}
