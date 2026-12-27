# Alloy

- **Primitive** — A color identified by a scale and a numeric step, such as `primary.500`.
- **Anchor** — The step of a scale that keeps the source color when the other steps are generated.
- **Scale source** — The color and settings that generated a scale, kept with a theme while they still give the same shades.
- **Contrast lock** — A minimum contrast that one step must keep on a chosen background when a scale is generated.
- **Semantic role** — A named use of a color, expressed as a literal color or an alias.
- **Alias** — A reference that follows another token’s value. In a portable Alloy theme, a semantic role can alias a primitive.
- **Typography token** — A named combination of size, line height, letter spacing and weight.
- **Breakpoint** — A named viewport width.
- **Token group** — A named collection of tokens and nested groups that can share a default type.
- **Composite token** — A token whose value combines properties that can themselves reference tokens.
- **Theme context** — The selected combination of brand, density, mode, contrast, motion and platform.
- **Consumer** — A place where a component is used, including inside another component.
- **Coverage** — Evidence that a story or test exercises a component. Missing means no match in the inspected scope. Unknown means the available evidence cannot settle the question.
- **Token expression** — A calculation that derives a typed token value from literals or references.
- **Fluid type size** — A font size that varies with viewport width between fixed limits.
- **Token category** — A purpose such as spacing or animation that can group tokens independently of their value types.
- **Impact path** — A chain from a changed dependency to a consumer that may be affected. Following the chain in reverse explains what that consumer depends on.
- **Route** — An address that selects a page, including any layouts shared with other pages.
