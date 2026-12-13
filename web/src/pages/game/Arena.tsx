// Arena (/arena/:battleId, or /arena/pending while the transaction is on its way).
// Status bar (sent -> confirmed -> decrypting, Etherscan link), then the battle played from the DECRYPTED view of
// the connected owner: three rounds in strike order. The winner comes from the public bit. Reloading at any point
// resumes from chain state plus the persisted record; nothing waits silently.
import { expectedRange, type EvolutionClass } from "@imago/rules";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { arenaUrl, type CreatureRef, type Element, type Look } from "../../art/manifest";
import { DrawnIcon } from "../../components/game/drawn";
import { useManifest } from "../../components/Sprite";
import { BattlePlayback } from "../../components/game/arena/BattlePlayback";
import { EvolutionReveal, useEvolveArt } from "../../components/game/arena/EvolutionReveal";
import { WarmupStage } from "../../components/game/arena/WarmupStage";
import { BackToNest, ErrorBox, Waiting, WalletHint, useArtName, useWalletReady } from "../../components/game/bits";
import { HeartsDisplay } from "../../components/game/HeartsDisplay";
import { NatureButton } from "../../components/game/NatureButton";
import { NatureGuide } from "../../components/game/NatureGuide";
import { PoppedSequence, PoppedStamp } from "../../components/game/Popped";
import { Fact, Facts, WAY_ICON, WayButton, WayLink, Ways } from "../../components/game/Ways";
import { StatusBar } from "../../components/StatusBar";
import { battleFlow, failBattle, markBattle, recordFor, resumeBattle } from "../../game/battleFlow";
import { setupCache } from "../../game/cache";
import { findBattleTx, isZeroHandle, readBattle, readBattleHandles, readCreature, readWhen } from "../../game/chain";
import { getOwnView, getSettlement, publicNumbers } from "../../game/decrypt";
import { useAsync, useElapsed, useTx } from "../../game/hooks";
import { askPermitAgain, permitStore, resetPermit } from "../../game/permit";
import { artOf, classAtBattle, FLED_TEXT, heartsView, isFirstGame, projectCareer, stageHearts } from "../../game/model/career";
import { lessonAfter, lessonFor } from "../../game/model/tutorial";
import { Highlight, LessonCard } from "../../components/game/tutorial/Tutorial";
import { clueFor, outcomeOf } from "../../game/model/outcome";
import { SIGN_LINE, signProblem, unlockView } from "../../game/model/unlockWords";
import { warmScene, type WarmScene } from "../../game/model/warmup";
import { buildScript, ownerView, type DecryptedView, type Role, type Step } from "../../game/model/script";
import type { Settlement } from "../../game/model/settlement";
import { LIFESPAN, SEED_KIND, type Battle, type Creature } from "../../game/types";
import { PATH_OF_AFFINITY } from "@imago/rules";
import { useStore } from "../../lib/store";
import { classifyError } from "../../fhe/errors";
import { describeError } from "../../lib/time";
import { invalidateMine } from "../../game/useMine";
import { markBattleWatched, markNotesHint, useNatureRefusalSeen, useNotesHint } from "../../game/localState";
import { LABEL, NOTES_HINT, sealedSetupView, type SealedSetupView } from "../../game/model/battleReport";
import { SealedSetup } from "../../components/game/SealedSetup";
import { CreatureName } from "../../components/game/names";
import { useCreatureName } from "../../names/names";
import { advance, isTerminal, startAction, type ActionStatus } from "../../tx/status";
import { useIsGuest } from "../../wallet/guest";
import { walletWords } from "../../wallet/guestFlow";

export function Arena() {
  const param = useParams().battleId;
  if (param === "pending") return <PendingArena />;
  const id = Number(param);
  if (!Number.isInteger(id) || id <= 0)
    return (
      <section className="page">
        <BackToNest />
        <ErrorBox error={new Error("This is not a battle number.")} />
      </section>
    );
  return <BattleArena key={id} battleId={id} />;
}

