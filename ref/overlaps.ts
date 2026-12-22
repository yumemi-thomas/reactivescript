// Seeded actions that overlap (spec/06-stores.md AC-1h): actions that guess, write, await, loop, launch and call each other,
// each started twice, and each two of them, before the first has ended. What is expected is what Solid does: the program is run once with
// each start waiting for the one before, and again with the starts overlapping and the answers in several orders. A counter
// that ends lower than one start after the other is a lost update, and a checker that accepts it has missed one.
//
// A refusal where no order lost anything is counted: the orders tried are not all there are, and the checker does not know
// which ones can happen, so the fixed run's count is a ceiling.
//
// Usage: node --experimental-strip-types --conditions=browser --conditions=development overlaps.ts [--seed n] [--cases n] [--modules]
//        --modules puts every action but the last in a module of its own (their signatures are read)
//        --shapes: --modules, and each of them where the last action is a component's that has the others through a record, a
//        hook, props, closures or a context, of its module and of another: what it does is the same, so what loses is refused there
//        too, and the two checkers agree
//        RXC=<binary>; VERBOSE=1 lists every program refused where nothing was lost
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadModules } from "./src/modules.ts";
import { checkModules } from "./src/check.ts";
import { parseStmts } from "./src/parse.ts";
import { conform } from "./conform.ts";
import { Oracle, flush, resetErrorHalt, resetScopes } from "./oracle/lower.ts";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const arg = (name: string, d: number) => { const i = process.argv.indexOf(name); return i < 0 ? d : Number(process.argv[i + 1]); };
const seed = arg("--seed", 20261222), count = arg("--cases", 400), shapes = process.argv.includes("--shapes"), modules = shapes || process.argv.includes("--modules");
/** The default run's programs refused where no order tried loses anything, in one module and in two. */
const CEILING = [0, 6];
const bin = process.env.RXC ?? join(root, "compiler/target/release/rxc");
process.on("unhandledRejection", () => {});
let s = seed >>> 0;
const rnd = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = <T>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)], chance = (p: number) => rnd() < p;

const SHARED = ["on", "busy", "flag", "seen"], NAMES = ["a0", "a1", "a2", "a3"];
type Program = { actions: string[]; starts: string[]; waits: boolean[] };
/** One program: the actions in order, each calling only those before it, so no run is without end. */
function program(): Program {
  const actions: string[] = [], waits: boolean[] = [];
  let asks = 0;
  const total = 1 + Math.floor(rnd() * 3);
  for (let i = 0; i <= total; i++) {
    let awaits = false;
    // with --modules the last action is this module's and writes its sources, the others are the library's and write theirs
    const own = modules && i === total, [on, busy, flag, seen] = SHARED.map(x => own ? "my" + x : x), COUNTERS = !modules ? ["n", "m"] : own ? ["n"] : ["m"];
    const ask = () => { awaits = true; return `await fetch(k + "-${asks++}") catch (e) => ""`; };
    const count = () => { const c = pick(COUNTERS); return pick([`${c} := ${c} + 1`, `${c} := ${c} + 1`, `${c} := ${c} + 1`, `let v${asks} = ${c} + 1; ${c} := v${asks++}`, `${c} := v => v + 1`, `${c} := latest ${c} + 1`]); };
    const call = (wait: boolean): string => {
      if (!i) return ask();
      const j = Math.floor(rnd() * i), to = `${NAMES[j]}(k + "-${asks++}")`;
      if (waits[j]) awaits ||= wait;
      return waits[j] && wait ? `await ${to}` : to;
    };
    const stmt = (d: number): string => {
      const r = rnd();
      if (r < .26) return ask();
      if (r < .5) return count();
      if (r < .72) return call(chance(.75));
      if (r < .79) return `guess ${busy} := true`;
      if (r < .85) return `${flag} := 5`;
      if (r < .88) return `onFlush(() => { ${seen} := 7 })`;
      if (d > 0) return count();
      if (r < .91) { const f = asks++; return `for (const x${f} of ["p", "q"]) { let k = x${f} + "-${f}"; ${stmt(1)}; ${stmt(1)} }`; }
      if (r < .95) return `if (${on}) { ${stmt(1)} } else { ${stmt(1)} }`;
      if (r < .96) return `action { ${count()} }`;
      if (r < .975) { awaits = true; return `action { ${ask()}; ${stmt(1)} }`; }
      return `try { ${stmt(1)} } catch (e) { ${seen} := 8 }`;
    };
    const body = Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => stmt(0)).join("; ");
    actions.push(`action ${NAMES[i]}(k: string) { ${body} }`); waits.push(awaits);
  }
  const pre = chance(.2) ? pick(modules ? ["guess mybusy := true; ", "myflag := 6; ", "n := v => v + 1; "] : ["guess busy := true; ", "flag := 6; ", `${pick(["n", "m"])} := v => v + 1; `]) : "";
  return { actions, waits, starts: actions.map((_, i) => `${i === total ? pre : ""}${NAMES[i]}("A")`) };
}
const VIEW = `<p>{n} {m}</p>`;
const flags = (of: string) => `source ${of}on := true\nsource ${of}busy := false\nsource ${of}flag := 0\nsource ${of}seen := 0`;
const files = (p: Program): Record<string, string> => {
  const handlers = p.starts.map(l => `<button onClick={() => { ${l} }}>go</button>`).join("\n");
  const app = (body: string) => `export default component App() {\n${body}\n<div>${VIEW}\n${handlers}</div>\n}\n`;
  if (!modules) return { "/app/main.rx": app(`source n := 0\nsource m := 0\n${flags("")}\n${p.actions.join("\n")}`) };
  const lib = p.actions.slice(0, -1);
  return { "/app/lib.rx": `export source m := 0\n${flags("")}\n${lib.map(a => "export " + a).join("\n")}\n`,
    "/app/main.rx": `import { m, ${NAMES.slice(0, lib.length).join(", ")} } from "./lib.rx"\n${app(`source n := 0\n${flags("my")}\n${p.actions.at(-1)}`)}` };
};

