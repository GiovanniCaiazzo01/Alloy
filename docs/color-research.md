# GH-15 color and palette compatibility notes

## Rust palette generation

- [`Scale::generate`](../crates/alloy-engine/src/color.rs#L449-L472) returns the eleven [primitive steps](../crates/alloy-engine/src/lib.rs#L6). The `anchor` step holds the original color, including its space, coordinates and alpha. The [anchor test](../crates/alloy-engine/tests/color.rs#L143-L164) checks every anchor with translucent Display P3.
- The [light and dark endpoints](../crates/alloy-engine/src/color.rs#L411-L435) independently set lightness in `[0, 1]`, nonnegative finite chroma and a finite signed hue shift in degrees. Validation permits either endpoint to be lighter or darker than the anchor, so callers must choose ordered lightness values for a descending scale. The `palette` operation warns when an end reverses that order and gives the lightness that restores it.
- For each other step, [the generator](../crates/alloy-engine/src/color.rs#L474-L503) interpolates OKLCH lightness and chroma toward the corresponding endpoint by `t = abs(step - anchor) / abs(end - anchor)`, where the end is 50 or 950. It adds `t × hue_shift` to the source hue, [wraps the angle](../crates/alloy-engine/src/color.rs#L143-L150) and copies the source alpha. In the [scale test](../crates/alloy-engine/tests/color.rs#L125-L141), a 350° source color at step 500 with shifts of +40° and −60° yields about 7.78° at 300 and 323.33° at 700.
- A [contrast lock](../crates/alloy-engine/src/color.rs#L517-L552) searches 1,025 lightness values between the anchor and the endpoint and takes the one nearest the free scale whose exported hex meets the minimum. The other steps on that side bend through it, so their order is kept. The lock fails with the measured ratio when it targets the anchor, or with the best ratio found when no value is enough.

## Conversion and export

- [`Color`](../crates/alloy-engine/src/color.rs#L1-L44) stores three finite, unpremultiplied coordinates and separate alpha in `[0, 1]`. [Conversion](../crates/alloy-engine/src/color.rs#L184-L226) preserves alpha and allows out-of-gamut coordinates. [Hex parsing and formatting](../crates/alloy-engine/src/color.rs#L46-L129) support shorthand alpha, including [fully transparent `#f800` becoming `#ff880000`](../crates/alloy-engine/tests/color.rs#L6-L16).
- [`Color::export`](../crates/alloy-engine/src/color.rs#L228-L240) clamps a copy to the sRGB or Display P3 channel range `[0, 1]` and flags clipping if any channel exceeds the bounds by more than `1e-10`. The [Display P3 red test](../crates/alloy-engine/tests/color.rs#L37-L55) shows why the original matters. At alpha 0.5 the color exports unchanged in P3, converts to approximately `[1.093066, -0.226742, -0.150135]` in sRGB and produces clipped hex `#ff000080`. The source retains its P3 coordinates.

## Reference colors and round trips

The [red fixtures](../crates/alloy-engine/tests/color.rs#L57-L89) check sRGB `#ff0000` against fixed values. This catches errors that could cancel out on a round trip. The [conversion matrices](../crates/alloy-engine/src/color.rs#L307-L357) use D50 for Lab and LCH. Polar hue is in degrees.

| Space | Expected coordinates | Absolute error per channel |
|---|---|---|
| Lab | [54.29054, 80.80492, 69.89099] | < 1e-4 |
| LCH | [54.29054, 106.83719, 40.85767] | < 1e-4 |
| OKLab | [0.627955, 0.224863, 0.125846] | < 1e-6 |
| OKLCH | [0.627955, 0.257683, 29.23389] | < 2e-5 |

- The [HSL fixture](../crates/alloy-engine/tests/color.rs#L24-L35) converts transparent HSL `[-150, 0.5, 0.4]` to `#33669900` and recovers a hue of 210°. The [polar fixtures](../crates/alloy-engine/tests/color.rs#L90-L102) assign hue 0° to neutral `#888` and check nine chromatic angles through RGB.
- The [round-trip tests](../crates/alloy-engine/tests/color.rs#L240-L277) require channel errors below `1e-9` and exact alpha for seven sRGB samples and Display P3 green through each other space. They also check identical hex exports for the sRGB samples and exact lightness for direct Lab ↔ LCH and OKLab ↔ OKLCH conversions. Use unbounded `convert` for the return path because a clipped export loses channel information.

## Studio and document compatibility

- The [Rust engine](../crates/alloy-engine/src/lib.rs) uses `no_std` with `alloc`. Its `PRIMITIVE_STEPS` matches the [studio keys](../src/types/index.ts) from 50 through 950. Use these keys for the default generated palette.
- The [studio importer](../src/utils/import.ts) treats the lowest [numerically sorted step](../src/utils/tokens.ts) as the lightest neutral and the highest as the darkest. It chooses the brand step nearest 500. Generate light to dark and keep the seed at 500 when the importer should pick it as the brand color.
- Keep custom steps on import. The [Alloy reader](../crates/alloy-engine/src/document.rs) accepts nonempty scales with decimal keys from 0 through 9007199254740991 without leading zeros. Both the reader and [studio validator](../src/model.ts) accept `#RGB`, `#RRGGBB` and `#RRGGBBAA`.
- The [studio contrast function](../src/model.ts) expands shorthand, ignores alpha and linearizes sRGB at a 0.04045 threshold before weighting channels by 0.2126, 0.7152 and 0.0722. [Regression tests](../src/model.test.ts) expect 21 for black against white and about 4 for red against white. The [swatch darkness helper](../src/utils/tokens.ts) uses a separate brightness heuristic.
- The [DTCG resolver](../crates/alloy-engine/src/dtcg.rs) checks for `colorSpace` and `components` fields. Its [palette fixture](../crates/alloy-engine/tests/dtcg.rs) uses fractional sRGB components such as `[0.5,0,0]`. Keep that precision until hex export.
