// Setup (/setup/:id): the pre-selected rival and arena, four stat rails (eight sockets each) on a 16-point budget, the focus, the
// "expected" hit range, the evolution gate (and the evolution toggle with two guesses), the signs seen so far, the
// decrypt permit, and ONE transaction: setup + optional evolution + the previous battle's settlement proof.
import { expectedRange, type EvolutionClass } from "@imago/rules";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { BackToNest, CreatureStill, ErrorBox, Waiting, WalletHint, useArtName, useWalletReady } from "../../components/game/bits";
import { useEvolveArt } from "../../components/game/arena/EvolutionReveal";
import { GameNav } from "../../components/game/GameNav";
import { DrawnIcon, DrawnPart, Encrypted, Lock, StatIcon } from "../../components/game/drawn";
import { WAY_ICON } from "../../components/game/Ways";
import { IconPicker } from "../../components/game/IconPicker";
import { armedFor, armedSummary, evolveRequestFor, guessBlocker } from "../../game/model/armed";
import { disarmEvolution, draftStore, markLessonSeen, useArmed, useLessonSeen } from "../../game/localState";
import { RuleCard } from "../../components/game/RuleCard";
import { MiniStage } from "../../components/game/MiniStage";
import { StatRail, TokenTray } from "../../components/game/StatRail";
import { Highlight, LessonCard, LessonParchment } from "../../components/game/tutorial/Tutorial";
import { HeartsDisplay } from "../../components/game/HeartsDisplay";
import { FocusFeedback, NatureGuide } from "../../components/game/NatureGuide";
import { SignsStrip } from "../../components/game/SignsStrip";
import { useSeasonBattle } from "../../components/game/SeasonBattle";
import { Term } from "../../components/game/Term";
import { useManifest } from "../../components/Sprite";
import type { CreatureRef, Look } from "../../art/manifest";
import { StatusBar } from "../../components/StatusBar";
import { ArenaHint } from "../../components/game/ArenaHint";
import { arenaHint } from "../../game/model/arenaElement";
import { FheStatus, useFheView } from "../../components/game/FheStatus";
import { battleFlow, presealBattle, recordFor, startBattle } from "../../game/battleFlow";
import { settlementCache } from "../../game/cache";
import { readCreature, readPendingBattle } from "../../game/chain";
import { getSettlement } from "../../game/decrypt";
import { explainError } from "../../game/errors";
import { useAsync, useTx } from "../../game/hooks";
import {
  artOf,
  FLED_TEXT,
  fleesIfLost,
  formatX2,
  gateFor,
  isFirstGame,
  lastHeartWarning,
  lossesOf,
  projectCareer,
} from "../../game/model/career";
import { BUDGET, DEFAULT_STATS, MAX_STAT, maxFor, pointsLeft, setStat, setupProblems, type Stats } from "../../game/model/setup";
import type { Settlement } from "../../game/model/settlement";
import { lessonFor, lessonRings, lessonSheetOpen, type TutorialControl } from "../../game/model/tutorial";
import { CLASS_LABEL, ELEMENT_NAMES, LIFESPAN, SEED_KIND, STAT_NAMES, type Creature } from "../../game/types";
import { loadSigns } from "../../game/signs";
import { UNLOCK_RETRY } from "../../game/model/unlockWords";
import { useStore } from "../../lib/store";
import { usePanelSound } from "../../sound";
import { invalidateMine } from "../../game/useMine";
import { useOwnView } from "../../game/useOwnView";
import { isTerminal } from "../../tx/status";
import { useIsGuest } from "../../wallet/guest";
import { walletWords } from "../../wallet/guestFlow";

