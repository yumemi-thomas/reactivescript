// MO-3: sparse value semantics. An absent field has no known restrictions.
// Entries are pairs so integer keys and names like "__proto__" round-trip in source order.
import type { Region } from "./check.ts";
/** The list methods that call the closure they are given before they return. */
export const DRAFT_CALLBACKS = new Set(["forEach", "map", "filter", "find", "findIndex", "findLast", "findLastIndex", "some", "every", "flatMap", "reduce", "reduceRight", "sort", "toSorted"]);
/** The array methods summarized here (`collectionResult`, `collection`). The crate's `collection_method`. */
export const collectionMethod = (name: string): boolean => DRAFT_CALLBACKS.has(name) || ["at", "pop", "shift", "slice", "toReversed", "reverse", "splice", "with", "toSpliced", "concat", "flat", "valueOf", "values", "entries", "keys"].includes(name);
// A call in a function body has two independent consequences. It may run an
// effect now, and its answer may carry a callable that runs later.
/** "opaque" (MO-10m): a JS host position typed `any`, `unknown`, a bare type parameter or another type that shows no
 *  function — the host may call what it is given. Inert at every call; only a native fn's `handler` proof reads it. */
export type Mode = "return" | "sync" | "await" | "opaque" | "list" | "may" | { catch: string[] };
/** Whether no function named here is known to be called: a host's position, a list's built-in ("list", 2026-12-21: a list
 *  method of a place whose declared type says it is the built-in, `rows.map(f)`, `rows: Row[]`. Nothing of the module's runs,
 *  unless the value given there holds a function of that name, which is asked where the value is known (`runList`). The
 *  place alone is kept, so nested fns do not copy what each call is given), what may be called ("may", 2026-12-21: what a
 *  JavaScript function answers may call the functions it was given, `compose(f, g)`, `debounce(save)`. Calling the answer is
 *  then a command where one of those is, and nothing more is said of it: not when it runs, nor what becomes of its answer or
 *  its failure. So is a call an action hands its own parameters on to, `each(f, set)`, and one that stores them). The
 *  crate's `Mode::List`, `Mode::May`. */
export const inert = (m: Mode): boolean => m === "opaque" || m === "list" || m === "may";
// An unresolved call may pass one answer several times. A number repeats
// the value at an earlier argument position in this call.
type Actuals = (Value | number)[];
type Run = [Value, Actuals, Mode];
// Within inference keep one copy of an exactly repeated, ordered block.
// Iteration and publication still expose every logical call. Unlike a
// cache, a block never outlives or changes the value that owns it.
type Runs = Run[] | Repeated;
class Repeated {
  readonly block: Run[];
  readonly copies: number;
  constructor(block: Run[], copies: number) { this.block = block; this.copies = copies; }
  get length() { return this.block.length * this.copies; }
  *[Symbol.iterator]() { for (let i = 0; i < this.copies; i++) yield* this.block; }
  some(test: (r: Run) => unknown) { return this.block.some(test); }
  toJSON() { return [...this]; }
}
export const period = (runs: Runs): Run[] => runs instanceof Repeated ? runs.block : runs;
const copies = (runs: Runs) => runs instanceof Repeated ? runs.copies : 1;
function repeat(runs: Runs, n: number): Runs {
  return n === 1 ? runs : new Repeated(period(runs), copies(runs) * n);
}
// Values and their tuples are plain data except inputs, which hold
// lexical Region identities. Never walk a region or compare it by name.
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((v, i) => same(v, b[i]));
  if (Array.isArray(b)) return false;
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>;
  const keys = Object.keys(x), other = Object.keys(y);
  return keys.length === other.length && keys.every((k, i) => k === other[i]
    && (k === "inputs" ? sameInputs(x[k] as Inputs, y[k] as Inputs) : same(x[k], y[k])));
}
type Inputs = [Region, string[]][];
/** Two lists of inputs, each region compared as itself. */
export const sameInputs = (a: Inputs, b: Inputs): boolean => a === b || a.length === b.length && a.every(([r, p], i) => r === b[i][0] && same(p, b[i][1]));
const inputsJoin = (a: Inputs = [], b: Inputs = []): Inputs => [...a, ...b].reduce<Inputs>((out, x) => out.some(y => y[0] === x[0] && same(y[1], x[1])) ? out : [...out, x], []);
export function concatRuns(a?: Runs, b?: Runs): Runs {
  if (!a?.length) return Array.isArray(b) ? b.slice() : b ?? [];
  if (!b?.length) return Array.isArray(a) ? a.slice() : a;
  if (same(period(a), period(b))) return new Repeated(Array.isArray(a) ? a.slice() : a.block, copies(a) + copies(b));
  return [...a, ...b];
}
export function mapRuns(runs: Runs, f: (r: Run) => Run): Runs {
  return repeat(period(runs).map(f), copies(runs));
}
export function appendRun(v: Value, r: Run) {
  if (Array.isArray(v.runs)) v.runs.push(r);
  else v.runs = [...(v.runs ?? []), r];
}
/** One of them, once. */
export function addRun(v: Value, r: Run) { if (!v.runs?.some(x => same(x, r))) appendRun(v, r); }
export function pack(args: Value[]): Actuals {
  if (args.length < 2) return args;
  const seen = new Map<string, number>();
  return args.map((v, i) => {
    if (empty(v)) return v;
    const key = JSON.stringify(canonical(v), (k, x) => k === "inputs" ? (x as NonNullable<Value["inputs"]>).map(([r, p]) => [r.id, p]) : x);
    const at = seen.get(key);
    if (at !== undefined) return at;
    seen.set(key, i);
    return v;
  });
}
export const expand = (a: Actuals): Value[] => a.map(v => typeof v === "number" ? a[v] as Value : v);
export const mapActuals = (a: Actuals, f: (v: Value) => Value): Actuals => a.map(v => typeof v === "number" ? v : f(v));
type Arg = NonNullable<Value["args"]>[number];
type Read = string | Arg | { peek: string } | { watch: string } | Answer;
type Answer = [Value, Actuals, string[], boolean]; // target, arguments, path, awaited
export type Value = {
  effect?: "action" | "io";
  // MO-8l (2026-12-22): with `effect` io: only this generated draft says so, for want of a decision. The crate's `undecided`.
  undecided?: string;
  opaque?: true;
  // (2026-12-18, follow-ups 3) with \`opaque\`: every opaque part is a value typed by a bare type parameter, which TypeScript
  // checks against each type it is given to: data at a parameter declared as data (\`dataPart\`). The crate's \`checked\`.
  checked?: true;
  // (2026-12-19) of an export only: TypeScript's type of it, or of what calling it answers, is or may hold `any`, which a type
  // parameter inferred from it then is (`untyped`). No value made from it is so marked. The crate's `any`.
  any?: true;
  awaits?: true;     // AC-1h: an action whose launch holds the caller's writes until its work ends
  pending?: true;
  fails?: string[];
  writes?: string[];
  reads?: Read[];  // C-3: a source or a parameter path, substituted just as in `args`.
  // IO-2 (2026-12-21): the sources this value was read from, each its declaration identity and the path read, where a function
  // there may be one given from elsewhere: calling it calls what is given there. Discharged, as `inputs` are, where it is
  // called. The crate's `sources`.
  sources?: string[][];
  // IO-2 (2026-12-21): where calling this stores a part of an argument: the source and the path in it, or `CALLED` and its name
  // where that is called while something is computed. Of a call's effects: what it stored that is a command, 0 one that calls
  // a command, 1 an action. The crate's `stores`.
  stores?: [At, string[]][];
  rejects?: string[];
  mutates?: At[]; // W-1a, MO-10i: a draft position, or a path ending in a possible array mutator
  local?: number[];
  transient?: number[];
  delayed?: number[];
  relays?: Relay[];
  invokes?: At[]; // C-3 (2026-12-17): argument positions it calls before the call ends (not a handler it hands on); 2026-12-18 at a field path
  keeps?: At[];   // O-4a: argument positions kept beyond the call, for as long as what made the function lives
  escapes?: At[]; // O-4a: argument positions kept beyond what made the function (a module source, a provision)
  // R-f-6 / EF-7b (2026-12-14): where calling this function hands the host a callback whose answer it discards (argument
  // position, field path; [] the whole argument). Read on a callee's \`result\`, as its own runs are. The crate's \`voids\`.
  voids?: [number, string[]][];
  // review P1 (2026-12-14): where some callee this value may be reads the callback's answer (a union member, an intersection
  // part, a choice's other branch): voids stays the possible drop; the answer is erased only where none is here. The crate's `answered`.
  answered?: [number, string[]][];
  // R-f-6a (2026-12-16): where its type says nothing of a function it may be given (`any`, `unknown`, a bare type parameter). The crate's `loose`.
  loose?: [number, string[]][];
  // MO-10g (2026-12-14): where calling it hands the host a callback it calls later, outside any computation (\`handler\`).
  handlers?: [number, string[]][];
  // R-f-6 (2026-12-15): calling it answers a promise whose failure its row declares (a JS row's `rejects(…)`). The crate's `rejecting`.
  rejecting?: true;
  // R-f-6 (2026-12-16): this is the promise a function that rejects answered: what answers it rejects too. The crate's `rejected`.
  rejected?: true;
  cleanup?: true;
  disposer?: true;  // EF-5a: this result undoes a subscription
  owned?: true;
  renders?: true;
  instantiates?: true;
  setup?: "native" | "host" | "mixed";
  needs?: string[];  // provider keys needed when a returned factory is bound
  args?: [number, number | { rest: number } | { context: string }, string[]][];  // depth, argument position or tail, selected path
  promise?: string[]; // rejection classes when this value is a promise
  // Function.prototype operations and the arguments captured by bind.
  adapters?: [Value, Value[], "call" | "apply" | "bind" | "bound"][];
  runs?: Runs;
  answers?: Answer[];
  // Sizes of the ordered rows in each alternative. Local to the solver.
  blocks?: Sizes;
  // Paths from this record back to the same declared type.
  cycles?: string[][];
  fields?: [string, Value][];
  result?: Value;
  // Lexical identities stay in the checker. Its application pass discharges these.
  inputs?: [Region, string[]][];
  // W-1a (2026-12-15): the shared values this value may be itself (the place as a message names it, and whether it is a JS
  // module's value); a copy keeps them on its items only. Local, like inputs. The crate's `origins`.
  origins?: [string, boolean][];
  // W-1a (2026-12-15): a copy's fields it does not know by name are the shared value's, except the keys written after it.
  restOrigins?: [string, boolean, string[]][];
  // W-1a (2026-12-15, review): origins as a signature carries them, whether each is a JS module's value and never which place
  // it is; the importer reads them back as origins of its import (`localized`). The crate's `shares` and `copies`.
  shares?: boolean[];
  copies?: [boolean, string[]][];
  // C-3, O-4b (2026-12-18, follow-ups 3): the argument positions this function declares as data: what is given there reaches
  // its `result` as data only (`dataPart`). Set only with a `result`; a join keeps a position only where every member with a
  // result declares it. The crate's `data`.
  data?: number[];
};
const union = (a: string[] = [], b: string[] = []) => [...new Set([...a, ...b])];
export const empty = (v: Value) => !Object.keys(v).length;
const positions = (a: [number, string[]][] = [], b: [number, string[]][] = []): [number, string[]][] =>
  [...new Map([...a, ...b].map(p => [JSON.stringify(p), p])).values()];
const tuples = <T,>(a: T[] = [], b: T[] = []): T[] => [...new Map([...a, ...b].map(p => [JSON.stringify(p), p])).values()];
/** W-1a (2026-12-15, third review): one entry per shared value, its `except` the intersection of the entries joined — exact
 *  for `select` (a field is the shared value's unless every entry excepts it); a list per entry made 2^n entries for a chain
 *  of n choices. The crate's `add_rest`. */
