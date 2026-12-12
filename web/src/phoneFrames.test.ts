// Drawn frames and the lesson's ring on a phone (styles.css, setup.css). Both bugs showed only on the live site at
// 360 x 605: the build's CSS minifier writes `border-image: none` as an empty `border-image:` and drops it, and the
// lesson's glowing ring was drawn over the one line it pointed at. This reads the rules themselves.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = (name: string) => readFileSync(new URL(`./${name}`, import.meta.url), "utf8");
const styles = css("styles.css");
const setup = css("setup.css");

/** The body of the first rule written exactly as `selector {`, after `from` in the text. */
function rule(text: string, selector: string, from = 0): string {
  const i = text.indexOf(selector + " {", from);
  if (i < 0) throw new Error(`no rule for ${selector}`);
  const open = i + selector.length + 2;
  return text.slice(open, text.indexOf("}", open));
}

describe("drawn frames on a phone", () => {
  it("a card inside a panel drops its drawn frame with border-image-source (the shorthand's `none` is lost in the build)", () => {
    const body = rule(styles, ".skin .panel .card, .skin .panel .panel, .skin .card .card, .skin .panel .stage-card");
    expect(body).toMatch(/border-image-source: none;/);
    expect(body).not.toMatch(/border-image: none/);
    expect(body).toMatch(/border-width: 0;/);
    expect(body).toMatch(/padding: 0;/);
  });
});

describe("the lesson's ring on the setup board, on a phone", () => {
  const phone = setup.indexOf("@container scene (max-width: 700px) {");

  it("is drawn under the board's words, in a layer the board isolates (above its parchment)", () => {
    expect(phone).toBeGreaterThan(0);
    expect(rule(setup, ".skin .sg-board .tutorial-highlight.on::after", phone)).toMatch(/z-index: -1;/);
    expect(setup.slice(phone)).toMatch(/\n {2}\.sg-board \{ isolation: isolate;/);
  });

  it("is thinner and hugs the control: its drawn edge reaches at most a few px inside it", () => {
    const body = rule(setup, ".skin .sg-board .tutorial-highlight.on::after", phone);
    const inset = Number(/inset: -(\d+)px;/.exec(body)?.[1]);
    const width = Number(/border-image-width: (\d+)px;/.exec(body)?.[1]);
    expect(width).toBeLessThan(30);
    // the drawn width reaches (width - inset) px inside the control; the gold line ends about a third of the width
    // before that (highlight-ring.png: 90 px slice, line at 38-70 px), so it stays at the control's edge
    expect(width - inset).toBeLessThanOrEqual(6);
  });

  it("its tag lets taps through and never sits over the help button or a line of text", () => {
    expect(rule(setup, ".sg-board .tutorial-highlight.on > .tutorial-highlight-tag", phone)).toMatch(/pointer-events: none;/);
    expect(rule(setup, ".sg-read > .tutorial-highlight.on > .tutorial-highlight-tag", phone)).toMatch(/top: 50%;/);
    expect(rule(setup, ".sg-board > .tutorial-highlight.on:has(.stat-rails) > .tutorial-highlight-tag", phone)).toMatch(/top: 50%;/);
  });
});
