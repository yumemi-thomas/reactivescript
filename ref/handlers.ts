// Seeded handlers over functions, records and lists (spec/14-analysis.md §9.6): statements that move a function that can
// reject and a source's list through closures, helpers, records, choices and JS functions, and call or change them. The
// expected verdict is what JavaScript does when the handler runs: a promise nothing handles (an `unhandledRejection`), a
// list another reader holds changed in place, a source read after the run wrote it, or none of these. `props.ts` varies how
// one use is written; here the program varies.
//
// A closure that nothing calls is called after the run (`$made`): one that would drop a promise or change a shared list is
// not run by this handler, but refusing it is no mistake, and it is counted apart.
//
// A failure is a refusal missed, the crate and ref/ disagreeing, or a checker crashing. A valid program refused is counted,
// apart when every code is a restriction's (restrictions.ts): the fixed run's counts are a ceiling.
//
// Usage: node --experimental-strip-types handlers.ts [--seed n] [--cases n] [--modules]
//        --limit s: the seconds a batch of 200 may take (60); past it the run fails, keeping the input and the child's state
//        (conform.ts). --modules puts the helpers in a module of their own (their signatures are read). NO_BUILD=1 skips cargo;
//        RXC=<binary>; VERBOSE=1 lists every valid program refused
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadModules } from "./src/modules.ts";
import { checkModules } from "./src/check.ts";
import { labels, restricted } from "./restrictions.ts";
import { conform } from "./conform.ts";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const arg = (name: string, d: number) => { const i = process.argv.indexOf(name); return i < 0 ? d : Number(process.argv[i + 1]); };
const seed = arg("--seed", 20261216), count = arg("--cases", 1500), modules = process.argv.includes("--modules");
const fixed = seed === 20261216 && count === 1500 && !modules;
/** The fixed run's valid programs refused: wrongly (a source named in a branch that never runs, `on ? a : on ? src : b`), and for
 *  how they are written. */
const CEILING = { refused: 1, written: 273 };
if (!process.env.NO_BUILD && !process.env.RXC) execFileSync("cargo", ["build", "--release", "--quiet", "--bin", "rxc"], { cwd: join(root, "compiler"), stdio: "inherit" });
const bin = process.env.RXC ?? join(root, "compiler/target/release/rxc");

