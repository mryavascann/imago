// Vercel function: /api/reveal. POST { battleId } sends the game's `revealDice(battleId)` from the site's gas key, so a
// browser-wallet player signs no transaction for it. The game allows it only once both creatures are retired, and only
// once per battle (_lib/reveal.js).
import { handlePost } from "./_lib/reveal.js";
import { relayEntry } from "./_lib/relayDeps.js";

export const POST = relayEntry(handlePost);
