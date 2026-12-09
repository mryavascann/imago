// The battle stage: arena full-bleed at 16:9, the own creature large at the bottom left seen from BEHIND, the rival
// small at the top right seen from the FRONT, the rival's plate top left (name only: the rival never shows HP), the own
// plate bottom right (HP fill in four states, hearts on its corner), the round plaque top centre.
//
// Everything drawn comes from the art (creature frames, assets/ui parts); code only places and times it. A UI part
// that is not drawn yet is left off (see art/ui.ts), never replaced by a coded box. Creatures only move through their
// drawn frames: the hit-stop holds a frame, the target's sprite box shakes and flashes on a hit, the stage shakes on a
// crit or a faint. All durations come from game/model/playback.ts. Reduced motion: no shake, no flash, no hit effect,
// numbers and stickers appear without a bounce, the idle loop holds its first frame.
import type { BarLevel } from "@imago/rules";
import type { CSSProperties, ReactNode } from "react";
import { arenaUrl, creatureEntry, hasBack, mirrorFor, type ArtManifest, type CreatureRef, type Element, type Look, type View } from "../../../art/manifest";
import { ELEMENT_FX, uiPart, uiUrl, useUi, type Rect, type UiManifest } from "../../../art/ui";
import { BAR_COLOUR, BAR_FILL, STAGE_TIMING, type Beat, type FighterBeat, type Pop, type Sticker } from "../../../game/model/playback";
import type { Who } from "../../../game/model/script";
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

const W = 100; // cqw
const H = 56.25; // cqw (16:9)
/** Foot position, horizontal anchor and frame-box height (share of the stage height) of each side. */
const PLACE = {
  me: { x: 0.26, foot: 0.985, boxH: 1.06 },
  rival: { x: 0.7, foot: 0.62, boxH: 0.6 },
} as const;
/** Hit effect size (share of the frame-box height) and height of its centre above the feet. */
const FX = { size: { me: 0.34, rival: 0.42 }, lift: 0.27 };
/** Text areas the drawings leave for words, in each part's own pixels (used when ui.json has no `text` rect). */
const TEXT_BOX: Record<string, Rect> = {
  "hp-plate-frame": { x: 110, y: 6, width: 322, height: 42 },
  "hp-plate-rival": { x: 76, y: 6, width: 186, height: 38 },
  "round-plaque": { x: 26, y: 58, width: 204, height: 82 },
};
/** Inset of a fill inside a plate's slot (the slot includes its dark outline), in the plate's pixels. */
const SLOT_INSET = 3;

const BAR_WORDS: Record<BarLevel, string> = { aboveHalf: "above half", halfToQuarter: "half to a quarter", belowQuarter: "below a quarter", fainted: "fainted" };

const cq = (v: number) => `${Math.round(v * 1000) / 1000}cqw`;
const pct = (v: number) => `${Math.round(v * 100000) / 1000}%`;

function frameBox(m: ArtManifest, who: Who) {
  const p = PLACE[who];
  const h = p.boxH * H;
  const w = (h * m.frameSize.width) / m.frameSize.height;
  return {
    left: p.x * W - (w * m.anchorX) / m.frameSize.width,
    top: p.foot * H - (h * m.footY) / m.frameSize.height,
    width: w,
    height: h,
    footX: p.x * W,
    footY: p.foot * H,
  };
}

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

/** The element shown on a hit, when it is public: an evolved creature's species shows its element; a hunchling's is hidden. */
function publicElement(m: ArtManifest, ref: CreatureRef): Element | null {
  if (ref.kind !== "creature") return null;
  const e = creatureEntry(m, ref).element;
  return e === null ? null : (e as Element);
}

