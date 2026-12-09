// Simple screens. Watch lives in pages/Watch.tsx, How to play in pages/HowToPlay.tsx.
function Placeholder({ title, line }: { title: string; line: string }) {
  return (
    <section className="page">
      <h1>{title}</h1>
      <p className="muted">{line}</p>
    </section>
  );
}

export const NotFound = () => <Placeholder title="Not found" line="There is nothing at this address." />;
