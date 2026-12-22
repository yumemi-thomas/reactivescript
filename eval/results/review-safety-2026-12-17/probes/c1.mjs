import { chk, clean } from "./lib.mjs";
const host = { "host.js": "export const start=()=>()=>{};export const bus={on:start};export const each=f=>f();export const wait=async()=>{};export const note=()=>{}; export const later=f=>setTimeout(f);",
"host.d.rx": `export fn start(): cleanup () => void
export fn startP(): Promise<cleanup () => void>
export fn plain(): () => void
export type Bus = { on(run: handler () => void): cleanup () => void }
export const bus: Bus
export pure fn pick(b: boolean): Bus
export fn each(f: () => void): void
export fn wait(): Promise<void>
export fn note(s: string): void
export fn later(f: handler () => void): void
export fn maybe(): (cleanup () => void) | undefined
export fn rec(): { stop: cleanup () => void }
export fn rec2(): { stop: () => void }
export fn tup(): [string, cleanup () => void]
` };
const eff = b => ({ ...host, "main.rx": `import { start, bus, each, wait, note, later, plain, pick, maybe, rec, rec2, tup, startP } from "./host.js"
export default component App() {
  source n := 0
  source keep: (() => void) | null := null
  effect (n) { ${b} }
  <p>{n}</p>
}`});
const hand = b => ({ ...host, "main.rx": `import { start, bus, each, wait, note, later, plain, pick, maybe, rec, rec2, tup, startP } from "./host.js"
export default component App() {
  source n := 0
  source keep: (() => void) | null := null
  source held: (() => void)[] := []
  <button onClick={() => { ${b} }}>{n}</button>
}`});
for (const b of ["start()", "each(() => { start() })", "[1,2].forEach(() => { start() })", "for (let i of [1,2]) { start() }", "onFlush(() => { start() })", "later(() => { start() })", "let f = () => { start() }; f()", "let f = start; f()", "let f = bus.on; f(() => {})","let b = bus; b.on(() => {})", "let b = { s: start }; b.s()", "pick(true).on(() => {})", "(n ? start : start)()", "(n ? bus : bus).on(() => {})", "bus['on'](() => {})", "let k = 'on'; bus[k](() => {})","maybe()", "rec()", "let r = rec(); note('x')", "rec2()", "tup()", "plain()", "startP()", "let { on } = bus; on(() => {})", "if (n == 1) { let s = start(); s() }", "keep := start()", "keep := () => start()", "note(String(start()))", "return start()", "start"] ) clean(chk("eff " + b, eff(b)).dir);
for (const b of ["start()", "each(() => { start() })", "[1,2].forEach(() => { start() })","[1,2].map(() => start())","let xs = [1,2].map(() => start())", "onFlush(() => { start() })", "later(() => { start() })", "let f = () => { start() }; f()", "let f = start; f()", "let f = bus.on; f(() => {})", "let b = { s: start }; b.s()", "pick(true).on(() => {})","(n ? start : start)()", "(n ? bus : bus).on(() => {})", "bus['on'](() => {})", "maybe()", "maybe()?.()", "rec()", "let r = rec(); r.stop()", "rec2()", "tup()", "let [a, s] = tup(); note(a)", "startP()", "let s = await startP(); s()", "let s = await startP()", "await startP()", "let { on } = bus; on(() => {})", "let s = start(); if (n == 1) { s() }", "let s = start(); note('a'); return; s()", "let s = start(); await wait(); s()", "let r = start(); held := [...held, r]", "let r = start(); held := []", "let s = start(); s", "let s = start(); if (s) { note('x') }", "let s = start(); s := null", "let s = start(); let o = { s }", "note(String(start()))", "let s = start(); n := s.length", "void start()", "start() catch (e) => 0", "let s = start(); later(s)", "n == 1 && start()", "n == 1 ? start() : start()", "if (start()) { }", "each(() => start())", "each(start)", "later(start)"]) clean(chk("hand " + b, hand(b)).dir);
