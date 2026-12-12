# Art pipeline

The raw drawings live outside the repo. `tools/art/prepare-art.mjs` turns them into the web-sized images in
`assets/` and writes `assets/manifest.json`. Raw files are never copied into the repo.

## Source layout expected

```
<raw>/creatures/<name>/idle-hit-sheet[-vN].png   5 frames in one row (idle 1-3, hit 1-2), 4096x1024, RGBA
<raw>/creatures/<name>/attack-sheet[-vN].png     8 frames, 4 columns x 2 rows, 2720x1530, RGBA
<raw>/creatures/<name>/looks[-vN].png            Plain | Radiant | Scarred side by side, 2720x1530, RGBA (not for hunchling)
<raw>/creatures/<name>/back-idle-hit-sheet[-vN].png  back view, same grid as idle-hit (idle 1-3, hit 1-2)
<raw>/creatures/<name>/back-attack-sheet[-vN].png    back view, same grid as attack (4x2)
<raw>/arenas/<volcano|lagoon|forest|canyon>.png  opaque, 16:9
<raw>/ui/<part>[-vN].png + ui.json               individually cut UI parts (see "UI parts" below)
```

The back sheets show the player's own creature from behind (the battle screen shows it large at the bottom left,
looking up and to the right at the rival). All nine creatures have both back sheets (hunchling: the `-v2` files).
The script still accepts a creature without them (it is then shown from the front).

Creatures: hunchling, embermoth, magmaback, thornspring, fungolem, quartzram, geodillo, riptide, shellwhale.

### Which file is used

For every creature and sheet kind (attack, idle-hit, looks, back-idle-hit, back-attack) the script takes the
highest-versioned file present (a missing back sheet is normal and skipped):
`<base>.png` < `<base>-v2.png` < `<base>-v3.png` < ... Three tables at the top of the script handle the exceptions
listed in the raw folder's `OKU.md`, plus one for placement:

- `OVERRIDES` (`"<creature>/<kind>": "<file>"`) pins a file when the newest one is marked invalid (currently empty);
- `OBSOLETE` lists files that are never candidates (currently `quartzram/{idle-sheet,hit-sheet,radiant,scarred}.png`);
- `MIRROR` lists exact files (`"<creature>/<file>"`) that face the other way from the creature's other sheets and are
  flipped horizontally (currently empty; the old `quartzram/attack-sheet.png` faced right, `attack-sheet-v2.png`
  faces left). Because the key is the file name, a replacement sheet is never mirrored by accident; if a listed file
  is no longer chosen the script prints a warning. Check the facing of every new sheet by eye.
- `CELL_Y` lists, per exact file, frames that keep their height inside their cell (see "Foot line" below).

The script prints the chosen file per creature and sheet kind, and the files it passed over. `plain.png` is not used
(no output slot).

## Command

```
cd tools/art
pnpm install --ignore-workspace          # once; sharp loads its prebuilt binary, no install scripts
node prepare-art.mjs --src "<raw>" --out "../../assets" [--contact "<scratch dir>"] [--measure-only]
```

`--contact` writes one review image per creature (all frames on a checkerboard, foot line red, anchor blue) to a
folder outside the repo. `--measure-only` prints the measurements and the frame box without writing anything, plus,
per sheet, each frame's body bottom and top relative to its cell and its body mass relative to the sheet reference
(the numbers the `CELL_Y` entries are chosen from).
The script checks that every source exists before it writes anything and exits non-zero on a missing source, an
empty frame or a frame that would be clipped. It prints one summary line per creature (images, bytes, facing, scale
per sheet) and a line per arena. The output is deterministic: running it twice gives identical bytes.

## Rules

- **Slicing.** A sheet is divided by its grid. Pieces are the 8-connected regions with alpha >= 64; fainter pixels
  (alpha 16-63: glow, halo, soft edges) join the nearest piece they connect to, breadth-first, so a halo that bridges
  two neighbouring drawings is split between them in the middle. Faint regions touching no piece are pieces of their
  own. Every piece is assigned to the cell that holds its centroid, so a limb or effect crossing a cell border stays
  with its own frame and pieces of a neighbour frame never leak in. Pieces smaller than 6 source pixels are dropped.
  A frame is never cut. The script warns when a frame touches the sheet edge (the source drawing may be cut there).
