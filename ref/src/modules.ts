// 09-modules: a program is a set of `.rx` modules. The loader resolves each `.rx` import to a path, parses every module once,
// and orders them dependencies first (MO-1). A cycle is refused (MO-5): signatures are computed in that order.
import { ABI } from "../compile/abi.ts";
import { createHash } from "node:crypto";
import { parseProgram, parseDeclarations, ParseError, typeNames, type JsDecl } from "./parse.ts";
import type { Program } from "./ast.ts";
import type { Diagnostic } from "./errors.ts";
import type { ModSig } from "./check.ts";
import { parseSignature, SignatureError, VERSION } from "./signature.ts";
import { tsCandidates, tsTypes } from "./shapes.ts";
import { ContractRows, CONTRACT_ROWS, DeclarationRows } from "./contract.ts";

export type ModuleSet = { entry: string; programs: Map<string, Program>; order: string[]; diags: Diagnostic[]; declarations?: Map<string, JsDecl[]>; signatures?: Map<string, ModSig>; declarationIds?: Map<string, string>; generated?: Set<string>; draftsAdvice?: string; packageTrust?: string[] };   // draftsAdvice: MO-8l (revised 2026-12-14 after review), the package.json (or flag) that chose `drafts: "advice"`; absent, a refusal resting on a draft's undecided default is refused   // generated: MO-8l, the declarations that are generated drafts (`//@ generated` on their first line)   // declarationIds: SV-5a, `packageRelative`   // declarations: MO-8, by `.d.rx` path; signatures: MO-9, by `.rx` path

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
function packageTarget(fromFile: string, spec: string, read: (path: string) => string | undefined, native: boolean, server: boolean, types = false, artifact = false): string | undefined {
  const conditions = new Set(["solid", server ? "node" : "browser", "import", "default"]);
  const seg = spec.split("/"); const n = spec.startsWith("@") ? 2 : 1;
  if (seg.length < n || seg.some(x => !x || x === "." || x === ".." || x.includes("\\"))) return undefined;
  const pkg = seg.slice(0, n).join("/"); const sub = seg.length > n ? "./" + seg.slice(n).join("/") : ".";
  const dirs = fromFile.split("/").slice(0, -1);
  const min = fromFile.startsWith("/") ? 1 : 0;
  // A self-reference belongs to the nearest package scope. Do not
  // accidentally resolve it to a dependency with the same name.
  let own: string | undefined;
  for (let i = dirs.length; i >= min && dirs[i - 1] !== "node_modules"; i--) {
    const file = [...dirs.slice(0, i), "package.json"].join("/");
    const manifest = read(file);
    if (manifest === undefined) continue;
    try {
      const scope = JSON.parse(manifest);
      if (scope?.name === pkg && scope.exports != null) own = file;
    } catch {}
    break;
  }
  for (let i = dirs.length; i >= min; i--) {
    if (own === undefined && dirs[i - 1] === "node_modules") continue;
    const manifest = own ?? [...dirs.slice(0, i), "node_modules", pkg, "package.json"].join("/");
    const pj = read(manifest);
    if (pj === undefined) continue;
    let json: any; try { json = JSON.parse(pj); } catch { return undefined; }
    if (!json || typeof json !== "object") return undefined;
    const pick = (t: unknown, need = native): string | undefined => {
      // An explicit null blocks later conditions. Arrays may still provide a fallback.
      if (t === null) return "";
      if (typeof t === "string") return need || types ? undefined : t;
      if (Array.isArray(t)) {
        let blocked = false;
        for (const x of t) { const r = pick(x, need); if (r) return r; if (r === "") blocked = true; }
        return blocked ? "" : undefined;
      }
      if (t && typeof t === "object") {
        if (need && "reactivescript" in t) return pick(t.reactivescript, false);
        if (types && typeof (t as any).types === "string") return (t as any).types;   // MO-10c: beside the `types` file
        for (const [k, v] of Object.entries(t)) if (conditions.has(k)) { const r = pick(v, need); if (r !== undefined) return r; } }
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
      if (!target?.startsWith("./") || !target.endsWith(".rx") || target.slice(2).split("/").some(x => !x || x === "." || x === ".." || x === "node_modules" || x.includes("\\"))) {
        // MO-6d: a row that names no native module but a JS file with its declaration beside it (MO-10c) is that declared
        // JS module; an explicit null, or an undeclared file, stays unavailable
        if (target === undefined && [false, true].some(t => { const declared = packageTarget(fromFile, spec, read, false, server, t); return declared !== undefined && read(declared) !== undefined; })) return undefined;
        return "";
      }
      return joinPath(manifest, target);
    }
    if (!target) return undefined;
    if (artifact) return joinPath(manifest, target);
    if (types) { const file = joinPath(manifest, target); return /\.d\.[mc]?ts$/.test(file) ? file.replace(/\.d\.[mc]?ts$/, "") + ".d.rx" : undefined; }
    return joinPath(manifest, target).replace(/\.(m?js|cjs|jsx|ts|tsx)$/, "") + ".d.rx";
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
  if (native !== undefined) return native && read(native) !== undefined ? native : undefined;
  return jsDeclaration(fromFile, spec, read, server);
}
function shippedDeclaration(fromFile: string, spec: string, read: (path: string) => string | undefined, server: boolean): string | undefined {
  const shipped = packageTarget(fromFile, spec, read, false, server);
  if (shipped !== undefined && read(shipped) !== undefined) return shipped;
  const typed = packageTarget(fromFile, spec, read, false, server, true);
  return typed !== undefined && read(typed) !== undefined ? typed : undefined;
}
function jsDeclaration(fromFile: string, spec: string, read: (path: string) => string | undefined, server: boolean): string | undefined {
  const seg = spec.split("/"); const n = spec.startsWith("@") ? 2 : 1; if (seg.length < n || seg.some(x => !x || x === "." || x === "..")) return undefined;
  const dirs = fromFile.split("/").slice(0, -1); const lo = fromFile.startsWith("/") ? 1 : 0;
  const up = (rel: string): string | undefined => { for (let i = dirs.length; i >= lo; i--) { const f = [...dirs.slice(0, i), rel].join("/"); if (read(f) !== undefined) return f; } return undefined; };
  const shared = seg.slice(0, n).join("/").replace(/^@/, "").replace("/", "__"); const sub = seg.slice(n).join("/") || "index";
  const declared = up(`rx-types/${spec}.d.rx`) ?? shippedDeclaration(fromFile, spec, read, server) ?? up(`node_modules/@rx-types/${shared}/${sub}.d.rx`);
  if (declared) return declared;
  const manifest = `${seg.slice(0, n).join("/")}/package.json`;
  const installed = up(`node_modules/${manifest}`);
  if (!installed) return up(`node_modules/.rx-types/${spec}.d.rx`);
  const draft = `${installed.slice(0, -manifest.length)}.rx-types/${spec}.d.rx`;
  return read(draft) !== undefined ? draft : undefined;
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

/** MO-8 (2026-12-21): a declaration file's rows with the types it imports, and the ones those are made of, written among them
 *  as if the author had copied them: every rule that reads a declared type then reads these. The crate's `with_types`. */
function withTypes(file: string, rows: JsDecl[], read: (path: string) => string | undefined, pkg: boolean, busy: string[] = []): JsDecl[] {
  if (!rows.some(d => d.kind === "from")) return rows;
  const types = (rows: JsDecl[]) => new Map(rows.flatMap(d => d.kind === "type" && d.text !== undefined ? [[d.name, d.text] as const] : []));
  const words = (t: string) => t.trim().split(/\s+/).join(" ");
  const own = new Set(rows.flatMap(d => d.kind === "from" ? [] : [d.name])), all = types(rows);
  return rows.flatMap((row): JsDecl[] => {
    if (row.kind !== "from") return [row];
    const { name, line } = row, from = row.path!, fail = (why: string): never => { throw new ParseError(`line ${line}: ${why}`); };
    if (pkg) fail(`a package's declaration holds its own types: write ${name} here`);
    const at = besideDeclaration(file, from, read), src = read(at) ?? fail(`${from} has no declaration beside it to import ${name} from`);
    const path = [...busy, file];
    if (path.includes(at)) fail(`${[...path, at].map(p => p.split("/").pop()).join(" → ")} is a cycle of type imports: declare ${name} in one of them, or in a third`);
    let there: Map<string, string>;
    try { there = types(withTypes(at, parseDeclarations(src), read, false, path)); }
    catch (e) { if (!(e instanceof ParseError)) throw e; return fail(`${from}: ${e.message}`); }
    if (!there.has(name)) fail(`${from} declares no type ${name}`);
    const out: JsDecl[] = [], work = [name];
    while (work.length) {
      const n = work.pop()!, text = there.get(n);
      if (text === undefined) { if (own.has(n)) fail(`${from}'s ${name} is made of a ${n} it does not declare, and this file declares one`); continue; }
      if (words(text) === `type ${n}`) fail(`${from} takes ${n} from its TypeScript module: write the type here`);
      const mine = all.get(n);
      if (mine !== undefined && words(mine) === words(text)) continue;
      if (mine !== undefined) fail(`${from}'s ${n}, which ${name} is made of, is not this file's ${n}: rename one`);
      if (own.has(n)) fail(`this file declares ${n}, and ${from} a type ${n}: rename one`);
      all.set(n, text);
      work.push(...typeNames(text).filter(w => w !== n));
      out.push({ kind: "type", name: n, line, text });
    }
    return out;
  });
}

/** Load `entry` and everything it imports from `.rx`. `read` returns a module's source, or undefined when there is none. */
export function loadModules(entry: string, read: ((path: string) => string | undefined) & { realpath?: (path: string) => string }, server = false): ModuleSet {
  const canonical = (path: string) => read.realpath?.(path) ?? path;
  // An external declaration can describe more than one installation.
  function jsKey(from: string, spec: string): string | undefined {
    const shipped = shippedDeclaration(from, spec, read, server);
    if (shipped !== undefined) return canonical(shipped);
    const js = packageTarget(from, spec, read, false, server, false, true);
    if (js && read(js) !== undefined) return canonical(js) + ".d.rx";
    const declared = jsDeclaration(from, spec, read, server);
    return declared && canonical(declared);
  }
  function resolveLink(base: string, specs: string[]): string | undefined {
    for (const [i, spec] of specs.entries()) {
      const native = packageTarget(base, spec, read, true, server);
      if (native === undefined && i + 1 === specs.length) return jsKey(base, spec);
      if (!native || read(native) === undefined) return undefined;
      base = canonical(native).replace(/\.d\.rx$/, ".rx");
    }
    return base;
  }
  const sha = (text: string) => createHash("sha256").update(text).digest("hex");
  const checked = new Set<string>(), hashes = new Map<string, string>(), trust = new Set<string>();
  function hash(file: string) {
    if (!hashes.has(file)) {
      const text = read(file);
      if (text === undefined) return undefined;
      hashes.set(file, sha(text));
    }
    return hashes.get(file);
  }
  function validate(importer: string, request: string) {
    const folder = server ? "server" : "browser";
    const stack: [string, string, Record<string, string>?][] = [[importer, request]];
    while (stack.length) {
      const [from, spec, expected] = stack.pop()!;
      // The code is the crate's (`src/modules.rs`): a stale package is no parse failure.
      const stale = (why: string): never => { throw Object.assign(new ParseError(from + " imports " + spec + ": " + why +
        ". Rebuild the package and its dependents with rxc build --lib (dependencies first)"), { code: "STALE_PACKAGE" }); };
      const target = packageTarget(from, spec, read, true, server);
      if (!target?.endsWith(".d.rx") || read(target) === undefined) return stale("missing native signature");
      const file = canonical(target);
      const split = file.lastIndexOf("/dist/");
      if (split < 0) stale("missing native dist contract");
      const root = file.slice(0, split) + "/dist/", stem = file.slice(split + 6, -5), entry = stem + ".js";
      const artifact = packageTarget(from, spec, read, false, server, false, true);
      if (!artifact || read(artifact) === undefined) return stale("missing target artifact");
      if (canonical(artifact) !== root + folder + "/" + entry) stale("wrong target artifact");
      if (expected && Object.keys(expected).length) {
        const rows = new ContractRows(file, read(file)!, read);
        for (const [key, row] of Object.entries(expected)) {
          const now = rows.digest(key);
          if (now !== row) stale((now !== undefined || key.includes("#") ? "its contract changed for" : "it no longer exports") + " `" + key.slice(key.indexOf("#") + 1) + "`, which it was built against");
        }
      }
      if (checked.has(file)) continue;
      checked.add(file);
      if (!read(file)?.split("\n", 1)[0].split(/\s+/).includes("rx-signature=" + VERSION)) stale("missing or incompatible signature version");
      let contract;
      try { contract = JSON.parse(read(root + stem + ".rx.json") ?? ""); } catch { stale("missing or invalid native contract"); }
      const row = contract?.[folder];
      if (!Array.isArray(row?.files) || !row.dependencies || !Array.isArray(contract.trust)) stale("missing or invalid native contract");
      if (contract.abi !== ABI || contract.signature !== hash(file)) stale("runtime ABI or signature mismatch");
      if (contract.rows !== CONTRACT_ROWS) stale("its contract was written by an earlier rxc, before the rows held the TypeScript declarations and its JS dependencies' declarations");
      if (!row.files.includes(entry)) stale("unbound entry artifact");
      if (!read(artifact)?.split(/\r?\n/).includes("// rx-entry " + folder + " " + contract.signature)) stale("target entry was built for a different signature or target");
      for (const name of row.files) {
        if (typeof name !== "string") return stale("invalid artifact path");
        if (name.includes("\\") || name.split("/").some(k => !k || k === "." || k === ".." || k === "node_modules")) stale("invalid artifact path");
        if (read(root + folder + "/" + name) === undefined) stale("missing " + folder + "/" + name);
      }
      // contract rows 3: each installed JS declaration it was checked against, found as its own modules would find it now,
      // says what it said then for every name it imports (and the declared names those mention)
      if (row.declarations !== undefined && (typeof row.declarations !== "object" || row.declarations === null)) stale("missing or invalid native contract");
      for (const [dep, declared] of Object.entries((row.declarations ?? {}) as Record<string, { rows: Record<string, string>; generated?: boolean }>)) {
        if (!declared?.rows || typeof declared.rows !== "object") stale("missing or invalid native contract");
        const found = jsDeclaration(root + folder + "/" + entry, dep, read, server);
        if (found === undefined) { if (declared.generated) continue; stale(`it was checked against a declaration of ${dep} that is no longer installed`); }
        let rows: DeclarationRows;
        try { rows = new DeclarationRows(read(found!) ?? ""); } catch { return stale(`the declaration of ${dep} it was checked against no longer reads as one`); }
        for (const [name, was] of Object.entries(declared.rows)) {
          const now = rows.digest(name);
          if (now !== was) stale(`the declaration of ${dep} ${now !== undefined ? "changed for" : "no longer declares"} \`${name}\`, which it was checked against`);
        }
      }
      // Keep both equal and distinct installations as this entry checked them.
      const installs = new Map<string, string[]>();
      if (row.identities !== undefined && !Array.isArray(row.identities)) stale("invalid dependency paths");
      for (const group of row.identities ?? []) {
        if (!Array.isArray(group) || !group.length) stale("invalid dependency paths");
        const first = group[0];
        for (const path of group) {
          if (!Array.isArray(path) || !path.length || path.some((s: unknown) => typeof s !== "string")) stale("invalid dependency path");
          const target = resolveLink(file, path) ?? stale("missing dependency " + path.join(" → "));
          const split = target.lastIndexOf("/dist/");
          const key = split < 0 ? target : target.slice(0, split);
          const other = installs.get(key);
          if (other && other !== first) stale(other.join(" → ") + " and " + path.join(" → ") + " now resolve to one installation");
          if (!other && path !== first) stale(first.join(" → ") + " and " + path.join(" → ") + " now resolve to different installations");
          installs.set(key, first);
        }
      }
      for (const js of contract.trust) trust.add(spec + " → " + js);
      for (const [dep, rows] of Object.entries(row.dependencies as Record<string, Record<string, string>>)) {
        if (!rows || typeof rows !== "object") return stale("missing or invalid native contract");
        stack.push([canonical(artifact), dep, rows]);
      }
    }
  }
  const programs = new Map<string, Program>(); const order: string[] = []; const diags: Diagnostic[] = []; const declarations = new Map<string, JsDecl[]>(); const signatures = new Map<string, ModSig>(); const wireIds = new Map<string, string>();   /* SV-5a: each declared error class's wire id (`id#Name`), and the declaration it is */ const declarationIds = new Map<string, string>(); const generated = new Set<string>();
  const typeDeps: string[] = [];
  const state = new Map<string, "busy" | "done">();
  /** The TypeScript file a relative import names, its types and those of the files they come from among `declarations`. */
  const typescript = (importer: string, from: string): string | undefined => {
    const find = (importer: string, from: string) => tsCandidates(from).map(c => joinPath(importer, c)).find(p => read(p) !== undefined);
    const first = find(importer, from);
    if (first === undefined) return undefined;
    const work = [first];
    while (work.length) {
      const file = work.pop()!;
      if (declarations.has(file)) continue;
      const rows = tsTypes(read(file)!);
      for (const row of rows) if (row.kind === "from" && row.path !== undefined) {
        const found = row.path.startsWith(".") ? find(file, row.path) : undefined;
        row.path = found ?? "";
        if (found !== undefined) work.push(found);
      }
      declarations.set(file, rows);
    }
    return first;
  };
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
          // Keep a missing native import out of the unchecked JS fallback.
          d.resolved = native || d.from;
          diags.push({ code: "MODULE_NOT_FOUND", rule: "MO-6", file: path, line: d.line, msg: "no ReactiveScript export " + d.from + " for this target" });
          continue;
        }
        const file = canonical(native);
        if (file.endsWith(".d.rx")) {
          const key = file.slice(0, -5) + ".rx";
          d.resolved = key;
          if (!signatures.has(key)) {
            const stale = (message: string) => Object.assign(new ParseError(message), { code: "STALE_PACKAGE" });
            const links = new Map<string, string>();
            for (const line of text.split("\n")) if (line.startsWith("// rx-link ")) {
              const invalid = () => stale(key + ": malformed package link");
              let data;
              try { data = JSON.parse(line.slice(11)); } catch { throw invalid(); }
              if (!Array.isArray(data) || data.length !== 2 || typeof data[0] !== "string" || !/^rxdep[0-9]+\/$/.test(data[0]) || links.has(data[0]) || !Array.isArray(data[1]) || !data[1].length) throw invalid();
              if (data[1].some((spec: unknown) => typeof spec !== "string")) throw invalid();
              const base = resolveLink(key, data[1]);
              if (!base) throw stale(key + ": missing ReactiveScript dependency " + data[1].join(" → "));
              links.set(data[0], base);
            }
            try { signatures.set(key, parseSignature(text, key, links)); }
            catch (e) { if (e instanceof SignatureError) throw stale(e.message); throw e; }
          }
          validate(path, d.from);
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
          const ds = withTypes(dts, parseDeclarations(src), read, bare);
          // SV-5a: the declaration's identity; two that would name an error class alike are not told apart
          const id = packageRelative(dts, read);
          if (d.from.startsWith(".")) for (const x of ds) {
            if (x.kind !== "error") continue;
            const key = `${id}#${x.name}`; const other = wireIds.get(key);
            if (other !== undefined) throw Object.assign(new ParseError(`the error class ${x.name} would be sent to the client as "${key}", and so would the one ${other} declares: neither is in a package with a name, so nothing tells them apart — give the package.json above one of them a "name" (SV-5a)`), { code: "DUPLICATE_WIRE_ID" });
            wireIds.set(key, dts);
          }
          if (src.startsWith("//@ generated ")) generated.add(dts);   // MO-8l
          declarations.set(dts, ds); declarationIds.set(dts, id);
        } catch (e) { if (e instanceof ParseError) throw Object.assign(new ParseError(`${dts}: ${e.message}`), { code: e.code }); throw e; } } }
        const ds = declarations.get(dts);
        if (ds && d.typeOnly) for (const n of d.names) if (!ds.some(x => x.kind === "type" && x.name === n.name))
          diags.push({ code: "NOT_EXPORTED", rule: "MO-6", line: d.line, file: path, msg: d.from + " does not export type " + n.name });
        if (bare && ds?.some(x => x.kind === "error" || x.kind === "context")) d.declaredKey = jsKey(path, d.from);
        if (ds) { d.declared = dts; d.declaredErrors = ds.filter(x => x.kind === "error").map(x => x.name); const ef = ds.flatMap(x => x.kind === "error" && x.fields ? [[x.name, x.fields]] : []); if (ef.length) d.declaredErrorFields = Object.fromEntries(ef); d.declaredPure = ds.filter(x => x.kind === "fn" && x.pure).map(x => x.name); d.declaredSide = Object.fromEntries(ds.flatMap(x => x.kind === "fn" && x.side ? [[x.name, x.side]] : [])); }
        else if (d.typeOnly && d.from.startsWith(".")) d.declared = typescript(path, d.from);   // C-3, O-4b (2026-12-19): the TypeScript file its types are declared in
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
    if (signatures.get(path)?.types?.has(name)) return true;
    return programs.get(path)?.decls.some(d =>
      d.k === "typedecl" ? d.exported && d.name === name :
      d.k === "import" && d.reexport && d.names.some(n => n.alias === name && (d.resolved ? hasType(d.resolved, n.name, seen) : d.typeOnly))) ?? false;
  };
  for (const file of order) for (const d of programs.get(file)!.decls) {
    if (d.k !== "import" || !d.typeOnly || !d.resolved || !(programs.has(d.resolved) || signatures.has(d.resolved))) continue;
    for (const { name } of d.names) if (!hasType(d.resolved, name))
      diags.push({ code: "NOT_EXPORTED", rule: "MO-6", file, line: d.line, msg: d.from + " does not export type " + name });
  }
  const draftsAdvice = draftsPolicy(entry, read);
  return { entry, programs, order, diags, declarations, signatures, packageTrust: [...trust].sort(), declarationIds, generated, ...(draftsAdvice !== undefined ? { draftsAdvice } : {}) };
}

/** MO-8l (revised 2026-12-14 after review): the nearest package.json above the entry (not past `node_modules`) that says
 *  `"reactivescript": { "drafts": … }` decides; `"advice"` answers that file, anything else or none answers undefined
 *  (refused). Mirrors compiler/src/modules.rs `drafts_policy`. */
export function draftsPolicy(entry: string, read: (path: string) => string | undefined): string | undefined {
  const dirs = entry.split("/").slice(0, -1);
  const lo = entry.startsWith("/") ? 1 : 0;
  for (let i = dirs.length; i >= lo; i--) {
    if (i > 0 && dirs[i - 1] === "node_modules") break;
    const f = [...dirs.slice(0, i), "package.json"].join("/");
    const text = read(f);
    if (text === undefined) continue;
    let json: any; try { json = JSON.parse(text); } catch { continue; }
    const d = json?.reactivescript?.drafts;
    if (d !== undefined) return d === "advice" ? f : undefined;
  }
  return undefined;
}

/** One program with no `.rx` imports — the common case, and every scenario before 09. */
export function singleModule(p: Program, entry = "main.rx"): ModuleSet { return { entry, programs: new Map([[entry, p]]), order: [entry], diags: [] }; }
