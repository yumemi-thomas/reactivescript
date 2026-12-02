// Usage: node --experimental-strip-types ref/check.ts [--signature] [--whole-program] file.rx...
// Runs the checker (08) over each file and every .rx module it imports (09: dependencies first, each against its imports'
// signatures), and prints every diagnostic. --signature also prints each module's signature as .d.rx text (MO-3).
// --host m.rx (with --whole-program): a module a JS host imports with ?rx-lib (CP-4d), whose components JS applies.
// --whole-program (E-5a): the modules loaded are the whole program, so a kept peek of a prop or a provision is decided by
// every application and provision in them, not refused because one module alone cannot tell.
// --spa: a client-only build (08 CN-3d); without it, the module's project says (`projectSpa`, as rx-tsc reads it), and
// --no-spa says it is not.
import { readFileSync, realpathSync } from "node:fs";
import { isFile, readDisk } from "./disk.ts";
import { dirname, join, resolve } from "node:path";
import { loadModules } from "./src/modules.ts";
import { checkModules } from "./src/check.ts";
import { printSignature } from "./src/signature.ts";
const args = process.argv.slice(2); const sigOut = args.includes("--signature"); const whole = args.includes("--whole-program");
/** 08 CN-3d (round C2, 2026-12-02; re-check 12's C2-3): whether `file`'s project is built for the client alone, as rx-tsc
 *  reads it (`tooling/rx-language-server/src/rxc.js` `spaFor`; the crate's `project_spa`): the nearest tsconfig.json says
 *  so (`"reactivescript": { "spa": … }`), else the vite.config beside it — Solid's plugin, asked neither to hydrate nor for
 *  `ssr`. No tsconfig.json: not said. */
function projectSpa(file: string): boolean {
  for (let dir = dirname(file); ; dir = dirname(dir)) {
    let t: string | undefined; try { t = readFileSync(join(dir, "tsconfig.json"), "utf8"); } catch { t = undefined; }
    if (t !== undefined) {
      let c: any; try { c = JSON.parse(t); } catch { try { c = JSON.parse(t.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "").replace(/,(\s*[}\]])/g, "$1")); } catch { c = undefined; } }
      if (c !== undefined) return typeof c?.reactivescript?.spa === "boolean" ? c.reactivescript.spa : viteSpa(dir);
    }
    if (dirname(dir) === dir) return false;
  }
}
function viteSpa(dir: string): boolean {
  for (const n of ["vite.config.ts", "vite.config.js", "vite.config.mjs", "vite.config.mts", "vite.config.cjs", "vite.config.cts"]) {
    let t: string; try { t = readFileSync(join(dir, n), "utf8"); } catch { continue; }
    t = t.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
    return /\bsolid\w*\s*\(/i.test(t) && !/\bhydratable\s*:\s*true\b|\bssr\s*:\s*(true\b|\{)/.test(t);
  }
  return false;
}
const hosts = args.flatMap((a, i) => args[i - 1] === "--host" ? [resolve(a)] : []);   // E-5a: modules a JS host imports with ?rx-lib (CP-4d)
let bad = 0;
for (const f of args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--host")) {
  if (!isFile(resolve(f))) { bad++; console.log(`${f}: error MODULE_NOT_FOUND [MO-6] no module ${f}: the file does not exist or cannot be read`); continue; }   // never an empty program that checks
  try {
    const set = loadModules(resolve(f), readDisk);
    // E-5a: a host is the module whose real path is its own (a key may go through a symlink, a host's path another way)
    const real = (p: string) => { try { return realpathSync(p); } catch { return p; } };
    const keyed = hosts.flatMap(h => { const ks = set.order.filter(k => k === h || real(k) === real(h)); return ks.length ? ks : [h]; });
    const spa = args.includes("--spa") || (!args.includes("--no-spa") && projectSpa(resolve(f)));
    const { diags, sigs, advice } = checkModules(set, spa, whole, keyed);
    const rel = (p?: string) => (p ?? resolve(f)).replace(process.cwd() + "/", "");
    if (!diags.length) console.log(`ok   ${f}${set.order.length > 1 ? ` (+${set.order.length - 1} module${set.order.length > 2 ? "s" : ""})` : ""}`);
    else { bad++; for (const d of diags) console.log(`${rel(d.file)}:${d.line}: error ${d.code} [${d.rule}] ${d.msg}`); }
    for (const d of advice) console.log(`${rel(d.file)}:${d.line}: advice ${d.code} [${d.rule}] ${d.msg}`);   // 99, the advisory rows: never an error
    if (sigOut) for (const p of set.order) console.log(printSignature(sigs.get(p)!));
  } catch (e) {
    // a parse error is printed as the crate prints it: its line, and the code of the habit it reads like (99: JS_LOCAL, …), else PARSE
    bad++; const err = e as Error & { code?: string }; const m = /^(.*?): line (\d+): ([\s\S]*)$/.exec(err.message);
    console.log(m ? `${m[1].replace(process.cwd() + "/", "")}:${m[2]}: error ${err.code ?? "PARSE"} [07] ${m[3]}` : `${f}: parse error: ${err.message}`);
  }
}
process.exit(bad ? 1 : 0);
