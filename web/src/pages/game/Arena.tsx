// Arena (/arena/:battleId, or /arena/pending while the transaction is on its way).
// Status bar (sent -> confirmed -> decrypting, Etherscan link), then the battle played from the DECRYPTED view of
// the connected owner: three rounds in strike order. The winner comes from the public bit. Reloading at any point
// resumes from chain state plus the persisted record; nothing waits silently.
import { expectedRange, type EvolutionClass } from "@imago/rules";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import type { CreatureRef, Element, Look } from "../../art/manifest";
import { BattlePlayback } from "../../components/game/arena/BattlePlayback";
import { EvolutionReveal } from "../../components/game/arena/EvolutionReveal";
import { BackToNest, ErrorBox, Waiting, WalletHint, useArtName, useWalletReady } from "../../components/game/bits";
import { GameNav, type NextStep } from "../../components/game/GameNav";
import { HeartsDisplay } from "../../components/game/HeartsDisplay";
import { NatureButton } from "../../components/game/NatureButton";
import { NatureGuide } from "../../components/game/NatureGuide";
import { PoppedSequence, PoppedStamp } from "../../components/game/Popped";
import { StatusBar } from "../../components/StatusBar";
import { battleFlow, failBattle, markBattle, resumeBattle } from "../../game/battleFlow";
import { setupCache } from "../../game/cache";
import { findBattleTx, isZeroHandle, readBattle, readBattleHandles, readCreature, readWhen } from "../../game/chain";
import { getOwnView, getSettlement, publicNumbers } from "../../game/decrypt";
import { useAsync, useTx } from "../../game/hooks";
import { artOf, classAtBattle, FLED_TEXT, heartsView, isFirstGame, projectCareer, stageHearts } from "../../game/model/career";
import { lessonFor } from "../../game/model/tutorial";
import { Highlight, LessonCard } from "../../components/game/tutorial/Tutorial";
import { outcomeOf } from "../../game/model/outcome";
import { buildScript, ownerView, type DecryptedView, type Role, type Step } from "../../game/model/script";
import type { Settlement } from "../../game/model/settlement";
import { LIFESPAN, SEED_KIND, type Battle, type Creature } from "../../game/types";
import { PATH_OF_AFFINITY } from "@imago/rules";
import { useStore } from "../../lib/store";
import { advance, isTerminal, startAction, type ActionStatus } from "../../tx/status";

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
  const r = flow.record;
  useEffect(() => {
    void resumeBattle();
  }, [r?.id]);
  useEffect(() => {
    if (r?.battleId) navigate(`/arena/${r.battleId}`, { replace: true });
  }, [r?.battleId, navigate]);
  return (
    <section className="page arena">
      <GameNav where="Arena · battle on its way" next={r && r.action.phase === "failed" ? { label: "Back to the setup", to: `/setup/${r.creatureId}` } : null} />
      <h1>Arena</h1>
      {!r && <p className="muted">No battle is on its way in this browser. Your battles are listed on the Nest.</p>}
      {r && (
        <>
          <p>Creature #{r.creatureId} is entering the arena.</p>
          <StatusBar title="Battle" status={r.action} detail={flow.note} />
          {r.action.phase === "sent" && <Waiting text="Waiting for Sepolia to include your battle transaction (about 12 s)…" since={r.action.enteredAt} />}
          {r.action.phase === "encrypting" && <Waiting text="Encrypting your setup in this browser…" since={r.action.enteredAt} />}
          {r.action.phase === "awaiting-signature" && <Waiting text="Waiting for you to confirm the battle in your wallet…" since={r.action.enteredAt} />}
        </>
      )}
    </section>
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
      <section className="page">
        <BackToNest />
        <ErrorBox error={data.error} onRetry={data.reload} />
      </section>
    );
  if (!data.data)
    return (
      <section className="page">
        <BackToNest />
        <Waiting reading text={`Reading battle #${battleId} from Sepolia…`} />
      </section>
    );
  return <ArenaLoaded {...data.data} record={record?.action ?? null} txHash={tx.data?.txHash} reload={data.reload} />;
}

