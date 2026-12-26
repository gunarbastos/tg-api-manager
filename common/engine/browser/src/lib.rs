// One instance per document in a disposable worker. No browser imports or URI loader.
#[path = "../../schema.rs"]
mod schema;
use std::cell::RefCell;
thread_local! {
    static BUFFER: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

#[unsafe(no_mangle)]
pub extern "C" fn allocate(size: usize) -> *mut u8 {
    assert!(size <= 4 << 20);
    BUFFER.with_borrow_mut(|bytes| {
        bytes.resize(size, 0);
        bytes.as_mut_ptr()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn validate() -> usize {
    BUFFER.with_borrow_mut(|bytes| {
        let mut parts = std::str::from_utf8(bytes).unwrap().split('\0');
        let report = schema::validate(parts.next().unwrap(), parts).unwrap();
        *bytes = report.into_bytes();
        bytes.len().min(4096)
    })
}
#[unsafe(no_mangle)]
pub extern "C" fn output() -> *const u8 {
    BUFFER.with_borrow(|bytes| bytes.as_ptr())
}