function rests(a: [string, boolean, string[]][] = [], b: [string, boolean, string[]][] = []): [string, boolean, string[]][] {
  const out = a.map(([w, m, e]): [string, boolean, string[]] => [w, m, e]);
  for (const [w, m, e] of b) {
    const i = out.findIndex(([w2, m2]) => w2 === w && m2 === m);
    if (i < 0) out.push([w, m, e]); else out[i] = [w, m, out[i][2].filter(k => e.includes(k))];
  }
  return out;
}
export const field = (key: string, v: Value): Value => empty(v) ? {} : { fields: [[key, v]] };
export function join(a: Value, b: Value): Value { return joinWith(a, b, false); }
// Identical ordered rows in successive approximations are the same
// alternative. Keep the complete sequence, including internal repeats.
export function joinAlternatives(a: Value, b: Value): Value { return joinWith(a, b, true); }
type Sizes = [number, number, number][];
type Block = [NonNullable<Value["adapters"]>, Run[], Answer[]];
function blocks(v: Value): Block[] {
  const all: Block = [v.adapters ?? [], [...(v.runs ?? [])], v.answers ?? []];
  const lengths = v.blocks;
  if (!lengths || all.some((xs, i) => lengths.reduce((n, row) => n + row[i], 0) !== xs.length)) return [all];
  let a = 0, b = 0, c = 0;
  return lengths.map(([x,y,z]) => [all[0].slice(a, a += x), all[1].slice(b, b += y), all[2].slice(c, c += z)]);
}
// Compare public encodings in UTF-8 order as in Rust. Lexical identities
// still participate in equality, even when the printed keys coincide.
function order(a: string, b: string): number {
  if (a === b) return 0;
  for (let i = 0; i < a.length && i < b.length; i++) {
    const d = a.codePointAt(i)! - b.codePointAt(i)!;
    if (d) return d;
  }
  return a.length - b.length;
}
function key(x: unknown): string {
  return JSON.stringify(x, (k, v) => k === "local" || k === "blocks" || k === "inputs" || k === "origins" || k === "restOrigins" ? undefined : v);
}
function rows(a: Value, b: Value, alternatives: boolean): Value {
  const has = (v: Value) => v.adapters?.length || v.runs?.length || v.answers?.length;
  if (alternatives && has(a) && has(b)) {
    const choices: Block[] = [];
    for (const row of [...blocks(a), ...blocks(b)]) if (!choices.some(x => same(x, row))) choices.push(row);
    const sorted = choices.map(row => {
      const [adapters, runs, answers] = row, v = canonical({ adapters, runs, answers });
      return { row, key: key([v.adapters, v.runs, v.answers]) };
    }).sort((x,y) => order(x.key, y.key)).map(x => x.row);
    const adapters = sorted.flatMap(r => r[0]), runs = sorted.flatMap(r => r[1]), answers = sorted.flatMap(r => r[2]);
    return { ...(adapters.length && { adapters }), ...(runs.length && { runs }), ...(answers.length && { answers }),
      ...(sorted.length > 1 && { blocks: sorted.map(([a,b,c]) => [a.length,b.length,c.length]) }) };
  }
  const lengths = has(a) ? has(b) ? undefined : a.blocks : b.blocks;
  return {
    ...(a.adapters || b.adapters ? { adapters: [...(a.adapters ?? []), ...(b.adapters ?? [])] } : {}),
    ...(a.runs || b.runs ? { runs: concatRuns(a.runs, b.runs) } : {}),
    ...(a.answers || b.answers ? { answers: [...(a.answers ?? []), ...(b.answers ?? [])] } : {}),
    ...(lengths && { blocks: lengths }),
  };
}
function joinWith(a: Value, b: Value, alternatives: boolean): Value {
  // A first alternative still orders the root facts. Like add_with in
  // Rust, insert a previously absent child intact until it is joined.
  if (!alternatives && empty(a)) return b;
  if (empty(b)) return a;
  // (2026-12-18, follow-ups 3) the positions declared as data bind a result's places: a member without one adds none
  const data = a.result && b.result ? (a.data ?? []).filter(i => b.data?.includes(i)) : a.result ? a.data : b.result ? b.data : a.data;
  const fields = new Map(a.fields);
  for (const [k, v] of b.fields ?? []) {
    const previous = fields.get(k);
    fields.set(k, previous ? joinWith(previous, v, alternatives) : v);
  }
  const effect = a.effect === "action" ? a.effect : b.effect ?? a.effect;
  const undecided = effect === "io" ? undecidedOf(a, b) : undefined;
  const out: Value = {
    ...(effect && { effect }),
    ...(undecided !== undefined && { undecided }),
    ...(a.opaque || b.opaque ? { opaque: true, ...((!a.opaque || a.checked) && (!b.opaque || b.checked) && { checked: true }) } : {}),
    ...(a.awaits || b.awaits ? { awaits: true } : {}),
    ...(a.rejecting || b.rejecting ? { rejecting: true } : {}),
    ...(a.rejected || b.rejected ? { rejected: true } : {}),
    ...(a.pending || b.pending ? { pending: true } : {}),
    ...(a.fails || b.fails ? { fails: union(a.fails, b.fails) } : {}),
    ...(a.writes || b.writes ? { writes: union(a.writes, b.writes) } : {}),
    ...(a.reads || b.reads ? { reads: tuples(a.reads, b.reads) } : {}),
    ...(a.sources || b.sources ? { sources: few(tuples(a.sources, b.sources)) } : {}),
    ...(a.stores || b.stores ? { stores: tuples(a.stores, b.stores) } : {}),
    ...(a.rejects || b.rejects ? { rejects: union(a.rejects, b.rejects) } : {}),
    ...(a.mutates || b.mutates ? { mutates: uniqueAt([...(a.mutates ?? []), ...(b.mutates ?? [])]) } : {}),
    ...(a.transient || b.transient ? { transient: [...new Set([...(a.transient ?? []), ...(b.transient ?? [])])] } : {}),
    ...(a.delayed || b.delayed ? { delayed: [...new Set([...(a.delayed ?? []), ...(b.delayed ?? [])])] } : {}),
    ...(a.local || b.local ? { local: [...new Set([...(a.local ?? []), ...(b.local ?? [])])] } : {}),
    ...(a.relays || b.relays ? { relays: [...new Map([...(a.relays ?? []), ...(b.relays ?? [])].map(r => [JSON.stringify(r), r])).values()] } : {}),
    ...(a.keeps || b.keeps ? { keeps: tuples(a.keeps, b.keeps) } : {}),
    ...(a.invokes || b.invokes ? { invokes: (b.invokes ?? []).reduce((set, x) => { atJoin(set, x); return set; }, [...(a.invokes ?? [])]) } : {}),
    ...(a.escapes || b.escapes ? { escapes: tuples(a.escapes, b.escapes) } : {}),
    ...(a.voids || b.voids ? { voids: positions(a.voids, b.voids) } : {}),
    ...(a.answered || b.answered ? { answered: positions(a.answered, b.answered) } : {}),
    ...(a.loose || b.loose ? { loose: positions(a.loose, b.loose) } : {}),
    ...(a.handlers || b.handlers ? { handlers: positions(a.handlers, b.handlers) } : {}),
    ...(a.disposer || b.disposer ? { disposer: true } : {}),
    ...(a.cleanup || b.cleanup ? { cleanup: true } : {}),
    ...(a.owned || b.owned ? { owned: true } : {}),
    ...(a.renders || b.renders ? { renders: true } : {}),
    ...(a.instantiates || b.instantiates ? { instantiates: true } : {}),
    ...(a.setup || b.setup ? { setup: a.setup && b.setup && a.setup !== b.setup ? "mixed" : a.setup ?? b.setup } : {}),
    ...(a.needs || b.needs ? { needs: union(a.needs, b.needs) } : {}),
    ...(a.args || b.args ? { args: argsJoin(a.args, b.args) } : {}),
    ...(a.promise || b.promise ? { promise: union(a.promise, b.promise) } : {}),
    ...rows(a, b, alternatives),
    ...(a.cycles || b.cycles ? { cycles: [...new Map([...(a.cycles ?? []), ...(b.cycles ?? [])].map(p => [JSON.stringify(p), p])).values()] } : {}),
    ...(fields.size ? { fields: [...fields] } : {}),
    ...(a.result || b.result ? { result: joinWith(a.result ?? {}, b.result ?? {}, alternatives) } : {}),
    ...(data?.length ? { data } : {}),
    ...(a.inputs || b.inputs ? { inputs: alternatives ? inputsJoin(a.inputs, b.inputs) : [...(a.inputs ?? []), ...(b.inputs ?? [])] } : {}),
    ...(a.origins || b.origins ? { origins: tuples(a.origins, b.origins) } : {}),
    ...(a.restOrigins || b.restOrigins ? { restOrigins: rests(a.restOrigins, b.restOrigins) } : {}),
    ...sharesOf(a.shares, b.shares, [...(a.copies ?? []), ...(b.copies ?? [])]),
  };
  if (alternatives) {
    out.fields?.sort(([a],[b]) => order(a,b));
    for (const xs of [out.fails, out.rejects, out.writes, out.reads, out.sources, out.stores, out.mutates, out.keeps, out.escapes, out.relays, out.args, out.cycles]) {
      if (xs && xs.length > 1) xs.sort((x,y) => order(key(x),key(y)));
    }
  }
  return out;
}
/** `shares` and `copies` merged: `copies` one per kind (as `rests`), none for a kind `shares` holds whole. The crate's `join_copies`. */
function sharesOf(a: boolean[] = [], b: boolean[] = [], copies: [boolean, string[]][]): Pick<Value, "shares" | "copies"> {
  const shares = [...new Set([...a, ...b])];
  const kept = rests([], copies.map(([m, e]): [string, boolean, string[]] => ["", m, e])).filter(([, m]) => !shares.includes(m)).map(([, m, e]): [boolean, string[]] => [m, e]);
  return { ...(shares.length && { shares }), ...(kept.length && { copies: kept }) };
}
/** W-1a (2026-12-15): a shallow copy (`[...xs]`, `{ ...o }`, `xs.slice()`): a new container; what is shared about the value
 *  moves to its fields. The crate's `Value::copied`. */
export function copied(v: Value): Value {
  const out: Value = { ...v };
  if (v.fields?.some(([k]) => k.startsWith(GET))) {
    let parts: Value = {};
    for (const [k, f] of members(v)) parts = join(parts, field(k, f));
    out.fields = parts.fields;
  }
  // a parameter or a callback's answer is copied when it is substituted: the copy step stays on its path (the crate's `COPY`)
  // a copy of a copy is one copy (its names written after it, `overwrite`, gather on the one step): a chain of copies and
  // choices keeps one path per parameter, not one per subset of the copies (2026-12-15, signature size)
  const step = (p: string[]) => p.length && p[p.length - 1].startsWith(COPY) ? p : [...p, COPY];
  if (v.args) out.args = argsJoin([], v.args.map(([d, i, p]): Arg => [d, i, step(p)]));
  if (v.answers) out.answers = v.answers.map(([f, a, p, wait]) => [f, a, step(p), wait]);
  const { origins, ...rest } = out;
  if (!origins) return out;
  return { ...rest, restOrigins: rests(rest.restOrigins, origins.map(([w, m]): [string, boolean, string[]] => [w, m, []])) };
}
/** The bound on a record's or a list's summary (2026-12-15, signature size): at most MAX_NODES nodes (fields, nested) in a
 *  signature, LOCAL_NODES inside the module (2026-12-15, soundness round: the bound is the export's, not a module's own
 *  reading — 256 there made a local record of 255 commands one `*`; 512, not more: the bound is paid each time the module
 *  reads a record, `{ x: a, y: a }` 64 deep within bounds.ts's 200 ms; a wider record keeps its own keys whatever the
 *  bound). A larger one keeps its fields to the deepest level that
 *  fits, and each node there holds what is below it under a recursive `*` (a `*` cycle: any field read below it, at any
 *  depth, is any of them — a may-fact kept at every depth, a path lost; a flat `*` lost the facts two levels down:
 *  `nest().bad.run` of a record of 130 `{ run, id }`). Its own keys are always kept (the allowance is at least what the
 *  record's keys and one node each below take): unrelated fields never merge a field with another. `{ x: a, y: a }` nested
 *  n deep was 2^n nodes, in the checker and in a signature. Deterministic, and the crate's `Value::bounded`, node for node. */
export const MAX_NODES = 256;
export const LOCAL_NODES = 512;
const nodes = (v: Value): number => 1 + (v.fields ?? []).reduce((n, [, f]) => n + nodes(f), 0);
export const height = (v: Value): number => v.fields?.length ? 1 + Math.max(...v.fields.map(([, f]) => height(f))) : 0;
export const nodesCut = (v: Value, k: number): number => k === 0 ? 1 + (v.fields?.length ? 1 : 0) : 1 + (v.fields ?? []).reduce((n, [, f]) => n + nodesCut(f, k - 1), 0);
function below(v: Value, alternatives = false): Value {
  let acc: Value = {};
  for (const [, c] of v.fields ?? []) { const { fields: _, ...own } = c; acc = joinWith(acc, own, alternatives); acc = joinWith(acc, below(c, alternatives), alternatives); }
  return acc;
}
/** O-4b, C-3 (2026-12-18): what a value's fields and items hold, at any depth, joined: each function that calling a part of it
 *  may call. The tree is already bounded (\`LOCAL_NODES\`, \`MAX_NODES\`), so this reads it whole; it replaced four
 *  \`select("*")\` steps, past which a callback five levels down was not seen. \`opaque\` is kept, as \`select\` keeps it. The
 *  crate's \`Value::held\`. */
/** (2026-12-18) a parameter, at a field path: what of the argument given there a callable calls. \`o.k()\` is \`[0, ["k"]]\`,
 *  \`o()\` is \`0\` (all of it, and every function it holds), \`o[key]()\` is \`[0, ["*"]]\`, \`o.get()()\` \`[0, ["get", "()"]]\` (what
 *  calling it answers). Written as it prints: the position alone for the whole parameter. The crate's \`At\`. */
export type At = number | [number, string[]];
/** O-4b: a relay, `[r, p, a]`: it calls its parameter `r` (2026-12-18: at a field path, `[r, p, a, ["send"]]`) with its
 *  parameter `a` (an `At`) at position `p`. The crate's `Relay`. */
