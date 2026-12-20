# GH-40 · Text contrast in WCAG 2.2

This offline review used the repository sources directly. The W3C references below were supplied from prior knowledge and were not checked online.

| Level | Normal text | Large text |
| --- | --- | --- |
| A | No minimum ratio | No minimum ratio |
| [AA, SC 1.4.3](https://www.w3.org/TR/WCAG22/#contrast-minimum) | 4.5:1 | 3:1 |
| [AAA, SC 1.4.6](https://www.w3.org/TR/WCAG22/#contrast-enhanced) | 7:1 | 4.5:1 |

[Large text](https://www.w3.org/TR/WCAG22/#dfn-large-scale) starts at 18 pt (24 CSS px) or 14 pt bold (about 18.67 CSS px), with equivalent sizes for CJK fonts. Both criteria cover text and images of text, with exceptions for incidental text and logotypes. Level A still requires [use of color](https://www.w3.org/TR/WCAG22/#use-of-color) checks. A color pair alone cannot establish page conformance.

The [contrast engine](../crates/alloy-engine/src/contrast.rs) computes the [contrast ratio](https://www.w3.org/TR/WCAG22/#dfn-contrast-ratio) as (lighter luminance + 0.05) / (darker luminance + 0.05) using [linearized sRGB](https://www.w3.org/TR/WCAG22/#dfn-relative-luminance). Compare before rounding. A ratio of 4.499 fails 4.5. [Tests](../src/model.test.ts) cover opaque colors including black on white (21:1).

For transparency, [composite](https://www.w3.org/TR/compositing-1/#simplealphacompositing) background layers over a known opaque surface, then text over that resolved background. Compare the resulting text color with the resolved background. Fully transparent text gives 1:1. For gradients or images, check the lowest contrast behind the text across expected states. Flag unresolved backgrounds for review and identify any assumed backdrop.

[CSS Color 4](https://www.w3.org/TR/css-color-4/#color-difference-OK) describes Euclidean distance in OKLab. Use the existing [color conversions](../crates/alloy-engine/src/color.rs) to rank candidates after quantization. Only the WCAG ratio determines whether they pass.

## How Alloy applies these rules

The [engine](../crates/alloy-engine/src/contrast.rs) treats weight 700 and above as bold. It accepts flat sRGB backgrounds nearest first and returns unknown if no layer is opaque. The [engine tests](../crates/alloy-engine/tests/contrast.rs) show why the backing matters. White text over `#0008` backed by white measures about 4.478:1, failing AA for normal text and passing for large text.

For a failing pair, the engine fixes the background, text alpha and locked RGB channels. It samples OKLab lightness changes and sRGB shades and tints, then selects the closest passing sample in OKLab after rounding unlocked channels to 8 bits. This search does not guarantee a global minimum distance. Low opacity or channel locks can prevent any passing suggestion. The [Studio test](../src/contrast.test.ts) rechecks the exported AA suggestion for normal text on white, where `#777` becomes `#767676`.
