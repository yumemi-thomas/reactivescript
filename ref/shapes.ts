// One change, in every shape a program gives it (spec/06-stores.md AC-1d, AC-1h). A few calls and writes run in one click. The same
// ones are written with names of the component, of a module, of a hook, of a record, of a context, of props, and of these
// through another component or another module. What a name is reached through says nothing of what it does, so the verdict is
// the same for each: refused where the click, in one change, ends otherwise than its statements would one after the other.
//
// What is expected comes from a model of the language of a few lines (`end`): a read sees the value from before the change
// (W-4), a functional write the value as it stands (W-6), and an action that waits holds its writes (AC-1). Every program is
// also run in Solid, and must end where the model says.
//
// Usage: node --experimental-strip-types --conditions=browser --conditions=development shapes.ts [--seed n] [--cases n]
//        RXC=<binary>; VERBOSE=1 prints every program missed or refused for nothing, in the first shape it is
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadModules } from "./src/modules.ts";
import { checkModules } from "./src/check.ts";
import { parseStmts } from "./src/parse.ts";
import { conform } from "./conform.ts";
import { Oracle, flush, resetErrorHalt, resetScopes } from "./oracle/lower.ts";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const arg = (name: string, d: number) => { const i = process.argv.indexOf(name); return i < 0 ? d : Number(process.argv[i + 1]); };
const seed = arg("--seed", 20261223), count = arg("--cases", 120), bin = process.env.RXC ?? join(root, "compiler/target/release/rxc");
let s = seed >>> 0;
const rnd = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = <T>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)];

// the program: two sources, what is computed from them, and actions; `hold` keeps its write to n until its answer comes
type Read = "n" | "m" | "total" | "count" | "local";
type Op = { k: "set" | "setM"; of: Read | null; v: number } | { k: "bump" | "copy" | "both" } | { k: "let"; of: Exclude<Read, "local"> };
type Program = { ops: Op[]; holds: boolean };
type Values = { n: number; m: number };
function program(): Program {
  const ops: Op[] = []; let local = false;
  for (let i = 0, total = 1 + Math.floor(rnd() * 3); i < total; i++) {
    const r = rnd(), reads: Read[] = ["n", "n", "m", "total", "count", ...local ? ["local", "local", "local"] as Read[] : []];
    if (r < .2 && !local) { local = true; ops.push({ k: "let", of: pick(["n", "m", "total", "count"]) }); i--; continue; }
    if (r < .5) ops.push({ k: "set", of: rnd() < .7 ? pick(reads) : null, v: 100 * (i + 1) });
    else if (r < .75) ops.push({ k: "setM", of: rnd() < .7 ? pick(reads) : null, v: 100 * (i + 1) + 50 });
    else ops.push({ k: pick(["bump", "copy", "both"]) });
  }
  const holds = rnd() < .3 && !ops.some(o => o.k === "both");   // `both` loses a held write by itself
  return { ops, holds };
}
/** What the click reads, and what it writes to n and to m. once: in one change, so a read sees `from`; else each statement is a
 *  change of its own. */
function trace(ops: Op[], from: Values, once: boolean, pending: Values = from): Record<"reads" | "n" | "m", string> & { end: Values } {
  const now = { ...pending }, reads: number[] = [], n: number[] = [], m: number[] = []; let shown = { ...from }, local = 0;
  const read = (r: Read) => { const v = r === "n" || r === "count" ? shown.n : r === "m" ? shown.m : r === "total" ? shown.n * 2 : local; if (r !== "local") reads.push(v); return v; };
  const put = (k: "n" | "m", v: number) => { now[k] = v; (k === "n" ? n : m).push(v); };
  for (const o of ops) {
    if (o.k === "let") local = read(o.of);
    else if (o.k === "set") put("n", o.of ? read(o.of) + 1 : o.v);
    else if (o.k === "setM") put("m", o.of ? read(o.of) + 1 : o.v);
    else if (o.k === "bump") now.n += 1;
    else if (o.k === "copy") put("m", read("n"));
    else { const next = read("n") + 1; put("m", next); put("n", next); }
    if (!once) shown = { ...now };
  }
  return { reads: reads.join(), n: n.join(), m: m.join(), end: now };
}
const STARTS: Values[] = [{ n: 0, m: 7 }, { n: 13, m: 4 }];
/** The rule that must refuse it, or none. */
const wrong = (p: Program): string | undefined => {
  if (STARTS.some(v => trace(p.ops, v, true).reads !== trace(p.ops, v, false).reads)) return "STALE_OWN_READ";
  // `hold` has written n := 1000 and waits: what the click computes n from is the value before, and replaces the held one
  // (where it counts right, what it stores beside is not: two items given one id)
  const counts = p.ops.some(o => o.k === "bump");
  if (p.holds && STARTS.some(v => { const over = trace(p.ops, v, true, { ...v, n: 1000 }), after = trace(p.ops, { ...v, n: 1000 }, true); return over.n !== after.n || counts && over.m !== after.m; })) return "LOST_UPDATE";
  return undefined;
};