/** The same program where the last action, a component's, reaches the others through something: what it does is the same, so the
 *  verdict is. Checked only: how a name is reached changes nothing of what runs. */
type Shape = (p: Program) => Record<string, string>;
const reach = (p: Program, at: string) => p.actions.at(-1)!.replace(/\ba[0-3]\((?=k \+)/g, x => at + x);
const lib = (p: Program) => `source m := 0\n${flags("")}\n${p.actions.slice(0, -1).join("\n")}`, names = (p: Program) => NAMES.slice(0, p.actions.length - 1);
const own = (p: Program, at: string) => `source n := 0\n${flags("my")}\n${reach(p, at)}\n<div>{n}<button onClick={() => { ${p.starts.at(-1)} }}>go</button></div>`;
const others = (p: Program, at = "") => `<div>{${at}m}{${at}on}{${at}busy}{${at}flag}{${at}seen}${p.starts.slice(0, -1).map(l => `<button onClick={() => { ${at}${l} }}>go</button>`).join("")}</div>`;
const comp = (name: string, params: string, body: string) => `component ${name}(${params}) {\n${body}\n}\n`, app = (body: string) => "export default " + comp("App", "", body);
const all = (p: Program) => `{ m, on, busy, flag, seen, ${names(p).join(", ")} }`;
const type = (p: Program) => `{ ${names(p).map((n, i) => `${n}: (k: string) => ${p.waits[i] ? "Promise<void>" : "void"}`).join("; ")} }`;
const wide = (p: Program) => type(p).replace("{", "{ m: number; on: boolean; busy: boolean; flag: number; seen: number;");
const child = (p: Program) => comp("Child", `props: ${type(p)}`, own(p, "props.")), one = (t: string) => ({ "/app/main.rx": t });
const SHAPES: Record<string, Shape> = {
  record: p => one(app(`${lib(p)}\napi = ${all(p)}\n${own(p, "api.").replace(/<div>.*/, x => `<div>${x}${others(p)}</div>`)}`)),
  hook: p => one(`fn useLib() {\n${lib(p)}\n${all(p)}\n}\n${app(`c = useLib()\n${own(p, "c.").replace(/<div>.*/, x => `<div>${x}${others(p, "c.")}</div>`)}`)}`),
  props: p => one(child(p) + app(`${lib(p)}\n<div><Child ${names(p).map(n => `${n}={${n}}`).join(" ")} />${others(p)}</div>`)),
  closures: p => one(child(p) + app(`${lib(p)}\n<div><Child ${names(p).map(n => `${n}={k => ${n}(k)}`).join(" ")} />${others(p)}</div>`)),
  context: p => one(`context ctx: ${wide(p)}\n${comp("Child", "", `c = use ctx\n${own(p, "c.")}`)}${app(`${lib(p)}\nprovide ctx = ${all(p)}\n<div><Child />${others(p)}</div>`)}`),
  "module's record": p => ({ "/app/lib.rx": `${lib(p).replace(/^(source m|action)/gm, "export $1")}\n`, ...one(`import { m, ${names(p).join(", ")} } from "./lib.rx"\n${app(`api = { ${names(p).join(", ")} }\n${own(p, "api.").replace(/<div>.*/, x => `<div>${x}{m}</div>`)}`)}`) }),
  "module's hook": p => ({ "/app/lib.rx": `export fn useLib() {\n${lib(p)}\n${all(p)}\n}\n`, ...one(`import { useLib } from "./lib.rx"\n${app(`c = useLib()\n${own(p, "c.").replace(/<div>.*/, x => `<div>${x}${others(p, "c.")}</div>`)}`)}`) }),
  "module's component": p => ({ "/app/ui.rx": "export " + child(p), ...one(`import { Child } from "./ui.rx"\n${app(`${lib(p)}\n<div><Child ${names(p).map(n => `${n}={${n}}`).join(" ")} />${others(p)}</div>`)}`) }),
  "module's context": p => ({ "/app/ctx.rx": `export context ctx: ${wide(p)}\nexport ${comp("Provider", "props", `${lib(p)}\nprovide ctx = ${all(p)}\n<div>${others(p)}{props.children}</div>`)}`, ...one(`import { ctx, Provider } from "./ctx.rx"\n${comp("Child", "", `c = use ctx\n${own(p, "c.")}`)}${app("<Provider><Child /></Provider>")}`) }),
};

const settle = async () => { for (let i = 0; i < 2; i++) { await new Promise(r => setImmediate(r)); flush(); } };
/** The counters after the starts, each before `order` lets an answer in; `serial`: one start is over before the next. */
async function run(files: Record<string, string>, launch: string[], order: "serial" | "first" | "last" | "second" | "mixed" | "one", before?: string): Promise<number[] | undefined> {
  resetErrorHalt(); resetScopes();
  const o = new Oracle(loadModules("/app/main.rx", f => files[f]), [...launch, ...before ? [before] : []].map(l => parseStmts(l)));
  try {
    flush(); await settle();
    if (before) { o.runStmts(parseStmts(before), (o as any).rootScope, new Map()); flush(); await settle(); }
    const done = new Set<unknown>();
    const answer = async () => {
      for (let turn = 0; turn < 60; turn++) {
        const open = [...o.flights].filter(([, f]) => !done.has(f)); if (!open.length) return;
        const b = open.filter(([k]) => k.startsWith("B"));
        const [, f] = order === "last" ? open.at(-1)! : order === "second" ? b[0] ?? open[0] : order === "mixed" ? open[turn % open.length] : open[0];
        done.add(f); f.resolve("x"); await settle();
      }
      throw new Error("no end");
    };
    for (const l of launch) { o.runStmts(parseStmts(l), (o as any).rootScope, new Map()); flush(); await settle(); if (order === "serial") await answer(); }
    await answer();
    if (o.asyncError) throw o.asyncError;
    const got = /(\d+) (\d+)/.exec(o.frame().replace(/<[^>]*>/g, "")); return got ? [Number(got[1]), Number(got[2])] : undefined;
  } finally { try { o.dispose(); } catch { } resetErrorHalt(); }
}

type Case = { id: number; p: Program; files: Record<string, string>; lost: string };
const cases: Case[] = [], seen = new Set<string>(); let invalid = 0; const why = new Map<string, number>();
for (let i = 0; cases.length < count && i < count * 4; i++) {
  const p = program(), f = files(p), text = Object.values(f).join("\n");
  if (seen.has(text)) continue; seen.add(text);
  let lost = "";
  try {
    const off = modules ? [undefined] : /\(on\)/.test(text) ? [undefined, "on := false"] : [undefined];
    tried: for (const first of off) for (const a of p.starts) for (const b of p.starts) {
      const launch = [a, b.replace('("A")', '("B")')];
      const serial = await run(f, launch, "serial", first); if (!serial) throw new Error("no frame");
      // `one`: a cache hands both runs the same promises, so one answer resumes both
      for (const o of ["first", "last", "second", "mixed", "one"] as const) { const got = await run(f, o === "one" ? [a, b] : launch, o, first); if (got && got.some((v, j) => v < serial[j])) { lost = `${o}: ${got} for ${serial}, ${first ? first + "; " : ""}${launch.join(" / ")}`; break tried; } }
    }
  } catch (e) { invalid++; const m = String((e as Error).message).slice(0, 90); why.set(m, (why.get(m) ?? 0) + 1); continue; }
  cases.push({ id: i, p, files: f, lost });
}
const crate = new Map<number, string[]>();
for (let i = 0; i < cases.length; i += 200) for (const r of await conform(bin, cases.slice(i, i + 200).map(c => ({ id: String(c.id), entry: "/app/main.rx", files: c.files, spa: true })), `overlaps seed ${seed} from ${i}`)) crate.set(Number(r.id), r.error || r.panic ? ["CRASH"] : r.diags.map((d: { code: string }) => d.code).sort());
const tally = new Map<string, number>();
let unsafe = 0, missed = 0, needless = 0, other = 0, parity = 0;
for (const c of cases) {
  const ref = checkModules(loadModules("/app/main.rx", f => c.files[f]), true).diags.map(d => d.code).sort(), theirs = crate.get(c.id)!;
  if (ref.join() !== theirs.join()) { parity++; console.log(`PARITY ref/ ${ref.join() || "accepted"}, crate ${theirs.join() || "accepted"}\n${Object.values(c.files).join("\n")}`); }
  const text = `  ${c.p.actions.join("\n  ")}\n  starts: ${c.p.starts.join(", ")}`;
  tally.set(`${c.lost ? "loses" : "keeps"} ${[...new Set(ref)].join("+") || "accepted"}`, (tally.get(`${c.lost ? "loses" : "keeps"} ${[...new Set(ref)].join("+") || "accepted"}`) ?? 0) + 1);
  if (c.lost) { unsafe++; if (!ref.length) { missed++; console.log(`MISSED ${c.lost}\n${text}`); } }
  else if (ref.length) { if (ref.every(x => x === "LOST_UPDATE")) { needless++; if (process.env.VERBOSE) console.log(`NEEDLESS\n${text}`); } else other++; }
}
if (shapes) {
  const codes = (files: Record<string, string>) => checkModules(loadModules("/app/main.rx", f => files[f]), true).diags.map(d => d.code).sort();
  const runs = cases.flatMap(c => Object.entries(SHAPES).map(([shape, f]) => ({ c, shape, id: `${c.id} ${shape}`, files: f(c.p) }))), theirs = new Map<string, string[]>(), more = new Map<string, number>();
  for (let i = 0; i < runs.length; i += 400) for (const r of await conform(bin, runs.slice(i, i + 400).map(({ id, files }) => ({ id, entry: "/app/main.rx", files, spa: true })), `overlaps seed ${seed} shapes from ${i}`)) theirs.set(String(r.id), r.error || r.panic ? ["CRASH"] : r.diags.map((d: { code: string }) => d.code).sort());
  for (const { c, shape, id, files } of runs) {
    const ref = codes(files), got = theirs.get(id)!, text = Object.values(files).join("\n");
    if (ref.join() !== got.join()) { parity++; console.log(`PARITY in ${shape}: ref/ ${ref.join() || "accepted"}, crate ${got.join() || "accepted"}\n${text}`); }
    if (c.lost && !ref.length) { missed++; console.log(`MISSED in ${shape}: ${c.lost}\n${text}`); }
    if (!c.lost && ref.length && !crate.get(c.id)!.length) { more.set(shape, (more.get(shape) ?? 0) + 1); if (process.env.VERBOSE) console.log(`REFUSED only in ${shape}: ${ref}\n${text}`); }
  }
  console.log(`${Object.keys(SHAPES).length} shapes of each: ${runs.length} programs; refused only there, where nothing was lost: ${[...more].map(([k, v]) => `${k} ${v}`).join(", ") || "none"}`);
}
if (process.env.VERBOSE) for (const [m, k] of [...why, ...[...tally].sort((a, b) => b[1] - a[1])]) console.log(`${k} ${m}`);
console.log(`seed ${seed}: ${cases.length} programs, ${unsafe} lose an update, ${missed} missed; ${cases.length - unsafe} lose none, ${needless} refused as LOST_UPDATE, ${other} for another reason; ${parity} parity differences; ${invalid} left out`);
const over = seed === 20261222 && count === 400 && needless > CEILING[modules ? 1 : 0];
if (over) console.log(`more refused where nothing was lost than the ceiling, ${CEILING}`);
process.exit(missed || parity || over ? 1 : 0);
