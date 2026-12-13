// Player and creature names, kept by the site (/api/names, api/names.js), never on chain. Reads go out in batches (the
// screens ask name by name; one request carries what was asked within a few milliseconds) and are kept for a short
// while. A change is an EIP-712 signature of the wallet (no transaction): a guest signs silently, a browser wallet
// opens its signature window. When the site has no store ("names unavailable") the screens show addresses as before
// and hide the naming controls. The rules are api/_lib/nameRules.js, the very file the function checks with.
import { useEffect, useMemo } from "react";
import { createStore, useStore } from "../lib/store";
import { describeError } from "../lib/time";
import { checkName, nameTarget, nameTypedData, type NameKind } from "../../../api/_lib/nameRules.js";

export { checkName, NAME_MAX, NAME_MIN } from "../../../api/_lib/nameRules.js";
export type { NameKind } from "../../../api/_lib/nameRules.js";

export const NAMES_URL = "/api/names";
/** How long a read name is trusted before it is asked again. */
export const NAME_TTL_MS = 30_000;
/** Most of each kind in one request (the function's own cap is 60). */
const BATCH = 50;
/** Asks made within this long go out together. */
const GATHER_MS = 25;

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
type Entry = { name: string | null; at: number };

/** "unknown" until the first answer; "off" when the site keeps no names (then nothing more is asked). */
export type NamesState = { status: "unknown" | "on" | "off"; version: number };
export const namesStore = createStore<NamesState>({ status: "unknown", version: 0 });

const players = new Map<string, Entry>();
const creatures = new Map<number, Entry>();
const wantP = new Set<string>();
const wantC = new Set<number>();
let timer: ReturnType<typeof setTimeout> | null = null;
let fetchFn: Fetch = (u, init) => fetch(u, init);
let clock = () => Date.now();
/** The server's clock minus this browser's (ms): a change is signed with the server's time. */
let offset = 0;
/** The issued-at time of the last change signed here (seconds). */
let lastIssued = 0;

const bump = (status?: NamesState["status"]) => namesStore.set((s) => ({ status: status ?? s.status, version: s.version + 1 }));

/** Tests: another fetch and clock, and everything forgotten. */
export function resetNames(o: { fetch?: Fetch; now?: () => number } = {}) {
  players.clear();
  creatures.clear();
  wantP.clear();
  wantC.clear();
  if (timer) clearTimeout(timer);
  timer = null;
  fetchFn = o.fetch ?? ((u, init) => fetch(u, init));
  clock = o.now ?? (() => Date.now());
  offset = 0;
  lastIssued = 0;
  namesStore.set({ status: "unknown", version: 0 });
}

type ReadAnswer = { ok?: boolean; reason?: string; now?: number; players?: Record<string, string>; creatures?: Record<string, string> };

async function getJson(query: string, fresh = false): Promise<ReadAnswer | null> {
  try {
    const res = await fetchFn(`${NAMES_URL}${query}`, fresh ? { cache: "no-store" } : undefined);
    const body = (await res.json()) as ReadAnswer;
    if (typeof body?.now === "number") offset = body.now * 1000 - clock();
    if (body?.ok === false && body.reason === "names unavailable") bump("off");
    else if (body?.ok === true && namesStore.get().status !== "on") bump("on");
    return body;
  } catch {
    return null;
  }
}

async function flush() {
  timer = null;
  if (namesStore.get().status === "off") return;
  const ps = [...wantP];
  const cs = [...wantC];
  wantP.clear();
  wantC.clear();
  const rounds = Math.max(Math.ceil(ps.length / BATCH), Math.ceil(cs.length / BATCH));
  await Promise.all(
    Array.from({ length: rounds }, async (_, i) => {
      const p = ps.slice(i * BATCH, (i + 1) * BATCH);
      const c = cs.slice(i * BATCH, (i + 1) * BATCH);
      const q = new URLSearchParams();
      if (p.length) q.set("players", p.join(","));
      if (c.length) q.set("creatures", c.join(","));
      const body = await getJson(`?${q.toString().replace(/%2C/g, ",")}`);
      const at = clock();
      // a failed read keeps what was known and is asked again after the TTL
      const ok = body?.ok === true;
      for (const a of p) players.set(a, { name: ok ? (body.players?.[a] ?? null) : (players.get(a)?.name ?? null), at });
      for (const id of c) creatures.set(id, { name: ok ? (body.creatures?.[String(id)] ?? null) : (creatures.get(id)?.name ?? null), at });
    }),
  );
  bump();
}

const stale = (e: Entry | undefined) => !e || clock() - e.at > NAME_TTL_MS;