const NAMES = ["n", "m", "total", "count", "set", "setM", "bump", "copy", "both"];
const BASE = `source n := 0
source m := 0
total = n * 2
fn count() => n
action set(v: number) { n := v }
action setM(v: number) { m := v }
action bump() { n := v => v + 1 }
action copy() { m := n }`;
const BOTH = "action both() { let next = n + 1; m := next; n := next }", HOLD = "action both() { }\naction hold() { n := 1000; await fetch(`x`) catch (e) => `` }";
const TYPE = `{ n: number; m: number; total: number; count: () => number; set: (v: number) => void; setM: (v: number) => void; bump: () => void; copy: () => void; both: () => void }`;
const click = (ops: Op[], at: string): string => {
  const read = (r: Read) => r === "local" ? "t" : r === "count" ? `${at}count()` : at + r;
  return ops.map(o => o.k === "let" ? `let t = ${read(o.of)}` : o.k === "set" || o.k === "setM" ? `${at}${o.k}(${o.of ? read(o.of) + " + 1" : o.v})` : `${at}${o.k}()`).join("; ");
};
const button = (ops: Op[], at: string) => `<button onClick={() => { ${click(ops, at)} }}>{${at}n} {${at}m} {${at}total}</button>`;
const app = (body: string) => `export default component App() {\n${body}\n}\n`;
const all = (of = "") => NAMES.map(n => `${n}={${of}${n}}`).join(" "), rec = `{ ${NAMES.join(", ")} }`;
const CLOSED = NAMES.map(n => /^(n|m|total)$/.test(n) ? `${n}={${n}}` : n === "count" ? "count={() => count()}" : `${n}={${n.startsWith("set") ? `v => ${n}(v)` : `() => ${n}()`}}`).join(" ");
const BLOCKS = NAMES.map(n => /^(n|m|total)$/.test(n) ? `${n}={${n}}` : n === "count" ? "count={count}" : `${n}={${n.startsWith("set") ? `v => { ${n}(v) }` : `() => { ${n}() }`}}`).join(" ");
type Shape = (ops: Op[], hold: string, held: string) => Record<string, string>;
const main = (text: string) => ({ "/app/main.rx": text });
const holds = (hold: string) => hold === HOLD;
const store = (hold: string) => (BASE + "\n" + hold).split("\n").filter(Boolean).map(l => "export " + l).join("\n") + "\n";
const child = (ops: Op[]) => `component Child(props: ${TYPE}) { ${button(ops, "props.")} }\n`;
const provider = (hold: string, held: string) => `component Provider(props) {\n${BASE}\n${hold}\nprovide ctx = ${rec}\n<div>${held}{props.children}</div>\n}\n`;
const CTX = `context ctx: ${TYPE}\n`, exported = (t: string) => t.replace(/^(component|context|fn)/gm, "export $1");
const importing = (from: string, names: string[]) => `import { ${names.join(", ")} } from "${from}"\n`;
const SHAPES: Record<string, Shape> = {
  local: (ops, hold, held) => main(app(`${BASE}\n${hold}\n<div>${button(ops, "")}${held}</div>`)),
  record: (ops, hold, held) => main(app(`${BASE}\n${hold}\napi = ${rec}\n<div>${button(ops, "api.")}${held}</div>`)),
  hook: (ops, hold, held) => main(`fn useIt() {\n${BASE}\n${hold}\n{ ${NAMES.join(", ")}${holds(hold) ? ", hold" : ""} }\n}\n${app(`c = useIt()\n<div>${button(ops, "c.")}${held.replace("{hold}", "{c.hold}")}</div>`)}`),
  props: (ops, hold, held) => main(child(ops) + app(`${BASE}\n${hold}\n<div><Child ${all()} />${held}</div>`)),
  closures: (ops, hold, held) => main(child(ops) + app(`${BASE}\n${hold}\n<div><Child ${CLOSED} />${held}</div>`)),
  blocks: (ops, hold, held) => main(child(ops) + app(`${BASE}\n${hold}\n<div><Child ${BLOCKS} />${held}</div>`)),
  spread: (ops, hold, held) => main(child(ops) + app(`${BASE}\n${hold}\n<div><Child {...${rec}} />${held}</div>`)),
  prop: (ops, hold, held) => main(`component Child(props: { it: ${TYPE} }) { ${button(ops, "props.it.")} }\n${app(`${BASE}\n${hold}\n<div><Child it={${rec}} />${held}</div>`)}`),
  outer: (ops, hold, held) => main(child(ops) + `component Outer(props: ${TYPE}) { <Child ${all("props.")} /> }\n${app(`${BASE}\n${hold}\n<div><Outer ${all()} />${held}</div>`)}`),
  context: (ops, hold, held) => main(CTX + `component Child() { c = use ctx\n${button(ops, "c.")} }\n` + app(`${BASE}\n${hold}\nprovide ctx = ${rec}\n<div><Child />${held}</div>`)),
  provider: (ops, hold, held) => main(CTX + provider(hold, held) + `component Child() { c = use ctx\n${button(ops, "c.")} }\n` + app("<Provider><Child /></Provider>")),
  module: (ops, hold, held) => ({ "/app/store.rx": store(hold), ...main(importing("./store.rx", [...NAMES, ...holds(hold) ? ["hold"] : []]) + app(`<div>${button(ops, "")}${held}</div>`)) }),
  "module's hook": (ops, hold, held) => ({ "/app/hook.rx": `export fn useIt() {\n${BASE}\n${hold}\n{ ${NAMES.join(", ")}${holds(hold) ? ", hold" : ""} }\n}\n`, ...main(importing("./hook.rx", ["useIt"]) + app(`c = useIt()\n<div>${button(ops, "c.")}${held.replace("{hold}", "{c.hold}")}</div>`)) }),
  "module's component": (ops, hold, held) => ({ "/app/ui.rx": exported(child(ops)), ...main(importing("./ui.rx", ["Child"]) + app(`${BASE}\n${hold}\n<div><Child ${all()} />${held}</div>`)) }),
  "both modules": (ops, hold, held) => ({ "/app/ui.rx": exported(child(ops)), "/app/store.rx": store(hold), ...main(importing("./ui.rx", ["Child"]) + importing("./store.rx", [...NAMES, ...holds(hold) ? ["hold"] : []]) + app(`<div><Child ${BLOCKS} />${held}</div>`)) }),
  "module's provider": (ops, hold, held) => ({ "/app/ctx.rx": exported(CTX + provider(hold, held)) + `export fn useIt() {\nc = use ctx\n${rec.replace(/\w+/g, n => `${n}: c.${n}`)}\n}\n`, ...main(importing("./ctx.rx", ["Provider", "useIt"]) + `component Child() { c = useIt()\n${button(ops, "c.")} }\n` + app("<Provider><Child /></Provider>")) }),
};

