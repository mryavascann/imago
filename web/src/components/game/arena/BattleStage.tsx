// The battle stage: arena full-bleed at 16:9, the own creature large at the bottom left seen from BEHIND, the rival
// small at the top right seen from the FRONT, the rival's plate top left (name only: the rival never shows HP), the own
// plate bottom right (HP fill in four states, hearts on its corner), the round plaque top centre.
//
// Everything drawn comes from the art (creature frames, assets/ui parts); code only places and times it. A UI part
// that is not drawn yet is left off (see art/ui.ts), never replaced by a coded box. A strike moves the frame boxes
// (game/model/choreo.ts, strike.css) along one of its creature's attack moves (moves.ts): on a melee move it crosses to the
// target and touches it on the frame the hit lands, on a ranged one it sends its element's drawn shots (or a crack wave)
// across; then the attacker recoils home and the target is knocked back.
// The hit-stop holds a frame, the target's sprite box shakes and flashes on a hit, the stage shakes on a crit or a
// faint. All durations come from game/model/playback.ts. Reduced motion: no travel, no shot, no shake, no flash, no hit
// effect (a crit keeps one still of its ring), numbers and stickers appear without a bounce, the idle loop holds its first frame.
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import "../../../strike.css";
import { arenaUrl, mirrorFor, type ArtManifest, type CreatureRef, type Element, type Look, type View } from "../../../art/manifest";
import { ELEMENT_FX, uiPart, uiUrl, useUi, type Rect, type UiManifest } from "../../../art/ui";
import { contactFx, frameBox, motionOf, publicElement, quakeOf, shotsOf, stagePlan, STAGE_H, STAGE_W, trailOf, viewOf, type Box, type ContactFx, type Motion, type Shot, type StagePlan, type Trail, type Wave } from "../../../game/model/choreo";
import type { Ease } from "../../../game/model/moves";
import { critPlace } from "../../../game/model/critPlace";
import { BAR_COLOUR, BAR_FILL, STAGE_TIMING, type BarShown, type Beat, type FighterBeat, type Pop, type Sticker } from "../../../game/model/playback";
import type { Who } from "../../../game/model/script";
import type { WarmMove } from "../../../game/model/warmup";
import { Sprite, useManifest } from "../../Sprite";

export type FighterInfo = {
  ref: CreatureRef;
  look: Look;
  /** Shown on the plate and in the battle log. */
  name: string;
  /** Small line on the rival's plate (e.g. "Training rival"). */
  tag?: string;
};

/** Hearts of the own creature around this battle: `after` < `before` cracks the hearts lost, once the result shows. */
export type StageHearts = { max: number; before: number; after: number };

// ---- stage geometry (fractions of the stage; the stage is 16:9 and sized in container units) -------------------------

const W = STAGE_W; // cqw
const H = STAGE_H; // cqw (16:9)
/** Damage number height (Lilita One cap height ~0.7 em) as a share of the rival's body height; stickers vs its width. */
const NUM_OF_RIVAL_HEIGHT = 0.35;
const STICKER_OF_RIVAL_WIDTH = 1.2;
/** Hit effect size (share of the frame-box height) and height of its centre above the feet. */
const FX = { size: { me: 0.68, rival: 0.85 }, lift: 0.5 };
/** Text areas the drawings leave for words, in each part's own pixels (used when ui.json has no `text` rect). */
const TEXT_BOX: Record<string, Rect> = {
  "hp-plate-frame": { x: 110, y: 6, width: 322, height: 42 },
  "hp-plate-rival": { x: 76, y: 6, width: 186, height: 38 },
  "round-plaque": { x: 26, y: 58, width: 204, height: 82 },
};
/** Inset of a fill inside a plate's slot (the slot includes its dark outline), in the plate's pixels. */
const SLOT_INSET = 3;

const BAR_WORDS: Record<BarShown, string> = { full: "full", aboveHalf: "above half", halfToQuarter: "half to a quarter", belowQuarter: "below a quarter", fainted: "fainted" };

const cq = (v: number) => `${Math.round(v * 1000) / 1000}cqw`;
const pct = (v: number) => `${Math.round(v * 100000) / 1000}%`;

type Boxes = Record<Who, Box>;

/** A part's own-pixel rect as percentages of the part. */
function rectStyle(part: { width: number; height: number }, r: Rect, inset = 0): CSSProperties {
  return {
    left: pct((r.x + inset) / part.width),
    top: pct((r.y + inset) / part.height),
    width: pct((r.width - 2 * inset) / part.width),
    height: pct((r.height - 2 * inset) / part.height),
  };
}

