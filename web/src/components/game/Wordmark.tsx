// The game's name as a drawing (ui.json `logo-imago`: cream letters, a vine on the I, a cracked egg for the o; the
// plain `logo-imago-small` for the header band). It is sized by its height in em, so it follows the font size of
// the place it stands in; the lettering in the display font stands in when the drawing is missing.
import { uiUrl, useUi } from "../../art/ui";

export function Wordmark({ small = false }: { small?: boolean }) {
  const ui = useUi();
  // not known yet: hold the place, so the lettering does not flash before the drawing
  if (!ui) return <span className="wordmark-wait">Imago</span>;
  const src = uiUrl(ui, small ? "logo-imago-small" : "logo-imago") ?? uiUrl(ui, small ? "logo-imago" : "logo-imago-small");
  if (!src) return <>Imago</>;
  return <img className={small ? "wordmark wordmark-small" : "wordmark"} src={src} alt="Imago" draggable={false} />;
}
