// Who meets whom, as a versus card: the player's creature on the left, the rival on the right, face to face at the same
// distance from a centre line and on one ground line, VS between them, an identical plate under each and the arena's sign
// hanging at the top. Places and sizes come from game/model/versus.ts (measured on the visible bodies); this only draws
// them. What is sealed about the rival stands on its plate where the player's own record and hearts stand on theirs.
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { bodyOf, mirrored } from "../../art/bodies";
import { arenaUrl, mirrorFor, type ArtManifest, type CreatureRef, type Element, type Look, type Side } from "../../art/manifest";
import { uiUrl, useUi } from "../../art/ui";
import { arenaHint } from "../../game/model/arenaElement";
import { artOf, isFirstGame, type HeartsView } from "../../game/model/career";
import { heartsTerm } from "../../game/model/terms";
import { versusLayout, type Box } from "../../game/model/versus";
import { CLASS_LABEL, ELEMENT_NAMES, SEED_KIND, type Creature } from "../../game/types";
import { Still, useManifest } from "../Sprite";
import { ArenaHint } from "./ArenaHint";
import { useArtName } from "./bits";
import { CreatureName, creatureText } from "./names";
import { useCreatureName } from "../../names/names";
import { DrawnPart, ElementIcon, Lock } from "./drawn";
import { HeartsDisplay } from "./HeartsDisplay";
import { Term } from "./Term";

const at = (b: Box): CSSProperties => ({ left: b.x, top: b.y, width: b.width, height: b.height });

export function FaceOff({
  me,
  mine,
  battle,
  record,
  rival,
  arena,
}: {
  me: { creature: Creature; ref: CreatureRef; look: Look };
  /** The viewer plays the creature on the left (someone else's page names the two sides instead). */
  mine: boolean;
  /** "Battle 5 of 6". */
  battle: string;
  /** The creature's public record as this viewer may see it now. */
  record: { wins: number; losses: number; hearts: HeartsView };
  rival: Creature;
  arena: number;
}) {
  const art = artOf(rival);
  const myName = useArtName(me.ref);
  const name = useArtName(art.ref);
  const myGiven = useCreatureName(me.creature.id);
  const rivalGiven = useCreatureName(rival.id);
  const { manifest } = useManifest();
  const ui = useUi();
  const stage = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    const read = () => setSize((s) => (s && s.width === el.clientWidth && s.height === el.clientHeight ? s : { width: el.clientWidth, height: el.clientHeight }));
    read();
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const seen = (m: ArtManifest, ref: CreatureRef, look: Look, side: Side) => {
    const b = bodyOf(m, ref, look);
    return mirrorFor(m, ref, side) ? mirrored(b, m.frameSize.width) : b;
  };
  const l =
    manifest && size && size.width > 0 && size.height > 0
      ? versusLayout({ ...size, frame: { ...manifest.frameSize, footY: manifest.footY }, me: seen(manifest, me.ref, me.look, "left"), rival: seen(manifest, art.ref, art.look, "right") })
      : null;

  const arenaName = manifest?.arenas[String(arena)]?.displayName ?? "…";
  const shadow = uiUrl(ui, "ground-shadow");
  // the first game's training rivals: both plates carry their drawn ribbon
  const training = rival.seed && (rival.seedKind === SEED_KIND.tutorial1 || rival.seedKind === SEED_KIND.tutorial2) && isFirstGame(me.creature);
  const evolved = rival.evoClass !== "none";
  const [myTag, rivalTag] = mine ? ["You", "Your rival"] : ["Challenger", "Rival"];
  const { hearts } = record;
  const px = (n: number) => `${Math.round(n * 100) / 100}px`;

  return (
    <div
      className={`versus ${l?.low ? "low" : ""} ${l?.flat ? "flat" : ""}`}
      ref={stage}
      style={
        l
          ? ({
              "--vs-tag": px(l.type.tag),
              "--vs-tag-h": px(l.type.tagHeight),
              "--vs-name": px(l.type.name),
              "--vs-caption": px(l.type.caption),
              "--vs-fact": px(l.type.fact),
              "--vs-edge": px(l.type.edge),
              "--vs-sign": px(l.type.sign),
              "--vs-word": px(l.type.vs),
            } as CSSProperties)
          : undefined
      }
    >
      <div
        className="vs-stage"
        role="img"
        aria-label={`${myTag}: ${creatureText(myName, me.creature.id, myGiven)}, versus ${rivalTag.toLowerCase()}: ${creatureText(name, rival.id, rivalGiven)}, in the ${arenaName} arena${manifest ? `. ${arenaHint(arena, arenaName).full}.` : ""}`}
      >
        {manifest && <img className="vs-arena" src={arenaUrl(manifest, arena as Element)} alt="" draggable={false} />}
        {manifest && l && (
          <>
            {shadow && <img className="vs-shadow" src={shadow} alt="" draggable={false} style={at(l.me.shadow)} />}
            {shadow && <img className="vs-shadow" src={shadow} alt="" draggable={false} style={at(l.rival.shadow)} />}
            <div className="vs-fighter" style={at(l.me.frame)}>
              <Still creature={me.ref} look={me.look} mirror={mirrorFor(manifest, me.ref, "left")} />
            </div>
            <div className="vs-fighter" style={at(l.rival.frame)}>
              <Still creature={art.ref} look={art.look} mirror={mirrorFor(manifest, art.ref, "right")} />
            </div>
            <span className="vs-word" style={at(l.vs)}>
              <span>
                <b>V</b>
                <i>S</i>
              </span>
            </span>
          </>
        )}
      </div>
      {l && (
        <>
          <div className="vs-sign" style={at(l.sign)}>
            <DrawnPart name="sign-small" className="vs-sign-img" />
            <span className="vs-sign-text">
              <span>{arenaName} arena</span>
              {manifest && <ArenaHint arena={arena} arenaName={arenaName} />}
            </span>
          </div>
          <Plate side="me" box={l.plates.me} tag={myTag} name={myName} id={me.creature.id} ribbon={training ? <DrawnPart name="badge-first-game" alt="First game" className="vs-ribbon" /> : null}>
            <Fact caption={battle}>
              {record.wins} won, {record.losses} lost
            </Fact>
            <Fact
              caption={<Term k={heartsTerm(hearts.mode)}>Hearts</Term>}
              title={hearts.source === "after" ? `${hearts.hearts}/${hearts.max} hearts after battle ${hearts.afterBattle}, not yet on-chain` : `${hearts.hearts}/${hearts.max} hearts on-chain`}
            >
              <HeartsDisplay view={hearts} compact />
            </Fact>
          </Plate>
          <Plate side="rival" box={l.plates.rival} tag={rivalTag} name={name} id={rival.id} ribbon={training ? <DrawnPart name="badge-training" alt="Training rival" className="vs-ribbon" /> : null}>
            {evolved ? (
              <Fact caption="Evolved">
                {l.low ? <ElementIcon element={rival.element} labelled /> : `${ELEMENT_NAMES[rival.element]}, `}
                {CLASS_LABEL[rival.evoClass as "plain"]}
              </Fact>
            ) : (
              <Sealed what="Nature" />
            )}
            <Sealed what="Setup" />
          </Plate>
        </>
      )}
    </div>
  );
}