- **Alpha.** Pixels with alpha < 16 become fully transparent with RGB set to 0, before and after resizing.
- **Body.** The largest piece of a frame is its body. Pixels with alpha >= 128 of the body give:
  the foot line (bottom edge of the lowest such row), the horizontal anchor (their mean x) and the body mass
  (square root of their count). Detached pieces (shadows, dust, sparks, splashes) never set the foot line.
- **Foot line.** By default every frame stands with its body's lowest row on the common foot line. Frames listed in
  `CELL_Y` instead keep their vertical position inside their cell: their ground is the foot position of a reference
  frame of the same sheet, relative to its cell. Rule for listing a frame: the creature is meant to be off the ground
  (a jump, usually drawn with a separate shadow below it), or a ground effect joined to the body (cracks, roots, a
  fist slamming in front of the feet) reaches below the feet. Current entries: `hunchling/attack-sheet-v4.png`
  frames 3-5 (leap, hang, fall; ground of frame 1), `fungolem/attack-sheet-v4.png` frames 4-5 (cracks and roots),
  `magmaback/attack-sheet.png` frame 4 (fist below the feet), and for the back attack sheets (measured with
  `--measure-only`, cross-checked with the art owner's reading): `hunchling/back-attack-sheet-v2.png` 3, 4, 5, 7
  (take-off, apex, fall, hop; 6 lands with dust and stands on the line), `embermoth` 3, 4, 7 (wing beats, ground of
  frame 8), `thornspring` 3, 4, 5 (spring; 5 is still in the air with its sweep trail), `fungolem` 4, 5 (cracks and
  roots below the feet), `quartzram` 3, 4, 5 (charge leap), `shellwhale` 4, 5, 7 (belly-flop jump and a bounce over
  its dust). Riptide always hovers: every frame of its back idle-hit and back attack sheets keeps its height in the
  cell (no foot line), so it floats at one common height. Magmaback and geodillo back attacks stay grounded (their
  ball and steam frames included). Unlisted frames stay bottom-aligned, so grounded
  creatures have no foot-line jitter from cell placement. The script reports (does not act on) frames whose body
  ends more than 3% of the cell height lower in their cell than the median of their row, and every frame whose
  content reaches more than 6 output px below the foot line.
- **Scale within a creature.** Each sheet gets one scale. The reference is the median body mass of the three idle
  frames (idle-hit sheet; hit poses are often drawn smaller), of all eight frames (attack sheet), or the body mass of
  the Plain column (looks sheet). All sheets of a creature are scaled so
  their references are equal; Radiant and Scarred keep their size relative to the Plain column. The back sheets
  follow the same rule as their front counterparts (back idle-hit: median of its three idle frames; back attack:
  median of all eight), so a creature has the same visual mass from behind as from the front, on the same frame box,
  anchor and foot line; they also count for `T` below.
- **Scale between creatures (one global rule).** Every creature's reference body mass maps to `T x sizeClass` output
  pixels. `sizeClass` is 1 for the eight evolved creatures and 0.85 for the hatchling. `T` is the largest value for
  which every frame and still of the whole set fits the frame box with an 8 px margin (currently 235.05 px, limited by
  the width of riptide's Radiant still and the height of thornspring's Radiant still plus the deepest below-foot
  content, fungolem's cracks).
- **Frame box.** All creature images are 640x512. The anchor is at x = 320, the foot line at y = `footY` from the
  manifest (currently 463). Every frame of every creature stands on that line, except the `CELL_Y` frames.
- **Idle and hit.** The idle loop is frames 1-3 of the idle-hit sheet, hit is frames 4-5.
- **Facing.** Sheets are never redrawn; a whole sheet may be mirrored (`MIRROR`) to match the creature's other sheets. The creature's facing is recorded in the manifest; the battle screen mirrors with CSS.
- **Encoding.** PNG, 256-colour palette (libimagequant via sharp, dither 1.0, effort 10). Arenas: 1600x900, alpha
  removed, lossy WebP (quality 86, effort 6): opaque painted backdrops, a quarter of the palette PNG's size.
- **Idle size.** For each creature the manifest records its largest idle body (alpha >= 128) per view, `idleSize`
  (`front`, `back`: height above the foot line and width, frame px). The battle screen caps the creatures' size with
  it (own creature at most ~55% of the stage height, the rival ~30%).

## Output

```
assets/creatures/<name>/plain/<idle|attack|hit>-<n>.png   battle frames (idle 3, attack 8, hit 2), numbered from 1
assets/creatures/<name>/plain/back-<idle|attack|hit>-<n>.png  back-view battle frames, only the actions drawn
assets/creatures/<name>/<radiant|scarred>/idle-1.png      stills of the evolved looks (no battle frames)
assets/arenas/<volcano|lagoon|forest|canyon>.webp
assets/manifest.json
```

The plain still is `plain/idle-1.png`. Battle frames exist only for the Plain look; Radiant and Scarred play the
plain frames in battle and show their own still elsewhere.

## Manifest schema (version 3)

Version 3 adds the optional per-creature `back` block and `layout.backFrame`, and the per-creature `idleSize`; arenas
are `.webp`; everything else is as in version 2.

```
{
  version: 3,
  generatedBy: "tools/art/prepare-art.mjs",
  layout: { creatureFrame, backFrame, arena, framesStartAt: 1 },
  frameSize: { width: 640, height: 512 },
  anchorX: 320,                      // horizontal anchor of every creature image
  footY: number,                     // foot line of every creature image
  elements: ["Fire","Grass","Earth","Water"], paths: ["attack","endurance"],
  looks: ["plain","radiant","scarred"], actions: ["idle","attack","hit"],
  hatchling: "hunchling",
  creatures: {
    <name>: {
      displayName, element: 0..3 | null, path: "attack" | "endurance" | null,
      facing: "left" | "right" | "front",
      actions: { idle|attack|hit: { frames, frameMs, loop } },   // frames that exist on disk
      looks: { <look>: { frames: <look whose battle frames are played>, still: <path relative to assets/> } },
      back?: { idle?|attack?|hit?: { frames, frameMs, loop } }   // only when back sheets exist; only the actions drawn
      idleSize: { front: { height, width }, back?: { height, width } }   // largest idle body, frame px
    }
  },
  byElementPath: { "<element>": { attack: <name>, endurance: <name> } },
  arenas: { "<element>": { name, displayName, file, width, height } }
}
```

Web helpers in `web/src/art/manifest.ts`: `framesFor`, `actionFrames(view)`, `hasBack`, `stillFor`, `facing`,
`mirrorFor(side)`, `arenaUrl`, `referencedFiles`. `web/src/art/manifest.test.ts` checks that every referenced file
exists. In development the gallery at `/dev/art` shows every creature's stills and animations (back view too, when
drawn) and the four arenas.

**Back view on the battle screen.** The own creature plays its back frames (idle, hit, attack: all nine creatures),
never mirrored (the back drawings look up and to the right). A creature whose back view is incomplete plays its
front frames, mirrored by the facing table to look right, so it never turns around mid-battle. The rival always
plays its front frames, mirrored to look left (right-facing drawings are mirrored, left- and front-facing ones are
not).

## UI parts

```
cd tools/art
node prepare-ui.mjs --src "<raw>/ui" --out "../../assets/ui" [--review "<scratch dir>"]
```

Every individually cut transparent PNG in `<raw>/ui/` is copied to `assets/ui/` under the same name (highest
version wins: `<name>.png` < `<name>-v2.png` < ...; the output is always `<name>.png`). Raw sheets
(`*-sheet*.png`: `hud-sheet`, `fx-sheet`, `words-sheet`, `card-sheet`, `egg-sheet`, `panel-sheet`, ...) are
skipped. The whole kit is imported: stage parts (plates, fills, plaque, hearts, effects, stickers incl.
`sticker-first` / `sticker-final`, `ground-shadow`, `nameplate`, `nameplate-narrow`, `tag-training-rival`), frame
parts (`panel-frame`, `button`, `button-pressed`, `button-disabled`, `tooltip`, `tag-pill`, `header-band`,
`lesson-card`), icons (stats, elements, nav, locks, trophy, wallet), stamps and tags, card frames, eggs and the
setup rail parts. The second delivery adds the battle log row (`log-row`, its left cap is the icon socket) and its
eight icons (`icon-log-*`), the steps strip with its five sockets and the three step dots (`steps-strip`,
`step-dot-done/active/todo`), the verification rows (`table-header`, `table-row`, `mark-verified`, `mark-pending`),
`sticker-rival-first`, the switch (`toggle-on/off`), the tutorial `highlight-ring` (9-slice, 90 px corners),
`card-frame-hatchling` (unevolved hunchlings and seeds) and `badge-wrong-network`. Card frames are chosen by class
only (`web/src/game/model/cardFrame.ts`); `card-frame-ranked` is imported but reserved for ranked careers and never
used. For each part:

- **Size.** Shrunk to at most twice its largest size on screen (table `SIZES` in the script: icons 96 px wide,
  hearts 96 px tall, log icons 64 px, step dots 80 px, effects 288 px (the strike effects below keep their size), `sticker-first` 480 px, `sticker-rival-first`
  540 px, other stickers 400 px; plates, fills, plaque, frames,
  buttons, card frames, eggs, stamps and the rail keep their drawn size, which is already at most ~2x). Parts not in
  the table keep their size up to 1024 px on the longest side. The battle stage is at most ~940 CSS px wide.
- **Strike effects.** `fx-bolt-fire|grass|water-1..4` (192x96, a shot flying right, loops), `fx-dash-1..3` (256x128,
  speed lines behind a runner, played once), `fx-quake-1..3` (256x128, a crack wave), `fx-crit-ring-1..4` (384x384) and
  `fx-effective-1..3` (288x288) keep their natural size: they are drawn at about their size on the widest stage, not 2x.
  `anchor` in `ui.json` is the point the stage places: the front tip of a shot's ball, the runner's foot (bottom right),
  the middle of the ground line; the ring and the burst are placed by their centre. Where and when each one plays is in
  `web/src/game/model/choreo.ts`; the dark soft edge that keeps the pale frames readable on the light arenas is CSS
  (`web/src/strike.css`). There is no earth shot (Earth creatures fight at close range).
- **Evolution scene.** `fx-evolve-rays` (768x768, turned by the code, drawn at 45% on a dark stage only),
  `fx-evolve-ribbon-1..6` with `fx-evolve-ribbon-front-1..6` (384x512, one canvas: ribbon N behind the creature, front N
  before it, never the front alone; six looping frames; anchor bottom centre), `fx-evolve-flash-1..3`,
  `fx-evolve-burst-1..4` (Radiant; Plain shows it smaller and fainter) and `fx-evolve-crack-1..3` (Scarred), 512x512,
  centred. All keep their natural size and are scaled by the creature's height in `web/src/evolve.css`. When each one
  plays, and the rule that nothing of the result shows before the flash, is in `web/src/game/model/evolveScene.ts`. They
  load only when an evolution is coming (`useEvolveArt`), never with the first screen.
- **Centre.** The step dots (`RECENTRE_PARTS`) are placed by the middle of their canvas, but two of them are drawn
  to one side of it (`step-dot-done` ~9 px left, `step-dot-todo` ~10 px right on a 128 px canvas). Before scaling,
  the drawing is moved by whole pixels so that the centre of its body (the centre of the largest circle inside the
  opaque shape, so sparkles and glow do not count) is the canvas centre; `source.shift` in `ui.json` records the move.
- **Alpha.** Pixels with alpha < 16 become fully transparent with RGB set to 0.
- **Encoding.** 256-colour palette PNG (libimagequant, dither 1.0, effort 10) when that is visually lossless (mean
  alpha-weighted error <= 1.6 and peak <= 64 of 255, printed per part); otherwise full-colour PNG. Every part of the
  first set passes as a palette (mean error 0.07-1.33).
- **Geometry.** `assets/ui/ui.json` lists every part: `file`, `width`, `height`, `source` (file and size it came
  from), plus the geometry from the source `ui.json` scaled to the output size (`slot`, `text`), and the geometry the
  script's `DEFAULT_GEOMETRY` table adds (measured on the drawings): `caps` (3-slice rounded ends: fills 24,
  buttons 60, `tag-pill` 40, `slider-track` 40), `slice` (9-slice insets: `panel-frame` 64 all round,
  `lesson-card` 30/52/44/52, `tooltip` 40/40/58/108 so its tail stays in the corner, `header-band` and
  `nameplate*` left 96-104 for the swirl, `highlight-ring` 90), `sockets` (the eight socket centres of
  `socket-rail`, the five of `steps-strip`), `log-row` caps 104 (the icon socket) and `socket`, and, per card
  frame, `window` (the transparent picture window), `text` (the name strip) and `body` (the cream area).
