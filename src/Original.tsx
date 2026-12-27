import { useText, useTranslate } from "./language";
import { frameTheme, local, type Frame } from "./orbitLayout";
import Scene from "./Scene";
import type { Theme } from "./model";

/** The selected frame as it was before any edit. */
export function Original({ origin, frame }: {
  origin: Theme;
  frame: Pick<Frame, "scene" | "theme" | "width" | "completed">;
}) {
  const txt = useText(), tr = useTranslate();
  const { scene, theme, width, completed } = frame;
  if (scene === local) return <p className="original">{tr(
    "A local page has no stored original. Discard its draft to see it unchanged.",
    "Una pagina locale non ha un originale salvato. Scarta la bozza per vederla senza modifiche.")}</p>;
  return <div className="canvas">
    <div className="stage" style={{ maxWidth: width }}>
      <div className="row caption">{txt("Original")} · {txt(scene)}</div>
      <div inert>
        <Scene orbit key={scene + completed} t={frameTheme(frame, origin, origin)} scene={scene} narrow={width === 360}
          completed={completed} dark={theme === "Dark"} inspect={false} pick={() => {}} />
      </div>
    </div>
  </div>;
}
