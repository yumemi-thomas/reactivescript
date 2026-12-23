// 06 AC-1d, AC-1h across a module, a hook, a record, a context or a prop (2026-12-23). What reading a value reads of the
// module's state, and what calling a function writes and reads of it in its caller's change, each as a place: the source's
// declaration identity and the path in it. The value summary (value.ts) says which sources a function writes, whenever it does;
// this says where in them, and only what the same change sees. It follows names, fields, records, calls of an RX `fn` and `? :`,
// and says nothing of the rest: a place it does not know is no claim. The crate's `places.rs`.
/** [key, ...path]. A key is a source's identity (`./cart.rx#items`, `./cart.rx#useCart.items`, `./app.rx#cart.items` for the
 *  instance bound to `cart`), or, for what is given from outside, `use <context>` or `props <region>`. */
export type Place = string[];
/** from: where the value stands, a field of it one path further; uses: what else it was computed from. Of a function: moves, what
 *  a call writes before its first `await` (a guess is told apart: it shows at once); late, after it; counts, whenever it does, computed
 *  from the value it replaces, read plainly; sees, what it reads; asks, the functions from outside it calls before its
 *  first `await`; turns, the places it writes as a function of the value there; hands, what the values it stores, sends or gives on were
 *  computed from; puts, the places a parameter is written to as it is given; held, in a signature, those of `turns` and `puts` an
 *  action of the module holds a write to; own: the prefix of its own sources, which each instance replaces; result: what it answers. made: a call answered it, and what a method of it does is not known. safe: a call of it rejects with nothing, as long as
 *  none of these does (R-f-6); without the word it may. again: the declared questions a call of it asks again (AC-4b); without the word it
 *  may ask any. */
export type State = { from?: Place[]; uses?: Place[]; moves?: Place[]; late?: Place[]; counts?: Place[]; sees?: Place[]; asks?: Place[]; turns?: Place[]; hands?: Place[]; held?: Place[]; puts?: [number, Place][]; own?: string; made?: true; fields?: [string, State][]; safe?: Place[]; again?: Place[]; result?: State };
export const USE = "use ", PROPS = "props ";
/** In `again`, a run of this module, by its number: what it asks is known once all of them are read. */
export const RUN = "@run";
export const given = (p: Place): boolean => p[0].startsWith(USE) || p[0].startsWith(PROPS);
const LISTS = ["from", "uses", "moves", "late", "counts", "sees", "asks", "turns", "hands", "held"] as const;
/** More places than this of one kind are not told apart: a module that reads more is read by its sources alone. */
const MOST = 48, DEEP = 6;

export const nothing = (s: State): boolean => !LISTS.some(k => s[k]?.length) && !s.puts?.length && !s.fields?.some(([, f]) => !nothing(f)) && !s.safe && !s.again && !(s.result && !nothing(s.result));
const covers = (a: Place, b: Place): boolean => a.length <= b.length && a.every((k, i) => k === b[i]);
/** Each once, and none that another one holds. */
export function places(ps: Place[]): Place[] {
  const out: Place[] = [];
  for (const p of ps) if (!out.some(q => covers(q, p))) { for (let i = out.length - 1; i >= 0; i--) if (covers(p, out[i])) out.splice(i, 1); out.push(p); }
  return out.length > MOST ? [...new Set(out.map(p => p[0]))].map(k => [k]) : out;
}
const union = (a?: Place[], b?: Place[]): Place[] | undefined => a?.length || b?.length ? places([...a ?? [], ...b ?? []]) : undefined;
const put = <K extends keyof State>(s: State, k: K, v: State[K]): void => { if (Array.isArray(v) ? v.length : v) s[k] = v; };
/** The value, also computed from what `u` says it uses. */
export const using = (s: State, u: State): State => { const out = { ...s }; put(out, "uses", union(s.uses, u.uses)); put(out, "made", s.made || u.made); return out; };
/** One value or the other. */
export function either(a: State, b: State, depth = 0): State {
  const s: State = {};
  for (const k of LISTS) put(s, k, union(a[k], b[k]));
  put(s, "puts", [...a.puts ?? [], ...(b.puts ?? []).filter(p => !a.puts?.some(q => JSON.stringify(q) === JSON.stringify(p)))]);
  put(s, "own", a.own ?? b.own); put(s, "made", a.made || b.made);
  if (a.safe && b.safe) s.safe = places([...a.safe, ...b.safe]);
  if (a.again && b.again) s.again = places([...a.again, ...b.again]);
  if (depth < DEEP) {
    const names = [...new Set([...a.fields ?? [], ...b.fields ?? []].map(([k]) => k))];
    put(s, "fields", names.map((k): [string, State] => [k, either(field(a, k) ?? {}, field(b, k) ?? {}, depth + 1)]));
    if (a.result || b.result) s.result = either(a.result ?? {}, b.result ?? {}, depth + 1);
  }
  return s;
}
const field = (s: State, k: string): State | undefined => s.fields?.find(([n]) => n === k)?.[1];
/** The last of a path whose name is called: `rows.includes(x)` reads the rows, `api.save()` nothing of `api`. Which of the two a
 *  name given from outside is, is known where it is given. */
