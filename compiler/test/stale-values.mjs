// AC-1e (2026-12-21, third review): a value read before an `await` is still old wherever it went before the write: through
// the middle of a `try`, past a name taken over in a block, round a loop, into a list changed in place, or into a closure
// that runs at the write. AC-1d (2026-12-22), section 7: a source read after the run wrote it, in a closure a list method
// runs. Each refused program stands beside the accepted one that looks like it. safety.mjs runs them by the crate and ref/.
export const cases = [];
const STALE = ["STALE_WRITE_BACK"], W = "try { await save(1) } catch (e) {}";
const one = (id, want, act, pre = "error Lost(x) => `lost ${x}`\n", decl = "") => cases.push({ id: "old value: " + id, entry: "main.rx", want, spa: true, files: { "api.d.rx": `export type Row = { id: number; name: string }
export fn save(id: number): Promise<{ id: number }>
export fn get(id: number): Promise<Row>
export fn note(x: number)
export pure fn without(xs: number[], x: number): number[]
export pure fn replace(xs: Row[], id: number, r: Row): Row[]
`, "main.rx": `import { save, get, note } from "./api"
import pure { without, replace } from "./api"
import type { Row } from "./api"
${pre}export default component App() {
  source n := 0
  source k := 0
  source rows: Row[] := []
  source ids: number[] := []
  source on := true
  source obj := { a: 0, b: 0 }
${decl}  action go() { ${act} }
  <button onClick={() => { go() }}>{n}{k}{rows.length}{ids.length}{obj.a}</button>
}
` } });
const both = (id, stale, fresh) => { one(id, STALE, stale); one(id + ", safe twin", [], fresh); };

// 1. A `catch` or a `finally` is entered from the middle of the `try`.
both("held while a try waits", "let v = 0; try { v = n; await save(1); v = 0 } catch (e) { n := v + 1 }", "let v = 0; try { v = n; await save(1); v = 0 } catch (e) { v = n; n := v + 1 }");
both("a rollback cleared at the end", "let old: Row[] = []; try { old = rows; await save(1); old = [] } catch (e) { rows := old }", "let old: Row[] = []; try { old = rows; await save(1); old = [] } catch (e) { rows := xs => xs.filter(x => x.id !== 1) }");
both("between two awaits", "let v = 0; try { await save(1); v = n; await save(2); v = n } catch (e) { n := v + 1 }", "let v = 0; try { await save(1); v = n; note(v); v = 0 } catch (e) { n := v + 1 }");
both("into a finally", `try { let v = 0; try { v = n; await save(1); v = 0 } finally { n := v + 1 } } catch (e) {}`, `try { let v = 0; try { v = n; await save(1); v = 0 } finally { k := v } } catch (e) {}`);
both("past a finally", `try { let v = 0; try { v = n; await save(1) } finally { note(1) }; n := v + 1 } catch (e) {}`, `try { let v = 0; try { v = n; await save(1); v = n } finally { note(1) }; n := v + 1 } catch (e) {}`);
both("into the catch around", "let v = 0; try { try { v = n; await save(1); v = 0 } finally { note(1) } } catch (e) { n := v + 1 }", "let v = 0; try { try { v = n; await save(1) } finally { v = n } } catch (e) { n := v + 1 }");
both("a catch that waits, into the catch around", "let v = 0; try { try { await save(1) } catch (e) { v = n; await save(2); v = 0 } } catch (e) { n := v + 1 }", "let v = 0; try { try { v = n; await save(1); v = 0 } catch (e) { v = 0; await save(2) } } catch (e) { n := v + 1 }");
both("returned from a try", `let v = 0; try { v = n; await save(1); if (on) { return }; v = 0 } catch (e) { v = 0 } finally { n := v + 1 }`, `let v = 0; try { v = n; await save(1); v = 0; if (on) { return } } catch (e) { v = 0 } finally { n := v + 1 }`);
both("in a loop inside a try", "let v = 0; try { for (const r of rows) { v = n; await save(r.id); v = 0 } } catch (e) { n := v + 1 }", "let v = 0; try { for (const r of rows) { await save(r.id); v = n; note(v); v = 0 } } catch (e) { n := v + 1 }");
both("thrown away", `let v = 0; ${W}; try { v = n; await save(2); throw Lost(1) } catch (e) { n := v }`, `let v = 0; ${W}; try { v = n; throw Lost(1) } catch (e) { n := v }`);

