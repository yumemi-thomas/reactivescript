//! ReactiveScript's compiler (spec/11): `ref/src/`'s parse and check stages and `ref/compile/emit.ts`'s lowering, ported so
//! that they give the same answers on every program (CP-5); the resolved model between check and lower (CP-6); and the
//! lowered modules handed to Solid's `solidjs-compiler` as Oxc programs (CP-1).

// Each module may use those above it, and none below: tests/layers.rs.
// the text, the tree and the types written in it
pub mod text;
pub mod ast;
pub mod visit;
pub mod show;
pub mod diag;
pub mod ty;
pub mod scan;
pub mod locals;
pub mod parse;
pub mod spans;
// what a declaration and a piece of code say by themselves
pub mod content;
pub mod declare;
mod ts;
pub mod reads;
pub mod promise;
pub mod awaits;
mod taken;
pub mod infer;
pub mod uses;
pub mod kept;
pub mod value;
// modules: their paths, their signatures, and what each imports
pub mod paths;
pub mod places;
pub mod signature;
pub mod contract;
pub mod packages;
pub mod modules;
// the rules, and the model they resolve
pub mod model;
pub mod check;
// what is made of a checked program: TypeScript's view of it, and JavaScript
pub mod project;
pub mod js;
pub mod oxc;
pub mod emit;
// the ways in: the stack they check on, the editor, the command line and the build
pub mod stack;
mod editor;
pub mod serve;
pub mod app;
#[cfg(feature = "node")]
pub mod node;
#[cfg(all(target_arch = "wasm32", not(feature = "node")))]   // the language server's module (wasm32-unknown-unknown, its host reads files); the WASI Node-API build has std::fs
pub mod wasm;
