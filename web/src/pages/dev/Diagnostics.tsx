import { useState } from "react";
import { Wallet } from "ethers";
import { addressUrl, DECRYPT_RETRY, ISOLATION_FLAG, PROBE_ADDRESS, PUBLIC_DECRYPT, RELAYER_URL, RPC_URLS } from "../../config";
import { readPoolCounts, readStock, readTotals } from "../../game/chain";
import { DEPLOYMENT, DEPLOYMENT_ERROR } from "../../game/deployment";
import { useAsync } from "../../game/hooks";
import { LOG_WINDOW } from "../../game/watchData";
import { encryptValues } from "../../fhe/api";
import { fheDiagnostics } from "../../fhe/sdk";
import { useStore } from "../../lib/store";
import { describeError, now } from "../../lib/time";
import { runSampleBattle } from "../../rules/sample";
import { Sprite, useManifest } from "../../components/Sprite";
import { arenaUrl, type Action, type CreatureRef, type Element, type Look } from "../../art/manifest";

type EncryptRun = { ms: number; handles: number; proofBytes: number; user: string; at: string } | { error: string };

/** Encrypt-only self test: four euint8 for the Probe address, bound to a throwaway random user address. */
export async function encryptSelfTest(): Promise<EncryptRun> {
  const user = Wallet.createRandom().address as `0x${string}`;
  const t = now();
  try {
    const res = await encryptValues({
      values: [1, 2, 3, 0].map((v) => ({ type: "euint8" as const, value: v })),
      contractAddress: PROBE_ADDRESS,
      userAddress: user,
    });
    return { ms: Math.round(now() - t), handles: res.handles.length, proofBytes: (res.inputProof.length - 2) / 2, user, at: new Date().toISOString() };
  } catch (err) {
    return { error: describeError(err) };
  }
}

export function Diagnostics() {
  const d = useStore(fheDiagnostics);
  const [runs, setRuns] = useState<EncryptRun[]>([]);
  const [busy, setBusy] = useState(false);
  const rules = (() => {
    try {
      return runSampleBattle();
    } catch (err) {
      return { error: describeError(err) };
    }
  })();

  return (
    <section className="page">
      <h1>Diagnostics</h1>
      <table className="kv">
        <tbody>
          <tr><th>Isolation headers (VITE_ISOLATION)</th><td>{ISOLATION_FLAG}</td></tr>
          <tr><th>crossOriginIsolated</th><td data-testid="coi">{String(d.crossOriginIsolated)}</td></tr>
          <tr><th>SharedArrayBuffer</th><td>{String(d.sharedArrayBuffer)}</td></tr>
          <tr><th>Thread mode</th><td data-testid="threads">{d.threadMode} ({d.hardwareConcurrency} logical cores){d.tfheThreads !== undefined && ` · TFHE pool: ${d.tfheThreads ? `${d.tfheThreads} threads` : "single thread"}`}</td></tr>
          <tr><th>SDK</th><td data-testid="sdk-status">{d.status}{d.loadMs !== undefined && ` · modules ${d.loadMs} ms`}{d.keyFetchMs !== undefined && ` · FHE key ${d.keyFetchMs} ms`}</td></tr>
          <tr><th>RPC</th><td className="mono">{d.rpcUrl ?? "…"}</td></tr>
          {d.error && <tr><th>SDK error</th><td className="error-text">{d.error}</td></tr>}
        </tbody>
      </table>

      <GameDiagnostics />

      <h2>Encryption self-test</h2>
      <p className="muted">Encrypts four euint8 values for the Probe contract, bound to a throwaway random address. No transaction, no wallet.</p>
      <button
        disabled={busy}
        data-testid="encrypt-test"
        onClick={async () => {
          setBusy(true);
          const r = await encryptSelfTest();
          setRuns((x) => [...x, r]);
          setBusy(false);
        }}
      >
        {busy ? "Encrypting…" : "Encrypt 4 values"}
      </button>
      <ol data-testid="encrypt-runs">
        {runs.map((r, i) => (
          <li key={i}>
            {"error" in r ? <span className="error-text">{r.error}</span> : `${r.ms} ms · ${r.handles} handles · proof ${r.proofBytes} bytes`}
          </li>
        ))}
      </ol>

      <h2>Rules engine</h2>
      <pre data-testid="rules">{JSON.stringify("error" in rules ? rules : { winner: rules.winner, relation: rules.relation, hpLeft: rules.hpLeft, koRound: rules.koRound }, null, 2)}</pre>

      <ArtPreview />

      <h2>SDK log</h2>
      <pre className="log">{d.logs.join("\n") || "(empty)"}</pre>
    </section>
  );
}

function Addr({ a }: { a?: string }) {
  if (!a) return <>—</>;
  return (
    <a href={addressUrl(a)} target="_blank" rel="noreferrer" className="mono">
      {a}
    </a>
  );
}

