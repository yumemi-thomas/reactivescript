// 09-modules: a program is a set of `.rx` modules. The loader resolves each `.rx` import to a path, parses every module once,
// and orders them dependencies first (MO-1). A cycle is refused (MO-5): signatures are computed in that order.
import { parseProgram, parseDeclarations, ParseError, type JsDecl } from "./parse.ts";
import type { Program } from "./ast.ts";
import type { Diagnostic } from "./errors.ts";
import type { ModSig } from "./check.ts";
import { parseSignature, SignatureError } from "./signature.ts";

export type ModuleSet = { entry: string; programs: Map<string, Program>; order: string[]; diags: Diagnostic[]; declarations?: Map<string, JsDecl[]>; signatures?: Map<string, ModSig>; declarationIds?: Map<string, string> };   // declarationIds: SV-5a, `packageRelative`   // declarations: MO-8, by `.d.rx` path; signatures: MO-9, by `.rx` path

/** The entry finishes the first value DFS. Later roots are checked only for type dependencies. */
export function runtimeOrder(set: ModuleSet): string[] {
  return set.order.slice(0, set.order.indexOf(set.entry) + 1);
}

export const isRx = (from: string) => /\.rx$/.test(from);

/** POSIX-style join and normalisation, for module keys (no file system involved). */
export function joinPath(fromFile: string, rel: string): string {
  const base = fromFile.split("/").slice(0, -1);
  const parts = rel.startsWith("/") ? [] : base;
  for (const seg of rel.split("/")) { if (seg === "" || seg === ".") continue; if (seg === "..") { if (parts.length && parts[parts.length - 1] !== "..") parts.pop(); else parts.push(".."); } else parts.push(seg); }
  return (rel.startsWith("/") ? "/" : "") + parts.join("/");
}

/** MO-10c: the file a package import resolves to, as a bundler finds it — `node_modules` up from the importer, the package's
 *  `exports` (a subpath, then the first of its conditions that a Solid build sets, in the package's order; `*` patterns),
 *  else `module` or `main`. Its declaration is beside it: the same name, `.d.rx`. */
export function packageDeclaration(fromFile: string, spec: string, read: (path: string) => string | undefined): string | undefined {
  return packageTarget(fromFile, spec, read, false, false);
}
function packageTarget(fromFile: string, spec: string, read: (path: string) => string | undefined, native: boolean, server: boolean): string | undefined {
  const conditions = new Set(["solid", server ? "node" : "browser", "import", "default"]);
  const seg = spec.split("/"); const n = spec.startsWith("@") ? 2 : 1;
  if (seg.length < n || seg.some(x => !x || x === "." || x === ".." || x.includes("\\"))) return undefined;
  const pkg = seg.slice(0, n).join("/"); const sub = seg.length > n ? "./" + seg.slice(n).join("/") : ".";
  const dirs = fromFile.split("/").slice(0, -1);
  for (let i = dirs.length; i >= (fromFile.startsWith("/") ? 1 : 0); i--) {
    const root = [...dirs.slice(0, i), "node_modules", pkg].join("/"); const pj = read(root + "/package.json"); if (pj === undefined) continue;
    let json: any; try { json = JSON.parse(pj); } catch { return undefined; }
    const pick = (t: unknown, need = native): string | undefined => {
      if (typeof t === "string") return need ? undefined : t;
      if (Array.isArray(t)) { for (const x of t) { const r = pick(x, need); if (r) return r; } return undefined; }
      if (t && typeof t === "object") {
        if (need && "reactivescript" in t) return pick(t.reactivescript, false);
        for (const [k, v] of Object.entries(t)) if (conditions.has(k)) { const r = pick(v, need); if (r) return r; } }
      return undefined;
    };
    let target: string | undefined;
    const ex = json.exports;
    const advertised = (v: any): boolean => !!v && typeof v === "object" && ("reactivescript" in v || Object.values(v).some(advertised));
    if (native && !advertised(ex)) return undefined;
    if (ex !== undefined) {
      const map: Record<string, unknown> | null = typeof ex === "object" && ex && !Array.isArray(ex) && Object.keys(ex).some(k => k.startsWith(".")) ? ex : null;
      if (!map) target = sub === "." ? pick(ex) : undefined;
      else if (sub in map) target = pick(map[sub]);
      else {                                                                               // Node's PATTERN_KEY_COMPARE: the longest part before `*` wins, then the longest key
        let best: string | undefined;
        for (const k of Object.keys(map)) { const star = k.indexOf("*"); if (star < 0 || k.lastIndexOf("*") !== star) continue; const pre = k.slice(0, star), post = k.slice(star + 1); if (sub.startsWith(pre) && sub.endsWith(post) && sub.length >= k.length && (best === undefined || star > best.indexOf("*") || (star === best.indexOf("*") && k.length > best.length))) best = k; }
        if (best !== undefined) { const star = best.indexOf("*"), post = best.length - star - 1; const t = pick(map[best]); if (t) target = t.split("*").join(sub.slice(star, sub.length - post)); }
      }
    } else target = sub === "." ? (typeof json.module === "string" ? json.module : typeof json.main === "string" ? json.main : "./index.js") : sub;
    if (native) {
      if (!target?.startsWith("./") || !target.endsWith(".rx") || target.slice(2).split("/").some(x => !x || x === "." || x === ".." || x === "node_modules" || x.includes("\\"))) return "";
      return joinPath(root + "/package.json", target);
    }
    if (!target) return undefined;
    return joinPath(root + "/package.json", target).replace(/\.(m?js|cjs|jsx|ts|tsx)$/, "") + ".d.rx";
  }
  return undefined;
}