export type Relay = [number, number, At] | [number, number, At, string[]];
export const ANSWER = "()";
/** Last in a path: all that is there, at any depth, and all that calling any of it answers. The crate's `At::ALL`. */
export const ALL = "**";
/** First in a path: not the argument at the position, but each one from it on (a rest parameter). The crate's `At::REST`. */
export const REST = "...";
/** (2026-12-21) in a path: what stands there, given to a JavaScript function that answers it. Only what calling it does is known of
 *  the answer (`callablePart`): it may be a copy, so not where it is shared or what it was read from. The crate's `At::GIVEN`. */
export const GIVEN = "\0given";
/** The longest path kept (`At::DEEPEST`): a longer one is cut to its first steps and `ALL`. */
export const DEEPEST = 8;
/** The write key of a function the checker cannot follow (C-3): it may write any source. */
export const ANY_WRITE = "*";
export const atIx = (a: At): number => typeof a === "number" ? a : a[0];
export const atPath = (a: At): string[] => typeof a === "number" ? [] : a[1];
export const mkAt = (i: number, path: string[]): At => path.length ? [i, path] : i;
/** The path cut to at most `n` steps, with `ALL` in place of what is cut; a step that is not a field or an answer (a list
 *  method's copy, its items, a repeat) cuts it there too. The crate's `At::within`. */
export function within(path: string[], n: number): string[] {
  const at = path.findIndex(k => k.startsWith("\0") && !k.startsWith(KEY) || k === ALL), cut = Math.min(at < 0 ? path.length : at, n);
  return cut < path.length ? [...path.slice(0, cut), ALL] : path;
}
export const atBounded = (i: number, path: string[]): At => mkAt(i, within(path, DEEPEST));
/** Every argument, whole: what a function not known here may call of what it is given. */
export const everyAt = (): At => [0, [REST, ALL]];
/** A path read from the rest parameter at position `i`: `gs[1]` is the argument `i + 1`. The crate's `At::of_rest`. */
export function atOfRest(i: number, path: string[]): At {
  if (!path.length) return [i, [REST]];
  const [k, ...p] = path;
  return /^[0-9]+$/.test(k) ? mkAt(i + Number(k), p) : [i, k === "*" ? [REST, ...p] : [REST, ALL]];
}
/** The position, whether each argument from it on is meant, and the path into it. The crate's `At::picks`. */
export function atPicks(a: At): [number, boolean, string[]] {
  const p = atPath(a);
  return p[0] === REST ? [atIx(a), true, p.slice(1)] : [atIx(a), false, p];
}
export const atTakes = (a: At, i: number): boolean => { const [from, on] = atPicks(a); return i === from || on && i > from; };
export const atPart = (a: At, path: string[]): At => atBounded(atIx(a), [...atPath(a), ...path]);
/** A path without its last `ALL`, and whether it had one. */
export const splitAll = (path: string[]): [string[], boolean] => path[path.length - 1] === ALL ? [path.slice(0, -1), true] : [path, false];
const cmpStr = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
/** The crate's derived order on \`At\`: the position, then the path field by field, a prefix first. */
export function atCmp(a: At, b: At): number {
  const d = atIx(a) - atIx(b); if (d) return d;
  const p = atPath(a), q = atPath(b);
  for (let i = 0; i < Math.min(p.length, q.length); i++) { const c = cmpStr(p[i], q[i]); if (c) return c; }
  return p.length - q.length;
}
export const uniqueAt = (xs: At[]): At[] => xs.filter((a, i) => xs.findIndex(b => atCmp(a, b) === 0) === i);
/** A method name supplied by a parameter. An adapter shifts this index with the receiver. */
export const KEY = "\0key:";
export const keyArg = (k: string | undefined) => k?.startsWith(KEY) && /^[0-9]+$/.test(k.slice(KEY.length)) ? Number(k.slice(KEY.length)) : undefined;
const rekey = (a: At, move: (i: number) => number | undefined): At => {
  const p = atPath(a), key = keyArg(p.at(-1));
  if (key === undefined) return a;
  const i = move(key);
  return mkAt(atIx(a), [...p.slice(0, -1), i === undefined ? "*" : KEY + i]);
};
const packed = (a: At) => {
  const [i, rest, path] = atPicks(a);
  return rekey(atBounded(1, [rest ? "*" : String(i), ...(path.length ? path : [ALL])]), () => undefined);
};
const shifted = (a: At) => rekey(mkAt(atIx(a) + 1, atPath(a)), i => i + 1);
const after = (xs: At[], n: number) => xs.filter(a => atIx(a) >= n || atPicks(a)[1]).map(a => rekey(mkAt(Math.max(0, atIx(a) - n), atPath(a)), i => i >= n ? i - n : undefined));
export const relayAt = (r: Relay): At => mkAt(r[0], r.length === 4 ? r[3] : []);
export const mkRelay = (r: At, p: number, a: At): Relay => typeof r === "number" ? [r, p, a] : [r[0], p, a, r[1]];
export const relayCmp = (x: Relay, y: Relay): number => atCmp(relayAt(x), relayAt(y)) || x[1] - y[1] || atCmp(x[2], y[2]);
/** Whether what `a` calls includes all that `b` calls: `a`'s path a prefix of `b`'s (`*` any field), the rest taking no
 *  answer, or `a` takes all that is there. The crate's `At::covers`. */
export function atCovers(a: At, b: At): boolean {
  const [p, all] = splitAll(atPath(a)), [q, below] = splitAll(atPath(b));
  return atIx(a) === atIx(b) && p.length <= q.length && p.every((k, i) => k === q[i] || k === "*" && q[i] !== ANSWER && q[i] !== REST)
    && (all || !below && !q.slice(p.length).some(k => k === ANSWER || k === REST));
}
/** Adds \`a\` to a sorted set kept without an entry another covers; whether it changed. The crate's \`At::join\`. */
export function atJoin(set: At[], a: At): boolean {
  if (set.some(x => atCovers(x, a))) return false;
  const keep = set.filter(x => !atCovers(a, x));
  set.length = 0;
  set.push(...keep, a);
  set.sort(atCmp);
  return true;
}
/** \`select\`, field by field; \`"()"\` is what calling it answers (\`result\`). The crate's \`select_path\`. */
export function selectPath(v: Value, path: string[]): Value {
  for (const k of path) {
    if (k !== ANSWER) { v = select(v, k); continue; }
    const out = withRepeatedResult(v, v.result ?? {}), bound = (v.adapters ?? []).filter(a => a[2] === "bind").map(([f, given]): NonNullable<Value["adapters"]>[number] => [f, given, "bound"]);
    // `f.bind(…)` answers `f`, bound
    v = absorbOpaque(bound.length ? { ...out, adapters: [...out.adapters ?? [], ...bound] } : out, v.opaque, v.checked);
  }
  return v;
}
export function held(v: Value): Value {
  return absorbOpaque(below(v), v.opaque, v.checked);
}
/** (2026-12-18, follow-ups 3) a value with no opacity \`checked\`, at any depth: what a call answers where a type argument
 *  written there is not data (\`holder<any>()\`). The crate's \`Value::unchecked\`. */
export function unchecked(v: Value): Value {
  const { checked: _c, ...out } = v;
  if (out.fields) out.fields = out.fields.map(([k, f]) => [k, unchecked(f)]);
  if (out.result) out.result = unchecked(out.result);
  if (out.runs) out.runs = mapRuns(out.runs, ([t, a, m]) => [unchecked(t), mapActuals(a, unchecked), m]);
  if (out.answers) out.answers = out.answers.map(([t, a, p, w]) => [unchecked(t), mapActuals(a, unchecked), p, w]);
  if (out.adapters) out.adapters = out.adapters.map(([t, a, k]) => [unchecked(t), a.map(unchecked), k]);
  return out;
}
/** Another value's opacity, joined into \`v\`: opaque where either is, \`checked\` only where every opaque part is. The crate's
 *  \`Value::absorb_opaque\`. */
export function absorbOpaque(v: Value, opaque: boolean | undefined, checked: boolean | undefined): Value {
  if (!opaque) return v;
  const both = v.opaque ? !!v.checked && !!checked : !!checked;
  const { checked: _c, ...rest } = v;
  return { ...rest, opaque: true, ...(both && { checked: true }) };
}
/** \`held\`, one part at a time: each node below this one, its own facts without its fields, \`opaque\` where it or a node
 *  above it is. A keeper's lifetime is then its own, never the shortest of unrelated parts beside it. The crate's
 *  \`Value::each_held\`. */
export function eachHeld(v: Value, f: (part: Value) => void): void {
  const stack: [Value, boolean, boolean][] = [...(v.fields ?? [])].reverse().map(([, c]) => [c, !!v.opaque, !!v.checked]);
  while (stack.length) {
    const [node, above, checked] = stack.pop()!;
    const { fields, ...own } = node;
    const part = absorbOpaque(own, above, checked);
    if (!empty(part)) f(part);
    stack.push(...[...(fields ?? [])].reverse().map(([, c]): [Value, boolean, boolean] => [c, !!part.opaque, !!part.checked]));
  }
}
/** Where `reached` met a value: how many calls out from the first, whether what calling it answers is called too, and whether
 *  a call runs it (or the first value holds it). The crate's `Met`. */
export type Met = { level: number; all: boolean; runs: boolean };
/** C-3: each value that calling this one runs before the call ends, itself and what its fields hold first (a record or list
 *  called whole is each thing it holds), as `result.runs` says (a host's `opaque` positions left out): a target known here
 *  runs the arguments it calls (`invokes`), and one that is not (a parameter's place, what calling one answers) every
 *  argument, with all that calling it answers. `all`: what calling this value answers is called too (`ALL`). Past the budget
 *  the rest is opaque. The crate's `Value::reached`. */
export function reached(v: Value, all: boolean, f: (v: Value, m: Met) => void): void {
  let left = 4096;
  const go = (v: Value, m: Met): void => {
    if (!left) { f({ opaque: true }, m); return; }
    left--;
    f(v, m);
    for (const [, c] of v.fields ?? []) go(c, m);
    for (const [t, args, kind] of v.adapters ?? []) {
      if (kind === "bind") continue;
      go(t, m);
      for (const a of args) go(a, { ...m, all: true });
    }
    if (m.all) for (const [, args] of v.answers ?? []) for (const a of args) if (typeof a !== "number") go(a, m);
    const r = v.result;
    if (!r) return;
    const run: Met = { level: m.level + 1, all: false, runs: true };
    for (const [t, args, mode] of r.runs ?? []) {
      if (inert(mode)) continue;
      go(t, run);
      if (t.opaque || t.args?.length || t.answers?.length) { for (const a of args) if (typeof a !== "number") go(a, { ...run, all: true }); continue; }
      for (const at of t.invokes ?? []) {
        const [from, on, rest] = atPicks(at), [path, all] = splitAll(rest);
        for (const a of expand(args).slice(from, on ? undefined : from + 1)) go(selectPath(a, path), { ...run, all });
      }
    }
    if (m.all) go(r, { ...m, level: m.level + 1 });
  };
  go(v, { level: 0, all, runs: false });
}
/** Dependencies of a scalar operand. */
export function readFrom(v: Value, child: Value, deferred = false): Value {
  const answers = deferred ? undefined : child.answers?.filter(a => !v.answers?.some(b => JSON.stringify(b) === JSON.stringify(a)));
  if (!answers?.length && !child.reads) return v;
  return { ...v, reads: tuples(v.reads, [...(child.reads ?? []), ...(answers ?? [])]) };
}
/** Consuming a scalar reads even a bare parameter. An argument passed to a function follows its uses. */
export function readOperand(v: Value, child: Value): Value {
  const out = readFrom(v, child);
  return child.args ? { ...out, reads: tuples(out.reads, child.args) } : out;
}
export function readSelection(v: Value): Value {
  const parts = v.args?.filter(([, , p]) => p.length);
  if (!parts?.length) return v;
  // A selection inherits its receiver's reads. Keep only the deepest
  // paths in the same frame, including any sample steps.
  const below = (q: Arg, r: Arg) => q[0] === r[0] && (q[1] === r[1] || JSON.stringify(q[1]) === JSON.stringify(r[1]))
    && r[2].every((k, i) => q[2][i] === k);
  let reads = v.reads ?? [];
  for (const p of parts) {
    if (reads.some(r => Array.isArray(r) && r.length === 3 && below(r, p))) continue;
    reads = [...reads.filter(r => !(Array.isArray(r) && r.length === 3 && below(p, r))), p];
  }
  return { ...v, reads };
}
export function withoutReads(v: Value): Value {
  if (!v.reads) return v;
  const { reads: _, ...rest } = v;
  return rest;
}
/** Selection inherits reads from its container. Avoid repeating them in the fields. Stop at a getter. */
export function factorReads(v: Value): Value {
  if (!v.fields || !v.reads) return v;
  const shared = new Set(v.reads.map(r => JSON.stringify(r)));
  function trim(x: Value): Value {
    if (!x.fields) return x;
    const { fields, ...out } = x;
    const kept: [string, Value][] = [];
    for (const [k, c] of fields) {
      let child = c;
      if (k.startsWith(GET)) { kept.push([k, c]); continue; }
      if (c.reads) {
        const reads = c.reads.filter(r => !shared.has(JSON.stringify(r)));
        if (reads.length !== c.reads.length) child = reads.length ? { ...c, reads } : withoutReads(c);
      }
      child = trim(child);
      if (!empty(child)) kept.push([k, child]);
    }
    return kept.length ? { ...out, fields: kept } : out;
  }
  return trim(v);
}
export function snapshot(v: Value, sampled: boolean): Value {
  if (sampled) v = readSelection(v);
  const out = { ...v }; delete out.reads;
  const mark = ([f, a, p, w]: Answer): Answer => [f, a, p.at(-1) === SNAPSHOT ? p : [...p, SNAPSHOT], w];
  const sample = ([d, i, p]: Arg): Arg => [d, i, p.flatMap(k => k === SAMPLE ? [] : [SAMPLE, k])];
  if (sampled && v.args) out.args = v.args.map(sample);
  if (sampled && v.reads) {
    const data = v.reads.filter(r => typeof r === "string" || !("watch" in r));
    if (data.length) out.reads = tuples(data.map((r): Read =>
      typeof r === "string" ? { peek: r } : !Array.isArray(r) ? r : r.length === 3 ? sample(r) : mark(r)));
  }
  if (v.answers) out.answers = v.answers.map(mark);
  if (v.fields) out.fields = v.fields.map(([k, child]) => [k, k.startsWith(GET) ? child : snapshot(child, sampled)]);
  return out;
}
function mapRead(r: Read, map: (v: Value) => Value, key = (k: string) => k, move = (p: Arg) => p): Read {
  if (typeof r === "string") return key(r);
  if ("peek" in r) return { peek: key(r.peek) };
  if ("watch" in r) return { watch: key(r.watch) };
  if (r.length === 3) return move(r);
  return [map(r[0]), mapActuals(r[1], map), r[2], r[3]];
}
/** RG-6d: only selecting or spreading a live record's field reads it.
 *  Its reads stay separate from eager reads of the same field of another alternative. */