export const CALLED = "()";
/** Its field `k`; `*`: one of them, whichever: of what a field written here holds, nothing is said then. */
export function step(s: State, k: string): State {
  if (k === CALLED) {
    const out: State = {}; if (s.moves || s.sees || s.asks || s.result || s.fields || s.made || s.safe && !s.from) return out;
    put(out, "from", (s.from ?? []).flatMap(p => p.length < 2 || p.length === 2 && p[0].startsWith(PROPS) ? [] : given(p) ? [[...p, k]] : [p.slice(0, -1)]));
    put(out, "uses", s.uses);
    return out;
  }
  const f = field(s, k), out: State = f ? { ...f } : {};
  if (!f) { put(out, "from", s.from?.map(p => [...p, k])); if (s.safe?.length) out.safe = s.safe.map(p => [...p, k]); }
  put(out, "uses", union(out.uses, s.uses)); put(out, "made", out.made || s.made);
  return out;
}
/** Without what stands more than a few fields down, but for what it reads: a record of records twice named is as large as its
 *  names are many. */
export function shallow(s: State, depth = DEEP): State {
  if (!s.fields && !s.result) return s;
  const out: State = { ...s }; delete out.fields; delete out.result;
  if (!depth) { put(out, "uses", union(s.uses, reads({ fields: s.fields }))); return out; }
  put(out, "fields", s.fields?.map(([k, f]): [string, State] => [k, shallow(f, depth - 1)]));
  if (s.result) out.result = shallow(s.result, depth - 1);
  return out;
}
/** What reading it whole reads. */
export function reads(s: State): Place[] {
  const out: Place[] = [], go = (s: State) => { out.push(...s.from ?? [], ...s.uses ?? []); for (const [, f] of s.fields ?? []) go(f); };
  go(s); return places(out);
}
/** The functions from outside a call of it calls. */
export const asked = (s: State): Place[] => places([...(s.from ?? []).filter(given), ...s.asks ?? []]);
/** Every key through `key`. */
export function mapKeys(s: State, key: (k: string) => string): State {
  const out: State = { ...s }, move = (p: Place): Place => [key(p[0]), ...p.slice(1)];
  for (const k of LISTS) if (s[k]) out[k] = s[k]!.map(move);
  if (s.puts) out.puts = s.puts.map(([i, p]) => [i, move(p)]);
  if (s.own) out.own = key(s.own);
  if (s.safe) out.safe = s.safe.map(move);
  if (s.again) out.again = s.again.map(move);
  if (s.fields) out.fields = s.fields.map(([k, f]) => [k, mapKeys(f, key)]);
  if (s.result) out.result = mapKeys(s.result, key);
  return out;
}
/** What a call of a `fn` answers, its own sources under the name the instance is bound to; without one they are not told apart
 *  from another instance's, and nothing is said of them. */