/** MO-8k: where a package import's declaration is found, first match wins:
 *  1. the project's, `rx-types/<spec>.d.rx` in the importer's directory or one above it (it overrides a shipped one);
 *  2. the package's own, beside the file the import resolves to (MO-10c);
 *  3. a shared one, `node_modules/@rx-types/<scope>__<name>/<subpath or index>.d.rx`, as `@types` is for TypeScript;
 *  4. a generated one, `node_modules/.rx-types/<spec>.d.rx`, which the tooling drafts from the package's types (MO-8l).
 *  Undefined when none exists (the import is then what R-io-4 and R-f-8 say). */
export function declarationFor(fromFile: string, spec: string, read: (path: string) => string | undefined, server = false): string | undefined {
  const native = packageTarget(fromFile, spec, read, true, server);
  if (native) return native;
  return jsDeclaration(fromFile, spec, read, server);
}
function jsDeclaration(fromFile: string, spec: string, read: (path: string) => string | undefined, server: boolean): string | undefined {
  const seg = spec.split("/"); const n = spec.startsWith("@") ? 2 : 1; if (seg.length < n || seg.some(x => !x || x === "." || x === "..")) return undefined;
  const dirs = fromFile.split("/").slice(0, -1); const lo = fromFile.startsWith("/") ? 1 : 0;
  const up = (rel: string): string | undefined => { for (let i = dirs.length; i >= lo; i--) { const f = [...dirs.slice(0, i), rel].join("/"); if (read(f) !== undefined) return f; } return undefined; };
  const shared = seg.slice(0, n).join("/").replace(/^@/, "").replace("/", "__"); const sub = seg.slice(n).join("/") || "index";
  const shipped = packageTarget(fromFile, spec, read, false, server);
  return up(`rx-types/${spec}.d.rx`) ?? (shipped !== undefined && read(shipped) !== undefined ? shipped : undefined) ?? up(`node_modules/@rx-types/${shared}/${sub}.d.rx`) ?? up(`node_modules/.rx-types/${spec}.d.rx`);
}