const textRect = (ui: UiManifest, name: string): Rect | null => (uiPart(ui, name)?.text as Rect | undefined) ?? TEXT_BOX[name] ?? null;

export function BattleStage({
  arena,
  me,
  rival,
  beat,
  won,
  hearts,
  reduced,
  run,
  warm,
  plaque,
  battle,
  force,
}: {
  arena: number;
  me: FighterInfo;
  rival: FighterInfo;
  beat: Beat;
  /** Result of the shown side once known: VICTORY / DEFEAT appear on the last beat. */
  won: boolean | null;
  hearts?: StageHearts;
  reduced: boolean;
  /** Changes on replay: restarts every effect. */
  run: number;
  /** The warm-up before the battle (WarmupStage): each side's move; the camera stays still. */
  warm?: { me: WarmMove; rival: WarmMove };
  /** Words on the round plaque instead of the round (the warm-up's "Warm-up"). */
  plaque?: string;
  /** The battle's number: it picks the attack moves, so a replay shows the same ones. */
  battle?: string;
  /** Dev pages only: always this move. */
  force?: StagePlan["force"];
}) {
  const { manifest } = useManifest();
  const ui = useUi();
  const timing = {
    "--t-flash": `${STAGE_TIMING.flash}ms`,
    "--t-shake": `${STAGE_TIMING.shake}ms`,
    "--t-stage-shake": `${STAGE_TIMING.stageShake}ms`,
    "--t-fx-frame": `${STAGE_TIMING.fxFrame}ms`,
    "--t-element-fx": `${STAGE_TIMING.elementFx}ms`,
    "--t-pop-in": `${STAGE_TIMING.popIn}ms`,
    "--t-pop-out": `${STAGE_TIMING.popOut}ms`,
    "--t-ghost-delay": `${STAGE_TIMING.ghostDelay}ms`,
    "--t-ghost": `${STAGE_TIMING.ghostCatchUp}ms`,
    "--t-sticker": `${STAGE_TIMING.sticker}ms`,
  } as CSSProperties;
  const arenaName = manifest?.arenas[String(arena)]?.displayName ?? "";
  const pop = beat.pop;
  const end = beat.done && won !== null ? (won ? "sticker-victory" : "sticker-defeat") : null;
  const boxes: Boxes | null = manifest ? { me: frameBox(manifest, "me", me.ref), rival: frameBox(manifest, "rival", rival.ref) } : null;
  // the strike choreography (game/model/choreo.ts): the attacker crosses to the target or sends its shots; none in the
  // warm-up or with reduced motion
  const plan: StagePlan | null = manifest && boxes && !warm ? stagePlan(manifest, { me: me.ref, rival: rival.ref }, { battle, force, boxes }) : null;
  const shots = shotsOf(beat, plan, reduced);
  const shotArt = (by: Who) => manifest && boxes && ui && shots.map((s, i) => s.by === by && <ShotArt key={`shot-${s.id}-${i}`} shot={s} m={manifest} ui={ui} attacker={by === "me" ? me : rival} boxes={boxes} />);
  const contact = contactFx(beat, plan, reduced);
  const strikeId = beat.strike?.id ?? 0;
  const thump = !reduced && !warm && beat.strike?.phase === "impact" && beat.strike.size === "heavy" && !beat.strike.crit;
  // "You strike first!" is drawn; the rival's first strike uses `sticker-rival-first` once it is drawn, words until then
  const firstSticker = beat.banner?.tone === "first" && ui ? uiUrl(ui, beat.banner.side === "me" ? "sticker-first" : "sticker-rival-first") : null;

  return (
    <div key={run} className={`st-wrap ${reduced ? "rm" : ""} ${warm ? "warm" : ""}`} style={timing} role="img" aria-label={`Battle in the ${arenaName} arena`}>
      <div className="st-stage">
      {/* two identical keyframes, alternated, restart the shake without remounting the stage (and its sprites) */}
      {/* the camera (never the creatures): a small lean toward the side that winds up an attack, a short push on a crit */}
      <div className={`st-cam ${reduced || warm ? "" : beat.me.action === "attack" ? "cam-me" : beat.rival.action === "attack" ? "cam-rival" : ""} ${!reduced && pop?.crit ? "cam-crit" : ""} ${thump ? "cam-thump" : ""}`}>
      <div className={`st-world ${beat.stageShake !== null && !reduced ? `shake-${beat.stageShake % 2 ? "a" : "b"}` : ""}`}>
        {manifest && <img className="st-arena" src={arenaUrl(manifest, arena as Element)} alt="" draggable={false} />}
        {manifest && boxes && (
          <>
            <Fighter who="rival" info={rival} f={beat.rival} m={manifest} box={boxes.rival} ui={ui} reduced={reduced} move={warm?.rival} mv={motionOf(beat, "rival", plan, reduced)} trail={trailOf(beat, "rival", plan, reduced)} strike={beat.strike?.id ?? 0} />
            {/* the own creature is seen from behind: its shots leave in front of it, so behind the drawing */}
            {shotArt("me")}
            <Fighter who="me" info={me} f={beat.me} m={manifest} box={boxes.me} ui={ui} reduced={reduced} move={warm?.me} mv={motionOf(beat, "me", plan, reduced)} trail={trailOf(beat, "me", plan, reduced)} strike={beat.strike?.id ?? 0} />
            {ui && quakeOf(beat, plan, reduced).map((w, i) => <WaveArt key={`quake-${strikeId}-${beat.strike?.phase === "windup" ? i : "hit"}`} w={w} ui={ui} />)}
            {ui && contact.filter((c) => c.kind === "ring").map((c) => <ContactArt key={`ring-${c.id}`} c={c} ui={ui} />)}
            {shotArt("rival")}
            {pop && !reduced && ui && <HitFx key={`fx-${pop.id}`} pop={pop} m={manifest} box={boxes[pop.on]} ui={ui} attacker={pop.by === "me" ? me : rival} />}
            {ui && contact.filter((c) => c.kind === "effective").map((c) => <ContactArt key={`eff-${c.id}`} c={c} ui={ui} />)}
            {pop && <DamagePop key={`pop-${pop.id}`} pop={pop} boxes={boxes} />}
            {beat.sticker && ui && <StickerArt key={`st-${beat.sticker.id}`} s={beat.sticker} pop={pop} boxes={boxes} ui={ui} />}
          </>
        )}
        {firstSticker && boxes && (
          <img
            key={beat.banner!.id}
            className="st-first"
            src={firstSticker}
            alt={beat.banner!.text}
            draggable={false}
            style={{ width: cq(Math.max(42, STICKER_OF_RIVAL_WIDTH * 2.6 * boxes.rival.bodyW)) }}
          />
        )}
        {beat.banner?.tone === "first" && !firstSticker && (
          <p key={beat.banner.id} className="st-callout">
            {beat.banner.text}
          </p>
        )}
      </div>
      </div>
        {end && ui && uiUrl(ui, end) && <img key={`end-${run}`} className="st-end" src={uiUrl(ui, end)!} alt={won ? "Victory" : "Defeat"} draggable={false} />}
      </div>
      {ui && (
        <>
          <RoundPlaque ui={ui} round={beat.round} done={beat.done} label={plaque} />
          <RivalPlate ui={ui} info={rival} fainted={beat.rival.fainted} />
          <OwnPlate ui={ui} info={me} bar={beat.bar} hearts={hearts} done={beat.done} />
        </>
      )}
    </div>
  );
}