- **Deterministic.** Same input, same bytes; the folder is replaced on every run. `--review` writes two review images
  (dark and light background) of the written files outside the repo.

`web/src/art/ui.ts` loads `ui.json` and writes the page skin from it (`skinCss`: 9-slice panels, the three button
states, pills, tooltip, lesson card, header band); `web/src/art/ui.test.ts` checks that every stage and screen part
exists, that every file listed exists and every image in `assets/ui` is listed, the slot, slice, caps and socket
geometry, the skin, and the size budget (`assets/ui` < ~6.1 MB, all of `assets/` < ~18.9 MB). A part
that is not in `ui.json` is not drawn: adding a part needs no code change beyond using it, and a missing one never
gets a coded stand-in on the stage. Text areas of the plates and the plaque are taken from a `text` rect in
`ui.json` when the drawing gives one, otherwise from the stage's own table (`TEXT_BOX` in `BattleStage.tsx`).

## Sound

```sh
node prepare-audio.mjs --src "<raw>/audio" --out "../../assets/audio"
```

Reads `<raw>/audio/sounds.json` (three groups: `music`, `sting`, `sfx`; each event names a `file` or a list of `files`, a `volume`, and for music the `scenes` it plays in), copies only the files it names into `assets/audio/` and writes the manifest next to them. A named file that is missing stops the run. The app serves the folder at `/art/audio/`; an event without a file stays silent. Budget: all of `assets/audio` under 3 MB (checked by the web tests).

