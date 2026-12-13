import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, Navigate, RouterProvider } from "react-router";
import { Layout } from "./components/Layout";
import { preloadFhe } from "./fhe/sdk";
import { startDiscovery } from "./wallet/wallet";
import { installGuest } from "./wallet/guest";
import { NotFound } from "./pages/placeholders";
import { Hall } from "./pages/Hall";
import { Village } from "./pages/game/Village";
import { Lab } from "./pages/game/Lab";
import { HowToPlay } from "./pages/HowToPlay";
import { Notes } from "./pages/Notes";
import { DevArena } from "./pages/dev/DevArena";
import { DevTutorial } from "./pages/dev/DevTutorial";
import { DeploymentGate } from "./components/game/bits";
import { Nest } from "./pages/game/Nest";
import { Setup } from "./pages/game/Setup";
import { Arena } from "./pages/game/Arena";
import { Card } from "./pages/game/Card";
import { Ranked } from "./pages/Ranked";
import { SEASON } from "./game/season/config";
import { Pipeline } from "./pages/dev/Pipeline";
import { Diagnostics } from "./pages/dev/Diagnostics";
import { ArtGallery } from "./pages/dev/ArtGallery";
// Self-hosted fonts (SIL OFL 1.1; notices in public/licenses/): Lilita One for display text, Fredoka for small text.
import "@fontsource/lilita-one/latin.css";
import "@fontsource/fredoka/latin-400.css";
import "@fontsource/fredoka/latin-500.css";
import "@fontsource/fredoka/latin-600.css";
import "./styles.css";
import "./shell.css";
import "./setup.css";
import "./parchment.css";
import "./evolve.css";
import "./entry.css";
import "./howItWorks.css";

const router = createBrowserRouter([
  {
    element: <Layout />,
    children: [
      { path: "/", element: <DeploymentGate><Village /></DeploymentGate> },
      { path: "/nest", element: <DeploymentGate><Nest /></DeploymentGate> },
      { path: "/lab", element: <DeploymentGate><Lab /></DeploymentGate> },
      { path: "/lab/:id", element: <DeploymentGate><Lab /></DeploymentGate> },
      { path: "/hall", element: <DeploymentGate><Hall /></DeploymentGate> },
      { path: "/setup/:id", element: <DeploymentGate><Setup /></DeploymentGate> },
      { path: "/arena/:battleId", element: <DeploymentGate><Arena /></DeploymentGate> },
      { path: "/card/:id", element: <DeploymentGate><Card /></DeploymentGate> },
      { path: "/setup", element: <Navigate to="/" replace /> },
      { path: "/arena", element: <Navigate to="/arena/pending" replace /> },
      { path: "/watch", element: <DeploymentGate><Hall /></DeploymentGate> },
      { path: "/how-to-play", element: <HowToPlay /> },
      // the ranked season exists only when a season vault is configured (deployments/sepolia.json)
      ...(SEASON ? [{ path: "/ranked", element: <DeploymentGate><Ranked /></DeploymentGate> }] : []),
      { path: "/notes", element: <DeploymentGate><Notes /></DeploymentGate> },
      { path: "/dev/pipeline", element: <Pipeline /> },
      { path: "/dev/diagnostics", element: <Diagnostics /> },
      // engine-only playgrounds (no chain): the Arena playback and the first-game tutorial
      { path: "/dev/arena", element: <DevArena /> },
      { path: "/dev/tutorial", element: <DevTutorial /> },
      ...(import.meta.env.DEV ? [{ path: "/dev/art", element: <ArtGallery /> }] : []),
      { path: "*", element: <NotFound /> },
    ],
  },
]);

// DEV ONLY: the test wallet of the dev server (devWallet.server.ts). A production build drops this branch entirely.
if (import.meta.env.DEV) void import("./wallet/devWallet").then((m) => m.installDevWallet());
startDiscovery();
installGuest();

// A new deploy replaces the hashed chunks: a page loaded before it would fail on a chunk that is gone. Load the new
// page once instead (at most once a minute, so a chunk that is really missing cannot loop).
window.addEventListener("vite:preloadError", (e) => {
  const KEY = "imago:chunk-reload";
  const last = Number(sessionStorage.getItem(KEY) ?? 0);
  if (Date.now() - last < 60_000) return;
  sessionStorage.setItem(KEY, String(Date.now()));
  e.preventDefault();
  window.location.reload();
});

// The running text's two weights are asked for at once (the page's first paint would only ask once text needs them), so
// a slow or held font download shows the fallback for as short a time as possible (styles.css "Fredoka Fallback").
for (const w of [400, 600]) void document.fonts?.load(`${w} 1em Fredoka`).catch(() => undefined);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);

// Start loading the FHE SDK right after first paint, so intro screens hide the download and key fetch. The Watch
// page reads chain data only and never needs it (the game screens start it themselves when opened later).
if (!window.location.pathname.startsWith("/watch")) requestAnimationFrame(() => setTimeout(preloadFhe, 0));
