// The programs of the application-simplicity round (2026-12-21): the forms that were
// allowed, each beside the unsafe programs that look like it. safety.mjs checks them by the crate and ref/, whose codes and
// messages must agree. "bad" rows that want nothing are gaps from before the round, kept here so that closing one shows.
const D0 = `// A small backend as .rx sees it: two loaders and three writers.
export type Shift = { id: number; name: string; taken: number; mine: boolean }
export pure fn fetchShifts(day: string): Promise<Shift[]>
export pure fn fetchNote(id: number): Promise<{ text: string }>
export fn joinShift(id: number): Promise<{ id: number }>
export fn leaveShift(id: number): Promise<{ id: number }>
export fn saveNote(id: number, text: string): Promise<{ text: string }>
`;
const D1 = `import { joinShift, leaveShift } from "./api"
export type Op = { kind: string; id: number }
export fn send(op: Op): Promise<{ id: number }> => op.kind === "join" ? joinShift(op.id) : leaveShift(op.id)
export fn pick(kind: string) => kind === "join" ? joinShift : (id: number) => leaveShift(id)
export fn runs(f: (id: number) => Promise<{ id: number }>): Promise<{ id: number }> => f(1)
export opts = { save: (id: number) => joinShift(id) }
export fn setup(id: number) { source n := 0; { n, save: () => joinShift(id) } }
`;
const D2 = `export type Invoice = { id: number; customer: string }
export pure fn fetchInvoice(id: number): Promise<Invoice>
export fn saveNote(id: number, text: string): Promise<{ text: string }>
`;
const D3 = `// src/api.js, as .rx sees it. fetchInvoice is a loader (safe to ask from an equation); saveInvoice writes.
export type Line = { id: number; item: string; qty: number; cents: number }
export type Invoice = { customer: string; taxPercent: number; lines: Line[] }
export type SavedLine = { item: string; qty: number; cents: number }
export pure fn fetchInvoice(): Promise<Invoice>
export fn saveInvoice(invoice: { customer: string; lines: SavedLine[] }): Promise<{ savedAt: string }>
`;
const D4 = `export type Item = { id: string; name: string }
export type Card = { id: string; items: Item[]; Note: string; pick: handler (id: string) => void }
export type Note = { text: string }
export error Gone()
export pure fn fetchCards(): Promise<Card[]>
export fn saveCard(card: Card): Promise<Card>
`;
const D5 = `import type { Table } from "./api"
export pure fn table(t: Table): string
`;
const D6 = `import type { Card } from "./mid"
export pure fn firstName(cards: Card[]): string
`;
const D7 = `export error Offline()
export error Gone()
export pure fn ask(n: string): Promise<number> rejects(Offline | Gone)
export pure fn plain(n: string): Promise<number>
`;
const D8 = `import pure { plain, ask, Offline } from "./api"
export fn quiet(n: string) => await plain(n) catch => 0
export fn typed(n: string) => await ask(n) catch (e: Offline) => 0
`;
const D9 = `export type Card = { id: number; title: string }
export pure fn fetchCards(column: string): Promise<Card[]>
export pure fn fetchCard(id: number): Promise<Card>
export fn saveCard(id: number): Promise<Card>
export fn all<T>(asks: Promise<T>[]): Promise<T[]>
export pure fn asked<T>(asks: Promise<T>[]): Promise<T[]>
export pure fn settled<T>(asks: readonly Promise<T>[]): Promise<{ value: T | null; error: string }[]>
export fn board(columns: Promise<Card[]>[], cards: Promise<Card>[]): Promise<{ columns: Card[][]; cards: Card[] }>
export fn count(list: Card[][]): Promise<number>
export fn anything(list: unknown): Promise<number>
export fn labelled(label: string, asks: Promise<Card>[]): Promise<Card[]>
export error Busy()
`;
export default [
  { id: "locals, blocks and literals: bad-assign-const", want: ["ASSIGNMENT"], files: { "main.rx": `export default component App() { source n := 0
  <button onClick={() => { const a = 1; a = 2; n := a }}>{n}</button> }
` } },
  { id: "locals, blocks and literals: bad-assign-import", want: ["ASSIGNMENT"], files: { "api.d.rx": D0, "main.rx": `import { joinShift } from "./api"
export default component App() { source m := 0
  <button onClick={() => { m := v => { joinShift = v; v } }}>{m}</button> }
` } },
  { id: "locals, blocks and literals: bad-assign-outer-from-closure", want: ["ASSIGNMENT"], files: { "main.rx": `export default component App() { source m := 0
  <button onClick={() => { let t = 0; [1, 2].forEach(x => { t = t + x }); m := t }}>{m}</button> }
` } },
  { id: "locals, blocks and literals: bad-assign-prop", want: ["ASSIGNMENT"], files: { "main.rx": `export default component App(p: { n: number }) { source m := 0
  <button onClick={() => { p = { n: 1 }; m := p.n }}>{m}</button> }
` } },
  { id: "locals, blocks and literals: bad-assign-source", want: ["ASSIGNMENT"], files: { "main.rx": `export default component App() { source n := 0
  <button onClick={() => { n = 1 }}>{n}</button> }
` } },
  { id: "locals, blocks and literals: bad-assign-step-named-source", want: ["ASSIGNMENT"], files: { "main.rx": `export default component App() { source n := 0
  source m := 0
  <button onClick={() => { m := v => { n = v + 1; n } }}>{m}{n}</button> }
` } },
  { id: "locals, blocks and literals: bad-const-hook", want: ["IO_IN_REACTIVE"], files: { "main.rx": `import { useState } from "react"
export default component App() { const n = useState(0)
  <p>{n}</p> }
` } },
  { id: "locals, blocks and literals: bad-dropped-promise-in-local", want: ["UNCAUGHT_ACTION_FAILURE"], files: { "api.d.rx": D0, "main.rx": `import { joinShift } from "./api"
export default component App() { source n := 0
  action save() { await joinShift(1); n := 1 }
  <button onClick={() => { let p: unknown = null; p = save() }}>{n}</button> }
` } },
  { id: "locals, blocks and literals: bad-fn-missing-return", want: ["PARSE"], files: { "main.rx": `fn f(n: number): number { if (n > 1) { return 1 } }
export default component App() { <p>{f(1)}</p> }
` } },
  { id: "locals, blocks and literals: bad-fn-write", want: ["PARSE"], files: { "main.rx": `export default component App() { source n := 0
  fn bump(): number { if (n > 1) { return 1 }
    n := 2
    return 2 }
  <p>{bump()}</p> }
` } },
  { id: "locals, blocks and literals: bad-let-fn", want: ["ASSIGNMENT"], files: { "main.rx": `export default component App() { source n := 0
  <button onClick={() => { let f = () => { n := 1 }; if (n > 0) { f = () => { n := 2 } }; f() }}>{n}</button> }
` } },
  { id: "locals, blocks and literals: bad-lost-update-through-local", want: ["STALE_WRITE_BACK"], files: { "api.d.rx": D0, "main.rx": `import { joinShift } from "./api"
export default component App() { source n := 0
  action go() { let v = 0; v = n; try { await joinShift(1) } catch (e) {}; n := v + 1 }
  <button onClick={() => { go() }}>{n}</button> }
` } },
  { id: "locals, blocks and literals: bad-mutate-reassigned-via", want: ["LIST_NOT_OWN"], files: { "main.rx": `export default component App() { source rows: number[] := []
  <button onClick={() => { let xs: number[] = []; let ys: number[] = [1]; ys = rows; xs = ys; xs.push(1) }}>{rows.length}</button> }
` } },
  { id: "locals, blocks and literals: bad-mutate-reassigned", want: ["MUTATION_IN_PLACE"], files: { "main.rx": `export default component App() { source rows: number[] := []
  <button onClick={() => { let xs: number[] = []; if (rows.length > 0) { xs = rows }; xs.push(1); rows := xs }}>{rows.length}</button> }
` } },
  { id: "locals, blocks and literals: bad-regex-state", want: ["REGEX_STATE"], files: { "main.rx": `const WORD = /\\w+/g
export default component App() { source t := ""
  <p>{WORD.test(t) ? "ok" : "bad"}</p> }
` } },
  { id: "locals, blocks and literals: ok-fn-if-return", want: [], files: { "main.rx": `fn label(n: number): string {
  if (n == 0) { return "none" }
  if (n < 0) { const m = -n; return \`minus \${m}\` } else if (n > 100) { return "many" }
  const s = str(n)
  return s
}
export default component App() { source n := 1
  sort = (xs: number[]): number[] => { const ys = xs.toSorted(); if (n > 1) return ys; return ys.toReversed() }
  <p title={(() => { const a = label(n); return a })()}>{label(n)}{sort([1, 2])}</p> }
` } },
  { id: "locals, blocks and literals: ok-let-await-reassigned", want: [], files: { "api.d.rx": D0, "main.rx": `import { joinShift } from "./api"
export default component App() { source last := 0
  action go() {
    try {
      let r = await joinShift(1)
      let id = r.id
      if (id == 1) { r = await joinShift(2) }
      last := r.id
    } catch (e) {}
  }
  <button onClick={() => { go() }}>{last}</button> }
` } },
  { id: "locals, blocks and literals: ok-local-write-kept", want: [], files: { "api.d.rx": D0, "main.rx": `import { joinShift } from "./api"
export default component App() { source rows: { id: number; name: string }[] := []
  source out := ""
  action go(a: boolean) {
    let row = rows[0]
    if (a) { row = rows[1] }
    try { await joinShift(1) } catch (e) {}
    onFlush(() => { out := row.name })
  }
  <button onClick={() => { go(true) }}>{out}</button> }
` } },
  { id: "locals, blocks and literals: ok-loop-sum", want: [], files: { "main.rx": `export default component App() { source rows: number[] := [1, 2]
  source total := 0
  <button onClick={() => { let t = 0; for (const x of rows) { t = t + x }; total := t }}>{total}</button> }
` } },
  { id: "locals, blocks and literals: ok-null-else", want: [], files: { "main.rx": `export default component App() { source id: number | null := 0
  source said := ""
  {if id == null { <p>none</p> } else { <button onClick={() => { said := \`got \${id}\` }}>{id}</button> }}
  {if id !== undefined { <b>{id}</b> }}
  <p>{said}</p> }
` } },
  { id: "locals, blocks and literals: ok-regex", want: [], files: { "main.rx": `const EMAIL = /^[^@/\\s]+@[^@\\s]+$/i
fn slug(s: string): string { s.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") }
fn half(a: number, b: number): number { a / 2 / b }
export default component App() { source t := ""
  <p>{EMAIL.test(t) ? "ok" : "bad"} {slug(t)} {half(4, 2)}</p> }
` } },
  { id: "locals, blocks and literals: ok-style-template", want: [], files: { "main.rx": `export default component App() {
  <style>{\`
  p { color: red; }
\`}</style>
  <p>hi</p>
}
` } },
  { id: "locals, blocks and literals: ok-union-lines", want: [], files: { "main.rx": `type Op =
  | { k: "a"; id: number }
  | { k: "b" }
export default component App() { source op: Op := { k: "b" }
  <p>{op.k}</p> }
` } },
  { id: "a writer as a value: bad-attr", want: ["IO_IN_REACTIVE"], files: { "api.d.rx": D0, "main.rx": `import { joinShift, leaveShift } from "./api"
fn send(id: number): Promise<{ id: number }> => joinShift(id)
export default component App() {
  <button onClick={send(1)}>x</button> }
` } },
  { id: "a writer as a value: bad-await-in-fn", want: ["INSTANTIATION_NOT_BOUND","IO_IN_FN","IO_IN_REACTIVE","UNHANDLED_FAILURE"], files: { "api.d.rx": D0, "main.rx": `import { joinShift } from "./api"
fn f(): number { x = await joinShift(1); x.id }
export default component App() { <p>{f()}</p> }
` } },
  { id: "a writer as a value: bad-closure-iife", want: ["IO_IN_REACTIVE"], files: { "api.d.rx": D0, "main.rx": `import { joinShift, leaveShift } from "./api"
export default component App() {
  x = await (() => joinShift(1))() catch => null
  <p>{x?.id}</p> }
` } },
  { id: "a writer as a value: bad-closure-in-equation", want: ["IO_IN_REACTIVE"], files: { "api.d.rx": D0, "main.rx": `import { joinShift, leaveShift } from "./api"
export default component App() {
  f = (id: number) => joinShift(id)
  x = await f(1) catch => null
  <p>{x?.id}</p> }
` } },
  { id: "a writer as a value: bad-closure-map", want: ["ASYNC_CALLBACK","IO_IN_REACTIVE"], files: { "api.d.rx": D0, "main.rx": `import { joinShift, leaveShift } from "./api"
export default component App() { source xs := [1, 2]
  ys = xs.map(x => { return joinShift(x) })
  <p>{ys.length}</p> }
` } },
  { id: "a writer as a value: bad-closure-map2", want: ["ASYNC_CALLBACK","IO_IN_REACTIVE"], files: { "api.d.rx": D0, "main.rx": `import { joinShift, leaveShift } from "./api"
export default component App() { source xs := [1, 2]
  <p>{xs.map(x => joinShift(x)).length}</p> }
` } },
  { id: "a writer as a value: bad-closure-reduce-step", want: ["IO_IN_REACTIVE"], files: { "api.d.rx": D0, "main.rx": `import { joinShift, leaveShift } from "./api"
export default component App() { source xs := [1, 2]
  <p>{xs.reduce((a, b) => joinShift(a) ? a : b, 0)}</p> }
` } },
  { id: "a writer as a value: bad-closure-toSorted", want: ["ACTION_CALLED_IN_OWNED_SCOPE","REACTIVE_WRITE_IN_OWNED_SCOPE"], files: { "api.d.rx": D0, "main.rx": `import { joinShift, leaveShift } from "./api"
export default component App() { source xs := [1, 2]
  <p>{xs.toSorted((a, b) => { joinShift(a); return a - b }).length}</p> }
` } },
  { id: "a writer as a value: bad-cond-fn", want: ["IO_IN_REACTIVE"], files: { "api.d.rx": D0, "main.rx": `import { joinShift, leaveShift } from "./api"
fn send(id: number) => joinShift(id)
fn pureOne(id: number) => id
export default component App() { source xs := [1, 2]
  <p>{(xs.length > 1 ? send : pureOne)(1) == null ? "a" : "b"}</p> }
` } },
  { id: "a writer as a value: bad-context", want: ["IO_IN_REACTIVE"], files: { "api.d.rx": D0, "main.rx": `import { joinShift, leaveShift } from "./api"
context Api: { go: (id: number) => Promise<{ id: number }> }
component Row() { x = await (use Api).go(1) catch => null
  <p>{x?.id}</p> }
export default component App() {
  provide Api = { go: id => joinShift(id) }
  <Row /> }
` } },
  { id: "a writer as a value: bad-curried-let", want: ["IO_IN_REACTIVE"], files: { "api.d.rx": D0, "main.rx": `import { joinShift, leaveShift } from "./api"
fn make(id: number) => () => joinShift(id)
export default component App() {
  g = make(1)
  h = [g, g]
  x = await h[0]() catch => null
  <p>{x?.id}</p> }
` } },
  { id: "a writer as a value: bad-dropped", want: [], files: { "api.d.rx": D0, "main.rx": `import { joinShift, leaveShift } from "./api"
fn send(id: number): Promise<{ id: number }> => joinShift(id)
export default component App() {
  <button onClick={() => { send(1) }}>x</button> }
` } },
  { id: "a writer as a value: bad-effect-input", want: ["IO_IN_REACTIVE"], files: { "api.d.rx": D0, "main.rx": `import { joinShift, leaveShift } from "./api"
fn send(id: number): Promise<{ id: number }> => joinShift(id)
export default component App() { source n := 0
  effect (send(n)) { log(1) }
  <button onClick={() => { n := 1 }}>x</button> }
` } },
  { id: "a writer as a value: bad-fn-in-equation", want: ["IO_IN_REACTIVE"], files: { "api.d.rx": D0, "main.rx": `import { joinShift, leaveShift } from "./api"
fn send(id: number): Promise<{ id: number }> => joinShift(id)
export default component App() {
  x = await send(1) catch => null
  <p>{x?.id}</p> }
` } },
  { id: "a writer as a value: bad-fn-in-fn-in-equation", want: ["IO_IN_REACTIVE"], files: { "api.d.rx": D0, "main.rx": `import { joinShift, leaveShift } from "./api"
fn send(id: number): Promise<{ id: number }> => joinShift(id)
fn send2(id: number): Promise<{ id: number }> => id > 1 ? send(id) : send(2)
export default component App() {
  x = await send2(1) catch => null
  <p>{x?.id}</p> }
` } },
  { id: "a writer as a value: bad-guess-updater", want: [], files: { "api.d.rx": D0, "main.rx": `import { joinShift, leaveShift } from "./api"
export default component App() { source n := 0
  <button onClick={() => { n := v => { joinShift(v); return v + 1 } }}>{n}</button> }
` } },
  { id: "a writer as a value: bad-instantiating-fn", want: ["IO_IN_FN","IO_IN_REACTIVE"], files: { "api.d.rx": D0, "main.rx": `import { joinShift, leaveShift } from "./api"
fn setup(id: number) { source n := 0; x = joinShift(id); { n, x } }
export default component App() { a = setup(1)
  <button>{a.n}</button> }
` } },
  { id: "a writer as a value: bad-key", want: ["PARSE"], files: { "api.d.rx": D0, "main.rx": `import { joinShift, leaveShift } from "./api"
export default component App() { source xs := [1, 2]
  <ul>{for x in xs keyed by joinShift(x) { <li>{x}</li> }}</ul> }
` } },
  { id: "a writer as a value: bad-log-fn", want: ["IO_IN_REACTIVE","UNBOUND"], files: { "api.d.rx": D0, "main.rx": `import { joinShift, leaveShift } from "./api"
fn say(x: number): number { y = log(x); x }
export default component App() { <p>{say(1)}</p> }
` } },
  { id: "a writer as a value: bad-prelude-filter", want: ["IO_IN_REACTIVE"], files: { "api.d.rx": D0, "main.rx": `import { joinShift, leaveShift } from "./api"
fn ok(id: number) => joinShift(id) != null
export default component App() { source xs := [1, 2]
  <p>{filter(xs, x => ok(x)).length}</p> }
` } },
  { id: "a writer as a value: bad-prop-called-in-render", want: ["IO_IN_REACTIVE"], files: { "api.d.rx": D0, "main.rx": `import { joinShift, leaveShift } from "./api"
component Row(p: { get: (id: number) => Promise<{ id: number }> }) {
  x = await p.get(1) catch => null
  <p>{x?.id}</p> }
export default component App() {
  <Row get={id => joinShift(id)} /> }
` } },
  { id: "a writer as a value: bad-record-called", want: ["IO_IN_REACTIVE"], files: { "api.d.rx": D0, "main.rx": `import { joinShift, leaveShift } from "./api"
export default component App() {
  opts = { save: (id: number) => joinShift(id) }
  x = await opts.save(1) catch => null
  <p>{x?.id}</p> }
` } },
  { id: "a writer as a value: bad-render-prop", want: [], files: { "api.d.rx": D0, "main.rx": `import { joinShift, leaveShift } from "./api"
export default component App() { source xs := [1, 2]
  <p>{() => joinShift(1)}</p> }
` } },
  { id: "a writer as a value: bad-returned-closure", want: ["IO_IN_REACTIVE"], files: { "api.d.rx": D0, "main.rx": `import { joinShift, leaveShift } from "./api"
fn make(id: number) => () => joinShift(id)
export default component App() {
  x = await make(1)() catch => null
  <p>{x?.id}</p> }
` } },
  { id: "a writer as a value: bad-setup-uncalled", want: ["IO_IN_FN"], files: { "api.d.rx": D0, "main.rx": `import { joinShift } from "./api"
export fn setup(id: number) { source n := 0; x = joinShift(id); { n, x } }
export default component App() { <p>1</p> }
` } },
  { id: "a writer as a value: bad-source-init", want: ["IO_IN_REACTIVE"], files: { "api.d.rx": D0, "main.rx": `import { joinShift, leaveShift } from "./api"
fn send(id: number): Promise<{ id: number }> => joinShift(id)
export default component App() { source n := send(1)
  <button onClick={() => { n := send(2) }}>x</button> }
` } },
  { id: "a writer as a value: bad-source-setter-in-closure", want: ["ACTION_CALLED_IN_OWNED_SCOPE","REACTIVE_WRITE_IN_OWNED_SCOPE"], files: { "api.d.rx": D0, "main.rx": `import { joinShift, leaveShift } from "./api"
export default component App() { source xs: (() => void)[] := []
  f = () => { joinShift(1) }
  g = [f].map(q => q())
  <p>{g.length}</p> }
` } },
  { id: "a writer as a value: bad-spread", want: ["IO_IN_REACTIVE"], files: { "api.d.rx": D0, "main.rx": `import { joinShift, leaveShift } from "./api"
export default component App() { source xs := [1, 2]
  a = { go: (x: number) => joinShift(x) }
  b = { ...a, z: 1 }
  <p>{b.go(1) == null ? "a" : "b"}</p> }
` } },
  { id: "a writer as a value: bad-stored-list", want: ["IO_IN_REACTIVE"], files: { "api.d.rx": D0, "main.rx": `import { joinShift, leaveShift } from "./api"
export default component App() { source xs := [1, 2]
  fs = xs.map(x => () => joinShift(x))
  y = fs.map(f => f())
  <p>{y.length}</p> }
` } },
  { id: "a writer as a value: bad-uncaught", want: ["UNCAUGHT_ACTION_FAILURE"], files: { "api.d.rx": D0, "main.rx": `import { joinShift, leaveShift } from "./api"
fn send(id: number): Promise<{ id: number }> => joinShift(id)
export default component App() { source n := 0
  action go() { await send(1); n := 1 }
  <button onClick={() => { go() }}>{n}</button> }
` } },
  { id: "a writer as a value: ok-fn-picks", want: [], files: { "api.d.rx": D0, "main.rx": `import { joinShift, leaveShift } from "./api"
type Op = { kind: string; id: number }
fn send(op: Op): Promise<{ id: number }> => op.kind === "join" ? joinShift(op.id) : leaveShift(op.id)
export default component App() { source n := 0
  action go(op: Op) { try { await send(op); n := v => v + 1 } catch (e) { n := -1 } }
  <button onClick={() => { go({ kind: "join", id: 1 }) }}>{n}</button> }
` } },
  { id: "a writer as a value: ok-record", want: [], files: { "api.d.rx": D0, "main.rx": `import { joinShift, leaveShift } from "./api"
component Row(p: { save: (id: number) => Promise<{ id: number }> }) {
  action go() { try { await p.save(1) } catch (e) {} }
  <button onClick={() => { go() }}>x</button> }
export default component App() { source n := 0
  opts = { save: (id: number) => joinShift(id), other: { f: () => leaveShift(1) } }
  <Row save={opts.save} /> }
` } },
  { id: "a writer as a value, imported: bad-1", want: ["IO_IN_REACTIVE"], files: { "api.d.rx": D0, "lib.rx": D1, "main.rx": `import { send, pick, runs, opts, setup } from "./lib.rx"
export default component App() {
  s = setup(1)
  x = await send({ kind: "a", id: 1 }) catch => null
  <p>{x?.id}</p> }
` } },
  { id: "a writer as a value, imported: bad-2", want: ["IO_IN_REACTIVE"], files: { "api.d.rx": D0, "lib.rx": D1, "main.rx": `import { send, pick, runs, opts, setup } from "./lib.rx"
export default component App() {
  s = setup(1)
  x = await pick("a")(1) catch => null
  <p>{x?.id}</p> }
` } },
  { id: "a writer as a value, imported: bad-3", want: ["IO_IN_REACTIVE"], files: { "api.d.rx": D0, "lib.rx": D1, "main.rx": `import { send, pick, runs, opts, setup } from "./lib.rx"
export default component App() {
  s = setup(1)
  x = await opts.save(1) catch => null
  <p>{x?.id}</p> }
` } },
  { id: "a writer as a value, imported: bad-4", want: ["IO_IN_REACTIVE"], files: { "api.d.rx": D0, "lib.rx": D1, "main.rx": `import { send, pick, runs, opts, setup } from "./lib.rx"
export default component App() {
  s = setup(1)
  x = await runs(opts.save) catch => null
  <p>{x?.id}</p> }
` } },
  { id: "a writer as a value, imported: bad-5", want: ["IO_IN_REACTIVE"], files: { "api.d.rx": D0, "lib.rx": D1, "main.rx": `import { send, pick, runs, opts, setup } from "./lib.rx"
export default component App() {
  s = setup(1)
  x = await runs(id => send({ kind: "a", id })) catch => null
  <p>{x?.id}</p> }
` } },
  { id: "a writer as a value, imported: bad-6", want: ["IO_IN_REACTIVE"], files: { "api.d.rx": D0, "lib.rx": D1, "main.rx": `import { send, pick, runs, opts, setup } from "./lib.rx"
export default component App() {
  s = setup(1)
  x = await s.save() catch => null
  <p>{x?.id}</p> }
` } },
  { id: "a writer as a value, imported: ok-action", want: [], files: { "api.d.rx": D0, "lib.rx": D1, "main.rx": `import { send, pick, runs, opts, setup } from "./lib.rx"
export default component App() { source n := 0
  s = setup(1)
  action go() { try { await send({ kind: "join", id: 1 }); await pick("x")(1); await runs(id => send({ kind: "leave", id })); await opts.save(1); await s.save(); n := v => v + 1 } catch (e) { n := -1 } }
  <button onClick={() => { go() }}>{n}</button> }
` } },
  { id: "a source that starts as an answer: bad-caught", want: ["CATCH_NOT_ON_AWAIT","UNCAUGHT_ACTION_FAILURE"], files: { "api.d.rx": D2, "main.rx": `import pure { fetchInvoice } from "./api"
import { saveNote } from "./api"
import type { Invoice } from "./api"
component Editor(props: { invoice: Invoice }) {
  source customer: string := peek(props.invoice.customer)
  source first: string := peek(props.invoice.customer)
  source other: string := ""
  action go() { other := first }
  <button onClick={() => { go() }}>{customer catch => "?"}</button>
}
export default component App() {
  invoice = await fetchInvoice(1)
  {loading fallback { <p>loading</p> } { {errored fallback(e) { <p>{e.message}</p> } { <Editor invoice={invoice} /> }} }}
}
` } },
  { id: "a source that starts as an answer: bad-half-read", want: ["UNCAUGHT_ACTION_FAILURE"], files: { "api.d.rx": D2, "main.rx": `import pure { fetchInvoice } from "./api"
import { saveNote } from "./api"
import type { Invoice } from "./api"
component Editor(props: { invoice: Invoice }) {
  source customer: string := peek(props.invoice.customer)
  source first: string := peek(props.invoice.customer)
  source other: string := ""
  action go() { other := first }
  <button onClick={() => { go() }}>{other != "" && customer}</button>
}
export default component App() {
  invoice = await fetchInvoice(1)
  {loading fallback { <p>loading</p> } { {errored fallback(e) { <p>{e.message}</p> } { <Editor invoice={invoice} /> }} }}
}
` } },
  { id: "a source that starts as an answer: bad-in-branch", want: ["UNCAUGHT_ACTION_FAILURE"], files: { "api.d.rx": D2, "main.rx": `import pure { fetchInvoice } from "./api"
import { saveNote } from "./api"
import type { Invoice } from "./api"
component Editor(props: { invoice: Invoice }) {
  source customer: string := peek(props.invoice.customer)
  source first: string := peek(props.invoice.customer)
  source other: string := ""
  action go() { other := first }
  <button onClick={() => { go() }}>x</button> {if other != "" { <p>{customer}</p> }}
}
export default component App() {
  invoice = await fetchInvoice(1)
  {loading fallback { <p>loading</p> } { {errored fallback(e) { <p>{e.message}</p> } { <Editor invoice={invoice} /> }} }}
}
` } },
  { id: "a source that starts as an answer: bad-in-errored", want: ["UNCAUGHT_ACTION_FAILURE"], files: { "api.d.rx": D2, "main.rx": `import pure { fetchInvoice } from "./api"
import { saveNote } from "./api"
import type { Invoice } from "./api"
component Editor(props: { invoice: Invoice }) {
  source customer: string := peek(props.invoice.customer)
  source first: string := peek(props.invoice.customer)
  source other: string := ""
  action go() { other := first }
  <button onClick={() => { go() }}>x</button> {errored fallback(e) { <i>w</i> } { <p>{customer}</p> }}
}
export default component App() {
  invoice = await fetchInvoice(1)
  {loading fallback { <p>loading</p> } { {errored fallback(e) { <p>{e.message}</p> } { <Editor invoice={invoice} /> }} }}
}
` } },
  { id: "a source that starts as an answer: bad-in-loading", want: ["UNCAUGHT_ACTION_FAILURE"], files: { "api.d.rx": D2, "main.rx": `import pure { fetchInvoice } from "./api"
import { saveNote } from "./api"
import type { Invoice } from "./api"
component Editor(props: { invoice: Invoice }) {
  source customer: string := peek(props.invoice.customer)
  source first: string := peek(props.invoice.customer)
  source other: string := ""
  action go() { other := first }
  <button onClick={() => { go() }}>x</button> {loading fallback { <i>w</i> } { <p>{customer}</p> }}
}
export default component App() {
  invoice = await fetchInvoice(1)
  {loading fallback { <p>loading</p> } { {errored fallback(e) { <p>{e.message}</p> } { <Editor invoice={invoice} /> }} }}
}
` } },
  { id: "a source that starts as an answer: bad-late-own", want: ["UNCAUGHT_ACTION_FAILURE"], files: { "api.d.rx": D2, "main.rx": `import pure { fetchInvoice } from "./api"
import { saveNote } from "./api"
import type { Invoice } from "./api"
component Editor(props: { invoice: Invoice }) {
  source customer: string := peek(props.invoice.customer)
  source first: string := peek(props.invoice.customer)
  source other: string := ""
  action go() { other := props.invoice.customer }
  <button onClick={() => { go() }}>{customer}</button>
}
export default component App() {
  invoice = await fetchInvoice(1)
  {loading fallback { <p>loading</p> } { {errored fallback(e) { <p>{e.message}</p> } { <Editor invoice={invoice} /> }} }}
}
` } },
  { id: "a source that starts as an answer: bad-passed", want: ["UNCAUGHT_ACTION_FAILURE"], files: { "api.d.rx": D2, "main.rx": `import pure { fetchInvoice } from "./api"
import { saveNote } from "./api"
import type { Invoice } from "./api"
component Show(p: { text: string }) { <b>b</b> }
component Editor(props: { invoice: Invoice }) {
  source customer: string := peek(props.invoice.customer)
  source first: string := peek(props.invoice.customer)
  source other: string := ""
  action go() { other := first }
  <button onClick={() => { go() }}>x</button> <Show text={customer} />
}
export default component App() {
  invoice = await fetchInvoice(1)
  {loading fallback { <p>loading</p> } { {errored fallback(e) { <p>{e.message}</p> } { <Editor invoice={invoice} /> }} }}
}
` } },
  { id: "a source that starts as an answer: bad-peeked", want: ["UNCAUGHT_ACTION_FAILURE"], files: { "api.d.rx": D2, "main.rx": `import pure { fetchInvoice } from "./api"
import { saveNote } from "./api"
import type { Invoice } from "./api"
component Editor(props: { invoice: Invoice }) {
  source customer: string := peek(props.invoice.customer)
  source first: string := peek(props.invoice.customer)
  source other: string := ""
  action go() { other := first }
  <button onClick={() => { go() }}>x</button> <p hidden={pending? customer}>x</p>
}
export default component App() {
  invoice = await fetchInvoice(1)
  {loading fallback { <p>loading</p> } { {errored fallback(e) { <p>{e.message}</p> } { <Editor invoice={invoice} /> }} }}
}
` } },
  { id: "a source that starts as an answer: bad-unread-handler", want: ["UNGUARDED_SNAPSHOT"], files: { "api.d.rx": D2, "main.rx": `import pure { fetchInvoice } from "./api"
import { saveNote } from "./api"
import type { Invoice } from "./api"
component Editor(props: { invoice: Invoice }) {
  source customer: string := peek(props.invoice.customer)
  source first: string := peek(props.invoice.customer)
  source other: string := ""
  
  <button onClick={() => { other := first }}>x {other}</button>
}
export default component App() {
  invoice = await fetchInvoice(1)
  {loading fallback { <p>loading</p> } { {errored fallback(e) { <p>{e.message}</p> } { <Editor invoice={invoice} /> }} }}
}
` } },
  { id: "a source that starts as an answer: bad-unread", want: ["UNCAUGHT_ACTION_FAILURE"], files: { "api.d.rx": D2, "main.rx": `import pure { fetchInvoice } from "./api"
import { saveNote } from "./api"
import type { Invoice } from "./api"
component Editor(props: { invoice: Invoice }) {
  source customer: string := peek(props.invoice.customer)
  source first: string := peek(props.invoice.customer)
  source other: string := ""
  action go() { other := first }
  <button onClick={() => { go() }}>x {other}</button>
}
export default component App() {
  invoice = await fetchInvoice(1)
  {loading fallback { <p>loading</p> } { {errored fallback(e) { <p>{e.message}</p> } { <Editor invoice={invoice} /> }} }}
}
` } },
  { id: "a source that starts as an answer: ok-handler-twin-shown", want: [], files: { "api.d.rx": D2, "main.rx": `import pure { fetchInvoice } from "./api"
import { saveNote } from "./api"
import type { Invoice } from "./api"
component Editor(props: { invoice: Invoice }) {
  source customer: string := peek(props.invoice.customer)
  source first: string := peek(props.invoice.customer)
  source other: string := ""
  
  <button onClick={() => { other := first }}>{customer}</button>
}
export default component App() {
  invoice = await fetchInvoice(1)
  {loading fallback { <p>loading</p> } { {errored fallback(e) { <p>{e.message}</p> } { <Editor invoice={invoice} /> }} }}
}
` } },
  { id: "a source that starts as an answer: ok-root-shown", want: [], files: { "api.d.rx": D2, "main.rx": `import pure { fetchInvoice } from "./api"
import { saveNote } from "./api"
import type { Invoice } from "./api"
component Editor(props: { invoice: Invoice }) {
  source customer: string := peek(props.invoice.customer)
  source first: string := peek(props.invoice.customer)
  source other: string := ""
  action go() { other := first }
  <button onClick={() => { go() }}>{props.invoice.id}</button>
}
export default component App() {
  invoice = await fetchInvoice(1)
  {loading fallback { <p>loading</p> } { {errored fallback(e) { <p>{e.message}</p> } { <Editor invoice={invoice} /> }} }}
}
` } },
  { id: "a source that starts as an answer: ok-through-eq", want: [], files: { "api.d.rx": D2, "main.rx": `import pure { fetchInvoice } from "./api"
import { saveNote } from "./api"
import type { Invoice } from "./api"
component Editor(props: { invoice: Invoice }) {
  source customer: string := peek(props.invoice.customer)
  source first: string := peek(props.invoice.customer)
  source other: string := ""
  shout = customer.toUpperCase()
  action go() { other := first }
  <button onClick={() => { go() }}>{shout}</button>
}
export default component App() {
  invoice = await fetchInvoice(1)
  {loading fallback { <p>loading</p> } { {errored fallback(e) { <p>{e.message}</p> } { <Editor invoice={invoice} /> }} }}
}
` } },
  { id: "a source that starts as an answer: ok-twin-shown", want: [], files: { "api.d.rx": D2, "main.rx": `import pure { fetchInvoice } from "./api"
import { saveNote } from "./api"
import type { Invoice } from "./api"
component Editor(props: { invoice: Invoice }) {
  source customer: string := peek(props.invoice.customer)
  source first: string := peek(props.invoice.customer)
  source other: string := ""
  action go() { other := first }
  <input value={customer} onInput={e => { customer := e.currentTarget.value }} /> <button onClick={() => { go() }}>x</button>
}
export default component App() {
  invoice = await fetchInvoice(1)
  {loading fallback { <p>loading</p> } { {errored fallback(e) { <p>{e.message}</p> } { <Editor invoice={invoice} /> }} }}
}
` } },
  { id: "a source computed from answers: bad-computed-from-unread", want: ["UNCAUGHT_ACTION_FAILURE"], files: { "api.d.rx": D3, "main.rx": `import pure { fetchInvoice } from "./api"
import { saveInvoice } from "./api"
import type { Invoice } from "./api"

// UNSAFE: nothing shows the copy, so the click is its first read, and it throws.
fn wide(s: string) => s.toUpperCase()
component Editor(props: { invoice: Invoice }) {
  source customer: string := peek(props.invoice.customer)
  source sent := ""
  loud = [customer].map(c => wide(c)).join(" ")
  action save() { sent := loud }
  <button onClick={() => { save() }}>Save {sent}</button>
}

export default component App() {
  invoice = await fetchInvoice()
  {loading fallback { <p>loading</p> } {
    {errored fallback(e) { <p role="alert">{e.message}</p> } {
      <Editor invoice={invoice} />
    }}
  }}
}
` } },
  { id: "a source computed from answers: bad-computed-mixed", want: ["UNCAUGHT_ACTION_FAILURE"], files: { "api.d.rx": D3, "main.rx": `import pure { fetchInvoice } from "./api"
import { saveInvoice } from "./api"
import type { Invoice } from "./api"

// UNSAFE: the equation also reads the live prop: it can fail later, when the invoice is asked again.
component Editor(props: { invoice: Invoice }) {
  source customer: string := peek(props.invoice.customer)
  source sent := ""
  loud = customer + props.invoice.taxPercent
  action save() { sent := loud }
  <button onClick={() => { save() }}>Save {customer} {sent}</button>
}

export default component App() {
  invoice = await fetchInvoice()
  {loading fallback { <p>loading</p> } {
    {errored fallback(e) { <p role="alert">{e.message}</p> } {
      <Editor invoice={invoice} />
    }}
  }}
}
` } },
  { id: "a source computed from answers: bad-prop-lazy-handler", want: ["UNGUARDED_SNAPSHOT"], files: { "api.d.rx": D3, "main.rx": `import pure { fetchInvoice } from "./api"
import { saveInvoice } from "./api"
import type { Invoice } from "./api"

// UNSAFE: the prop is only shown by a branch that may be closed.
component Editor(props: { invoice: Invoice }) {
  source sent := ""
  source open := false
  {if open { <p>{props.invoice.customer}</p> }}
  <button onClick={() => { sent := props.invoice.customer }}>Save {sent}</button>
  <button onClick={() => { open := true }}>Open</button>
}

export default component App() {
  invoice = await fetchInvoice()
  {loading fallback { <p>loading</p> } {
    {errored fallback(e) { <p role="alert">{e.message}</p> } {
      <Editor invoice={invoice} />
    }}
  }}
}
` } },
  { id: "a source computed from answers: bad-prop-passed-handler", want: ["UNGUARDED_SNAPSHOT"], files: { "api.d.rx": D3, "main.rx": `import pure { fetchInvoice } from "./api"
import { saveInvoice } from "./api"
import type { Invoice } from "./api"

// UNSAFE: the prop is handed to a child, which does not show it: passing a prop reads nothing.
component Quiet(props: { name: string }) { <p>quiet</p> }
component Editor(props: { invoice: Invoice }) {
  source sent := ""
  <Quiet name={props.invoice.customer} />
  <button onClick={() => { sent := props.invoice.customer }}>Save {sent}</button>
}

export default component App() {
  invoice = await fetchInvoice()
  {loading fallback { <p>loading</p> } {
    {errored fallback(e) { <p role="alert">{e.message}</p> } {
      <Editor invoice={invoice} />
    }}
  }}
}
` } },
  { id: "a source computed from answers: bad-prop-unshown-handler", want: ["UNGUARDED_SNAPSHOT"], files: { "api.d.rx": D3, "main.rx": `import pure { fetchInvoice } from "./api"
import { saveInvoice } from "./api"
import type { Invoice } from "./api"

// UNSAFE: the child passes the prop on, which reads nothing: the click is the first read.
component Editor(props: { invoice: Invoice }) {
  source sent := ""
  <button onClick={() => { sent := props.invoice.customer }}>Save {sent}</button>
}

export default component App() {
  invoice = await fetchInvoice()
  {loading fallback { <p>loading</p> } {
    {errored fallback(e) { <p role="alert">{e.message}</p> } {
      <Editor invoice={invoice} />
    }}
  }}
}
` } },
  { id: "a source computed from answers: ok-computed-from-shown", want: [], files: { "api.d.rx": D3, "main.rx": `import pure { fetchInvoice } from "./api"
import { saveInvoice } from "./api"
import type { Invoice } from "./api"

// The action reads an equation computed from a copy the page shows.
fn wide(s: string) => s.toUpperCase()
component Editor(props: { invoice: Invoice }) {
  source customer: string := peek(props.invoice.customer)
  source sent := ""
  loud = [customer].map(c => wide(c)).join(" ")
  action save() { sent := loud }
  <button onClick={() => { save() }}>Save {customer} {sent}</button>
}

export default component App() {
  invoice = await fetchInvoice()
  {loading fallback { <p>loading</p> } {
    {errored fallback(e) { <p role="alert">{e.message}</p> } {
      <Editor invoice={invoice} />
    }}
  }}
}
` } },
  { id: "a source computed from answers: ok-prop-shown-handler", want: [], files: { "api.d.rx": D3, "main.rx": `import pure { fetchInvoice } from "./api"
import { saveInvoice } from "./api"
import type { Invoice } from "./api"

component Editor(props: { invoice: Invoice }) {
  source sent := ""
  <p>{props.invoice.customer}</p>
  {if sent == "" { <button onClick={() => { sent := props.invoice.customer }}>Save {sent}</button> }}
}

export default component App() {
  invoice = await fetchInvoice()
  {loading fallback { <p>loading</p> } {
    {errored fallback(e) { <p role="alert">{e.message}</p> } {
      <Editor invoice={invoice} />
    }}
  }}
}
` } },
  { id: "a declaration that imports a type: bad-alias", want: ["PARSE"], files: { "api.d.rx": D4, "host.d.rx": `import type { Card as C } from "./api"
export pure fn firstName(cards: C[]): string
`, "main.rx": `import pure { fetchCards } from "./api"
import { firstName } from "./host"
import type { Card } from "./api"

export default component App() {
  cards = await fetchCards()
  source n := 0
  {loading fallback { <p>loading</p> } { {errored fallback(e) { <p>{e.message}</p> } {
    <p>{firstName(cards)}</p>
  }} }}
}
` } },
  { id: "a declaration that imports a type: bad-callback", want: ["ACTION_CALLED_IN_OWNED_SCOPE","REACTIVE_WRITE_IN_OWNED_SCOPE"], files: { "api.d.rx": `export type Item = { id: string; name: string }
export type Card = { id: string; items: Item[]; Note: string; pick: handler (id: string) => void }
export type Note = { text: string }
export error Gone()
export pure fn fetchCards(): Promise<Card[]>
export fn saveCard(card: Card): Promise<Card>
export type Table = { width: number; pick: (id: number) => void }
`, "host.d.rx": D5, "main.rx": `import pure { fetchCards } from "./api"
import { table } from "./host"
import type { Card } from "./api"

export default component App() {
  cards = await fetchCards()
  source n := 0
  {loading fallback { <p>loading</p> } { {errored fallback(e) { <p>{e.message}</p> } {
    <p>{table({ width: 1, pick: id => { n := id } })} {n}</p>
  }} }}
}
` } },
  { id: "a declaration that imports a type: bad-callback-pasted", want: ["ACTION_CALLED_IN_OWNED_SCOPE","REACTIVE_WRITE_IN_OWNED_SCOPE"], files: { "api.d.rx": D4, "host.d.rx": `export type Table = { width: number; pick: (id: number) => void }
export pure fn table(t: Table): string
`, "main.rx": `import pure { fetchCards } from "./api"
import { table } from "./host"
import type { Card } from "./api"

export default component App() {
  cards = await fetchCards()
  source n := 0
  {loading fallback { <p>loading</p> } { {errored fallback(e) { <p>{e.message}</p> } {
    <p>{table({ width: 1, pick: id => { n := id } })} {n}</p>
  }} }}
}
` } },
  { id: "a declaration that imports a type: bad-conflict", want: ["PARSE"], files: { "api.d.rx": D4, "host.d.rx": `import type { Card } from "./api"
export type Item = { id: number }
export pure fn firstName(cards: Card[]): string
`, "main.rx": `import pure { fetchCards } from "./api"
import { firstName } from "./host"
import type { Card } from "./api"

export default component App() {
  cards = await fetchCards()
  source n := 0
  {loading fallback { <p>loading</p> } { {errored fallback(e) { <p>{e.message}</p> } {
    <p>{firstName(cards)}</p>
  }} }}
}
` } },
  { id: "a declaration that imports a type: bad-conflict-fn", want: ["PARSE"], files: { "api.d.rx": D4, "host.d.rx": `import type { Card } from "./api"
export pure fn Item(): number
export pure fn firstName(cards: Card[]): string
`, "main.rx": `import pure { fetchCards } from "./api"
import { firstName } from "./host"
import type { Card } from "./api"

export default component App() {
  cards = await fetchCards()
  source n := 0
  {loading fallback { <p>loading</p> } { {errored fallback(e) { <p>{e.message}</p> } {
    <p>{firstName(cards)}</p>
  }} }}
}
` } },
  { id: "a declaration that imports a type: bad-const-missing-word", want: ["PARSE"], files: { "api.d.rx": D4, "host.d.rx": `import type { Card } from "./api"
export pure fn firstName(cards: Card[]): string
export LIMIT: number
`, "main.rx": `import pure { fetchCards } from "./api"
import { firstName } from "./host"
import type { Card } from "./api"

export default component App() {
  cards = await fetchCards()
  source n := 0
  {loading fallback { <p>loading</p> } { {errored fallback(e) { <p>{e.message}</p> } {
    <p>{firstName(cards)}</p>
  }} }}
}
` } },
  { id: "a declaration that imports a type: bad-cycle", want: ["PARSE"], files: { "api.d.rx": D4, "host.d.rx": D6, "main.rx": `import pure { fetchCards } from "./api"
import { firstName } from "./host"
import type { Card } from "./api"

export default component App() {
  cards = await fetchCards()
  source n := 0
  {loading fallback { <p>loading</p> } { {errored fallback(e) { <p>{e.message}</p> } {
    <p>{firstName(cards)}</p>
  }} }}
}
`, "mid.d.rx": `import type { Card } from "./host"
` } },
  { id: "a declaration that imports a type: bad-error-class", want: ["PARSE"], files: { "api.d.rx": D4, "host.d.rx": `import type { Gone } from "./api"
export pure fn firstName(cards: Card[]): string
`, "main.rx": `import pure { fetchCards } from "./api"
import { firstName } from "./host"
import type { Card } from "./api"

export default component App() {
  cards = await fetchCards()
  source n := 0
  {loading fallback { <p>loading</p> } { {errored fallback(e) { <p>{e.message}</p> } {
    <p>{firstName(cards)}</p>
  }} }}
}
` } },
  { id: "a declaration that imports a type: bad-no-module", want: ["PARSE"], files: { "api.d.rx": D4, "host.d.rx": `import type { Card } from "./nothing"
export pure fn firstName(cards: Card[]): string
`, "main.rx": `import pure { fetchCards } from "./api"
import { firstName } from "./host"
import type { Card } from "./api"

export default component App() {
  cards = await fetchCards()
  source n := 0
  {loading fallback { <p>loading</p> } { {errored fallback(e) { <p>{e.message}</p> } {
    <p>{firstName(cards)}</p>
  }} }}
}
` } },
  { id: "a declaration that imports a type: bad-no-type", want: ["PARSE"], files: { "api.d.rx": D4, "host.d.rx": `import type { Kard } from "./api"
export pure fn firstName(cards: Card[]): string
`, "main.rx": `import pure { fetchCards } from "./api"
import { firstName } from "./host"
import type { Card } from "./api"

export default component App() {
  cards = await fetchCards()
  source n := 0
  {loading fallback { <p>loading</p> } { {errored fallback(e) { <p>{e.message}</p> } {
    <p>{firstName(cards)}</p>
  }} }}
}
` } },
  { id: "a declaration that imports a type: bad-package", want: ["PARSE"], files: { "api.d.rx": D4, "host.d.rx": `import type { Card } from "solid-js"
export pure fn firstName(cards: Card[]): string
`, "main.rx": `import pure { fetchCards } from "./api"
import { firstName } from "./host"
import type { Card } from "./api"

export default component App() {
  cards = await fetchCards()
  source n := 0
  {loading fallback { <p>loading</p> } { {errored fallback(e) { <p>{e.message}</p> } {
    <p>{firstName(cards)}</p>
  }} }}
}
` } },
  { id: "a declaration that imports a type: bad-rx", want: ["PARSE"], files: { "api.d.rx": D4, "host.d.rx": `import type { Card } from "./main.rx"
export pure fn firstName(cards: Card[]): string
`, "main.rx": `import pure { fetchCards } from "./api"
import { firstName } from "./host"
import type { Card } from "./api"

export default component App() {
  cards = await fetchCards()
  source n := 0
  {loading fallback { <p>loading</p> } { {errored fallback(e) { <p>{e.message}</p> } {
    <p>{firstName(cards)}</p>
  }} }}
}
` } },
  { id: "a declaration that imports a type: bad-undeclared", want: ["PARSE"], files: { "api.d.rx": `export type Item = { id: string; name: string }
export type Card = { id: string; items: Item[]; tag: Tag; Note: string; pick: handler (id: string) => void }
export type Note = { text: string }
export error Gone()
export pure fn fetchCards(): Promise<Card[]>
export fn saveCard(card: Card): Promise<Card>
`, "host.d.rx": `import type { Card } from "./api"
export type Tag = number
export pure fn firstName(cards: Card[]): string
`, "main.rx": `import pure { fetchCards } from "./api"
import { firstName } from "./host"
import type { Card } from "./api"

export default component App() {
  cards = await fetchCards()
  source n := 0
  {loading fallback { <p>loading</p> } { {errored fallback(e) { <p>{e.message}</p> } {
    <p>{firstName(cards)}</p>
  }} }}
}
` } },
  { id: "a declaration that imports a type: bad-value", want: ["PARSE"], files: { "api.d.rx": D4, "host.d.rx": `import { fetchCards } from "./api"
export pure fn firstName(cards: Card[]): string
`, "main.rx": `import pure { fetchCards } from "./api"
import { firstName } from "./host"
import type { Card } from "./api"

export default component App() {
  cards = await fetchCards()
  source n := 0
  {loading fallback { <p>loading</p> } { {errored fallback(e) { <p>{e.message}</p> } {
    <p>{firstName(cards)}</p>
  }} }}
}
` } },
  { id: "a declaration that imports a type: ok-callback", want: [], files: { "api.d.rx": `export type Item = { id: string; name: string }
export type Card = { id: string; items: Item[]; Note: string; pick: handler (id: string) => void }
export type Note = { text: string }
export error Gone()
export pure fn fetchCards(): Promise<Card[]>
export fn saveCard(card: Card): Promise<Card>
export type Table = { width: number; pick: handler (id: number) => void }
`, "host.d.rx": D5, "main.rx": `import pure { fetchCards } from "./api"
import { table } from "./host"
import type { Card } from "./api"

export default component App() {
  cards = await fetchCards()
  source n := 0
  {loading fallback { <p>loading</p> } { {errored fallback(e) { <p>{e.message}</p> } {
    <p>{table({ width: 1, pick: id => { n := id } })} {n}</p>
  }} }}
}
` } },
  { id: "a declaration that imports a type: ok-const", want: [], files: { "api.d.rx": D4, "host.d.rx": `import type { Card } from "./api"
export pure fn firstName(cards: Card[]): string
export const LIMIT: number
`, "main.rx": `import pure { fetchCards } from "./api"
import { firstName, LIMIT } from "./host"
import type { Card } from "./api"

export default component App() {
  cards = await fetchCards()
  source n := 0
  {loading fallback { <p>loading</p> } { {errored fallback(e) { <p>{e.message}</p> } {
    <p>{firstName(cards)} {LIMIT}</p>
  }} }}
}
` } },
  { id: "a declaration that imports a type: ok-import-plain", want: [], files: { "api.d.rx": D4, "host.d.rx": `import { Card, Item } from "./api";
export pure fn firstName(cards: Card[]): string
export pure fn firstItem(cards: Card[]): Item
`, "main.rx": `import pure { fetchCards } from "./api"
import { firstName, firstItem } from "./host"
import type { Card } from "./api"

export default component App() {
  cards = await fetchCards()
  source n := 0
  {loading fallback { <p>loading</p> } { {errored fallback(e) { <p>{e.message}</p> } {
    <p>{firstName(cards)}</p>
    <p>{firstItem(cards).name}</p>
  }} }}
}
` } },
  { id: "a declaration that imports a type: ok-import-type", want: [], files: { "api.d.rx": D4, "host.d.rx": `import type { Card } from "./api"
export pure fn firstName(cards: Card[]): string
`, "main.rx": `import pure { fetchCards } from "./api"
import { firstName } from "./host"
import type { Card } from "./api"

export default component App() {
  cards = await fetchCards()
  source n := 0
  {loading fallback { <p>loading</p> } { {errored fallback(e) { <p>{e.message}</p> } {
    <p>{firstName(cards)}</p>
  }} }}
}
` } },
  { id: "a declaration that imports a type: ok-same-type", want: [], files: { "api.d.rx": D4, "host.d.rx": `import type { Card } from "./api"
export type Item = { id: string;   name: string }
export pure fn firstName(cards: Card[]): string
`, "main.rx": `import pure { fetchCards } from "./api"
import { firstName } from "./host"
import type { Card } from "./api"

export default component App() {
  cards = await fetchCards()
  source n := 0
  {loading fallback { <p>loading</p> } { {errored fallback(e) { <p>{e.message}</p> } {
    <p>{firstName(cards)}</p>
  }} }}
}
` } },
  { id: "a declaration that imports a type: ok-two-steps", want: [], files: { "api.d.rx": D4, "host.d.rx": D6, "main.rx": `import pure { fetchCards } from "./api"
import { firstName } from "./host"
import type { Card } from "./api"

export default component App() {
  cards = await fetchCards()
  source n := 0
  {loading fallback { <p>loading</p> } { {errored fallback(e) { <p>{e.message}</p> } {
    <p>{firstName(cards)}</p>
  }} }}
}
`, "mid.d.rx": `import type { Card } from "./api"
export pure fn mid(c: Card): Card
` } },
  { id: "a declaration that imports a type: twin-callback", want: [], files: { "api.d.rx": `export type Item = { id: string; name: string }
export type Card = { id: string; items: Item[]; Note: string; pick: handler (id: string) => void }
export type Note = { text: string }
export error Gone()
export pure fn fetchCards(): Promise<Card[]>
export fn saveCard(card: Card): Promise<Card>
export type Table = { sort: (a: number) => number; pick: handler (id: number) => void }
`, "host.d.rx": `export type Table = { sort: (a: number) => number; pick: handler (id: number) => void }
export fn table(t: Table): void
`, "main.rx": `import pure { fetchCards } from "./api"
import { table } from "./host"
import type { Card } from "./api"

export default component App() {
  cards = await fetchCards()
  source n := 0
  {loading fallback { <p>loading</p> } { {errored fallback(e) { <p>{e.message}</p> } {
    <button onClick={() => { table({ sort: a => { n := a; return a }, pick: id => { n := id } }) }}>go {n}</button>
  }} }}
}
` } },
  { id: "Promise.all: bad-action-assign", want: ["AWAIT_IN_EXPRESSION"], files: { "api.d.rx": D0, "main.rx": `import pure { fetchShifts, fetchNote } from "./api"
import { joinShift, saveNote } from "./api"
import type { Shift } from "./api"
export default component App() {
  source all: Shift[][] := []
  source days: string[] := ["mon", "tue"]
  source ids: number[] := [1, 2]
  
  action reload() { try { all := await Promise.all(days.map(d => fetchShifts(d))) } catch (e) { all := [] } }
  <button onClick={() => { reload() }}>{all.length}</button>
}
` } },
  { id: "Promise.all: bad-action-settled", want: ["ASYNC_CALLBACK","UNBOUND"], files: { "api.d.rx": D0, "main.rx": `import pure { fetchShifts, fetchNote } from "./api"
import { joinShift, saveNote } from "./api"
import type { Shift } from "./api"
export default component App() {
  source all: Shift[][] := []
  source days: string[] := ["mon", "tue"]
  source ids: number[] := [1, 2]
  
  action reload() { try { let got = await Promise.allSettled(days.map(d => fetchShifts(d))); all := got.map(g => g.status === "fulfilled" ? g.value : []) } catch (e) { all := [] } }
  <button onClick={() => { reload() }}>{all.length}</button>
}
` } },
  { id: "Promise.all: bad-dropped-let", want: ["ASYNC_CALLBACK","UNBOUND"], files: { "api.d.rx": D0, "main.rx": `import pure { fetchShifts, fetchNote } from "./api"
import { joinShift, saveNote } from "./api"
import type { Shift } from "./api"
export default component App() {
  source all: Shift[][] := []
  source days: string[] := ["mon", "tue"]
  source ids: number[] := [1, 2]
  
  action reload() { try { let p = Promise.all(ids.map(id => joinShift(id))); all := [] } catch (e) { all := [] } }
  <button onClick={() => { reload() }}>{all.length}</button>
}
` } },
  { id: "Promise.all: bad-dropped", want: ["ASYNC_CALLBACK","UNBOUND"], files: { "api.d.rx": D0, "main.rx": `import pure { fetchShifts, fetchNote } from "./api"
import { joinShift, saveNote } from "./api"
import type { Shift } from "./api"
export default component App() {
  source all: Shift[][] := []
  source days: string[] := ["mon", "tue"]
  source ids: number[] := [1, 2]
  
  action reload() { try { Promise.all(ids.map(id => joinShift(id))); all := [] } catch (e) { all := [] } }
  <button onClick={() => { reload() }}>{all.length}</button>
}
` } },
  { id: "Promise.all: bad-eq-no-await", want: ["ASYNC_CALLBACK","UNBOUND"], files: { "api.d.rx": D0, "main.rx": `import pure { fetchShifts, fetchNote } from "./api"
import { joinShift, saveNote } from "./api"
import type { Shift } from "./api"
export default component App() {
  source days: string[] := ["mon", "tue"]
  source ids: number[] := [1, 2]
  source n := 0
  got = Promise.all(days.map(d => fetchShifts(d)))
  <p>{got.length}</p>
  <button onClick={() => { days := d => [...d, "wed"]; n := v => v + 1; ids := i => [...i, 3] }}>more</button>
}
` } },
  { id: "Promise.all: bad-eq-unhandled", want: ["UNHANDLED_FAILURE"], files: { "api.d.rx": D0, "main.rx": `import pure { fetchShifts, fetchNote } from "./api"
import { joinShift, saveNote } from "./api"
import type { Shift } from "./api"
export default component App() {
  source days: string[] := ["mon", "tue"]
  source ids: number[] := [1, 2]
  source n := 0
  got = await Promise.all(days.map(d => fetchShifts(d)))
  <p>{got.length}</p>
  <button onClick={() => { days := d => [...d, "wed"]; n := v => v + 1; ids := i => [...i, 3] }}>more</button>
}
` } },
  { id: "Promise.all: bad-eq-write", want: ["ACTION_CALLED_IN_OWNED_SCOPE","REACTIVE_WRITE_IN_OWNED_SCOPE","UNBOUND"], files: { "api.d.rx": D0, "main.rx": `import pure { fetchShifts, fetchNote } from "./api"
import { joinShift, saveNote } from "./api"
import type { Shift } from "./api"
export default component App() {
  source days: string[] := ["mon", "tue"]
  source ids: number[] := [1, 2]
  source n := 0
  got = await Promise.all(days.map(d => { n := 1; return fetchShifts(d) })) catch => []
  <p>{got.length}</p>
  <button onClick={() => { days := d => [...d, "wed"]; n := v => v + 1; ids := i => [...i, 3] }}>more</button>
}
` } },
  { id: "Promise.all: bad-eq-writers", want: ["IO_IN_REACTIVE"], files: { "api.d.rx": D0, "main.rx": `import pure { fetchShifts, fetchNote } from "./api"
import { joinShift, saveNote } from "./api"
import type { Shift } from "./api"
export default component App() {
  source days: string[] := ["mon", "tue"]
  source ids: number[] := [1, 2]
  source n := 0
  got = await Promise.all(ids.map(id => joinShift(id))) catch => []
  <p>{got.length}</p>
  <button onClick={() => { days := d => [...d, "wed"]; n := v => v + 1; ids := i => [...i, 3] }}>more</button>
}
` } },
  { id: "Promise.all: bad-filter", want: ["ASYNC_CALLBACK","UNBOUND"], files: { "api.d.rx": D0, "main.rx": `import pure { fetchShifts, fetchNote } from "./api"
import { joinShift, saveNote } from "./api"
import type { Shift } from "./api"
export default component App() {
  source all: Shift[][] := []
  source days: string[] := ["mon", "tue"]
  source ids: number[] := [1, 2]
  
  action reload() { try { let got = await Promise.all(ids.filter(id => fetchNote(id))); all := [] } catch (e) { all := [] } }
  <button onClick={() => { reload() }}>{all.length}</button>
}
` } },
  { id: "Promise.all: bad-foreach", want: ["ASYNC_CALLBACK","UNBOUND"], files: { "api.d.rx": D0, "main.rx": `import pure { fetchShifts, fetchNote } from "./api"
import { joinShift, saveNote } from "./api"
import type { Shift } from "./api"
export default component App() {
  source all: Shift[][] := []
  source days: string[] := ["mon", "tue"]
  source ids: number[] := [1, 2]
  
  action reload() { try { await Promise.all(ids.forEach(id => joinShift(id))); all := [] } catch (e) { all := [] } }
  <button onClick={() => { reload() }}>{all.length}</button>
}
` } },
  { id: "Promise.all: bad-in-record", want: ["UNBOUND"], files: { "api.d.rx": D0, "main.rx": `import pure { fetchShifts, fetchNote } from "./api"
import { joinShift, saveNote } from "./api"
import type { Shift } from "./api"
export default component App() {
  source all: Shift[][] := []
  source days: string[] := ["mon", "tue"]
  source ids: number[] := [1, 2]
  
  action reload() { try { let got = await Promise.all(days.map(d => ({ p: fetchShifts(d) }))); all := [] } catch (e) { all := [] } }
  <button onClick={() => { reload() }}>{all.length}</button>
}
` } },
  { id: "Promise.all: bad-local-list", want: ["ASYNC_CALLBACK","UNBOUND"], files: { "api.d.rx": D0, "main.rx": `import pure { fetchShifts, fetchNote } from "./api"
import { joinShift, saveNote } from "./api"
import type { Shift } from "./api"
export default component App() {
  source all: Shift[][] := []
  source days: string[] := ["mon", "tue"]
  source ids: number[] := [1, 2]
  
  action reload() { try { let asks = days.map(d => fetchShifts(d)); let got = await Promise.all(asks); all := got } catch (e) { all := [] } }
  <button onClick={() => { reload() }}>{all.length}</button>
}
` } },
  { id: "Promise.all: bad-map-only", want: ["ASYNC_CALLBACK"], files: { "api.d.rx": D0, "main.rx": `import pure { fetchShifts, fetchNote } from "./api"
import { joinShift, saveNote } from "./api"
import type { Shift } from "./api"
export default component App() {
  source all: Shift[][] := []
  source days: string[] := ["mon", "tue"]
  source ids: number[] := [1, 2]
  
  action reload() { try { let got = await days.map(d => fetchShifts(d)); all := got } catch (e) { all := [] } }
  <button onClick={() => { reload() }}>{all.length}</button>
}
` } },
  { id: "Promise.all: bad-not-ask", want: ["UNBOUND"], files: { "api.d.rx": D0, "main.rx": `import pure { fetchShifts, fetchNote } from "./api"
import { joinShift, saveNote } from "./api"
import type { Shift } from "./api"
export default component App() {
  source all: Shift[][] := []
  source days: string[] := ["mon", "tue"]
  source ids: number[] := [1, 2]
  
  action reload() { try { let got = await Promise.all(days.map(d => d)); all := [] } catch (e) { all := [] } }
  <button onClick={() => { reload() }}>{all.length}</button>
}
` } },
  { id: "Promise.all: caught-rejecting-actions", want: [], files: { "api.d.rx": D0, "main.rx": `import pure { fetchShifts, fetchNote } from "./api"
import { joinShift, saveNote } from "./api"
import type { Shift } from "./api"
error Busy()
export default component App() {
  source ids: number[] := [1, 2]
  source why := ""
  action one(id: number) rejects(Busy) { if (id > 1) { throw Busy() } await saveNote(id, "x") catch => null }
  action both() { try { await Promise.all(ids.map(id => one(id))) } catch (e: Busy) { why := "busy" } }
  <button onClick={() => { both() }}>{why}</button>
}
` } },
  { id: "Promise.all: bad-shadow", want: ["ASYNC_CALLBACK","NOT_EXPORTED"], files: { "api.d.rx": D0, "main.rx": `import pure { fetchShifts, fetchNote } from "./api"
import { joinShift, saveNote } from "./api"
import type { Shift } from "./api"
import { Promise } from "./api"
export default component App() {
  source all: Shift[][] := []
  source days: string[] := ["mon", "tue"]
  source ids: number[] := [1, 2]
  
  action reload() { try { let got = await Promise.all(days.map(d => fetchShifts(d))); all := [] } catch (e) { all := [] } }
  <button onClick={() => { reload() }}>{all.length}</button>
}
` } },
  { id: "Promise.all: bad-some-inside", want: ["ASYNC_CALLBACK"], files: { "api.d.rx": D0, "main.rx": `import pure { fetchShifts, fetchNote } from "./api"
import { joinShift, saveNote } from "./api"
import type { Shift } from "./api"
export default component App() {
  source all: Shift[][] := []
  source days: string[] := ["mon", "tue"]
  source ids: number[] := [1, 2]
  
  action reload() { try { let got = await Promise.all(ids.map(id => ids.filter(i => fetchNote(i)))); all := [] } catch (e) { all := [] } }
  <button onClick={() => { reload() }}>{all.length}</button>
}
` } },
  { id: "Promise.all: bad-spread", want: ["ASYNC_CALLBACK","UNBOUND"], files: { "api.d.rx": D0, "main.rx": `import pure { fetchShifts, fetchNote } from "./api"
import { joinShift, saveNote } from "./api"
import type { Shift } from "./api"
export default component App() {
  source all: Shift[][] := []
  source days: string[] := ["mon", "tue"]
  source ids: number[] := [1, 2]
  
  action reload() { try { let got = await Promise.all([...days.map(d => fetchShifts(d))]); all := got } catch (e) { all := [] } }
  <button onClick={() => { reload() }}>{all.length}</button>
}
` } },
  { id: "Promise.all: bad-typed-class", want: ["UNCAUGHT_ACTION_FAILURE"], files: { "api.d.rx": D0, "main.rx": `import pure { fetchShifts, fetchNote } from "./api"
import { joinShift, saveNote } from "./api"
import type { Shift } from "./api"
error Busy()
error Other()
export default component App() {
  source ids: number[] := [1, 2]
  source why := ""
  action one(id: number) rejects(Busy) { if (id > 1) { throw Busy() } await saveNote(id, "x") catch => null }
  action both() { try { await Promise.all(ids.map(id => one(id))) } catch (e: Other) { why := "other" } }
  <button onClick={() => { both() }}>{why}</button>
}
` } },
  { id: "Promise.all: bad-uncaught", want: ["UNCAUGHT_ACTION_FAILURE"], files: { "api.d.rx": D0, "main.rx": `import pure { fetchShifts, fetchNote } from "./api"
import { joinShift, saveNote } from "./api"
import type { Shift } from "./api"
export default component App() {
  source all: Shift[][] := []
  source days: string[] := ["mon", "tue"]
  source ids: number[] := [1, 2]
  action other() { let got = await Promise.all(days.map(d => fetchShifts(d))); all := got }
  action reload() { try { all := [] } catch (e) { all := [] } }
  <button onClick={() => { reload() }}>{all.length}</button>
}
` } },
  { id: "Promise.all: bad-write-after-await", want: ["PARSE"], files: { "api.d.rx": D0, "main.rx": `import pure { fetchShifts, fetchNote } from "./api"
import { joinShift, saveNote } from "./api"
import type { Shift } from "./api"
export default component App() {
  source all: Shift[][] := []
  source days: string[] := ["mon", "tue"]
  source ids: number[] := [1, 2]
  
  action reload() { try { let got = await Promise.all(days.map(async d => { let s = await fetchShifts(d); all := [s]; return s })) } catch (e) { all := [] } }
  <button onClick={() => { reload() }}>{all.length}</button>
}
` } },
  { id: "Promise.all: ok-action-bare", want: [], files: { "api.d.rx": D0, "main.rx": `import pure { fetchShifts, fetchNote } from "./api"
import { joinShift, saveNote } from "./api"
import type { Shift } from "./api"
export default component App() {
  source all: Shift[][] := []
  source days: string[] := ["mon", "tue"]
  source ids: number[] := [1, 2]
  
  action reload() { try { let got = await Promise.all(days.map(fetchShifts)); all := got } catch (e) { all := [] } }
  <button onClick={() => { reload() }}>{all.length}</button>
}
` } },
  { id: "Promise.all: ok-action-days", want: [], files: { "api.d.rx": D0, "main.rx": `import pure { fetchShifts, fetchNote } from "./api"
import { joinShift, saveNote } from "./api"
import type { Shift } from "./api"
export default component App() {
  source all: Shift[][] := []
  source days: string[] := ["mon", "tue"]
  source ids: number[] := [1, 2]
  
  action reload() { try { let got = await Promise.all(days.map(d => fetchShifts(d))); all := got } catch (e) { all := [] } }
  <button onClick={() => { reload() }}>{all.length}</button>
}
` } },
  { id: "Promise.all: ok-action-literal", want: [], files: { "api.d.rx": D0, "main.rx": `import pure { fetchShifts, fetchNote } from "./api"
import { joinShift, saveNote } from "./api"
import type { Shift } from "./api"
export default component App() {
  source all: Shift[][] := []
  source days: string[] := ["mon", "tue"]
  source ids: number[] := [1, 2]
  
  action reload() { try { let [a, b] = await Promise.all([fetchShifts("mon"), fetchShifts("tue")]); all := [a, b] } catch (e) { all := [] } }
  <button onClick={() => { reload() }}>{all.length}</button>
}
` } },
  { id: "Promise.all: ok-action-map", want: [], files: { "api.d.rx": D0, "main.rx": `import pure { fetchShifts, fetchNote } from "./api"
import { joinShift, saveNote } from "./api"
import type { Shift } from "./api"
export default component App() {
  source all: Shift[][] := []
  source days: string[] := ["mon", "tue"]
  source ids: number[] := [1, 2]
  
  action reload() { try { let got = await Promise.all(["mon", "tue"].map(d => fetchShifts(d))); all := got } catch (e) { all := [] } }
  <button onClick={() => { reload() }}>{all.length}</button>
}
` } },
  { id: "Promise.all: ok-action-then-return", want: [], files: { "api.d.rx": D0, "main.rx": `import pure { fetchShifts, fetchNote } from "./api"
import { joinShift, saveNote } from "./api"
import type { Shift } from "./api"
export default component App() {
  source all: Shift[][] := []
  source days: string[] := ["mon", "tue"]
  source ids: number[] := [1, 2]
  
  action reload() { try { let got = await Promise.all(days.filter(d => d !== "sun").map(d => fetchShifts(d))); all := got.map(g => g.slice(0, 1)) } catch (e) { all := [] } }
  <button onClick={() => { reload() }}>{all.length}</button>
}
` } },
  { id: "Promise.all: ok-action-writers", want: [], files: { "api.d.rx": D0, "main.rx": `import pure { fetchShifts, fetchNote } from "./api"
import { joinShift, saveNote } from "./api"
import type { Shift } from "./api"
export default component App() {
  source all: Shift[][] := []
  source days: string[] := ["mon", "tue"]
  source ids: number[] := [1, 2]
  
  action reload() { try { await Promise.all(ids.map(id => joinShift(id))); all := [] } catch (e) { all := [] } }
  <button onClick={() => { reload() }}>{all.length}</button>
}
` } },
  { id: "Promise.all: ok-eq-index", want: [], files: { "api.d.rx": D0, "main.rx": `import pure { fetchShifts, fetchNote } from "./api"
import { joinShift, saveNote } from "./api"
import type { Shift } from "./api"
export default component App() {
  source days: string[] := ["mon", "tue"]
  source ids: number[] := [1, 2]
  source n := 0
  got = await Promise.all(days.map((d, i) => fetchShifts(\`\${i}\${d}\`))) catch => []
  <p>{got.length}</p>
  <button onClick={() => { days := d => [...d, "wed"]; n := v => v + 1; ids := i => [...i, 3] }}>more</button>
}
` } },
  { id: "Promise.all: ok-eq-literal", want: [], files: { "api.d.rx": D0, "main.rx": `import pure { fetchShifts, fetchNote } from "./api"
import { joinShift, saveNote } from "./api"
import type { Shift } from "./api"
export default component App() {
  source days: string[] := ["mon", "tue"]
  source ids: number[] := [1, 2]
  source n := 0
  got = await Promise.all([fetchShifts(days[0]), fetchShifts("tue")]) catch => []
  <p>{got.length}</p>
  <button onClick={() => { days := d => [...d, "wed"]; n := v => v + 1; ids := i => [...i, 3] }}>more</button>
}
` } },
  { id: "Promise.all: ok-eq", want: [], files: { "api.d.rx": D0, "main.rx": `import pure { fetchShifts, fetchNote } from "./api"
import { joinShift, saveNote } from "./api"
import type { Shift } from "./api"
export default component App() {
  source days: string[] := ["mon", "tue"]
  source ids: number[] := [1, 2]
  source n := 0
  got = await Promise.all(days.map(d => fetchShifts(d))) catch => []
  <p>{got.length}</p>
  <button onClick={() => { days := d => [...d, "wed"]; n := v => v + 1; ids := i => [...i, 3] }}>more</button>
}
` } },
  { id: "Promise.all: ok-fn", want: [], files: { "api.d.rx": D0, "main.rx": `import pure { fetchShifts, fetchNote } from "./api"
import { joinShift, saveNote } from "./api"
import type { Shift } from "./api"
fn readAll(days: string[]): Promise<Shift[][]> => await Promise.all(days.map(d => fetchShifts(d)))
export default component App() {
  got = await readAll(["mon", "tue"]) catch => []
  <p>{got.length}</p>
}
` } },
  { id: "what a catch follows: bad-dead-after-return", want: ["STALE_OWN_READ","UNBOUND"], files: { "api.d.rx": D2, "main.rx": `import { saveNote } from "./api"
export default component App() {
  source done := 0
  source why := ""
  source stored := ""
  shown = stored.toUpperCase()
  action save(ask: number) {
    try {
      await saveNote(ask, "x")
      done := ask
      if (ask > 3) { throw Error("no") }
      return
      why := ""
    } catch (e) { if (ask == done) { return } why := e.message }
  }
  <button onClick={() => { save(1) }}>{done} {why} {stored} {shown}</button>
}
` } },
  { id: "what a catch follows: bad-in-finally", want: ["STALE_OWN_READ"], files: { "api.d.rx": D2, "main.rx": `import { saveNote } from "./api"
export default component App() {
  source done := 0
  source why := ""
  source stored := ""
  shown = stored.toUpperCase()
  action save(ask: number) {
    try {
      await saveNote(ask, "x")
      done := ask
    } catch (e) { why := e.message } finally { if (ask == done) { stored := "x" } }
  }
  <button onClick={() => { save(1) }}>{done} {why} {stored} {shown}</button>
}
` } },
  { id: "what a catch follows: bad-in-handler-itself", want: ["STALE_OWN_READ"], files: { "api.d.rx": D2, "main.rx": `import { saveNote } from "./api"
export default component App() {
  source done := 0
  source why := ""
  source stored := ""
  shown = stored.toUpperCase()
  action save(ask: number) {
    try {
      await saveNote(ask, "x")
    } catch (e) { done := ask; if (ask == done) { return } why := e.message }
  }
  <button onClick={() => { save(1) }}>{done} {why} {stored} {shown}</button>
}
` } },
  { id: "what a catch follows: bad-nested", want: ["STALE_OWN_READ"], files: { "api.d.rx": D2, "main.rx": `import { saveNote } from "./api"
export default component App() {
  source done := 0
  source why := ""
  source stored := ""
  shown = stored.toUpperCase()
  action save(ask: number) {
    try {
      try { await saveNote(ask, "x"); done := ask } finally { stored := stored.trim() }
    } catch (e) { if (ask == done) { return } why := e.message }
  }
  <button onClick={() => { save(1) }}>{done} {why} {stored} {shown}</button>
}
` } },
  { id: "what a catch follows: bad-then-call", want: ["STALE_OWN_READ"], files: { "api.d.rx": D2, "main.rx": `import { saveNote } from "./api"
export default component App() {
  source done := 0
  source why := ""
  source stored := ""
  shown = stored.toUpperCase()
  action save(ask: number) {
    try {
      let r = await saveNote(ask, "x")
      done := ask
      await saveNote(2, "y")
    } catch (e) { if (ask == done) { return } why := e.message }
  }
  <button onClick={() => { save(1) }}>{done} {why} {stored} {shown}</button>
}
` } },
  { id: "what a catch follows: bad-then-compute", want: ["STALE_OWN_READ"], files: { "api.d.rx": D2, "main.rx": `import { saveNote } from "./api"
export default component App() {
  source done := 0
  source why := ""
  source stored := ""
  shown = stored.toUpperCase()
  action save(ask: number) {
    try {
      await saveNote(ask, "x")
      done := ask
      stored := stored.toUpperCase()
    } catch (e) { if (ask == done) { return } why := e.message }
  }
  <button onClick={() => { save(1) }}>{done} {why} {stored} {shown}</button>
}
` } },
  { id: "what a catch follows: bad-then-equation", want: ["STALE_OWN_READ"], files: { "api.d.rx": D2, "main.rx": `import { saveNote } from "./api"
export default component App() {
  source done := 0
  source why := ""
  source stored := ""
  shown = stored.toUpperCase()
  action save(ask: number) {
    try {
      await saveNote(ask, "x")
      done := ask
      stored := shown
    } catch (e) { if (ask == done) { return } why := e.message }
  }
  <button onClick={() => { save(1) }}>{done} {why} {stored} {shown}</button>
}
` } },
  { id: "what a catch follows: bad-then-throw", want: ["STALE_OWN_READ","UNBOUND"], files: { "api.d.rx": D2, "main.rx": `import { saveNote } from "./api"
export default component App() {
  source done := 0
  source why := ""
  source stored := ""
  shown = stored.toUpperCase()
  action save(ask: number) {
    try {
      await saveNote(ask, "x")
      done := ask
      throw Error("no")
    } catch (e) { if (ask == done) { return } why := e.message }
  }
  <button onClick={() => { save(1) }}>{done} {why} {stored} {shown}</button>
}
` } },
  { id: "what a catch follows: ok-early-return", want: [], files: { "api.d.rx": D2, "main.rx": `import { saveNote } from "./api"
export default component App() {
  source done := 0
  source why := ""
  source stored := ""
  shown = stored.toUpperCase()
  action save(ask: number) {
    try {
      let r = await saveNote(ask, "x")
      if (r.text == "") { return }
      done := ask
    } catch (e) { if (ask == done) { return } why := e.message }
  }
  <button onClick={() => { save(1) }}>{done} {why} {stored} {shown}</button>
}
` } },
  { id: "what a catch follows: ok-last-local", want: [], files: { "api.d.rx": D2, "main.rx": `import { saveNote } from "./api"
export default component App() {
  source done := 0
  source why := ""
  source stored := ""
  shown = stored.toUpperCase()
  action save(ask: number) {
    try {
      let r = await saveNote(ask, "x")
      let n = r.text.length
      done := n
    } catch (e) { if (ask == done) { return } why := e.message }
  }
  <button onClick={() => { save(1) }}>{done} {why} {stored} {shown}</button>
}
` } },
  { id: "what a catch follows: ok-last-write", want: [], files: { "api.d.rx": D2, "main.rx": `import { saveNote } from "./api"
export default component App() {
  source done := 0
  source why := ""
  source stored := ""
  shown = stored.toUpperCase()
  action save(ask: number) {
    try {
      let r = await saveNote(ask, "x")
      why := null ?? ""
      stored := r.text
      why := ""
      done := ask
    } catch (e) { if (ask == done) { return } why := e.message }
  }
  <button onClick={() => { save(1) }}>{done} {why} {stored} {shown}</button>
}
` } },
  { id: "a helper that catches: bad-alt", want: ["UNCAUGHT_ACTION_FAILURE","UNHANDLED_FAILURE"], files: { "api.d.rx": D7, "lib.rx": D8, "main.rx": `import pure { plain, ask, Offline, Gone } from "./api"
error Bad()
fn load(n: string) => await plain(n) catch => plain("z")
export default component App() {
  source x := "a"
  source xs := ["a", "b"]
  source got := ""
  y = await load(x)
  z = await Promise.all(xs.map(x => load(x)))
  action go() { let r = await load(x); got := str(r) }
  action all() { let r = await Promise.all(xs.map(x => load(x))); got := str(r) }
  action pair() { let r = await Promise.all([load(x), load(x)]); got := str(r) }
  <p>{str(y)}</p><p>{str(z)}</p>
  <button onClick={() => { go(); all(); pair() }}>{got}</button>
}
` } },
  { id: "a helper that catches: bad-arg", want: ["UNCAUGHT_ACTION_FAILURE","UNHANDLED_FAILURE"], files: { "api.d.rx": D7, "lib.rx": D8, "main.rx": `import pure { plain, ask, Offline, Gone } from "./api"
error Bad()
fn must(n: string): string => n == "" ? throw Bad() : n
fn load(n: string) => await plain(must(n)) catch (e: Offline) => 0
export default component App() {
  source x := "a"
  source xs := ["a", "b"]
  source got := ""
  y = await load(x)
  z = await Promise.all(xs.map(x => load(x)))
  action go() { let r = await load(x); got := str(r) }
  action all() { let r = await Promise.all(xs.map(x => load(x))); got := str(r) }
  action pair() { let r = await Promise.all([load(x), load(x)]); got := str(r) }
  <p>{str(y)}</p><p>{str(z)}</p>
  <button onClick={() => { go(); all(); pair() }}>{got}</button>
}
` } },
  { id: "a helper that catches: bad-arm", want: ["UNCAUGHT_ACTION_FAILURE","UNHANDLED_FAILURE"], files: { "api.d.rx": D7, "lib.rx": D8, "main.rx": `import pure { plain, ask, Offline, Gone } from "./api"
error Bad()
fn load(n: string) => n == "" ? plain(n) : (await plain(n) catch => 0)
export default component App() {
  source x := "a"
  source xs := ["a", "b"]
  source got := ""
  y = await load(x)
  z = await Promise.all(xs.map(x => load(x)))
  action go() { let r = await load(x); got := str(r) }
  action all() { let r = await Promise.all(xs.map(x => load(x))); got := str(r) }
  action pair() { let r = await Promise.all([load(x), load(x)]); got := str(r) }
  <p>{str(y)}</p><p>{str(z)}</p>
  <button onClick={() => { go(); all(); pair() }}>{got}</button>
}
` } },
  { id: "a helper that catches: bad-await", want: ["UNCAUGHT_ACTION_FAILURE","UNHANDLED_FAILURE"], files: { "api.d.rx": D7, "lib.rx": D8, "main.rx": `import pure { plain, ask, Offline, Gone } from "./api"
error Bad()
fn load(n: string) => await plain(n)
export default component App() {
  source x := "a"
  source xs := ["a", "b"]
  source got := ""
  y = await load(x)
  z = await Promise.all(xs.map(x => load(x)))
  action go() { let r = await load(x); got := str(r) }
  action all() { let r = await Promise.all(xs.map(x => load(x))); got := str(r) }
  action pair() { let r = await Promise.all([load(x), load(x)]); got := str(r) }
  <p>{str(y)}</p><p>{str(z)}</p>
  <button onClick={() => { go(); all(); pair() }}>{got}</button>
}
` } },
  { id: "a helper that catches: bad-import", want: ["UNCAUGHT_ACTION_FAILURE","UNHANDLED_FAILURE"], files: { "api.d.rx": D7, "lib.rx": D8, "main.rx": `import { typed as load } from "./lib.rx"
error Bad()

export default component App() {
  source x := "a"
  source xs := ["a", "b"]
  source got := ""
  y = await load(x)
  z = await Promise.all(xs.map(x => load(x)))
  action go() { let r = await load(x); got := str(r) }
  action all() { let r = await Promise.all(xs.map(x => load(x))); got := str(r) }
  action pair() { let r = await Promise.all([load(x), load(x)]); got := str(r) }
  <p>{str(y)}</p><p>{str(z)}</p>
  <button onClick={() => { go(); all(); pair() }}>{got}</button>
}
` } },
  { id: "a helper that catches: bad-plain", want: ["UNCAUGHT_ACTION_FAILURE","UNHANDLED_FAILURE"], files: { "api.d.rx": D7, "lib.rx": D8, "main.rx": `import pure { plain, ask, Offline, Gone } from "./api"
error Bad()
fn load(n: string) => plain(n)
export default component App() {
  source x := "a"
  source xs := ["a", "b"]
  source got := ""
  y = await load(x)
  z = await Promise.all(xs.map(x => load(x)))
  action go() { let r = await load(x); got := str(r) }
  action all() { let r = await Promise.all(xs.map(x => load(x))); got := str(r) }
  action pair() { let r = await Promise.all([load(x), load(x)]); got := str(r) }
  <p>{str(y)}</p><p>{str(z)}</p>
  <button onClick={() => { go(); all(); pair() }}>{got}</button>
}
` } },
  { id: "a helper that catches: bad-rethrow", want: ["UNCAUGHT_ACTION_FAILURE","UNHANDLED_FAILURE"], files: { "api.d.rx": D7, "lib.rx": D8, "main.rx": `import pure { plain, ask, Offline, Gone } from "./api"
error Bad()
fn load(n: string) => await plain(n) catch (e) => throw e
export default component App() {
  source x := "a"
  source xs := ["a", "b"]
  source got := ""
  y = await load(x)
  z = await Promise.all(xs.map(x => load(x)))
  action go() { let r = await load(x); got := str(r) }
  action all() { let r = await Promise.all(xs.map(x => load(x))); got := str(r) }
  action pair() { let r = await Promise.all([load(x), load(x)]); got := str(r) }
  <p>{str(y)}</p><p>{str(z)}</p>
  <button onClick={() => { go(); all(); pair() }}>{got}</button>
}
` } },
  { id: "a helper that catches: bad-self", want: ["UNCAUGHT_ACTION_FAILURE","UNHANDLED_FAILURE"], files: { "api.d.rx": D7, "lib.rx": D8, "main.rx": `import pure { plain, ask, Offline, Gone } from "./api"
error Bad()
fn load(n: string) => await load(n) catch (e: Offline) => 0
export default component App() {
  source x := "a"
  source xs := ["a", "b"]
  source got := ""
  y = await load(x)
  z = await Promise.all(xs.map(x => load(x)))
  action go() { let r = await load(x); got := str(r) }
  action all() { let r = await Promise.all(xs.map(x => load(x))); got := str(r) }
  action pair() { let r = await Promise.all([load(x), load(x)]); got := str(r) }
  <p>{str(y)}</p><p>{str(z)}</p>
  <button onClick={() => { go(); all(); pair() }}>{got}</button>
}
` } },
  { id: "a helper that catches: bad-throws", want: ["UNCAUGHT_ACTION_FAILURE","UNHANDLED_FAILURE"], files: { "api.d.rx": D7, "lib.rx": D8, "main.rx": `import pure { plain, ask, Offline, Gone } from "./api"
error Bad()
fn load(n: string) => await plain(n) catch => throw Bad()
export default component App() {
  source x := "a"
  source xs := ["a", "b"]
  source got := ""
  y = await load(x)
  z = await Promise.all(xs.map(x => load(x)))
  action go() { let r = await load(x); got := str(r) }
  action all() { let r = await Promise.all(xs.map(x => load(x))); got := str(r) }
  action pair() { let r = await Promise.all([load(x), load(x)]); got := str(r) }
  <p>{str(y)}</p><p>{str(z)}</p>
  <button onClick={() => { go(); all(); pair() }}>{got}</button>
}
` } },
  { id: "a helper that catches: bad-typed", want: ["UNCAUGHT_ACTION_FAILURE","UNHANDLED_FAILURE"], files: { "api.d.rx": D7, "lib.rx": D8, "main.rx": `import pure { plain, ask, Offline, Gone } from "./api"
error Bad()
fn load(n: string) => await ask(n) catch (e: Offline) => 0
export default component App() {
  source x := "a"
  source xs := ["a", "b"]
  source got := ""
  y = await load(x)
  z = await Promise.all(xs.map(x => load(x)))
  action go() { let r = await load(x); got := str(r) }
  action all() { let r = await Promise.all(xs.map(x => load(x))); got := str(r) }
  action pair() { let r = await Promise.all([load(x), load(x)]); got := str(r) }
  <p>{str(y)}</p><p>{str(z)}</p>
  <button onClick={() => { go(); all(); pair() }}>{got}</button>
}
` } },
  { id: "a helper that catches: ok-both", want: [], files: { "api.d.rx": D7, "lib.rx": D8, "main.rx": `import pure { plain, ask, Offline, Gone } from "./api"
error Bad()
fn load(n: string) => await ask(n) catch (e: Offline | Gone) => 0
export default component App() {
  source x := "a"
  source xs := ["a", "b"]
  source got := ""
  y = await load(x)
  z = await Promise.all(xs.map(x => load(x)))
  action go() { let r = await load(x); got := str(r) }
  action all() { let r = await Promise.all(xs.map(x => load(x))); got := str(r) }
  action pair() { let r = await Promise.all([load(x), load(x)]); got := str(r) }
  <p>{str(y)}</p><p>{str(z)}</p>
  <button onClick={() => { go(); all(); pair() }}>{got}</button>
}
` } },
  { id: "a helper that catches: ok-catch", want: [], files: { "api.d.rx": D7, "lib.rx": D8, "main.rx": `import pure { plain, ask, Offline, Gone } from "./api"
error Bad()
fn load(n: string) => await plain(n) catch => 0
export default component App() {
  source x := "a"
  source xs := ["a", "b"]
  source got := ""
  y = await load(x)
  z = await Promise.all(xs.map(x => load(x)))
  action go() { let r = await load(x); got := str(r) }
  action all() { let r = await Promise.all(xs.map(x => load(x))); got := str(r) }
  action pair() { let r = await Promise.all([load(x), load(x)]); got := str(r) }
  <p>{str(y)}</p><p>{str(z)}</p>
  <button onClick={() => { go(); all(); pair() }}>{got}</button>
}
` } },
  { id: "a helper that catches: ok-chain", want: [], files: { "api.d.rx": D7, "lib.rx": D8, "main.rx": `import pure { plain, ask, Offline, Gone } from "./api"
error Bad()
fn load(n: string) => await plain(n) catch => 0
fn outer(n: string) => load(n)
export default component App() {
  source x := "a"
  source xs := ["a", "b"]
  source got := ""
  y = await outer(x)
  z = await Promise.all(xs.map(x => outer(x)))
  action go() { let r = await outer(x); got := str(r) }
  action all() { let r = await Promise.all(xs.map(x => outer(x))); got := str(r) }
  action pair() { let r = await Promise.all([outer(x), outer(x)]); got := str(r) }
  <p>{str(y)}</p><p>{str(z)}</p>
  <button onClick={() => { go(); all(); pair() }}>{got}</button>
}
` } },
  { id: "a helper that catches: ok-import", want: [], files: { "api.d.rx": D7, "lib.rx": D8, "main.rx": `import { quiet as load } from "./lib.rx"
error Bad()

export default component App() {
  source x := "a"
  source xs := ["a", "b"]
  source got := ""
  y = await load(x)
  z = await Promise.all(xs.map(x => load(x)))
  action go() { let r = await load(x); got := str(r) }
  action all() { let r = await Promise.all(xs.map(x => load(x))); got := str(r) }
  action pair() { let r = await Promise.all([load(x), load(x)]); got := str(r) }
  <p>{str(y)}</p><p>{str(z)}</p>
  <button onClick={() => { go(); all(); pair() }}>{got}</button>
}
` } },
  { id: "a JS helper that waits for the list: bad-filter", want: ["ASYNC_CALLBACK"], files: { "api.d.rx": D9, "main.rx": `import pure { fetchCards, fetchCard, asked, settled } from "./api"
import { saveCard, all, board, count, anything, labelled } from "./api"

export default component App() {
  source ids: number[] := [1, 2]
  source names: string[] := ["todo", "done"]
  source got := ""
  action go() { try { let r = await all(ids.filter(id => fetchCard(id))); got := \`\${r.length}\` } catch (e) { got := e.message } }
  <button onClick={() => { go() }}>{got}</button>
}
` } },
  { id: "a JS helper that waits for the list: bad-inner", want: ["ASYNC_CALLBACK"], files: { "api.d.rx": D9, "main.rx": `import pure { fetchCards, fetchCard, asked, settled } from "./api"
import { saveCard, all, board, count, anything, labelled } from "./api"

export default component App() {
  source ids: number[] := [1, 2]
  source names: string[] := ["todo", "done"]
  source got := ""
  action go() { try { let r = await all(ids.map(id => ids.filter(i => fetchCard(i)))); got := \`\${r.length}\` } catch (e) { got := e.message } }
  <button onClick={() => { go() }}>{got}</button>
}
` } },
  { id: "a JS helper that waits for the list: bad-kept", want: ["ASYNC_CALLBACK"], files: { "api.d.rx": D9, "main.rx": `import pure { fetchCards, fetchCard, asked, settled } from "./api"
import { saveCard, all, board, count, anything, labelled } from "./api"

export default component App() {
  source ids: number[] := [1, 2]
  source names: string[] := ["todo", "done"]
  source got := ""
  action go() { try { let xs = ids.map(id => fetchCard(id)); let r = await all(xs); got := \`\${r.length}\` } catch (e) { got := e.message } }
  <button onClick={() => { go() }}>{got}</button>
}
` } },
  { id: "a JS helper that waits for the list: bad-local-fn", want: ["ASYNC_CALLBACK"], files: { "api.d.rx": D9, "main.rx": `import pure { fetchCards, fetchCard, asked, settled } from "./api"
import { saveCard, all, board, count, anything, labelled } from "./api"
fn mine(xs) => xs
export default component App() {
  source ids: number[] := [1, 2]
  source names: string[] := ["todo", "done"]
  source got := ""
  action go() { try { let r = await mine(ids.map(id => fetchCard(id))); got := \`\${r.length}\` } catch (e) { got := e.message } }
  <button onClick={() => { go() }}>{got}</button>
}
` } },
  { id: "a JS helper that waits for the list: bad-no-await", want: ["ASYNC_CALLBACK"], files: { "api.d.rx": D9, "main.rx": `import pure { fetchCard, asked } from "./api"
import { saveCard } from "./api"
fn load(id: number) => await fetchCard(id) catch => null
export default component App() {
  source ids: number[] := [1, 2]
  cards = asked(ids.map(id => fetchCard(id)))
  <p>{str(cards)}</p>
}
` } },
  { id: "a JS helper that waits for the list: bad-not-awaited", want: ["ASYNC_CALLBACK"], files: { "api.d.rx": D9, "main.rx": `import pure { fetchCards, fetchCard, asked, settled } from "./api"
import { saveCard, all, board, count, anything, labelled } from "./api"

export default component App() {
  source ids: number[] := [1, 2]
  source names: string[] := ["todo", "done"]
  source got := ""
  action go() { try { let r = all(names.map(n => fetchCards(n))); got := "x" } catch (e) { got := e.message } }
  <button onClick={() => { go() }}>{got}</button>
}
` } },
  { id: "a JS helper that waits for the list: bad-not-promises", want: ["ASYNC_CALLBACK"], files: { "api.d.rx": D9, "main.rx": `import pure { fetchCards, fetchCard, asked, settled } from "./api"
import { saveCard, all, board, count, anything, labelled } from "./api"

export default component App() {
  source ids: number[] := [1, 2]
  source names: string[] := ["todo", "done"]
  source got := ""
  action go() { try { let r = await count(names.map(n => fetchCards(n))); got := \`\${r}\` } catch (e) { got := e.message } }
  <button onClick={() => { go() }}>{got}</button>
}
` } },
  { id: "a JS helper that waits for the list: caught-rejecting", want: [], files: { "api.d.rx": D9, "main.rx": `import pure { fetchCards, fetchCard, asked, settled } from "./api"
import { saveCard, all, board, count, anything, labelled } from "./api"
action one(id: number) rejects(Error) { await saveCard(id) }
export default component App() {
  source ids: number[] := [1, 2]
  source names: string[] := ["todo", "done"]
  source got := ""
  action go() { try { await all(ids.map(id => one(id))) } catch (e) { got := e.message } }
  <button onClick={() => { go() }}>{got}</button>
}
` } },
  { id: "a JS helper that waits for the list: bad-spread", want: ["ASYNC_CALLBACK","INVALID_ARGUMENT_SPREAD"], files: { "api.d.rx": D9, "main.rx": `import pure { fetchCards, fetchCard, asked, settled } from "./api"
import { saveCard, all, board, count, anything, labelled } from "./api"

export default component App() {
  source ids: number[] := [1, 2]
  source names: string[] := ["todo", "done"]
  source got := ""
  action go() { try { let xs = ["a"]; let r = await labelled(...xs, ids.map(id => fetchCard(id))); got := \`\${r.length}\` } catch (e) { got := e.message } }
  <button onClick={() => { go() }}>{got}</button>
}
` } },
  { id: "a JS helper that waits for the list: bad-uncaught", want: ["UNHANDLED_FAILURE"], files: { "api.d.rx": D9, "main.rx": `import pure { fetchCard, asked } from "./api"
import { saveCard } from "./api"
fn load(id: number) => await fetchCard(id) catch => null
export default component App() {
  source ids: number[] := [1, 2]
  cards = await asked(ids.map(id => fetchCard(id)))
  <p>{str(cards)}</p>
}
` } },
  { id: "a JS helper that waits for the list: bad-unknown", want: ["ASYNC_CALLBACK"], files: { "api.d.rx": D9, "main.rx": `import pure { fetchCards, fetchCard, asked, settled } from "./api"
import { saveCard, all, board, count, anything, labelled } from "./api"

export default component App() {
  source ids: number[] := [1, 2]
  source names: string[] := ["todo", "done"]
  source got := ""
  action go() { try { let r = await anything(names.map(n => fetchCards(n))); got := \`\${r}\` } catch (e) { got := e.message } }
  <button onClick={() => { go() }}>{got}</button>
}
` } },
  { id: "a JS helper that waits for the list: bad-writer", want: ["IO_IN_REACTIVE"], files: { "api.d.rx": D9, "main.rx": `import pure { fetchCard, asked } from "./api"
import { saveCard } from "./api"
fn load(id: number) => await fetchCard(id) catch => null
export default component App() {
  source ids: number[] := [1, 2]
  cards = await asked(ids.map(id => saveCard(id))) catch => []
  <p>{str(cards)}</p>
}
` } },
  { id: "a JS helper that waits for the list: ok-equation", want: [], files: { "api.d.rx": D9, "main.rx": `import pure { fetchCard, asked } from "./api"
import { saveCard } from "./api"
fn load(id: number) => await fetchCard(id) catch => null
export default component App() {
  source ids: number[] := [1, 2]
  cards = await asked(ids.map(id => fetchCard(id))) catch => []
  <p>{str(cards)}</p>
}
` } },
  { id: "a JS helper that waits for the list: ok-later-fn", want: [], files: { "api.d.rx": D9, "main.rx": `import pure { fetchCard, asked } from "./api"
import { saveCard } from "./api"
fn load(id: number) => await fetchCard(id) catch => null
export default component App() {
  source ids: number[] := [1, 2]
  cards = await asked(ids.map(id => load(id))) catch => []
  <p>{str(cards)}</p>
}
` } },
  { id: "a JS helper that waits for the list: ok-one", want: [], files: { "api.d.rx": D9, "main.rx": `import pure { fetchCards, fetchCard, asked, settled } from "./api"
import { saveCard, all, board, count, anything, labelled } from "./api"

export default component App() {
  source ids: number[] := [1, 2]
  source names: string[] := ["todo", "done"]
  source got := ""
  action go() { try { let r = await all(names.map(n => fetchCards(n))); got := \`\${r.length}\` } catch (e) { got := e.message } }
  <button onClick={() => { go() }}>{got}</button>
}
` } },
  { id: "a JS helper that waits for the list: ok-second", want: [], files: { "api.d.rx": D9, "main.rx": `import pure { fetchCards, fetchCard, asked, settled } from "./api"
import { saveCard, all, board, count, anything, labelled } from "./api"

export default component App() {
  source ids: number[] := [1, 2]
  source names: string[] := ["todo", "done"]
  source got := ""
  action go() { try { let r = await labelled("x", ids.map(id => fetchCard(id))); got := \`\${r.length}\` } catch (e) { got := e.message } }
  <button onClick={() => { go() }}>{got}</button>
}
` } },
  { id: "a JS helper that waits for the list: ok-settled", want: [], files: { "api.d.rx": D9, "main.rx": `import pure { fetchCards, fetchCard, asked, settled } from "./api"
import { saveCard, all, board, count, anything, labelled } from "./api"

export default component App() {
  source ids: number[] := [1, 2]
  source names: string[] := ["todo", "done"]
  source got := ""
  action go() { try { let r = await settled(ids.map(id => fetchCard(id))); got := r.map(x => x.error).join() } catch (e) { got := e.message } }
  <button onClick={() => { go() }}>{got}</button>
}
` } },
  { id: "a JS helper that waits for the list: ok-two", want: [], files: { "api.d.rx": D9, "main.rx": `import pure { fetchCards, fetchCard, asked, settled } from "./api"
import { saveCard, all, board, count, anything, labelled } from "./api"

export default component App() {
  source ids: number[] := [1, 2]
  source names: string[] := ["todo", "done"]
  source got := ""
  action go() { try { let r = await board(names.map(n => fetchCards(n)), ids.map(id => fetchCard(id))); got := \`\${r.cards.length}\` } catch (e) { got := e.message } }
  <button onClick={() => { go() }}>{got}</button>
}
` } },
  { id: "a JS helper that waits for the list: ok-writers", want: [], files: { "api.d.rx": D9, "main.rx": `import pure { fetchCards, fetchCard, asked, settled } from "./api"
import { saveCard, all, board, count, anything, labelled } from "./api"

export default component App() {
  source ids: number[] := [1, 2]
  source names: string[] := ["todo", "done"]
  source got := ""
  action go() { try { await all(ids.map(id => saveCard(id))) } catch (e) { got := e.message } }
  <button onClick={() => { go() }}>{got}</button>
}
` } },
  { id: "guarded prop: a-child-action-reads-guarded-prop", want: ["UNCAUGHT_ACTION_FAILURE"], files: { "api.d.rx": D3, "main.rx": `import pure { fetchInvoice } from "./api"
import { saveInvoice } from "./api"
import type { Invoice } from "./api"

component Editor(props: { invoice: Invoice }) {
  source saving := false
  source failure: string | null := null
  action save() {
    let sent = { customer: props.invoice.customer, lines: [] }
    try {
      onFlush(() => { saving := true })
      await saveInvoice(sent)
      onFlush(() => { saving := false })
    } catch (e) {
      onFlush(() => { saving := false; failure := e.message })
    }
  }
  <button disabled={saving} onClick={() => { save() }}>Save {props.invoice.customer}</button>
  {if failure != null { <p role="alert">{failure}</p> }}
}

export default component App() {
  invoice = await fetchInvoice()
  {loading fallback { <p>loading</p> } {
    {errored fallback(e) { <p role="alert">{e.message}</p> } {
      <Editor invoice={invoice} />
    }}
  }}
}
` } },
  { id: "guarded prop: a2-action-parent-region-reads", want: ["UNCAUGHT_ACTION_FAILURE"], files: { "api.d.rx": D3, "main.rx": `import pure { fetchInvoice } from "./api"
import { saveInvoice } from "./api"
import type { Invoice } from "./api"

component Editor(props: { invoice: Invoice }) {
  source saving := false
  source failure: string | null := null
  action save() {
    let sent = { customer: props.invoice.customer, lines: [] }
    try {
      onFlush(() => { saving := true })
      await saveInvoice(sent)
      onFlush(() => { saving := false })
    } catch (e) {
      onFlush(() => { saving := false; failure := e.message })
    }
  }
  <button disabled={saving} onClick={() => { save() }}>Save {props.invoice.customer}</button>
  {if failure != null { <p role="alert">{failure}</p> }}
}

export default component App() {
  invoice = await fetchInvoice()
  {loading fallback { <p>loading</p> } {
    {errored fallback(e) { <p role="alert">{e.message}</p> } {
      <h1>{invoice.customer}</h1>
      <Editor invoice={invoice} />
    }}
  }}
}
` } },
  { id: "guarded prop: b-child-handler-reads-guarded-prop", want: [], files: { "api.d.rx": D3, "main.rx": `import pure { fetchInvoice } from "./api"
import { saveInvoice } from "./api"
import type { Invoice } from "./api"

component Editor(props: { invoice: Invoice }) {
  source saving := false
  source failure: string | null := null
  action save(sent: { customer: string; lines: { item: string; qty: number; cents: number }[] }) {
    try {
      onFlush(() => { saving := true })
      await saveInvoice(sent)
      onFlush(() => { saving := false })
    } catch (e) {
      onFlush(() => { saving := false; failure := e.message })
    }
  }
  <button disabled={saving} onClick={() => { save({ customer: props.invoice.customer, lines: [] }) }}>Save {props.invoice.customer}</button>
  {if failure != null { <p role="alert">{failure}</p> }}
}

export default component App() {
  invoice = await fetchInvoice()
  {loading fallback { <p>loading</p> } {
    {errored fallback(e) { <p role="alert">{e.message}</p> } {
      <Editor invoice={invoice} />
    }}
  }}
}
` } },
  { id: "guarded prop: b2-handler-parent-region-reads", want: [], files: { "api.d.rx": D3, "main.rx": `import pure { fetchInvoice } from "./api"
import { saveInvoice } from "./api"
import type { Invoice } from "./api"

component Editor(props: { invoice: Invoice }) {
  source saving := false
  source failure: string | null := null
  action save(sent: { customer: string; lines: { item: string; qty: number; cents: number }[] }) {
    try {
      onFlush(() => { saving := true })
      await saveInvoice(sent)
      onFlush(() => { saving := false })
    } catch (e) {
      onFlush(() => { saving := false; failure := e.message })
    }
  }
  <button disabled={saving} onClick={() => { save({ customer: props.invoice.customer, lines: [] }) }}>Save {props.invoice.customer}</button>
  {if failure != null { <p role="alert">{failure}</p> }}
}

export default component App() {
  invoice = await fetchInvoice()
  {loading fallback { <p>loading</p> } {
    {errored fallback(e) { <p role="alert">{e.message}</p> } {
      <h1>{invoice.customer}</h1>
      <Editor invoice={invoice} />
    }}
  }}
}
` } },
  { id: "guarded prop: c-read-inside-try", want: [], files: { "api.d.rx": D3, "main.rx": `import pure { fetchInvoice } from "./api"
import { saveInvoice } from "./api"
import type { Invoice } from "./api"

component Editor(props: { invoice: Invoice }) {
  source saving := false
  source failure: string | null := null
  action save() {
    try {
      let sent = { customer: props.invoice.customer, lines: [] }
      onFlush(() => { saving := true })
      await saveInvoice(sent)
      onFlush(() => { saving := false })
    } catch (e) {
      onFlush(() => { saving := false; failure := e.message })
    }
  }
  <button disabled={saving} onClick={() => { save() }}>Save {props.invoice.customer}</button>
  {if failure != null { <p role="alert">{failure}</p> }}
}

export default component App() {
  invoice = await fetchInvoice()
  {loading fallback { <p>loading</p> } {
    {errored fallback(e) { <p role="alert">{e.message}</p> } {
      <Editor invoice={invoice} />
    }}
  }}
}
` } },
  { id: "guarded prop: d-inline-no-child", want: ["UNCAUGHT_ACTION_FAILURE"], files: { "api.d.rx": D3, "main.rx": `import pure { fetchInvoice } from "./api"
import { saveInvoice } from "./api"

export default component App() {
  invoice = await fetchInvoice()
  source saving := false
  source failure: string | null := null
  {loading fallback { <p>loading</p> } {
    {errored fallback(e) { <p role="alert">{e.message}</p> } {
      action save() {
        let sent = { customer: invoice.customer, lines: [] }
        try {
          onFlush(() => { saving := true })
          await saveInvoice(sent)
          onFlush(() => { saving := false })
        } catch (e) {
          onFlush(() => { saving := false; failure := e.message })
        }
      }
      <button disabled={saving} onClick={() => { save() }}>Save {invoice.customer}</button>
    }}
  }}
  {if failure != null { <p role="alert">{failure}</p> }}
}
` } },
  { id: "guarded prop: e-one-component-handler", want: [], files: { "api.d.rx": D3, "main.rx": `import pure { fetchInvoice } from "./api"
import { saveInvoice } from "./api"

export default component App() {
  invoice = await fetchInvoice()
  source saving := false
  source failure: string | null := null
  action save(sent: { customer: string; lines: { item: string; qty: number; cents: number }[] }) {
    try {
      onFlush(() => { saving := true })
      await saveInvoice(sent)
      onFlush(() => { saving := false })
    } catch (e) {
      onFlush(() => { saving := false; failure := e.message })
    }
  }
  {loading fallback { <p>loading</p> } {
    {errored fallback(e) { <p role="alert">{e.message}</p> } {
      <button disabled={saving} onClick={() => { save({ customer: invoice.customer, lines: [] }) }}>Save {invoice.customer}</button>
    }}
  }}
  {if failure != null { <p role="alert">{failure}</p> }}
}
` } },
  { id: "guarded prop: e2-one-component-action", want: ["UNCAUGHT_ACTION_FAILURE"], files: { "api.d.rx": D3, "main.rx": `import pure { fetchInvoice } from "./api"
import { saveInvoice } from "./api"

export default component App() {
  invoice = await fetchInvoice()
  source saving := false
  source failure: string | null := null
  action save() {
    let sent = { customer: invoice.customer, lines: [] }
    try {
      onFlush(() => { saving := true })
      await saveInvoice(sent)
      onFlush(() => { saving := false })
    } catch (e) {
      onFlush(() => { saving := false; failure := e.message })
    }
  }
  {loading fallback { <p>loading</p> } {
    {errored fallback(e) { <p role="alert">{e.message}</p> } {
      <button disabled={saving} onClick={() => { save() }}>Save {invoice.customer}</button>
    }}
  }}
  {if failure != null { <p role="alert">{failure}</p> }}
}
` } },
  { id: "guarded prop: f-child-seeds-source-from-prop", want: [], files: { "api.d.rx": D3, "main.rx": `import pure { fetchInvoice } from "./api"
import { saveInvoice } from "./api"
import type { Invoice } from "./api"

component Editor(props: { invoice: Invoice }) {
  source customer: string := peek(props.invoice.customer)
  source failure: string | null := null
  action save() {
    let sent = { customer: customer, lines: [] }
    try { await saveInvoice(sent) } catch (e) { failure := e.message }
  }
  <button onClick={() => { save() }}>Save {customer}</button>
  {if failure != null { <p role="alert">{failure}</p> }}
}

export default component App() {
  invoice = await fetchInvoice()
  {loading fallback { <p>loading</p> } {
    {errored fallback(e) { <p role="alert">{e.message}</p> } {
      <Editor invoice={invoice} />
    }}
  }}
}
` } },
  { id: "guarded prop: f2-seeded-copy-read-inside-try", want: [], files: { "api.d.rx": D3, "main.rx": `import pure { fetchInvoice } from "./api"
import { saveInvoice } from "./api"
import type { Invoice } from "./api"

component Editor(props: { invoice: Invoice }) {
  source customer: string := peek(props.invoice.customer)
  source failure: string | null := null
  action save() {
    try { let sent = { customer: customer, lines: [] }; await saveInvoice(sent) } catch (e) { failure := e.message }
  }
  <button onClick={() => { save() }}>Save {customer}</button>
  {if failure != null { <p role="alert">{failure}</p> }}
}

export default component App() {
  invoice = await fetchInvoice()
  {loading fallback { <p>loading</p> } {
    {errored fallback(e) { <p role="alert">{e.message}</p> } {
      <Editor invoice={invoice} />
    }}
  }}
}
` } },
  { id: "guarded prop: f3-seeded-copy-no-await", want: [], files: { "api.d.rx": D3, "main.rx": `import pure { fetchInvoice } from "./api"
import type { Invoice } from "./api"

component Editor(props: { invoice: Invoice }) {
  source customer: string := peek(props.invoice.customer)
  source first: string := peek(props.invoice.customer)
  action revert() {
    if (customer === first) { return }
    customer := first
  }
  <input value={customer} onInput={e => { customer := e.currentTarget.value }} />
  <button onClick={() => { revert() }}>Revert</button>
}

export default component App() {
  invoice = await fetchInvoice()
  {loading fallback { <p>loading</p> } {
    {errored fallback(e) { <p role="alert">{e.message}</p> } {
      <Editor invoice={invoice} />
    }}
  }}
}
` } },
  { id: "guarded prop: u1-UNSAFE-child-with-no-region", want: ["UNHANDLED_FAILURE"], files: { "api.d.rx": D3, "main.rx": `import pure { fetchInvoice } from "./api"
import { saveInvoice } from "./api"
import type { Invoice } from "./api"

component Editor(props: { invoice: Invoice }) {
  source saving := false
  source failure: string | null := null
  action save() {
    let sent = { customer: props.invoice.customer, lines: [] }
    try {
      onFlush(() => { saving := true })
      await saveInvoice(sent)
      onFlush(() => { saving := false })
    } catch (e) {
      onFlush(() => { saving := false; failure := e.message })
    }
  }
  <button disabled={saving} onClick={() => { save() }}>Save {props.invoice.customer}</button>
}

export default component App() {
  invoice = await fetchInvoice()
  {loading fallback { <p>loading</p> } {
    <Editor invoice={invoice} />
  }}
}
` } },
  { id: "guarded prop: u2-UNSAFE-read-after-await", want: ["PROP_AFTER_AWAIT"], files: { "api.d.rx": D3, "main.rx": `import pure { fetchInvoice } from "./api"
import { saveInvoice } from "./api"
import type { Invoice } from "./api"

component Editor(props: { invoice: Invoice }) {
  source note := ""
  action save() {
    try {
      await saveInvoice({ customer: "x", lines: [] })
      note := props.invoice.customer
    } catch (e) {
      note := e.message
    }
  }
  <button onClick={() => { save() }}>Save {note}</button>
}

export default component App() {
  invoice = await fetchInvoice()
  {loading fallback { <p>loading</p> } {
    {errored fallback(e) { <p role="alert">{e.message}</p> } {
      <Editor invoice={invoice} />
    }}
  }}
}
` } },
  { id: "guarded prop: u3-UNSAFE-action-handed-out", want: ["REGION_ESCAPE","UNCAUGHT_ACTION_FAILURE"], files: { "api.d.rx": D3, "main.rx": `import pure { fetchInvoice } from "./api"
import type { Invoice } from "./api"

component Editor(props: { invoice: Invoice; lend: (run: () => void) => void }) {
  source name := ""
  action take() {
    name := props.invoice.customer
  }
  <button onClick={() => { props.lend(() => { take() }) }}>Lend {name}</button>
}

export default component App() {
  invoice = await fetchInvoice()
  source held: (() => void) | null := null
  <button onClick={() => { if (held != null) { held() } }}>Run outside the region</button>
  {loading fallback { <p>loading</p> } {
    {errored fallback(e) { <p role="alert">{e.message}</p> } {
      <Editor invoice={invoice} lend={run => { held := run }} />
    }}
  }}
}
` } },
  { id: "guarded prop: u4-UNSAFE-two-uses-one-unguarded", want: ["UNCAUGHT_ACTION_FAILURE"], files: { "api.d.rx": D3, "main.rx": `import pure { fetchInvoice } from "./api"
import type { Invoice } from "./api"

component Editor(props: { invoice: Invoice }) {
  source name := ""
  action take() {
    name := props.invoice.customer
  }
  <button onClick={() => { take() }}>Take {name}</button>
}

export default component App() {
  invoice = await fetchInvoice()
  {loading fallback { <p>loading</p> } {
    {errored fallback(e) { <p role="alert">{e.message}</p> } {
      <Editor invoice={invoice} />
    }}
    <Editor invoice={invoice} />
  }}
}
` } },
  { id: "guarded prop: u5-UNSAFE-unguarded-use-read-in-try", want: ["UNHANDLED_FAILURE"], files: { "api.d.rx": D3, "main.rx": `import pure { fetchInvoice } from "./api"
import type { Invoice } from "./api"

component Editor(props: { invoice: Invoice }) {
  source name := ""
  action take() {
    try { name := props.invoice.customer } catch (e) { name := e.message }
  }
  <button onClick={() => { take() }}>Take {name} {props.invoice.customer}</button>
}

export default component App() {
  invoice = await fetchInvoice()
  {loading fallback { <p>loading</p> } {
    {errored fallback(e) { <p role="alert">{e.message}</p> } {
      <Editor invoice={invoice} />
    }}
    <Editor invoice={invoice} />
  }}
}
` } },
  { id: "null tests: a-truthy-test", want: [], files: { "api.d.rx": D0, "main.rx": `import { saveNote } from "./api"
export default component App() {
  source note: { id: number; text: string } | null := null
  source said := ""
  action keep(id: number, text: string) { try { await saveNote(id, text); said := "kept" } catch (e) { said := e.message } }
  <button onClick={() => { note := { id: 0, text: "a" } }}>open</button>
  <button onClick={() => { note := null }}>close</button>
  {if note {
    <button onClick={() => { keep(note.id, note.text) }}>keep {note.text}</button>
  }}
  <p>{said}</p>
}
` } },
  { id: "null tests: b-null-test", want: [], files: { "api.d.rx": D0, "main.rx": `import { saveNote } from "./api"
export default component App() {
  source note: { id: number; text: string } | null := null
  source said := ""
  action keep(id: number, text: string) { try { await saveNote(id, text); said := "kept" } catch (e) { said := e.message } }
  <button onClick={() => { note := { id: 0, text: "a" } }}>open</button>
  <button onClick={() => { note := null }}>close</button>
  {if note != null {
    <button onClick={() => { keep(note.id, note.text) }}>keep {note.text}</button>
  }}
  <p>{said}</p>
}
` } },
  { id: "null tests: c-truthy-read-after-await", want: ["PROP_AFTER_AWAIT"], files: { "api.d.rx": D0, "main.rx": `import { saveNote } from "./api"
export default component App() {
  source note: { id: number; text: string } | null := null
  source said := ""
  <button onClick={() => { note := null }}>close</button>
  {if note {
    action keep() { try { await saveNote(1, "a"); said := note.text } catch (e) { said := e.message } }
    <button onClick={() => { keep() }}>keep</button>
  }}
  <p>{said}</p>
}
` } },
  { id: "null tests: d-zero-id-truthy", want: [], files: { "api.d.rx": D0, "main.rx": `import pure { fetchNote } from "./api"
export default component App() {
  source selected: number | null := null
  <button onClick={() => { selected := 0 }}>first</button>
  {if selected {
    <p>selected {selected}</p>
  }}
}
` } },
  { id: "null tests: e-child-prop-null-test", want: [], files: { "main.rx": `component Row(props: { left: string | null; onSide: (to: string) => void }) {
  {if props.left != null {
    <button onClick={() => { if (props.left != null) { props.onSide(props.left) } }}>left</button>
  }}
}
export default component App() {
  source at: string | null := "todo"
  source went := ""
  <Row left={at} onSide={to => { went := to }} />
  <p>{went}</p>
}
` } },
  { id: "null tests: e2-child-prop-null-test-once", want: [], files: { "main.rx": `component Row(props: { left: string | null; onSide: (to: string) => void }) {
  {if props.left != null {
    <button onClick={() => { props.onSide(props.left) }}>left</button>
  }}
}
export default component App() {
  source at: string | null := "todo"
  source went := ""
  <Row left={at} onSide={to => { went := to }} />
  <p>{went}</p>
}
` } },
  { id: "null tests: g-find-then-read", want: [], files: { "api.d.rx": D0, "main.rx": `import { saveNote } from "./api"
export default component App() {
  source notes: { id: number; text: string }[] := []
  source said := ""
  action keep(id: number, text: string) { try { await saveNote(id, text); said := "kept" } catch (e) { said := e.message } }
  <button onClick={() => { let hit = notes.find(n => n.id === 7); keep(hit.id, hit.text) }}>keep</button>
  <p>{said}</p>
}
` } },
  { id: "null tests: u1-UNSAFE-null-read-after-await", want: ["PROP_AFTER_AWAIT"], files: { "api.d.rx": D0, "main.rx": `import { saveNote } from "./api"
export default component App() {
  source note: { id: number; text: string } | null := null
  source said := ""
  <button onClick={() => { note := null }}>close</button>
  {if note != null {
    action keep() { try { await saveNote(1, "a"); said := note.text } catch (e) { said := e.message } }
    <button onClick={() => { keep() }}>keep</button>
  }}
  <p>{said}</p>
}
` } },
];
