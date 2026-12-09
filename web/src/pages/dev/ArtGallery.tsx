// Dev-only gallery (/dev/art, registered in development builds only): every creature's three stills, its idle /
// attack / hit frames playing, and the four arenas, so a human can eyeball the prepared art set.
import { useState } from "react";
import { Sprite, Still, useManifest } from "../../components/Sprite";
import { arenaUrl, mirrorFor, type Action, type CreatureRef, type Element, type Look } from "../../art/manifest";

const REFS: CreatureRef[] = [
  { kind: "hatchling" },
  ...([0, 1, 2, 3] as Element[]).flatMap((element) => (["attack", "endurance"] as const).map((path) => ({ kind: "creature" as const, element, path }))),
];
const LOOKS: Look[] = ["plain", "radiant", "scarred"];
const ACTIONS: Action[] = ["idle", "attack", "hit"];
const checker: React.CSSProperties = {
  background: "repeating-conic-gradient(#d9dbe1 0% 25%, #f1f2f5 0% 50%) 0 0 / 16px 16px",
  borderRadius: 6,
};

export function ArtGallery() {
  const { manifest, error } = useManifest();
  const [replay, setReplay] = useState(0);
  const [side, setSide] = useState<"none" | "left" | "right">("none");
  if (error) return <p className="error-text">Art manifest: {error}</p>;
  if (!manifest) return <p className="muted">Loading manifest…</p>;
  return (
    <section className="page">
      <h1>Art gallery</h1>
      <p className="muted">
        From assets/manifest.json (v{manifest.version}), frame box {manifest.frameSize.width}×{manifest.frameSize.height}, foot line y={manifest.footY}.
        Battle frames exist for the plain look only; radiant and scarred are stills.
      </p>
      <div className="row">
        <button onClick={() => setReplay((n) => n + 1)}>Replay attack / hit</button>
        {(["none", "left", "right"] as const).map((s) => (
          <button key={s} className={s === side ? "on" : ""} onClick={() => setSide(s)}>
            {s === "none" ? "as drawn" : `battle side: ${s}`}
          </button>
        ))}
      </div>
      {REFS.map((ref, i) => {
        const c = ref.kind === "hatchling" ? manifest.creatures[manifest.hatchling]! : manifest.creatures[manifest.byElementPath[String(ref.element)]![ref.path]]!;
        const mirror = side === "none" ? false : mirrorFor(manifest, ref, side);
        return (
          <div className="card" key={i}>
            <h2>
              {c.displayName} <small className="muted">facing {c.facing}{mirror ? " · mirrored" : ""}</small>
            </h2>
            <div className="sprites">
              {LOOKS.filter((l) => c.looks[l]).map((look) => (
                <figure key={look} style={{ margin: 0 }}>
                  <div style={checker}>
                    <Still creature={ref} look={look} size={160} mirror={mirror} />
                  </div>
                  <figcaption className="muted">{look} still</figcaption>
                </figure>
              ))}
            </div>
            <div className="sprites">
              {ACTIONS.map((action) => (
                <figure key={`${action}-${replay}`} style={{ margin: 0 }}>
                  <div style={checker}>
                    <Sprite creature={ref} action={action} size={160} mirror={mirror} />
                  </div>
                  <figcaption className="muted">
                    {action} · {c.actions[action].frames} frames · {c.actions[action].frameMs} ms
                  </figcaption>
                </figure>
              ))}
            </div>
          </div>
        );
      })}
      <h2>Arenas</h2>
      <div className="sprites">
        {([0, 1, 2, 3] as Element[]).map((e) => (
          <figure key={e} style={{ margin: 0 }}>
            <img src={arenaUrl(manifest, e)} width={448} height={252} alt={manifest.arenas[String(e)]?.displayName} />
            <figcaption className="muted">{manifest.arenas[String(e)]?.displayName}</figcaption>
          </figure>
        ))}
      </div>
    </section>
  );
}