/** The battle transaction is on its way: follow the persisted record until the chain gives a battle id. */
function PendingArena() {
  const flow = useStore(battleFlow);
  const navigate = useNavigate();
  const { wallet } = useWalletReady();
  // a record of another account (started in this browser before a wallet switch) is not followed here
  const r = recordFor(flow.record, wallet?.account);
  const guest = useIsGuest();
  const words = walletWords(guest);
  // the signature that opens the battle's signs is asked while the transaction confirms (battleFlow.ts)
  const permit = useStore(permitStore);
  const signing = !guest && permit.phase === "asking" ? <Waiting text={SIGN_LINE} since={permit.askedAt} /> : null;
  useEffect(() => {
    if (r) void resumeBattle();
  }, [r?.id, r?.action.phase, flow.busy]);
  useEffect(() => {
    if (r?.battleId) navigate(`/arena/${r.battleId}`, { replace: true });
  }, [r?.battleId, navigate]);
  // the battle is on its way: both creatures already warm up in the arena, the steps small under them
  if (r?.scene && r.action.phase !== "failed")
    return (
      <BattleScene arena={r.scene.arena} title="Battle on its way" bare>
        <WarmupStage scene={r.scene} clockKey={r.id}>
          <div className={`warm-panel panel ${signing && r.action.phase === "sent" ? "needs-you" : ""}`}>
            <h2>Creature #{r.creatureId} is entering the arena</h2>
            <StatusBar title="Battle" status={r.action} />
            {r.action.phase === "sent" && <Waiting text="Waiting for Sepolia to include your battle transaction (about 12 s)…" since={r.action.enteredAt} />}
            {r.action.phase === "sent" && signing}
            {r.action.phase === "encrypting" && <Waiting text="Encrypting your setup in this browser (this can take 10–20 s on a phone)…" since={r.action.enteredAt} />}
            {r.action.phase === "awaiting-signature" && <Waiting text={words.arenaAwaiting} since={r.action.enteredAt} />}
          </div>
        </WarmupStage>
      </BattleScene>
    );
  return (
    <BattleScene arena={null} title="Battle on its way">
      <div className="wait-card panel pop-in">
        {!r && (
          <>
            <p>No battle is on its way in this browser.</p>
            <Link className="button primary" to="/nest">
              Go to the Nest
            </Link>
          </>
        )}
        {r && (
          <>
            <h2>Creature #{r.creatureId} is entering the arena</h2>
            <StatusBar title="Battle" status={r.action} />
            {r.action.phase === "sent" && <Waiting text="Waiting for Sepolia to include your battle transaction (about 12 s)…" since={r.action.enteredAt} />}
            {r.action.phase === "sent" && signing}
            {r.action.phase === "encrypting" && <Waiting text="Encrypting your setup in this browser (this can take 10–20 s on a phone)…" since={r.action.enteredAt} />}
            {r.action.phase === "awaiting-signature" && <Waiting text={words.arenaAwaiting} since={r.action.enteredAt} />}
            {r.action.phase === "failed" && (
              <Link className="button primary" to={`/setup/${r.creatureId}`}>
                Back to the setup
              </Link>
            )}
          </>
        )}
      </div>
    </BattleScene>
  );
}

type Loaded = { b: Battle; c: Creature; d: Creature };

async function loadBattle(battleId: number, atBlock?: number): Promise<Loaded> {
  const b = atBlock ? await readWhen((tag) => readBattle(battleId, tag), atBlock, (x) => x.challenger !== 0) : await readBattle(battleId);
  const [c, d] = await Promise.all([readCreature(b.challenger), readCreature(b.defender)]);
  return { b, c, d };
}

