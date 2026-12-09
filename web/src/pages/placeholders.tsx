import { useParams } from "react-router";

function Placeholder({ title, line }: { title: string; line: string }) {
  return (
    <section className="page">
      <h1>{title}</h1>
      <p className="muted">{line}</p>
    </section>
  );
}

export const Nest = () => <Placeholder title="Nest" line="Your creatures and their careers will live here." />;
export const Setup = () => <Placeholder title="Setup" line="Spread your creature's points and pick its focus before a battle." />;
export const Arena = () => <Placeholder title="Arena" line="Challenge another creature; the battle is computed on encrypted data." />;
export const Watch = () => <Placeholder title="Watch" line="Replays of finished battles, from the view each side is allowed to see." />;
export const HowToPlay = () => <Placeholder title="How to play" line="The rules of Imago, step by step." />;

export function Card() {
  const { id } = useParams();
  return <Placeholder title={`Card #${id ?? ""}`} line="A creature's card: element, form and career so far." />;
}

export const NotFound = () => <Placeholder title="Not found" line="There is nothing at this address." />;
