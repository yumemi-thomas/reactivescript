import { runCompiler } from "../tooling/rx-language-server/src/rxc-process.js";
import { installedFixture } from "./installed-fixture.ts";
// Direct safety controls. JavaScript executes the same bodies with observable
// effects. Recording writes also catches sort/fill on an already-sorted list.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { loadModules } from "./src/modules.ts";
import { checkModules } from "./src/check.ts";
import { printSignature } from "./src/signature.ts";
import { codeOf, labels, restricted } from "./restrictions.ts";

const api = `export error Refused
export fn save(name: string): Promise<void> rejects(Refused)
export fn quiet(name: string): Promise<void>
export const roles: string[]
export const maybe: ((name: string) => Promise<void>) | undefined
export fn host(f: any): void
export pure fn id(x: any): any
export fn put(xs: any, x: any): void`;
const lib = `export fn add(o) { o.list.push("y") }
export fn rev(xs) => xs.reverse()
export fn sorted(xs) => xs.slice().sort()
export fn spread(xs) => [...xs].sort()
export fn apply(f, x) => f(x)
export fn run(f) { f("a") }
export fn keep(xs, f) { xs.push(f) }`;
const entry = "/app/main.rx", names = "add, rev, sorted, spread, apply, run, keep";
const D = "REJECTION_DROPPED", M = "MUTATION_IN_PLACE";
type Files = Record<string, string>;
const source = { "/app/lib.rx": lib };
function input(body: string, view = false, from = "./lib.rx", files: Files = source): { id: string; entry: string; spa: boolean; files: Files } {
  return { id: from + " " + body, entry, spa: true, files: { ...files, "/app/api.d.rx": api,
    [entry]: `import {save, quiet, roles, maybe, host, id, put} from "./api.js"
import { ${names} } from "${from}"
export default component App(props: { items?: string[] }) {
  source src := ["z","a"]
  source note := ""
  ${view ? `<p>{${body}}</p>` : `<button onClick={(e) => { ${body}; note := "y" }}>{note}</button>`}
}` } };
}
function observe(body: string) {
  let dropped = false, changed = false;
  for (const present of [false, true]) {
    const list = () => new Proxy(["a", "z"], { set(o, k, v) { changed = true; return Reflect.set(o, k, v); } });
    const quiet = () => Promise.resolve();
    function host(v: any): void {
      if (typeof v === "function") host(v(undefined, undefined, present));
      else if (v?.list && v?.go) v.list.push(v.go);
      else if (v && typeof v[Symbol.iterator] === "function" && typeof v !== "string") for (const item of v) host(item);
      else if (v && typeof v === "object") for (const item of Object.values(v)) host(item);
    }
    const env = { e: present ? {} : undefined, props: { items: present ? ["x"] : undefined },
      maybe: present ? quiet : undefined, save() { dropped = true; return quiet(); }, quiet, src: list(), roles: list(),
      host, id: (v: any) => v, put: (xs: any, f: any) => (xs.list ?? xs).push(f.go ?? f),
      add: (o: { list: string[] }) => o.list.push("y"), rev: (xs: string[]) => xs.reverse(),
      sorted: (xs: string[]) => xs.slice().sort(), spread: (xs: string[]) => [...xs].sort(),
      apply: (f: Function, x: any) => f(x), run: (f: Function) => f("a"), keep: (xs: any[], f: any) => xs.push(f) };
    new Function(...Object.keys(env), body)(...Object.values(env));
  }
  return dropped ? D : changed ? M : null;
}
const calls = [
  'for (const f of [save]) { f("a") }', 'for (const f of [quiet]) { f("a") }',
  'let go = (fs) => { for (const f of fs) { f("a") } }; go([save])',
  '(e ? save : quiet)("a")', '(e && save)?.("a")', '[save, quiet][e ? 0 : 1]("a")',
  '(e ? quiet : quiet)("a")', 'quiet("a")', '(maybe?.bind(null) ?? save)("a")', '(maybe?.bind(null) ?? quiet)("a")',
  '[quiet].constructor.of(save)[0]("a")', '({ __proto__: { go: save } }).go("a")',
  '[quiet].concat.call(save)[0]("a")', 'id(save)("a")', '[save].forEach(f => { f("a") })',
  'let xs = [quiet]; [save].forEach(xs.push.bind(xs)); xs[1]("a")',
  'let xs = [quiet]; put(xs, save); xs[1]("a")', 'let xs = [quiet]; put(xs, quiet); xs[1]("a")',
  ...["quiet", "save"].flatMap(fn => [
    `let xs = [quiet]; put({list: xs}, ${fn}); xs[1]("a")`,
    `let xs = [quiet]; put(xs, {go: ${fn}}); xs[1]("a")`,
    `let xs = [quiet]; host(() => ({list: xs, go: ${fn}})); xs[1]("a")`,
    `let xs = [quiet]; host((a, b, c) => { xs.push(c ? ${fn} : quiet) }); xs[1]("a")`,
  ]),
  ...["[".repeat(15) + "() => { xs.push(save) }" + "]".repeat(15), '[[[[[() => { xs.push(save) }]]]]]', '() => () => { xs.push(save) }', '[() => { xs.push(save) }].values()']
    .map(v => `let xs = [quiet]; host(${v}); xs[1]("a")`),
];
const views = ['(props.items?.slice() ?? roles).reverse()', '(props.items?.slice() ?? roles.slice()).reverse()',
  '[[[roles]]].flat(2)[0].reverse()', '[[[roles.slice()]]].flat(2)[0].reverse()', 'id(roles).reverse()'];