To replace a sound: change the file or the manifest in `<raw>/audio`, run the command, run `pnpm --filter @imago/web test`.

## Entry clip

```sh
node prepare-intro.mjs --src "<raw>/intro" --out "../../assets/intro"
```

Reads `<raw>/intro/intro.json` and writes the entry screen's clip to `assets/intro/` (served at `/art/intro/`): the landscape and the portrait clip as they are (H.264 with the clip's own sound, no lettering), the first and the last frame of each as WebP, and `intro.json` with the places of the button, the egg and the name as fractions of the frame. The clip ends on the village itself, so entering settles the picture onto the real scene. Without the folder, or when a clip cannot play, the entry screen plays an intro made of the game's own drawn parts. The clip starts with its sound where the browser allows it; elsewhere it plays muted and the first press turns its sound on. Budget: the folder under 5.6 MB, each clip under 2.3 MB (checked by the web tests). `/?nointro` opens the village without the entry screen; `/?intro` replays it.

## Replacing a drawing

1. Put the new file in the raw folder under the same name or with a higher version (e.g. a new
   `attack-sheet-v2.png` or `back-idle-hit-sheet.png` for another creature). Keep the grid: 4x2 for attack and back
   attack, 5x1 for idle-hit and back idle-hit, 3x1 for looks. A back attack sheet with frames in the air needs a
   `CELL_Y` entry.
2. If the new sheet faces the other way from the creature's other sheets, set its mirror flag in the table.
3. Run the command above with `--contact` and look at the contact sheet of that creature.
4. Run `pnpm --filter @imago/web test`. Note that `T` and `footY` are global: a new, larger frame can change the
   scale and foot line of every creature, so all images are rewritten on every run.
5. A new or replaced UI part: put it in `<raw>/ui/`, run `prepare-ui.mjs` with `--review`, look at the review image,
   then run the web tests.