// 2. A name taken over in a block stands again after it.
both("a loop's item of the same name", `let r = rows[0]; ${W}; for (const r of ids) { k := r }; rows := [r]`, `let r = rows[0]; ${W}; for (const r of rows) { rows := [r] }; k := r.id`);
both("a let in a block", `let v = n; ${W}; if (on) { let v = 0; k := v } else { let v = 1; k := v }; n := v + 1`, `let v = 0; if (on) { let v = n; k := v } else { let v = n; k := v }; ${W}; n := v + 1`);
both("a let in a block, assigned", `let v = n; ${W}; if (on) { let v = 0; v = 2; k := v } else { let v = 1; v = 3; k := v }; n := v + 1`, `let v = n; ${W}; if (on) { v = 2 } else { v = 3 }; n := v + 1`);
both("the failure's name", `let e = n; try { await save(1) } catch (e) { k := 1 }; n := e + 1`, `let e = n; try { await save(1); e = 0 } catch (e) { return }; n := e + 1`);
both("a let of the try, seen from the catch", `let v = n; try { let v = 0; await save(v) } catch (e) { n := v + 1 }`, `let v = 0; try { let v = n; await save(v) } catch (e) { n := v + 1 }`);
both("a parameter of a closure called here", `const v = n; const put = (v: number) => { k := v }; ${W}; put(2); n := v + 1`, `const v = n; const put = (v: number) => { n := v }; ${W}; put(2); k := v`);
both("given to a closure called here", `const v = n; const put = (x: number) => { n := x + 1 }; ${W}; put(v)`, `const v = n; const put = (x: number) => { n := x + 1 }; ${W}; put(2); k := v`);

// 3. A loop turns as often as its locals need.
both("three locals moved on per turn", `let a = 0; let b = 0; let c = 0; for (const r of rows) { a = b; b = c; c = n }; ${W}; n := a`, `let a = 0; let b = 0; let c = 0; for (const r of rows) { a = b; b = c; c = n }; ${W}; a = 0; n := a`);
both("four locals, waiting in the loop", `let a = 0; let b = 0; let c = 0; let d = 0; for (const r of rows) { a = b; b = c; c = d; d = n; ${W} }; n := a`, `let a = 0; let b = 0; let c = 0; let d = 0; for (const r of rows) { a = b; b = c; c = d; d = k; ${W} }; n := a`);
both("nested loops", `let a = 0; let b = 0; let c = 0; for (const r of rows) { a = b; for (const i of ids) { b = c }; c = n }; ${W}; n := a`, `let a = 0; let b = 0; let c = 0; for (const r of rows) { a = b; for (const i of ids) { b = c }; c = k }; ${W}; n := a`);
both("read again at the end of each turn", `let v = n; for (const r of rows) { v = n; ${W} }; n := v + 1`, `let v = n; for (const r of rows) { ${W}; v = n }; n := v + 1`);
const nest = (d, body) => Array.from({ length: d }, (_, i) => `for (const r${i} of rows) { `).join("") + body + " }".repeat(d);
both("six loops deep, waiting in the innermost", `let a = 0; let b = 0; let c = 0; ${nest(6, `a = b; b = c; c = n; ${W}`)}; n := a`, `let a = 0; let b = 0; let c = 0; ${nest(6, `a = b; b = c; c = r0.id; ${W}`)}; k := a`);
// CP-9b: a loop in a loop is read again on each turn of the outer one; the walk stops at a bound, and says so
one("ten loops deep, waiting in the innermost", [], nest(10, W));
one("eighteen loops deep, waiting in the innermost", ["ANALYSIS_TOO_DEEP"], nest(18, W));
one("ten loops deep, nothing waits", [], nest(10, "note(r0.id)"));
one("a loop that waits and walks a list of parts", [], `let at = 0; for (const r of rows) { ${W}; at = at + r.id; k := at }`);