/** The deployment this build plays, its pool and stock, and the app's request settings. */
function GameDiagnostics() {
  const counts = useAsync(() => Promise.all([readPoolCounts(), readStock(), readTotals()]), []);
  const [pool, stock, totals] = counts.data ?? [];
  return (
    <>
      <h2>Game deployment</h2>
      {DEPLOYMENT_ERROR && <p className="error-text">{DEPLOYMENT_ERROR}</p>}
      <table className="kv" data-testid="deployment">
        <tbody>
          <tr><th>Game</th><td><Addr a={DEPLOYMENT.game} /></td></tr>
          <tr><th>BattleLib</th><td><Addr a={DEPLOYMENT.battleLib} /></td></tr>
          <tr><th>CareerLib</th><td><Addr a={DEPLOYMENT.careerLib} /></td></tr>
          <tr><th>ExitLib</th><td><Addr a={DEPLOYMENT.exitLib} /></td></tr>
          <tr><th>Deploy block</th><td>{DEPLOYMENT.deployBlock}</td></tr>
          <tr><th>Deployed at / commit</th><td className="mono">{DEPLOYMENT.deployedAt ?? "—"} · {DEPLOYMENT.commit?.slice(0, 10) ?? "—"}</td></tr>
          {pool && stock && totals ? (
            <>
              <tr><th>Pool (unevolved / evolved)</th><td data-testid="pool">{pool.unevolved} / {pool.evolved} ({pool.players} players, {pool.seeds} seeds)</td></tr>
              <tr><th>First-game stock (stockCount)</th><td data-testid="stock">{stock.count}{stock.ids.length > 0 ? " · ids " + stock.ids.join(", ") : ""}</td></tr>
              <tr><th>Totals</th><td>{totals.creatures} creatures · {totals.battles} battles · {totals.seeds} seeds · {totals.radiant} Radiant</td></tr>
            </>
          ) : (
            <tr><th>Pool and stock</th><td>{counts.error ? <span className="error-text">{describeError(counts.error)}</span> : "Reading from Sepolia…"}</td></tr>
          )}
        </tbody>
      </table>
      <h2>Request settings</h2>
      <table className="kv" data-testid="settings">
        <tbody>
          <tr><th>Public decryption</th><td>at most {PUBLIC_DECRYPT.maxHandles} handles per request · {PUBLIC_DECRYPT.requestTimeoutMs / 1000} s timeout per request</td></tr>
          <tr><th>Decryption retries</th><td>every {DECRYPT_RETRY.fastIntervalMs / 1000} s for {DECRYPT_RETRY.fastPhaseMs / 1000} s, then every {DECRYPT_RETRY.slowIntervalMs / 1000} s · give up after {DECRYPT_RETRY.timeoutMs / 1000} s</td></tr>
          <tr><th>Log scan window</th><td>{LOG_WINDOW.initial.toLocaleString("en-US")} blocks, shrinking to {LOG_WINDOW.min} when an RPC refuses the range</td></tr>
          <tr><th>Relayer</th><td className="mono">{RELAYER_URL}</td></tr>
          <tr><th>RPCs</th><td className="mono">{RPC_URLS.join(", ")}</td></tr>
        </tbody>
      </table>
    </>
  );
}

const REFS: CreatureRef[] = [
  { kind: "hatchling" },
  ...([0, 1, 2, 3] as Element[]).flatMap((element) => (["attack", "endurance"] as const).map((path) => ({ kind: "creature" as const, element, path }))),
];

function ArtPreview() {
  const { manifest, error } = useManifest();
  const [look, setLook] = useState<Look>("plain");
  const [action, setAction] = useState<Action>("idle");
  const [replay, setReplay] = useState(0);
  if (error) return <p className="error-text">Art manifest: {error}</p>;
  if (!manifest) return null;
  return (
    <>
      <h2>Art (from assets/manifest.json)</h2>
      <div className="row">
        {(["plain", "radiant", "scarred"] as Look[]).map((l) => (
          <button key={l} className={l === look ? "on" : ""} onClick={() => setLook(l)}>{l}</button>
        ))}
        {(["idle", "attack", "hit"] as Action[]).map((a) => (
          <button key={a} className={a === action ? "on" : ""} onClick={() => { setAction(a); setReplay((n) => n + 1); }}>{a}</button>
        ))}
      </div>
      <div className="sprites">
        {REFS.map((ref, i) => (
          <Sprite key={`${i}-${replay}`} creature={ref} look={look} action={action} size={128} />
        ))}
      </div>
      <div className="sprites">
        {([0, 1, 2, 3] as Element[]).map((e) => (
          <img key={e} src={arenaUrl(manifest, e)} width={240} height={135} alt={manifest.arenas[String(e)]?.displayName} />
        ))}
      </div>
    </>
  );
}