// ---- creatures -------------------------------------------------------------------------------------------------------

function Fighter({
  who,
  info,
  f,
  m,
  box,
  ui,
  reduced,
  move,
  mv,
  trail,
  strike,
}: {
  who: Who;
  info: FighterInfo;
  f: FighterBeat;
  m: ArtManifest;
  box: Box;
  ui: UiManifest | null;
  reduced: boolean;
  move?: WarmMove;
  /** Where the frame box goes on this beat (choreo.ts). */
  mv: Motion;
  /** Speed lines behind it while it runs at the target (choreo.ts). */
  trail?: Trail | null;
  /** Number of the strike in progress: each one plays its move from the start. */
  strike: number;
}) {
  const track = useTrack(mv, strike, box.bodyH);
  // The own creature is seen from behind (no mirroring: the back drawings look up and to the right). Without a whole
  // back view it plays its front frames turned to look right; the rival is turned to look left (facing table).
  const view: View = viewOf(m, who, info.ref);
  const mirror = view === "back" ? false : mirrorFor(m, info.ref, who === "me" ? "left" : "right");
  const shake = f.shake && !reduced ? (f.heavy ? "heavy" : "on") : "";
  // the drawn ground shadow, a little wider than the body (none until it is drawn)
  const shadowPart = uiPart(ui, "ground-shadow");
  const shadow = uiUrl(ui, "ground-shadow");
  const sw = box.bodyW * 1.05;
  const sh = shadowPart ? (sw * shadowPart.height) / shadowPart.width : 0;
  // the warm-up moves the frame box and its shadow together (warmup.css)
  const wu = move ? ` wu-${who} wu-${move}` : "";
  // the strike: the mover carries the frame box and its shadow along the ground, around the feet (depth scale)
  const mvClass = mv.kind === "none" ? "" : `mv-${mv.kind}`;
  const vars: Record<string, string | number> = { transformOrigin: `${cq(box.footX)} ${cq(box.footY)}` };
  if (mv.kind === "hold" || mv.kind === "return") Object.assign(vars, { "--tx": cq(mv.tx), "--ty": cq(mv.ty), "--sc": mv.scale });
  if (mv.kind === "return" || mv.kind === "knock") vars["--mv-ms"] = `${mv.ms}ms`;
  if (mv.kind === "knock") Object.assign(vars, { "--kx": cq(mv.kx), "--ky": cq(mv.ky) });
  // the stomp's own dust under its feet (the drawn stamp dust), when the ground breaks; runners have their drawn trail
  const dust = mv.kind === "dash" && mv.dust !== null ? uiUrl(ui, "fx-stamp-dust-2") : null;
  const dustW = box.bodyW * 1.5;
  return (
    <div ref={track.mover} className={`st-mover st-mover-${who} ${mvClass}`} style={vars as CSSProperties} data-motion={mv.kind} data-move={mv.kind === "dash" ? mv.move : undefined}>
      {trail && ui && <TrailArt key={`trail-${strike}`} t={trail} ui={ui} ms={mv.kind === "dash" ? mv.ms : 0} />}
      {dust && (
        <img
          key={`dust-${strike}`}
          className="st-dust"
          src={dust}
          alt=""
          draggable={false}
          aria-hidden="true"
          style={{ left: cq(box.footX), top: cq(box.footY), width: cq(dustW), "--delay": `${mv.kind === "dash" ? (mv.dust ?? 0) : 0}ms` } as CSSProperties}
        />
      )}
      {shadow && (
        <img
          ref={track.shadow}
          className={`st-shadow ${f.fainted ? "fainted" : ""}${wu}`}
          src={shadow}
          alt=""
          draggable={false}
          style={{ left: cq(box.footX - sw / 2), top: cq(box.footY - sh * 0.55), width: cq(sw), height: cq(sh) }}
          aria-hidden="true"
        />
      )}
      <div className={`st-fighter st-${who} ${f.fainted ? "fainted" : ""}${wu}`} style={{ left: cq(box.left), top: cq(box.top), width: cq(box.width), height: cq(box.height) }}>
        {/* a new key restarts the shake; without a shake (every warm-up beat) the creature's image is never replaced */}
        <div ref={track.air} className="st-air">
        <div key={shake ? `shake-${f.key}` : "still"} className={`st-shake ${shake}`}>
          <div className={`st-flash ${f.flash && !reduced ? "on" : ""}`}>
            <Sprite
              key={view}
              restart={f.key}
              creature={info.ref}
              look="plain"
              action={f.action}
              view={view}
              frozen={f.frozen}
              mirror={mirror}
              paused={reduced && f.action === "idle"}
              className="st-sprite"
            />
          </div>
        </div>
        </div>
      </div>
    </div>
  );
}