// 4. A list changed in place holds what it was given.
both("push in a loop", `let keep: Row[] = []; for (const r of rows) { keep.push(r) }; ${W}; rows := keep`, `const keep: Row[] = []; ${W}; for (const r of rows) { keep.push(r) }; rows := keep`);
both("unshift", `const keep: Row[] = []; keep.unshift(rows[0]); ${W}; rows := keep`, `const keep: number[] = []; keep.unshift(rows[0].id); ${W}; ids := keep`);
both("splice", `const keep: Row[] = []; keep.splice(0, 0, rows[0]); ${W}; rows := keep`, `const keep: number[] = [1, 2]; keep.splice(ids[0], 1); ${W}; ids := keep`);
both("push from forEach", `const keep: Row[] = []; rows.forEach(r => { keep.push(r) }); ${W}; rows := keep`, `const keep: Row[] = []; ${W}; rows.forEach(r => { keep.push(r) }); rows := keep`);
both("push from a nested callback", `const keep: Row[] = []; ids.forEach(i => { rows.forEach(r => { if (r.id === i) { keep.push(r) } }) }); ${W}; rows := keep`, `const keep: number[] = []; ids.forEach(i => { rows.forEach(r => { if (r.id === i) { keep.push(i) } }) }); ${W}; n := keep.length`);
both("push through a closure", `const keep: Row[] = []; const add = (r: Row) => { if (r.id > 0) { keep.push(r); return }; note(1) }; for (const r of rows) { add(r) }; ${W}; rows := keep`, `const keep: Row[] = []; const add = (r: Row) => { if (r.id > 0) { keep.push(r); return }; note(1) }; ${W}; for (const r of rows) { add(r) }; rows := keep`);
both("pushed, then assigned", `let keep: Row[] = []; keep.push(rows[0]); ${W}; const next = keep; rows := next`, `let keep: Row[] = []; keep.push(rows[0]); ${W}; keep = []; rows := keep`);
one("answers pushed", [], "const out: Row[] = []; try { for (const id of ids) { const g = await get(id); out.push(g) }; rows := out } catch (e) {}");
one("a push that fails half way", STALE, "let keep: Row[] = []; try { keep.push(rows[0]); await save(1); keep = [] } catch (e) { rows := keep }");

// 5. A closure that runs at the write, or while the value is computed.
both("spread in a callback", `const r = rows[0]; ${W}; rows := rows.map(x => x.id === r.id ? { ...r, name: "saved" } : x)`, `const r = rows[0]; ${W}; rows := rows.map(x => x.id === r.id ? { ...x, name: "saved" } : x)`);
both("a loop's item in a callback", `for (const r of rows) { ${W}; rows := xs => xs.map(x => x.id === r.id ? r : x) }`, `for (const r of rows) { ${W}; rows := xs => xs.map(x => x.id === r.id ? { ...x, name: "saved" } : x) }`);
both("the whole list from a callback", `const old = rows; ${W}; rows := [0].flatMap(_ => old)`, `const old = rows; ${W}; ids := [0].flatMap(_ => old.map(r => r.id))`);
both("through a local", `const r = rows[0]; ${W}; const next = rows.map(x => x.id === r.id ? { ...r, name: "saved" } : x); rows := next`, `const r = rows[0]; ${W}; const next = rows.map(x => x.id === r.id ? { ...x, name: "saved" } : x); rows := next`);
both("a local closure", `let v = n; const f = () => v + 1; ${W}; n := f()`, `let v = n; const f = () => v + 1; ${W}; v = n; n := f()`);
both("a local closure with statements", `let v = n; const f = (d: number) => { const w = v + d; return w }; ${W}; n := f(1)`, `let v = n; const f = (d: number) => { const w = v + d; return w }; ${W}; v = 0; n := f(1)`);
both("a local closure, its local taken over", `const v = n; const f = () => v + 1; ${W}; for (const v of [1, 2]) { n := f(); k := v }`, `const v = 1; const f = () => v + 1; let w = n; ${W}; for (const v of [w]) { n := f(); k := v }`);
both("a local closure given to a method", `const r = rows[0]; const f = (x: Row) => x.id === r.id ? r : x; ${W}; rows := xs => xs.map(f)`, `const r = rows[0]; const f = (x: Row) => x.id === r.id ? { ...x, name: "saved" } : x; ${W}; rows := xs => xs.map(f)`);
both("a reduction", `const r = rows[0]; ${W}; rows := rows.reduce((out: Row[], x) => x.id === r.id ? [r] : out, [])`, `const r = rows[0]; ${W}; rows := rows.reduce((out: Row[], x) => x.id === r.id ? out : [...out, x], [])`);

