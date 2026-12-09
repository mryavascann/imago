import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router";
import { Layout } from "./components/Layout";
import { preloadFhe } from "./fhe/sdk";
import { startDiscovery } from "./wallet/wallet";
import { Arena, Card, HowToPlay, Nest, NotFound, Setup, Watch } from "./pages/placeholders";
import { Pipeline } from "./pages/dev/Pipeline";
import { Diagnostics } from "./pages/dev/Diagnostics";
import { ArtGallery } from "./pages/dev/ArtGallery";
import "./styles.css";

const router = createBrowserRouter([
  {
    element: <Layout />,
    children: [
      { path: "/", element: <Nest /> },
      { path: "/setup", element: <Setup /> },
      { path: "/arena", element: <Arena /> },
      { path: "/card/:id", element: <Card /> },
      { path: "/watch", element: <Watch /> },
      { path: "/how-to-play", element: <HowToPlay /> },
      { path: "/dev/pipeline", element: <Pipeline /> },
      { path: "/dev/diagnostics", element: <Diagnostics /> },
      ...(import.meta.env.DEV ? [{ path: "/dev/art", element: <ArtGallery /> }] : []),
      { path: "*", element: <NotFound /> },
    ],
  },
]);

startDiscovery();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);

// Start loading the FHE SDK right after first paint, so intro screens hide the download and key fetch.
requestAnimationFrame(() => setTimeout(preloadFhe, 0));
