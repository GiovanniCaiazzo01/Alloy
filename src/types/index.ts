
export const PRIMITIVE_STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950] as const;

export type PrimitiveStep = number;
export type PrimitiveScale = Record<PrimitiveStep, string>;
export type PrimitiveCollection = Record<string, PrimitiveScale>;

/** What generated a scale: the source color as typed and every setting. */
export type ScaleSource = {
  color: string;
  anchor: PrimitiveStep;
  light: number;
  dark: number;
  hue: number;
  chroma: number;
  lock?: { step: PrimitiveStep; background: string; minimum: number };
};

export type SemanticTokenType = "color";

export type SemanticToken = {
  name: string;
  value: string;
  type: SemanticTokenType;
};

export type TypographyToken = {
  size: string;
  sizes?: Record<string, string>;
  lineHeight: string;
  letterSpacing: string;
  weight: number;
};

export type TypographyCollection = Record<string, TypographyToken>;
export type BreakpointCollection = Record<string, string>;

export type DesignTheme = {
  id: string;
  name: string;
  emoji: string;
  fontFamily: string;
  primitives: PrimitiveCollection;
  semantics: SemanticToken[];
  typography: TypographyCollection;
  breakpoints: BreakpointCollection;
  /** By scale name. The engine drops a source that no longer produces its scale. */
  scaleSources?: Record<string, ScaleSource>;
};

export type ThemeImportSummary = {
  primitiveScales: number;
  primitiveTokens: number;
  semantics: number;
  typography: number;
  breakpoints: number;
};

export type ImportedThemeState = {
  sourceLabel: string;
  summary: ThemeImportSummary;
};
