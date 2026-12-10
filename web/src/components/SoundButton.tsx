// The header's sound control: one drawn button turns the sound on or off. Turning it on also opens a small panel with
// the music switch and the two levels (music, effects); a tap outside or Escape closes it. The settings live in
// localStorage (sound/settings.ts) and do not depend on the reduced-motion setting.
import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { uiUrl, useUi } from "../art/ui";
import { useStore } from "../lib/store";
import { playSound, setSoundSettings, soundSettings } from "../sound";
import { DrawnIcon } from "./game/drawn";

export function SoundButton() {
  const s = useStore(soundSettings);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) {
        setOpen(false);
        playSound("ui-close");
      }
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      playSound("ui-close");
      (ref.current?.querySelector(".sound-btn") as HTMLButtonElement | null)?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", key);
    };
  }, [open]);

  const toggle = () => {
    const on = !s.on;
    setSoundSettings({ on });
    setOpen(on);
    if (on) playSound("ui-toggle");
  };
  const label = s.on ? "Sound: on. Turn the sound off" : "Sound: off. Turn the sound on";
  return (
    <div className="sound" ref={ref}>
      <button
        type="button"
        className={`icon-btn hud-btn sound-btn ${s.on ? "" : "off"}`}
        onClick={toggle}
        title={label}
        aria-label={label}
        aria-pressed={s.on}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
      >
        <DrawnIcon name={s.on ? "icon-sound-on" : "icon-sound-off"} />
        <span className="sound-glyph" aria-hidden="true">
          {s.on ? "♪" : "×"}
        </span>
      </button>
      {open && (
        <div className="menu panel slim pop-in sound-menu" id={panelId} role="group" aria-label="Sound levels">
          <div className="sound-row">
            <button
              type="button"
              className={`icon-btn sound-music ${s.music ? "" : "off"}`}
              onClick={() => {
                setSoundSettings({ music: !s.music });
                playSound("ui-toggle");
              }}
              aria-pressed={s.music}
              aria-label={s.music ? "Music: on. Turn the music off" : "Music: off. Turn the music on"}
              title={s.music ? "Music on" : "Music off"}
            >
              <DrawnIcon name={s.music ? "icon-music-on" : "icon-music-off"} />
            </button>
            <Level label="Music" value={s.musicLevel} disabled={!s.music} onChange={(v) => setSoundSettings({ musicLevel: v })} />
          </div>
          <div className="sound-row">
            <span className="sound-row-gap" aria-hidden="true" />
            <Level label="Effects" value={s.effectsLevel} onChange={(v) => setSoundSettings({ effectsLevel: v })} onCommit={() => playSound("ui-click")} />
          </div>
        </div>
      )}
    </div>
  );
}

/** One level: a range input dressed in the drawn slider (track and knob from ui.json when drawn). */
function Level({ label, value, disabled, onChange, onCommit }: { label: string; value: number; disabled?: boolean; onChange: (v: number) => void; onCommit?: () => void }) {
  const ui = useUi();
  const track = uiUrl(ui, "slider-track");
  const knob = uiUrl(ui, "slider-knob");
  const style = { "--fill": `${Math.round(value * 100)}%`, ...(track ? { "--track": `url("${track}")` } : {}), ...(knob ? { "--knob": `url("${knob}")` } : {}) } as CSSProperties;
  return (
    <label className={`sound-level ${track && knob ? "drawn" : ""}`}>
      <span className="sound-level-name">{label}</span>
      <input
        type="range"
        min={0}
        max={100}
        step={5}
        value={Math.round(value * 100)}
        disabled={disabled}
        style={style}
        aria-valuetext={`${Math.round(value * 100)} %`}
        onChange={(e) => onChange(Number(e.target.value) / 100)}
        onPointerUp={onCommit}
        onKeyUp={(e) => {
          if (onCommit && e.key.startsWith("Arrow")) onCommit();
        }}
      />
    </label>
  );
}
