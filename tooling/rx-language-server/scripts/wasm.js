// Puts the WebAssembly builds in the package, before `npm pack` or `npm publish`, where src/rxc.js looks first: the
// compiler's (src/rxc.wasm: $RX_WASM, else the repository's, `cargo build --lib --release --target wasm32-unknown-unknown
// --manifest-path compiler/Cargo.toml`) and rx-declare's reading of JavaScript (src/words.wasm: `… -p rx-words …`).
const fs = require("node:fs");
const path = require("node:path");

// postpack (`--remove`) takes them out again: src/rxc.js loads src/rxc.wasm ahead of the repository's build, so a copy
// left by a pack (scripts/ci's editor-pack) was what the next run's editor-ls tested, whatever the crate had become
if (process.argv[2] === "--remove") {
  for (const f of ["rxc.wasm", "words.wasm"]) fs.rmSync(path.join(__dirname, "../src", f), { force: true });
  process.exit(0);
}
const built = path.resolve(__dirname, "../../../compiler/target/wasm32-unknown-unknown/release");
for (const [from, to, what] of [[process.env.RX_WASM || path.join(built, "reactivescript.wasm"), "rxc.wasm", "--lib"], [process.env.RX_WORDS_WASM || path.join(built, "rx_words.wasm"), "words.wasm", "-p rx-words"]]) {
  if (!fs.existsSync(from)) {
    console.error(`no ${from}: cargo build ${what} --release --target wasm32-unknown-unknown --manifest-path compiler/Cargo.toml`);
    process.exit(1);
  }
  fs.copyFileSync(from, path.join(__dirname, "../src", to));
}