const bezier = (e: Ease | undefined) => (e ? `cubic-bezier(${e.join(", ")})` : "linear");

/**
 * Plays a wind-up's track (choreo.ts) on the fighter: the feet on the mover (with its shadow and trail), the body over
 * them on the inner box. It runs exactly as long as the beat and ends on the contact, where the hit-stop's class takes
 * over. The keys differ per move and per pair, so they are played from here instead of fixed CSS keyframes.
 */
function useTrack(mv: Motion, strike: number, bodyH: number) {
  const mover = useRef<HTMLDivElement>(null);
  const air = useRef<HTMLDivElement>(null);
  const shadow = useRef<HTMLImageElement>(null);
  const key = mv.kind === "dash" ? JSON.stringify([strike, mv.ms, mv.ground, mv.air]) : "";
  useLayoutEffect(() => {
    if (mv.kind !== "dash") return;
    const opts: KeyframeAnimationOptions = { duration: mv.ms, fill: "both" };
    const playing = [mover.current?.animate(mv.ground.map((g) => ({ offset: g.t, translate: `${cq(g.x)} ${cq(g.y)}`, scale: String(g.sc), easing: bezier(g.ease) })), opts)];
    if (mv.air.some((a) => a.up || a.rot)) {
      playing.push(air.current?.animate(mv.air.map((a) => ({ offset: a.t, translate: `0 ${cq(-a.up)}`, easing: bezier(a.ease) })), opts));
      playing.push(air.current?.animate(mv.air.map((a) => ({ offset: a.t, rotate: `${a.rot}deg` })), opts));
      // the shadow shrinks and pales as the body rises
      const high = (up: number) => Math.min(1, up / bodyH);
      playing.push(shadow.current?.animate(mv.air.map((a) => ({ offset: a.t, scale: String(1 - 0.5 * high(a.up)), opacity: String(1 - 0.5 * high(a.up)), easing: bezier(a.ease) })), opts));
    }
    return () => playing.forEach((a) => a?.cancel());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return { mover, air, shadow };
}

/** An effect's drawn frames, stacked; `--frame` (set by the parent) times them in CSS. Missing drawings are left off. */
function Frames({ ui, parts }: { ui: UiManifest; parts: readonly string[] }) {
  return (
    <>
      {parts.map((p, i) => {
        const src = uiUrl(ui, p);
        return src && <img key={p} className={i === parts.length - 1 ? "last" : ""} src={src} alt="" draggable={false} style={{ "--i": i } as CSSProperties} />;
      })}
    </>
  );
}

/** Box that puts a part's anchor point on (x, y) at a width, turning and mirroring around that point. */
function anchored(ui: UiManifest, name: string | undefined, x: number, y: number, width: number): CSSProperties {
  const part = name ? uiPart(ui, name) : null;
  if (!part) return { display: "none" };
  const [ax, ay] = part.anchor ?? [part.width / 2, part.height / 2];
  const k = width / part.width;
  return { left: cq(x - ax * k), top: cq(y - ay * k), width: cq(width), height: cq(part.height * k), transformOrigin: `${pct(ax / part.width)} ${pct(ay / part.height)}` };
}

/** Speed lines and dust behind a runner: once over the last rush, fading on the hit-stop. */
function TrailArt({ t, ui, ms }: { t: Trail; ui: UiManifest; ms: number }) {
  // the wind-up's timing stays on the hit-stop beat (the same element goes on)
  const [windup] = useState(ms);
  const at = windup * t.rush;
  const style = { ...anchored(ui, t.parts[0], t.x, t.y, t.width), scale: t.mirror ? "-1 1" : undefined, "--at": `${Math.round(at)}ms`, "--frame": `${Math.round((windup - at) / t.parts.length)}ms` } as CSSProperties;
  return (
    <div className="st-flip st-trail" style={style} aria-hidden="true">
      <Frames ui={ui} parts={t.parts} />
    </div>
  );
}

/** One crack wave of a stomp on the ground line. */
function WaveArt({ w, ui }: { w: Wave; ui: UiManifest }) {
  return (
    <div className="st-flip st-wave" style={{ ...anchored(ui, w.parts[0], w.x, w.y, w.width), "--at": `${w.at}ms`, "--frame": `${w.frame}ms` } as CSSProperties} aria-hidden="true">
      <Frames ui={ui} parts={w.parts} />
    </div>
  );
}

/** The crit's shock ring or the "Very effective" burst, from the contact on. */
function ContactArt({ c, ui }: { c: ContactFx; ui: UiManifest }) {
  return (
    <div className={`st-flip st-contact k-${c.kind} ${c.still ? "still" : ""}`} style={anchored(ui, c.parts[0], c.x, c.y, c.size)} aria-hidden="true">
      <Frames ui={ui} parts={c.parts} />
    </div>
  );
}

/**
 * A ranged strike's shot (choreo.ts): the attacker's drawn element shot, its frames looping, flying from its chest into
 * the target; its tip lands on the contact, where the hit effect takes over. An element without a drawn shot sends its
 * element effect, small and spinning.
 */
function ShotArt({ shot, m, ui, attacker, boxes }: { shot: Shot; m: ArtManifest; ui: UiManifest; attacker: FighterInfo; boxes: Boxes }) {
  const vars = {
    "--dx": cq(shot.to.x - shot.from.x),
    "--dy": cq(shot.to.y - shot.from.y),
    "--arc": cq(shot.arc),
    "--delay": `${shot.delay}ms`,
    "--fly": `${shot.fly}ms`,
  };
  if (shot.parts.length && uiPart(ui, shot.parts[0]!)) {
    const box = anchored(ui, shot.parts[0], shot.from.x, shot.from.y, shot.width);
    const turn = { transformOrigin: box.transformOrigin, scale: shot.mirror ? "-1 1" : undefined, "--a0": `${shot.tilt[0]}deg`, "--a1": `${shot.tilt[1]}deg` } as CSSProperties;
    return (
      <div className={`st-shot k-${shot.kind}`} style={{ ...box, ...vars } as CSSProperties} aria-hidden="true">
        <div className="st-shot-arc">
          <div className="st-bolt" style={turn}>
            <Frames ui={ui} parts={shot.parts} />
          </div>
        </div>
      </div>
    );
  }
  // a hunchling never throws (its element is hidden); an evolved creature's element is public
  const element = publicElement(m, attacker.ref);
  const src = element === null ? null : uiUrl(ui, ELEMENT_FX[element]);
  if (!src) return null;
  // sized by the rival's (far, smaller) body, a little bigger when it flies toward the camera at the own creature
  const size = boxes.rival.bodyH * 0.95 * (shot.by === "rival" ? 1.3 : 1);
  return (
    <div className={`st-shot k-${shot.kind}`} style={{ left: cq(shot.from.x - size / 2), top: cq(shot.from.y - size / 2), width: cq(size), height: cq(size), ...vars } as CSSProperties} aria-hidden="true">
      <div className="st-shot-arc">
        <img className="spin" src={src} alt="" draggable={false} />
      </div>
    </div>
  );
}

/** Drawn hit effect on the target: fx-hit-1..4 as a short flipbook, plus the attacker's element when it is public. */
function HitFx({ pop, m, box, ui, attacker }: { pop: Pop; m: ArtManifest; box: Box; ui: UiManifest; attacker: FighterInfo }) {
  // "Very effective" (shown with the number, at the contact): a bigger element burst, twice; "Not very": a smaller one
  const eff = pop.effectiveness?.startsWith("Very") ? "very" : pop.effectiveness?.startsWith("Not") ? "not" : null;
  const size = box.bodyH * FX.size[pop.on] * (pop.crit ? 1.15 : 1) * (eff === "very" ? 1.3 : eff === "not" ? 0.8 : 1);
  const cx = box.footX + (pop.on === "me" ? box.width * 0.02 : 0);
  const cy = box.footY - box.bodyH * FX.lift;
  const frames = [1, 2, 3, 4].map((n) => uiUrl(ui, `fx-hit-${n}`)).filter((u): u is string => !!u);
  const element = publicElement(m, attacker.ref);
  const elementUrl = element === null ? null : uiUrl(ui, ELEMENT_FX[element]);
  const style = { left: cq(cx - size / 2), top: cq(cy - size / 2), width: cq(size), height: cq(size) };
  return (
    <div className="st-fx" style={style} aria-hidden="true">
      {elementUrl && <img className="st-fx-element" src={elementUrl} alt="" draggable={false} />}
      {elementUrl && eff === "very" && <img className="st-fx-element again" src={elementUrl} alt="" draggable={false} />}
      {frames.map((src, i) => (
        <img key={src} className="st-fx-frame" src={src} alt="" draggable={false} style={{ animationDelay: `calc(var(--t-fx-frame) * ${i})` }} />
      ))}
    </div>
  );
}

const COMPARE_WORD = { above: "above", inside: "inside", below: "below" } as const;

/** The number's cap height is ~35% of the rival's body height (Lilita One: cap height ~0.7 em). */
const numberSize = (boxes: Boxes) => (NUM_OF_RIVAL_HEIGHT * boxes.rival.bodyH) / 0.7;
/** A crit's number: the same size as `.st-pop.crit .st-num` in styles.css. */
const critFont = (boxes: Boxes) => `max(24px, ${cq(numberSize(boxes) * 1.2)})`;
/** Centre of the damage number, left to right. */
const numberX = (boxes: Boxes, on: Who) => boxes[on].footX + (on === "me" ? 0.11 * W : 0.035 * W);
/** Every sticker is about 1.2x the rival's width (a little larger on the near, bigger creature). */
const stickerWidth = (boxes: Boxes, on: Who) => STICKER_OF_RIVAL_WIDTH * boxes.rival.bodyW * (on === "rival" ? 1 : 1.25);

/** Damage range out of the target: Lilita One numbers, cream fill, dark-brown outline. */
function DamagePop({ pop, boxes }: { pop: Pop; boxes: Boxes }) {
  const box = boxes[pop.on];
  const x = numberX(boxes, pop.on);
  const y = box.footY - box.bodyH * (pop.on === "me" ? 1.05 : 1.25);
  // a crit's number and its sticker are placed together (a phone puts the rival's sticker below instead: styles.css)
  const left = pop.crit ? critPlace({ label: pop.label, cx: x, font: critFont(boxes), sticker: stickerWidth(boxes, pop.on) }).number : cq(x);
  return (
    <div className={`st-pop ${pop.crit ? "crit" : ""} on-${pop.on}`} style={{ left, "--x": cq(x), top: cq(y), "--num-size": cq(numberSize(boxes)) } as CSSProperties} aria-hidden="true">
      <div className="st-pop-in">
        <span className="st-num">{pop.label}</span>
        {/* "vs the rival": the word compares the two elements, never the arena */}
        {pop.effectiveness && <span className="st-note">{pop.effectiveness} vs the rival</span>}
        {pop.expected && (
          <span className={`st-note ${pop.expected.compare}`}>
            expected {pop.expected.label} · {COMPARE_WORD[pop.expected.compare]}
          </span>
        )}
      </div>
    </div>
  );
}

/** Where each sticker sits: CRIT next to the number on the target, SURGE / ATTUNED over their creature, K.O. on the fainted one. */
function StickerArt({ s, pop, boxes, ui }: { s: Sticker; pop: Pop | null; boxes: Boxes; ui: UiManifest }) {
  const src = uiUrl(ui, `sticker-${s.kind}`);
  if (!src) return null;
  const box = boxes[s.on];
  const near = s.on === "rival";
  const width = stickerWidth(boxes, s.on);
  let x = box.footX;
  let y = box.footY - box.bodyH * 1.15;
  if (s.kind === "crit") {
    // beside the number critPlace sets the left edge (below); this one is the rival's on a phone (styles.css)
    x += near ? 0.035 * W + 1.25 * boxes.rival.bodyH + width / 2 : 0.29 * W;
    y -= near ? 0.02 * H : 0.04 * H;
  } else if (s.kind === "ko") y = box.footY - box.bodyH * 0.6;
  else if (s.kind === "attuned") x += 0.12 * W;
  else y -= 0.04 * H;
  // keep it inside the stage
  x = Math.min(W - width / 2 - 1, Math.max(width / 2 + 1, x));
  y = Math.max(width * 0.25 + 1, y);
  const left = s.kind === "crit" && pop ? critPlace({ label: pop.label, cx: numberX(boxes, s.on), font: critFont(boxes), sticker: width }).sticker : cq(x - width / 2);
  return (
    <img
      className={`st-sticker k-${s.kind} on-${s.on}`}
      src={src}
      alt={s.text}
      draggable={false}
      style={{ left, "--x": cq(x - width / 2), top: cq(y - width * 0.25), width: cq(width) } as CSSProperties}
    />
  );
}

// ---- HUD (drawn parts; the plates sit fully inside the stage with a small margin) ----------------------------------------

function RoundPlaque({ ui, round, done, label: own }: { ui: UiManifest; round: number; done: boolean; label?: string }) {
  const part = uiPart(ui, "round-plaque");
  if (!part) return null;
  const tr = textRect(ui, "round-plaque");
  const label = own ?? (done ? "Final" : round ? `Round ${round}/3` : "Ready");
  // once the battle is over the plaque shows the drawn FINAL sticker in its text area
  const final = done ? uiUrl(ui, "sticker-final") : null;
  return (
    <div key={`plaque-${round}-${final ? "f" : ""}-${own ?? ""}`} className="st-plaque" style={{ aspectRatio: `${part.width} / ${part.height}` }}>
      <img src={uiUrl(ui, "round-plaque")!} alt="" draggable={false} />
      {tr && (
        <span className={`st-plaque-text ${final ? "final" : ""}`} style={rectStyle(part, tr)}>
          {final ? <img src={final} alt={label} draggable={false} /> : label}
        </span>
      )}
    </div>
  );
}

/** "Hunchling #12" → the name and the number, so a narrow stage can drop the number. */
function NameText({ name }: { name: string }) {
  const at = name.lastIndexOf(" #");
  if (at < 0) return <>{name}</>;
  return (
    <>
      <span className="nm">{name.slice(0, at)}</span>
      <span className="id">{name.slice(at)}</span>
    </>
  );
}

/** A 3-slice drawn fill (only the middle stretches), sized in the slot of a plate. */
function Fill({ ui, name, width, className, style }: { ui: UiManifest; name: string; width: number; className: string; style?: CSSProperties }) {
  const part = uiPart(ui, name);
  const url = uiUrl(ui, name);
  if (!part || !url) return null;
  const caps = part.caps ?? Math.round(part.height / 2);
  // cap width on screen: the plate's width (CSS variable --plate-w) times the cap share (--cap, set on the plate)
  const cap = "calc(var(--plate-w) * var(--cap))";
  return (
    <span
      className={className}
      style={{
        width: `max(calc(2 * ${cap}), ${pct(width)})`,
        borderImage: `url(${url}) 0 ${caps} 0 ${caps} fill / 0 ${cap} 0 ${cap} stretch`,
        ...style,
      }}
    />
  );
}

/** The rival's plate: a drawn name plate without a bar (the rival never shows HP), and the drawn "training rival" tag. */
function RivalPlate({ ui, info, fainted }: { ui: UiManifest; info: FighterInfo; fainted: boolean }) {
  const name = "nameplate-narrow";
  const part = uiPart(ui, name);
  if (!part) return null;
  const tr = textRect(ui, name);
  // a small drawn ribbon hanging under the plate (never over the round plaque)
  const tag = info.tag === "Training rival" ? uiUrl(ui, "badge-training") : null;
  return (
    <div className={`st-plate st-plate-rival ${fainted ? "fainted" : ""}`} style={{ aspectRatio: `${part.width} / ${part.height}` }} aria-label={`Rival: ${info.name}${info.tag ? ` (${info.tag})` : ""}`}>
      <img src={uiUrl(ui, name)!} alt="" draggable={false} />
      {tr && (
        <span className="st-plate-name" style={rectStyle(part, tr)}>
          <NameText name={info.name} />
        </span>
      )}
      {tag ? <img className="st-rival-tag" src={tag} alt="" draggable={false} /> : info.tag ? <span className="st-rival-tag-text">{info.tag}</span> : null}
    </div>
  );
}

function OwnPlate({ ui, info, bar, hearts, done }: { ui: UiManifest; info: FighterInfo; bar: BarShown; hearts?: StageHearts; done: boolean }) {
  const part = uiPart(ui, "hp-plate-frame");
  if (!part) return null;
  const tr = textRect(ui, "hp-plate-frame");
  const slot = part.slot;
  const fillPart = uiPart(ui, "hp-fill-green");
  // the fill's rounded ends, as a share of the plate width (the plate's width is set in CSS: wider on a small stage)
  const capShare = slot && fillPart ? ((slot.height - 2 * SLOT_INSET) / part.width) * ((fillPart.caps ?? 24) / fillPart.height) : 0;
  const colour = BAR_COLOUR[bar];
  const share = BAR_FILL[bar];
  return (
    <div className="st-plate st-plate-me" style={{ aspectRatio: `${part.width} / ${part.height}`, "--cap": capShare } as CSSProperties}>
      <img src={uiUrl(ui, "hp-plate-frame")!} alt="" draggable={false} />
      {tr && (
        <span className="st-plate-name" style={rectStyle(part, tr)}>
          <NameText name={info.name} />
        </span>
      )}
      {slot && (
        <span
          className="st-slot"
          style={rectStyle(part, slot, SLOT_INSET)}
          role="meter"
          aria-label={`Your HP: ${BAR_WORDS[bar]}`}
          aria-valuenow={Math.round(share * 100)}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <Fill ui={ui} name="hp-fill-ghost" width={share} className={`st-fill ghost ${share === 0 ? "gone" : ""}`} />
          {colour && <Fill ui={ui} name={`hp-fill-${colour}`} width={share} className="st-fill hp" />}
        </span>
      )}
      {hearts && <StageHeartsRow ui={ui} hearts={hearts} done={done} />}
    </div>
  );
}

function StageHeartsRow({ ui, hearts, done }: { ui: UiManifest; hearts: StageHearts; done: boolean }) {
  const shown = done ? hearts.after : hearts.before;
  const cracked = done ? Math.max(0, hearts.before - hearts.after) : 0;
  const items: ReactNode[] = [];
  for (let i = 0; i < hearts.max; i++) {
    const kind = i < shown ? "heart-full" : i < shown + cracked ? "heart-cracked" : "heart-empty";
    const src = uiUrl(ui, kind);
    if (src) items.push(<img key={`${i}-${kind}`} className={`st-heart ${kind}`} src={src} alt="" draggable={false} />);
  }
  return (
    <span className="st-hearts" role="img" aria-label={`${shown} of ${hearts.max} hearts${cracked ? `, ${cracked} lost in this battle` : ""}`}>
      {items}
    </span>
  );
}
