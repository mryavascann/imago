// Where the CRIT! sticker goes: right of the damage number, after the number's real width, so the two never overlap
// whatever the value ("7", "12", "20–21"). When both do not fit before the stage's edge, they move left together.
// CSS lengths, because the number has a smallest size in px while everything else on the stage is in cqw.

/** Widths of the number font (Lilita One) in em, measured; other characters count as the widest digit. */
const EM: Record<string, number> = { "0": 0.64, "1": 0.41, "2": 0.53, "3": 0.53, "4": 0.6, "5": 0.53, "6": 0.58, "7": 0.5, "8": 0.57, "9": 0.57, "–": 0.47 };

/** Half the width of a damage label in em, its outline included. */
export const numberHalfEm = (label: string): number => [...label].reduce((w, c) => w + (EM[c] ?? 0.64), 0.1) / 2;

/** `cx` the number's centre and `sticker` the sticker's width in cqw, `font` the number's CSS font size. */
export function critPlace({ label, cx, font, sticker }: { label: string; cx: number; font: string; sticker: number }): { number: string; sticker: string } {
  // the gap covers the two tilts (the number -7deg, the sticker 7deg)
  const tilt = Math.round(sticker * 0.04 * 1000) / 1000;
  const reach = `(${Math.round((numberHalfEm(label) + 0.1) * 1000) / 1000} * ${font} + ${tilt}cqw)`;
  const number = `min(${cx}cqw, calc(${Math.round((99 - sticker) * 1000) / 1000}cqw - ${reach}))`;
  return { number, sticker: `calc(${number} + ${reach})` };
}