/** SV-5a (ruled 2026-11-22): what a declared error class is identified by. It is read from the declaration's own place and
 *  nothing else — not the entry, not the checkout — so a server and a client name it alike whatever each was built from,
 *  wherever. First match wins:
 *  1. the nearest folder above `file` whose package.json has a name: that name, then the path below it
 *     (`shop/src/err.d.rx`); a package.json with no name (a `{"type":"module"}` scope) is passed over;
 *  2. the nearest folder above `file` with a package.json: the path below it (`err.d.rx`, `lib/err.d.rx`);
 *  3. with none above: the file's own name.
 *  A folder's own name, or any folder above the package, is never part of it, so it holds no machine path. An unnamed
 *  package has nothing to tell its classes from another unnamed one's: two declarations that would name a class alike in
 *  one program are refused where they are loaded (`loadModules`), not told apart by where the build started. */
export function packageRelative(file: string, read: (path: string) => string | undefined): string {
  const pj = (dir: string) => dir === "" ? "package.json" : `${dir}/package.json`;
  const segs = file.split("/"); const lo = file.startsWith("/") ? 1 : 0; const mine: [string, string | null | undefined][] = [];   // nearest first: [folder, name | null (unnamed) | undefined (none)]
  for (let i = segs.length - 1; i >= lo; i--) {
    const dir = segs.slice(0, i).join("/"); const text = read(pj(dir));
    let name: string | null | undefined = undefined;
    if (text !== undefined) { name = null; try { const v = JSON.parse(text); if (typeof v?.name === "string" && v.name) name = v.name; } catch { /* unnamed */ } }
    mine.push([dir, name]);
  }
  const below = (dir: string): string | undefined => dir === "" ? (file.startsWith("/") ? undefined : file) : file.startsWith(dir + "/") ? file.slice(dir.length + 1) : undefined;
  const named = mine.find(([, n]) => typeof n === "string");
  if (named) { const r = below(named[0]); if (r !== undefined) return `${named[1]}/${r}`; }
  const own = mine.find(([, n]) => n !== undefined);
  const r = own ? below(own[0]) : undefined;
  return r ?? segs[segs.length - 1];
}

/** MO-8 (revised 2026-11-21 after review): the `.d.rx` that declares a relative JS import, first that exists wins: `./x.mjs`,
 *  `./x.cjs` and `./x.jsx` by `x.mjs.d.rx` (`x.cjs.d.rx`, `x.jsx.d.rx`), the file's whole name, then by `x.d.rx`; `./x.js`
 *  and `./x.ts` by `x.d.rx`; anything else by its name and `.d.rx`. When none exists, the last. */
export function declarationNames(from: string): string[] {
  const m = /^(.*)\.(mjs|cjs|jsx|tsx|mts|cts)$/.exec(from); if (m) return [`${from}.d.rx`, `${m[1]}.d.rx`];   // TypeScript's are JavaScript's (RFC 23, revised 2026-11-22)
  return [from.replace(/\.(js|ts)$/, "") + ".d.rx"];
}
export function besideDeclaration(importer: string, from: string, read: (path: string) => string | undefined): string {
  const paths = declarationNames(from).map(n => joinPath(importer, n));
  return paths.find(p => read(p) !== undefined) ?? paths[paths.length - 1];
}

