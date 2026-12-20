import { useId, type ReactNode } from "react";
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

export function StudioTable({ title, children }: SurfaceProps) {
  return (
    <table aria-label={title} className={styles.table}>
      {children}
    </table>
  );
}
