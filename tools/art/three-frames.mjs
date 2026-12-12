#!/usr/bin/env node
// NOTE: the README image docs/three-frames.png now comes from the drawing set's readme/three-frames-v2.png and is not produced by this script.
// Builds docs/three-frames.png (the README image) from real screenshots of the running web app.
//
//   node three-frames.mjs capture --url http://localhost:5173 --shots "<scratch dir>" [--browser "<msedge.exe or chrome.exe>"]
//   node three-frames.mjs compose --shots "<scratch dir>" --out "<repo>/docs/three-frames.png"
//
// capture: starts the installed Edge (or Chrome) headless with a DevTools port, opens each page, waits until it has
// read the chain and its images are loaded, and saves element screenshots (2x) to --shots. Reduced motion is
// emulated (prefers-reduced-motion: reduce, as a player with that system setting sees it): the battle stage then keeps
// the held beat's hit number on screen instead of fading it. Uses only Node's built-in fetch and WebSocket.
//   1. /how-to-play                              the hunchling with its element and affinity shown as encrypted
//   2. /watch?creature=22&battle=6&hold=8        a published battle: "Attuned!" in the log, a hit above "expected" on stage
//   3. /card/22 and /card/29                     a Radiant and a Scarred card in their drawn frames, with their stamps
// compose: lays the screenshots out as three 600x600 frames with captions (1800x600). Deterministic for given
// screenshots and sharp version. The screenshots stay outside the repo.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import sharp from "sharp";

const { positionals, values: args } = parseArgs({
  allowPositionals: true,
  options: { url: { type: "string", default: "http://localhost:5173" }, shots: { type: "string" }, out: { type: "string" }, browser: { type: "string" } },
});
const mode = positionals[0];
if (!args.shots || (mode !== "capture" && mode !== "compose") || (mode === "compose" && !args.out)) {
  console.error("usage: three-frames.mjs capture --shots <dir> [--url <app>] [--browser <exe>] | compose --shots <dir> --out <png>");
  process.exit(2);
}
const SHOTS = resolve(args.shots);

/** What to capture: page, element (from the top of `selector` to the bottom of `until`, if given), viewport width (CSS px). */
const CAPTURES = [
  { name: "f1-sealed", path: "/how-to-play", selector: "[data-testid=how-sealed]", width: 900, pad: 16 },
  { name: "f2-stage", path: "/watch?creature=22&battle=6&hold=8", selector: ".stage-card > :first-child", width: 760, pad: 0 },
  // the log from its first row ("Attuned!" is the second)
  { name: "f2-log", path: "/watch?creature=22&battle=6&hold=8", selector: ".stage-card .battle-log", width: 760, pad: 4, script: "document.querySelector('.stage-card .battle-log').scrollTop = 0" },
  // waits for the verification (the seal appears on the card once its battles are recomputed)
  { name: "f3-radiant", path: "/card/22", selector: ".creature-card .card-frame", ready: ".creature-card .card-seal", width: 900, height: 2000, pad: 10 },
  { name: "f3-scarred", path: "/card/29", selector: ".creature-card .card-frame", ready: ".creature-card .card-seal", width: 900, height: 2000, pad: 10 },
];

// ---------------------------------------------------------------- capture

const BROWSERS = [
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function devtools(port) {
  for (let i = 0; i < 100; i++) {
    try {
      return await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
    } catch {
      await sleep(200);
    }
  }
  throw new Error("the browser's DevTools port did not open");
}

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let next = 1;
  const waiting = new Map();
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    const w = msg.id && waiting.get(msg.id);
    if (!w) return;
    waiting.delete(msg.id);
    msg.error ? w.reject(new Error(`${w.method}: ${msg.error.message}`)) : w.resolve(msg.result);
  };
  const ready = new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)));
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const id = next++;
      waiting.set(id, { resolve, reject, method });
      ws.send(JSON.stringify({ id, method, params, sessionId }));
    });
  return { ready, send, close: () => ws.close() };
}