/** How long a complete setup stays untouched before it is encrypted ahead of the click. */
const PRESEAL_IDLE_MS = 1_200;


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
  // a guest's wallet signs the permit silently with the battle: nothing to ask for up front
  const words = walletWords(useIsGuest());

  // --- the previous battle's settlement (decided, not yet on-chain): needed for the projection and the proof
  // known at once after a reload when this browser read it before (the header then shows the evolved look at once)
  const [settlement, setSettlement] = useState<Settlement | null>(() => (pending ? settlementCache.get(pending) : null));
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
    getSettlement(pending, { onAttempt: () => live && setSettleNote(UNLOCK_RETRY) }).then(
      (s) => live && setSettlement(s),
      (e) => live && setSettleErr(e),
    );
    return () => {
      live = false;
    };
  }, [pending, settleTry]);

  const projected = useMemo(() => projectCareer(c, pending ? (settlement?.values ?? null) : null), [c, pending, settlement]);
  const careerNow = projected;
  const gate = gateFor(projected);
  const ownClass: EvolutionClass = projected.evolution?.class ?? "none";
  const radiant = ownClass === "radiant";
  // what the player may see: the last battle's result (and an evolution it carried) stays hidden until it is watched
  const view = useOwnView(c, pending, settlement?.values ?? null, isOwner);
  const masked = view.masked;
  // the creature's look and name as its owner may see them now (an evolution watched but not on-chain yet included)
  const art = view.art;
  const name = useArtName(art.ref);
  const shownClass: EvolutionClass = view.career.evolution?.class ?? "none";
  const ruledOut = shownClass === "plain" ? c.guessAffinity : null;
  const ownElementKnown = c.evoClass !== "none" ? c.element : masked ? undefined : settlement?.values.evolution?.element;

  // --- setup draft
  // --- first game: the lesson of the next battle (content in game/model/tutorial.ts)
  const firstGame = isFirstGame(c);
  const nextNo = projected.battlesPlayed + 1;
  const lesson = firstGame ? lessonFor(nextNo) : null;
  // dismissed once per creature and battle, kept in this browser (leaving for the Lab or the Nest and coming back
  // does not reopen it)
  const lessonSeen = useLessonSeen(c.id, nextNo);
  // the lesson's control, and the control the previous lesson pointed at after its battle (notes, gate); the ring
  // stays after the lesson's sheet is closed, so the player finds what it talked about
  const prevLesson = firstGame ? lessonFor(nextNo - 1) : null;
  const ring = (k: TutorialControl) => isOwner && lessonRings(lesson, prevLesson, k);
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
    () => (pointsLeft(stats) === 0 ? expectedRange({ setup: stats, evolution: shownClass, ownElement: ownElementKnown, opponentElement: rivalPublic }) : null),
    [stats, shownClass, ownElementKnown, rivalPublic],
  );

  const hide = view.toWatch?.battleId ?? 0;
  const signs = useAsync(() => loadSigns(c, hide), [c.id, c.battlesPlayed, settlement?.battleId, hide]);

  // the decrypt permit is not asked here: the Arena asks for it (if this browser has none) when the battle's own signs
  // are first needed, after the battle is on-chain, and says what it is first (unlockWords.ts)

  // --- other transactions: rematch, settle (+ retire)
  const tx = useTx();
  const [help, setHelp] = useState(false);
  usePanelSound(help);
  const fhe = useFheView();
  const rivalGone = !rival || rival.status !== "active";
  const careerOver = projected.status !== "active" || projected.battlesPlayed >= LIFESPAN;

  const record = flow.record && flow.record.creatureId === c.id ? flow.record : null;
  const recordFailed = record && record.action.phase === "failed" && !record.battleId ? record : null;
  const inFlight = record && !record.battleId && !isTerminal(record.action.phase) ? record : null;
  // a record left in flight by a closed tab (encrypting or signing, no hash): the Arena's pending page resumes it
  const interrupted = !!inFlight && !flow.busy && !inFlight.action.txHash && !!recordFor(inFlight, wallet?.account) && !!wallet;
  useEffect(() => {
    // the battle scene follows the transaction from the first step (encrypting), so nothing waits below the fold
    if (record && flow.busy && !isTerminal(record.action.phase) && !record.battleId) navigate("/arena/pending", { viewTransition: true });
    else if (record?.action.txHash && !isTerminal(record.action.phase) && !record.battleId) navigate("/arena/pending");
    else if (interrupted) navigate("/arena/pending");
  }, [record?.action.txHash, record?.action.phase, record?.battleId, flow.busy, navigate, interrupted]);
  // a battle refused by the contract (a rival that left, a career already over): read the creature again
  const failedCode = recordFailed?.explained?.code;
  useEffect(() => {
    if (failedCode) reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recordFailed?.id, failedCode]);

  // the ranked season: the last ten minutes' warning, and the lock while an ended season's ticket waits to be counted
  const season = useSeasonBattle(c.id, isOwner, reload);
  const canSubmit = !season.lock && isOwner && ready && problems.length === 0 && (!pending || !!settlement) && !flow.busy && !inFlight && !rivalGone && !careerOver && !guessMissing;

  // sealing ahead: a complete setup left alone for a moment is encrypted already, so the click skips that wait
  // (keyed on the values, not on objects that are new at every render: the timer must survive unrelated re-renders)
  const fheReady = fhe.ready;
  const walletNow = useRef(wallet);
  walletNow.current = wallet;
  const presealWhat = wallet && canSubmit && fheReady ? `${wallet.account}|${stats.join(",")}|${focusToSend}` : null;
  useEffect(() => {
    if (!presealWhat) return;
    const t = setTimeout(() => {
      const w = walletNow.current;
      if (w) presealBattle(w, { creatureId: c.id, stats, focus: focusToSend });
    }, PRESEAL_IDLE_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presealWhat, c.id]);

  const onSubmit = async () => {
    if (!wallet || !canSubmit) return;
    await startBattle(wallet, {
      creatureId: c.id,
      stats,
      focus: focusToSend,
      evolve: evolveReq,
      settlement: pending ? settlement : null,
      // the warm-up on the way to the arena shows what this screen shows: public art only
      scene: rival
        ? {
            arena: c.arena,
            me: { id: c.id, ref: art.ref, look: art.look },
            rival: {
              id: rival.id,
              ...artOf(rival),
              training: rival.seed && (rival.seedKind === SEED_KIND.tutorial1 || rival.seedKind === SEED_KIND.tutorial2),
            },
          }
        : undefined,
    });
  };

  if (c.seed) return <Plain c={c} text="Seed creatures only defend: they never challenge." />;
  if (c.status !== "active") return <Plain c={c} text={c.endReason === "fled" ? FLED_TEXT : "This creature's career is over."} link />;

  const fled = projected.status === "fled";
  // the rules engine says whether a loss would make it flee (never in a first game); the words depend on the mode
  // (not while the last battle is unwatched: the warning would tell its result)
  const lastHeartLine = !masked && !careerOver && fleesIfLost(careerNow, evolve && gate.open) ? lastHeartWarning(careerNow.mode, gate.open && !evolve) : null;
  const toWatch = view.toWatch && view.marker ? { ...view.toWatch, marker: view.marker } : null;
  // the career ended in the unwatched battle (its sixth, or a flee): the board only leads to that battle
  const watchFirst = !!toWatch && careerOver;
  const head = masked
    ? c.battlesPlayed >= LIFESPAN
      ? "Career over"
      : `Battle ${c.battlesPlayed + 1} of ${LIFESPAN}`
    : fled
      ? "Fled"
      : careerOver
        ? "Career over"
        : `Battle ${projected.battlesPlayed + 1} of ${LIFESPAN}`;
  const playing = !careerOver && !rivalGone && !!rival;
  const sealLabel = evolve && gate.open ? "Seal, evolve and battle" : "Seal and battle";
  const sealWhat = evolve && gate.open ? "the battle and the evolution" : "the battle";
  // the lesson flies in on a parchment once; never over a battle or permit being signed or sent
  const lessonOpen = lessonSheetOpen({ lesson, careerOver, isOwner, seen: lessonSeen, busy: flow.busy || !!inFlight });
  // the one line under the primary action: what still blocks it, else what the battle carries
  const blocker = !isOwner
    ? null
    : pending > 0 && !settlement
      ? null
      : problems.length > 0
        ? problems.join(" ")
        : guessMissing
          ? guessMissing
          : !fhe.ready && !fhe.failed
            ? "Sealing opens as soon as encryption is ready."
            : null;

  return (
    <section className={`page setup setup-game ${playing ? "playing" : "ended"}`}>
      <div className="sg-side">
        {playing && rival ? (
          <Highlight on={ring("arena")}>
            <FaceOff me={{ id: c.id, ...art }} mine={!wallet || isOwner} rival={rival} arena={c.arena} />
          </Highlight>
        ) : (
          <div className="sg-me-art panel slim">
            <CreatureStill refx={art.ref} look={art.look} size={96} />
          </div>
        )}
        <div className={`sg-me panel slim ${playing ? "line" : ""}`}>
          {/* before a battle the creature and its name stand on the stage above: this is its line only */}
          {!playing && <CreatureStill refx={art.ref} look={art.look} size={52} />}
          <div className="sg-me-text">
            <strong>
              {playing ? (
                head
              ) : (
                <>
                  {name} <small>#{c.id}</small>
                </>
              )}
            </strong>
            <span className="sg-me-line">
              {!playing && (
                <>
                  <span className="sg-me-part">{head}</span> ·{" "}
                </>
              )}
              <span className="sg-me-part">
                {view.wins} won, {view.losses} lost
              </span>
              {shownClass !== "none" && (
                <>
                  {" · "}
                  <span className="sg-me-part">{CLASS_LABEL[shownClass as "radiant"]}</span>
                </>
              )}
            </span>
            <HeartsDisplay view={view.hearts} compact />
            {toWatch && (
              <Link className="sg-me-watch to-watch" to={`/arena/${toWatch.battleId}`}>
                {toWatch.marker}
              </Link>
            )}
          </div>
        </div>
        {!careerOver && !masked && (
          <Highlight on={ring("gate") || ring("evolve")}>
            <div className={`sg-gate tone-${gate.tone}`} role="status">
              <span className="sg-gate-head">
                <Lock open={gate.tone === "open" || gate.tone === "last"} title={gate.open ? "Gate open" : "Gate closed"} /> <strong>{/^evolution/i.test(gate.headline) ? gate.headline : `Evolution: ${gate.headline}`}.</strong>
              </span>
              {(gate.open || endOfLife) && (
                <span className={`armed-line ${evolve || (endOfLife && armed) ? "" : guessMissing ? "missing" : "none"}`}>
                  {(evolve || (endOfLife && armed)) && <DrawnPart name="icon-log-first" className="flag-img" />}
                  <span>{armedSummary(armed, gate.open, endOfLife)}.</span>
                  <Link className="button game-btn" to={`/lab/${c.id}`} viewTransition>
                    <DrawnIcon name={WAY_ICON.lab} />
                    {armed ? "Change" : "Lab"}
                  </Link>
                  {armed && !endOfLife && (
                    <button type="button" className="game-btn" onClick={() => disarmEvolution(c.id)}>
                      Disarm
                    </button>
                  )}
                </span>
              )}
            </div>
          </Highlight>
        )}
      </div>

      <div className="sg-board panel">
        <div className="sg-board-head">
          <h2>{watchFirst && toWatch ? `Battle ${toWatch.battleNo} is fought` : fled ? "It fled" : careerOver ? "Career over" : rivalGone ? "New rival" : "Your setup"}</h2>
          {playing && <TokenTray left={pointsLeft(stats)} total={BUDGET} />}
          <button type="button" className="sg-help-btn" onClick={() => setHelp(true)} aria-label="Help, rules and career notes" title="Help, rules and career notes">
            ?
          </button>
        </div>

        {fled && !masked && <p className="notice fled">{FLED_TEXT}</p>}
        {watchFirst && toWatch && (
          <div className="card" id="seal">
            <p>Watch it to see what comes next.</p>
            <Link className="button primary big" to={`/arena/${toWatch.battleId}`} viewTransition>
              Watch battle {toWatch.battleNo} →
            </Link>
          </div>
        )}
        {wallet && !isOwner && <p className="notice">This creature belongs to {c.owner}. Connect that wallet to play it.</p>}
        {pending > 0 && settleErr ? <ErrorBox error={settleErr} onRetry={() => setSettleTry((t) => t + 1)} /> : null}
        {careerOver && !masked && pending > 0 && settlement && <CareerEnd c={c} pending={pending} settlement={settlement} tx={tx} reload={reload} fled={fled} />}
        {careerOver && !masked && pending > 0 && !settlement && !settleErr && <Waiting text={settleNote} since={settleStart} />}
        {!careerOver && rivalGone && <Rematch c={c} tx={tx} reload={reload} />}

        {playing && (
          <>
            <Highlight on={ring("stats")}>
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
            </Highlight>
            <Highlight on={ring("focus")}>
              <div className="sg-focus">
                {shownClass === "radiant" ? (
                  <p className="muted">Radiant: its attunement is permanent, so the focus no longer matters.</p>
                ) : tutorialFocus !== null ? (
                  <p className="muted">
                    This time the tutorial picks your <Term k="focus">focus</Term>: <strong>{STAT_NAMES[tutorialFocus]}</strong>, your highest stat.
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
              </div>
            </Highlight>
            <div className="sg-read">
              {expected && showExpected && (
                <Highlight on={ring("expected")}>
                  <p className="expected">
                    <Term k="expected">Expected</Term> hit: <strong>{expected.label}</strong>
                  </p>
                </Highlight>
              )}
              {shownClass !== "radiant" && <FocusFeedback focus={focusToSend} brief />}
            </div>
          </>
        )}
      </div>

      {playing && (
        <div className="sg-action" id="seal">
          <div className="sg-action-text">
            {season.lock && isOwner ? season.lock.text : null}
            {!(season.lock && isOwner) && (
              <>
                {season.warning && <p className="sg-season-warn">{season.warning}</p>}
                {lastHeartLine ? (
                  <p className="warn-heart">{lastHeartLine}</p>
                ) : view.hearts.nextProtected ? (
                  <p className="sg-protected">
                    This battle is <Term k="protected">protected</Term>: losing it costs no heart.
                  </p>
                ) : null}
                {pending > 0 && !settlement && !settleErr && <Waiting text={settleNote} since={settleStart} />}
                {blocker && <p className="sg-blocker">{blocker}</p>}
                {!blocker && isOwner && !(pending > 0 && !settlement) && (
                  <p className="seal-summary" data-testid="seal-summary">
                    <span className="sg-armed-sum">{armedSummary(armed, gate.open, endOfLife)}.</span>{" "}
                  </p>
                )}
                {isOwner && !blocker && words.why(sealWhat) && <p className="muted sg-wallet-why">{words.why(sealWhat)}</p>}
                <WalletHint action="battle" />
                {!fhe.ready && <FheStatus className="sg-fhe" />}
              </>
            )}
          </div>
          {isOwner && season.lock?.button}
          {isOwner && !season.lock && (
            <button className="primary big sg-seal" disabled={!canSubmit || (!fhe.ready && !fhe.failed)} onClick={() => void onSubmit()}>
              {sealLabel}
            </button>
          )}
          {(inFlight || recordFailed) && record && <StatusBar title="Battle" status={record.action} detail={flow.note} />}
          {recordFailed && (
            <ErrorBox
              error={recordFailed.explained ?? explainError(new Error(recordFailed.action.error ?? "Failed."))}
              retryLabel={recordFailed.sealed ? "Try again (same sealed setup)" : "Try again"}
              onRetry={() => void onSubmit()}
            />
          )}
        </div>
      )}

      {lessonOpen && lesson && <LessonParchment key={`${c.id}-${nextNo}`} lesson={lesson} phase="before" onClose={() => markLessonSeen(c.id, nextNo)} closeLabel="Got it" />}

      {help && (
        <SetupHelp
          onClose={() => setHelp(false)}
          lesson={lesson && !careerOver ? lesson : null}
          rival={rival}
          signs={<SignsStrip signs={signs.data ?? []} loading={signs.loading} toWatch={toWatch} />}
          gate={masked ? null : gate}
          suggested={!!lesson?.suggestedSetup && nextNo === 1}
        />
      )}
    </section>
  );
}

/** The "?" drawer: rules, the lesson, the rival, the nature guide and the notes, instead of stacked paragraphs. */
function SetupHelp({
  onClose,
  lesson,
  rival,
  signs,
  gate,
  suggested,
}: {
  onClose: () => void;
  lesson: ReturnType<typeof lessonFor> | null;
  rival: Creature | null;
  signs: React.ReactNode;
  /** null while the last battle is unwatched (the gate would tell its result). */
  gate: ReturnType<typeof gateFor> | null;
  suggested: boolean;
}) {
  useEffect(() => {
    const esc = (e: globalThis.KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  return (
    <div className="sg-overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="sg-drawer panel" role="dialog" aria-label="Help, rules and career notes">
        <div className="sg-drawer-head">
          <h2>Help and career notes</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <DrawnIcon name={["icon-close"]} />
          </button>
        </div>
        <div className="sg-drawer-body">
          {lesson && <LessonCard lesson={lesson} phase="before" />}
          <RuleCard
            title="Your setup"
            items={[
              `Spread exactly ${BUDGET} points, at most ${MAX_STAT} per stat.${suggested ? " A suggested start is filled in." : ""}`,
              <>
                <Lock open={false} /> Sealed encrypted: your rival never sees it.
              </>,
              "While you are away, your last sealed setup defends for you.",
              "If the focus matches your creature's hidden affinity, that stat gets stronger for this battle.",
            ]}
          />
          {gate && (
            <RuleCard
              title="Evolution"
              items={[
                <>
                  <strong>{gate.headline}.</strong> {gate.detail}
                </>,
              ]}
            />
          )}
          {rival && <RivalFacts rival={rival} />}
          <NatureGuide />
          <details className="setup-notes" open>
            <summary>
              <DrawnIcon name="icon-nav-notes" /> Career notes
            </summary>
            {signs}
          </details>
        </div>
      </aside>
    </div>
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

/**
 * Who meets whom: the player's creature (its look as its owner may see it now) in front on the left, the rival farther
 * back on the right, face to face in the arena, as in the battle itself. Tag, side and colour tell two equal-looking
 * hunchlings apart; what is sealed about the rival hangs on the rival's side.
 */
function FaceOff({ me, mine, rival, arena }: { me: { id: number; ref: CreatureRef; look: Look }; mine: boolean; rival: Creature; arena: number }) {
  const art = artOf(rival);
  const myName = useArtName(me.ref);
  const name = useArtName(art.ref);
  const { manifest } = useManifest();
  const arenaName = manifest?.arenas[String(arena)]?.displayName ?? "…";
  const training = rival.seed && (rival.seedKind === SEED_KIND.tutorial1 || rival.seedKind === SEED_KIND.tutorial2);
  const evolved = rival.evoClass !== "none";
  const [myTag, rivalTag] = mine ? ["You", "Your rival"] : ["Challenger", "Rival"];
  return (
    <div className="rival-preview">
      <MiniStage
        arena={arena}
        me={{ ref: me.ref, look: me.look }}
        rival={{ ref: art.ref, look: art.look }}
        className="rival-stage versus"
        label={`${myTag}: ${myName} #${me.id}, versus ${rivalTag.toLowerCase()}: ${name} #${rival.id}, in the ${arenaName} arena${manifest ? `. ${arenaHint(arena, arenaName).full}.` : ""}`}
      >
        <span className="vs-side vs-side-me">
          <span className="vs-who vs-who-me">{myTag}</span>
          <span className="ms-name">
            {myName} <small>#{me.id}</small>
          </span>
        </span>
        <span className="vs-side vs-side-rival">
          <span className="vs-who vs-who-rival">{rivalTag}</span>
          <span className="ms-name">
            {name} <small>#{rival.id}</small>
          </span>
          {training && <DrawnPart name={["badge-training", "tag-training-rival"]} alt="Training rival" className="ms-training-badge" />}
        </span>
        <span className="vs-word">
          <b>V</b>
          <i>S</i>
        </span>
        <span className="ms-arena-block">
          <span className="ms-arena-name">{arenaName} arena</span>
          {manifest && <ArenaHint arena={arena} arenaName={arenaName} className="ms-arena-hint" />}
        </span>
        <span className="ms-sealed">
          {!evolved && <Encrypted what="Nature" />}
          <Encrypted what="Setup" />
        </span>
      </MiniStage>
    </div>
  );
}

/** What is known about the rival, in short points (in the help drawer). */
function RivalFacts({ rival }: { rival: Creature }) {
  const training = rival.seed && (rival.seedKind === SEED_KIND.tutorial1 || rival.seedKind === SEED_KIND.tutorial2);
  // stock seeds and minted rivals are ordinary sealed hatchlings reserved for this career
  const reserved = rival.seed && (rival.seedKind === SEED_KIND.stock || rival.seedKind === SEED_KIND.minted);
  const evolved = rival.evoClass !== "none";
  return (
    <RuleCard
      title="Your rival"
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
  );
}

function Rematch({ c, tx, reload }: { c: Creature; tx: ReturnType<typeof useTx>; reload: () => void }) {
  const { wallet, ready } = useWalletReady();
  const isOwner = !!wallet && wallet.account.toLowerCase() === c.owner.toLowerCase();
  const noRivals = tx.error?.code === "NoRivals";
  const words = walletWords(useIsGuest());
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
      {isOwner && words.why("the new rival") && <p className="muted small">{words.why("the new rival")}</p>}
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
  // the first game's evolution at the end of life comes with this transaction: its scene (Card) loads meanwhile
  useEvolveArt(first && !fled && c.evoClass === "none", null, null);
  const { sentForYou } = walletWords(useIsGuest());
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
      {sentForYou && <p className="muted small">{sentForYou}</p>}
      {tx.status && <StatusBar title={first ? "Finish" : "Settle and retire"} status={tx.status} first="awaiting-signature" withDecrypt={false} />}
      {tx.error && <ErrorBox error={tx.error} onRetry={() => void finish()} />}
    </div>
  );
}