type Var = { n: string; t: string };
type Rec = { go: () => unknown };
let s = seed >>> 0;
const rnd = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = <T>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)], chance = (p: number) => rnd() < p;
const api = `export error Refused
export fn save(name?: string): Promise<void> rejects(Refused)
export fn quiet(name?: string): void
export const roles: number[]
export type Opts = { go: () => Promise<void>; n: number }
export fn hostP(f: () => Promise<void>): void
export fn hostA(f: any): void
export fn opts(o: Opts): void
export fn thunk(o: () => Opts): void
export fn many(o: Opts[]): void
export fn takes(xs: number[]): void`;
const HELP: Record<string, [string, string]> = { id: ["fn id(x) => x", "const id = x => x"], call: ["fn call(f) => f()", "const call = f => f()"], mk: ["fn mk(f) => () => f()", "const mk = f => () => f()"], hold: ["fn hold(f) => ({ go: f, n: 1 })", "const hold = f => ({ go: f, n: 1 })"], cp: ["fn cp(xs) => [...xs]", "const cp = xs => [...xs]"], fst: ["fn fst(xs) => xs[0]", "const fst = xs => xs[0]"], unr: ["fn unr(o) => o.go", "const unr = o => o.go"], via: ["fn via(f) => call(f)", "const via = f => call(f)"], opt: ["fn opt(o) => ({ ...o, n: 2 })", "const opt = o => ({ ...o, n: 2 })"] };
let vars: Var[] = [], n = 0, used = new Set<string>();
const u = (h: string) => { used.add(h); if (h === "via") used.add("call"); return h; };
const of = (t: string) => vars.filter(v => v.t === t).map(v => v.n);
const E: Record<string, (d: number) => string> = { // type -> expression of bounded depth
  F: d => d <= 0 || chance(.35) ? pick([...of("F"), ...of("F"), "save", "quiet", "save"]) : pick([() => `() => ${E.F(d - 1)}()`, () => `(${E.R(d - 1)}).go`, () => `${u("mk")}(${E.F(d - 1)})`, () => `(on ? ${E.F(d - 1)} : ${E.F(d - 1)})`, () => `${u("id")}(${E.F(d - 1)})`, () => `${u("unr")}(${E.R(d - 1)})`, () => `(${E.LR(d - 1)})[0].go`, () => `(${E.F(d - 1)} ?? quiet)`, () => `() => { ${E.F(d - 1)}() }`, () => `() => { return ${E.F(d - 1)}() }`])(),
  R: d => d <= 0 || chance(.2) ? pick([...of("R"), ...of("R"), "{ go: quiet, n: 1 }", "{ go: save, n: 1 }"]) : pick([() => `{ go: ${E.F(d - 1)}, n: 1 }`, () => `{ ...${E.R(d - 1)}, n: 2 }`, () => `{ ...${E.R(d - 1)}, go: ${E.F(d - 1)} }`, () => `${u("hold")}(${E.F(d - 1)})`, () => `(on ? ${E.R(d - 1)} : ${E.R(d - 1)})`, () => `(${E.LR(d - 1)})[0]`, () => `${u("opt")}(${E.R(d - 1)})`, () => `(${E.LR(d - 1)}).at(0)`, () => `${u("id")}(${E.R(d - 1)})`])(),
  LR: d => d <= 0 || chance(.2) ? pick([...of("LR"), ...of("LR"), "[{ go: quiet, n: 1 }]"]) : pick([() => `[${E.R(d - 1)}]`, () => `[1, 2].map(k => (${E.R(d - 1)}))`, () => `[${E.R(d - 1)}, ${E.R(d - 1)}]`, () => `(${E.LR(d - 1)}).slice()`, () => `[...${E.LR(d - 1)}]`, () => `(${E.LR(d - 1)}).filter(q => true)`, () => `(${E.LR(d - 1)}).concat(${E.LR(d - 1)})`, () => `(${E.LR(d - 1)}).map(q => ({ ...q, n: 3 }))`])(),
  L: d => d <= 0 || chance(.3) ? pick([...of("L"), ...of("L"), ...of("L"), "src", "[1, 2]", "roles"]) : pick([() => `[...${E.L(d - 1)}]`, () => `${E.L(d - 1)}.slice()`, () => `(on ? ${E.L(d - 1)} : ${E.L(d - 1)})`, () => `${u("cp")}(${E.L(d - 1)})`, () => `${u("id")}(${E.L(d - 1)})`, () => `[${E.L(d - 1)}][0]`, () => `${u("fst")}([${E.L(d - 1)}])`, () => `${E.L(d - 1)}.map(k => k)`, () => `${E.L(d - 1)}.concat([3])`, () => `${E.L(d - 1)}.toSorted()`, () => `[...${E.L(d - 1)}].sort()`, () => `[${E.L(d - 1)}, [1]].flat()`, () => `[${E.L(d - 1)}].map(k => k)[0]`, () => `({ l: ${E.L(d - 1)} }).l`, () => `[1, 2].reduce((acc, k) => { acc.push(k); return acc }, [])`])(),
};
const paren = (e: string) => e.startsWith("{") ? `(${e})` : e;
const let_ = () => { const t = pick(["F", "R", "LR", "L", "L", "L"]), v = { n: "v" + n++, t }; const e = E[t](2); vars.push(v); return `let ${v.n} = ${e}`; };
const mut = () => { const l = chance(.8) && of("L").length ? pick(of("L")) : E.L(1); return pick([`${l}.push(9)`, `${l}.sort()`, `${l}.reverse()`, `${l}.unshift(0)`, `${l}.splice(0, 1)`, `${l}.pop()`]); };
const block = (d: number, k: number): string => { const keep = vars.length; const out: string[] = []; for (let i = 0; i < k; i++) out.push(stmt(d)); vars.length = keep; return out.join("; "); };
const stmt = (d: number): string => { const r = rnd();
  if (r < .34) return let_();
  if (r < .5) return mut();
  if (r < .58) return `src := ${of("L").length ? pick(of("L")) : E.L(1)}`;
  if (r < .64) return `${pick(["hostP", "hostP", "hostA"])}(${E.F(1)})`;
  if (r < .68) return `opts(${E.R(1)})`;
  if (r < .71) return chance(.5) ? `thunk(() => (${E.R(1)}))` : `many(${E.LR(1)})`;
  if (r < .75) return `takes(${E.L(1)})`;
  if (r < .78) return `${paren(E.F(1))}()`.replace(/^(\(\) =>.*)\(\)$/, "($1)()");
  if (r < .80) return `(${E.R(1)}).go()`;
  if (r < .82) return `${u(pick(["call", "via"]))}(${E.F(1)})`;
  if (d <= 0) return mut();
  if (r < .88) return `if (on) { ${block(d - 1, 2)} } else { ${block(d - 1, 1)} }`;
  if (r < .93) { const v = "k" + n++; return `for (const ${v} of [1, 2]) { ${block(d - 1, 2)} }`; }
  if (r < .96) { const f = "c" + n++; const b = block(d - 1, 2); return `let ${f} = () => { ${b} }; ${block(0, 1)}; ${f}()`; }
  if (r < .98) { const v = "q" + n++; const l = E.LR(1); vars.push({ n: v, t: "R" }); const b = block(0, 1); vars.pop(); return `(${l}).forEach(${v} => { ${b} })`; }
  return `[1, 2].forEach(k${n++} => { ${block(d - 1, 2)} })`;
};
const owner = new WeakMap<object, number>(), dropped = new Set<number>();
process.on("unhandledRejection", (r: { id: number }, p) => { dropped.add(owner.get(p) ?? r.id); });
const MUT = ["push", "pop", "shift", "unshift", "splice", "sort", "reverse"];
const proto = Array.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
const orig = Object.fromEntries(MUT.map(m => [m, proto[m]]));
/** Each `() => …` of a program given to `$made`, which keeps it: one nothing calls is called after the run. */
const kept = (js: string): string => {
  const at = js.indexOf("() => "); if (at < 0) return js;
  const body = at + 6, block = js[body] === "{"; let end = body, depth = 0;
  for (; end < js.length; end++) {
    const c = js[end];
    if ("([{".includes(c)) depth++;
    else if (depth === 0 && (",;:)]}".includes(c))) break;
    else if (")]}".includes(c) && --depth === 0 && block) { end++; break; }
  }
  const inner = block ? `{${kept(js.slice(body + 1, end - 1))}}` : kept(js.slice(body, end));
  return `${js.slice(0, at)}$made(() => ${inner})${kept(js.slice(end))}`;
};
const truth = (id: number, body: string, helps: string) => {
  let changed = false, stale = false, late = false, after = false, threw: string | undefined;
  const plain = body.replace(/src := ([^;}]+?)(?=;|\}|$)/g, "$src($1)");
  try { new Function(plain); } catch (e) { return { changed, stale, late, threw: String(e) }; }   // `() => { … }()` is no JavaScript
  for (const on of [true, false]) {
    const shared = new WeakSet<object>(), roles = [5, 4], src = [2, 1]; shared.add(src); shared.add(roles);
    for (const m of MUT) proto[m] = function (this: object, ...a: unknown[]) { if (shared.has(this)) { if (after) late = true; else changed = true; } return orig[m].apply(this, a); };
    const ok = (f: () => unknown) => { try { (f() as Promise<unknown> | undefined)?.catch?.(() => {}); } catch { } };
    let wrote = false; const made = new Set<() => unknown>();
    const env = {
      on, roles, get src() { if (wrote && !after) stale = true; return src; },
      $made: (f: () => unknown) => { const g = () => { made.delete(g); return f(); }; made.add(g); return g; },
      save: () => { const p = Promise.reject({ id }); owner.set(p, after ? -1 - id : id); return p; }, quiet: () => undefined, hostP: ok, hostA: (f: () => unknown) => { f(); }, opts: (o: Rec) => ok(o.go), thunk: (f: () => Rec) => ok(f().go), many: (os: Rec[]) => os.forEach(o => ok(o.go)), takes: () => {}, $src: (v: object) => { shared.add(v); wrote = true; },
    };
    const js = `with ($env) {\n${helps}\n${kept(plain)}\n}`;   // in a \`with\`: a name of the module is asked for where it is read
    try { new Function("$env", js)(env); } catch (e) { threw = String(e).slice(0, 100); }
    after = true;
    for (let k = 0; k < 20 && made.size; k++) { const [f] = made; try { let r = f() as unknown; for (let d = 0; d < 3 && typeof r === "function"; d++) r = r(); (r as Promise<unknown> | undefined)?.catch?.(() => {}); } catch { } }
    after = false;
    for (const m of MUT) proto[m] = orig[m];
  }
  return { changed, stale, late, threw };
};

