// DEV ONLY (imported from main.tsx under `import.meta.env.DEV`, so a production build drops it): announces two
// EIP-1193 providers, "Dev wallet 6" and "Dev wallet 7", through EIP-6963. Every request goes to the dev server's
// middleware (devWallet.server.ts), which signs with a Sepolia-only test key that stays on the server.
type Listener = (...args: unknown[]) => void;

const ENDPOINT = "/__dev-wallet/rpc";
const ICON =
  "data:image/svg+xml;base64," +
  btoa('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#4a2e1e"/><text x="16" y="22" font-size="15" text-anchor="middle" fill="#ffd65c" font-family="sans-serif">DW</text></svg>');

function makeProvider(slot: number) {
  const listeners = new Map<string, Set<Listener>>();
  let seq = 0;
  return {
    isDevWallet: true,
    async request({ method, params }: { method: string; params?: unknown[] }): Promise<unknown> {
      const res = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: ++seq, slot, method, params: params ?? [] }),
      });
      const body = (await res.json()) as { result?: unknown; error?: { code: number; message: string } };
      if (body.error) throw Object.assign(new Error(body.error.message), { code: body.error.code });
      return body.result;
    },
    on(event: string, fn: Listener) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(fn);
    },
    removeListener(event: string, fn: Listener) {
      listeners.get(event)?.delete(fn);
    },
  };
}

export function installDevWallet() {
  const wallets = [6, 7, 8, 9].map((slot) => ({
    info: { uuid: `imago.devwallet.${slot}`, name: `Dev wallet ${slot}`, icon: ICON, rdns: `imago.devwallet.${slot}` },
    provider: makeProvider(slot),
  }));
  const announce = () => {
    for (const detail of wallets) window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: Object.freeze(detail) }));
  };
  window.addEventListener("eip6963:requestProvider", announce);
  announce();
}
