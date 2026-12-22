// AC-1e, R-f-6, R-io-5b (2026-12-21, second review round): what a local that changes, a loop's item and the promises of
// `await Promise.all(…)` carry. Each refused program stands beside the accepted one that looks like it. safety.mjs runs
// them by the crate and ref/, directly and through printed signatures.
export const cases = [];
const test = (id, want, files, hint) => cases.push({ id, entry: "main.rx", files, want, spa: true, ...(hint && { hint }) });

// 1. A value read before an `await` and written back after it loses what arrived in between, by whatever local it went.
const STALE = ["STALE_WRITE_BACK"], WAIT = "try { await save(1) } catch (e) {}";
const local = (id, want, act) => test("stale: " + id, want, { "api.d.rx": `export type Row = { id: number; name: string }
export fn save(id: number): Promise<{ id: number }>
export fn get(id: number): Promise<Row>
export fn list(): Promise<Row[]>
`, "main.rx": `import { save, get, list } from "./api"
import type { Row } from "./api"
export default component App() {
  source n := 0
  source k := 0
  source rows: Row[] := []
  source on := true
  action go() { ${act} }
  <button onClick={() => { go() }}>{n}{k}{rows.length}</button>
}
` });
const both = (id, stale, fresh) => { local(id + ", written back", STALE, stale); local(id + ", safe twin", [], fresh); };
both("assigned", `let v = 0; v = n; ${WAIT}; n := v + 1`, `let v = 0; ${WAIT}; v = n; n := v + 1`);
both("assigned from itself", `let v = 0; v = v + n; ${WAIT}; n := v`, `let v = 0; ${WAIT}; v = v + n; n := v`);
both("assigned a choice", `let v = 0; v = on ? n : 0; ${WAIT}; n := v + 1`, `let v = 0; v = on ? n : 0; ${WAIT}; k := v + 1`);
both("through another local", `let v = n; let w = v; ${WAIT}; v = n; n := w + 1`, `let v = n; let w = v; ${WAIT}; v = n; w = v; n := w + 1`);
both("read again in branches", `let v = n; ${WAIT}; if (on) { v = n }; n := v + 1`, `let v = n; ${WAIT}; if (on) { v = n } else { v = n + 1 }; n := v + 1`);
both("read again in a loop that may not run", `let v = n; ${WAIT}; for (const r of rows) { v = n }; n := v + 1`, `let v = n; ${WAIT}; for (const r of rows) { v = n }; v = n; n := v + 1`);
both("a later let in the value", `let v = 0; let a = 1; v = n + a; ${WAIT}; n := v`, `let v = n; ${WAIT}; v = 0; n := v`);
both("a list built in a loop", `let out: Row[] = []; for (const r of rows) { out = [...out, r] }; ${WAIT}; rows := out`, `let out: Row[] = []; ${WAIT}; for (const r of rows) { out = [...out, r] }; rows := out`);
both("a loop's item", `for (const r of rows) { ${WAIT}; rows := [r] }`, `for (const r of rows) { ${WAIT}; rows := xs => xs.filter(x => x.id !== r.id) }`);
both("read in a catch", `let v = 0; try { await save(1) } catch (e) { v = n }; ${WAIT}; n := v + 1`, `let v = 0; try { await save(1) } catch (e) { v = n }; n := x => x + v`);
local("a loop's item, no await", [], "for (const r of rows) { rows := [r] }");
local("a list of answers built in a loop", [], "let out: Row[] = []; try { for (const r of rows) { let g = await get(r.id); out = [...out, g] }; rows := out } catch (e) {}");
local("the items of an answer", [], "try { let got = await list(); for (const g of got) { rows := [g] } } catch (e) {}");
local("a count over the rows", [], `let c = 0; for (const r of rows) { c = c + 1 }; ${WAIT}; k := c`);
local("progress", [], `let done = 0; for (const r of rows) { ${WAIT}; done = done + 1; k := done }`);