const cases: { p: Program; text: string; code?: string }[] = [], seen = new Set<string>();
for (let i = 0; cases.length < count && i < count * 6; i++) { const p = program(), text = click(p.ops, "") + (p.holds ? " while n is held" : ""); if (!seen.has(text)) { seen.add(text); cases.push({ p, text, code: wrong(p) }); } }
const filesOf = (p: Program, shape: string) => SHAPES[shape](p.ops, p.holds ? HOLD : BOTH, p.holds ? "<i onClick={hold}>hold</i>" : "");
const runs = cases.flatMap((c, i) => Object.keys(SHAPES).map(shape => ({ c, shape, id: `${i} ${shape}`, files: filesOf(c.p, shape) })));
const crate = new Map<string, { code: string; msg: string }[]>();
for (let i = 0; i < runs.length; i += 400) for (const r of await conform(bin, runs.slice(i, i + 400).map(({ id, files }) => ({ id, entry: "/app/main.rx", files, spa: true })), `shapes seed ${seed} from ${i}`)) crate.set(String(r.id), r.error || r.panic ? [{ code: "CRASH", msg: String(r.error ?? r.panic) }] : r.diags);
// the model against Solid: the click in one change, while `hold` waits where there is one
process.on("unhandledRejection", () => {});
const settle = async () => { for (let i = 0; i < 2; i++) { await new Promise(r => setImmediate(r)); flush(); } };
let unlike = 0;
for (const c of cases) {
  resetErrorHalt(); resetScopes();
  const files = filesOf(c.p, "local"), lines = [...c.p.holds ? ["hold()"] : [], click(c.p.ops, "")];
  const o = new Oracle(loadModules("/app/main.rx", f => files[f]), lines.map(l => parseStmts(l)));
  try {
    flush(); await settle();
    for (const l of lines) { o.runStmts(parseStmts(l), (o as any).rootScope, new Map()); flush(); await settle(); }
    for (const f of o.flights.values()) f.resolve("x");
    await settle();
    const zero = { n: 0, m: 0 }, { n, m } = trace(c.p.ops, zero, true, c.p.holds ? { ...zero, n: 1000 } : zero).end, want = `${n} ${m} ${n * 2}`;
    const got = o.frame().replace(/<[^>]*>/g, "").replace("hold", "").trim(); if (got !== want) { unlike++; console.log(`UNLIKE Solid ends at ${got}, the model at ${want}: ${c.text}`); }
  } finally { try { o.dispose(); } catch { } resetErrorHalt(); }
}
const RULES = ["STALE_OWN_READ", "LOST_UPDATE"];
let missed = 0, needless = 0, parity = 0, broken = 0; const by = new Map<string, number>(), note = (k: string) => by.set(k, (by.get(k) ?? 0) + 1), told = new Set<string>();
for (const { c, shape, id, files } of runs) {
  const ref = checkModules(loadModules("/app/main.rx", f => files[f]), true).diags, theirs = crate.get(id)!, codes = ref.map(d => d.code).sort();
  if (codes.join() !== theirs.map(d => d.code).sort().join()) { parity++; console.log(`PARITY ${shape}: ref/ ${codes.join() || "accepted"}, crate ${theirs.map(d => d.code).join() || "accepted"}\n  ${c.text}`); }
  const other = ref.find(d => !RULES.includes(d.code)); if (other) { broken++; console.log(`BROKEN ${shape} ${c.text}: ${other.code} ${other.msg}`); }
  const say = (what: string) => { note(`${what} ${shape}`); if (process.env.VERBOSE && !told.has(`${what} ${c.text}`)) { told.add(`${what} ${c.text}`); console.log(`${what} ${shape} (${c.code ?? "right"}): ${c.text}\n${ref.map(d => `    ${d.code} ${d.msg}\n`).join("")}`); } };
  if (c.code && !codes.some(x => RULES.includes(x))) { missed++; say("MISSED"); }
  if (!c.code && codes.some(x => RULES.includes(x))) { needless++; say("NEEDLESS"); }
}
for (const [k, n] of [...by].sort()) console.log(`${n} ${k}`);
console.log(`seed ${seed}: ${cases.length} programs in ${Object.keys(SHAPES).length} shapes, ${cases.filter(c => c.code).length} wrong in one change; ${missed} missed, ${needless} refused for nothing, ${parity} parity differences, ${broken} refused for another reason, ${unlike} end otherwise in Solid`);
process.exit(missed || needless || parity || broken || unlike ? 1 : 0);
