// Setup (/setup/:id): the pre-selected rival and arena, four stat rails (eight sockets each) on a 16-point budget, the focus, the
// "expected" hit range, the evolution gate (and the evolution toggle with two guesses), the signs seen so far, the
// decrypt permit, and ONE transaction: setup + optional evolution + the previous battle's settlement proof.
import { expectedRange, type EvolutionClass } from "@imago/rules";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { BackToNest, CreatureStill, ErrorBox, Waiting, WalletHint, useArtName, useWalletReady } from "../../components/game/bits";
import { GameNav } from "../../components/game/GameNav";
import { DrawnIcon, DrawnPart, Encrypted, Lock, StatIcon } from "../../components/game/drawn";
import { IconPicker } from "../../components/game/IconPicker";
import { armedFor, armedSummary, evolveRequestFor, guessBlocker } from "../../game/model/armed";
import { disarmEvolution, draftStore, useArmed } from "../../game/localState";
import { RuleCard } from "../../components/game/RuleCard";
import { GateBanner } from "../../components/game/GateBanner";
import { MiniStage } from "../../components/game/MiniStage";
import { StatRail, TokenTray } from "../../components/game/StatRail";
import { Highlight, LessonCard } from "../../components/game/tutorial/Tutorial";
import { HeartsDisplay } from "../../components/game/HeartsDisplay";
import { FocusFeedback, NatureGuide } from "../../components/game/NatureGuide";
import { SignsStrip } from "../../components/game/SignsStrip";
import { Term } from "../../components/game/Term";
import { useManifest } from "../../components/Sprite";
import { StatusBar } from "../../components/StatusBar";
import { grantPermit, hasPermit } from "../../fhe/api";
import { battleFlow, startBattle } from "../../game/battleFlow";
import { readCreature, readPendingBattle } from "../../game/chain";
import { getSettlement } from "../../game/decrypt";
import { GAME } from "../../game/deployment";
import { explainError } from "../../game/errors";
import { useAsync, useTx } from "../../game/hooks";
import {
  artOf,
  FLED_TEXT,
  fleesIfLost,
  formatX2,
  gateFor,
  isFirstGame,
  heartsView,
  lastHeartWarning,
  lossesOf,
  projectCareer,
} from "../../game/model/career";
import { BUDGET, DEFAULT_STATS, MAX_STAT, maxFor, pointsLeft, setStat, setupProblems, type Stats } from "../../game/model/setup";
import type { Settlement } from "../../game/model/settlement";
import { lessonFor, type TutorialControl } from "../../game/model/tutorial";
import { CLASS_LABEL, ELEMENT_NAMES, LIFESPAN, SEED_KIND, STAT_NAMES, type Creature } from "../../game/types";
import { loadSigns } from "../../game/signs";
import { useStore } from "../../lib/store";
import { invalidateMine } from "../../game/useMine";
import { isTerminal } from "../../tx/status";

const PERMIT_REASON = "lets your browser decrypt only your own battle signs";

export function Setup() {
  const id = Number(useParams().id);
  const valid = Number.isInteger(id) && id > 0;
  const data = useAsync(async () => {
    const c = await readCreature(id);
    const [rival, pending] = await Promise.all([c.opponent ? readCreature(c.opponent) : Promise.resolve(null), c.seed ? 0 : readPendingBattle(id)]);
    return { c, rival, pending };
  }, [id]);
  if (!valid) return <ErrorBox error={new Error("This is not a creature number.")} />;
  if (data.error && !data.data) return <section className="page"><BackToNest /><ErrorBox error={data.error} onRetry={data.reload} /></section>;
  if (!data.data)
    return (
      <section className="page">
        <BackToNest />
        <Waiting reading text={`Reading creature #${id} from Sepolia…`} />
      </section>
    );
  return <SetupLoaded c={data.data.c} rival={data.data.rival} pending={data.data.pending} reload={data.reload} />;
}

