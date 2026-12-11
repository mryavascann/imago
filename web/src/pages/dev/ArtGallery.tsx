// Dev-only gallery (/dev/art, registered in development builds only): every creature's three stills, its idle /
// attack / hit frames playing, and the four arenas, so a human can eyeball the prepared art set.
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { Sprite, Still, useManifest } from "../../components/Sprite";
import { arenaUrl, mirrorFor, type Action, type CreatureRef, type Element, type Look, type View } from "../../art/manifest";
import { StatusBar } from "../../components/StatusBar";
import { advance, startAction, type ActionPhase, type ActionStatus } from "../../tx/status";

/** A status that walked to `phase` (or failed there), with made-up times, for the strip samples below. */
function sampleStatus(first: ActionPhase, to: ActionPhase, failed = false): ActionStatus {
  const order: ActionPhase[] = ["encrypting", "awaiting-signature", "sent", "confirmed", "decrypting", "done"];
  let s = startAction(first, 0);
  let at = 0;
  for (const p of order.slice(order.indexOf(first) + 1, order.indexOf(to) + 1)) s = advance(s, p, { txHash: "0x5b713d62aa" }, (at += p === "done" ? 0 : 1400));
  return failed ? advance(s, "failed", { error: "A sample error." }, at + 900) : s;
}

/** The transaction steps strip in its lengths and states: dots must sit in the middle of their sockets. */
function StripSamples() {
  return (
    <>
      <h2>Steps strip</h2>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 12 }}>
        <div className="panel"><StatusBar title="Three, first" status={sampleStatus("awaiting-signature", "awaiting-signature")} first="awaiting-signature" withDecrypt={false} /></div>
        <div className="panel"><StatusBar title="Three, sent" status={sampleStatus("awaiting-signature", "sent")} first="awaiting-signature" withDecrypt={false} /></div>
        <div className="panel"><StatusBar title="Three" status={sampleStatus("awaiting-signature", "done")} first="awaiting-signature" withDecrypt={false} /></div>
        <div className="panel"><StatusBar title="Three, failed" status={sampleStatus("awaiting-signature", "sent", true)} first="awaiting-signature" withDecrypt={false} /></div>
        <div className="panel"><StatusBar title="Four" status={sampleStatus("encrypting", "sent")} withDecrypt={false} /></div>
        <div className="panel"><StatusBar title="Five" status={sampleStatus("encrypting", "confirmed")} /></div>
        <div className="panel"><StatusBar title="Five" status={sampleStatus("encrypting", "done")} /></div>
        <div className="panel"><StatusBar title="From sent" status={sampleStatus("sent", "decrypting")} first="sent" /></div>
      </div>
    </>
  );
}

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

/** One action of one creature. Non-looping actions (attack, hit) restart after a short pause while looping is on. */
function ActionPreview({ creature, action, mirror, loop, replay, view = "front" }: { creature: CreatureRef; action: Action; mirror: boolean; loop: boolean; replay: number; view?: View }) {
  const [run, setRun] = useState(0);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    window.clearTimeout(timer.current);
    setRun((n) => n + 1);
  }, [replay, loop]);
  return (
    <Sprite
      key={run}
      creature={creature}
      action={action}
      size={160}
      mirror={mirror}
      view={view}
      onEnd={() => {
        if (loop) timer.current = window.setTimeout(() => setRun((n) => n + 1), 450);
      }}
    />
  );
}

export function ArtGallery() {
  const { manifest, error } = useManifest();
  const [replay, setReplay] = useState(0);
  const [loop, setLoop] = useState(true);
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
      <div className="row" style={{ position: "sticky", top: 0, zIndex: 5, background: "var(--bg, #fff)", padding: "8px 0", borderBottom: "1px solid rgba(0,0,0,0.08)" }}>
        <button className={loop ? "on" : ""} onClick={() => setLoop((v) => !v)}>
          {loop ? "Attack / hit: looping" : "Attack / hit: play once"}
        </button>
        <button onClick={() => setReplay((n) => n + 1)}>Replay attack / hit</button>
        {/* the entry screen again (it shows once per page load; /?intro forces it) */}
        <Link to="/?intro" className="button">
          Replay the entry screen
        </Link>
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
                <figure key={action} style={{ margin: 0 }}>
                  <div style={checker}>
                    <ActionPreview creature={ref} action={action} mirror={mirror} loop={loop} replay={replay} />
                  </div>
                  <figcaption className="muted">
                    {action} · {c.actions[action].frames} frames · {c.actions[action].frameMs} ms
                  </figcaption>
                </figure>
              ))}
            </div>
            {c.back && (
              <div className="sprites">
                {ACTIONS.map((action) => (
                  <figure key={action} style={{ margin: 0 }}>
                    <div style={checker}>
                      <ActionPreview creature={ref} action={action} mirror={false} loop={loop} replay={replay} view="back" />
                    </div>
                    <figcaption className="muted">
                      back {action} · {c.back![action] ? `${c.back![action]!.frames} frames` : "not drawn: the front frames play"}
                    </figcaption>
                  </figure>
                ))}
              </div>
            )}
          </div>
        );
      })}
      <StripSamples />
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
