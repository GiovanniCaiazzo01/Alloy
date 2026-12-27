import { useId, type ReactNode } from "react";
import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import styles from "./Studio.module.css";

type SurfaceProps = { title: string; children: ReactNode };

export function Panel({ title, children }: SurfaceProps) {
  const id = useId();
  return (
    <section className={styles.panel} aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      {children}
    </section>
  );
}

export function Toolbar({ title, children }: SurfaceProps) {
  return (
    <div role="group" aria-label={title} className={styles.toolbar}>
      {children}
    </div>
  );
}

export function ToolPicker({
  title, tools, value, onChange,
}: {
  title: string;
  tools: { name: string; icon: ReactNode }[];
  value: string;
  onChange: (name: string) => void;
}) {
  const group = useId();
  return (
    <fieldset className={styles.tools} aria-label={title}>
      {tools.map(({ name, icon }) => (
        <label key={name}>
          <input
            type="radio"
            name={group}
            checked={value === name}
            onChange={() => onChange(name)}
          />
          {icon}
          {name}
        </label>
      ))}
    </fieldset>
  );
}

/** One choice out of a few. Arrow keys move between them. */
export function Segments({ title, options, value, onChange }: {
  title: string;
  options: { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <ToggleGroup aria-label={title} className={styles.segments} value={[value]}
      // Pressing the current choice would clear it.
      onValueChange={([next]) => next !== undefined && onChange(next)}>
      {options.map(option =>
        <Toggle key={option.value} value={option.value}>{option.label}</Toggle>)}
    </ToggleGroup>
  );
}

export function StudioTable({ title, children }: SurfaceProps) {
  return (
    <table aria-label={title} className={styles.table}>
      {children}
    </table>
  );
}