function BattleArena({ battleId }: { battleId: number }) {
  const flow = useStore(battleFlow);
  const record = flow.record?.battleId === battleId ? flow.record : null;
  const data = useAsync(() => loadBattle(battleId, record?.action.blockNumber), [battleId]);
  const tx = useAsync(async () => (record?.action.txHash ? { txHash: record.action.txHash } : findBattleTx(battleId)), [battleId]);
  if (data.error && !data.data)
    return (
      <BattleScene arena={null} title={`Battle #${battleId}`}>
        <div className="wait-card panel">
          <ErrorBox error={data.error} onRetry={data.reload} />
        </div>
      </BattleScene>
    );
  // read in a moment: the warm-up started on the way here goes on (same loop, same clock)
  if (!data.data && record?.scene)
    return (
      <BattleScene arena={record.scene.arena} title={`Battle #${battleId}`} bare>
        <WarmupStage scene={record.scene} clockKey={record.id}>
          <div className="warm-panel panel">
            <Waiting reading text={`Reading battle #${battleId} from Sepolia…`} />
          </div>
        </WarmupStage>
      </BattleScene>
    );
  if (!data.data)
    return (
      <BattleScene arena={null} title={`Battle #${battleId}`}>
        <div className="wait-card panel pop-in">
          <Waiting reading text={`Reading battle #${battleId} from Sepolia…`} />
        </div>
      </BattleScene>
    );
  return (
    <ArenaLoaded
      {...data.data}
      record={record?.action ?? null}
      warm={record?.scene ? { scene: record.scene, key: record.id } : null}
      txHash={tx.data?.txHash}
      reload={data.reload}
    />
  );
}