// 2. `await Promise.all(…)` over asks that declare what they reject with: the `await` fails, so a `catch` or an `errored`
// region around it handles them all. A promise nothing waits for is refused as before.
const asks = (id, want, body, hint) => test("together: " + id, want, { "api.d.rx": `export error Offline()
export error Gone()
export pure fn ask(n: string): Promise<number> rejects(Offline | Gone)
export fn send(n: string): Promise<number> rejects(Offline)
export pure fn asked<T>(asks: Promise<T>[]): Promise<T[]>
`, "main.rx": `import pure { ask, asked, Offline, Gone } from "./api"
import { send } from "./api"
export default component App() {
  source xs := ["a", "b"]
  source got := ""
${body}
}
` }, hint);
const act = (id, want, code, hint) => asks("action, " + id, want, `  action go() { ${code} }\n  <button onClick={() => { go() }}>{got}</button>`, hint);
const REGION = inner => `  {loading fallback { <p>…</p> } { ${inner} }}`, SHOWN = "{errored fallback(e) { <p>failed</p> } { <p>{str(y)}</p> }}";
for (const [id, e] of Object.entries({
  "a map": "Promise.all(xs.map(n => ask(n)))", "a map by name": "Promise.all(xs.map(ask))", "a written list": 'Promise.all([ask("a"), ask("b")])',
  "commands": "Promise.all(xs.map(n => send(n)))", "a helper that takes the promises": "asked(xs.map(n => ask(n)))",
})) {
  act(id + ", caught", [], `try { let r = await ${e}; got := str(r) } catch (e) { got := "failed" }`);
  act(id + ", not caught", ["UNCAUGHT_ACTION_FAILURE"], `let r = await ${e}; got := str(r)`);
  act(id + ", one class caught", id === "commands" ? [] : ["UNCAUGHT_ACTION_FAILURE"], `try { let r = await ${e}; got := str(r) } catch (e: Offline) { got := "offline" }`);
  if (id === "commands") continue;
  asks(`equation, ${id}, shown`, [], `  y = await ${e}\n${REGION(SHOWN)}`);
  asks(`equation, ${id}, caught`, [], `  y = await ${e} catch => []\n${REGION("<p>{str(y)}</p>")}`);
  asks(`equation, ${id}, neither`, ["UNHANDLED_FAILURE"], `  y = await ${e}\n${REGION("<p>{str(y)}</p>")}`);
}
act("a helper not awaited", ["ASYNC_CALLBACK"], "asked(xs.map(n => ask(n)))");
act("a statement, a declared failure", ["REJECTION_DROPPED"], 'send("a")');
act("a local never read, a declared failure", ["REJECTION_DROPPED"], 'let p = send("a"); got := "x"');
act("a local assigned over, a declared failure", ["REJECTION_DROPPED"], 'try { let p = send("a"); p = send("b"); await p } catch (e) {}');
act("each of a list, dropped", ["ASYNC_CALLBACK"], "xs.forEach(send)");
// a helper is read as waiting for a list of calls, or for a map whose callback is one call: the refusal says that, not that
// nothing waits for the promises
const FAILED = 'catch (e) { got := "failed" }';
act("a helper, a choice in the list", ["REJECTION_DROPPED"], `try { await asked([got ? send("a") : send("b")]) } ${FAILED}`, "asked(…) is seen to wait for it only where every item of the list is a call");
act("a helper, the choice in the call", [], `try { await asked([send(got ? "a" : "b")]) } ${FAILED}`);
act("a helper, a callback with a block body", ["REJECTION_DROPPED"], `try { await asked(xs.map(n => { const m = n + "!"; return send(m) })) } ${FAILED}`, "asked(…) is seen to wait for the promises of this list only where the callback is one call");
act("a helper, a callback that is one call", [], `try { await asked(xs.map(n => send(n + "!"))) } ${FAILED}`);
