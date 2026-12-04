//! The Node-API build (`--features node`): the crate in process for `@reactivescript/compiler` and its Vite front end
//! (`vite.mjs`), in place of spawning `rxc app`.
use napi_derive::napi;

/// `rxc app`'s answer, as JSON text: the program `entry` (an absolute path) starts, for `target` (dom, ssr or
/// universal; dom by default) over `module_name` (`@solidjs/web` by default). `spa`: a client-only build (dom, not
/// hydratable), checked under 08 CN-3d.
#[napi]
/// `whole` (E-5a): the program's modules checked as the whole program, with `hosts` the modules a JS host imports with
/// `?rx-lib`. `unchecked` (MO-14g): compiled whatever the checkers say — for the tool that runs a router's module to
/// ask it for its routes, never for a build.
#[allow(clippy::too_many_arguments)]
/// `dev_root` (14 DEV-1a): a development build, each source created under its key, its module relative to this root.
/// `pick` (11 CP-4d): a route-only module of the entry, its exported records of these names alone (`?pick=route`).
pub fn app(entry: String, target: Option<String>, module_name: Option<String>, spa: Option<bool>, library: Option<bool>, whole: Option<bool>, hosts: Option<Vec<String>>, unchecked: Option<bool>, dev_root: Option<String>, pick: Option<Vec<String>>) -> String {
    let target = crate::app::target(target.as_deref().unwrap_or("dom"));
    crate::app::app_full(&entry, target, module_name.as_deref().unwrap_or("@solidjs/web"), spa.unwrap_or(false), library.unwrap_or(false), whole.unwrap_or(false), &hosts.unwrap_or_default(), unchecked.unwrap_or(false), dev_root.as_deref(), &pick.unwrap_or_default())
}

/// `rxc serve`'s requests (serve.rs) in process, for the language server's tools (tooling/rx-language-server/src/rxc.js),
/// in place of its WebAssembly build where this build is that one's twin (`build`): `params` and the answer are JSON
/// text, and `read` is the host's reader of files, the one the WebAssembly build is given (`rx_read`: a file's bytes, or
/// null) — so a file is read, recorded and refused exactly as it is there. A panic is an error thrown, as a trap is.
#[napi]
pub fn serve(method: String, params: String, read: napi::bindgen_prelude::Function<String, Option<napi::bindgen_prelude::BufferSlice>>) -> napi::Result<String> {
    let disk = |p: &str| read.call(p.to_string()).ok().flatten().map(|b| String::from_utf8_lossy(&b).into_owned());
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| crate::serve::request_text(&method, &params, &disk))).map_err(|_| napi::Error::from_reason("the crate panicked (its message is above)"))
}

/// Which build this is (lib.rs `BUILD`).
#[napi]
pub fn build() -> String {
    crate::BUILD.to_string()
}
