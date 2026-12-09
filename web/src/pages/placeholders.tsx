// Screens that arrive in M2: Watch (wallet-less replays) and How to play.
function Placeholder({ title, line }: { title: string; line: string }) {
  return (
    <section className="page">
      <h1>{title}</h1>
      <p className="muted">{line}</p>
    </section>
  );
}

export const Watch = () => <Placeholder title="Watch" line="Replays of finished battles, from the view each side is allowed to see." />;
export const HowToPlay = () => <Placeholder title="How to play" line="The rules of Imago, step by step." />;
export const NotFound = () => <Placeholder title="Not found" line="There is nothing at this address." />;
