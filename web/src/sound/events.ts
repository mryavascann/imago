// Every sound event the game emits. The manifest decides which of them have a file; the rest stay silent until the
// sound author adds one (no code change).
export const EMITTED_EVENTS = [
  // music (chosen by the manifest's `scenes`)
  "music-village",
  "music-battle",
  "music-lab",
  // jingles
  "sting-hatch",
  "sting-victory",
  "sting-defeat",
  "sting-evolve",
  "sting-evolve-radiant",
  "sting-evolve-plain",
  "sting-evolve-scarred",
  "sting-verified",
  "sting-enter",
  // effects
  "ui-click",
  "ui-hover",
  "ui-open",
  "ui-close",
  "ui-back",
  "ui-toggle",
  "paper-open",
  "paper-close",
  "error",
  "token-place",
  "token-remove",
  "egg-wobble",
  "egg-crack",
  "round-start",
  "strike-first",
  "swing",
  "hit-light",
  "hit-heavy",
  "surge",
  "attuned",
  "ko",
  "heart-lose",
  "stamp",
  "score-tick",
  "check-tick",
  "tx-sent",
  "tx-confirmed",
] as const;

export type SoundEvent = (typeof EMITTED_EVENTS)[number];
