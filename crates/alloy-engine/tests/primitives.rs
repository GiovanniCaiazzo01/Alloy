use alloy_engine::PRIMITIVE_STEPS;

#[test]
fn primitive_scale_has_eleven_steps_from_50_to_950() {
    let expected = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];
    assert_eq!(PRIMITIVE_STEPS, expected);
}
