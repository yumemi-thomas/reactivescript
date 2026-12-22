// A2 (audit 2026-12-12): a warm front end (one `rx()` reused across compiles, as a dev server or `vite build --watch`
// keeps it) answers what a fresh one answers after any edit, including one that keeps the file's length and sets its
// times back: of the entry, of a dependency, of a declaration, a file that appears, and a link retargeted to another
// file. Needs the crate's Node-API build (`npm run build` in compiler/).   node compiler/test/vite-cache.mjs
import { mkdirSync, renameSync, rmSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import rx from "../vite.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const ws = path.join(here, ".out/vite-cache"); rmSync(ws, { recursive: true, force: true }); mkdirSync(ws, { recursive: true });
const at = new Date(1700000000000);
// writes keep the length and set the times back to `at`: only content tells the versions apart
const write = (f, text) => { const p = path.join(ws, f); mkdirSync(path.dirname(p), { recursive: true }); writeFileSync(p, text); utimesSync(p, at, at); return p; };
// a dependency is compiled as the bundler asks for it, `./dep.rx?rx-dep`, from the build of a program that holds it
const ctx = (file, dep) => ({ id: file, moduleId: dep ? file + "?rx-dep" : file, root: ws, solid: { generate: "dom", hydratable: false }, addWatchFile() {} });
const answer = (fe, file, dep) => { try { return fe.compile("", ctx(file, dep)).code; } catch (e) { return "error: " + e.message; } };

let pass = 0, fail = 0;
const check = (name, warm, fresh, want) => {
  const ok = warm === fresh && want.test(warm);
  if (ok) pass++; else fail++;
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n  warm:  ${warm.slice(0, 400)}\n  fresh: ${fresh.slice(0, 400)}`}`);
};
process.env.RX_TYPECHECK = "0";
const warm = rx({ generate: false });
const both = (name, file, want, dep) => {
  if (dep) answer(warm, file);   // the program, warm too
  const fresh = rx({ generate: false });
  if (dep) answer(fresh, file);
  check(name, answer(warm, dep ?? file, !!dep), answer(fresh, dep ?? file, !!dep), want);
};

const entry = write("main.rx", 'import { label } from "./dep.rx"\nexport default component App() { <b>first {label}</b> }\n');
const dep = write("dep.rx", 'export label = "alpha"\n');
both("a first compile", entry, /first/);
both("...and its dependency", entry, /alpha/, dep);

write("main.rx", 'import { label } from "./dep.rx"\nexport default component App() { <b>later {label}</b> }\n');
both("the entry edited in place, same length and times", entry, /later/);

write("dep.rx", 'export label = "omega"\n');
both("a dependency edited in place, same length and times", entry, /omega/, dep);

// #95: a missing module can reappear without changing either file's contents or mtime.
renameSync(dep, dep + ".away");
both("the dependency disappears", entry, /^error: .*MODULE_NOT_FOUND/s);
renameSync(dep + ".away", dep);
both("the same dependency returns", entry, /later/);
both("the restored dependency compiles directly too", entry, /omega/, dep);

write("util.js", "export const shout = s => s;\n");
write("util.d.rx", "export pure fn shout(s: string): string\n");
const decl = write("decl.rx", 'import { shout } from "./util.js"\nexport default component App() { <b>{shout("x")}</b> }\n');
both("a module with a declaration", decl, /shout/);
write("util.d.rx", "export pure fn shoot(s: string): string\n");
both("the declaration edited in place, same length and times (its export renamed)", decl, /^error: .*shout/s);

const appears = write("appears.rx", 'import { extra } from "./extra.rx"\nexport default component App() { <b>{extra}</b> }\n');
both("an import of a file that is not there", appears, /^error: /);
const extra = write("extra.rx", 'export extra = "made"\n');
both("...once the file appears", appears, /made/, extra);

write("one.rx", 'export word = "one"\n');
write("two.rx", 'export word = "two"\n');
symlinkSync(path.join(ws, "one.rx"), path.join(ws, "linked.rx"));
const viaLink = write("link.rx", 'import { word } from "./linked.rx"\nexport default component App() { <b>{word}</b> }\n');
const linked = path.join(ws, "linked.rx");
both("a module imported through a link", viaLink, /one/, linked);
unlinkSync(path.join(ws, "linked.rx")); symlinkSync(path.join(ws, "two.rx"), path.join(ws, "linked.rx"));
both("the link retargeted to another file of the same length and times", viaLink, /two/, linked);

for (const dir of ["first", "second"]) {
  write(dir + "/package.json", JSON.stringify({ name: "linked-pkg", exports: { ".": { reactivescript: "./index.rx" } } }));
  write(dir + "/index.rx", 'import { value } from "./dep.rx"\nexport word = value\n');
  write(dir + "/dep.rx", 'export value = "' + dir + '"\n');
}
const pkgLink = path.join(ws, "node_modules/linked-pkg");
mkdirSync(path.dirname(pkgLink), { recursive: true });
const pkgEntry = write("pkg.rx", 'import { word } from "linked-pkg"\nexport default component App() { <b>{word}</b> }\n');
const watched = fe => {
  const paths = [];
  fe.compile("", { ...ctx(pkgEntry), addWatchFile: p => paths.push(p) });
  return paths.sort().join("\n");
};
for (const dir of ["first", "second"]) {
  if (dir === "second") unlinkSync(pkgLink);
  symlinkSync(path.join(ws, dir), pkgLink, "dir");
  check("identical package entry at " + dir, watched(warm), watched(rx({ generate: false })), new RegExp(dir + "/dep.rx"));
}

// past the racy window a stamp is trusted by its signature, which a write still changes (ctime)
await new Promise(r => setTimeout(r, 3100));
write("dep.rx", 'export label = "gamma"\n');
both("an edit after the racy window has passed is still seen (its ctime moved)", entry, /gamma/, dep);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