const GET = "\0get:";
export function members(v: Value): [string, Value][] {
  const fs = v.fields ?? [];
  return fs.some(([k]) => k.startsWith(GET)) ? fs.map(([k, f]) => [k.startsWith(GET) ? k.slice(GET.length) : k, f]) : fs;
}
/** The callee has already been read. A call uses its ordinary property names. */
export function target(v: Value): Value {
  const out = { ...withoutReads(v) };
  if (out.args) out.args = out.args.map(([d, i, p]) => [d, i, p.filter(k => k !== SAMPLE)]);
  if (out.answers) out.answers = out.answers.map(([f, a, p, w]) => [f, a, p.filter(k => k !== SAMPLE && k !== SNAPSHOT), w]);
  return out;
}
function sampled(v: Value): boolean {
  const marked = (path: string[]) => path.includes(SNAPSHOT) || path.includes(SAMPLE);
  return !!v.reads?.some(r => typeof r !== "string" && ("peek" in r || Array.isArray(r) && marked(r[2])))
    || !!v.answers?.some(a => marked(a[2]))
    || !!v.fields?.some(([k, child]) => !k.startsWith(GET) && sampled(child));
}
function eager(v: Value, f: (x: Value) => void) {
  f(v);
  for (const [k, x] of v.fields ?? []) if (!k.startsWith(GET)) eager(x, f);
}
/** Eager data can wake a sample of the same source even after a field is discarded. */
function watch(out: Value, v: Value): Value {
  const reads: Read[] = [];
  const add = (r: Read) => {
    if (typeof r === "string") reads.push({ watch: r });
    else if ("watch" in r) reads.push(r);
    else if (Array.isArray(r) && r[2].at(-1) !== SNAPSHOT) {
      const p = r[2].at(-1) === WATCH ? r[2] : [...r[2], WATCH];
      reads.push(r.length === 3 ? [r[0], r[1], p] : [r[0], r[1], p, r[3]]);
    }
  };
  eager(v, x => { x.reads?.forEach(add); x.answers?.forEach(add); });
  return reads.length ? { ...out, reads: tuples(out.reads, reads) } : out;
}
export function dataReads(v: Value, f: (key: string) => void): void {
  const watched = new Set<string>(), samples: string[] = [];
  eager(v, x => {
    for (const r of x.reads ?? []) {
      if (typeof r === "string") f(r);
      else if ("watch" in r) watched.add(r.watch);
      else if ("peek" in r) samples.push(r.peek);
    }
  });
  for (const key of samples) if (watched.has(key)) f(key);
}
/** A bound factory instance keeps only its own sources under its new prefix. */
export function bindSources(v: Value, from: string, to: string): Value {
  const key = (k: string) => k.startsWith(from) ? to + k.slice(from.length) : k;
  const bind = (v: Value): Value => {
    const out = { ...v };
    if (v.reads) out.reads = v.reads.map(r => mapRead(r, bind, key));
    if (v.writes) out.writes = v.writes.map(key);
    if (v.sources) out.sources = v.sources.map(([k, ...p]) => [key(k), ...p]);
    if (v.stores) out.stores = v.stores.map(([at, [k, ...p]]) => [at, [k === CALLED ? k : key(k), ...p]]);
    if (v.fields) out.fields = v.fields.map(([k, f]) => [k, bind(f)]);
    if (v.result) out.result = bind(v.result);
    if (v.adapters) out.adapters = v.adapters.map(([f, a, m]) => [bind(f), a.map(bind), m]);
    if (v.runs) out.runs = mapRuns(v.runs, ([f, a, m]) => [bind(f), mapActuals(a, bind), m]);
    if (v.answers) out.answers = v.answers.map(([f, a, p, w]) => [bind(f), mapActuals(a, bind), p, w]);
    return out;
  };
  return bind(v);
}
/** Whether a part of this value is opaque and `checked`. The crate's `some_checked`. */
export function someChecked(v: Value): boolean {
  const calls = [...period(v.runs ?? []), ...(v.answers ?? [])];
  return !!v.checked || (v.fields ?? []).some(([, f]) => someChecked(f)) || !!v.result && someChecked(v.result) || calls.some(([t, a]) => someChecked(t) || a.some(v => typeof v !== "number" && someChecked(v)));
}
const ANY: string[] = ["*"];
export function widenHeld(old: Value, next: Value): Value {
  const value = joinWith(old, next, true);
  let depth = DEEPEST;
  while (depth > 1 && nodesCut(value, depth) > LOCAL_NODES) depth--;
  return cutResults(cut(value, depth, true), DEEPEST);
}
const RESULT = "\0result";
function withRepeatedResult(v: Value, answer: Value): Value {
  if (!v.cycles?.some(p => p.length === 1 && p[0] === RESULT)) return answer;
  const { reads, ...next } = v, keep = reads?.filter(r => !Array.isArray(r));
  return joinAlternatives(answer, keep?.length ? { ...next, reads: keep } : next);
}
// The suffix may be folded across result boundaries only when it
// contains no deferred calls and only immediate parameter reads. Keep the
// checked bounds for places that cannot move across their binder.
function cutResults(v: Value, left: number): Value {
  if (!left) {
    const work: [Value, boolean][] = [[v, false]];
    let flat: Value = {}, reads: Value = {};
    while (work.length) {
      const [{ fields, result, cycles, ...own }, nested] = work.pop()!;
      if (own.args || own.adapters || own.answers || own.runs) return v;
      if (own.reads) {
        const parts = own.reads.filter((r): r is Arg | Answer => Array.isArray(r));
        if (parts.some(r => r.length !== 3 || r[0] !== 0)) return v;
        if (parts.length) reads = joinAlternatives(reads, { reads: parts });
        if (nested) {
          own.reads = own.reads.filter(r => !Array.isArray(r));
          if (!own.reads.length) delete own.reads;
        }
      }
      flat = joinAlternatives(flat, own);
      for (const [, f] of fields ?? []) work.push([f, nested]);
      if (result) work.push([result, true]);
    }
    if (!empty(reads)) flat = { ...flat, result: reads };
    return empty(flat) ? {} : { ...flat, cycles: [ANY, [RESULT]] };
  }
  if (!v.fields && !v.result) return v;
  const out = { ...v };
  if (v.fields) out.fields = v.fields.map(([k,f]) => [k,cutResults(f,left)]);
  if (v.result) out.result = cutResults(v.result,left - 1);
  return out;
}
function cut(v: Value, k: number, alternatives = false): Value {
  if (!v.fields?.length) return v;
  if (k > 0) return { ...v, fields: v.fields.map(([key, f]): [string, Value] => [key, cut(f, k - 1, alternatives)]) };
  const acc = below(v, alternatives), { fields: _, ...own } = v;
  return empty(acc) ? own : { ...own, fields: [["*", join(acc, { cycles: [ANY] })]] };
}
export function bounded(v: Value, limit = LOCAL_NODES): Value {
  if (nodes(v) <= limit) return v;
  const wide = Math.max(limit, nodesCut(v, 1));
  for (let k = height(v); k > 0; k--) if (nodesCut(v, k) <= wide) return cut(v, k);
  return cut(v, 0);
}
/** A signature's value: bounded at MAX_NODES, its fields' and its result's too. The crate's `Value::exported`. */
export function exported(v: Value): Value {
  const r = bounded(v, MAX_NODES);
  const out: Value = { ...r };
  if (r.fields) out.fields = r.fields.map(([k, f]): [string, Value] => [k, exported(f)]);
  if (r.result) out.result = exported(r.result);
  return out;
}
/** Parameter paths joined (2026-12-15): one entry per path; two copies of the same path are one copy whose names written
 *  after it are those both name (a field either copy may hold is the copy's). The crate's `args_join`. */
function argsJoin(a: Arg[] = [], b: Arg[] = []): Arg[] {
  const out: Arg[] = [];
  for (const x of [...a, ...b]) {
    const key = JSON.stringify(x);
    if (out.some(y => JSON.stringify(y) === key)) continue;
    const p = x[2], last = p[p.length - 1];
    if (last?.startsWith(COPY)) {
      const head = JSON.stringify([x[0], x[1], p.slice(0, -1)]);
      const i = out.findIndex(y => y[2].length && y[2][y[2].length - 1].startsWith(COPY) && JSON.stringify([y[0], y[1], y[2].slice(0, -1)]) === head);
      if (i >= 0) {
        const mine = copyExcept(last), kept = copyExcept(out[i][2][out[i][2].length - 1]).filter(k => mine.includes(k));
        out[i] = [out[i][0], out[i][1], [...p.slice(0, -1), kept.length ? COPY + JSON.stringify(kept) : COPY]];
        continue;
      }
    }
    out.push(x);
  }
  return out;
}
/** The copy step on a parameter's path: `COPY`, or `COPY` and the names written after the copy as JSON. The crate's. */
export const COPY = "\0copy";
const WATCH = "\0watch";
export const SAMPLE = "\0sample";
export const SNAPSHOT = "\0peek";
export function copyExcept(step: string): string[] {
  const t = step.slice(COPY.length);
  if (!t) return [];
  try { const v = JSON.parse(t); return Array.isArray(v) ? v : []; } catch { return []; }
}
/** A name a record defines for certain after what came before: what came before under it is gone. `Value::overwrite`. */
export function overwrite(v: Value, key: string): Value {
  const out: Value = { ...v };
  if (v.fields) { const fields = v.fields.filter(([k]) => k !== key && k !== GET + key); if (fields.length) out.fields = fields; else delete out.fields; }
  if (v.restOrigins) out.restOrigins = v.restOrigins.map(([w, m, except]) => [w, m, except.includes(key) ? except : [...except, key]]);
  const step = (p: string[]) => {
    const last = p[p.length - 1];
    if (last === undefined || !last.startsWith(COPY)) return p;
    const except = copyExcept(last);
    return [...p.slice(0, -1), COPY + JSON.stringify(except.includes(key) ? except : [...except, key])];
  };
  if (v.args) out.args = v.args.map(([d, i, p]) => [d, i, step(p)]);
  if (v.answers) out.answers = v.answers.map(([f, a, p, wait]) => [f, a, step(p), wait]);
  return out;
}
/** A record field written by name: it overrides what came before under that name. The crate's `Value::set_field`. */
export function setField(v: Value, key: string, x: Value): Value {
  return join(overwrite(v, key), field(key, x));
}
/** In `Value.stores`: what is given is called while something is computed. The crate's `CALLED`. */
export const CALLED = "!";
/** The longest path of a source read that is kept: past it, anything below. */
const short = (p: string[]): string[] => p.length > DEEPEST ? [...p.slice(0, DEEPEST), ALL] : p;
/** A step on the path of a source read. */
const step = (p: string[], key: string): string[] => p[p.length - 1] === ALL || p[0] === UNKNOWN || p[0] === ANY_WRITE ? p : short([...p, key]);
/** Many paths of the sources read (a cycle of writes makes them): each source at any path, and of many sources, any (`*`). */
function few(xs: string[][]): string[][] {
  const any = xs.some(p => p[0] === ANY_WRITE);
  if (xs.length <= 8 && !any) return xs;
  const out = tuples(xs.map(p => p[0] === UNKNOWN ? p : [p[0], ALL]));
  return any || out.length > 8 ? [[ANY_WRITE], ...(out.some(p => p[0] === UNKNOWN) ? [[UNKNOWN]] : [])] : out;
}
/** In `Value.sources`: a function given from elsewhere, not known here, is called. The crate's `UNKNOWN`. */
export const UNKNOWN = "?";
/** With `given`: what is called there may be a function given from elsewhere (`UNKNOWN`). The crate's `known_sources`. */
const knownSources = (v: Value, given: boolean): Value => given && !v.sources?.some(p => p[0] === UNKNOWN) ? { ...v, sources: [...v.sources ?? [], [UNKNOWN]] } : v;
/** Each call once: what calling it may do, not how often. The crate's `each_once`. */
function eachOnce(v: Value): Value {
  const { blocks: _, ...out } = v;
  if (v.runs && v.runs.length > 1) { const runs: Run[] = []; for (const r of period(v.runs)) if (!runs.some(x => same(x, r))) runs.push(r); out.runs = runs; }
  if (v.result) out.result = eachOnce(v.result);
  return out;
}
/** Every part of it, and what calling it answers, is it again. The crate's `any_part`. */
export const ANY_PART: Value = { cycles: [["*"], ["\0result"]] };
/** Whether that is so. */
export const repeats = (v: Value): boolean => !!v.cycles?.some(p => p.length === 1 && p[0] === "\0result");
/** A JavaScript value typed `any`: what calling any part of it answers holds, and may call, what it is given. (A call of the value
 *  itself is a command, R-io-4: that is not its parts'.) The crate's `any_js`. */
