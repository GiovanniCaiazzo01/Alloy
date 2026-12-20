//! Synchronous UTF-8 transfer buffer owned by one WebAssembly instance.
//! Each returned pointer is valid until the next allocate or execute call.
use std::cell::RefCell;

thread_local! {
    static BUFFER: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

#[no_mangle]
pub extern "C" fn allocate(len: usize) -> *mut u8 {
    BUFFER.with_borrow_mut(|bytes| {
        bytes.resize(len, 0);
        bytes.as_mut_ptr()
    })
}

#[no_mangle]
pub extern "C" fn execute() -> *const u8 {
    BUFFER.with_borrow_mut(|bytes| {
        let input = std::str::from_utf8(bytes).unwrap_or_default();
        *bytes = alloy_engine::compiler::request(input).into_bytes();
        bytes.as_ptr()
    })
}

#[no_mangle]
pub extern "C" fn result_len() -> usize {
    BUFFER.with_borrow(Vec::len)
}
