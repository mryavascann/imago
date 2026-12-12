// The program line, small capitals right above the disclaimer (entry screen, village): the program the game is built
// for. Its parts break only between each other on a narrow screen (game/model/disclaimer.ts programLines).
import { Fragment } from "react";
import { PROGRAM_PARTS } from "../../game/model/disclaimer";

export function ProgramLine({ className = "" }: { className?: string }) {
  return (
    <span className={`program-line ${className}`} data-testid="program-line">
      {PROGRAM_PARTS.map((p, i) => (
        <Fragment key={p}>
          {/* the dot stays with the part before it; a line may break only after it */}
          {i > 0 && " · "}
          <span className="program-part">{p}</span>
        </Fragment>
      ))}
    </span>
  );
}