export const ANY_JS: Value = (() => {
  const answer: Value = { args: [[0, { rest: 0 }, ["*", "\0given"]]], result: { runs: [[{ args: [[1, { rest: 0 }, ["*"]]] }, [], "may"]] }, ...ANY_PART };
  return { result: answer, fields: [["*", { result: answer, ...ANY_PART }]] };
})();
/** The parts of the parameters of the function `depth` out that `v` holds, each with where it stands, or, called, what may call it.
 *  The crate's `holds_parameters`. */
export function holdsParameters(v: Value, depth: number, on: string[], out: [At, string[], boolean][]): void {
  const named = (v: Value, depth: number): At[] => {
    const place = ([d, arg, path]: Arg, more: string[]): At[] => {
      const p = [...path, ...more].filter(k => k !== GIVEN);
      return d !== depth || typeof arg !== "number" && "context" in arg ? [] : [typeof arg === "number" ? atBounded(arg, p) : atPart(atOfRest(arg.rest, p), [])];
    };
    return [...(v.args ?? []).flatMap(a => place(a, [])), ...(v.answers ?? []).flatMap(([f, , path]) => (f.args ?? []).flatMap(a => place(a, [ANSWER, ...path])))];
  };
  const add = (v: Value, depth: number, on: string[], called: boolean) => { for (const at of named(v, depth)) out.push([at, on, called]); };
  add(v, depth, on, false);
  // bound, it is called by the call; given to a function not known here, it may be anywhere in the answer
  for (const [f, prefix] of v.adapters ?? []) for (const x of [f, ...prefix]) add(x, depth, on, true);
  for (const [, given] of v.answers ?? []) for (const x of given) if (typeof x !== "number") add(x, depth, [...on, ALL], false);
  if (on.length >= DEEPEST) return;
  for (const [k, f] of members(v)) holdsParameters(f, depth, [...on, k], out);
  if (!v.result) return;
  for (const [f] of period(v.result.runs ?? [])) add(f, depth + 1, on, true);
  holdsParameters(v.result, depth + 1, [...on, ANSWER], out);
}
/** Whether it, a field or item of it, or what calling it answers or calls, may be a function given from elsewhere. The
 *  crate's `given`. */
export function given(v: Value): boolean {
  const work = [v], seen = new Set<Value>();
  for (let x = work.pop(); x; x = work.pop()) {
    if (seen.has(x)) continue;   // parts are shared: each once
    seen.add(x);
    if (x.opaque || x.sources?.some(p => p[0] === UNKNOWN)) return true;
    if (x.result) work.push(x.result);
    for (const [, f] of x.fields ?? []) work.push(f);
    if (x.runs) for (const [f] of period(x.runs)) work.push(f);
  }
  return false;
}
/** Whether what is here may be called, or holds what may be: 2, of its own; 1, only what the call was given; 0, nothing. The
 *  crate's `callables`. */
export function callables(v: Value): 0 | 1 | 2 {
  if (v.effect || v.result || v.adapters?.length || v.setup || v.opaque || v.sources?.length || v.inputs?.length || v.local?.length) return 2;
  let out: 0 | 1 | 2 = v.args?.length || v.answers?.length ? 1 : 0;
  for (const [, f] of v.fields ?? []) { const of = callables(f); if (of > out) out = of; }
  return out;
}
export const hasStores = (v: Value): boolean => !!v.stores?.length || !!v.fields?.some(([, f]) => hasStores(f)) || !!v.result && hasStores(v.result) || !!v.runs?.some(r => hasStores(r[0]));
/** IO-2 (2026-12-21): each `stores` here as `close` says it: a signature's, where what the module calls while computing is
 *  known. The crate's `close_stores`. */
export function closeStores(v: Value, close: (xs: [At, string[]][]) => [At, string[]][]): Value {
  const go = (x: Value): Value => closeStores(x, close), { stores, ...out } = v;
  const closed = stores?.length ? close(stores) : [];
  if (closed.length) (out as Value).stores = closed;
  if (out.fields) out.fields = out.fields.map(([k, f]) => [k, go(f)]);
  if (out.result) out.result = go(out.result);
  if (out.adapters) out.adapters = out.adapters.map(([f, a, k]) => [go(f), a.map(go), k]);
  if (out.runs) {
    out.runs = mapRuns(out.runs, ([f, a, m]) => [go(f), mapActuals(a, go), m]);
    if (out.runs.some(r => r[2] === "may" && empty(r[0]))) { out.runs = Array.from(out.runs).filter(r => r[2] !== "may" || !empty(r[0])); if (!out.runs.length) delete out.runs; }
  }
  if (out.answers) out.answers = out.answers.map(([f, a, p, w]) => [go(f), mapActuals(a, go), p, w]);
  if (out.reads) out.reads = out.reads.map(r => mapRead(r, go));
  return out;
}
export function select(v: Value, key: string): Value {
  let out: Value = v.opaque ? { opaque: true, ...(v.checked && { checked: true }) } : {};
  if (key === "call" || key === "apply" || key === "bind") {
    // Symbolic paths are also selected below, once their receiver is known. Kept for an inert function too
    // (`calm.bind`): run through call it acts on another (`calm.bind.call(log)`, `rethis`).
    const { args, answers, ...target } = v;
    out.adapters = [[target, [], key]];
    if (v.mutates) out.mutates = v.mutates.map(key === "apply" ? packed : shifted);
    if (key === "bind" && v.owned) out.owned = true;
  }
  if (v.args) out.args = v.args.map(([d, i, p]) => [d, i, [...p, key]]);
  if (v.answers) out.answers = v.answers.map(([f, a, path, wait]) => [f, a, [...path, key], wait]);
  if (v.inputs) out.inputs = v.inputs.map(([r, p]) => [r, [...p, key]]);
  if (v.sources) out.sources = v.sources.map(p => step(p, key));
  if (v.reads) out.reads = v.reads;
  // a part of a shared value is shared (`roles[0]`, `cfg.list`)
  const origins = tuples(v.origins, (v.restOrigins ?? []).filter(([, , except]) => key === "*" || !except.includes(key)).map(([w, m]): [string, boolean] => [w, m]));
  if (origins.length) out.origins = origins;
  for (const [first, ...rest] of v.cycles ?? []) {
    if (first !== RESULT && (first === key || first === "*" || key === "*")) {
      const target = rest.reduceRight<Value>((value, step) =>
        step === RESULT ? { result: value } : field(step, value), v);
      out = join(out, target);
    }
  }
  for (const [k, f] of members(v)) if (k === key || k === "*" || key === "*") out = join(out, f);
  if (sampled(out)) out = watch(out, v);
  return out;
}
export function project(v: Value, path: string[]): Value {
  for (const [i, k] of path.entries()) {
    if (k.startsWith("\0repeat:")) {
      // A recursive callback selector repeats only the declared edges.
      // Keep the selector on unresolved parameters for higher-order calls.
      let routes: string[][];
      try { routes = JSON.parse(k.slice("\0repeat:".length)); } catch { return {}; }
      if (!Array.isArray(routes) || !routes.every(p => Array.isArray(p) && p.length && p.every(x => typeof x === "string"))) return {};
      const suffix = path.slice(i + 1);
      let out: Value = {};
      const pending = [v], seen = new Set<Value>();
      while (pending.length) {
        const node = pending.pop()!;
        if (seen.has(node)) continue;
        seen.add(node);
        const { args, answers, inputs, sources, ...concrete } = node;
        let refs: Value = { args, answers, inputs, sources };
        for (const step of path.slice(i)) refs = select(refs, step);
        out = join(out, join(project(concrete, suffix), refs));
        for (const route of routes) {
          let level = [node];
          for (const step of route) level = level.flatMap(x => members(x).filter(([k]) => step === "*" || k === "*" || k === step).map(([, f]) => f));
          pending.push(...level);
        }
      }
      return out;
    }
    if (k === GIVEN) {
      const { reads: _r, opaque, checked: _c, ...rest } = callablePart(v), mark = (p: string[]) => p[p.length - 1] === GIVEN ? p : [...p, GIVEN];
      v = eachOnce(knownSources(rest, !!v.opaque));
      if (v.args) v.args = v.args.map(([d, j, p]) => [d, j, mark(p)]);
      if (v.answers) v.answers = v.answers.map(([f, a, p, w]) => [f, a, mark(p), w]);
      continue;
    }
    if (k === SAMPLE) {
      v = { ...v };
      if (v.fields) v.fields = v.fields.map(([key, f]) => [key, key.startsWith(GET) ? snapshot(f, true) : f]);
      if (v.args) v.args = v.args.map(([d, j, p]) => [d, j, [...p, SAMPLE]]);
      if (v.answers) v.answers = v.answers.map(([f, a, p, w]) => [f, a, [...p, SAMPLE], w]);
      continue;
    }
    if (k === WATCH) { v = watch({}, v); continue; }
    if (k === SNAPSHOT) { v = snapshot(v, true); continue; }
    if (k.startsWith(COPY)) { v = copyExcept(k).reduce(overwrite, copied(v)); continue; }
    if (k === "**") {
      // Defer deep selection through helper arguments and callback answers.
      const { args, answers, inputs, sources, ...value } = v;
      let all = join(value, select({ args, answers, inputs, sources }, "**"));
      for (const [, f] of v.fields ?? []) all = join(all, project(f, ["**"]));
      return all;
    }
    v = select(v, k);
  }
  return v;
}
// A value moved under a returned closure keeps references to its outer parameters.
// References bound by a callable inside the value itself keep their original depth.
/** `v`, as something `by` functions further in names it. The crate's `out_of`. */
export const outOf = (v: Value, by: number): Value => shift(v, by);
function shift(v: Value, by: number, bound = 0): Value {
  if (!by) return v;
  const out = { ...v };
  const moved = ([d, i, p]: Arg): Arg => [d < bound ? d : d + by, i, p];
  if (v.args) out.args = v.args.map(moved);
  const move = (x: Value) => shift(x, by, bound);
  if (v.reads) out.reads = v.reads.map(r => mapRead(r, move, undefined, moved));
  if (v.adapters) out.adapters = v.adapters.map(([f, a, m]) => [move(f), a.map(move), m]);
  if (v.runs) out.runs = mapRuns(v.runs, ([f, a, m]) => [move(f), mapActuals(a, move), m]);
  if (v.answers) out.answers = v.answers.map(([f, a, p, wait]) => [move(f), mapActuals(a, move), p, wait]);
  if (v.fields) out.fields = v.fields.map(([k, f]) => [k, shift(f, by, bound)]);
  if (v.result) out.result = shift(v.result, by, bound + 1);
  return out;
}
/** C-3, O-4b (2026-12-18, follow-ups 2): what a value holds as far as calling it goes — what it writes, keeps, relays and
 *  calls, its parameter places, the actions and closures it names, and the same of its fields, answer and calls — and none
 *  of its other facts (a source read is not a pending read where it is called). The crate's `Value::callable_part`. */