function ArenaLoaded({
  b,
  c,
  d,
  record,
  warm,
  txHash,
  reload,
}: Loaded & { record: ActionStatus | null; warm: { scene: WarmScene; key: string } | null; txHash?: string; reload: () => void }) {
  const { wallet, ws } = useWalletReady();
  const account = wallet?.account.toLowerCase();
  const guest = useIsGuest();
  const [introSeen, setIntroSeen] = useState(false);
  const [after, setAfter] = useState(false);
  // the owner's signs could not be decrypted but the public result is known: the result and the next step anyway
  const [skipped, setSkipped] = useState(false);
  const role: Role | "spectator" = account === c.owner.toLowerCase() ? "challenger" : account === d.owner.toLowerCase() ? "defender" : "spectator";

  // ---- public result (winner, validity, evolution bits): from chain once settled, else the public decryption
  const [settlement, setSettlement] = useState<Settlement | null>(null);
  const [pubErr, setPubErr] = useState<unknown>(null);
  const [pubTry, setPubTry] = useState(0);
  useEffect(() => {
    if (b.settled) return;
    let live = true;
    const stop = new AbortController();
    setPubErr(null);
    getSettlement(b.id, { signal: stop.signal }).then(
      (s) => live && setSettlement(s),
      (e) => live && setPubErr(e),
    );
    return () => {
      live = false;
      stop.abort();
    };
  }, [b.id, b.settled, pubTry]);

  // ---- private view of the connected owner
  // the view handles are only emitted (BattleHandles), never stored: from this browser's memory or the event
  const handles = useAsync(() => readBattleHandles(b.id), [b.id]);
  const [view, setView] = useState<DecryptedView | null>(null);
  const [privErr, setPrivErr] = useState<unknown>(null);
  const [privTry, setPrivTry] = useState(0);
  useEffect(() => {
    if (role === "spectator" || !wallet || !handles.data) return;
    let live = true;
    const stop = new AbortController();
    setPrivErr(null);
    getOwnView(wallet, handles.data, role, { signal: stop.signal }).then(
      (v) => live && setView(v),
      (e) => live && setPrivErr(e),
    );
    return () => {
      live = false;
      stop.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [b.id, role, wallet?.account, privTry, handles.data]);

  // ---- the two waits: the wallet's signature (if this browser has no permit yet), then the network
  const permit = useStore(permitStore);
  const [openedAt] = useState(() => Date.now());
  const [triedAt, setTriedAt] = useState(openedAt);
  const pubWaiting = !b.settled && !settlement && !pubErr;
  const privWaiting = role !== "spectator" && !!handles.data && !view && !privErr;
  // the signs are asked of the network only once the signature is there: its time is not network time
  const signedAt = pubWaiting ? 0 : (permit.doneAt ?? 0);
  const waitingSince = Math.max(triedAt, signedAt);
  const busy = pubWaiting || privWaiting;
  const waited = useElapsed(busy ? waitingSince : undefined);
  const waitedAll = useElapsed(busy ? Math.max(openedAt, signedAt) : undefined);
  const signSeconds = useElapsed(permit.phase === "asking" ? permit.askedAt : undefined);
  const sinceAsked = useElapsed(permit.phase === "asking" ? permit.lastAskedAt : undefined);
  const tryNow = () => {
    setTriedAt(Date.now());
    if (pubWaiting || pubErr) setPubTry((t) => t + 1);
    if (privWaiting || privErr) setPrivTry((t) => t + 1);
  };

  const won: boolean | null = b.settled ? b.challengerWins : settlement ? settlement.values.won : null;
  const valid = settlement ? settlement.values.valid : !(c.popped && c.lastBattle === b.id);
  const privateDone = role === "spectator" || !!view;
  const decrypting = won === null || !privateDone;

  // ---- status bar: the persisted record for this battle, or one built from chain state
  const [synthetic] = useState(() => startAction("confirmed"));
  const status: ActionStatus = useMemo(() => {
    const base = record ?? { ...synthetic, txHash };
    if (isTerminal(base.phase)) return base;
    // rebuilt from chain state: the step runs since this page opened (a later re-render must not restart its counter)
    let s = base.phase === "confirmed" ? advance(base, "decrypting", {}, record ? undefined : synthetic.enteredAt) : base;
    if (!decrypting && s.phase === "decrypting") s = advance(s, "done");
    // a status rebuilt from chain state has no meaningful timings
    return record ? s : { ...s, durations: {} };
  }, [record, synthetic, txHash, decrypting]);
  useEffect(() => {
    markBattle(b.id, "decrypting");
    if (!decrypting) markBattle(b.id, "done");
  }, [b.id, decrypting]);
  useEffect(() => {
    if (pubErr && privErr) failBattle(b.id, "Decryption did not finish; try again below.", "decrypt");
  }, [pubErr, privErr, b.id]);

  // ---- evolution carried by this battle
  const evo = useMemo(() => {
    if (!b.evolved) return null;
    if (settlement?.values.evolution) {
      const e = settlement.values.evolution;
      return { cls: e.class, element: e.element };
    }
    if (c.evoClass !== "none" && c.evolvedAt === b.battleNo) return { cls: c.evoClass, element: c.element };
    return null;
  }, [b, c, settlement]);
  // an evolution is coming: its scene's drawings load while the warm-up runs, the evolved one as soon as it is known
  useEvolveArt(b.evolved && role !== "spectator", evo ? { kind: "creature", element: (evo.element & 3) as Element, path: PATH_OF_AFFINITY[c.guessAffinity] ?? "attack" } : null, evo?.cls ?? null);
  const challengerClass: EvolutionClass = classAtBattle(c, b.battleNo, evo?.cls);
  const challengerArt: { ref: CreatureRef; look: Look } =
    challengerClass !== "none" && (evo || c.evoClass !== "none")
      ? { ref: { kind: "creature", element: ((evo?.element ?? c.element) & 3) as Element, path: PATH_OF_AFFINITY[c.guessAffinity] ?? "attack" }, look: challengerClass }
      : { ref: { kind: "hatchling" }, look: "plain" };
  const training = d.seed && (d.seedKind === SEED_KIND.tutorial1 || d.seedKind === SEED_KIND.tutorial2);
  const defenderArt = b.defenderEvolved && d.evoClass !== "none" ? artOf(d) : { ref: { kind: "hatchling" } as CreatureRef, look: "plain" as Look };

  // ---- script
  const script: Step[] | null = useMemo(() => {
    if (!view) return null;
    const ov = ownerView(view);
    const cls = role === "defender" ? (b.defenderEvolved ? d.evoClass : "none") : challengerClass;
    // "expected" shows from battle 2 on (lesson 3 teaches it; battle 1 has nothing to compare yet)
    const setup = role === "challenger" && !(isFirstGame(c) && b.battleNo < 2) ? setupCache.get(b.id) : null;
    const expected = setup ? expectedRange({ setup: setup.stats, evolution: cls, effectiveness: ov.effectiveness }) : null;
    return buildScript(ov, { suppressAttuned: cls === "radiant", expected });
  }, [view, role, b, c, d, challengerClass]);

  // ---- rival popped? (the rival of the connected side, or of the challenger for spectators)
  const rivalCreature = role === "defender" ? c : d;
  // the defender's public validity bit of this battle (0x0 for tutorial and minted rivals: valid by construction)
  const rivalSeedCheck = useAsync(async () => {
    if (role !== "challenger" || !rivalCreature.seed || rivalCreature.popped || !handles.data || isZeroHandle(handles.data.defenderValid)) return null;
    const [v] = await publicNumbers([handles.data.defenderValid]);
    return v === 1;
  }, [rivalCreature.id, handles.data?.defenderValid]);
  const rivalPopped = rivalCreature.popped || rivalSeedCheck.data === false;
  const ownPopped = role === "challenger" && !valid;

  const projected = c.lastBattle === b.id && !b.settled && settlement ? projectCareer(c, settlement.values) : null;
  const careerOver = projected ? projected.status !== "active" || projected.battlesPlayed >= LIFESPAN : c.status !== "active";
  const fled = projected ? projected.status === "fled" : c.endReason === "fled";

  const me = role === "defender" ? { art: defenderArt, id: d.id } : { art: challengerArt, id: c.id };
  const rival = role === "defender" ? { art: challengerArt, id: c.id } : { art: defenderArt, id: d.id };
  const myName = useArtName(me.art.ref);
  const rivalName = useArtName(rival.art.ref);
  // a named creature goes by its name on the stage's plates and in the battle log
  const myGiven = useCreatureName(me.id);
  const rivalGiven = useCreatureName(rival.id);

  const myWin = won === null ? null : role === "defender" ? !won : won;
  const outcome =
    script && myWin !== null && role !== "spectator"
      ? outcomeOf({
          steps: script,
          won: myWin,
          role,
          // `valid` is the challenger's validity in THIS battle (public); the defender's is not published per battle
          valid: role === "challenger" ? { me: valid, rival: true } : { me: true, rival: valid },
        })
      : null;

  // the setup the player sealed for this battle, from this browser's own copy (battle report, after-battle panel)
  const sealed = sealedSetupView(role, role === "challenger" ? setupCache.get(b.id) : null);
  const title = role === "challenger" ? `Battle ${b.battleNo} of ${LIFESPAN}` : role === "defender" ? `A defence of #${d.id}` : `Battle #${b.id}`;
  const ready = !!script && won !== null;
  // the warm-up runs while the battle is not ready, then hands over to the playback (not at all when it was ready at once)
  const [handed, setHanded] = useState(ready);
  const scene: WarmScene =
    warm?.scene ?? warmScene({ c, d, battleNo: b.battleNo, evolved: b.evolved, defenderEvolved: b.defenderEvolved, role, arena: b.arena, training: !!training });
  const warmKey = warm?.key ?? `battle-${b.id}`;
  const showIntro = ready && b.evolved && !!evo && !introSeen;
  const walletName = ws.selected?.info.name ?? "Your wallet";
  const unlock = unlockView({
    pub: { waiting: won === null && !pubErr },
    priv: { waiting: privWaiting },
    sign: { asking: permit.phase === "asking", seconds: signSeconds, sinceLast: sinceAsked },
    wallet: guest ? null : walletName,
    waited,
    waitedAll,
    privFailed: !!privErr,
    resultKnown: won !== null,
  });
  const canSkip = role === "challenger" && unlock.skip;
  const afterOverlay = (
    <div className="after-overlay scene-enter">
      <div className="after-card panel">
        {skipped && myWin !== null && <p>{myWin ? "Your creature won this battle." : "Your creature lost this battle."}</p>}
        {b.autoEvolve && <p className="notice">Your two end-of-life guesses are sealed into this battle. The evolution is applied when you finish the first game.</p>}
        {rivalPopped && <PoppedSequence creature={rival.art.ref} look={rival.art.look} name={`Creature #${rival.id}`} />}
        {ownPopped && <PoppedSequence creature={challengerArt.ref} look={challengerArt.look} name={`Your creature #${c.id}`} />}
        {ownPopped && <PoppedStamp />}
        <AfterBattle
          c={c}
          b={b}
          settlement={settlement}
          projected={projected}
          careerOver={careerOver}
          fled={fled}
          reload={reload}
          onBack={() => (skipped ? setSkipped(false) : setAfter(false))}
          sealed={sealed}
          kind={myName}
        />
      </div>
    </div>
  );

  // stays when the signs open meanwhile: "The battle again" then plays it
  if (skipped && role === "challenger" && won !== null)
    return (
      <BattleScene arena={b.arena} title={title}>
        {afterOverlay}
      </BattleScene>
    );

  const signError = privErr && !guest && permit.phase === "failed" ? signProblem(classifyError(privErr), describeError(privErr), walletName) : null;
  // something for the player to read or press now: the panel makes room for it (warmup.css)
  const needsYou = unlock.line === SIGN_LINE || unlock.tryNow || canSkip || !!privErr || !!pubErr;
  const waitingWords = (
    <>
      <h2>{role === "challenger" ? "Your battle is being fought" : role === "defender" ? "Your creature defended" : `Creature #${c.id} challenges #${d.id}`}</h2>
      <StatusBar title="Battle" status={status} first={record ? "encrypting" : "sent"} />
      {unlock.line && <Waiting text={unlock.line} since={unlock.line === SIGN_LINE ? permit.askedAt : waitingSince} />}
      {unlock.more && <p className="muted small">{unlock.more}</p>}
      {pubErr ? <ErrorBox error={pubErr} onRetry={tryNow} /> : null}
      {role !== "spectator" && !handles.data && !handles.error && <Waiting text="Reading this battle from Sepolia…" />}
      {handles.error && !handles.data ? <ErrorBox error={handles.error} onRetry={handles.reload} /> : null}
      {privErr ? (
        <ErrorBox
          error={signError ?? privErr}
          retryLabel={signError ? "Ask my wallet again" : undefined}
          onRetry={() => {
            if (permit.phase === "failed") resetPermit();
            tryNow();
          }}
        />
      ) : null}
      {(unlock.askAgain || unlock.tryNow || canSkip) && (
        <div className="row">
          {unlock.askAgain && wallet && <button onClick={() => askPermitAgain(wallet)}>Ask my wallet again</button>}
          {unlock.tryNow && <button onClick={tryNow}>Try again now</button>}
          {canSkip && (
            <button
              onClick={() => {
                markBattleWatched(b.id);
                setSkipped(true);
              }}
            >
              Skip to the result
            </button>
          )}
        </div>
      )}
      {role === "spectator" && (
        <>
          <p className="muted">Only the two owners can decrypt the signs of this battle; everyone can read the winner.</p>
          <WalletHint action="see your own battle signs" />
          {won !== null && <h3>{won ? `Creature #${c.id} (challenger) won` : `Creature #${d.id} (defender) won`}</h3>}
        </>
      )}
    </>
  );
  // a spectator never plays the battle (no signs to decrypt): the plain waiting card, no warm-up
  if (!ready && role === "spectator")
    return (
      <BattleScene arena={b.arena} title={title}>
        <div className="wait-card panel pop-in">{waitingWords}</div>
      </BattleScene>
    );

  if (!ready || !handed)
    return (
      <BattleScene arena={b.arena} title={title} bare>
        <WarmupStage scene={scene} clockKey={warmKey} ending={ready} onEnded={() => setHanded(true)}>
          {!ready && <div className={`warm-panel panel ${needsYou ? "needs-you" : ""}`}>{waitingWords}</div>}
        </WarmupStage>
      </BattleScene>
    );

  return (
    <BattleScene arena={b.arena} title={title} bare>
      {showIntro ? (
        <EvolutionReveal full arena={b.arena} after={challengerArt.ref} cls={evo!.cls} element={evo!.element} creatureId={c.id} guesses={{ element: c.guessElement, affinity: c.guessAffinity }}>
          <button className="primary big" onClick={() => setIntroSeen(true)}>
            To the battle →
          </button>
        </EvolutionReveal>
      ) : (
        <BattlePlayback
          scene
          arena={b.arena}
          me={{ ref: me.art.ref, look: me.art.look, name: `${myGiven ?? myName} #${me.id}` }}
          rival={{
            ref: rival.art.ref,
            look: rival.art.look,
            name: `${rivalGiven ?? rivalName} #${rival.id}`,
            tag: role !== "defender" && training ? "Training rival" : undefined,
          }}
          steps={script!}
          battle={String(b.id)}
          outcome={outcome}
          hearts={role === "challenger" && c.lastBattle === b.id ? stageHearts(heartsView(c, projected)) : undefined}
          /* played to its end or skipped to it: the own screens may now show this battle's result */
          onDone={role === "challenger" ? () => markBattleWatched(b.id) : undefined}
          extra={role !== "spectator" ? <NatureGuide /> : null}
          /* the other clue after "No 'Attuned!'": the owner's first game only (battle 1 shows no "expected" yet) */
          clue={clueFor({ firstGame: isFirstGame(c), battleNo: b.battleNo, role })}
          reportTop={sealed && <SealedSetup view={sealed} />}
          reportFoot={
            role === "challenger" ? (
              <Ways label="More">
                <WayLink to="/notes" icon={WAY_ICON.notes}>
                  All battles so far: {LABEL.notes} →
                </WayLink>
              </Ways>
            ) : null
          }
        >
          {role === "challenger" ? (
            <button className="primary big" onClick={() => setAfter(true)}>
              Continue →
            </button>
          ) : role === "defender" ? (
            <Link className="button primary big" to={`/card/${d.id}`}>
              Continue →
            </Link>
          ) : (
            <Link className="button primary big" to="/hall">
              Continue →
            </Link>
          )}
        </BattlePlayback>
      )}
      {after && role === "challenger" && afterOverlay}
    </BattleScene>
  );
}

/** A named creature's name over the facts after its battle ("Ember · Embermoth #226"); nothing without a name. */
function AfterName({ id, kind }: { id: number; kind: string }) {
  const given = useCreatureName(id);
  if (!given) return null;
  return (
    <p className="after-name">
      <CreatureName id={id} kind={kind} plain={null} />
    </p>
  );
}

/** The battle's scene: the arena fills it; a slim bar with the way back and the title floats on top. */
function BattleScene({ arena, title, bare = false, children }: { arena: number | null; title: string; bare?: boolean; children: ReactNode }) {
  const { manifest } = useManifest();
  return (
    <div className={`battle-scene ${bare ? "is-stage" : "is-waiting"}`}>
      {!bare && manifest && <img className="battle-bg" src={arenaUrl(manifest, (arena ?? 1) as Element)} alt="" draggable={false} />}
      <div className="battle-bar">
        <Link to="/" className="icon-btn hud-chip" title="Back to the village" viewTransition>
          <DrawnIcon name={["icon-back", "icon-nav-nest"]} />
          <span>Village</span>
        </Link>
        <span className="battle-title">{title}</span>
      </div>
      {children}
    </div>
  );
}

function AfterBattle({
  c,
  b,
  settlement,
  projected,
  careerOver,
  fled,
  reload,
  onBack,
  sealed,
  kind,
}: {
  c: Creature;
  b: Battle;
  settlement: Settlement | null;
  projected: ReturnType<typeof projectCareer> | null;
  careerOver: boolean;
  fled: boolean;
  reload: () => void;
  onBack: () => void;
  sealed: SealedSetupView | null;
  /** The creature's kind as the battle showed it ("Embermoth"). */
  kind: string;
}) {
  const { wallet, ready } = useWalletReady();
  const navigate = useNavigate();
  const tx = useTx();
  const isLast = c.lastBattle === b.id;
  const hearts = heartsView(c, projected);
  const first = isFirstGame(c);
  // lesson 1 refers back to the refusal instead of asking again when the nature step showed it (game/model/tutorial.ts)
  const refusalSeen = useNatureRefusalSeen(c.id);
  const ownLesson = first && isLast ? lessonFor(b.battleNo) : null;
  const lesson = ownLesson && lessonAfter(ownLesson, refusalSeen);
  const { sentForYou } = walletWords(useIsGuest());
  // the way to the career notes is pointed out after the first two battles only
  const hint = useNotesHint(b.id);
  useEffect(() => {
    if (hint) markNotesHint(b.id);
  }, [hint, b.id]);
  const finish = async () => {
    if (!wallet || !settlement) return;
    if (await tx.run(wallet, "settle", [b.id, settlement.cleartexts, settlement.proof])) {
      reload();
      invalidateMine();
      navigate(`/card/${c.id}`);
    }
  };
  return (
    <div className="card after" id="after">
      {lesson && !tx.status && <LessonCard lesson={lesson} phase="after" />}
      {tx.status && <StatusBar title={first ? "Finish" : "Retire"} status={tx.status} first="awaiting-signature" withDecrypt={false} />}
      {isLast && fled && <p className="notice fled">{FLED_TEXT}</p>}
      {sealed && <SealedSetup view={sealed} compact />}
      {isLast && <AfterName id={c.id} kind={kind} />}
      {isLast && (
        <Facts>
          <HeartsDisplay view={hearts} />
          <Fact icon={WAY_ICON.card}>
            {projected?.wins ?? c.wins} won of {projected?.battlesPlayed ?? c.battlesPlayed}
          </Fact>
          <Fact strong>{fled ? "Its career is over" : careerOver ? "Career over" : `Next: battle ${b.battleNo + 1}`}</Fact>
        </Facts>
      )}
      <div className="row after-actions">
        {isLast && !careerOver && c.status === "active" && (
          <Link className="button primary big" to={`/setup/${c.id}`} viewTransition>
            Prepare battle {b.battleNo + 1} →
          </Link>
        )}
        {isLast && careerOver && c.status === "active" && settlement && (
          <button className="primary big" disabled={!ready || tx.busy} onClick={() => void finish()}>
            {tx.busy ? "Finishing…" : first && !fled ? "Finish the first game" : "Retire and reveal"}
          </button>
        )}
        {isLast && careerOver && c.status === "active" && !settlement && <Waiting text="Reading the result of this battle (public decryption with proof)…" />}
        {c.status === "active" && (
          <Highlight on={lesson?.afterHighlight === "nature"} label="Try it">
            <NatureButton creatureId={c.id} owner={c.owner} />
          </Highlight>
        )}
      </div>
      {isLast && careerOver && c.status === "active" && first && !fled && (
        <p className="muted small">
          One transaction writes the result, retires your hunchling and its six rivals and opens the dice of your battles. Then your card shows its evolution and
          your browser checks all six battles.
        </p>
      )}
      {isLast && careerOver && c.status === "active" && settlement && sentForYou && <p className="muted small">{sentForYou}</p>}
      <Ways>
        <WayButton onClick={onBack} icon={WAY_ICON.replay}>
          The battle again
        </WayButton>
        <WayLink to={`/card/${c.id}`} icon={WAY_ICON.card}>
          Card
        </WayLink>
        <WayLink to="/notes" icon={WAY_ICON.notes}>
          {LABEL.notes}
        </WayLink>
        <WayLink to="/" icon={WAY_ICON.village} viewTransition>
          Village
        </WayLink>
      </Ways>
      {hint && <p className="muted small notes-hint">{NOTES_HINT}</p>}
      {tx.busy && tx.status?.phase === "sent" && <Waiting text="Waiting for Sepolia to include your transaction (about 12 s)…" since={tx.status.enteredAt} />}
      {tx.error && <ErrorBox error={tx.error} onRetry={() => void finish()} />}
    </div>
  );
}

