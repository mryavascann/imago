// Dev playground (/dev/arena): engine-generated battles played through the SAME Arena components as a real battle
// (script -> playback -> result line), with controls for the cases worth checking. Nothing touches the chain.
import { PATH_OF_AFFINITY, type EvolutionClass } from "@imago/rules";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import type { ArtManifest, CreatureRef, Element } from "../../art/manifest";
import { BattlePlayback } from "../../components/game/arena/BattlePlayback";
import { EvolutionReveal } from "../../components/game/arena/EvolutionReveal";
import { useManifest } from "../../components/Sprite";
import { useArtName } from "../../components/game/bits";
import { NatureGuide } from "../../components/game/NatureGuide";
import { PoppedSequence } from "../../components/game/Popped";
import { EvolutionSample } from "./EvolutionSample";
import { parseDevArenaLink } from "../../game/model/deepLink";
import { MOVES_BY_CREATURE, type MoveId } from "../../game/model/moves";
import { outcomeOf } from "../../game/model/outcome";
import { ANY_SCENARIO, simulate, type End, type Scenario, type Tri } from "../../game/model/sim";
import { ELEMENT_NAMES, STAT_NAMES } from "../../game/types";

const END_OPTIONS: [End, string][] = [
  ["any", "any"],
  ["koRival1", "rival faints in round 1"],
  ["koRival2", "rival faints in round 2"],
  ["koRival3", "rival faints in round 3"],
  ["koMe1", "you faint in round 1"],
  ["koMe2", "you faint in round 2"],
  ["koMe3", "you faint in round 3"],
  ["winPoints", "win on points"],
  ["lossPoints", "loss on points"],
  ["tie", "tie on HP (defender wins)"],
];

function Select<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <label className="dev-field">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </label>
  );
}

const TRI: [Tri, string][] = [
  ["any", "any"],
  ["yes", "yes"],
  ["no", "no"],
];

/** The drawn creatures, to look at every attack move: "from the battle" keeps the battle's own creature. */
const CREATURES = Object.keys(MOVES_BY_CREATURE);
function refOf(m: ArtManifest | null, name: string): CreatureRef | null {
  if (name === "hunchling") return { kind: "hatchling" };
  for (const [element, paths] of Object.entries(m?.byElementPath ?? {}))
    for (const path of ["attack", "endurance"] as const) if (paths[path] === name) return { kind: "creature", element: Number(element) as Element, path };
  return null;
}
/** A creature and one of its moves, for one side of the stage. */
function MovePicker({ side, creature, move, fallback, onCreature, onMove }: { side: string; creature: string; move: string; fallback: string; onCreature: (v: string) => void; onMove: (v: string) => void }) {
  const moves = MOVES_BY_CREATURE[creature || fallback] ?? [];
  return (
    <>
      <Select label={`${side}: creature`} value={creature} options={[["", "from the battle"], ...CREATURES.map((c): [string, string] => [c, c])]} onChange={(v) => (onCreature(v), onMove(""))} />
      <Select label={`${side}: attack move`} value={move} options={[["", "as in the game"], ...moves.map((x): [string, string] => [x, x])]} onChange={onMove} />
    </>
  );
}