export function callablePart(v: Value): Value {
  const out: Value = {};
  if (v.effect) out.effect = v.effect;
  if (v.undecided !== undefined) out.undecided = v.undecided;
  if (v.opaque) { out.opaque = true; if (v.checked) out.checked = true; }
  if (v.writes) out.writes = [...v.writes];
  if (v.reads) out.reads = v.reads;
  if (v.sources) out.sources = v.sources;
  if (v.stores) out.stores = v.stores;
  if (v.inputs) out.inputs = inputsJoin(v.inputs.map(([r, p]) => [r, short(p)]));
  if (v.local) out.local = [...v.local];
  if (v.relays) out.relays = v.relays;
  if (v.invokes) out.invokes = v.invokes;
  if (v.mutates) out.mutates = v.mutates;
  if (v.keeps) out.keeps = [...v.keeps];
  if (v.escapes) out.escapes = [...v.escapes];
  if (v.args) out.args = v.args;
  if (v.adapters) out.adapters = v.adapters.map(([f, a, k]) => [callablePart(f), a.map(callablePart), k]);
  if (v.runs) out.runs = mapRuns(v.runs, ([f, a, m]) => [callablePart(f), mapActuals(a, callablePart), m]);
  if (v.answers) out.answers = v.answers.map(([f, a, p, w]) => [callablePart(f), mapActuals(a, callablePart), p, w]);
  if (v.blocks) out.blocks = v.blocks;
  if (v.cycles) out.cycles = v.cycles;
  const fields = (v.fields ?? []).map(([k, f]): [string, Value] => [k, callablePart(f)]).filter(([, f]) => !empty(f));
  if (fields.length) out.fields = fields;
  if (v.result) { const r = callablePart(v.result); if (!empty(r)) out.result = r; }
  // Even a flat write or local identity must survive repeated wildcard selections.
  if (out.cycles && Object.keys(out).length === 1) delete out.cycles;
  return out;
}
/** C-3, O-4b (2026-12-18, follow-ups 3): a value given at a parameter declared as data: opacity of a value typed by a bare
 *  type parameter (\`checked\`) is none there, as TypeScript checks it against the declared type; everything else stays (a
 *  function written there is a TypeScript error, and a value of \`any\` is not checked). The crate's \`Value::data_part\`. */
export function dataPart(v: Value): Value {
  const { fields, ...rest } = v;
  let out: Value = rest;
  if (out.opaque && out.checked) { const { opaque: _o, checked: _c, ...r } = out; out = r; }
  const fs = (fields ?? []).map(([k, f]): [string, Value] => [k, dataPart(f)]).filter(([, f]) => !empty(f));
  return fs.length ? { ...out, fields: fs } : out;
}
export function publicValue(v: Value): Value {
  const { inputs, fields, result, runs, answers, local: _local, blocks: _blocks, origins: _origins, restOrigins: _rest, shares, copies, ...base } = v;
  let out: Value = base;
  if (v.reads) out.reads = v.reads.map(r => mapRead(r, publicValue));
  if (v.adapters) out.adapters = v.adapters.map(([f, a, m]) => [publicValue(f), a.map(publicValue), m]);
  if (runs) out.runs = Array.from(runs, ([f, a, m]) => [publicValue(f), mapActuals(a, publicValue), m]);
  if (answers) out.answers = answers.map(([f, a, p, wait]) => [publicValue(f), mapActuals(a, publicValue), p, wait]);
  for (const [k, f] of fields ?? []) out = join(out, field(k, publicValue(f)));
  if (result) {
    const child = publicValue(result);
    if (!empty(child)) out.result = child;
  }
  // last, in the order the crate prints them and a signature reads them back (\`result\`, \`shares\`, \`copies\`, \`data\`)
  const { data, ...rest } = out;
  return { ...rest, ...(shares && { shares }), ...(copies && { copies }), ...(data && { data }) };
}
/** What an exported function answers, as its signature carries it (`publicValue` after): origins become `shares`. The crate's `Value::shared`. */
export function shared(v: Value): Value {
  const { origins, restOrigins, shares, copies, ...out }: Value = { ...v };
  let r: Value = { ...out, ...sharesOf(shares, (origins ?? []).map(([, m]) => m), [...(copies ?? []), ...(restOrigins ?? []).map(([, m, e]): [boolean, string[]] => [m, e])]) };
  if (r.runs) r.runs = mapRuns(r.runs, ([f, args, m]) => [f, mapActuals(args, shared), m]);
  if (r.fields) r = { ...r, fields: r.fields.map(([k, f]) => [k, shared(f)]) };
  if (r.result) r = { ...r, result: shared(r.result) };
  return r;
}
/** A signature's `shares`, read where it is imported: `text` names the import's place. The crate's `Value::localized`. */
export function localized(v: Value, text: (module: boolean) => string): Value {
  const { shares, copies, ...out } = v;
  // a place with no text is none (the crate's `origin_text` answers nothing for it)
  const at = shares?.map((m): [string, boolean] => [text(m), m]).filter(([w]) => w);
  const rest = copies?.map(([m, e]): [string, boolean, string[]] => [text(m), m, e]).filter(([w]) => w);
  if (at?.length) out.origins = tuples(out.origins, at);
  if (rest?.length) out.restOrigins = rests(out.restOrigins, rest);
  if (out.runs) out.runs = mapRuns(out.runs, ([f, args, m]) => [f, mapActuals(args, a => localized(a, text)), m]);
  if (out.fields) out.fields = out.fields.map(([k, f]) => [k, localized(f, text)]);
  if (out.result) out.result = localized(out.result, text);
  return out;
}
// Substitute only the returned parts of an argument, keeping siblings independent.
type Context = (key: string) => Value;
function apply(v: Value, args: Value[], depth: number, fuel: number, budget: { left: number }, context: Context, tail?: Value): Value {
  const { args: refs, fields, result, runs, answers, reads, ...base } = v;
  let out: Value = base;
  const sub = (x: Value) => apply(x, args, depth, fuel, budget, context, tail);
  if (v.adapters) out.adapters = v.adapters.map(([f, a, m]) => [sub(f), a.map(sub), m]);
  if (runs) {
    const before = budget.left, given = out;
    const transform = ([f, a, m]: Run): Run => [sub(f), mapActuals(a, sub), m];
    const block = period(runs).map(transform);
    const extra = (before - budget.left) * (copies(runs) - 1);
    if (budget.left > extra) {
      budget.left -= extra;
      out.runs = repeat(block, copies(runs));
    } else {
      for (let i = 1; i < copies(runs); i++) for (const r of period(runs)) block.push(transform(r));
      out.runs = block;
    }
    out = settleMay(given, fuel, budget, context);
  }
  const resolve = ([f, a, path, wait]: Answer) => {
    const answer = invoke(sub(f), expand(mapActuals(a, sub)), "return", context, undefined, fuel - 1, budget).answer;
    return project(wait ? awaited(answer) : answer, path);
  };
  for (const r of reads ?? []) {
    if (!Array.isArray(r)) out = join(out, { reads: [r] });
    else if (r.length === 4) {
      const v = resolve(r);
      out = readOperand(out, v);
      for (const [k, field] of v.fields ?? []) if (!k.startsWith(GET)) out = watch(out, field);
    }
  }
  for (const a of answers ?? []) out = join(out, resolve(a));
  for (const [k, child] of fields ?? []) out = join(out, field(k, sub(child)));
  if (result) {
    const nested = apply(result, args, depth + 1, fuel, budget, context, tail);
    // into its own result, as the crate does: the positions it declares as data (\`data\`) still bind it
    if (!empty(nested)) out = join(out, { result: nested, ...(out.data && { data: out.data }) });
  }
  const take = ([d, i, path]: Arg, reading = false) => {
    if (d !== depth) {
      const part: Arg = [d > depth ? d - 1 : d, i, path];
      out = join(out, reading ? { reads: [part] } : { args: [part] });
      return;
    }
    // Keep each rest element distinct, including across returned closures.
    let arg: Value;
    if (typeof i === "number") arg = args[i] ?? (tail ? select(tail, String(i - args.length)) : {});
    else if ("context" in i) arg = context(i.context);
    else if (tail) arg = tail;
    else {
      const fields = args.slice(i.rest).map((v, k): [string, Value] => [String(k), v]).filter(([, v]) => !empty(v));
      arg = fields.length ? { fields } : {};
    }
    const value = shift(project(arg, path), depth);
    if (reading) out = readOperand(out, value);
    else out = join(out, path.length ? withoutReads(value) : value);
  };
  for (const p of refs ?? []) take(p);
  for (const r of reads ?? []) if (Array.isArray(r) && r.length === 3) take(r, true);
  return factorReads(out);
}
/** What a JavaScript function's answer may call, once what it was given is known: a command, or what is still a parameter's,
 *  each once. So `compose(compose(f, g), h)` holds three functions, however deep, and one given only functions that compute
 *  holds none. The crate's `settle_may`. */
function settleMay(v: Value, fuel: number, budget: { left: number }, context: Context): Value {
  const settles = ([t, a, m]: Run) => m === "may" && !t.stores?.length && !a.length;
  const plain = ([t]: Run) => !t.effect && !t.result && !t.fields?.length && !t.adapters?.length && symbolic(t);
  if (fuel <= 1 || !v.runs?.some(r => settles(r) && !plain(r))) return v;
  const all = Array.from(v.runs), runs = all.filter(r => !settles(r));
  const add = (r: Run) => { if (!runs.some(x => same(x, r))) runs.push(r); };
  const { runs: open, effect, undecided, inputs, sources } = mayCall({}, all.filter(settles), fuel, budget, context);
  for (const r of open ?? []) add(r);
  if (effect || inputs || sources) add([{ ...(effect && { effect }), ...(undecided !== undefined && { undecided }), ...(inputs && { inputs }), ...(sources && { sources }) }, [], "may"]);
  const { runs: _, ...rest } = v;
  return runs.length ? { ...rest, runs } : rest;
}
/** The draft that alone says the two together are io: one that is so by a decision, or by another draft's lack of one, says it too. */
const undecidedOf = (a: Value, b: Value): string | undefined => !a.effect ? b.undecided : !b.effect ? a.undecided
  : a.undecided === undefined || b.undecided === undefined ? undefined : a.undecided < b.undecided ? a.undecided : b.undecided;
/** Only what a parameter gives. The crate's `symbolic`. */
const symbolic = (v: Value): boolean => !!(v.args?.length || v.answers?.length) && Object.keys(v).every(k => k === "args" || k === "answers");
/** The effect of calls that may be made ("may"), and nothing else of them. The crate's `run_callbacks`. */
function mayCall(effects: Value, calls: Runs, fuel: number, budget: { left: number }, context: Context): Value {
  for (const [callee, stored] of calls) {
    const { effect, undecided, inputs, sources, stores, runs } = knownSources(invoke(callee, expand(stored), "sync", context, undefined, fuel - 1, budget).effects, !!callee.opaque);
    effects = join(effects, { ...(effect && { effect: "io" as const }), ...(undecided !== undefined && { undecided }), ...(inputs && { inputs }), ...(sources && { sources }), ...(stores && { stores }),
      ...(runs && { runs: mapRuns(runs, ([t, a]) => [t, a, "may"]) }) });
  }
  return effects;
}
/** IO-2 (2026-12-21): what a call with these arguments stores (`stores`) that is a command, and, where a part stored is still
 *  made of a parameter, the call as whoever gives that parameter will ask it again. The crate's `stored_calls`. */
