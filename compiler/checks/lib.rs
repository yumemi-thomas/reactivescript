//! `src/node.rs` as it is, over the compiled crate.
pub use reactivescript::{app, serve, BUILD};

#[path = "../src/node.rs"]
pub mod node;
