#!/usr/bin/env node
// Prepares the game's sounds (music loops, jingles, effects) for the web app.
//
//   node prepare-audio.mjs --src "<raw art folder>/audio" --out "<repo>/assets/audio"
//
// Reads the source `sounds.json` (top-level `music`, `sting`, `sfx` objects keyed by event name; each entry has a
// `file` or a `files` array, relative to the source folder) and copies ONLY the referenced files into the output,
// keeping their sub-folders (`music/`, `sting/`, `sfx/`). Alternatives (`alt`) are not copied. The manifest itself is
// written next to them unchanged in meaning (same keys, `alt` dropped so nothing points at a file that is not there).
// Fails when a referenced file does not exist. Prints every file and the total size.
// Deterministic: the output folder is replaced on every run; files are copied byte for byte; the manifest is written
// with sorted event names.
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, normalize, resolve, sep } from "node:path";
import { parseArgs } from "node:util";

const GROUPS = ["music", "sting", "sfx"];

const { values: args } = parseArgs({ options: { src: { type: "string" }, out: { type: "string" } } });
if (!args.src || !args.out) {
  console.error('usage: node prepare-audio.mjs --src "<raw art folder>/audio" --out "<repo>/assets/audio"');
  process.exit(2);
}
const SRC = resolve(args.src);
const OUT = resolve(args.out);

/** The files an entry plays: `files` (one is picked at random) or `file`. */
function filesOf(entry) {
  if (Array.isArray(entry?.files)) return entry.files.filter((f) => typeof f === "string" && f);
  return typeof entry?.file === "string" && entry.file ? [entry.file] : [];
}

function main() {
  const manifestFile = join(SRC, "sounds.json");
  if (!existsSync(manifestFile)) throw new Error(`sounds.json not found in ${SRC}`);
  const raw = JSON.parse(readFileSync(manifestFile, "utf8"));
  const out = {};
  for (const [k, v] of Object.entries(raw)) if (!GROUPS.includes(k)) out[k] = v; // notes and unknown fields stay
  const wanted = new Set();
  for (const group of GROUPS) {
    const entries = raw[group] && typeof raw[group] === "object" ? raw[group] : {};
    out[group] = {};
    for (const name of Object.keys(entries).sort()) {
      const { alt: _alt, ...entry } = entries[name] ?? {};
      out[group][name] = entry;
      for (const f of filesOf(entry)) wanted.add(f);
    }
  }
  const missing = [...wanted].filter((f) => !existsSync(join(SRC, f)) || !statSync(join(SRC, f)).isFile());
  if (missing.length) throw new Error(`referenced file(s) not found in ${SRC}:\n  ${missing.join("\n  ")}`);

  console.log(`source: ${SRC}\noutput: ${OUT}\n`);
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  let total = 0;
  for (const f of [...wanted].sort()) {
    const rel = normalize(f);
    const to = join(OUT, rel);
    if (!to.startsWith(OUT + sep)) throw new Error(`file outside the audio folder: ${f}`);
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(join(SRC, rel), to);
    const size = statSync(to).size;
    total += size;
    console.log(`${f.padEnd(34)} ${(size / 1024).toFixed(1).padStart(7)} KB`);
  }
  const json = JSON.stringify(out, null, 1) + "\n";
  writeFileSync(join(OUT, "sounds.json"), json);
  total += Buffer.byteLength(json);
  console.log(`\n${wanted.size} files + sounds.json, ${total} bytes (${(total / 1024 / 1024).toFixed(2)} MB)`);
}

try {
  main();
} catch (e) {
  console.error(`\nprepare-audio failed: ${e.message}`);
  process.exit(1);
}
