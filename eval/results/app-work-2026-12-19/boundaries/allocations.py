"""Count allocator requests on the CLI check thread. Same arguments as phases.py."""
import json
import subprocess

from phases import replace, run

PROBE = """
pub mod requests {
    use std::alloc::{GlobalAlloc, Layout, System};
    use std::cell::Cell;
    thread_local! {
        static ACTIVE: Cell<usize> = const { Cell::new(0) };
        static COUNTS: Cell<[[usize; 2]; 4]> = const { Cell::new([[0; 2]; 4]) };
    }
    pub struct Scope(usize);
    impl Drop for Scope {
        fn drop(&mut self) { ACTIVE.set(self.0); }
    }
    pub fn enter(i: usize) -> Scope { Scope(ACTIVE.replace(i)) }
    pub fn report() {
        ACTIVE.set(0);
        eprintln!("ALLOC {:?}", &COUNTS.get()[1..]);
    }
    fn record(size: usize) {
        let i = ACTIVE.get();
        if i != 0 {
            let mut counts = COUNTS.get();
            counts[i][0] += 1;
            counts[i][1] += size;
            COUNTS.set(counts);
        }
    }
    struct Trace;
    #[global_allocator]
    static A: Trace = Trace;
    // Forward every operation, including zero-filled allocations, unchanged.
    unsafe impl GlobalAlloc for Trace {
        unsafe fn alloc(&self, l: Layout) -> *mut u8 { record(l.size()); System.alloc(l) }
        unsafe fn alloc_zeroed(&self, l: Layout) -> *mut u8 { record(l.size()); System.alloc_zeroed(l) }
        unsafe fn dealloc(&self, p: *mut u8, l: Layout) { System.dealloc(p, l) }
        unsafe fn realloc(&self, p: *mut u8, l: Layout, n: usize) -> *mut u8 {
            record(n);
            System.realloc(p, l, n)
        }
    }
}
"""

def instrument(src):
    lib = src / "lib.rs"
    lib.write_text(lib.read_text() + PROBE)
    main = src / "main.rs"
    entry = "fn main_on_stack() {"
    text = replace(main.read_text(), entry, entry + " let _scope = reactivescript::requests::enter(1);")
    exit_line = "std::process::exit(if bad > 0 { 1 } else { 0 });"
    index = text.rindex(exit_line)
    assert 'packageTrust' in text[index-200:index]
    main.write_text(text[:index] + "reactivescript::requests::report(); " + text[index:])
    for bucket, file, marker in [(2, "value.rs", "fn apply(mut self, args:"),
                                  (3, "check/called.rs", "fn leaves(&self, x:")]:
        path = src / file
        text = path.read_text()
        assert text.count(marker) == 1
        pos = text.index(" {", text.index(marker)) + 2
        path.write_text(text[:pos] + f" let _scope = crate::requests::enter({bucket});" + text[pos:])

def measure(release, binary, path):
    cmd = ["check", "--json", "ports/" + path + ".rx"]
    expected = subprocess.check_output([release, *cmd])
    samples = []
    for _ in range(3):
        proc = subprocess.run([binary, *cmd], check=True, capture_output=True)
        assert proc.stdout == expected
        [counts] = [json.loads(line[6:]) for line in proc.stderr.splitlines() if line.startswith(b"ALLOC ")]
        samples.append(counts)
    # Keep the middle run by request count so all categories sum to that run.
    counts = sorted(samples, key=lambda rows: sum(n for n, _ in rows))[1]
    assert len(counts) == 3
    counts.append([sum(x) for x in zip(*counts)])
    return {k: {"requests": n, "bytes": size}
            for k, (n, size) in zip(("other", "apply", "leaves", "total"), counts)}

if __name__ == "__main__":
    run(instrument, measure)
