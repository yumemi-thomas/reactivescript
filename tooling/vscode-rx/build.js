// Build a platform-specific VSIX. The native executable must stay beside
// its own standard library. Keep the SDK's package layout for resolution.
const esbuild = require("esbuild");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const server = path.resolve(__dirname, "../rx-language-server");
const wasm = process.env.RX_WASM || path.resolve(__dirname, "../../compiler/target/wasm32-unknown-unknown/release/reactivescript.wasm");
const deps = path.join(server, "node_modules");
const [platform, ...more] = fs.readdirSync(path.join(deps, "@tsrs")).filter(x => !x.startsWith("."));
if (!platform || more.length) throw Error("Install one native tsrs target in rx-language-server");
const target = platform.replace(/^linux-(.*)-musl$/, "alpine-$1").replace(/-gnu$/, "");
const common = { bundle: true, platform: "node", format: "cjs", target: "node22", minify: true, logLevel: "warning" };
fs.rmSync("dist", { recursive: true, force: true });
esbuild.buildSync({ ...common, entryPoints: ["client.js"], outfile: "dist/client.js", external: ["vscode"] });
esbuild.buildSync({ ...common, entryPoints: ["server", "mapper"].map(f => path.join(server, "bin", f + ".js")),
  outdir: "dist", external: ["tsrs", "@tsrs/*"] });
fs.copyFileSync(wasm, "dist/rxc.wasm");
for (const name of ["tsrs", "@tsrs/" + platform]) {
  fs.cpSync(path.join(deps, name), path.join("dist/node_modules", name), { recursive: true,
    filter: f => name !== "tsrs" || !/\.(?:map|d\.ts|d\.cts)$/.test(f) });
}
if (process.argv.includes("--package")) {
  execFileSync(process.execPath, [require.resolve("@vscode/vsce/vsce"), "package", "--no-dependencies", "--target", target], { stdio: "inherit" });
}
