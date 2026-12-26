import type { ReactNode } from "react";
import "./theme.css";

export default function Layout({ children }: { children: ReactNode }) {
  return <main>{children}</main>;
}
