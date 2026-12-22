import { chk } from "./lib.mjs";
const host = { "host.js": `export const start=()=>()=>{}; export const save=async()=>{}; export const later=f=>{}; export const each=f=>f(); export const ask=async()=>true; export const note=()=>{}; export const bus={on:f=>()=>{}}; export const frame=f=>{}; export const three=()=>3`, "host.d.rx": `export fn start(): cleanup () => void
export fn save(id: number, body: string): Promise<void>
export fn later(f: handler () => void): void
export fn each(f: () => void): void
export fn ask(): Promise<boolean>
export fn note(x: any): void
export fn frame(f: handler (e: Event) => void): void
export type Bus = { on(f: handler () => void): cleanup () => void }
export const bus: Bus
export pure fn three(): number
` };
const P = (decl, view = "<p>{a}{b}</p>", top = "", args = "") => ({ ...host, "main.rx": `import { start, save, later, each, ask, note, bus, frame, three } from "./host.js"
${top}
component C(props: { k: number; note: { id: number; body: string } }) {
  source a := 0
  source b := 0
  source f: (() => void) | null := null
  ${decl}
  <div>${view}</div>
}
export default component App() { source n := { id: 1, body: "x" }
  <div><button onClick={() => { n := { id: 2, body: "y" } }}>n</button><C k={1} note={n} ${args}/></div> }` });
const T = (n, ...a) => chk(n, P(...a));
console.log("--- C-3 feedback");
T("BAD cleanup writes own input", "effect (a) { return () => { a := 1 } }");
T("BAD cleanup calls action writing input", "action inc() { a := v => v + 1 }\n  effect (a) { return () => { inc() } }");
T("BAD onSettled writes input", "effect (a) { onSettled(() => { a := v => v + 1 }) }");
T("BAD onFlush writes input", "effect (a) { onFlush(() => { a := v => v + 1 }) }");
T("BAD timer writes input (yields)", "effect (a) { later(() => { a := v => v + 1 }) }");
T("BAD via equation", "c = a + 1\n  effect (c) { onSettled(() => { a := v => v + 1 }) }");
T("OK cleanup writes other", "effect (a) { return () => { b := 1 } }");
T("OK effect () cleanup resets a on unmount", "effect () { return () => { a := 0 } }");
T("OK cleanup writes constant into input? (idempotent reset)", "effect (a) { return () => { a := 0 } }");
T("OK setup of effect writes under a guard (clamp)", "effect (a) { if ($0 > 10) { a := 10 } }");
T("OK onSettled clamp", "effect (a) { onSettled(() => { if (a > 10) { a := 10 } }) }");
console.log("--- events");
const V = b => `<form onSubmit={${b}}><button>{a}</button></form>`;
T("BAD preventDefault after await", "", V("async e => { try { await ask() } catch (x) {}\n e.preventDefault() }"));
T("OK preventDefault before", "", V("async e => { e.preventDefault(); try { await ask() } catch (x) {} a := 1 }"));
T("BAD bound alias ev", "", V("async e => { let ev = e; try { await ask() } catch (x) {}\n ev.preventDefault() }"));
T("BAD method extracted", "", V("async e => { let { preventDefault } = e; try { await ask() } catch (x) {}\n preventDefault() }"));
T("BAD conditional after ask", "", V("async e => { let ok = await ask() catch (x) => false; if (!ok) { e.preventDefault() } }"));
T("BAD stopPropagation in timer", "", V("e => { later(() => { e.stopPropagation() }) }"));
T("OK branch returns", "", V("async e => { if (a == 1) { try { await ask() } catch (x) {}\n return }\n e.preventDefault() }"));
T("OK own event obj in closure listener after await", "", V("async e => { try { await ask() } catch (x) {}\n frame(ev => { ev.preventDefault() }) }"));
T("BAD passed to action after await", "action stop(e: Event) { e.preventDefault() }", V("async e => { try { await ask() } catch (x) {}\n stop(e) }"));
console.log("--- seeds");
T("OK source from pure const", "source q := three()", "<p>{q}</p>");
T("OK source from module fn", "source q := mk(2)", "<p>{q}</p><button onClick={() => { q := 3 }}>x</button>", "fn mk(n: number) => n + 1");
T("BAD seed from props", "source q := props.k", "<p>{q}</p>");
T("BAD seed via fn of props", "source q := mk(props.k)", "<p>{q}</p>", "fn mk(n: number) => n + 1");
T("BAD seed through module source", "source q := rd()", "<p>{q}</p>", "source g := 1\nfn rd() => g + 1");
console.log("--- releases");
T("BAD f := start()", "", "<button onClick={() => { f := start() }}>x</button>");
T("OK f := () => s", "", "<button onClick={() => { let s = start(); f := () => s }}>x</button>");
T("BAD updater returns release f := v => start()", "", "<button onClick={() => { f := v => start() }}>x</button>");
T("OK release in ternary kept", "", "<button onClick={() => { let s = a == 1 ? start() : null; f := () => s }}>x</button>");
T("BAD async handler drop", "", "<button onClick={async () => { try { await ask() } catch (e) {}\n start() }}>x</button>");
T("BAD bus.on in handler", "", "<button onClick={() => { bus.on(() => {}) }}>x</button>");
T("OK bus.on in effect", "effect () { bus.on(() => { a := 1 }) }");
T("BAD in later from effect", "effect () { later(() => { start() }) }");
T("OK helper closure in effect twice", "effect () { let go = () => { start() }; go(); go() }");
T("BAD closure handed to JS unknown from effect", "effect () { let go = () => { start() }; later(go) }");
T("?? closure used both now & later", "effect () { let go = () => { start() }; go(); later(go) }");
T("OK each(() => {start()})", "effect () { each(() => { start() }) }");
T("OK if in loop + early return", "effect (a) { if ($0 == 1) { return }; for (let i of [1,2]) { start() } }");
T("?? async iife in effect", "effect () { action { try { await ask() } catch (e) {}\n start() } }");
T("OK fn returning release to a caller that uses", "effect () { let s = mk(); return () => { s() } }", undefined, "");
