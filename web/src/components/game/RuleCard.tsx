// A rule in 3–4 short points on the drawn lesson card, instead of a paragraph.
import type { ReactNode } from "react";

export function RuleCard({ title, items, icon, className = "" }: { title?: ReactNode; items: ReactNode[]; icon?: ReactNode; className?: string }) {
  return (
    <aside className={`lesson-card rule-card ${className}`}>
      {title && (
        <h3>
          {icon} {title}
        </h3>
      )}
      <ul>
        {items.map((it, i) => (
          <li key={i}>{it}</li>
        ))}
      </ul>
    </aside>
  );
}
