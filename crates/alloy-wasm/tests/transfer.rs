use alloy_wasm::{allocate, execute, result_len};

#[test]
fn consecutive_calls_replace_the_buffer_even_after_an_error() {
    let source = r##"{"format":"alloy/1","theme":{"id":"a","name":"🎨","emoji":"🎨","fontFamily":"Inter","primitives":{"ink":{"500":"#abc"}},"semantics":[],"typography":{},"breakpoints":{}}}"##;
    let valid = format!(r#"{{"op":"import","source":{source:?}}}"#);
    let invalid = r#"{"op":"import","source":"{"}"#;
    for input in [valid.as_str(), invalid, valid.as_str()] {
        // As in JS, finish writing before execution and copy the result before reuse.
        unsafe {
            std::ptr::copy_nonoverlapping(input.as_ptr(), allocate(input.len()), input.len());
        }
        let output = unsafe { std::slice::from_raw_parts(execute(), result_len()) };
        let response = std::str::from_utf8(output).unwrap();
        if input == invalid {
            assert!(response.starts_with(r#"{"ok":false,"message":"invalid JSON""#));
        } else {
            assert_eq!(
                response,
                format!(r#"{{"ok":true,"content":{source:?},"warnings":[]}}"#)
            );
        }
    }
}
