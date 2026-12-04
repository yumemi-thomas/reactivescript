//! ReactiveScript's compiler (spec/11): `ref/src/`'s parse and check stages and `ref/compile/emit.ts`'s lowering, ported so
//! that they give the same answers on every program (CP-5); the resolved model between check and lower (CP-6); and the
//! lowered modules handed to Solid's `solidjs-compiler` as Oxc programs (CP-1).

/// This build of the crate, by what it was made from (build.rs `build_id`): the crate's version and a hash of its sources
/// and its lock. Two builds that say the same — the WebAssembly one the language server carries and the Node-API one
/// beside the compiler — answer every request alike, and only then does the second answer for the first (`serve`'s
/// `build` request; the text is found in a build's file as it stands here, between `rx-build-id=` and `;`).
pub const BUILD: &str = concat!("rx-build-id=", env!("CARGO_PKG_VERSION"), "+", env!("RX_BUILD_HASH"), ";");

pub mod app;
pub mod arrows;
pub mod ast;
pub mod awaits;
pub mod check;
pub mod content;
pub mod devkeys;
pub mod dts;
pub mod emit;
pub mod extends;
pub mod hints;
pub mod holds;
pub mod infer;
pub mod js;
pub mod keys;
pub mod json;
pub mod lex;
pub mod link;
pub mod mapper;
pub mod model;
pub mod modules;
pub mod names;
#[cfg(feature = "node")]
pub mod node;
pub mod overlay;
pub mod oxc;
pub mod parse;
pub mod project;
pub mod scope;
pub mod serve;
pub mod signature;
pub mod spans;
pub mod tsx;
pub mod wrap;
#[cfg(all(target_arch = "wasm32", not(feature = "node")))]   // the language server's module (wasm32-unknown-unknown, its host reads files); the WASI Node-API build has std::fs
pub mod wasm;
