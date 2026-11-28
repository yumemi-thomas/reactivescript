// 14 DEV-1, DEV-2 on the Node-API build (what the Vite front end calls) and `rxc app --dev`: a development build's keys and
// shapes are stable across rebuilds, unchanged by an edit anywhere but the declaration itself, and changed by that; the
// module part of a key is relative to the root; a production build has none and is what it was.
// Usage: node compiler/test/dev.mjs   (after `npm run build` and `cargo build --release` here)
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const { app } = createRequire(import.meta.url)("../index.js");
const rxc = process.env.RXC ?? path.join(here, `../target/${process.env.RX_PROFILE ?? "release"}/rxc`);
const root = path.join(here, ".out/dev"); rmSync(root, { recursive: true, force: true }); mkdirSync(path.join(root, "src/parts"), { recursive: true });
let fail = 0;
const check = (name, ok, detail = "") => { if (!ok) fail++; console.log(`${ok ? "✓" : "✗"} ${name}${!ok && detail ? `: ${detail}` : ""}`); };
const put = (f, t) => writeFileSync(path.join(root, f), t);
const lib = (extra = "") => `export source total := 0\n${extra}export component Part(props: { label: string }) {\n  source open := false\n  if open { source note := "a"\n    <p>{note}</p> } else { source note := "b"\n    <p>{note}</p> }\n  <b onClick={() => { open := !open }}>{props.label}</b>\n}\n`;
const main = (init = "0", view = "<p>{n}</p>") => `import { Part } from "./parts/part.rx"\n\nexport default component App() {\n  source n := ${init}\n  source rows = n * 2\n  <main>${view}<Part label="x" /></main>\n}\n`;
const keys = devRoot => {
  const out = JSON.parse(app(path.join(root, "src/main.rx"), "dom", undefined, false, false, false, [], false, devRoot));
  if (!out.modules) throw new Error(JSON.stringify(out).slice(0, 400));
  return Object.fromEntries(Object.values(out.modules).flatMap(m => [...m.code.matchAll(/__rt\.key\("([^"]+)", "([0-9a-f]{8})"/g)].map(x => [x[1], x[2]])));
};
put("src/parts/part.rx", lib()); put("src/main.rx", main());
const a = keys(root);
check("each source of every module is keyed `<module>|<scope>|<name>[#n]`, relative to the root (DEV-2a)", JSON.stringify(Object.keys(a).sort()) === JSON.stringify(["src/main.rx|App|n", "src/main.rx|App|rows", "src/parts/part.rx|Part|note", "src/parts/part.rx|Part|note#1", "src/parts/part.rx|Part|open", "src/parts/part.rx||total"]), JSON.stringify(a));
check("a rebuild gives the same keys and shapes (DEV-2c)", JSON.stringify(keys(root)) === JSON.stringify(a));
put("src/main.rx", "// a comment\n\n" + main("0", "<h1>{n} and more</h1>")); put("src/parts/part.rx", lib("export source other := 1\n"));
const b = keys(root);
check("an edit elsewhere — the view, a comment, a blank line, another declaration — changes no pair (DEV-2b)", Object.keys(a).every(k => a[k] === b[k]) && b["src/parts/part.rx||other"] !== undefined, JSON.stringify([a, b]));
put("src/main.rx", main("1"));
const c = keys(root);
check("the declaration's own edit changes its shape, and only its own (DEV-2b)", c["src/main.rx|App|n"] !== a["src/main.rx|App|n"] && Object.keys(a).filter(k => k !== "src/main.rx|App|n" && !k.startsWith("src/parts")).every(k => a[k] === c[k]), JSON.stringify([a, c]));
const other = keys(path.join(root, "src"));
check("the module part is relative to the root given", Object.keys(other).includes("main.rx|App|n") && Object.keys(other).includes("parts/part.rx||total"), JSON.stringify(Object.keys(other)));
const prod = JSON.parse(app(path.join(root, "src/main.rx"), "dom"));
const prodSame = JSON.parse(app(path.join(root, "src/main.rx"), "dom", undefined, false, false, false, [], false, null));
check("a production build has no key and is the same with the dev argument absent (DEV-5a)", Object.values(prod.modules).every(m => !m.code.includes("__rt.key(")) && JSON.stringify(prod) === JSON.stringify(prodSame));
const dev = JSON.parse(app(path.join(root, "src/main.rx"), "dom", undefined, false, false, false, [], false, root));
/** `__rt.key("k", "shape", () => call)` → `call`: the close of the key's own parenthesis found by depth, outside strings */
const strip = code => {
  for (let at; (at = code.search(/__rt\.key\("[^"]+", "[0-9a-f]{8}", \(\) => /)) >= 0;) {
    const head = code.slice(at).match(/^__rt\.key\("[^"]+", "[0-9a-f]{8}", \(\) => /)[0];
    let i = at + "__rt.key".length, depth = 0, q = null;
    for (; i < code.length; i++) {
      const ch = code[i];
      if (q) { if (ch === "\\") i++; else if (ch === q) q = null; continue; }
      if (ch === '"' || ch === "'" || ch === "`") q = ch; else if (ch === "(") depth++; else if (ch === ")" && --depth === 0) break;
    }
    code = code.slice(0, at) + code.slice(at + head.length, i) + code.slice(i + 1);
  }
  return code;
};
check("a development build differs only by `__rt.key(…, () => …)` around each source's creating call (DEV-1b)", Object.keys(prod.modules).every(p => strip(dev.modules[p].code) === prod.modules[p].code), Object.keys(prod.modules).map(p => strip(dev.modules[p].code).split("\n").find((l, i) => l !== prod.modules[p].code.split("\n")[i])).join(" / "));
const cli = JSON.parse(execFileSync(rxc, ["app", path.join(root, "src/main.rx"), "--dev"], { cwd: root, encoding: "utf8" }));
check("`rxc app --dev` keys relative to the cwd; --root names another", Object.values(cli.modules).some(m => m.code.includes(`"src/main.rx|App|n"`)) && Object.values(JSON.parse(execFileSync(rxc, ["app", path.join(root, "src/main.rx"), "--dev", "--root", "src"], { cwd: root, encoding: "utf8" })).modules).some(m => m.code.includes(`"main.rx|App|n"`)));
process.exit(fail ? 1 : 0);