// 6. The function of a functional write.
both("a functional write that forgets its argument", `const old = rows; ${W}; rows := _ => old`, `const old = rows; ${W}; rows := xs => xs.slice(0, old.length)`);
both("a functional write, spread", `const r = rows[0]; ${W}; rows := xs => xs.map(x => x.id === r.id ? { ...r, name: "saved" } : x)`, `const r = rows[0]; ${W}; rows := xs => xs.map(x => x.id === r.id ? { ...x, name: "saved" } : x)`);
both("a functional write, spread over the present row", `const r = rows[0]; ${W}; rows := xs => xs.map(x => x.id === r.id ? { ...x, ...r } : x)`, `const r = rows[0]; ${W}; rows := xs => xs.map(x => x.id === r.id ? { ...r, ...x } : x)`);
both("a functional write on one arm", `const old = n; ${W}; n := v => on ? v + 1 : old`, `const old = n; ${W}; n := v => on ? v + old : v`);
both("a functional write at a path", `const o = obj; ${W}; obj.a := _ => o.a + 1`, `const o = obj; ${W}; obj.b := _ => o.a + 1`);
both("a functional write of a record", `const o = obj; ${W}; obj := x => ({ ...o, b: 1 })`, `const o = obj; ${W}; obj := x => ({ ...x, b: o.a })`);
both("an item put back in its place", `const r = rows[0]; ${W}; rows := xs => xs.with(0, r)`, `const r = rows[0]; ${W}; rows := xs => xs.toSpliced(0, 0, r)`);
both("a named function applied", `const old = n; const f = (v: number) => old + 1; ${W}; n := f`, `const old = n; const f = (v: number) => v + old; ${W}; n := f`);
// what is added to the present value, or finds a part of it, puts nothing back
one("removed by id", [], `for (const r of rows) { ${W}; rows := xs => xs.filter(x => x.id !== r.id) }`);
one("an id given to a helper", [], `const id = ids[0]; ${W}; ids := xs => without(xs, id)`);
one("the answer put in the old row's place", [], "for (const r of rows) { try { const g = await get(r.id); rows := xs => xs.map(x => x.id === r.id ? g : x) } catch (e) {} }");
one("the answer, by a helper", [], "for (const r of rows) { try { const g = await get(r.id); rows := xs => replace(xs, r.id, g) } catch (e) {} }");
one("added back to the list", [], `const r = rows[0]; ${W}; rows := xs => [...xs, r]`);
one("put first", [], `const r = rows[0]; ${W}; rows := xs => [r, ...xs.filter(x => x.id !== r.id)]`);
one("an amount added", [], `const d = n; ${W}; n := v => v + d`);
one("a field named on purpose", [], `const r = rows[0]; const name = r.name + "!"; ${W}; rows := xs => xs.map(x => x.id === r.id ? { ...x, name } : x)`);
// a part of a record is that part
both("a part read before", `const o = obj; ${W}; obj.a := o.a + 1`, `const o = obj; ${W}; obj.b := o.a + 1`);
both("a row found before", `const r = rows.find(x => x.id === 1); ${W}; rows[0].name := r?.name ?? ""`, `const r = rows.find(x => x.id === 1); ${W}; rows[0].name := str(r?.id ?? 0)`);

