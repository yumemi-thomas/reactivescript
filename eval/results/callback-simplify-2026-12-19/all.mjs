// Every suite this round ran, from the repository root: `node eval/results/callback-simplify-2026-12-19/all.mjs [filter]`.
// Five steps at a time, each bounded, its output in logs/<name>.log; a step that shares files with another is one chain
// with it (`&&`). `bounds` measures time, so it runs alone at the end. The builds (rxc, the Node addon, the wasm, the seven
// package outputs) come first, by hand: build.sh.
import { spawn, execFileSync } from "node:child_process";
import { createWriteStream, appendFileSync, writeFileSync } from "node:fs";
const D = "eval/results/callback-simplify-2026-12-19", ref = s => `cd ref && export NO_BUILD=1 && ${s}`, npm = s => ref(`npm run ${s}`), t = f => `node compiler/test/${f}.mjs`;
const steps = {
  "ref-ssr": npm("ssr"), "language-server": "cd tooling/rx-language-server && npm test",
  contracts: t("contracts"), "bench-strict": "node bench/run.mjs --check --strict", "port-tanstack-solid-router": "cd ports/tanstack-solid-router && npm test",
  "port-solid-primitives": "cd ports/solid-primitives && npm test", "port-ui-sdk": "cd ports/ui-sdk && npm test",
  "ref-test": ref("npm test"), roundtrip: t("roundtrip"), safety: t("safety"), "ssr-setup-wait": t("ssr-setup-wait"),
  edits: `${t("edits")} && ${t("edits-schedules")} 1000 --controls && ${t("edits-schedules")} 500 5001 --prod && ${t("edits-schedules")} 1000 --record`,
  "port-tanstack-solid-query": "cd ports/tanstack-solid-query && npm test", "port-formisch": "cd ports/formisch && npm test", "port-kobalte": "cd ports/kobalte && npm test",
  packages: t("packages"), "ssr-module-host": t("ssr-module-host"), "abi-and-libraries": `${t("abi")} && ${t("build-lib")} && ${t("runtime-abi")}`,
  followup: t("followup"), confined: t("confined"), "node-drafts-vite": `${t("node")} && ${t("drafts")} && ${t("vite-cache")}`, "ssr-small": `${t("ssr-text")} && ${t("ssr-host-state")} && ${t("ssr-held")}`,
  "runtime-and-browser-hosts": "npm --prefix runtime test && node tooling/rx-language-server/test/browser.js",
  typecheck: npm("typecheck"), crate: npm("crate"), "crate-spa": npm("crate -- --spa"), "crate-whole": npm("crate -- --whole-program"), "crate-lower": npm("crate -- --lower"), "crate-project": npm("crate -- --project"),
  "crate-editor": npm("crate -- --editor"), "crate-nodes": ref("npm run crate -- --nodes && npm run crate -- --nodes --lower && npm run crate -- --types && npm run crate -- --types --project"),
  signatures: "node ref/signatures.ts && NO_BUILD=1 node ref/crate.ts --signatures", "literals-cuts": `node ref/literals.ts && NO_BUILD=1 node ref/crate.ts --requests ${D}/logs/requests.json && node ref/cuts.ts compiler/target/release/rxc ${D}/logs/requests.json; s=$?; rm -f ${D}/logs/requests.json; exit $s`,
  equiv: npm("equiv"), props: npm("props"), "props-extended": npm("props:extended"), "props-seeds": ref("for s in 2 3 2027; do npm run props:extended -- --seed $s --cases 10000 || exit 1; done"),
  handlers: ref("node --experimental-strip-types conform-controls.ts && npm run handlers && npm run handlers -- --seed 2 --cases 10000 && npm run handlers -- --seed 3 --cases 10000 --modules"),
  soundness: npm("soundness"), focused: npm("focused"), oracle: npm("oracle"), compiled: npm("compiled"), rejections: npm("test:rejections"), types: npm("types"),
  "cargo-test": "cd compiler && cargo test --release && cargo test --release --test installed_types -- --ignored",
  composition: "RX_BROWSER=chromium node bench/misuse/apps/primitives/composition.mjs",
};
const alone = { bounds: npm("bounds") };
const env = { ...process.env, SOLID_NEXT: process.env.SOLID_NEXT ?? "/Users/thomas/dev/solid-next" };
const load = () => execFileSync("sysctl", ["-n", "vm.loadavg"], { encoding: "utf8" }).trim(), summary = `${D}/logs/summary.txt`;
const run = (name, cmd) => new Promise(done => {
  const start = Date.now(), log = createWriteStream(`${D}/logs/${name}.log`), child = spawn("sh", ["-c", cmd], { env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.pipe(log, { end: false }); child.stderr.pipe(log, { end: false });
  const timer = setTimeout(() => { log.write("\nTIMED OUT\n"); try { process.kill(-child.pid, "SIGKILL"); } catch {} }, 1_200_000);
  child.on("close", code => { clearTimeout(timer); log.end(); const line = `${code === 0 ? "ok  " : "FAIL"} ${name} exit=${code} ${Math.round((Date.now() - start) / 1000)}s load ${load()}`; console.log(line); appendFileSync(summary, line + "\n"); done(code); });
});
const only = process.argv[2] && new RegExp(process.argv[2]), queue = Object.entries(steps).filter(([n]) => !only || only.test(n));
if (!only) writeFileSync(summary, "");
let bad = 0;
await Promise.all(Array.from({ length: 5 }, async () => { for (let s; (s = queue.shift());) if (await run(...s)) bad++; }));
for (const s of Object.entries(alone).filter(([n]) => !only || only.test(n))) if (await run(...s)) bad++;
console.log(bad ? `${bad} failed` : "all passed"); process.exit(bad ? 1 : 0);
