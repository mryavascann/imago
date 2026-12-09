# Art pipeline

The raw drawings live outside the repo. `tools/art/prepare-art.mjs` turns them into the web-sized images in
`assets/` and writes `assets/manifest.json`. Raw files are never copied into the repo.

## Source layout expected

```
<raw>/creatures/<name>/idle-hit-sheet[-vN].png   5 frames in one row (idle 1-3, hit 1-2), 4096x1024, RGBA
<raw>/creatures/<name>/attack-sheet[-vN].png     8 frames, 4 columns x 2 rows, 2720x1530, RGBA
<raw>/creatures/<name>/looks[-vN].png            Plain | Radiant | Scarred side by side, 2720x1530, RGBA (not for hunchling)
<raw>/arenas/<volcano|lagoon|forest|canyon>.png  opaque, 16:9
```

Creatures: hunchling, embermoth, magmaback, thornspring, fungolem, quartzram, geodillo, riptide, shellwhale.

### Which file is used

For every creature and sheet kind (attack, idle-hit, looks) the script takes the highest-versioned file present:
`<base>.png` < `<base>-v2.png` < `<base>-v3.png` < ... Three tables at the top of the script handle the exceptions
listed in the raw folder's `OKU.md`:

- `OVERRIDES` (`"<creature>/<kind>": "<file>"`) pins a file when the newest one is marked invalid;
- `OBSOLETE` lists files that are never candidates (currently `quartzram/{idle-sheet,hit-sheet,radiant,scarred}.png`);
- `MIRROR` lists exact files (`"<creature>/<file>"`) that face the other way from the creature's other sheets and are
  flipped horizontally (currently `quartzram/attack-sheet.png`, which faces right while its idle-hit and looks sheets
  face left). Because the key is the file name, a replacement sheet is never mirrored by accident; if a listed file
  is no longer chosen the script prints a warning.

The script prints the chosen file per creature and sheet kind, and the files it passed over. `plain.png` is not used
(no output slot).

## Command

```
cd tools/art
pnpm install --ignore-workspace          # once; sharp loads its prebuilt binary, no install scripts
node prepare-art.mjs --src "<raw>" --out "../../assets" [--contact "<scratch dir>"] [--measure-only]
```

`--contact` writes one review image per creature (all frames on a checkerboard, foot line red, anchor blue) to a
folder outside the repo. `--measure-only` prints the measurements and the frame box without writing anything.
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
  (square root of their count).
- **Scale within a creature.** Each sheet gets one scale. The reference is the median body mass of its frames
  (idle-hit and attack sheets) or the body mass of the Plain column (looks sheet). All sheets of a creature are scaled so
  their references are equal; Radiant and Scarred keep their size relative to the Plain column.
- **Scale between creatures (one global rule).** Every creature's reference body mass maps to `T x sizeClass` output
  pixels. `sizeClass` is 1 for the eight evolved creatures and 0.85 for the hatchling. `T` is the largest value for
  which every frame and still of the whole set fits the frame box with an 8 px margin (currently 243.66 px, limited by
  the width of riptide's Radiant still and the height of thornspring's Radiant still).
- **Frame box.** All creature images are 640x512. The anchor is at x = 320, the foot line at y = `footY` from the
  manifest (currently 480). Every frame of every creature stands on that line.
- **Facing.** Sheets are never redrawn; a whole sheet may be mirrored to match the creature's other sheets
  (quartzram's attack sheet). The creature's facing is recorded in the manifest; the battle screen mirrors with CSS.
- **Encoding.** PNG, 256-colour palette (libimagequant via sharp, dither 1.0, effort 10). Arenas: 1600x900, same
  encoding, alpha removed.

## Output

```
assets/creatures/<name>/plain/<idle|attack|hit>-<n>.png   battle frames (idle 3, attack 8, hit 2), numbered from 1
assets/creatures/<name>/<radiant|scarred>/idle-1.png      stills of the evolved looks (no battle frames)
assets/arenas/<volcano|lagoon|forest|canyon>.png
assets/manifest.json
```

The plain still is `plain/idle-1.png`. Battle frames exist only for the Plain look; Radiant and Scarred play the
plain frames in battle and show their own still elsewhere.

## Manifest schema (version 2)

```
{
  version: 2,
  generatedBy: "tools/art/prepare-art.mjs",
  layout: { creatureFrame, arena, framesStartAt: 1 },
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
      looks: { <look>: { frames: <look whose battle frames are played>, still: <path relative to assets/> } }
    }
  },
  byElementPath: { "<element>": { attack: <name>, endurance: <name> } },
  arenas: { "<element>": { name, displayName, file, width, height } }
}
```

Web helpers in `web/src/art/manifest.ts`: `framesFor`, `stillFor`, `facing`, `mirrorFor(side)`, `arenaUrl`,
`referencedFiles`. `web/src/art/manifest.test.ts` checks that every referenced file exists. In development the
gallery at `/dev/art` shows every creature's stills and animations and the four arenas.

## Replacing a drawing

1. Put the new file in the raw folder under the same name (or change the file name in the `CREATURES` table, e.g.
   a new `attack-sheet-v2.png`). Keep the grid: 4x2 for attack, 5x1 for idle-hit, 3x1 for looks.
2. If the new sheet faces the other way from the creature's other sheets, set its mirror flag in the table.
3. Run the command above with `--contact` and look at the contact sheet of that creature.
4. Run `pnpm --filter @imago/web test`. Note that `T` and `footY` are global: a new, larger frame can change the
   scale and foot line of every creature, so all images are rewritten on every run.
