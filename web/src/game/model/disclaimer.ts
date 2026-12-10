// The disclaimer the game shows (entry screen, village footer, How to play). Its first sentence is required word for
// word by the submission rules; the network follows.
export const DISCLAIMER = "This project is not audited, endorsed or operated by Zama. Use at your own risk. Sepolia testnet.";

/** Average advance of the line's characters at 12 px Fredoka (measured: 515 px for the whole line), with a margin. */
const CHAR_PX = 5.4;

/** How many lines the disclaimer takes at 12 px in a box `share` of the screen width (the entry screen: 92 %). */
export function disclaimerLines(screenWidth: number, share = 0.92): number {
  return Math.max(1, Math.ceil((DISCLAIMER.length * CHAR_PX) / (screenWidth * share)));
}
