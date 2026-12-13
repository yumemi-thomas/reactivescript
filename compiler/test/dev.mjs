// 14 DEV-1, DEV-2 on the Node-API build (what the Vite front end calls) and `rxc app --dev`: a development build's keys and
// shapes are stable across rebuilds, unchanged by an edit anywhere but the declaration itself, and changed by that; the
// module part of a key is relative to the root; a production build has none and is what it was. DEV-8: each element of
// an .rx component is made through its site, `<module>|<scope>|<Tag>[#n]`, and each `for` row is marked with its item.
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
const main = (init = "0", view = "<p>{n}</p>") => `import { Part } from "./parts/part.rx"\n\nexport default component App() {\n  source n := ${init}\n  source rows = n * 2\n  <main>${view}<Part label="x" />{for r in [1, 2] {\n    <Part label="r" />\n  }}</main>\n}\n`;
const keys = devRoot => {
  const out = JSON.parse(app(path.join(root, "src/main.rx"), "dom", undefined, false, false, false, [], false, devRoot));
  if (!out.modules) throw new Error(JSON.stringify(out).slice(0, 400));
  return Object.fromEntries(Object.values(out.modules).flatMap(m => [...m.code.matchAll(/rt\$key\(__app, "([^"]+)", "([0-9a-f]{8})"/g)].map(x => [x[1], x[2]])));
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
check("a production build has no key and is the same with the dev argument absent (DEV-5a)", Object.values(prod.modules).every(m => !m.code.includes("rt$key(")) && JSON.stringify(prod) === JSON.stringify(prodSame));
const dev = JSON.parse(app(path.join(root, "src/main.rx"), "dom", undefined, false, false, false, [], false, root));
/** `rt$key(__app, "k", "shape", () => call)` → `call`: the close of the call's own parenthesis found by depth, outside
 *  strings; DEV-8: `const S$n = rt$site("site", V$X);` and `rt$row(v$x);` dropped, and `S$n` read as `V$X` */
const strip = code => {
  // (11 CP-4b: and the import of the helpers only a development build names)
  code = code.replace(/^import \{([^}\n]*)\} from "@reactivescript\/runtime";$/m, (_, names) => `import {${names.split(",").filter(n => !/^\s*(key|site|row) as /.test(n)).join(",")}} from "@reactivescript/runtime";`);
  const sites = new Map([...code.matchAll(/^\s*const (S\$\d+) = rt\$site\("[^"]+", ([\w$]+)\);\n/gm)].map(x => [x[1], x[2]]));
  code = code.replace(/^\s*const S\$\d+ = rt\$site\("[^"]+", [\w$]+\);\n/gm, "").replace(/^\s*rt\$row\([\w$]+\);\n/gm, "").replace(/\bS\$\d+\b/g, a => sites.get(a) ?? a);
  for (let at; (at = code.search(/rt\$key\(__app, "[^"]+", "[0-9a-f]{8}", \(\) => /)) >= 0;) {
    const head = code.slice(at).match(/^rt\$key\(__app, "[^"]+", "[0-9a-f]{8}", \(\) => /)[0];
    let i = at + head.indexOf("("), depth = 0, q = null;
    for (; i < code.length; i++) {
      const ch = code[i];
      if (q) { if (ch === "\\") i++; else if (ch === q) q = null; continue; }
      if (ch === '"' || ch === "'" || ch === "`") q = ch; else if (ch === "(") depth++; else if (ch === ")" && --depth === 0) break;
    }
    code = code.slice(0, at) + code.slice(at + head.length, i) + code.slice(i + 1);
  }
  return code;
};
const sitesOf = out => Object.values(out.modules).flatMap(m => [...m.code.matchAll(/rt\$site\("([^"]+)", ([\w$]+)\)/g)].map(x => `${x[1]} ${x[2]}`)).sort();
check("each element of an .rx component is made through its site, `<module>|<scope>|<Tag>:<attrs>[#n]` (DEV-8a)", JSON.stringify(sitesOf(dev).map(x => x.replace(/:[0-9a-f]{8}/, ""))) === JSON.stringify(["src/main.rx|App|Part V$Part", "src/main.rx|App|Part V$Part", "src/main.rx||App V$App"]) && new Set(sitesOf(dev)).size === 3, JSON.stringify(sitesOf(dev)));
put("src/main.rx", main("0", `<Part label="new" /><p>{n}</p>`));
const inserted = sitesOf(JSON.parse(app(path.join(root, "src/main.rx"), "dom", undefined, false, false, false, [], false, root)));
check("…and an element of the same tag inserted before others, with other attributes, moves no site (DEV-8a)", inserted.length === 4 && sitesOf(dev).every(x => inserted.includes(x)), JSON.stringify([sitesOf(dev), inserted]));
put("src/main.rx", main("1"));
check("…and each `for` row is marked with its item (DEV-8b)", Object.values(dev.modules).some(m => /\(v\$r\) => \{\s*rt\$row\(v\$r\);/.test(m.code)) && Object.values(prod.modules).every(m => !m.code.includes("rt$row(") && !m.code.includes("rt$site(")), "");
// (11 CP-4b, step 2: a production build names a source's shape where its first value is a primitive or a list or record
// written out, `signalSource`/`storeSource`; a development build keeps `source`, whose carried value may be of another
// shape: the one other difference, put back here — none of the programs above keys a source)
const canon = code => code.replace(/^import \{([^}\n]*)\} from "@reactivescript\/runtime";$/m, (_, names) => `import { ${[...new Set(names.split(",").map(n => n.trim()).filter(Boolean))].sort().join(", ")} } from "@reactivescript/runtime";`);
// (and since 2026-12-02 a primitive is given to `signalSource` as it is, where `source` takes it as `untrack(() => v)`)
const lit = String.raw`("(?:[^"\\]|\\.)*"|-?[\w.]+)`;
const shaped = code => { const signals = new RegExp(String.raw`\brt\$signalSource\(("[^"]*"), ${lit}\)`, "g").test(code); return canon(code.replace(new RegExp(String.raw`\brt\$signalSource\(("[^"]*"), ${lit}\)`, "g"), "rt$source($1, rt$untrack(() => $2))").replace(/\b(signal|store)Source as rt\$(signal|store)Source\b/g, "source as rt$source").replace(/\brt\$(signal|store)Source\(/g, "rt$source(").replace(/^(import \{[^}\n]*)\} from "@reactivescript\/runtime";$/m, (m, h) => signals ? `${h}, untrack as rt$untrack } from "@reactivescript/runtime";` : m)); };
check("a development build differs only by `rt$key(__app, …, () => …)` around each source's creating call, DEV-8's sites and rows, and production's named shapes (DEV-1b)", Object.keys(prod.modules).every(p => canon(strip(dev.modules[p].code)) === shaped(prod.modules[p].code)), Object.keys(prod.modules).map(p => strip(dev.modules[p].code).split("\n").find((l, i) => l !== prod.modules[p].code.split("\n")[i])).join(" / "));
const cli = JSON.parse(execFileSync(rxc, ["app", path.join(root, "src/main.rx"), "--dev"], { cwd: root, encoding: "utf8" }));
check("`rxc app --dev` keys relative to the cwd; --root names another", Object.values(cli.modules).some(m => m.code.includes(`"src/main.rx|App|n"`)) && Object.values(JSON.parse(execFileSync(rxc, ["app", path.join(root, "src/main.rx"), "--dev", "--root", "src"], { cwd: root, encoding: "utf8" })).modules).some(m => m.code.includes(`"main.rx|App|n"`)));
process.exit(fail ? 1 : 0);