function SetupLoaded({ c, rival, pending, reload }: { c: Creature; rival: Creature | null; pending: number; reload: () => void }) {
  const navigate = useNavigate();
  const { wallet, ready } = useWalletReady();
  const flow = useStore(battleFlow);
  const isOwner = !!wallet && wallet.account.toLowerCase() === c.owner.toLowerCase();
  const art = artOf(c);
  const name = useArtName(art.ref);

  // --- the previous battle's settlement (decided, not yet on-chain): needed for the projection and the proof
  const [settlement, setSettlement] = useState<Settlement | null>(null);
  const [settleErr, setSettleErr] = useState<unknown>(null);
  const [settleNote, setSettleNote] = useState<string>("");
  const [settleStart, setSettleStart] = useState<number | undefined>();
  const [settleTry, setSettleTry] = useState(0);
  useEffect(() => {
    if (!pending) return;
    let live = true;
    setSettleErr(null);
    setSettleStart(Date.now());
    setSettleNote("Reading the result of your last battle (public decryption with proof)…");
    getSettlement(pending, { onAttempt: (a) => live && setSettleNote(`The relayer is not ready yet (attempt ${a.attempt}, ${(a.atMs / 1000).toFixed(0)} s). Retrying…`) }).then(
      (s) => live && setSettlement(s),
      (e) => live && setSettleErr(e),
    );
    return () => {
      live = false;
    };
  }, [pending, settleTry]);

  const projected = useMemo(() => projectCareer(c, pending ? (settlement?.values ?? null) : null), [c, pending, settlement]);
  const careerNow = projected;
  const hearts = heartsView(c, pending && settlement ? projected : null);
  const gate = gateFor(projected);
  const ownClass: EvolutionClass = projected.evolution?.class ?? "none";
  const radiant = ownClass === "radiant";
  const ruledOut = ownClass === "plain" ? c.guessAffinity : null;
  const ownElementKnown = c.evoClass !== "none" ? c.element : settlement?.values.evolution?.element;

  // --- setup draft
  // --- first game: the lesson of the next battle (content in game/model/tutorial.ts)
  const firstGame = isFirstGame(c);
  const nextNo = projected.battlesPlayed + 1;
  const lesson = firstGame ? lessonFor(nextNo) : null;
  const [lessonSeen, setLessonSeen] = useState(false);
  useEffect(() => setLessonSeen(false), [nextNo]);
  // the lesson's control, and the control the previous lesson pointed at after its battle (notes, gate)
  const prevLesson = firstGame ? lessonFor(nextNo - 1) : null;
  const ring = (k: TutorialControl) => isOwner && !lessonSeen && (lesson?.highlight === k || prevLesson?.afterHighlight === k);
  // a failed attempt keeps what was sealed: the draft starts from it, so "Try again" sends the same inputs
  const failedDraft = flow.record && flow.record.creatureId === c.id && flow.record.action.phase === "failed" && !flow.record.battleId ? flow.record : null;

  // --- setup draft
  // the points placed are kept per creature and battle, so a trip to the Lab and back loses nothing
  const decided = !pending || !!settlement;
  const savedDraft = () => {
    const d = draftStore.get(c.id);
    return d && d.forBattle === nextNo ? d : null;
  };
  const [stats, setStats] = useState<Stats>(() =>
    failedDraft ? (failedDraft.stats as Stats) : (savedDraft()?.stats as Stats | undefined) ?? (lesson?.suggestedSetup ? ([...lesson.suggestedSetup] as Stats) : DEFAULT_STATS),
  );
  const [focus, setFocus] = useState(() => failedDraft?.focus ?? savedDraft()?.focus ?? 0);
  useEffect(() => {
    if (failedDraft) return;
    const d = savedDraft();
    if (d) {
      setStats(d.stats as Stats);
      setFocus(d.focus);
    } else if (lesson?.suggestedSetup) setStats([...lesson.suggestedSetup] as Stats);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nextNo]);
  useEffect(() => {
    if (decided && isOwner) draftStore.set(c.id, { forBattle: nextNo, stats, focus });
  }, [decided, isOwner, c.id, nextNo, stats, focus]);
  // evolution is armed in the Lab (two guesses for this battle); the battle transaction carries it as before
  const armed = armedFor(useArmed(c.id), c.id, nextNo);
  // battle 1 of the first game: the tutorial picks the focus (the highest stat of the suggested setup)
  const tutorialFocus = lesson?.focusHidden && lesson.suggestedSetup ? lesson.suggestedSetup.indexOf(Math.max(...lesson.suggestedSetup)) : null;
  const focusToSend = radiant ? c.guessAffinity : (tutorialFocus ?? focus);
  // first game, battle 6, still unevolved: the battle carries the two end-of-life guesses
  const endOfLife = firstGame && nextNo === LIFESPAN && !projected.evolution;
  const showExpected = !firstGame || nextNo >= 2;
  const evolveReq = evolveRequestFor(armed, gate.open, endOfLife);
  const evolve = evolveReq.evolve;
  const guessMissing = guessBlocker(armed, endOfLife);
  const problems = setupProblems(stats, focusToSend);
  const rivalPublic = rival && rival.evoClass !== "none" ? rival.element : undefined;
  const expected = useMemo(
    () => (pointsLeft(stats) === 0 ? expectedRange({ setup: stats, evolution: ownClass, ownElement: ownElementKnown, opponentElement: rivalPublic }) : null),
    [stats, ownClass, ownElementKnown, rivalPublic],
  );

  const signs = useAsync(() => loadSigns(c), [c.id, c.battlesPlayed, settlement?.battleId]);

  // --- permit
  const permit = useAsync(async () => (wallet && isOwner ? hasPermit(wallet.ethereum, [GAME]) : false), [wallet?.account, isOwner]);
  const [permitErr, setPermitErr] = useState<unknown>(null);
  const askPermit = async () => {
    if (!wallet) return false;
    setPermitErr(null);
    try {
      await grantPermit(wallet.ethereum, [GAME]);
      permit.reload();
      return true;
    } catch (err) {
      setPermitErr(err);
      return false;
    }
  };

  // --- other transactions: rematch, settle (+ retire)
  const tx = useTx();
  const rivalGone = !rival || rival.status !== "active";
  const careerOver = projected.status !== "active" || projected.battlesPlayed >= LIFESPAN;

  const record = flow.record && flow.record.creatureId === c.id ? flow.record : null;
  const recordFailed = record && record.action.phase === "failed" && !record.battleId ? record : null;
  const inFlight = record && !record.battleId && !isTerminal(record.action.phase) ? record : null;
  useEffect(() => {
    // the battle scene follows the transaction from the first step (encrypting), so nothing waits below the fold
    if (record && flow.busy && !isTerminal(record.action.phase) && !record.battleId) navigate("/arena/pending", { viewTransition: true });
    else if (record?.action.txHash && !isTerminal(record.action.phase) && !record.battleId) navigate("/arena/pending");
  }, [record?.action.txHash, record?.action.phase, record?.battleId, flow.busy, navigate]);

  const canSubmit = isOwner && ready && problems.length === 0 && (!pending || !!settlement) && !flow.busy && !inFlight && !rivalGone && !careerOver && !guessMissing;

  const onSubmit = async () => {
    if (!wallet || !canSubmit) return;
    if (!permit.data && !(await askPermit())) return;
    await startBattle(wallet, {
      creatureId: c.id,
      stats,
      focus: focusToSend,
      evolve: evolveReq,
      settlement: pending ? settlement : null,
    });
  };

  if (c.seed) return <Plain c={c} text="Seed creatures only defend: they never challenge." />;
  if (c.status !== "active") return <Plain c={c} text={c.endReason === "fled" ? FLED_TEXT : "This creature's career is over."} link />;

  const fled = projected.status === "fled";
  // the rules engine says whether a loss would make it flee (never in a first game); the words depend on the mode
  const lastHeartLine = !careerOver && fleesIfLost(careerNow, evolve && gate.open) ? lastHeartWarning(careerNow.mode, gate.open && !evolve) : null;
  const scrollToSeal = () => document.getElementById("seal")?.scrollIntoView({ behavior: "smooth", block: "center" });
  const next = !isOwner
    ? null
    : fled || (careerOver && pending > 0 && settlement)
      ? { label: firstGame && !fled ? "Finish" : "Retire", onClick: scrollToSeal }
      : !careerOver && rivalGone
        ? { label: "Pick a new rival", onClick: scrollToSeal }
        : !careerOver
          ? { label: evolve && gate.open ? "Seal, evolve and battle" : "Seal and battle", onClick: scrollToSeal }
          : null;

  return (
    <section className="page setup">
      <GameNav where={`${name} #${c.id} · ${careerOver ? "career over" : `battle ${projected.battlesPlayed + 1} of ${LIFESPAN}`}`} next={next} notes={c} />
      <div className="panel setup-head">
        <CreatureStill refx={art.ref} look={art.look} size={120} />
        <div>
          <h1>
            {fled ? "Your hunchling fled" : careerOver ? "Career over" : `Battle ${projected.battlesPlayed + 1} of ${LIFESPAN}`} · {name} #{c.id}
          </h1>
          <p className="setup-stats">
            <HeartsDisplay view={hearts} /> · {projected.wins} won, {!pending || settlement ? projected.battlesPlayed - projected.wins : lossesOf(c)} lost
            {ownClass !== "none" && <> · {CLASS_LABEL[ownClass as "radiant"]}</>}
          </p>
        </div>
      </div>
      {fled && <p className="notice fled">{FLED_TEXT} Its career is over; retire it below to write the result on-chain.</p>}
      {lesson && !careerOver && isOwner && (
        <LessonCard lesson={lesson} phase="before" onNext={lessonSeen ? undefined : () => setLessonSeen(true)} nextLabel="Got it" />
      )}
      {!careerOver && (
        <Highlight on={ring("gate")}>
          <GateBanner gate={gate} />
        </Highlight>
      )}
      {!isOwner && <WalletHint action="play this creature" />}
      {wallet && !isOwner && <p className="notice">This creature belongs to {c.owner}. Connect that wallet to play it.</p>}

      {pending > 0 && !settlement && (
        <div className="card">
          {settleErr ? (
            <ErrorBox error={settleErr} onRetry={() => setSettleTry((t) => t + 1)} />
          ) : (
            <Waiting text={settleNote} since={settleStart} />
          )}
        </div>
      )}
      {pending > 0 && settlement && (
        <p className="muted">
          Last battle (<Link to={`/arena/${pending}`}>#{pending}</Link>): {settlement.values.won ? "won" : "lost"}.{" "}
          {careerOver
            ? "Its decryption proof is ready."
            : "Its decryption proof rides along with your next battle, so the result is written on-chain in the same transaction."}
        </p>
      )}

      {careerOver && pending > 0 && settlement && <CareerEnd c={c} pending={pending} settlement={settlement} tx={tx} reload={reload} fled={fled} />}

      {!careerOver && rivalGone && <Rematch c={c} tx={tx} reload={reload} />}

      {!careerOver && !rivalGone && rival && (
        <>
          <Highlight on={ring("arena")}>
            <RivalPreview rival={rival} arena={c.arena} />
          </Highlight>

          <div className="panel setup-panel">
            <h2>Your setup</h2>
            <RuleCard
              items={[
                `Spread exactly ${BUDGET} points, at most ${MAX_STAT} per stat.`,
                <>
                  <Lock open={false} /> Sealed encrypted: your rival never sees it.
                </>,
                "While you are away, your last sealed setup defends for you.",
              ]}
            />
            <Highlight on={ring("stats")}>
            {lesson?.suggestedSetup && nextNo === 1 && <p className="muted">A suggested start is filled in; tap the sockets to change it if you like.</p>}
            <div className="stat-rails">
              {STAT_NAMES.map((label, i) => (
                <StatRail
                  key={label}
                  stat={i}
                  label={label}
                  value={stats[i] ?? 0}
                  max={maxFor(stats, i)}
                  disabled={!isOwner}
                  onChange={(v) => setStats((s) => setStat(s, i, v))}
                />
              ))}
            </div>
            <TokenTray left={pointsLeft(stats)} total={BUDGET} />
            </Highlight>

            <h3>
              <Term k="focus">Focus</Term>
            </h3>
            <Highlight on={ring("focus")}>
            {radiant ? (
              <p className="muted">Radiant: its attunement is permanent, so the focus no longer matters.</p>
            ) : tutorialFocus !== null ? (
              <p className="muted">
                This time the tutorial picks your focus: <strong>{STAT_NAMES[tutorialFocus]}</strong>, your highest stat. From the next battle on you choose it.
              </p>
            ) : (
              <IconPicker
                label="Focus"
                options={STAT_NAMES.map((name, i) => ({ name, icon: <StatIcon stat={i} />, note: ruledOut === i ? "ruled out" : undefined }))}
                value={focus}
                disabled={!isOwner}
                onChange={setFocus}
              />
            )}
            {!radiant && (
              <>
                <p className="muted">
                  If the focus matches your creature's hidden affinity, that stat gets stronger for this battle.
                </p>
                <FocusFeedback focus={focusToSend} />
              </>
            )}
            </Highlight>

            {expected && showExpected && (
              <Highlight on={ring("expected")}><p className="expected">
                <Term k="expected">Expected</Term> hit: <strong>{expected.label}</strong>{" "}
                <small className="muted">(from your Power{expected.parts.effectKnown ? " and the element match-up" : ""}, against a typical Armor)</small>
              </p></Highlight>
            )}
            <NatureGuide />
          </div>

          <Highlight on={ring("evolve")}>
          <div className={`card evolve-card tone-${gate.tone}`}>
            <h2>
              <DrawnIcon name={["icon-lab", "icon-nav-watch"]} /> Evolution
            </h2>
            <p>
              <strong>{gate.headline}.</strong> {gate.detail}
            </p>
            {(gate.open || endOfLife) && (
              <div className={`armed-line ${evolve || (endOfLife && armed) ? "" : guessMissing ? "missing" : "none"}`} role="status">
                {(evolve || (endOfLife && armed)) && <DrawnPart name="icon-log-first" className="flag-img" />}
                <span>{armedSummary(armed, gate.open, endOfLife)}.</span>
                <Link className="button" to={`/lab/${c.id}`} viewTransition>
                  {armed ? "Change in the Lab" : "Choose in the Lab"}
                </Link>
                {armed && !endOfLife && (
                  <button type="button" onClick={() => disarmEvolution(c.id)}>
                    Disarm
                  </button>
                )}
              </div>
            )}
          </div>
          </Highlight>

          <Highlight on={ring("signs")}>
            <details className="setup-notes" open={ring("signs")}>
              <summary>
                <DrawnIcon name="icon-nav-notes" /> Your notes so far
              </summary>
              <SignsStrip signs={signs.data ?? []} loading={signs.loading} />
            </details>
          </Highlight>

          {isOwner && (
            <div className="card seal-card" id="seal">
              <h2>Seal and battle</h2>
              {lastHeartLine && <p className="notice warn-heart">{lastHeartLine}</p>}
              {hearts.nextProtected && (
                <p className="muted">
                  This battle is <Term k="protected">protected</Term>: losing it costs no heart.
                </p>
              )}
              {permit.data ? (
                <p className="ok-text">Decrypt permit ready: it {PERMIT_REASON}.</p>
              ) : (
                <p>
                  Your wallet will ask once for a gasless permit signature. It {PERMIT_REASON}.{" "}
                  <button disabled={!ready} onClick={() => void askPermit()}>
                    Sign the permit now
                  </button>
                </p>
              )}
              {permitErr ? <ErrorBox error={permitErr} onRetry={() => void askPermit()} /> : null}
              {problems.length > 0 && <p className="muted">{problems.join(" ")}</p>}
              {guessMissing && (
                <p className="notice">
                  {guessMissing}{" "}
                  <Link className="button primary" to={`/lab/${c.id}`} viewTransition>
                    Go to the Lab
                  </Link>
                </p>
              )}
              <p className="seal-summary" data-testid="seal-summary">
                {armedSummary(armed, gate.open, endOfLife)}.
              </p>
              <button className="primary big" disabled={!canSubmit} onClick={() => void onSubmit()}>
                {evolve && gate.open ? "Seal, evolve and battle" : "Seal setup and battle"}
              </button>
              <WalletHint action="battle" />
              {(inFlight || recordFailed) && record && <StatusBar title="Battle" status={record.action} detail={flow.note} />}
              {recordFailed && (
                <ErrorBox
                  error={explainError(new Error(recordFailed.action.error ?? "Failed."))}
                  retryLabel={recordFailed.sealed ? "Try again (same sealed setup)" : "Try again"}
                  onRetry={() => void onSubmit()}
                />
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}

function Plain({ c, text, link }: { c: Creature; text: string; link?: boolean }) {
  return (
    <section className="page">
      <GameNav where={`Creature #${c.id}`} next={link ? { label: "See its card", to: `/card/${c.id}` } : null} notes={c} />
      <h1>Creature #{c.id}</h1>
      <p>{text}</p>
    </section>
  );
}

/** The rival seen from the front in its arena, on a small stage, with what is sealed about it. */
function RivalPreview({ rival, arena }: { rival: Creature; arena: number }) {
  const art = artOf(rival);
  const name = useArtName(art.ref);
  const { manifest } = useManifest();
  const arenaName = manifest?.arenas[String(arena)]?.displayName ?? "…";
  const training = rival.seed && (rival.seedKind === SEED_KIND.tutorial1 || rival.seedKind === SEED_KIND.tutorial2);
  // stock seeds and minted rivals are ordinary sealed hatchlings reserved for this career
  const reserved = rival.seed && (rival.seedKind === SEED_KIND.stock || rival.seedKind === SEED_KIND.minted);
  const evolved = rival.evoClass !== "none";
  return (
    <div className="panel rival-preview">
      <MiniStage arena={arena} rival={{ ref: art.ref, look: art.look }} className="rival-stage" label={`Your rival ${name} #${rival.id} in the ${arenaName} arena`}>
        <span className="ms-name ms-name-rival">
          {name} <small>#{rival.id}</small>
        </span>
        <span className="ms-arena-name">{arenaName} arena</span>
        {training && <DrawnPart name={["badge-training", "tag-training-rival"]} alt="Training rival" className="ms-training-badge" />}
        <span className="ms-sealed">
          {!evolved && <Encrypted what="Nature" />}
          <Encrypted what="Setup" />
        </span>
      </MiniStage>
      <RuleCard
        items={[
          training
            ? "A weakened training hunchling for your first game."
            : reserved
              ? "A hunchling, reserved for your first game."
              : evolved
                ? `Evolved: ${ELEMENT_NAMES[rival.element]}, ${CLASS_LABEL[rival.evoClass as "plain"]}.`
                : rival.evolvedAt
                  ? "Evolved (its form is not settled yet)."
                  : "A hunchling: its nature is hidden.",
          `It defends with the setup it sealed last; its owner risks nothing.${!rival.seed && rival.battlesPlayed > 0 ? ` Record ${rival.wins}–${lossesOf(rival)}, score ${formatX2(rival.scoreX2)}.` : ""}`,
          <>
            The <Term k="arena">arena</Term> is drawn at random before each battle. It never hurts you: it only helps a creature whose element matches it.
          </>,
          "Nothing on screen says so: compare “expected” with what you hit.",
        ]}
      />
    </div>
  );
}

function Rematch({ c, tx, reload }: { c: Creature; tx: ReturnType<typeof useTx>; reload: () => void }) {
  const { wallet, ready } = useWalletReady();
  const isOwner = !!wallet && wallet.account.toLowerCase() === c.owner.toLowerCase();
  const noRivals = tx.error?.code === "NoRivals";
  return (
    <div className="card" id="seal">
      <h2>{c.opponent ? "Your rival left the pool" : "Waiting for rivals"}</h2>
      <p>{c.opponent ? "The creature picked for your next battle retired. Pick a new rival: nothing is lost." : "No rival was free when your last battle ended. Pick one now."}</p>
      <button
        disabled={!isOwner || !ready || tx.busy}
        onClick={async () => {
          if (wallet && (await tx.run(wallet, "rematch", [c.id]))) reload();
        }}
      >
        Pick a new rival
      </button>
      {tx.status && !noRivals && <StatusBar title="New rival" status={tx.status} first="awaiting-signature" withDecrypt={false} />}
      {noRivals && <p className="notice">Still no rival in the pool. Try again in a little while.</p>}
      {tx.error && !noRivals && <ErrorBox error={tx.error} />}
    </div>
  );
}

function CareerEnd({
  c,
  pending,
  settlement,
  tx,
  reload,
  fled,
}: {
  c: Creature;
  pending: number;
  settlement: Settlement;
  tx: ReturnType<typeof useTx>;
  reload: () => void;
  fled: boolean;
}) {
  const { wallet, ready } = useWalletReady();
  const navigate = useNavigate();
  const first = isFirstGame(c);
  const finish = async () => {
    if (!wallet) return;
    const r = await tx.run(wallet, "settle", [pending, settlement.cleartexts, settlement.proof]);
    if (r) {
      reload();
      invalidateMine();
      navigate(`/card/${c.id}`);
    }
  };
  return (
    <div className="card" id="seal">
      <h2>{fled ? "It fled" : first ? "Finish your first game" : "Career over"}</h2>
      <p>
        {fled ? FLED_TEXT : settlement.values.won ? "Your last battle was won." : "Your last battle was lost."} Writing this result on-chain retires
        creature #{c.id}: its nature and every setup become public, and its card is final.
        {first && " Your six rivals retire with it and the dice of your battles open in the same transaction; then your card shows the evolution and your browser checks all six battles."}
      </p>
      <button className="primary big" disabled={!ready || tx.busy} onClick={() => void finish()}>
        {first ? "Finish: write the result, retire and open everything" : "Settle and retire"}
      </button>
      {tx.status && <StatusBar title={first ? "Finish" : "Settle and retire"} status={tx.status} first="awaiting-signature" withDecrypt={false} />}
      {tx.error && <ErrorBox error={tx.error} onRetry={() => void finish()} />}
    </div>
  );
}