/** Load `entry` and everything it imports from `.rx`. `read` returns a module's source, or undefined when there is none. */
export function loadModules(entry: string, read: ((path: string) => string | undefined) & { realpath?: (path: string) => string }, server = false): ModuleSet {
  const canonical = (path: string) => read.realpath?.(path) ?? path;
  const programs = new Map<string, Program>(); const order: string[] = []; const diags: Diagnostic[] = []; const declarations = new Map<string, JsDecl[]>(); const signatures = new Map<string, ModSig>(); const wireIds = new Map<string, string>();   /* SV-5a: each declared error class's wire id (`id#Name`), and the declaration it is */ const declarationIds = new Map<string, string>();
  const typeDeps: string[] = [];
  const state = new Map<string, "busy" | "done">();
  const visit = (path: string, stack: string[]) => {
    if (state.get(path) === "done") return;
    const src = read(path);
    if (src === undefined) return;                                    // reported at the import that names it
    let p: Program;
    try { p = parseProgram(src); } catch (e) { if (e instanceof ParseError) throw Object.assign(new ParseError(`${path}: ${e.message}`), { code: e.code }); throw e; }
    programs.set(path, p); state.set(path, "busy");
    for (const d of p.decls) {
      if (d.k !== "import") continue;
      if (d.names.length && /^\.{1,2}(\/|$)/.test(d.from)) {
        const base = d.from.replace(/\/+$/, "");
        const leaf = base.split("/").pop()!;
        const candidates = leaf === "." || leaf === ".." || base !== d.from ? [base + "/index"] : leaf.includes(".") ? [] : [base, base + "/index"];
        for (const candidate of candidates) {
          const pathBase = joinPath(path, candidate);
          if (read(pathBase + ".rx") !== undefined || read(pathBase + ".d.rx")?.split("\n", 1)[0].includes("signature (09-modules MO-3)")) {
            d.from = candidate + ".rx"; break;
          }
        }
      }
      const bare = !d.from.startsWith(".") && !d.from.startsWith("/");
      const native = bare ? packageTarget(path, d.from, read, true, server) : undefined;
      let source: string | undefined;
      if (native !== undefined) {
        const text = native ? read(native) : undefined;
        if (text === undefined) {
          diags.push({ code: "MODULE_NOT_FOUND", rule: "MO-6", file: path, line: d.line, msg: "no ReactiveScript export " + d.from + " for this target" });
          continue;
        }
        const file = canonical(native);
        if (file.endsWith(".d.rx")) {
          const key = file.slice(0, -5) + ".rx";
          d.resolved = key;
          if (!signatures.has(key)) {
            const links = new Map<string, string>();
            for (const line of text.split("\n")) if (line.startsWith("// rx-link ")) {
              const invalid = () => new ParseError(key + ": malformed package link");
              let data;
              try { data = JSON.parse(line.slice(11)); } catch { throw invalid(); }
              if (!Array.isArray(data) || data.length !== 2 || typeof data[0] !== "string" || !data[0].startsWith("rxdep") || !data[0].endsWith("/") || !Array.isArray(data[1]) || !data[1].length) throw invalid();
              let base = key;
              for (const spec of data[1]) {
                if (typeof spec !== "string") throw invalid();
                const target = packageTarget(base, spec, read, true, server);
                if (!target || read(target) === undefined) throw new ParseError(key + ": missing ReactiveScript dependency " + spec);
                base = canonical(target);
              }
              links.set(data[0], base);
            }
            try { signatures.set(key, parseSignature(text, key, links)); }
            catch (e) { if (e instanceof SignatureError) throw new ParseError(e.message); throw e; }
          }
          continue;
        }
        source = file;
      }
      if (d.reexport && !d.typeOnly && !source && !isRx(d.from)) {
        diags.push({ code: "MODULE_NOT_FOUND", rule: "MO-6", file: path, line: d.line, msg: "a re-export requires an .rx module: " + d.from }); continue;
      }
      const pkgDts = !source && !isRx(d.from) && bare ? jsDeclaration(path, d.from, read, server) : undefined;   // MO-8k, MO-10c
      if (!isRx(d.from) && (d.from.startsWith(".") || pkgDts)) {             // MO-8: a JS module with a declaration file beside it
        const dts = pkgDts ?? besideDeclaration(path, d.from, read);
        if (!declarations.has(dts)) { const src = read(dts); if (src !== undefined) { try {
          const ds = parseDeclarations(src);
          // SV-5a: the declaration's identity; two that would name an error class alike are not told apart
          const id = packageRelative(dts, read);
          if (d.from.startsWith(".")) for (const x of ds) {
            if (x.kind !== "error") continue;
            const key = `${id}#${x.name}`; const other = wireIds.get(key);
            if (other !== undefined) throw Object.assign(new ParseError(`the error class ${x.name} would be sent to the client as "${key}", and so would the one ${other} declares: neither is in a package with a name, so nothing tells them apart — give the package.json above one of them a "name" (SV-5a)`), { code: "DUPLICATE_WIRE_ID" });
            wireIds.set(key, dts);
          }
          declarations.set(dts, ds); declarationIds.set(dts, id);
        } catch (e) { if (e instanceof ParseError) throw Object.assign(new ParseError(`${dts}: ${e.message}`), { code: e.code }); throw e; } } }
        const ds = declarations.get(dts);
        if (ds && d.typeOnly) for (const n of d.names) if (!ds.some(x => x.kind === "type" && x.name === n.name))
          diags.push({ code: "NOT_EXPORTED", rule: "MO-6", line: d.line, file: path, msg: d.from + " does not export type " + n.name });
        if (ds) { d.declared = dts; d.declaredErrors = ds.filter(x => x.kind === "error").map(x => x.name); const ef = ds.flatMap(x => x.kind === "error" && x.fields ? [[x.name, x.fields]] : []); if (ef.length) d.declaredErrorFields = Object.fromEntries(ef); d.declaredPure = ds.filter(x => x.kind === "fn" && x.pure).map(x => x.name); d.declaredSide = Object.fromEntries(ds.flatMap(x => x.kind === "fn" && x.side ? [[x.name, x.side]] : [])); }
        continue;
      }
      if (!source && !isRx(d.from)) continue;
      const to = source ?? joinPath(path, d.from); d.resolved = to;
      if (!d.typeOnly && state.get(to) === "busy") { diags.push({ code: "MODULE_CYCLE", rule: "MO-5", line: d.line, file: path, msg: `${[...stack, path].slice(stack.indexOf(to) >= 0 ? stack.indexOf(to) : 0).concat(to).join(" → ")}: modules may not import each other in a cycle (signatures are computed dependencies first)` }); continue; }
      if (state.get(to) !== "done" && !signatures.has(to) && read(to) === undefined) {   // MO-9: no body — its signature, read in place
        const sig = read(to.replace(/\.rx$/, ".d.rx"));
        if (sig !== undefined) { try { signatures.set(to, parseSignature(sig, to)); } catch (e) { if (e instanceof SignatureError) throw new ParseError(e.message); throw e; } continue; }
      }
      if (signatures.has(to)) continue;
      if (state.get(to) !== "done" && read(to) === undefined) { diags.push({ code: "MODULE_NOT_FOUND", rule: "MO-6", line: d.line, file: path, msg: `no module ${d.from} (from ${path})` }); continue; }
      if (d.typeOnly) { typeDeps.push(to); continue; }
      visit(to, [...stack, path]);
    }
    state.set(path, "done"); order.push(path);
  };
  visit(entry, []);
  // Only value edges participate in initialization. Finish each value DFS before starting another.
  for (const path of typeDeps) visit(path, []);
  const hasType = (path: string, name: string, seen = new Set<string>()): boolean => {
    const key = path + "#" + name;
    if (seen.has(key)) return false;
    seen.add(key);
    if (signatures.get(path)?.exports.get(name)?.kind === "type") return true;
    return programs.get(path)?.decls.some(d =>
      d.k === "typedecl" ? d.exported && d.name === name :
      d.k === "import" && d.reexport && d.typeOnly && d.names.some(n => n.alias === name && (!d.resolved || hasType(d.resolved, n.name, seen)))) ?? false;
  };
  for (const file of order) for (const d of programs.get(file)!.decls) {
    if (d.k !== "import" || !d.typeOnly || !d.resolved || !(programs.has(d.resolved) || signatures.has(d.resolved))) continue;
    for (const { name } of d.names) if (!hasType(d.resolved, name))
      diags.push({ code: "NOT_EXPORTED", rule: "MO-6", file, line: d.line, msg: d.from + " does not export type " + name });
  }
  return { entry, programs, order, diags, declarations, signatures, declarationIds };
}

/** One program with no `.rx` imports — the common case, and every scenario before 09. */
export function singleModule(p: Program, entry = "main.rx"): ModuleSet { return { entry, programs: new Map([[entry, p]]), order: [entry], diags: [] }; }