async function capture() {
  const exe = args.browser ?? BROWSERS.find((b) => existsSync(b));
  if (!exe) throw new Error("no Edge or Chrome found; pass --browser");
  mkdirSync(SHOTS, { recursive: true });
  const profile = mkdtempSync(join(tmpdir(), "three-frames-"));
  const port = 9300 + Math.floor(Math.random() * 500);
  const proc = spawn(exe, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--hide-scrollbars", "--no-first-run", "--disable-gpu", "about:blank"], { stdio: "ignore" });
  try {
    const { webSocketDebuggerUrl } = await devtools(port);
    const c = cdp(webSocketDebuggerUrl);
    await c.ready;
    for (const shot of CAPTURES) {
      const { targetId } = await c.send("Target.createTarget", { url: "about:blank" });
      const { sessionId } = await c.send("Target.attachToTarget", { targetId, flatten: true });
      const s = (m, p) => c.send(m, p, sessionId);
      await s("Page.enable");
      await s("Runtime.enable");
      await s("Emulation.setDeviceMetricsOverride", { width: shot.width, height: shot.height ?? 900, deviceScaleFactor: 2, mobile: false });
      await s("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
      await s("Page.navigate", { url: args.url + shot.path });
      if (shot.ready) {
        await waitFor(s, shot.ready);
        await sleep(2500); // the verification panel below finishes its layout
      }
      if (shot.script) await s("Runtime.evaluate", { expression: shot.script });
      const rect = await waitFor(s, shot.selector);
      await sleep(1500); // let the held beat and the fonts settle
      const box = await waitFor(s, shot.selector);
      if (shot.until) {
        const end = await waitFor(s, shot.until);
        box.width = Math.max(box.x + box.width, end.x + end.width) - Math.min(box.x, end.x);
        box.x = Math.min(box.x, end.x);
        box.height = end.y + end.height - box.y;
      }
      const clip = { x: box.x - shot.pad, y: box.y - shot.pad, width: box.width + 2 * shot.pad, height: box.height + 2 * shot.pad, scale: 1 };
      let png;
      if (shot.height) {
        // a tall viewport holds the whole element: take the viewport as it is and cut the element out (2x pixels)
        const { result } = await s("Runtime.evaluate", { expression: "JSON.stringify([scrollX, scrollY])", returnByValue: true });
        const [sx, sy] = JSON.parse(result.value);
        const { data } = await s("Page.captureScreenshot", { format: "png" });
        const k = 2;
        png = await sharp(Buffer.from(data, "base64"))
          .extract({ left: Math.max(0, Math.round((clip.x - sx) * k)), top: Math.max(0, Math.round((clip.y - sy) * k)), width: Math.round(clip.width * k), height: Math.round(clip.height * k) })
          .png()
          .toBuffer();
      } else {
        const { data } = await s("Page.captureScreenshot", { format: "png", clip, captureBeyondViewport: true });
        png = Buffer.from(data, "base64");
      }
      writeFileSync(join(SHOTS, `${shot.name}.png`), png);
      console.log(`${shot.name}: ${args.url}${shot.path} ${shot.selector} ${Math.round(rect.width)}x${Math.round(rect.height)} CSS px`);
      await c.send("Target.closeTarget", { targetId });
    }
    c.close();
  } finally {
    proc.kill();
    await sleep(500);
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
}

/** Waits until `selector` exists, every image on the page has loaded and the page is not reading the chain anymore. */
async function waitFor(s, selector) {
  const expr = `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    if ([...document.images].some((i) => !i.complete || i.naturalWidth === 0)) return null;
    if (document.fonts.status !== "loaded") return null;
    if (!window.__scrolled) { el.scrollIntoView({ block: "center" }); window.__scrolled = true; }
    const r = el.getBoundingClientRect();
    return JSON.stringify({ x: r.x + scrollX, y: r.y + scrollY, width: r.width, height: r.height });
  })()`;
  for (let i = 0; i < 300; i++) {
    const { result } = await s("Runtime.evaluate", { expression: expr, returnByValue: true });
    if (result.value) return JSON.parse(result.value);
    await sleep(250);
  }
  throw new Error(`timed out waiting for ${selector}`);
}

// ---------------------------------------------------------------- compose

const W = 600;
const H = 600;
const CAPTION_H = 132;
// the app's own table colour (the screenshots' page background) and its cream text
const BG = "#3b2a20";
const INK = "#f8ecd4";
const BADGE = "#ffd65c";
const BADGE_TEXT = "#4a2e1e";
const FRAMES = [
  { title: "Element: encrypted · Affinity: encrypted", sub: "Even its owner can't see them" },
  { title: "Attuned! · expected 8–11 · you hit 12–13", sub: "A real battle, replayed from chain data" },
  { title: "Guessed right → Radiant", sub: "Misread element → Scarred" },
];

const esc = (t) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function caption({ title, sub }, n) {
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${CAPTION_H}">
      <circle cx="40" cy="${CAPTION_H / 2}" r="22" fill="${BADGE}" stroke="${BADGE_TEXT}" stroke-width="3"/>
      <text x="40" y="${CAPTION_H / 2 + 9}" font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="26" fill="${BADGE_TEXT}" text-anchor="middle">${n}</text>
      <text x="76" y="${CAPTION_H / 2 - 8}" font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="${title.length > 34 ? 25 : 29}" fill="${INK}">${esc(title)}</text>
      <text x="76" y="${CAPTION_H / 2 + 28}" font-family="Arial, Helvetica, sans-serif" font-size="23" fill="#dcc7a4">${esc(sub)}</text>
    </svg>`,
  );
}

/** Fits an image into w x h (contain, centred on the background colour); `trim` first cuts the page background away. */
async function fit(file, w, h, trim = false) {
  let img = sharp(join(SHOTS, file));
  if (trim) img = sharp(await img.trim({ threshold: 12 }).extend({ top: 12, bottom: 12, left: 12, right: 12, background: BG }).toBuffer());
  return img.resize(w, h, { fit: "contain", background: BG, kernel: "lanczos3" }).png().toBuffer();
}


async function compose() {
  const area = H - CAPTION_H - 24; // picture area of a frame
  const inner = W - 32;
  const f1 = await fit("f1-sealed.png", inner, area, true);
  // frame 2: the stage on top, the first lines of the battle log under it
  const stageH = Math.round(area * 0.6);
  const f2stage = await fit("f2-stage.png", inner, stageH);
  // the first rows of the log, full width (short rows since the drawn log)
  const logMeta = await sharp(join(SHOTS, "f2-log.png")).metadata();
  const logH = Math.round((logMeta.width * (area - stageH - 8)) / inner);
  const logPart = await sharp(join(SHOTS, "f2-log.png"))
    .extract({ left: 0, top: 0, width: logMeta.width, height: Math.min(logH, logMeta.height) })
    .toBuffer();
  const f2log = await sharp(logPart).resize(inner, area - stageH - 8, { fit: "contain", background: BG, position: "top", kernel: "lanczos3" }).png().toBuffer();
  // frame 3: the two cards side by side
  const half = Math.floor((inner - 12) / 2);
  const f3a = await fit("f3-radiant.png", half, area, true);
  const f3b = await fit("f3-scarred.png", half, area, true);

  const layers = [
    { input: f1, left: 16, top: 16 },
    { input: f2stage, left: W + 16, top: 16 },
    { input: f2log, left: W + 16, top: 16 + stageH + 8 },
    { input: f3a, left: 2 * W + 16, top: 16 },
    { input: f3b, left: 2 * W + 16 + half + 12, top: 16 },
  ];
  FRAMES.forEach((f, i) => layers.push({ input: caption(f, i + 1), left: i * W, top: H - CAPTION_H }));
  // thin separators between the frames
  const line = await sharp({ create: { width: 2, height: H - 40, channels: 4, background: "#5a4434" } }).png().toBuffer();
  layers.push({ input: line, left: W - 1, top: 20 }, { input: line, left: 2 * W - 1, top: 20 });
  await sharp({ create: { width: 3 * W, height: H, channels: 4, background: BG } })
    .composite(layers)
    .png({ compressionLevel: 9, palette: false })
    .toFile(resolve(args.out));
  console.log(`wrote ${resolve(args.out)} (${3 * W}x${H})`);
}

await (mode === "capture" ? capture() : compose());