/** One side's plate: the coloured tag on its upper edge, the name and number, two facts. Both sides are built alike. */
function Plate({ side, box, tag, name, id, ribbon, children }: { side: "me" | "rival"; box: Box; tag: string; name: string; id: number; ribbon: ReactNode; children: ReactNode }) {
  return (
    <div className={`vs-plate vs-plate-${side}`} style={at(box)}>
      <div className="vs-plate-card panel slim">
        <strong className="vs-name">
          <CreatureName
            id={id}
            kind={name}
            plain={
              <>
                {name} <small>#{id}</small>
              </>
            }
          />
        </strong>
        <div className="vs-facts">{children}</div>
      </div>
      <div className="vs-tags">
        <span className="vs-tag">{tag}</span>
        {ribbon}
      </div>
    </div>
  );
}

function Fact({ caption, title, children }: { caption: ReactNode; title?: string; children: ReactNode }) {
  return (
    <span className="vs-fact" title={title}>
      <span className="vs-caption">{caption}</span>
      <span className="vs-value">{children}</span>
    </span>
  );
}

/** Something about the rival that stays sealed: what it is, with the drawn lock. */
function Sealed({ what }: { what: string }) {
  return (
    <span className="vs-fact sealed" role="img" aria-label={`${what}: encrypted`}>
      <span className="vs-caption">{what}</span>
      <span className="vs-value">
        <Lock open={false} title="" />
        <span className="vs-word-sealed">encrypted</span>
        <span className="vs-word-what">{what}</span>
      </span>
    </span>
  );
}
