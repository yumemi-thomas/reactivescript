//! The stack a check runs on (spec/11 CP-9c).

/// (2026-12-18, CP-9c) the stack a native entry point (`rxc`, the Node addon) checks on. The depth limits (CP-9a, CP-9b)
/// bound the recursion that follows a program's nesting, its inferences and the names a value is made of; at those limits
/// the native check needs up to 8 MB (every case of eval/results/callback-followups-2026-12-18/stress.mjs fits in 8 MB;
/// with 4 MB a call chain at the nesting limit overflows), more than a process's main
/// thread may have once the host has used some. This reserve is address space, used only as deep as it goes. The
/// editor's WebAssembly build checks on its own stack, which build.rs sets to 64 MB.
pub const STACK: usize = 256 << 20;
/// Runs `f` on a thread with `STACK` of stack, and gives its answer (a panic in it is re-raised here).
#[cfg(not(target_family = "wasm"))]
pub fn on_big_stack<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> T {
    // RX_STACK_PROBE (bytes), for measuring only: a smaller stack shows a recursion the limits (CP-9) leave unbounded
    let size = std::env::var("RX_STACK_PROBE").ok().and_then(|v| v.parse().ok()).unwrap_or(STACK);
    match std::thread::Builder::new().stack_size(size).spawn(f).expect("a thread to check on").join() {
        Ok(v) => v,
        Err(e) => std::panic::resume_unwind(e),
    }
}
#[cfg(target_family = "wasm")]
pub fn on_big_stack<T>(f: impl FnOnce() -> T) -> T {
    f()
}