/** Asks for these names (only those not known or kept too long); the answer comes through namesStore. */
export function wantNames(ps: readonly string[], cs: readonly number[]) {
  if (namesStore.get().status === "off") return;
  let any = false;
  for (const a of ps) {
    const k = a.toLowerCase();
    if (/^0x[0-9a-f]{40}$/.test(k) && stale(players.get(k)) && !wantP.has(k)) {
      wantP.add(k);
      any = true;
    }
  }
  for (const id of cs)
    if (Number.isSafeInteger(id) && id > 0 && stale(creatures.get(id)) && !wantC.has(id)) {
      wantC.add(id);
      any = true;
    }
  if (any && !timer) timer = setTimeout(() => void flush(), GATHER_MS);
}

export const playerNameOf = (address: string | null | undefined): string | null => (address ? (players.get(address.toLowerCase())?.name ?? null) : null);
export const creatureNameOf = (id: number | null | undefined): string | null => (id ? (creatures.get(id)?.name ?? null) : null);

/** A player's name (null: none, not known yet, or names off). */
export function usePlayerName(address: string | null | undefined): string | null {
  return usePlayerNames(address ? [address] : [])[0] ?? null;
}

/** The names of these players, in their order. */
export function usePlayerNames(addresses: readonly string[]): (string | null)[] {
  const { version } = useStore(namesStore);
  const key = addresses.map((a) => a.toLowerCase()).join(",");
  useEffect(() => {
    if (key) wantNames(key.split(","), []);
  }, [key]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => addresses.map(playerNameOf), [key, version]);
}

/** A creature's name (null: none, not known yet, or names off). */
export function useCreatureName(id: number | null | undefined): string | null {
  const { version } = useStore(namesStore);
  useEffect(() => {
    if (id) wantNames([], [id]);
  }, [id]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => creatureNameOf(id), [id, version]);
}

/** Whether the site keeps names (asks once). "unknown" while the first answer is on its way. */
export function useNamesStatus(): NamesState["status"] {
  const { status } = useStore(namesStore);
  useEffect(() => {
    if (namesStore.get().status === "unknown") void checkNames();
  }, []);
  return status;
}

let checking: Promise<void> | null = null;
/** One read of the clock alone: it says whether names are on. */
export function checkNames(): Promise<void> {
  return (checking ??= getJson("", true).then(() => {
    checking = null;
  }));
}

/** The pencil that opens the name editor: its tooltip and accessible name, by what a press does. */
export function pencilLabel(kind: NameKind, named: boolean): string {
  if (kind === "creature") return named ? "Rename" : "Give it a name";
  return named ? "Change your name" : "Set your name";
}

// ---- a change ---------------------------------------------------------------------------------------------------------

type Signer = { ethereum: { request(a: { method: string; params?: unknown[] }): Promise<unknown> }; account: string };
export type ChangeResult = { ok: true; name: string } | { ok: false; reason: string };

/**
 * Sets (or with "" clears) a player's or a creature's name: the rules first, then the wallet's signature of the
 * change (the server's clock), then /api/names. On success the screens show the new name at once.
 */
export async function changeName(w: Signer, kind: NameKind, target: string | number, name: string): Promise<ChangeResult> {
  const rule = checkName(name);
  if (!rule.ok) return { ok: false, reason: rule.reason };
  const t = nameTarget(kind, target);
  if (!t) return { ok: false, reason: "Nothing to name." };
  // the server's clock (and whether names are on) right before signing
  const clockAnswer = await getJson("", true);
  if (!clockAnswer) return { ok: false, reason: "The site could not be reached. Try again." };
  if (clockAnswer.ok !== true) return { ok: false, reason: "Names are not available on this site right now." };
  // a second change within the same second still carries a later time (the function refuses a time used before)
  const issuedAt = Math.max(Math.floor((clock() + offset) / 1000), lastIssued + 1);
  lastIssued = issuedAt;
  const typed = nameTypedData({ kind, target: t, name, issuedAt });
  let signature: string;
  try {
    signature = String(await w.ethereum.request({ method: "eth_signTypedData_v4", params: [w.account, JSON.stringify(typed)] }));
  } catch (err) {
    const code = (err as { code?: number }).code;
    return { ok: false, reason: code === 4001 ? "Signature rejected in the wallet." : `The wallet did not sign: ${describeError(err).slice(0, 160)}` };
  }
  let body: { ok?: boolean; reason?: string; name?: string };
  try {
    const res = await fetchFn(NAMES_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...typed.message, signature }) });
    body = (await res.json()) as typeof body;
  } catch {
    return { ok: false, reason: "The site could not be reached. Try again." };
  }
  if (body?.ok !== true) return { ok: false, reason: sentence(typeof body?.reason === "string" ? body.reason : "failed, try again") };
  const at = clock();
  if (kind === "player") players.set(t, { name: name || null, at });
  else creatures.set(Number(t), { name: name || null, at });
  bump("on");
  return { ok: true, name };
}

/** The function's short reason as a sentence ("name taken" → "Name taken."). */
const sentence = (s: string) => `${s.charAt(0).toUpperCase()}${s.slice(1)}${/[.!?]$/.test(s) ? "" : "."}`;
