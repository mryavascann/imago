// Vercel function: /api/publish. POST { career, creatureIds, battleIds, cleartexts, proof } sends the game's
// `publish(creatureIds, battleIds, cleartexts, proof)` from the site's gas key, so a browser-wallet player signs no
// transaction for it. Only for ids of one retired career that the chain does not show published yet (_lib/publish.js).
import { handlePost } from "./_lib/publish.js";
import { relayEntry } from "./_lib/relayDeps.js";

export const POST = relayEntry(handlePost);
