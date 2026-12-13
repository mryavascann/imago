// The disclaimer the game shows (entry screen, village footer, How to play). Its first sentence is required word for
// word by the submission rules; the network follows. Above it, on the entry screen and the village, the program line:
// the program the game is built for, in small capitals (components/game/ProgramLine.tsx).
export const DISCLAIMER = "This project is not audited, endorsed or operated by Zama. Use at your own risk. Sepolia testnet.";

/** The public repository, linked right after the disclaimer (" · Code on GitHub", in a new tab) wherever it is shown. */
export const REPO_URL = "https://github.com/mryavascann/imago";
export const REPO_LINK = "Code on GitHub";

/** The 2-minute demo video: on the entry screen, beside "Watch a verified career" (in a new tab). */
export const DEMO_URL = "https://youtu.be/6To6px8eSLE";
export const DEMO_LINK = "Watch the 2-min demo";

/** The program line's parts, shown joined by " · "; a narrow screen breaks it only between parts. */
export const PROGRAM_PARTS = ["Zama Developer Program", "Season 5", "Confidential Gaming", "Built on Zama FHEVM"] as const;

/** Average advance of the line's characters at 12 px Fredoka (measured: 515 px for the whole line), with a margin. */
const CHAR_PX = 5.4;

/** How many lines the disclaimer and its link take at 12 px in a box `share` of the screen width (the entry screen: 92 %). */
export function disclaimerLines(screenWidth: number, share = 0.92): number {
  return Math.max(1, Math.ceil(((DISCLAIMER.length + 3 + REPO_LINK.length) * CHAR_PX) / (screenWidth * share)));
}

/** Average advance of the program line's capitals (10 px Fredoka, upper case, 0.08em apart), with a margin. */
const CAP_PX = 7.4;

/** How many lines the program line takes in a box `share` of the screen width, breaking only between its parts. */
export function programLines(screenWidth: number, share = 0.92): number {
  const room = screenWidth * share;
  const sep = 3; // " · "
  let lines = 1;
  let used = 0;
  for (const part of PROGRAM_PARTS) {
    const w = part.length * CAP_PX;
    if (used === 0) used = w;
    else if (used + (sep + part.length) * CAP_PX <= room) used += (sep + part.length) * CAP_PX;
    else {
      lines++;
      used = w;
    }
  }
  return lines;
}
