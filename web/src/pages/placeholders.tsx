// Screens that arrive later: Watch (wallet-less replays). How to play lives in pages/HowToPlay.tsx.
function Placeholder({ title, line }: { title: string; line: string }) {
  return (
    <section className="page">
      <h1>{title}</h1>
      <p className="muted">{line}</p>
    </section>
  );
}

export const Watch = () => <Placeholder title="Watch" line="Replays of finished battles, from the view each side is allowed to see." />;
export const NotFound = () => <Placeholder title="Not found" line="There is nothing at this address." />;
