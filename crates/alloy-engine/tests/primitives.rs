use alloy_engine::PRIMITIVE_STEPS;

#[test]
fn primitive_scale_has_nine_steps_from_100_to_900() {
    let expected = [100, 200, 300, 400, 500, 600, 700, 800, 900];
    assert_eq!(PRIMITIVE_STEPS, expected);
}