// 5. 2026-12-21, review: what fails without a call, what a `finally` or a `catch` of one class lets by, alternatives in a
// closure, and values read through an equation or a `fn`.
const HELD = `let v = n; ${W}; `;
both("a loop over nothing fails", `${HELD}try { for (const c of rows[5].name) { k := 1 }; v = 0; note(1) } catch (e) { n := v + 1 }`, `${HELD}try { v = 0; for (const c of rows[5].name) { k := 1 }; note(1) } catch (e) { n := v + 1 }`);
both("a spread of nothing fails", `${HELD}try { const c = [...rows[5].name]; v = 0; note(1) } catch (e) { n := v + 1 }`, `${HELD}try { k := rows[5].id; v = 0; const c = [...rows[5].name] } catch (e) { n := v + 1 }`);
both("failing in one branch only", "let v = 0; try { v = n; if (on) { await save(1); throw Lost(1) }; v = 0 } catch (e) { n := v + 1 }", "let v = 0; try { if (on) { await save(1); v = n; throw Lost(1) }; v = 0 } catch (e) { n := v + 1 }");
both("a try with a finally inside a try", "let v = 0; try { try { v = n; await save(1); v = 0 } finally { k := 1 } } catch (e) { n := v + 1 }", "let v = 0; try { try { v = n; await save(1) } finally { v = 0 } } catch (e) { n := v + 1 }");
both("two finallys", "let v = 0; try { try { try { v = n; await save(1); v = 0 } finally { k := 1 } } finally { k := 2 } } catch (e) { n := v + 1 }", "let v = 0; try { try { try { v = n; await save(1); v = 0 } finally { k := 1 } } finally { v = 0 } } catch (e) { n := v + 1 }");
both("a catch of one class", "let v = 0; try { try { v = n; await save(1); v = 0 } catch (e: Lost) { v = 0 } } catch (f) { n := v + 1 }", "let v = 0; try { try { v = n; await save(1); v = 0 } catch (e) { v = 0 } } catch (f) { n := v + 1 }");
// what they let by is not what goes on from there: a call after them may fail too
for (const [what, after] of [["a finally", "finally { k := 1 }"], ["a catch of one class", "catch (e: Lost) { k := 1 }"], ["a catch of one class and a finally", "catch (e: Lost) { k := 1 } finally { k := 2 }"]])
  for (const [leave, by] of [["", ""], ["if (on) { return }; ", ", with a return"]]) {
    const act = last => `const old = n; ${W}; let u = 0; let v = 0; try { try { u = old; ${leave}note(1); u = 0; v = ${last} } ${after}; note(2) } catch (e) { n := v + 1 }`;
    both(`failing after ${what}${by}`, act("old"), act("0"));
  }
both("a catch of one class and a finally", "let v = 0; try { try { v = n; await save(1); v = 0 } catch (e: Lost) { v = 0 } finally { k := 1 } } catch (f) { n := v + 1 }", "let v = 0; try { try { v = n; await save(1); v = 0 } catch (e: Lost) { v = 0 } finally { v = 0 } } catch (f) { n := v + 1 }");
both("one or the other, `??`", `const old = rows; ${W}; rows := xs => xs.map(x => old.find(o => o.id === x.id) ?? x)`, `const old = rows; ${W}; rows := xs => xs.map(x => xs.find(o => o.id === old[0].id) ?? x)`);
both("one or the other, `||`", `const old = n; ${W}; n := v => old || v`, `${W}; n := v => v || 1`);
both("one or the other, `&&`", `const old = n; ${W}; n := v => v > 3 && old || v`, `const old = n; ${W}; n := v => old > 3 && v || 1`);
const DERIVED = "  twice = n * 2\n  open = rows.filter(r => r.id > 0)\n  total = rows.length\n  fn cur() => n\n  fn firstRow() => rows[0]\n";
const through = (id, stale, fresh) => { one(id, STALE, stale, undefined, DERIVED); one(id + ", safe twin", [], fresh, undefined, DERIVED); };
through("through an equation", `const a = twice; ${W}; n := a`, `${W}; const a = twice; n := a`);
through("a row of an equation's list", `for (const r of open) { ${W}; rows := xs => xs.map(x => x.id === r.id ? { ...r, name: "x" } : x) }`, `for (const r of open) { ${W}; rows := xs => xs.map(x => x.id === r.id ? { ...x, name: "x" } : x) }`);
through("through a fn", `const r = firstRow(); ${W}; rows := xs => xs.map(x => x.id === r.id ? r : x)`, `const r = firstRow(); ${W}; rows := xs => xs.filter(x => x.id !== r.id)`);
through("a number from an equation", `const a = cur(); ${W}; n := a + 1`, `const a = total; ${W}; k := a; n := v => v + a`);
// 6. A local moved along one of several fields: what it may hold is bounded, and what it may not hold is still told apart.
const NODE = "type Node = { left: Node; right: Node; name: string }\nsource tree: { root: Node; seen: string } := { root: null, seen: \"\" }\n";
one("a walk down a tree, written back", STALE, `let cur = tree.root; for (const i of ids) { cur = i > 1 ? cur.left : cur.right }; ${W}; tree.root := cur`, NODE);
one("a walk down a tree, beside it", [], `let cur = tree.root; for (const i of ids) { cur = i > 1 ? cur.left : cur.right }; ${W}; tree.seen := cur.name`, NODE);