const shared = ['rev(roles)', 'add({list: roles})', 'apply(ys => ys.reverse(), roles)', 'sorted(roles)', 'spread(roles)', 'sorted(src)', 'spread(src)'];
const forwarded = ['run(save)', 'let xs = [quiet]; keep(xs, save); xs[1]("a")', 'let xs = [quiet]; keep(xs, save)'];

export async function controls(bin: string) {
  const run = (xs: ReturnType<typeof input>[]) => JSON.parse(runCompiler(bin, ["conform"], { input: JSON.stringify(xs), maxBuffer: 1 << 26 }));
  const ref = (files: Files) => checkModules(loadModules(entry, p => files[p]), true);
  const initial = input('quiet("a")');
  // The helpers' module changes its parameters in place, on purpose: what their callers are told is the question here. Its
  // own refusals (W-1b, one for each of the three) are left out of every verdict.
  const site = (d: any) => JSON.stringify([d.code, d.line, d.msg ?? d.message]);
  const helpers = ref(initial.files).diags;
  assert.deepEqual(helpers.map(d => d.code), ["LIST_NOT_OWN", "LIST_NOT_OWN", "LIST_NOT_OWN"]);
  const own = new Set(helpers.map(site)), verdict = (ds: any[]) => ds.filter(d => !own.has(site(d)));
  const sig = run([initial])[0].sigs["/app/lib.rx"];
  assert.equal(sig, printSignature(ref(initial.files).sigs.get("/app/lib.rx")!));
  assert.match(sig, /rx-signature=16$/m);
  assert.doesNotMatch(sig, /rx-basis/);
  // A standalone declaration cannot assert the generated proof that a fn is fixed.
  const old = sig.replace(/ rx-signature=16$/m, "").replace(/: fixed\b/g, ":").replace(/:$/gm, "").replace(/ mutates\(\[[^\]]*\]\)$/gm, "");
  const installed = (text: string) => installedFixture("kit", { index: text });
  // The historical compiler also printed a different Value shape. Keep a
  // byte-for-byte fixture so compatibility cannot drift with today's printer.
  const legacy = readFileSync(new URL("./soundness/focused/legacy.d.rx", import.meta.url), "utf8");
  const cases = [...calls.map(x => input(x)), ...views.map(x => input(x, true))];
  const imports: [string, Files][] = [["./lib.rx", source], ["./barrel.rx", { ...source, "/app/barrel.rx": `export { ${names} } from "./lib.rx"` }]];
  for (const text of [old, sig]) imports.push(["./lib.rx", { "/app/lib.d.rx": text }]);
  imports.push(["kit", installed(sig)], ["./barrel.rx", { ...installed(sig), "/app/barrel.rx": `export { ${names} } from "kit"` }]);
  for (const [from, files] of imports) {
    for (const body of [...shared, ...forwarded]) cases.push(input(body, shared.includes(body), from, files));
  }
  const answers = run(cases), told = (ds: any[]) => ds.map(d => [d.code, d.line, d.msg ?? d.message]);
  const known = new Set<string>(JSON.parse(readFileSync(new URL("./soundness/focused/controls.json", import.meta.url), "utf8")).map((x: string[]) => JSON.stringify(x)));
  const seen = new Set<string>(), unlisted: string[] = [];
  const tell = (x: string[]) => { const key = JSON.stringify(x); seen.add(key); if (!known.has(key)) unlisted.push(key); };
  for (const [i, c] of cases.entries()) {
    const k = answers[i], r = ref(c.files), body = c.id.slice(c.id.indexOf(" ") + 1);
    const want = observe(body);
    assert.equal(k.error ?? k.panic, undefined, c.id);
    assert.deepEqual(told(k.diags), told(r.diags), c.id);
    // a fault JavaScript shows is refused, by the rule's own code unless controls.json says which other; a valid program
    // is refused only where controls.json says so: for how it is written (SYNTAX), or wrongly (FP)
    const codes = labels(verdict(k.diags));
    if (want) assert.ok(codes.length, `${c.id}: ${want} missed`);
    if (want ? !codes.some(l => codeOf(l) === want) : codes.length) tell([want ? "OTHER" : restricted(verdict(k.diags)) ? "SYNTAX" : "FP", c.id, codes.join(",")]);
  }
  for (const k of unlisted) console.log("not in controls.json: " + k);
  for (const k of known) if (!seen.has(k)) console.log("in controls.json, and no longer so: " + k);
  assert.equal(unlisted.length, 0);
  assert.equal(seen.size, known.size);
  // A package built by another version of the compiler, the one before this included, is told of as such.
  const stale = (v: number, more = "") => sig.replace("rx-signature=16", `rx-signature=${v}${more}`);
  const by = (v: number) => new RegExp(`/kit/dist/index\\.rx: its signature was printed by another version of the compiler \\(rx-signature=${v}, this one reads 16\\): rebuild the package`);
  for (const [text, said] of [[old, /[Rr]ebuild the package/], [legacy, /[Rr]ebuild the package/], [stale(15), by(15)], [stale(14), by(14)], [stale(13), by(13)], [stale(12), by(12)], [stale(11), by(11)], [stale(10), by(10)], [stale(9), by(9)], [stale(8), by(8)], [stale(7), by(7)], [stale(6), by(6)], [stale(5), by(5)], [stale(4), by(4)], [stale(3), by(3)], [stale(2, ' rx-basis=[["rev",["proven"]]]'), by(2)], [stale(99), by(99)], [old.split("\n")[0] + "\nexport pure fn rev(xs)", /rebuild the package/]] as const) {
    for (const from of ["kit", "./barrel.rx"]) {
      const c = input("rev(roles)", true, from, { ...installed(text), "/app/barrel.rx": `export { ${names} } from "kit"` });
      assert.match(run([c])[0].error, said);
      assert.throws(() => ref(c.files), said);
    }
  }
  // Wait for the continuation before reading the list. An immediate
  // synchronous read would throw before the callback ran.
  for (const value of ["save", "quiet"]) {
    const body = `let xs = [quiet]; await quiet("a").then(() => { xs.push(${value}) }); xs[1]("a")`;
    const c = input("");
    c.files[entry] = c.files[entry].replace(/  <button.*/, `  action go() { ${body} }\n  <button onClick={go}>{note}</button>`);
    let dropped = false;
    await new Function("save", "quiet", `return (async () => { ${body} })()`)(() => { dropped = true; }, () => Promise.resolve());
    const k = run([c])[0], r = ref(c.files);
    // a list changed from a callback a JS function runs later is refused whatever it is given (W-1b)
    assert.deepEqual(told(k.diags), told(r.diags), body);
    for (const ds of [k.diags, r.diags]) assert.ok(verdict(ds).some((d: any) => d.code === "LIST_NOT_OWN" || dropped && d.code === D), body);
  }
  // A generated signature says the same of a declared or drafted JS function behind it after a barrel or installation.
  for (const kind of ["declared", "drafted", "unknown"]) {
    const c = input('run()("a")');
    const dep = "/app/wrapped.d.rx";
    c.files["/app/lib.rx"] = 'import { save } from "./wrapped.js"\nfn inner() => save\nexport fn run() => inner()';
    c.files[entry] = c.files[entry].replace(names, "run");
    if (kind !== "unknown") c.files[dep] = (kind === "drafted" ? "//@ generated test\n" : "") + api;
    const direct = run([c])[0];
    assert.equal(direct.error, undefined);
    const wrapped = direct.sigs["/app/lib.rx"];
    assert.equal(wrapped, printSignature(ref(c.files).sigs.get("/app/lib.rx")!));
    const pkg = input('run()("a")', false, "./barrel.rx", { ...installed(wrapped), "/app/barrel.rx": 'export { run } from "kit"' });
    pkg.files[entry] = pkg.files[entry].replace(names, "run");
    for (const item of [c, pkg]) {
      const result = run([item])[0], checked = ref(item.files);
      assert.deepEqual(told(result.diags), told(checked.diags));
      if (kind !== "unknown") for (const ds of [result.diags, checked.diags]) assert.ok(ds.some((d: any) => d.code === D));
    }
  }
  // Independent statements in either order, and an edited module checked again: the same refusals of the same calls.
  const checkOrder = (body: string) => {
    const c = input(body), told = (ds: any[]) => verdict(ds).map(d => [d.code, d.msg ?? d.message]).sort();
    assert.deepEqual(told(run([c])[0].diags), told(ref(c.files).diags));
    return told(ref(c.files).diags);
  };
  const before = checkOrder('save("a"); quiet("a")');
  assert.deepEqual(before.map(([code]) => code), [D]);
  assert.deepEqual(checkOrder('quiet("a"); save("a")'), before);
  assert.deepEqual(checkOrder('quiet("a")'), []);
  console.log(`${cases.length} JavaScript controls plus legacy and unknown-version rebuild checks passed`);
}
