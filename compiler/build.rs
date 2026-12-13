// The Node-API build links against the host's symbols (src/node.rs). For wasm32 (the WASI package,
// @reactivescript/compiler-wasm32-wasi) the emnapi setup follows @solidjs/compiler's build.rs (solidjs/solid,
// packages/compiler), since napi-build 2.4 hard-exports emnapi v2 symbols that emnapi 1.x does not define.
use std::env;
use std::path::{Path, PathBuf};
use std::process::Command;

fn main() {
    build_id();
    if env::var_os("CARGO_FEATURE_NODE").is_none() {
        // nothing more to set up. (Cargo runs this, and compiles the crate, again only after one of the files `build_id`
        // names is written: not after any file of this folder — the binding's index.js, a test's .out)
        return;
    }
    let target = env::var("TARGET").unwrap_or_default();
    if target.contains("wasm32") {
        // napi-build 2.4.1 hard-exports `emnapi_create_env` / `emnapi_delete_env`
        // for emnapi v2 archives. We still ship emnapi 1.x, which does not
        // define those symbols, and rust-lld 1.95+ errors on a missing
        // `--export`. Replicate the WASI setup with `--export-if-defined`.
        setup_wasi_emnapi_v1(&target);
    } else {
        napi_build::setup();
    }
}

/// What this build of the crate was made from, for whoever holds two builds of it and must know they are one (the
/// language server answers through the Node-API build in process only where it is its WebAssembly build's twin:
/// tooling/rx-language-server/src/rxc.js): `RX_BUILD_HASH`, 128 bits over every file under `src/` (its path and its
/// bytes, in the paths' order), `Cargo.toml` and `Cargo.lock` — the sources and the versions of what they are compiled
/// with. Not the target, the profile or the features: those change how an answer is computed, not the answer. FNV-1a,
/// written out: the same number from any toolchain.
fn build_id() {
    let root = PathBuf::from(env::var_os("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR"));
    let mut files = Vec::new();
    walk(&root.join("src"), &mut files);
    files.sort();
    files.push(root.join("Cargo.toml"));
    files.push(root.join("Cargo.lock"));
    let (mut a, mut b) = (0xcbf2_9ce4_8422_2325u64, 0x6c62_272e_07bb_0142u64);
    let mut feed = |bytes: &[u8]| {
        for &x in bytes {
            a = (a ^ x as u64).wrapping_mul(0x0000_0100_0000_01b3);
            b = (b ^ x as u64).wrapping_mul(0x0000_0100_0000_01b3).rotate_left(5);
        }
    };
    for f in &files {
        let name = f.strip_prefix(&root).unwrap_or(f).to_string_lossy().replace('\\', "/");
        let bytes = std::fs::read(f).unwrap_or_default();
        feed(name.as_bytes());
        feed(&[0]);
        feed(&(bytes.len() as u64).to_le_bytes());
        feed(&bytes);
    }
    println!("cargo:rustc-env=RX_BUILD_HASH={a:016x}{b:016x}");
    for f in ["build.rs", "src", "Cargo.toml", "Cargo.lock"] {
        println!("cargo:rerun-if-changed={f}");
    }
}

fn walk(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        let p = e.path();
        if p.is_dir() {
            walk(&p, out);
        } else {
            out.push(p);
        }
    }
}

fn setup_wasi_emnapi_v1(target: &str) {
    let link_dir = env::var("EMNAPI_LINK_DIR").expect("EMNAPI_LINK_DIR must be set");
    let has_threads = target.ends_with("-threads")
        || matches!(
            target,
            "wasm32-wasi" | "wasm32-wasi-preview1-threads" | "wasm32-wasip1-threads"
        );
    let emnapi_library = if has_threads {
        "emnapi-napi-rs-mt"
    } else {
        "emnapi-basic-napi-rs"
    };
    let emnapi_archive = Path::new(&link_dir).join(format!("lib{emnapi_library}.a"));
    assert!(
        emnapi_archive.is_file(),
        "emnapi archive for {target} is missing at {}",
        emnapi_archive.display()
    );

    println!("cargo:rerun-if-env-changed=EMNAPI_LINK_DIR");
    println!("cargo:rerun-if-env-changed=RUSTC");
    println!("cargo:rerun-if-env-changed=TARGET");
    println!("cargo:rerun-if-env-changed=WASI_SDK_PATH");
    println!("cargo:rustc-link-search={link_dir}");
    println!("cargo:rustc-link-lib=static={emnapi_library}");
    println!("cargo:rustc-link-arg=--export=malloc");
    println!("cargo:rustc-link-arg=--export=free");
    println!("cargo:rustc-link-arg=--export-if-defined=emnapi_create_env");
    println!("cargo:rustc-link-arg=--export-if-defined=emnapi_delete_env");
    println!("cargo:rustc-link-arg=--export=napi_register_wasm_v1");
    println!("cargo:rustc-link-arg=--export-if-defined=napi_prepare_wasm_env_cleanup");
    println!("cargo:rustc-link-arg=--export-if-defined=napi_wasm_env_cleanup_pending");
    println!("cargo:rustc-link-arg=--export-if-defined=node_api_module_get_api_version_v1");
    println!("cargo:rustc-link-arg=--export-table");
    if has_threads {
        println!("cargo:rustc-link-arg=--export-if-defined=emnapi_async_worker_create");
        println!("cargo:rustc-link-arg=--export-if-defined=emnapi_async_worker_init");
    }
    println!("cargo:rustc-link-arg=--export-if-defined=emnapi_thread_crashed");
    println!("cargo:rustc-link-arg=--import-memory");
    println!("cargo:rustc-link-arg=--import-undefined");
    println!("cargo:rustc-link-arg=--max-memory=4294967296");
    println!("cargo:rustc-link-arg=-zstack-size=64000000");
    println!("cargo:rustc-link-arg=--no-check-features");

    let rustc = env::var_os("RUSTC").expect("RUSTC must be set by Cargo");
    let sysroot = rustc_sysroot(&rustc);
    let crt_reactor_path = sysroot
        .join("lib")
        .join("rustlib")
        .join(target)
        .join("lib")
        .join("self-contained")
        .join("crt1-reactor.o");
    assert!(
        crt_reactor_path.is_file(),
        "failed to locate crt1-reactor.o for {target} at {}",
        crt_reactor_path.display()
    );
    println!("cargo:rustc-link-arg={}", crt_reactor_path.display());
    println!("cargo:rustc-link-arg=--export=_initialize");

    if let Ok(wasi_sdk_path) = env::var("WASI_SDK_PATH") {
        let wasi_target = if has_threads {
            "wasm32-wasip1-threads"
        } else {
            "wasm32-wasip1"
        };
        let wasi_lib_dir = Path::new(&wasi_sdk_path)
            .join("share")
            .join("wasi-sysroot")
            .join("lib")
            .join(wasi_target);
        println!("cargo:rustc-link-search=native={}", wasi_lib_dir.display());
        if wasi_lib_dir.join("libsetjmp.a").is_file() {
            println!("cargo:rustc-link-lib=static=setjmp");
        }
    }
}

fn rustc_sysroot(rustc: &std::ffi::OsStr) -> PathBuf {
    let output = Command::new(rustc)
        .args(["--print", "sysroot"])
        .output()
        .unwrap_or_else(|err| panic!("failed to execute rustc --print sysroot: {err}"));
    assert!(
        output.status.success(),
        "rustc --print sysroot failed: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    PathBuf::from(
        String::from_utf8(output.stdout)
            .expect("sysroot utf8")
            .trim(),
    )
}