type Case = { id: number; body: string; files: Record<string, string>; changed: boolean; stale: boolean; late: boolean };
const cases: Case[] = [], seen = new Set<string>();
let invalid = 0;
for (let i = 0; cases.length < count && i < count * 4; i++) {
  vars = []; n = 0; used = new Set();
  const body = Array.from({ length: 2 + Math.floor(rnd() * 4) }, () => stmt(1)).join("; ");
  if (seen.has(body) || body.length > 600) continue;
  seen.add(body);
  const names = Object.keys(HELP).filter(h => used.has(h)), fns = names.map(h => HELP[h][0]);
  const t = truth(i, body, names.map(h => HELP[h][1] + ";").join(""));
  if (t.threw !== undefined) { invalid++; continue; }   // a program that throws on its own says nothing
  const own = modules && names.length > 0;
  const main = `import {save, quiet, roles, hostP, hostA, opts, thunk, many, takes} from "./api.js"
${own ? `import { ${names.join(", ")} } from "./lib.rx"` : fns.join("\n")}
export default component App() {
  source note := ""
  source on := true
  source src := [2, 1]
  <button onClick={(e) => { ${body}; note := "y" }}>{note}</button>
}`;
  cases.push({ id: i, body, changed: t.changed, stale: t.stale, late: t.late, files: { "/app/api.d.rx": api, "/app/main.rx": main, ...(own ? { "/app/lib.rx": fns.map(f => "export " + f).join("\n") } : {}) } });
  if (i % 200 === 0) await new Promise(r => setTimeout(r, 5));
}
await new Promise(r => setTimeout(r, 200));   // the last promises' `unhandledRejection`

