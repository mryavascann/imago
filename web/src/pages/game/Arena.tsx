// Arena (/arena/:battleId, or /arena/pending while the transaction is on its way).
// Status bar (sent -> confirmed -> decrypting, Etherscan link), then the battle played from the DECRYPTED view of
// the connected owner: three rounds in strike order. The winner comes from the public bit. Reloading at any point
// resumes from chain state plus the persisted record; nothing waits silently.
import { expectedRange, type BarLevel, type EvolutionClass } from "@imago/rules";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { arenaUrl, mirrorFor, type CreatureRef, type Element, type Look } from "../../art/manifest";
import { BackToNest, CreatureStill, ErrorBox, Hearts, HpBar, Waiting, WalletHint, useArtName, useWalletReady } from "../../components/game/bits";
import { NatureButton } from "../../components/game/NatureButton";
import { PoppedSequence, PoppedStamp } from "../../components/game/Popped";
import { Sprite, useManifest } from "../../components/Sprite";
import { StatusBar } from "../../components/StatusBar";
import { battleFlow, failBattle, markBattle, resumeBattle } from "../../game/battleFlow";
import { setupCache } from "../../game/cache";
import { findBattleTx, readBattle, readCreature, readCreatureHandles, readWhen } from "../../game/chain";
import { getOwnView, getSettlement, publicNumbers } from "../../game/decrypt";
import { useAsync, useTx } from "../../game/hooks";
import { artOf, classAtBattle, projectCareer } from "../../game/model/career";
import { buildScript, ownerView, type DecryptedView, type Role, type Step } from "../../game/model/script";
import { classFromBits, type Settlement } from "../../game/model/settlement";
import { CLASS_LABEL, ELEMENT_NAMES, LIFESPAN, type Battle, type Creature } from "../../game/types";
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
      <BackToNest />
      <h1>Arena</h1>
      {!r && <p className="muted">No battle is on its way in this browser. Your battles are listed on the Nest.</p>}
      {r && (
        <>
          <p>Creature #{r.creatureId} is entering the arena.</p>
          <StatusBar title="Battle" status={r.action} detail={flow.note} />
          {r.action.phase === "sent" && <Waiting text="Waiting for the chain to include your battle (about 12 s on Sepolia)…" since={r.action.enteredAt} />}
          {r.action.phase === "failed" && (
            <p>
              <Link to={`/setup/${r.creatureId}`}>Back to the setup</Link>
            </p>
          )}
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
        <Waiting text={`Reading battle #${battleId} from Sepolia…`} />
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
  const [view, setView] = useState<DecryptedView | null>(null);
  const [privErr, setPrivErr] = useState<unknown>(null);
  const [privNote, setPrivNote] = useState("");
  const [privTry, setPrivTry] = useState(0);
  useEffect(() => {
    if (role === "spectator" || !wallet) return;
    let live = true;
    setPrivErr(null);
    setPrivNote("Decrypting your battle signs (your wallet may ask for the decrypt permit once)…");
    getOwnView(wallet, b, role, {
      onAttempt: (a) => live && setPrivNote(`Your signs: the relayer is not ready yet (attempt ${a.attempt}, ${(a.atMs / 1000).toFixed(0)} s)…`),
    }).then(
      (v) => live && setView(v),
      (e) => live && setPrivErr(e),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [b.id, role, wallet?.account, privTry]);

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
      return { cls: classFromBits(e.radiant, e.elementRight), element: e.element };
    }
    if (c.evoClass !== "none" && c.evolvedAt === b.battleNo) return { cls: c.evoClass, element: c.element };
    return null;
  }, [b, c, settlement]);
  const challengerClass: EvolutionClass = classAtBattle(c, b.battleNo, evo?.cls);
  const challengerArt: { ref: CreatureRef; look: Look } =
    challengerClass !== "none" && (evo || c.evoClass !== "none")
      ? { ref: { kind: "creature", element: ((evo?.element ?? c.element) & 3) as Element, path: PATH_OF_AFFINITY[c.guessAffinity] ?? "attack" }, look: challengerClass }
      : { ref: { kind: "hatchling" }, look: "plain" };
  const defenderArt = b.defenderEvolved && d.evoClass !== "none" ? artOf(d) : { ref: { kind: "hatchling" } as CreatureRef, look: "plain" as Look };

  // ---- script
  const script: Step[] | null = useMemo(() => {
    if (!view) return null;
    const ov = ownerView(view);
    const cls = role === "defender" ? (b.defenderEvolved ? d.evoClass : "none") : challengerClass;
    const setup = role === "challenger" ? setupCache.get(b.id) : null;
    const expected = setup ? expectedRange({ setup: setup.stats, evolution: cls, effectiveness: ov.effectiveness }) : null;
    return buildScript(ov, { suppressAttuned: cls === "radiant", expected });
  }, [view, role, b, c, d, challengerClass]);

  // ---- rival popped? (the rival of the connected side, or of the challenger for spectators)
  const rivalCreature = role === "defender" ? c : d;
  const rivalSeedCheck = useAsync(async () => {
    if (!rivalCreature.seed || rivalCreature.popped) return null;
    const h = await readCreatureHandles(rivalCreature.id);
    const [v] = await publicNumbers([h.recordValid]);
    return v === 1;
  }, [rivalCreature.id]);
  const rivalPopped = rivalCreature.popped || rivalSeedCheck.data === false;
  const ownPopped = role === "challenger" && !valid;

  const projected = c.lastBattle === b.id && !b.settled && settlement ? projectCareer(c, settlement.values) : null;
  const careerOver = projected ? projected.status !== "active" || projected.battlesPlayed >= LIFESPAN : c.status !== "active";

  const me = role === "defender" ? { art: defenderArt, id: d.id } : { art: challengerArt, id: c.id };
  const rival = role === "defender" ? { art: challengerArt, id: c.id } : { art: defenderArt, id: d.id };

  return (
    <section className="page arena">
      <BackToNest />
      <h1>
        Battle #{b.id} · creature #{c.id} challenges #{d.id}
      </h1>
      <p className="muted">
        {role === "challenger" && `Your battle ${b.battleNo} of ${LIFESPAN}.`}
        {role === "defender" && `A defence of your creature #${d.id}: it was challenged with the setup it sealed last.`}
        {role === "spectator" && "Only the two owners can decrypt the signs of this battle; everyone can read the winner."}
      </p>
      <StatusBar title="Battle" status={status} first={record ? "encrypting" : "sent"} />
      {won === null && !pubErr && <Waiting text={pubNote} />}
      {pubErr ? <ErrorBox error={pubErr} onRetry={() => setPubTry((t) => t + 1)} /> : null}
      {role !== "spectator" && !view && !privErr && <Waiting text={privNote} />}
      {privErr ? <ErrorBox error={privErr} onRetry={() => setPrivTry((t) => t + 1)} /> : null}
      {role === "spectator" && <WalletHint action="see your own battle signs" />}

      {b.evolved && evo && <EvolutionReveal before={{ kind: "hatchling" }} after={challengerArt.ref} cls={evo.cls as "radiant" | "plain" | "scarred"} element={evo.element} creatureId={c.id} />}

      {script && won !== null && (
        <BattleStage
          arena={b.arena}
          me={me}
          rival={rival}
          steps={script}
          result={role === "defender" ? !won : won}
          role={role as Role}
        />
      )}
      {!script && won !== null && (
        <div className="card result">
          <h2>{won ? `Creature #${c.id} (challenger) won` : `Creature #${d.id} (defender) won`}</h2>
        </div>
      )}

      {rivalPopped && won !== null && <PoppedSequence creature={rival.art.ref} look={rival.art.look} name={`Creature #${rival.id}`} />}
      {ownPopped && <PoppedSequence creature={challengerArt.ref} look={challengerArt.look} name={`Your creature #${c.id}`} />}

      {role === "challenger" && won !== null && (
        <AfterBattle c={c} b={b} settlement={settlement} projected={projected} careerOver={careerOver} reload={reload} />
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

const BAR_WORDS: Record<BarLevel, string> = { aboveHalf: "above half", halfToQuarter: "half to a quarter", belowQuarter: "below a quarter", fainted: "fainted" };

function stepText(s: Step, rivalName: string): string {
  switch (s.kind) {
    case "first":
      return s.who === "me" ? "You are faster: you strike first." : `${rivalName} is faster and strikes first.`;
    case "attuned":
      return "Attuned!";
    case "round":
      return `Round ${s.round}/3`;
    case "strike": {
      const extras = [s.surge ? "Surge!" : "", s.crit ? "Critical!" : "", s.effectiveness ?? ""].filter(Boolean).join(" ");
      const exp = s.expected ? ` (expected ${s.expected.label} · you hit ${s.label})` : "";
      return s.by === "me" ? `You hit ${s.label}. ${extras}${exp}`.trim() : `${rivalName} hits you for ${s.label}. ${extras}`.trim();
    }
    case "noStrike":
      return s.by === "me" ? "You could not strike: fainted." : `${rivalName} could not strike: fainted.`;
    case "bar":
      return `Your HP: ${BAR_WORDS[s.level]}.`;
    case "faint":
      return s.who === "me" ? "Your creature fainted." : `${rivalName} fainted!`;
  }
}

/** Plays the steps one by one (UI transitions only; the drawn frames do the moving). */
export function BattleStage({
  arena,
  me,
  rival,
  steps,
  result,
  role,
}: {
  arena: number;
  me: { art: { ref: CreatureRef; look: Look }; id: number };
  rival: { art: { ref: CreatureRef; look: Look }; id: number };
  steps: Step[];
  result: boolean;
  role: Role;
}) {
  const { manifest } = useManifest();
  const myName = useArtName(me.art.ref);
  const rivalName = `${useArtName(rival.art.ref)} #${rival.id}`;
  const [shown, setShown] = useState(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const play = () => {
    setShown(0);
    if (timer.current) clearInterval(timer.current);
    timer.current = setInterval(() => setShown((n) => (n >= steps.length ? n : n + 1)), 1100);
  };
  useEffect(() => {
    play();
    return () => {
      if (timer.current) clearInterval(timer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [steps]);
  const logRef = useRef<HTMLUListElement | null>(null);
  useEffect(() => {
    if (shown >= steps.length && timer.current) clearInterval(timer.current);
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [shown, steps.length]);

  const done = shown >= steps.length;
  const current = shown > 0 ? steps[shown - 1] : undefined;
  const past = steps.slice(0, shown);
  const bar: BarLevel = ([...past].reverse().find((s) => s.kind === "bar") as { level: BarLevel } | undefined)?.level ?? "aboveHalf";
  const round = ([...past].reverse().find((s) => s.kind === "round") as { round: number } | undefined)?.round ?? 0;
  const rivalFainted = past.some((s) => s.kind === "faint" && s.who === "rival");
  const meFainted = past.some((s) => s.kind === "faint" && s.who === "me");
  const strike = current?.kind === "strike" ? current : null;
  const myAction = strike ? (strike.by === "me" ? "attack" : "hit") : "idle";
  const rivalAction = strike ? (strike.by === "rival" ? "attack" : "hit") : "idle";
  const attunedNow = current?.kind === "attuned";

  return (
    <div className="card stage-card">
      <div className="stage" style={manifest ? { backgroundImage: `url(${arenaUrl(manifest, arena as Element)})` } : undefined}>
        <div className="round-ind">{round ? `Round ${round}/3` : "Ready"}</div>
        <div className={`fighter left ${strike?.by === "rival" ? "shake" : ""} ${meFainted ? "fainted" : ""}`}>
          {attunedNow && <div className="float attuned">Attuned!</div>}
          {strike?.by === "me" && (
            <div className="float hit-label">
              {strike.label}
              {strike.crit && <small> Critical!</small>}
              {strike.effectiveness && <small> {strike.effectiveness}</small>}
            </div>
          )}
          {manifest && <Sprite key={`me-${shown}`} creature={me.art.ref} look="plain" action={myAction} size={170} mirror={mirrorFor(manifest, me.art.ref, "left")} />}
          <HpBar level={bar} />
          <div className="fighter-name">
            {myName} #{me.id} (you)
          </div>
        </div>
        <div className={`fighter right ${strike?.by === "me" ? "shake" : ""} ${rivalFainted ? "fainted" : ""}`}>
          {strike?.by === "rival" && (
            <div className="float hit-label rival-hit">
              {strike.label}
              {strike.crit && <small> Critical!</small>}
            </div>
          )}
          {manifest && <Sprite key={`rv-${shown}`} creature={rival.art.ref} look="plain" action={rivalAction} size={170} mirror={mirrorFor(manifest, rival.art.ref, "right")} />}
          <div className="fighter-name">{rivalName}</div>
        </div>
      </div>
      <ul className="battle-log" ref={logRef} aria-live="polite">
        {past.map((s, i) => (
          <li key={i} className={`log-${s.kind} ${"by" in s ? s.by : ""} ${s.kind === "strike" && s.expected ? s.expected.compare : ""}`}>
            {stepText(s, rivalName)}
          </li>
        ))}
      </ul>
      <div className="row">
        {!done && <button onClick={() => setShown(steps.length)}>Skip</button>}
        {done && <button onClick={play}>Replay</button>}
      </div>
      {done && (
        <h2 className={`result ${result ? "win" : "loss"}`}>
          {role === "challenger" ? (result ? "You won!" : "You lost.") : result ? "Your creature defended and won." : "Your creature defended and lost."}
        </h2>
      )}
    </div>
  );
}

function EvolutionReveal({ before, after, cls, element, creatureId }: { before: CreatureRef; after: CreatureRef; cls: "radiant" | "plain" | "scarred"; element: number; creatureId: number }) {
  const [stage, setStage] = useState(0);
  useEffect(() => {
    const t1 = setTimeout(() => setStage(1), 900);
    const t2 = setTimeout(() => setStage(2), 1800);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, []);
  const name = useArtName(after);
  return (
    <div className="card evolution">
      <h2>Evolution</h2>
      <div className={`evo-stage s${stage}`}>
        {stage < 2 ? <CreatureStill refx={before} look="plain" size={180} /> : <CreatureStill refx={after} look={cls} size={180} />}
        {stage === 1 && <div className="evo-flash" aria-hidden="true" />}
      </div>
      {stage === 2 && (
        <>
          <p className={`stamp ${cls}`}>{CLASS_LABEL[cls]}</p>
          <p>
            Creature #{creatureId} became <strong>{name}</strong>, a {ELEMENT_NAMES[element]} imago. Its element and class are now public
            {cls === "radiant" ? ", and so is its affinity: both guesses were right." : "; its affinity stays sealed until it retires."} It fought this
            battle evolved.
          </p>
        </>
      )}
    </div>
  );
}

function AfterBattle({
  c,
  b,
  settlement,
  projected,
  careerOver,
  reload,
}: {
  c: Creature;
  b: Battle;
  settlement: Settlement | null;
  projected: ReturnType<typeof projectCareer> | null;
  careerOver: boolean;
  reload: () => void;
}) {
  const { wallet, ready } = useWalletReady();
  const navigate = useNavigate();
  const tx = useTx();
  const isLast = c.lastBattle === b.id;
  const hearts = projected?.hearts ?? c.hearts;
  return (
    <div className="card after">
      {isLast && (
        <p>
          <Hearts hearts={hearts} /> · {projected?.wins ?? c.wins} won of {projected?.battlesPlayed ?? c.battlesPlayed} ·{" "}
          {projected?.status === "fled" ? "Out of hearts before evolving: it flees." : careerOver ? "Career over." : `Next: battle ${c.battlesPlayed + 1}.`}
        </p>
      )}
      <div className="row">
        {isLast && !careerOver && c.status === "active" && (
          <Link className="button primary" to={`/setup/${c.id}`}>
            Next battle
          </Link>
        )}
        {isLast && careerOver && c.status === "active" && settlement && (
          <button
            className="primary"
            disabled={!ready || tx.busy}
            onClick={async () => {
              if (!wallet) return;
              if (await tx.run(wallet, "settle", [b.id, settlement.cleartexts, settlement.proof])) {
                reload();
                navigate(`/card/${c.id}`);
              }
            }}
          >
            Retire (write the result and reveal)
          </button>
        )}
        <Link to={`/card/${c.id}`}>Card</Link>
        {c.status === "active" && <NatureButton creatureId={c.id} owner={c.owner} />}
      </div>
      {tx.status && <StatusBar title="Retire" status={tx.status} first="awaiting-signature" withDecrypt={false} />}
      {tx.error && <ErrorBox error={tx.error} />}
    </div>
  );
}