function storedCalls(f: Value, args: Value[], tail: Value | undefined, fuel: number, budget: { left: number }, context: Context): { stores?: [At, string[]][]; run?: Run } {
  const out: [At, string[]][] = [], waiting: [At, string[]][] = [];
  for (const [at, to] of f.stores ?? []) {
    const [from, on, rest] = atPicks(at), [part, all] = splitAll(rest);
    const given = args.slice(from, on ? undefined : from + 1).map(a => selectPath(a, part));
    if (tail && (on || from >= args.length)) given.push(project(select(tail, "*"), part));
    const last = to[to.length - 1], ends = to.length > 1 && (last === ANSWER || last === ALL), called = to[0] === CALLED;
    for (const v of given) commands(v, [], fuel, budget, context, (path, effect) => {
      if (called && !all && path.length) return;
      const x: [At, string[]] = [effect === "action" ? 1 : 0, called || ends ? to : [...to, ...path]];
      if (!out.some(y => same(x, y))) out.push(x);
    });
    if (given.some(v => free(v, 0))) waiting.push([at, to]);
  }
  return { ...(out.length && { stores: out }), ...(waiting.length && { run: [{ stores: waiting }, pack(args.map(withoutReads)), "may"] as Run }) };
}
/** The effect of calling each part of a value, by its path. */
function commands(v: Value, at: string[], fuel: number, budget: { left: number }, context: Context, f: (path: string[], effect: "action" | "io") => void): void {
  if (v.effect || v.result || v.adapters) {
    const { fields: _, stores: _s, ...own } = v, effect = invoke(own, [], "sync", context, undefined, fuel - 1, budget).effects.effect;
    if (effect) f(at, effect);
  }
  if (at.length < DEEPEST) for (const [k, x] of members(v)) commands(x, [...at, k], fuel, budget, context, f);
}
/** Whether this is, or calls, something of a parameter `depth` functions out or further. The crate's `free`. */
export function free(v: Value, depth: number): boolean {
  const args = (xs: Actuals) => xs.some(a => typeof a !== "number" && free(a, depth));
  return !!v.args?.some(a => a[0] >= depth) || !!v.fields?.some(([, f]) => free(f, depth))
    || !!v.answers?.some(([t, a]) => free(t, depth) || args(a)) || !!v.runs?.some(([t, a]) => free(t, depth) || args(a))
    || !!v.adapters?.some(([t, a]) => free(t, depth) || a.some(x => free(x, depth))) || !!v.result && free(v.result, depth + 1);
}
// Preserve the await across substitution of an as-yet unknown callback.
// `F.call`, `F.apply` and `F.bind` are Function.prototype's methods read off F; run through call, apply or bind they act
// on that call's `this`, not on F: `F.bind.call(T, …)` is `T.bind(…)`. A bound function ignores `this`. The crate's
// `Value::rethis`.
function rethis(target: Value, self: Value | undefined): Value {
  const own = target.adapters?.filter(([, , k]) => k !== "bound") ?? [];
  if (!own.length) return target;
  const bound = target.adapters!.filter(([, , k]) => k === "bound");
  const { adapters: _, ...rest } = target;
  let out: Value = bound.length ? { ...rest, adapters: bound } : rest;
  for (const [, , k] of own) out = join(out, select(self ?? {}, k));
  return out;
}
/** W-1a: through Function.prototype's own include what the call's `this` changes (`same.call.call(add, null, src)`). */
export function mutatesAt(f: Value, args: Value[], fuel = 8): At[] {
  const out: At[] = [...(f.mutates ?? [])];
  if (fuel) for (const [held, prefix, kind] of f.adapters ?? []) {
    const target = kind === "bound" ? held : rethis(held, args[0]);
    if (kind === "call") out.push(...mutatesAt(target, args.slice(1), fuel - 1).map(shifted));
    if (kind === "apply") out.push(...mutatesAt(target, [], fuel - 1).map(packed));
    if (kind === "bound") out.push(...after(mutatesAt(target, [...prefix, ...args], fuel - 1), prefix.length));
  }
  return uniqueAt(out).sort(atCmp);
}
/** R-f-6 (2026-12-15): whether calling `f` with `args` calls a function whose row declares `rejects(…)` (`rejecting`, an
 *  action that declares it): itself, or through Function.prototype's own what it runs (`save.bind(null)`,
 *  `quiet.bind.call(save, null)`). The crate's `Value::call_rejects`. */
export function callRejects(f: Value, args: Value[], fuel = 8): boolean {
  if (f.rejecting || f.effect === "action" && !!f.rejects?.length) return true;
  // A returned closure can already have a concrete callback substituted.
  if (fuel) for (const [target, actual, mode] of period(f.result?.runs ?? []))
    if ((mode === "return" || mode === "sync") && callRejects(target, expand(actual), fuel - 1)) return true;
  if (fuel) for (const [held, prefix, kind] of f.adapters ?? []) {
    const target = kind === "bound" ? held : rethis(held, args[0]);
    if (kind === "call" && callRejects(target, args.slice(1), fuel - 1)) return true;
    if (kind === "apply" && callRejects(target, [], fuel - 1)) return true;
    if (kind === "bound" && callRejects(target, [...prefix, ...args], fuel - 1)) return true;
  }
  return false;
}
export function awaited(v: Value): Value {
  const { promise, rejected, ...answer } = v;
  if (v.answers) answer.answers = v.answers.map(([f, a, path]) => [f, a, path, true]);
  return answer;
}

// Instantiate the callback obligations separately from the returned value.
// Only unresolved targets cross another function boundary. An inner synchronous
// consumer (e.g. a comparator) cannot be made async by awaiting the outer call.
export const CALL_LIMIT = 2048;
/** An argument may contain several earlier calls even on a very short path. */
export function callsFit(v: Value): boolean {
  let left = CALL_LIMIT;
  const fits = (x: Value): boolean => {
    const call = ([f, args]: Run | Answer | NonNullable<Value["adapters"]>[number]) =>
      --left >= 0 && fits(f) && args.every(a => typeof a === "number" || fits(a));
    if (x.fields?.some(([, field]) => !fits(field)) || x.result && !callsFit(x.result)) return false;
    if (x.runs) {
      const before = left;
      if (!period(x.runs).every(call)) return false;
      left -= (before - left) * (copies(x.runs) - 1);
      if (left < 0) return false;
    }
    return (!x.answers || x.answers.every(call))
      && (!x.reads || x.reads.every(r => !Array.isArray(r) || r.length !== 4 || call(r)))
      && (!x.adapters || x.adapters.every(call));
  };
  return fits(v);
}
export function invoke(f: Value, args: Value[], mode: Mode, context: Context = () => ({}), tail?: Value, fuel = 32, budget = { left: 2 * CALL_LIMIT }): { answer: Value; effects: Value } {
  // Bound both depth and total work for recursive self-application.
  if (!fuel || budget.left-- <= 0) return { answer: { effect: "io", opaque: true }, effects: { effect: "io", opaque: true } };
  // (2026-12-18, follow-ups 3) an argument at a position declared as data gives its data only
  if (f.data?.length) args = args.map((a, i) => f.data!.includes(i) ? dataPart(a) : a);
  // what calling it hands the host (voids, handlers) is the call's, not what it answers
  const { stores: stored, run: waiting } = storedCalls(f, args, tail, fuel, budget, context);
  const { runs, voids: _voids, answered: _answered, loose: _loose, handlers: _handlers, ...result } = f.result ? apply(f.result, args, 0, fuel, budget, context, tail) : {};
  let answer: Value = absorbOpaque(result, f.opaque, f.checked);
  answer = withRepeatedResult(f, answer);
  if (f.instantiates && f.result?.owned && answer.fields) {
    answer = { ...answer, fields: answer.fields.map(([k, child]) => [k.startsWith(GET) ? k : GET + k, child]) };
  }
  let effects: Value = {};
  if (f.effect) effects.effect = f.effect;
  if (f.undecided !== undefined) effects.undecided = f.undecided;
  if (f.awaits) effects.awaits = true;
  if (f.instantiates || f.setup) effects.instantiates = true;
  if (f.inputs) effects.inputs = f.inputs;
  if (f.sources) effects.sources = f.sources;
  if (result.pending) effects.pending = true;
  if (result.fails) effects.fails = result.fails;
  if (stored) effects.stores = stored;
  if (waiting) effects.runs = [waiting];
  if (answer.promise) {
    if (mode === "sync") effects.promise = answer.promise;
    if (mode === "await") effects.fails = union(effects.fails, answer.promise);
    if (mode === "return") effects.rejects = answer.promise;
  }
  if (f.rejecting || (f.effect === "action" && f.rejects?.length)) answer = { ...answer, rejected: true };
  // g(f()) already read f(), even if g samples that source with peek.
  // This applies when substitution just resolved g as well.
  const hasSample = sampled(answer);
  for (const arg of args) {
    answer = readFrom(answer, arg, true);
    if (hasSample) answer = watch(answer, arg);
  }
  if (f.args || f.answers) {
    const called = target({ ...(f.args && { args: f.args }), ...(f.answers && { answers: f.answers }) });
    // Store the eager reads once outside the deferred call.
    const actual = pack(args.map(withoutReads));
    answer = join(answer, { answers: [[called, actual, [], false]] });
    appendRun(effects, [called, actual, mode]);
  }
  for (const [held, prefix, kind] of f.adapters ?? []) {
    const target = kind === "bound" ? held : rethis(held, args[0]);
    if (kind === "bind") {
      answer = join(answer, { adapters: [[target, args.slice(1), "bound"]],
        ...(target.owned && { owned: true }),
        ...(target.mutates && { mutates: after(target.mutates, Math.max(0, args.length - 1)) }) });
      continue;
    }
    const actual = kind === "bound" ? [...prefix, ...args] : kind === "call" ? args.slice(1) : [];
    const nested = invoke(target, actual, mode, context, kind === "apply" ? args[1] : tail, fuel - 1, budget);
    answer = join(answer, nested.answer);
    effects = join(effects, nested.effects);
  }
  if (runs instanceof Repeated && !runs.some(r => r[2] === "opaque" || r[2] === "list")) {
    const before = budget.left;
    let block = callbacks({}, runs.block);
    const extra = (before - budget.left) * (runs.copies - 1);
    if (budget.left > extra) {
      budget.left -= extra;
      // Only inputs and runs concatenate. Joining the other effects
      // again also normalizes duplicates in a lone callback's row.
      const { runs: calls, inputs, ...facts } = block;
      block = join(facts, facts);
      if (calls) block.runs = repeat(calls, runs.copies);
      if (inputs) block.inputs = Array(runs.copies).fill(inputs).flat();
      effects = join(effects, block);
    } else {
      effects = join(effects, block);
      for (let i = 1; i < runs.copies; i++) effects = callbacks(effects, runs.block);
    }
  } else if (runs) effects = callbacks(effects, runs);
  function callbacks(effects: Value, calls: Runs) {
    for (const [callee, stored, usage] of calls) {
      if (usage === "list") { effects = runList(effects, callee, true, context, fuel, budget); continue; }
      if (usage === "may") { effects = mayCall(effects, [[callee, stored, usage]], fuel, budget, context); continue; }
      const actual = expand(stored);
      if (usage === "opaque") {
        // Only what is still a parameter's crosses on, itself opaque; a parameter's part held anywhere in what the host is
        // given (a field, an item, a function's answer) may be called by it too. The crate's same branch.
        const held = (v: Value, out: Arg[]) => { out.push(...(v.args ?? [])); for (const [, f] of v.fields ?? []) held(f, out); if (v.result) held(v.result, out); };
        const refs: Arg[] = []; held(callee, refs);
        const nested = invoke(callee, actual, "opaque", context, undefined, fuel - 1, budget);
        held(nested.answer, refs);
        const out: Run[] = Array.from(nested.effects.runs ?? [], ([t, a]) => [t, a, "opaque"] as Run);
        for (const r of refs) { const t = target({ args: [r] }); if (!out.some(([x, , m]) => m === "opaque" && JSON.stringify(x) === JSON.stringify(t))) out.push([t, [], "opaque"]); }
        if (out.length) effects = join(effects, { runs: out });
        continue;
      }
      const nested = invoke(callee, actual, usage === "return" ? mode : usage, context, undefined, fuel - 1, budget);
      effects = join(effects, nested.effects);
    }
    return effects;
  }
  if (typeof mode === "object") {
    const uncaught = union(effects.fails, answer.promise).filter(c => mode.catch.length && (c === "Error" || !mode.catch.includes(c)));
    if (uncaught.length) effects.fails = uncaught;
    else delete effects.fails;
  }
  return { answer, effects };
}

/** What a callee, a method read off a list, is a place of: a parameter's path that ends in a list method's name (one that
 *  ends otherwise is an item, which `*` names), as the run a caller checks ("list"); and the callee without its places. The
 *  crate's `take_list`. */
export function takeList(v: Value): { run?: Run; rest: Value } {
  const { args, answers, ...rest } = v;
  const method = (p: string[]) => p.length > 0 && collectionMethod(p[p.length - 1]);
  const a = args?.filter(x => method(x[2])), b = answers?.filter(x => method(x[2]));
  return { rest, ...(a?.length || b?.length ? { run: [target({ ...(a?.length && { args: a }), ...(b?.length && { answers: b }) }), [], "list"] as Run } : {}) };
}
/** A "list" run, its places given their values. What is still a caller's crosses on, once. A function found there is not the
 *  built-in: it is called, and so is every function its answer holds, as the module goes on to use that answer as a list
 *  (`rows.filter(f).map(g)`). `method`: whether `v` was read under a list method's name. The crate's `run_list`. */
function runList(effects: Value, v: Value, method: boolean, context: Context, fuel: number, budget: { left: number }): Value {
  let run: Run | undefined, rest: Value;
  // (2026-12-21) a prop's or a context's, or a source given from elsewhere: whoever gives it says what is there
  const { inputs, sources, ...own } = v;
  const named = (p: string[]) => !method || p.length > 0 && collectionMethod(p[p.length - 1]);
  for (const x of inputs ?? []) if (named(x[1]) && !effects.inputs?.some(y => same(x, y))) effects = { ...effects, inputs: [...effects.inputs ?? [], x] };
  for (const p of sources ?? []) if (named(p) && !effects.sources?.some(q => same(p, q))) effects = { ...effects, sources: [...effects.sources ?? [], p] };
  v = own;
  if (method) ({ run, rest } = takeList(v));
  else {
    const { args, answers, ...others } = v;
    rest = others;
    if (args?.length || answers?.length) run = [target({ ...(args?.length && { args }), ...(answers?.length && { answers }) }), [], "sync"];
  }
  if (run && !Array.from(effects.runs ?? []).some(r => same(r, run))) effects = join(effects, { runs: [run] });
  if (!method && rest.fields) {
    const { fields, ...others } = rest;
    rest = others;
    for (const [, f] of fields) effects = runList(effects, f, false, context, fuel, budget);
  }
  if (!rest.effect && !rest.result && !rest.adapters) return effects;
  const nested = invoke(rest, [], "sync", context, undefined, Math.max(fuel - 1, 0), budget);
  effects = join(effects, nested.effects);
  return fuel > 1 ? runList(effects, nested.answer, false, context, fuel - 1, budget) : effects;
}
/** One entry per place a list method is called on ("list"): a set, not a sequence of calls. The crate's `unique_lists`. */
export function uniqueLists(v: Value): Value {
  if (!v.runs || !period(v.runs).some(r => r[2] === "list")) return v;
  const out: Run[] = [];
  for (const r of v.runs) if (r[2] !== "list" || !out.some(x => same(x, r))) out.push(r);
  return { ...v, runs: out };
}