type Diag = { code: string; rule?: string; line: number };
const crate = new Map<number, { diags: Diag[]; crash?: string }>();
for (let i = 0; i < cases.length; i += 200) {
  const batch = cases.slice(i, i + 200).map(c => ({ id: String(c.id), entry: "/app/main.rx", files: c.files, spa: true }));
  for (const r of await conform(bin, batch, `handlers seed ${seed}${modules ? " modules" : ""} cases ${batch[0].id} to ${batch.at(-1)!.id}`, arg("--limit", 60))) crate.set(Number(r.id), { diags: r.diags ?? [], crash: r.error ?? r.panic });
}
let unsafe = 0, byForm = 0, missed = 0, parity = 0, crashed = 0, refused = 0, written = 0, uncalled = 0;
for (const c of cases) {
  let ref: Diag[] = [], crash: string | undefined;
  try { ref = checkModules(loadModules("/app/main.rx", p => c.files[p]), true).diags as Diag[]; } catch (e) { crash = String((e as Error).message); }
  const k = crate.get(c.id)!, want = dropped.has(c.id) ? "a promise nothing handles" : c.changed ? "a shared list changed" : c.stale ? "a source read after this run wrote it" : "";
  const said = labels(ref).join(",") || "accepted", theirs = labels(k.diags).join(",") || "accepted";
  if (crash !== undefined || k.crash !== undefined) { crashed++; console.log(`CRASH ${crash ?? k.crash}\n  ${c.body}`); continue; }
  if (said !== theirs) { parity++; console.log(`PARITY ref/ ${said}, crate ${theirs}\n  ${c.body}`); }
  if (want) {
    unsafe++;
    if (said === "accepted" || theirs === "accepted") { missed++; console.log(`MISSED (${want})\n  ${c.body}`); }
    else if (restricted(ref)) byForm++;
  } else if (said !== "accepted") {
    const idle = c.late || dropped.has(-1 - c.id);
    if (restricted(ref)) written++; else if (idle) uncalled++; else refused++;
    if (process.env.VERBOSE) console.log(`${restricted(ref) ? "FORM" : idle ? "UNCALLED" : "WRONG"} ${said}\n  ${c.body}`);
  }
}
const over = fixed && (refused > CEILING.refused || written > CEILING.written);
if (over) console.log(`more valid programs refused than the ceiling (${CEILING.refused} wrongly, ${CEILING.written} for their form)`);
console.log(`seed ${seed}${modules ? ", helpers in a module" : ""}: ${cases.length} handlers, ${unsafe} unsafe, ${missed} missed (${byForm} refused by a restriction alone); ${cases.length - unsafe} safe, ${refused} wrongly refused, ${uncalled} for a closure nothing calls, ${written} refused for their form; ${parity} parity differences, ${crashed} crashes; ${invalid} that throw on their own left out`);
process.exit(missed || parity || crashed || over ? 1 : 0);
