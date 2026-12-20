use alloy_engine::pixel_difference;

#[test]
fn heatmap_preserves_pixel_order_and_channel_intensity() {
    assert_eq!(
        pixel_difference(
            &[0, 0, 0, 4, 80, 2, 255, 0, 0],
            &[0, 0, 0, 5, 0, 2, 0, 0, 255]
        ),
        Some(vec![0, 80, 255])
    );
    assert_eq!(pixel_difference(&[0; 3], &[]), None);
    assert_eq!(pixel_difference(&[0; 2], &[0; 2]), None);
}
