import { createContext } from "react";
import type { Definition } from "./studioProtocol";

/** Open a token in Graph. `back` returns to the evidence that led there. */
export type Follow = (item: Definition, back: () => void) => void;
export const FollowToken = createContext<Follow | undefined>(undefined);
