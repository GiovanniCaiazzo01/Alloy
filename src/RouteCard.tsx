import type { CSSProperties } from "react";
import { brand, color, type Theme } from "./model";
import { parts, type Variant } from "./samples";
import styles from "./Components.module.css";

type Translate = (english: string, italian: string) => string;

/** A sample product component. Alloy's appearance never changes its colors. */
export function RouteCard({ t, variant, dark, act, tr }: {
  t: Theme; variant: Variant; dark: boolean; tr: Translate;
  /** Makes the filled button work. The library shows it as a picture. */
  act?: () => void;
}) {
  const [fill, text, mark, line] = parts.map(part => color(t, part.role) ?? part.fallback);
  const number = (value: number, unit: string) => value.toLocaleString(tr("en", "it")) + " " + unit;
  const compact = variant === "Compact", closed = variant === "Closed";
  return (
    <article className={styles.card} data-dark={dark || undefined} aria-label={"RouteCard " + variant}
      style={{ "--fill": fill, "--text": text, "--mark-color": mark, "--profile": line,
        fontFamily: `"${t.fontFamily}", Inter, sans-serif` } as CSSProperties}>
      <div className={styles.cardTitle}>
        <strong>Three Lakes Loop</strong>
        <span className={styles.state}>
          {closed ? tr("Closed", "Chiuso") : variant === "Saved" ? tr("Saved", "Salvato") : tr("Open", "Aperto")}
        </span>
      </div>
      {!compact && <svg viewBox="0 0 300 46" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 42 40 33 78 36 122 14 150 20 190 5 228 24 262 19 300 40" vectorEffect="non-scaling-stroke" />
      </svg>}
      <div className={styles.distance}>
        <span>{number(12.4, "km")}</span>
        <span>{number(640, tr("m up", "m di salita"))}</span>
      </div>
      {!compact && !closed && act ? <button className={styles.action} data-role={brand}
        style={{ background: fill }} onClick={act}>{tr("Plan this route", "Pianifica il percorso")}</button> :
      !compact && <span className={closed ? styles.alternative : styles.action}>
        {closed ? tr("See alternatives", "Vedi alternative") : tr("Plan this route", "Pianifica il percorso")}
      </span>}
    </article>
  );
}