// 7. 2026-12-22, AC-1d: a list method runs its closure for one item after another, so what it writes is written on the next
// turn, and what was written before it is read in it.
const OWN = ["STALE_OWN_READ"];
const turn = (id, stale, fresh, decl) => { one(id, OWN, stale, undefined, decl); one(id + ", safe twin", [], fresh, undefined, decl); };
turn("added up in a forEach", "rows.forEach(r => { n := n + r.id })", "rows.forEach(r => { n := v => v + r.id })");
turn("added up with a map", "rows.map(r => { n := n + r.id; return r })", "n := rows.reduce((sum, r) => sum + r.id, n)");
turn("written before a forEach", "n := 0; rows.forEach(r => { note(n + r.id) })", "const start = n; n := 0; rows.forEach(r => { note(start + r.id) })");
turn("written in a forEach, read after it", "rows.forEach(r => { n := r.id }); note(n)", "note(n); rows.forEach(r => { n := r.id })");
turn("written in one branch of a forEach", "rows.forEach(r => { if (r.id > 1) { n := r.id } else { note(n) } })", "rows.forEach(r => { if (r.id > 1) { n := r.id } else { note(r.id) } })");
turn("written before a return in a forEach", "rows.forEach(r => { if (r.id > 1) { n := r.id; return }; note(n) })", "const was = n; rows.forEach(r => { if (r.id > 1) { n := r.id; return }; note(was) })");
turn("another field", "rows.forEach(r => { obj.a := obj.a + r.id })", "rows.forEach(r => { obj.a := obj.b + r.id })");
turn("read in a map after a write", "n := 1; ids := ids.map(i => i + n)", "ids := ids.map(i => i + n); n := 1");
turn("read in a filter after a write", "k := 1; rows := rows.filter(r => r.id > k)", "rows := rows.filter(r => r.id > k); k := 1");
turn("read in a reduce after a write", "k := 1; n := ids.reduce((sum, i) => sum + i * k, 0)", "n := ids.reduce((sum, i) => sum + i * k, 0); k := 1");
turn("a closure named first", "const add = (r) => { n := n + r.id }; rows.forEach(add)", "const add = (r) => { n := v => v + r.id }; rows.forEach(add)");
turn("an action called for each row", "rows.forEach(r => { add(r.id) })", "rows.forEach(r => { more(r.id) })", "  action add(by: number) { n := n + by }\n  action more(by: number) { n := v => v + by }\n");
turn("an action called for each row, without a block", "rows.forEach(r => add(r.id))", "rows.forEach(r => more(r.id))", "  action add(by: number) { n := n + by }\n  action more(by: number) { n := v => v + by }\n");
turn("a forEach in a forEach", "rows.forEach(r => { ids.forEach(i => { n := n + i * r.id }) })", "rows.forEach(r => { ids.forEach(i => { n := v => v + i * r.id }) })");
turn("a forEach in a loop", "for (const r of rows) { ids.forEach(i => { note(n) }); n := r.id }", "for (const r of rows) { ids.forEach(i => { note(k) }); n := r.id }");
one("the list a forEach writes", [], "rows.forEach(r => { rows := rs => rs.filter(x => x.id !== r.id) })");

// 8. 2026-12-22, R-io-5: a closure answers its helper's promise to whoever calls it, as it does its own call's.
const asked = (id, want, stmt) => cases.push({ id: "promise handed on: " + id, entry: "main.rx", want, spa: true, files: { "api.d.rx": `export error Refused
export fn save(name?: string): Promise<void> rejects(Refused)
export fn hostP(f: () => Promise<void>): void
export fn hostV(f: () => void): void
`, "main.rx": `import { save, hostP, hostV } from "./api"
fn call(f) => f()
fn mk(f) => () => f()
export default component App() {
  source n := 0
  <button onClick={() => { ${stmt}; n := 1 }}>{n}</button>
}
` } });
asked("by a helper", [], "hostP(() => call(save))");
asked("by a closure a helper makes", [], "hostP(() => mk(save)())");
asked("by a return", [], "hostP(() => { return call(save) })");
asked("by a choice", [], "hostP(() => (n > 1 ? call(save) : save()))");
asked("by a helper in a helper", [], "hostP(() => call(() => call(save)))");
asked("to a list method", ["ASYNC_CALLBACK"], "hostP(() => [1].map(k => save()))");
asked("to one that wants no promise", ["ASYNC_CALLBACK", "REJECTION_DROPPED"], "hostV(() => call(save))");
asked("to nobody", ["ASYNC_CALLBACK", "REJECTION_DROPPED"], "call(save)");