export function instance(s: State, own: string | undefined, at: string | undefined): State {
  if (!own) return s;
  const known = (p: Place) => at !== undefined || !p[0].startsWith(own);
  const go = (s: State): State => {
    const out: State = {};
    for (const k of LISTS) put(out, k, s[k]?.filter(known));
    put(out, "puts", s.puts?.filter(([, p]) => known(p)));
    put(out, "own", s.own); put(out, "made", s.made);
    put(out, "fields", s.fields?.map(([k, f]): [string, State] => [k, go(f)]));
    if (s.safe) out.safe = s.safe;
    if (s.again) out.again = s.again;
    if (s.result) out.result = go(s.result);
    return out;
  };
  return at === undefined ? go(s) : mapKeys(s, k => k.startsWith(own) ? at + "." + k.slice(own.length) : k);
}
/** One side of a crossing: the places it writes or reads, those given from outside among them, and what it calls from outside. */
export type Side = { at?: Place[]; asks?: Place[] };
/** Two things a component does in one change, of which one or both are given to it: `stale`, `first` writes and `then` reads
 *  after it; `lost`, the call `first` is given a value computed from `then` as its argument `ix`; `beside`, `first` writes a held
 *  place as a function of its value, and `then` stores, sends or gives on what it computed from a read there; `holds`,
 *  what it calls in a change that ends later, `first` at once and `then` also after an `await`. Whether they meet is known
 *  where the component is applied, or where a context is provided. names: how the component spells the two. */
export type Crossing = { kind: "stale" | "lost" | "beside" | "holds"; first: Side; then: Side; names: [string, string]; ix?: number };
const side = (at: Place[], asks: Place[]): Side => { const s: Side = {}, a = places(at), b = places(asks); if (a.length) s.at = a; if (b.length) s.asks = b; return s; };
export const open = (s: Side): boolean => !!s.asks?.length || !!s.at?.some(given);
export const idle = (s: Side): boolean => !s.at?.length && !s.asks?.length;
export const crossing = (kind: Crossing["kind"], first: [Place[], Place[]], then: [Place[], Place[]], names: [string, string], ix?: number): Crossing => ({ kind, first: side(...first), then: side(...then), names, ...(ix !== undefined && { ix }) });
/** `c` with what `known` says of its places given from outside: a state, or undefined where it says nothing yet. `held`: the
 *  places a function puts its argument `ix` to while an action holds a write there, or without one those it turns. */