// Positions can change when a collection is copied. Keep the possible items.
/** The items `slice` keeps of a list of `n` items, for arguments written out. The crate's `slice_range`. */
export function sliceRange(n: number, ints: (number | undefined)[]): [number, number] | undefined {
  // JavaScript reads two arguments: whatever else is passed is not read
  ints = ints.slice(0, 2);
  if (ints.some(i => i === undefined)) return undefined;
  const at = (i: number) => i < 0 ? Math.max(n + i, 0) : Math.min(i, n);
  const start = ints.length ? at(ints[0]!) : 0, end = ints.length > 1 ? at(ints[1]!) : n;
  return [start, Math.max(end, start)];
}
/** `ints`: the arguments written out as integers; `len`: how many items `xs` certainly has (the checker's `exactItems`). */
export function collectionResult(name: string, xs: Value, args: Value[], ints: (number | undefined)[] = [], len?: number): Value | undefined {
  const item = select(xs, "*");
  const i = ints[0];
  if (name === "at" && i !== undefined && len !== undefined) { const j = i < 0 ? len + i : i; return j >= 0 && j < len ? select(xs, String(j)) : {}; }
  if (name === "at" && i !== undefined && i >= 0) return select(xs, String(i));
  if (name === "slice" && len !== undefined && (!args.length || ints.slice(0, 2).every(x => x !== undefined))) {
    const range = sliceRange(len, ints);
    if (!range) return undefined;
    const rest = copied(xs).restOrigins;
    let out: Value = rest ? { restOrigins: rest } : {};
    for (let j = range[0]; j < range[1]; j++) out = join(out, field(String(j - range[0]), select(xs, String(j))));
    return out;
  }
  // (2026-12-15, soundness round) a reversed copy, a copy with one item replaced: the very items, in their places
  if (name === "toReversed" && len !== undefined) {
    const rest = copied(xs).restOrigins;
    let out: Value = rest ? { restOrigins: rest } : {};
    for (let k = 0; k < len; k++) out = join(out, field(String(k), select(xs, String(len - 1 - k))));
    return out;
  }
  if (name === "with" && i !== undefined && len !== undefined && args.length > 1 && i >= -len && i < len) {
    const j = i < 0 ? len + i : i, rest = copied(xs).restOrigins;
    let out: Value = rest ? { restOrigins: rest } : {};
    for (let k = 0; k < len; k++) out = join(out, field(String(k), k === j ? args[1] : select(xs, String(k))));
    return out;
  }
  switch (name) {
    case "at": return item;
    // (2026-12-15, soundness round) the list itself; an iterator of its items (or of `[i, item]` pairs)
    case "valueOf": return xs;
    case "values": return iterator(item);
    case "entries": return iterator(field("*", item));
    case "keys": return {};
    case "shift": return select(xs, "0");
    case "pop": return item;
    case "slice": return args.length ? field("*", item) : copied(xs);
    case "toReversed": case "reverse": case "splice": return field("*", item);
    case "with": return field("*", join(item, args[1] ?? {}));
    case "toSpliced": return field("*", args.slice(2).reduce(join, item));
    case "concat": return field("*", args.reduce((v, a) => join(v, join(a, select(a, "*"))), item));
    case "flat": return field("*", args.length ? project(item, ["**"]) : join(item, select(item, "*")));
  }
}

/** An iterator of `item`s: stepped (`next().value`), or spread or iterated (what `*` reads: every field). Its items are
 *  under a key no program writes, not `*`: `*` is any key, and `it.next` is not an item. The crate's `Value::iterator`. */
export const ITEMS = "\0items";
function iterator(item: Value): Value {
  if (empty(item)) return {};
  // `next` is a function: what its answer holds of an enclosing function's parameters is one level out (2026-12-15: read
  // at depth 0, an exported helper's `[xs].values().next().value` lost its parameter)
  return { fields: [["next", { result: shift(field("value", item), 1) }], [ITEMS, item]] };
}

// Model synchronous collection calls with the same substitution as user helpers.
export function collection(name: string, xs: Value, callback: Value, initial?: Value, len?: number) {
  // a list written out maps item by item (`[save, quiet].map(f)[1]` is `f(quiet)`), within a bound
  if (name === "map" && len !== undefined && len <= 16) {
    let answer: Value = {}, effects: Value = {};
    for (let i = 0; i < len; i++) {
      const r = invoke(callback, [select(xs, String(i)), {}, xs], "sync");
      answer = join(answer, field(String(i), readSelection(r.answer)));
      effects = join(effects, r.effects);
    }
    return { answer, effects };
  }
  const item = select(xs, "*");
  const fold = name === "reduce" || name === "reduceRight";
  const compare = name === "sort" || name === "toSorted";
  const args = fold ? [initial ?? item, item, {}, xs] : compare ? [item, item] : [item, {}, xs];
  const { answer: result, effects } = invoke(callback, args, "sync");
  const mapped = readSelection(result);
  let answer: Value = {};
  if (name === "map" || name === "flatMap") answer = field("*", name === "map" ? mapped : join(mapped, select(mapped, "*")));
  if (compare || name === "filter") answer = field("*", item);
  if (name === "find" || name === "findLast") answer = item;
  if (fold) answer = join(args[0], mapped);
  else if (name !== "map" && name !== "flatMap") answer = readOperand(answer, mapped);
  return { answer, effects };
}

export function paths(v: Value, effect: Value["effect"]): string[][] {
  const out: string[][] = v.effect === effect ? [[]] : [];
  for (const [k, f] of members(v)) for (const p of paths(f, effect)) out.push([k, ...p]);
  return out;
}
/** AC-1h: the paths of a value where it is an action that awaits. */
export function awaitPaths(v: Value): string[][] {
  const out: string[][] = v.awaits ? [[]] : [];
  for (const [k, f] of members(v)) for (const p of awaitPaths(f)) out.push([k, ...p]);
  return out;
}
export function at(path: string[], value: Value): Value {
  return path.reduceRight((v, k) => field(k, v), value);
}
export function legacy(actions: string[][]): Value {
  return actions.reduce<Value>((v, p) => join(v, at(p, { effect: "action" })), {});
}

export function decode(raw: unknown, fail: (s: string) => never, depth = 0): Value {
  if (depth > 64 || !raw || typeof raw !== "object" || Array.isArray(raw)) return fail("value signature");
  const index = (n: unknown) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
  const argument = (x: unknown) => index(x) || (!!x && typeof x === "object" && Object.keys(x).length === 1 &&
    (("rest" in x && index(x.rest)) || ("context" in x && typeof x.context === "string" && x.context.includes("#"))));
  const strings = (x: unknown) => Array.isArray(x) && x.every(k => typeof k === "string");
  for (const [key, x] of Object.entries(raw)) {
    if (key === "setup" && (x === "native" || x === "host" || x === "mixed")) continue;
    if (key === "effect" && (x === "action" || x === "io")) continue;
    if (key === "undecided" && typeof x === "string") continue;
    if (["awaits", "opaque", "checked", "any", "owned", "renders", "pending", "instantiates", "rejecting", "rejected", "disposer", "cleanup"].includes(key) && x === true) continue;
    if (["fails", "rejects", "writes", "promise", "needs"].includes(key) && strings(x)) continue;
    if (key === "cycles" && Array.isArray(x) && x.every(p => strings(p) && p.length)) continue;
    if (key === "sources" && Array.isArray(x) && x.every(p => strings(p) && p.length)) continue;
    const place = (a: unknown) => index(a) || Array.isArray(a) && a.length === 2 && index(a[0]) && strings(a[1]) && a[1].length > 0;
    if (key === "relays" && Array.isArray(x) && x.every(r => Array.isArray(r) && (r.length === 3 || r.length === 4 && strings(r[3]) && r[3].length > 0) && index(r[0]) && index(r[1]) && place(r[2]))) continue;
    if ((key === "invokes" || key === "mutates" || key === "keeps" || key === "escapes") && Array.isArray(x) && x.every(place)) continue;
    if (key === "stores" && Array.isArray(x) && x.every(s => Array.isArray(s) && s.length === 2 && place(s[0]) && strings(s[1]) && s[1].length)) continue;
    if ((key === "transient" || key === "delayed") && Array.isArray(x) && x.every(index)) continue;
    if ((key === "voids" || key === "answered" || key === "loose" || key === "handlers") && Array.isArray(x) && x.every(p => Array.isArray(p) && p.length === 2 && index(p[0]) && strings(p[1]))) continue;
    const arg = (a: unknown) => Array.isArray(a) && a.length === 3 && index(a[0]) && argument(a[1]) && strings(a[2]);
    if (key === "args" && Array.isArray(x) && x.every(arg)) continue;
    if ((key === "adapters" || key === "runs" || key === "answers" || key === "reads") && Array.isArray(x)) {
      for (const call of x) {
        if (key === "reads" && (typeof call === "string" || arg(call) ||
          call && typeof call === "object" && Object.keys(call).length === 1 && (typeof call.peek === "string" || typeof call.watch === "string"))) continue;
        if (!Array.isArray(call) || !Array.isArray(call[1])) fail("callback signature");
        const mode = call[2];
        if (key === "adapters") {
          if (call.length !== 3 || !["call", "apply", "bind", "bound"].includes(mode)) fail("function adapter");
        } else if (key === "runs") {
          const caught = mode && typeof mode === "object" && Object.keys(mode).length === 1 && strings(mode.catch);
          if (call.length !== 3 || !(caught || ["return", "sync", "await", "opaque", "list", "may"].includes(mode))) fail("callback mode");
        } else if (call.length !== 4 || !strings(mode) || typeof call[3] !== "boolean") fail("callback answer");
        decode(call[0], fail, depth + 1);
        for (const [i, arg] of call[1].entries()) {
          if (key !== "adapters" && index(arg) && arg < i && typeof call[1][arg] !== "number") continue;
          decode(arg, fail, depth + 1);
        }
      }
      continue;
    }
    if (key === "fields" && Array.isArray(x)) {
      for (const f of x) {
        if (!Array.isArray(f) || f.length !== 2 || typeof f[0] !== "string") fail("value field");
        decode(f[1], fail, depth + 1);
      }
      continue;
    }
    if (key === "result") { decode(x, fail, depth + 1); continue; }
    if (key === "shares" && Array.isArray(x) && x.length && x.every(m => typeof m === "boolean")) continue;
    if (key === "copies" && Array.isArray(x) && x.length && x.every(c => Array.isArray(c) && c.length === 2 && typeof c[0] === "boolean" && strings(c[1]))) continue;
    if (key === "data" && Array.isArray(x) && x.length && x.every(index)) continue;
    fail("value signature");
  }
  return raw as Value;
}

/** The order a printed value lists its keys in: the crate's `Value` fields, as serde writes them. A value is printed in this
 *  order however it was built (a join, a decoded signature whose keys come in another order), so a signature is the same
 *  text in ref/ and the crate (2026-12-15: `rejecting` and `rejects` came out swapped after a re-export). */
const PRINTED = ["effect", "undecided", "awaits", "opaque", "checked", "any", "pending", "fails", "rejects", "writes", "reads", "sources", "stores", "mutates", "keeps", "relays", "invokes", "transient", "delayed", "escapes", "voids", "answered", "loose", "handlers",
  "rejecting", "rejected", "disposer", "cleanup", "owned", "renders", "instantiates", "setup", "needs", "args", "promise", "adapters", "runs", "answers", "cycles", "fields",
  "result", "shares", "copies", "data"];
export function canonical(v: Value): Value {
  const raw = v as Record<string, unknown>, out: Record<string, unknown> = {};
  const calls = (xs: Iterable<unknown>) => Array.from(xs, c => { const [f, a, ...rest] = c as [Value, Actuals, ...unknown[]]; return [canonical(f), mapActuals(a, canonical), ...rest]; });
  for (const k of [...PRINTED, ...Object.keys(raw).filter(k => !PRINTED.includes(k))]) {
    if (!(k in raw) || raw[k] === undefined) continue;
    const x = raw[k];
    out[k] = k === "fields" ? (x as [string, Value][]).map(([n, f]) => [n, canonical(f)]) : k === "result" ? canonical(x as Value)
      : k === "reads" ? (x as Read[]).map(r => mapRead(r, canonical))
      : k === "adapters" || k === "runs" || k === "answers" ? calls(x as unknown[]) : x;
  }
  return out as Value;
}

export function hasOwned(v: Value): boolean {
  return !!v.owned || !!v.fields?.some(([, f]) => hasOwned(f));
}
export function hasRenders(v: Value): boolean {
  return !!v.renders || !!v.fields?.some(([, f]) => hasRenders(f));
}
