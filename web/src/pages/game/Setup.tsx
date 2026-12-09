// Setup (/setup/:id): the pre-selected rival and arena, four sliders on a 16-point budget, the focus, the
// "expected" hit range, the evolution gate (and the evolution toggle with two guesses), the signs seen so far, the
// decrypt permit, and ONE transaction: setup + optional evolution + the previous battle's settlement proof.
import { expectedRange, type EvolutionClass } from "@imago/rules";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { arenaUrl, type Element } from "../../art/manifest";
import { EvolutionOutcomes } from "../../components/game/arena/EvolutionReveal";
import { BackToNest, CreatureStill, ErrorBox, Waiting, WalletHint, useArtName, useWalletReady } from "../../components/game/bits";
import { GameNav } from "../../components/game/GameNav";
import { GateBanner } from "../../components/game/GateBanner";
import { Highlight, LessonCard } from "../../components/game/tutorial/Tutorial";
import { HeartsDisplay } from "../../components/game/HeartsDisplay";
import { FocusFeedback, NatureGuide } from "../../components/game/NatureGuide";
import { SignsStrip } from "../../components/game/SignsStrip";
import { Term } from "../../components/game/Term";
import { useManifest } from "../../components/Sprite";
import { StatusBar } from "../../components/StatusBar";
import { grantPermit, hasPermit } from "../../fhe/api";
import { battleFlow, startBattle } from "../../game/battleFlow";
import { setupCache, viewCache } from "../../game/cache";
import { readBattle, readCreature, readPendingBattle } from "../../game/chain";
import { getSettlement } from "../../game/decrypt";
import { GAME } from "../../game/deployment";
import { explainError } from "../../game/errors";
import { useAsync, useTx } from "../../game/hooks";
import {
  artOf,
  classAtBattle,
  FLED_TEXT,
  fleesIfLost,
  formatX2,
  gateFor,
  isFirstGame,
  heartsView,
  LAST_HEART_TEXT,
  lossesOf,
  projectCareer,
} from "../../game/model/career";
import { ownerView, signsOf, type BattleSigns } from "../../game/model/script";
import { BUDGET, DEFAULT_STATS, MAX_STAT, pointsLeft, setStat, setupProblems, type Stats } from "../../game/model/setup";
import type { Settlement } from "../../game/model/settlement";
import { lessonFor, type TutorialControl } from "../../game/model/tutorial";
import { CLASS_LABEL, ELEMENT_NAMES, LIFESPAN, NO_EVOLVE, SEED_KIND, STAT_NAMES, type Creature } from "../../game/types";
import { useStore } from "../../lib/store";
import { isTerminal } from "../../tx/status";

const PERMIT_REASON = "lets your browser decrypt only your own battle signs";