export function DevArena() {
  // the URL sets the starting controls: /dev/arena?seed=3&attuned=yes&hold=12 (see game/model/deepLink.ts)
  const [params] = useSearchParams();
  const [link] = useState(() => parseDevArenaLink(params));
  const [s, setS] = useState<Scenario>({ ...ANY_SCENARIO, end: "winPoints", ...link.scenario });
  const [motion, setMotion] = useState<"system" | "full" | "reduced">(link.motion ?? "system");
  const [hold, setHold] = useState<number | undefined>(link.hold);
  const set = <K extends keyof Scenario>(k: K, v: Scenario[K]) => setS((x) => ({ ...x, [k]: v }));
  const battle = useMemo(() => simulate(s), [s]);
  const reduced = motion === "system" ? undefined : motion === "reduced";

  const evolvedRef: CreatureRef | null = battle?.evolution
    ? { kind: "creature", element: (battle.evolution.element & 3) as Element, path: PATH_OF_AFFINITY[battle.evolution.guessAffinity] ?? "attack" }
    : null;
  // ?me=riptide&memove=weave&foe=hunchling&foemove=flip: look at one attack move of any creature
  const { manifest } = useManifest();
  const [show, setShow] = useState(() => ({ me: params.get("me") ?? "", memove: params.get("memove") ?? "", foe: params.get("foe") ?? "", foemove: params.get("foemove") ?? "" }));
  const drawn = (ref: CreatureRef) => (ref.kind === "hatchling" ? "hunchling" : (manifest?.byElementPath[String(ref.element)]?.[ref.path] ?? ""));
  const meRef = useMemo<CreatureRef>(() => refOf(manifest, show.me) ?? evolvedRef ?? { kind: "hatchling" }, [manifest, show.me, evolvedRef?.kind === "creature" ? `${evolvedRef.element}${evolvedRef.path}` : ""]);
  const rivalRef = useMemo<CreatureRef>(() => refOf(manifest, show.foe) ?? { kind: "hatchling" }, [manifest, show.foe]);
  const known = (ref: CreatureRef, move: string) => (MOVES_BY_CREATURE[drawn(ref)]?.includes(move as MoveId) ? (move as MoveId) : undefined);
  const force = { me: known(meRef, show.memove), rival: known(rivalRef, show.foemove) };
  const meName = useArtName(meRef);
  const rivalName = useArtName(rivalRef);
  const outcome = battle
    ? outcomeOf({
        steps: battle.steps,
        won: battle.result.challengerWins,
        role: "challenger",
        valid: { me: battle.result.valid.challenger, rival: battle.result.valid.defender },
        hpLeft: battle.hpLeft,
      })
    : null;
  const key = JSON.stringify(s) + motion + JSON.stringify(show);
  const [played, setPlayed] = useState("");

  return (
    <section className="page dev-page">
      <p className="dev-badge">Dev playground · engine-generated battles in this browser · nothing is sent to the chain</p>
      <h1>Arena playground</h1>
      <p className="muted">
        Pick a case; the rule engine draws battles from the seed until one matches, then plays it through the real Arena playback. You are the
        challenger (left).
      </p>
      <div className="dev-controls card">
        <label className="dev-field">
          <span>Seed</span>
          <input type="number" value={s.seed} min={1} onChange={(e) => set("seed", Math.max(1, Number(e.target.value) || 1))} />
        </label>
        <button onClick={() => set("seed", s.seed + 1)}>Next seed</button>
        <Select label="Element relation" value={s.relation} options={[["any", "any"], ["superior", "superior (Very effective)"], ["neutral", "neutral"], ["weak", "weak (Not very effective)"]]} onChange={(v) => set("relation", v)} />
        <Select label="Faster" value={s.speed} options={[["any", "any"], ["me", "you"], ["rival", "the rival"], ["even", "equal speed"]]} onChange={(v) => set("speed", v)} />
        <Select label="Surge" value={s.surge} options={TRI} onChange={(v) => set("surge", v)} />
        <Select label="Crit" value={s.crit} options={TRI} onChange={(v) => set("crit", v)} />
        <Select label="Ending" value={s.end} options={END_OPTIONS} onChange={(v) => set("end", v)} />
        <Select label="Attuned! shown" value={s.attuned} options={TRI} onChange={(v) => set("attuned", v)} />
        <Select label="Arena is your element" value={s.arenaMine} options={TRI} onChange={(v) => set("arenaMine", v)} />
        <Select<EvolutionClass>
          label="Evolve in this battle"
          value={s.evolution}
          options={[["none", "no"], ["radiant", "Radiant"], ["plain", "Plain"], ["scarred", "Scarred"]]}
          onChange={(v) => set("evolution", v)}
        />
        <Select label="Popped" value={s.popped} options={[["none", "nobody"], ["me", "you (invalid setup)"], ["rival", "the rival (invalid setup)"]]} onChange={(v) => set("popped", v)} />
        <Select label="Rival" value={s.rival} options={[["pool", "pool creature"], ["tutorial1", "tutorial rival 1"], ["tutorial2", "tutorial rival 2"]]} onChange={(v) => set("rival", v)} />
        <Select label="Motion" value={motion} options={[["system", "system setting"], ["full", "full"], ["reduced", "reduced"]]} onChange={setMotion} />
        <MovePicker side="You" creature={show.me} move={show.memove} fallback={drawn(meRef)} onCreature={(me) => setShow((x) => ({ ...x, me }))} onMove={(memove) => setShow((x) => ({ ...x, memove }))} />
        <MovePicker side="Rival" creature={show.foe} move={show.foemove} fallback={drawn(rivalRef)} onCreature={(foe) => setShow((x) => ({ ...x, foe }))} onMove={(foemove) => setShow((x) => ({ ...x, foemove }))} />
        <label className="dev-field">
          <span>Hold at beat</span>
          <input type="number" min={0} value={hold ?? ""} placeholder="play" onChange={(e) => setHold(e.target.value === "" ? undefined : Math.max(0, Number(e.target.value)))} />
        </label>
      </div>

      {!battle && <p className="notice">No battle matches these controls in this seed's draws. Loosen a control or try the next seed.</p>}
      {battle && (
        <>
          <details className="dev-truth">
            <summary>Engine truth (never shown to players)</summary>
            <ul className="small">
              <li>
                You: {ELEMENT_NAMES[battle.input.challenger.element]} / {STAT_NAMES[battle.input.challenger.affinity]}, setup {battle.input.challenger.setup.join("-")}, focus{" "}
                {STAT_NAMES[battle.input.challenger.focus] ?? battle.input.challenger.focus}
                {battle.evolution && `, guesses ${ELEMENT_NAMES[battle.evolution.guessElement]} / ${STAT_NAMES[battle.evolution.guessAffinity]}`}
              </li>
              <li>
                Rival: {ELEMENT_NAMES[battle.input.defender.element]} / {STAT_NAMES[battle.input.defender.affinity]}, setup {battle.input.defender.setup.join("-")}, focus{" "}
                {STAT_NAMES[battle.input.defender.focus]}
              </li>
              <li>
                Arena {ELEMENT_NAMES[battle.input.arena]} · relation {battle.result.relation} · speed lead {battle.result.speedDiff} · strikes{" "}
                {battle.result.strikeHits.slice(0, battle.result.strikeCount).join(", ")} · HP left you {battle.hpLeft.me}, rival {battle.hpLeft.rival} ·
                found after {battle.tries} draw{battle.tries === 1 ? "" : "s"}
              </li>
            </ul>
          </details>
          {battle.note && <p className="notice">{battle.note}</p>}
          {battle.evolution && evolvedRef && (
            <EvolutionReveal
              key={`evo-${key}`}
              after={evolvedRef}
              cls={battle.evolution.cls}
              element={battle.evolution.element}
              guesses={{ element: battle.evolution.guessElement, affinity: battle.evolution.guessAffinity }}
              reducedMotion={reduced}
            />
          )}
          <BattlePlayback
            key={key}
            arena={battle.input.arena}
            me={{ ref: meRef, look: battle.evolution?.cls ?? "plain", name: meName }}
            rival={{ ref: rivalRef, look: "plain", name: rivalName, tag: s.rival === "pool" ? undefined : "Training rival" }}
            steps={battle.steps}
            battle={`dev-${s.seed}`}
            force={force}
            outcome={outcome}
            reducedMotion={reduced}
            holdBeat={hold}
            // demo hearts: a first-game creature with 3 of 4 left; a loss cracks one
            hearts={{ max: 4, before: 3, after: battle.result.challengerWins ? 3 : 2 }}
            onDone={() => setPlayed(key)}
          />
          {played === key && s.popped === "me" && <PoppedSequence key={`pop-${key}`} creature={meRef} name="Your creature" reducedMotion={reduced} />}
          {played === key && s.popped === "rival" && <PoppedSequence key={`pop-${key}`} creature={rivalRef} name="The rival" reducedMotion={reduced} />}
          <NatureGuide />
        </>
      )}
      <EvolutionSample />
    </section>
  );
}
