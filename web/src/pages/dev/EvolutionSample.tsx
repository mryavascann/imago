// Dev sample of the evolution scene (/dev/arena): any class and creature, in a page or filling a stage as on the Arena,
// with motion, reduced motion or one held moment. The URL sets the start:
// /dev/arena?evo=scarred&evoAs=3-attack&evoFull=yes&evoAt=2100 (evoAs = element index and path).
import { useState } from "react";
import { useSearchParams } from "react-router";
import type { CreatureRef, Element } from "../../art/manifest";
import { EvolutionReveal } from "../../components/game/arena/EvolutionReveal";
import { useArtName } from "../../components/game/bits";
import { EVOLVE_TIMES, type EvolvedClass } from "../../game/model/evolveScene";
import { ELEMENT_NAMES } from "../../game/types";

const CLASSES: EvolvedClass[] = ["radiant", "plain", "scarred"];
const FORMS = [0, 1, 2, 3].flatMap((e) => (["attack", "endurance"] as const).map((p) => `${e}-${p}`));
const refOf = (form: string): CreatureRef => {
  const [e, path] = form.split("-");
  return { kind: "creature", element: Number(e) as Element, path: path === "endurance" ? "endurance" : "attack" };
};

function Form({ form }: { form: string }) {
  return (
    <>
      {useArtName(refOf(form))} ({ELEMENT_NAMES[Number(form[0])]})
    </>
  );
}

export function EvolutionSample() {
  const [params] = useSearchParams();
  const pick = <T extends string>(key: string, allowed: readonly T[], or: T): T => (allowed as readonly string[]).includes(params.get(key) ?? "") ? (params.get(key) as T) : or;
  const [cls, setCls] = useState(() => pick("evo", CLASSES, "radiant"));
  const [form, setForm] = useState(() => pick("evoAs", FORMS, "0-attack"));
  const [full, setFull] = useState(() => pick("evoFull", ["yes", "no"], "yes") === "yes");
  const [arena, setArena] = useState(1);
  const [motion, setMotion] = useState(() => pick("evoMotion", ["system", "full", "reduced"], "system"));
  const [hold, setHold] = useState<number | undefined>(() => (params.has("evoAt") ? Number(params.get("evoAt")) || 0 : undefined));
  const [run, setRun] = useState(0);
  const after = refOf(form);
  const reveal = (
    <EvolutionReveal
      key={`${cls}${form}${motion}${full}${run}`}
      full={full}
      arena={arena}
      after={after}
      cls={cls}
      element={Number(form[0])}
      guesses={{ element: 0, affinity: 1 }}
      reducedMotion={motion === "system" ? undefined : motion === "reduced"}
      hold={hold}
    >
      <button className="primary big" onClick={() => setRun((n) => n + 1)}>
        Play again
      </button>
    </EvolutionReveal>
  );
  return (
    <>
      <h2 id="evolution-scene">Evolution scene</h2>
      <div className="dev-controls card">
        <label className="dev-field">
          <span>Class</span>
          <select value={cls} onChange={(e) => setCls(e.target.value as EvolvedClass)}>
            {CLASSES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label className="dev-field">
          <span>Creature</span>
          <select value={form} onChange={(e) => setForm(e.target.value)}>
            {FORMS.map((f) => (
              <option key={f} value={f}>
                <Form form={f} />
              </option>
            ))}
          </select>
        </label>
        <label className="dev-field">
          <span>Where</span>
          <select value={full ? "yes" : "no"} onChange={(e) => setFull(e.target.value === "yes")}>
            <option value="yes">the whole stage (Arena)</option>
            <option value="no">in a page (Watch)</option>
          </select>
        </label>
        <label className="dev-field">
          <span>Arena behind it</span>
          <select value={arena} onChange={(e) => setArena(Number(e.target.value))}>
            {ELEMENT_NAMES.map((n, i) => (
              <option key={n} value={i}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <label className="dev-field">
          <span>Motion</span>
          <select value={motion} onChange={(e) => setMotion(e.target.value as typeof motion)}>
            <option value="system">system setting</option>
            <option value="full">full</option>
            <option value="reduced">reduced</option>
          </select>
        </label>
        <label className="dev-field">
          <span>Hold at (ms, 0-{EVOLVE_TIMES.end})</span>
          <input type="number" min={0} step={50} value={hold ?? ""} placeholder="play" onChange={(e) => setHold(e.target.value === "" ? undefined : Math.max(0, Number(e.target.value)))} />
        </label>
        <button onClick={() => setRun((n) => n + 1)}>Play the scene</button>
      </div>
      {full ? (
        <div className="evo-host" style={{ height: "min(82vh, 620px)" }}>
          {reveal}
        </div>
      ) : (
        reveal
      )}
    </>
  );
}