function ArenaLoaded({ b, c, d, record, txHash, reload }: Loaded & { record: ActionStatus | null; txHash?: string; reload: () => void }) {
  const { wallet } = useWalletReady();
  const account = wallet?.account.toLowerCase();
  const role: Role | "spectator" = account === c.owner.toLowerCase() ? "challenger" : account === d.owner.toLowerCase() ? "defender" : "spectator";

  // ---- public result (winner, validity, evolution bits): from chain once settled, else the public decryption
  const [settlement, setSettlement] = useState<Settlement | null>(null);
  const [pubErr, setPubErr] = useState<unknown>(null);
  const [pubNote, setPubNote] = useState("");
  const [pubTry, setPubTry] = useState(0);
  useEffect(() => {
    if (b.settled) return;
    let live = true;
    setPubErr(null);
    setPubNote("Decrypting the public result…");
    getSettlement(b.id, { onAttempt: (a) => live && setPubNote(`Public result: the relayer is not ready yet (attempt ${a.attempt}, ${(a.atMs / 1000).toFixed(0)} s)…`) }).then(
      (s) => live && setSettlement(s),
      (e) => live && setPubErr(e),
    );
    return () => {
      live = false;
    };
  }, [b.id, b.settled, pubTry]);

  // ---- private view of the connected owner
  // the view handles are only emitted (BattleHandles), never stored: from this browser's memory or the event
  const handles = useAsync(() => readBattleHandles(b.id), [b.id]);
  const [view, setView] = useState<DecryptedView | null>(null);
  const [privErr, setPrivErr] = useState<unknown>(null);
  const [privNote, setPrivNote] = useState("");
  const [privTry, setPrivTry] = useState(0);
  useEffect(() => {
    if (role === "spectator" || !wallet || !handles.data) return;
    let live = true;
    setPrivErr(null);
    setPrivNote("Decrypting your battle signs (your wallet may ask for the decrypt permit once)…");
    getOwnView(wallet, handles.data, role, {
      onAttempt: (a) => live && setPrivNote(`Your signs: the relayer is not ready yet (attempt ${a.attempt}, ${(a.atMs / 1000).toFixed(0)} s)…`),
    }).then(
      (v) => live && setView(v),
      (e) => live && setPrivErr(e),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [b.id, role, wallet?.account, privTry, handles.data]);

  const won: boolean | null = b.settled ? b.challengerWins : settlement ? settlement.values.won : null;
  const valid = settlement ? settlement.values.valid : !(c.popped && c.lastBattle === b.id);
  const privateDone = role === "spectator" || !!view;
  const decrypting = won === null || !privateDone;

  // ---- status bar: the persisted record for this battle, or one built from chain state
  const [synthetic] = useState(() => startAction("confirmed"));
  const status: ActionStatus = useMemo(() => {
    const base = record ?? { ...synthetic, txHash };
    if (isTerminal(base.phase)) return base;
    let s = base.phase === "confirmed" ? advance(base, "decrypting") : base;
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

  const isLast = role === "challenger" && c.lastBattle === b.id;
  const next: NextStep | null =
    role === "defender"
      ? { label: "Your creature's card", to: `/card/${d.id}` }
      : role !== "challenger"
        ? null
        : !isLast || c.status !== "active"
          ? { label: "Card", to: `/card/${c.id}` }
          : careerOver
            ? { label: fled ? "Retire (it fled)" : isFirstGame(c) ? "Finish" : "Retire", onClick: () => document.getElementById("after")?.scrollIntoView({ behavior: "smooth", block: "center" }) }
            : won !== null
              ? { label: `Prepare battle ${b.battleNo + 1}`, to: `/setup/${c.id}` }
              : null;

  return (
    <section className="page arena">
      <GameNav where={`Battle #${b.id} · ${role === "challenger" ? `your battle ${b.battleNo} of ${LIFESPAN}` : role === "defender" ? "a defence" : "spectating"}`} next={next} notes={role === "challenger" ? c : role === "defender" ? d : null} />
      <h1>
        Battle #{b.id} · creature #{c.id} challenges #{d.id}
      </h1>
      <p className="muted">
        {role === "challenger" && `Your battle ${b.battleNo} of ${LIFESPAN}.`}
        {role === "defender" && `A defence of your creature #${d.id}: it was challenged while you were away, and fought with the setup it sealed last.`}
        {role === "spectator" && "Only the two owners can decrypt the signs of this battle; everyone can read the winner."}
      </p>
      <StatusBar title="Battle" status={status} first={record ? "encrypting" : "sent"} />
      {won === null && !pubErr && <Waiting text={pubNote} />}
      {pubErr ? <ErrorBox error={pubErr} onRetry={() => setPubTry((t) => t + 1)} /> : null}
      {role !== "spectator" && !handles.data && !handles.error && <Waiting text="Reading this battle's handles from its BattleHandles event…" />}
      {handles.error && !handles.data ? <ErrorBox error={handles.error} onRetry={handles.reload} /> : null}
      {role !== "spectator" && handles.data && !view && !privErr && <Waiting text={privNote} />}
      {privErr ? <ErrorBox error={privErr} onRetry={() => setPrivTry((t) => t + 1)} /> : null}
      {role === "spectator" && <WalletHint action="see your own battle signs" />}

      {b.autoEvolve && role === "challenger" && (
        <p className="notice">Your two end-of-life guesses are sealed into this battle. The evolution is applied when you finish the first game.</p>
      )}
      {b.evolved && evo && (
        <EvolutionReveal after={challengerArt.ref} cls={evo.cls} element={evo.element} creatureId={c.id} guesses={{ element: c.guessElement, affinity: c.guessAffinity }} />
      )}

      {script && won !== null && (
        <BattlePlayback
          arena={b.arena}
          me={{ ref: me.art.ref, look: me.art.look, name: `${myName} #${me.id}` }}
          rival={{
            ref: rival.art.ref,
            look: rival.art.look,
            name: `${rivalName} #${rival.id}`,
            tag: role !== "defender" && training ? "Training rival" : undefined,
          }}
          steps={script}
          outcome={outcome}
          hearts={role === "challenger" && c.lastBattle === b.id ? stageHearts(heartsView(c, projected)) : undefined}
        />
      )}
      {!script && won !== null && (
        <div className="card result">
          <h2>{won ? `Creature #${c.id} (challenger) won` : `Creature #${d.id} (defender) won`}</h2>
        </div>
      )}
      {role !== "spectator" && <NatureGuide />}

      {rivalPopped && won !== null && <PoppedSequence creature={rival.art.ref} look={rival.art.look} name={`Creature #${rival.id}`} />}
      {ownPopped && <PoppedSequence creature={challengerArt.ref} look={challengerArt.look} name={`Your creature #${c.id}`} />}

      {role === "challenger" && won !== null && (
        <AfterBattle c={c} b={b} settlement={settlement} projected={projected} careerOver={careerOver} fled={fled} reload={reload} />
      )}
      {role === "defender" && (
        <p>
          <Link to={`/card/${d.id}`}>Card of your creature #{d.id}</Link>
        </p>
      )}
      {ownPopped && <PoppedStamp />}
    </section>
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
}: {
  c: Creature;
  b: Battle;
  settlement: Settlement | null;
  projected: ReturnType<typeof projectCareer> | null;
  careerOver: boolean;
  fled: boolean;
  reload: () => void;
}) {
  const { wallet, ready } = useWalletReady();
  const navigate = useNavigate();
  const tx = useTx();
  const isLast = c.lastBattle === b.id;
  const hearts = heartsView(c, projected);
  const first = isFirstGame(c);
  const lesson = first && isLast ? lessonFor(b.battleNo) : null;
  const finish = async () => {
    if (!wallet || !settlement) return;
    if (await tx.run(wallet, "settle", [b.id, settlement.cleartexts, settlement.proof])) {
      reload();
      navigate(`/card/${c.id}`);
    }
  };
  return (
    <div className="card after" id="after">
      {lesson && <LessonCard lesson={lesson} phase="after" />}
      {isLast && fled && <p className="notice fled">{FLED_TEXT}</p>}
      {isLast && (
        <p>
          <HeartsDisplay view={hearts} /> · {projected?.wins ?? c.wins} won of {projected?.battlesPlayed ?? c.battlesPlayed} ·{" "}
          {fled ? "Its career is over." : careerOver ? "Career over." : `Next: battle ${b.battleNo + 1}.`}
        </p>
      )}
      <div className="row">
        {isLast && !careerOver && c.status === "active" && (
          <Link className="button primary" to={`/setup/${c.id}`}>
            Prepare battle {b.battleNo + 1}
          </Link>
        )}
        {isLast && careerOver && c.status === "active" && settlement && (
          <button className="primary big" disabled={!ready || tx.busy} onClick={() => void finish()}>
            {first && !fled ? "Finish: write the result, retire and open everything" : "Retire (write the result and reveal)"}
          </button>
        )}
        <Link to={`/card/${c.id}`}>Card</Link>
        <Link to="/">Nest</Link>
        {c.status === "active" && (
          <Highlight on={lesson?.afterHighlight === "nature"} label="Try it">
            <NatureButton creatureId={c.id} owner={c.owner} />
          </Highlight>
        )}
      </div>
      {tx.status && <StatusBar title={first ? "Finish" : "Retire"} status={tx.status} first="awaiting-signature" withDecrypt={false} />}
      {tx.error && <ErrorBox error={tx.error} onRetry={() => void finish()} />}
    </div>
  );
}