async function loadSigns(c: Creature): Promise<BattleSigns[]> {
  const ids = c.battles.slice(0, c.battlesPlayed).filter(Boolean);
  const out = await Promise.all(
    ids.map(async (id) => {
      const view = viewCache.get(id, "challenger");
      if (!view) return null;
      const b = await readBattle(id);
      const setup = setupCache.get(id);
      const cls = classAtBattle(c, b.battleNo);
      const ov = ownerView(view);
      const expected = setup ? expectedRange({ setup: setup.stats, evolution: cls, effectiveness: ov.effectiveness }) : null;
      return signsOf({
        battleId: id,
        battleNo: b.battleNo,
        arena: b.arena,
        view: ov,
        suppressAttuned: cls === "radiant",
        setup: setup?.stats,
        focus: setup?.focus,
        expected,
        won: b.settled ? b.challengerWins : undefined,
      });
    }),
  );
  return out.filter((x): x is BattleSigns => !!x);
}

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
        <Waiting text={`Reading creature #${id} from Sepolia…`} />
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
  const [stats, setStats] = useState<Stats>(() => (failedDraft ? (failedDraft.stats as Stats) : lesson?.suggestedSetup ? ([...lesson.suggestedSetup] as Stats) : DEFAULT_STATS));
  const [focus, setFocus] = useState(() => failedDraft?.focus ?? 0);
  const [evolve, setEvolve] = useState(() => failedDraft?.evolve.evolve ?? false);
  const [guessElement, setGuessElement] = useState(() => failedDraft?.evolve.guessElement ?? 0);
  const [guessAffinity, setGuessAffinity] = useState(() => failedDraft?.evolve.guessAffinity ?? 0);
  useEffect(() => {
    if (lesson?.suggestedSetup && !failedDraft) setStats([...lesson.suggestedSetup] as Stats);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nextNo]);
  // battle 1 of the first game: the tutorial picks the focus (the highest stat of the suggested setup)
  const tutorialFocus = lesson?.focusHidden && lesson.suggestedSetup ? lesson.suggestedSetup.indexOf(Math.max(...lesson.suggestedSetup)) : null;
  const focusToSend = radiant ? c.guessAffinity : (tutorialFocus ?? focus);
  // first game, battle 6, still unevolved: the battle carries the two end-of-life guesses
  const endOfLife = firstGame && nextNo === LIFESPAN && !projected.evolution;
  const showExpected = !firstGame || nextNo >= 3;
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
    if (record?.action.txHash && !isTerminal(record.action.phase) && !record.battleId) navigate("/arena/pending");
  }, [record?.action.txHash, record?.action.phase, record?.battleId, navigate]);

  const canSubmit = isOwner && ready && problems.length === 0 && (!pending || !!settlement) && !flow.busy && !inFlight && !rivalGone && !careerOver;

  const onSubmit = async () => {
    if (!wallet || !canSubmit) return;
    if (!permit.data && !(await askPermit())) return;
    await startBattle(wallet, {
      creatureId: c.id,
      stats,
      focus: focusToSend,
      evolve: evolve && gate.open ? { evolve: true, guessElement, guessAffinity } : endOfLife ? { evolve: false, guessElement, guessAffinity } : NO_EVOLVE,
      settlement: pending ? settlement : null,
    });
  };

  if (c.seed) return <Plain c={c} text="Seed creatures only defend: they never challenge." />;
  if (c.status !== "active") return <Plain c={c} text={c.endReason === "fled" ? FLED_TEXT : "This creature's career is over."} link />;

  const fled = projected.status === "fled";
  const lastHeart = !careerOver && fleesIfLost(careerNow, evolve && gate.open);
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
      <GameNav where={`${name} #${c.id} · ${careerOver ? "career over" : `battle ${projected.battlesPlayed + 1} of ${LIFESPAN}`}`} next={next} />
      <div className="setup-head">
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
          <div className="grid2">
            <RivalCard rival={rival} />
            <Highlight on={ring("arena")}>
              <ArenaCard arena={c.arena} />
            </Highlight>
          </div>

          <div className="card">
            <h2>Your setup</h2>
            <p className="muted">
              Spread exactly {BUDGET} points, at most {MAX_STAT} per stat. It is sealed encrypted: your rival never sees it, and while you are away your
              last sealed setup defends for you.
            </p>
            <Highlight on={ring("stats")}>
            {lesson?.suggestedSetup && nextNo === 1 && <p className="muted">A suggested start is filled in; move the sliders if you like.</p>}
            {STAT_NAMES.map((label, i) => (
              <label key={label} className="slider">
                <span className="slider-name">{label}</span>
                <input
                  type="range"
                  min={0}
                  max={MAX_STAT}
                  step={1}
                  value={stats[i]}
                  disabled={!isOwner}
                  onChange={(e) => setStats((s) => setStat(s, i, Number(e.target.value)))}
                  aria-label={label}
                />
                <span className="slider-value">{stats[i]}</span>
              </label>
            ))}
            <p className={pointsLeft(stats) === 0 ? "ok-text" : "muted"}>
              {pointsLeft(stats) === 0 ? "All 16 points spread." : `${pointsLeft(stats)} point${pointsLeft(stats) === 1 ? "" : "s"} left.`}
            </p>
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
              <div className="row" role="radiogroup" aria-label="Focus">
                {STAT_NAMES.map((label, i) => (
                  <button key={label} role="radio" aria-checked={focus === i} className={focus === i ? "on" : ""} disabled={!isOwner} onClick={() => setFocus(i)}>
                    {label}
                    {ruledOut === i && <small className="muted"> (ruled out)</small>}
                  </button>
                ))}
              </div>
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
            <h2>Evolution</h2>
            <p>
              <strong>{gate.headline}.</strong> {gate.detail}
            </p>
            {gate.open && (
              <>
                <label className="toggle">
                  <input type="checkbox" checked={evolve} disabled={!isOwner} onChange={(e) => setEvolve(e.target.checked)} /> Evolve this battle
                </label>
                {endOfLife && !evolve && (
                  <p>
                    <strong>Your hunchling evolves at the end of its life: make your two guesses.</strong> They are sealed into this battle and applied when
                    you finish (unless it runs out of hearts). Or tick “Evolve this battle” to evolve now and fight evolved.
                  </p>
                )}
                {(evolve || endOfLife) && (
                  <div className="guesses">
                    <label>
                      Element guess{" "}
                      <select value={guessElement} onChange={(e) => setGuessElement(Number(e.target.value))}>
                        {ELEMENT_NAMES.map((n, i) => (
                          <option key={n} value={i}>
                            {n}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Affinity guess{" "}
                      <select value={guessAffinity} onChange={(e) => setGuessAffinity(Number(e.target.value))}>
                        {STAT_NAMES.map((n, i) => (
                          <option key={n} value={i}>
                            {n}
                          </option>
                        ))}
                      </select>
                    </label>
                    <EvolutionOutcomes />
                    <p className="muted">
                      The guesses are public. Your creature turns into its true element's form; a Power or Speed guess gives the attack form, Armor or HP the
                      endurance form. {evolve ? "This battle is fought evolved." : "This battle is fought as a hunchling; the evolution comes at the end of its life."}
                    </p>
                  </div>
                )}
              </>
            )}
          </div>
          </Highlight>

          <Highlight on={ring("signs")}>
            <SignsStrip signs={signs.data ?? []} loading={signs.loading} />
          </Highlight>

          {isOwner && (
            <div className="card seal-card" id="seal">
              <h2>Seal and battle</h2>
              {lastHeart && <p className="notice warn-heart">{LAST_HEART_TEXT}{gate.open && !evolve ? " Evolving in this battle would save it: an evolved creature never flees." : ""}</p>}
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
      <GameNav where={`Creature #${c.id}`} next={link ? { label: "See its card", to: `/card/${c.id}` } : null} />
      <h1>Creature #{c.id}</h1>
      <p>{text}</p>
    </section>
  );
}

function RivalCard({ rival }: { rival: Creature }) {
  const art = artOf(rival);
  const name = useArtName(art.ref);
  const training = rival.seed && (rival.seedKind === SEED_KIND.tutorial1 || rival.seedKind === SEED_KIND.tutorial2);
  // stock seeds and minted rivals are ordinary sealed hatchlings reserved for this career
  const reserved = rival.seed && (rival.seedKind === SEED_KIND.stock || rival.seedKind === SEED_KIND.minted);
  return (
    <div className="card rival">
      <h2>Your rival</h2>
      <CreatureStill refx={art.ref} look={art.look} size={140} />
      <p>
        <strong>
          {name} #{rival.id}
        </strong>
        {training ? <span className="tag">training rival</span> : rival.seed && !reserved ? " · seed creature" : ""}
      </p>
      {training ? (
        <p className="muted">A weakened training hunchling for your first game. Its nature and setup are sealed too.</p>
      ) : reserved ? (
        <p className="muted">A hunchling: its nature is hidden and its setup is sealed.</p>
      ) : (
      <p className="muted">
        {rival.evoClass !== "none"
          ? `Evolved: ${ELEMENT_NAMES[rival.element]}, ${CLASS_LABEL[rival.evoClass]}.`
          : rival.evolvedAt
            ? "Evolved (its form is not settled yet)."
            : "A hunchling: its nature is hidden."}{" "}
        It defends with the setup it sealed last; its owner risks nothing.
        {!rival.seed && rival.battlesPlayed > 0 && ` Record ${rival.wins}–${lossesOf(rival)}, score ${formatX2(rival.scoreX2)}.`}
      </p>
      )}
    </div>
  );
}

function ArenaCard({ arena }: { arena: number }) {
  const { manifest } = useManifest();
  const a = manifest?.arenas[String(arena)];
  return (
    <div className="card">
      <h2>Arena: {a?.displayName ?? "…"}</h2>
      {manifest && <img className="arena-img" src={arenaUrl(manifest, arena as Element)} alt={a?.displayName} />}
      <p className="muted">
        One <Term k="arena">arena</Term> per element. A creature whose element matches the arena hits harder here. Nothing on screen says so: compare
        “expected” with what you hit.
      </p>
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