export function BattleStage({
  arena,
  me,
  rival,
  beat,
  won,
  hearts,
  reduced,
  run,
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

  return (
    <div key={run} className={`st-wrap ${reduced ? "rm" : ""}`} style={timing} role="img" aria-label={`Battle in the ${arenaName} arena`}>
      <div className="st-stage">
      {/* two identical keyframes, alternated, restart the shake without remounting the stage (and its sprites) */}
      <div className={`st-world ${beat.stageShake !== null && !reduced ? `shake-${beat.stageShake % 2 ? "a" : "b"}` : ""}`}>
        {manifest && <img className="st-arena" src={arenaUrl(manifest, arena as Element)} alt="" draggable={false} />}
        {manifest && (
          <>
            <Fighter who="rival" info={rival} f={beat.rival} m={manifest} ui={ui} reduced={reduced} />
            <Fighter who="me" info={me} f={beat.me} m={manifest} ui={ui} reduced={reduced} />
            {pop && !reduced && ui && <HitFx key={`fx-${pop.id}`} pop={pop} m={manifest} ui={ui} attacker={pop.by === "me" ? me : rival} />}
            {pop && <DamagePop key={`pop-${pop.id}`} pop={pop} m={manifest} />}
            {beat.sticker && ui && <StickerArt key={`st-${beat.sticker.id}`} s={beat.sticker} m={manifest} ui={ui} />}
          </>
        )}
        {beat.banner?.tone === "first" && (
          <p key={beat.banner.id} className="st-callout">
            {beat.banner.text}
          </p>
        )}
      </div>
        {end && ui && uiUrl(ui, end) && <img key={`end-${run}`} className="st-end" src={uiUrl(ui, end)!} alt={won ? "Victory" : "Defeat"} draggable={false} />}
      </div>
      {ui && (
        <>
          <RoundPlaque ui={ui} round={beat.round} done={beat.done} />
          <RivalPlate ui={ui} info={rival} fainted={beat.rival.fainted} />
          <OwnPlate ui={ui} info={me} bar={beat.bar} hearts={hearts} done={beat.done} />
        </>
      )}
    </div>
  );
}

// ---- creatures -------------------------------------------------------------------------------------------------------

function Fighter({ who, info, f, m, ui, reduced }: { who: Who; info: FighterInfo; f: FighterBeat; m: ArtManifest; ui: UiManifest | null; reduced: boolean }) {
  const box = frameBox(m, who);
  // The own creature is seen from behind (no mirroring: the back drawings look up and to the right). Without back
  // frames it plays its front frames turned to look right; the rival is turned to look left (facing table).
  const view: View = who === "me" && hasBack(m, info.ref) ? "back" : "front";
  const mirror = view === "back" ? false : mirrorFor(m, info.ref, who === "me" ? "left" : "right");
  const shake = f.shake && !reduced ? (f.heavy ? "heavy" : "on") : "";
  const shadow = uiUrl(ui, "ground-shadow");
  const sw = box.width * (who === "me" ? 0.42 : 0.4);
  const sh = sw * 0.2;
  return (
    <>
      <div
        className={`st-shadow ${shadow ? "drawn" : ""} ${f.fainted ? "fainted" : ""}`}
        style={{ left: cq(box.footX - sw / 2), top: cq(box.footY - sh * 0.62), width: cq(sw), height: cq(sh), ...(shadow ? { backgroundImage: `url(${shadow})` } : {}) }}
        aria-hidden="true"
      />
      <div className={`st-fighter st-${who} ${f.fainted ? "fainted" : ""}`} style={{ left: cq(box.left), top: cq(box.top), width: cq(box.width), height: cq(box.height) }}>
        <div key={`shake-${f.key}`} className={`st-shake ${shake}`}>
          <div className={`st-flash ${f.flash && !reduced ? "on" : ""}`}>
            <Sprite
              key={`${view}-${f.key}`}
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
    </>
  );
}

/** Drawn hit effect on the target: fx-hit-1..4 as a short flipbook, plus the attacker's element when it is public. */
function HitFx({ pop, m, ui, attacker }: { pop: Pop; m: ArtManifest; ui: UiManifest; attacker: FighterInfo }) {
  const box = frameBox(m, pop.on);
  const size = box.height * FX.size[pop.on] * (pop.crit ? 1.15 : 1);
  const cx = box.footX + (pop.on === "me" ? box.width * 0.02 : 0);
  const cy = box.footY - box.height * FX.lift;
  const frames = [1, 2, 3, 4].map((n) => uiUrl(ui, `fx-hit-${n}`)).filter((u): u is string => !!u);
  const element = publicElement(m, attacker.ref);
  const elementUrl = element === null ? null : uiUrl(ui, ELEMENT_FX[element]);
  const style = { left: cq(cx - size / 2), top: cq(cy - size / 2), width: cq(size), height: cq(size) };
  return (
    <div className="st-fx" style={style} aria-hidden="true">
      {elementUrl && <img className="st-fx-element" src={elementUrl} alt="" draggable={false} />}
      {frames.map((src, i) => (
        <img key={src} className="st-fx-frame" src={src} alt="" draggable={false} style={{ animationDelay: `calc(var(--t-fx-frame) * ${i})` }} />
      ))}
    </div>
  );
}

const COMPARE_WORD = { above: "above", inside: "inside", below: "below" } as const;

/** Damage range out of the target: Lilita One numbers, cream fill, dark-brown outline. */
function DamagePop({ pop, m }: { pop: Pop; m: ArtManifest }) {
  const box = frameBox(m, pop.on);
  const x = box.footX + (pop.on === "me" ? 0.11 * W : 0.035 * W);
  const y = box.footY - box.height * (pop.on === "me" ? 0.6 : 0.66);
  return (
    <div className={`st-pop ${pop.crit ? "crit" : ""} on-${pop.on}`} style={{ left: cq(x), top: cq(y) }} aria-hidden="true">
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
function StickerArt({ s, m, ui }: { s: Sticker; m: ArtManifest; ui: UiManifest }) {
  const src = uiUrl(ui, `sticker-${s.kind}`);
  if (!src) return null;
  const box = frameBox(m, s.on);
  const near = s.on === "rival";
  const width = { crit: near ? 15 : 19, surge: near ? 17 : 21, attuned: 21, ko: near ? 19 : 26 }[s.kind];
  let x = box.footX;
  let y = box.footY - box.height * 0.6;
  if (s.kind === "crit") {
    x += near ? 0.205 * W : 0.29 * W;
    y -= near ? 0.1 * H : 0.04 * H;
  } else if (s.kind === "ko") y = box.footY - box.height * 0.32;
  else if (s.kind === "attuned") x += 0.12 * W;
  else y -= 0.04 * H;
  return <img className={`st-sticker k-${s.kind}`} src={src} alt={s.text} draggable={false} style={{ left: cq(x - width / 2), top: cq(y - width * 0.25), width: cq(width) }} />;
}

// ---- HUD (drawn parts; the plates overlap the stage edge a little) ---------------------------------------------------

function RoundPlaque({ ui, round, done }: { ui: UiManifest; round: number; done: boolean }) {
  const part = uiPart(ui, "round-plaque");
  if (!part) return null;
  const tr = textRect(ui, "round-plaque");
  const label = round ? `Round ${round}/3` : done ? "Final" : "Ready";
  return (
    <div key={`plaque-${round}`} className="st-plaque" style={{ aspectRatio: `${part.width} / ${part.height}` }}>
      <img src={uiUrl(ui, "round-plaque")!} alt="" draggable={false} />
      {tr && (
        <span className="st-plaque-text" style={rectStyle(part, tr)}>
          {label}
        </span>
      )}
    </div>
  );
}

/** A 3-slice drawn fill (only the middle stretches), sized in the slot of a plate. */
function Fill({ ui, name, width, capCqw, className, style }: { ui: UiManifest; name: string; width: number; capCqw: number; className: string; style?: CSSProperties }) {
  const part = uiPart(ui, name);
  const url = uiUrl(ui, name);
  if (!part || !url) return null;
  const caps = part.caps ?? Math.round(part.height / 2);
  return (
    <span
      className={className}
      style={{
        width: `max(${cq(2 * capCqw)}, ${pct(width)})`,
        borderImage: `url(${url}) 0 ${caps} 0 ${caps} fill / 0 ${cq(capCqw)} 0 ${cq(capCqw)} stretch`,
        ...style,
      }}
    />
  );
}

function RivalPlate({ ui, info, fainted }: { ui: UiManifest; info: FighterInfo; fainted: boolean }) {
  const part = uiPart(ui, "hp-plate-rival");
  if (!part) return null;
  const tr = textRect(ui, "hp-plate-rival");
  const slot = part.slot;
  const plateW = 27; // cqw
  const capCqw = slot ? ((plateW * (slot.height - 2 * SLOT_INSET)) / part.width) * ((uiPart(ui, "hp-fill-ghost")?.caps ?? 24) / (uiPart(ui, "hp-fill-ghost")?.height ?? 49)) : 0;
  return (
    <div className={`st-plate st-plate-rival ${fainted ? "fainted" : ""}`} style={{ width: cq(plateW), aspectRatio: `${part.width} / ${part.height}` }} aria-label={`Rival: ${info.name}`}>
      <img src={uiUrl(ui, "hp-plate-rival")!} alt="" draggable={false} />
      {tr && (
        <span className="st-plate-name" style={rectStyle(part, tr)}>
          {info.name}
        </span>
      )}
      {/* The rival never shows HP: the slot is covered with the neutral (ghost) fill and holds the tag, if any. */}
      {slot && (
        <span className="st-slot" style={rectStyle(part, slot, SLOT_INSET)}>
          <Fill ui={ui} name="hp-fill-ghost" width={1} capCqw={capCqw} className="st-fill cover" />
          {info.tag && <span className="st-slot-tag">{info.tag}</span>}
        </span>
      )}
    </div>
  );
}

function OwnPlate({ ui, info, bar, hearts, done }: { ui: UiManifest; info: FighterInfo; bar: BarLevel; hearts?: StageHearts; done: boolean }) {
  const part = uiPart(ui, "hp-plate-frame");
  if (!part) return null;
  const tr = textRect(ui, "hp-plate-frame");
  const slot = part.slot;
  const plateW = 44; // cqw
  const fillPart = uiPart(ui, "hp-fill-green");
  const capCqw = slot && fillPart ? ((plateW * (slot.height - 2 * SLOT_INSET)) / part.width) * ((fillPart.caps ?? 24) / fillPart.height) : 0;
  const colour = BAR_COLOUR[bar];
  const share = BAR_FILL[bar];
  return (
    <div className="st-plate st-plate-me" style={{ width: cq(plateW), aspectRatio: `${part.width} / ${part.height}` }}>
      <img src={uiUrl(ui, "hp-plate-frame")!} alt="" draggable={false} />
      {tr && (
        <span className="st-plate-name" style={rectStyle(part, tr)}>
          {info.name}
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
          <Fill ui={ui} name="hp-fill-ghost" width={share} capCqw={capCqw} className={`st-fill ghost ${share === 0 ? "gone" : ""}`} />
          {colour && <Fill ui={ui} name={`hp-fill-${colour}`} width={share} capCqw={capCqw} className="st-fill hp" />}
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