export function settle(c: Crossing, known: (p: Place) => State | undefined, held: (s: State, ix?: number) => Place[]): Crossing {
  const go = (s: Side, first: boolean): [Place[], Place[]] => {
    const at: Place[] = [], asks: Place[] = [];
    for (const p of s.at ?? []) { const k = given(p) ? known(p) : undefined; if (k) at.push(...reads(k)); else at.push(p); }
    for (const p of s.asks ?? []) {
      const k = known(p);
      if (!k) asks.push(p);
      else if (c.kind === "holds") { at.push(...(first ? k.moves : k.late) ?? []); asks.push(...asked(k)); }
      else if (!first) { at.push(...c.kind === "beside" ? [...k.hands ?? [], ...k.result ? k.sees ?? [] : []] : k.sees ?? []); asks.push(...asked(k)); }
      else if (c.kind === "stale") { at.push(...k.moves ?? []); asks.push(...asked(k)); }
      else if (c.kind === "beside") { at.push(...held(k)); asks.push(...asked(k)); }
      else { at.push(...held(k, c.ix!)); asks.push(...(k.from ?? []).filter(given)); }
    }
    return [at, asks];
  };
  return crossing(c.kind, go(c.first, true), go(c.then, false), c.names, c.ix);
}
/** The place both sides have, as the first writes it. */
export const met = (c: Crossing): Place | undefined => c.first.at?.find(a => !given(a) && c.then.at?.some(b => meets(a, b)));
/** The crossings of a component as its signature says them: its own props are `props`, in one order. */
export function publishedCrossings(cs: Crossing[], own: number): Crossing[] {
  const out = new Map<string, Crossing>(), mine = PROPS + own;
  for (const c of cs) {
    const all = [...c.first.at ?? [], ...c.first.asks ?? [], ...c.then.at ?? [], ...c.then.asks ?? []];
    if (all.some(p => p[0].includes("#@") || p[0].startsWith(PROPS) && p[0] !== mine)) continue;
    const move = (s: Side): [Place[], Place[]] => [s.at ?? [], s.asks ?? []].map(ps => ps.map(p => p[0] === mine ? ["props", ...p.slice(1)] : p).sort(before)) as [Place[], Place[]];
    const x = crossing(c.kind, move(c.first), move(c.then), c.names, c.ix); out.set(JSON.stringify(x), x);
  }
  return [...out].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([, c]) => c);
}
export const mapCrossing = (c: Crossing, key: (k: string) => string): Crossing => {
  const move = (s: Side): Side => ({ ...(s.at && { at: s.at.map(([k, ...p]) => [key(k), ...p]) }), ...(s.asks && { asks: s.asks.map(([k, ...p]) => [key(k), ...p]) }) });
  return { ...c, first: move(c.first), then: move(c.then) };
};
export const meets = (a: Place, b: Place): boolean => { for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i] && (i === 0 || a[i] !== "*" && b[i] !== "*")) return false; return true; };
export const placeName = ([k, ...path]: Place): string => { const i = path.indexOf("*"); return [k.slice(k.lastIndexOf("#") + 1).split(".").pop(), ...i < 0 ? path : path.slice(0, i)].join("."); };
/** Places in order, whatever order they were met in. */
const before = (a: Place, b: Place): number => { for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1; return a.length - b.length; };
/** As an export says it, in one order: nothing empty, and no prop of a component, which no importer can name. */
export function published(s: State): State | undefined {
  const out: State = {}, r = s.result && published(s.result);
  for (const k of LISTS) put(out, k, s[k]?.filter(p => !p[0].startsWith(PROPS) && !p[0].includes("#@")).sort(before));
  put(out, "puts", s.puts?.filter(([, p]) => !p[0].includes("#@")).sort((a, b) => a[0] - b[0] || before(a[1], b[1])));
  if (r) put(out, "own", s.own);
  if (out.from || out.uses) put(out, "made", s.made);
  put(out, "fields", s.fields?.flatMap(([k, f]): [string, State][] => { const x = published(f); return x ? [[k, x]] : []; }).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
  if (s.safe && !s.safe.length) out.safe = [];
  if (s.again && !s.again.some(p => p[0] === RUN)) out.again = [...s.again].sort(before);
  if (r) out.result = r;
  return nothing(out) ? undefined : out;
}
const place = (p: unknown): p is Place => Array.isArray(p) && p.length > 0 && p.every(k => typeof k === "string") && (p[0].includes("#") || p[0] === "props");
/** A signature's crossing, or null where it is none. */
export function readCrossing(x: unknown): Crossing | null {
  const c = x as Crossing;
  if (!c || typeof c !== "object" || !["stale", "lost", "beside", "holds"].includes(c.kind) || !Array.isArray(c.names) || c.names.length !== 2 || !c.names.every(n => typeof n === "string")) return null;
  if (c.kind === "lost" ? !Number.isSafeInteger(c.ix) || c.ix! < 0 : c.ix !== undefined) return null;
  const ok = (s: unknown): boolean => !!s && typeof s === "object" && Object.entries(s).every(([k, v]) => (k === "at" || k === "asks") && Array.isArray(v) && v.length > 0 && v.every(place));
  return ok(c.first) && ok(c.then) && Object.keys(c).every(k => ["kind", "first", "then", "names", "ix"].includes(k)) ? c : null;
}
/** A signature's `state(…)`, or null where it is none. */
export function readState(x: unknown, depth = 0): State | null {
  if (!x || typeof x !== "object" || Array.isArray(x) || depth > DEEP + 2) return null;
  const out: State = {};
  for (const [k, v] of Object.entries(x)) {
    if ((LISTS as readonly string[]).includes(k)) { if (!Array.isArray(v) || !v.length || !v.every(place)) return null; out[k as "from"] = v; }
    else if (k === "puts") { if (!Array.isArray(v) || !v.length || !v.every(p => Array.isArray(p) && p.length === 2 && Number.isSafeInteger(p[0]) && p[0] >= 0 && place(p[1]))) return null; out.puts = v; }
    else if (k === "made") { if (v !== true) return null; out.made = true; }
    else if (k === "safe") { if (!Array.isArray(v) || v.length) return null; out.safe = []; }
    else if (k === "again") { if (!Array.isArray(v) || !v.every(p => place(p) && p.length === 1 && p[0].includes("#"))) return null; out.again = v; }
    else if (k === "own") { if (typeof v !== "string" || !v.includes("#")) return null; out.own = v; }
    else if (k === "fields") {
      if (!Array.isArray(v) || !v.length) return null;
      out.fields = [];
      for (const f of v) { const s = Array.isArray(f) && f.length === 2 && typeof f[0] === "string" ? readState(f[1], depth + 1) : null; if (!s) return null; out.fields.push([f[0], s]); }
    } else if (k === "result") { const r = readState(v, depth + 1); if (!r) return null; out.result = r; }
    else return null;
  }
  return out;
}
