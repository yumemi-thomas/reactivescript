// Programs aimed at the shape of the tree (spec/02 §1): every kind of node, each place in one that holds another, and every
// construct that binds a name, with a name of the same spelling outside it. The scenarios and the ports reach most of it
// by accident; a walk that skips `finally`, an `await`'s start value or a `catch`'s name changed nothing there.
// `node ref/crate.ts --nodes` compares the crate with ref/ on them (with `--lower` and `--project` too), and
// `--requests` writes them for ref/compare.mjs. compiler/src/visit.rs's tests check the walk itself, node by node.

export type NodeReq = { id: string; entry: string; files: Record<string, string> };
const API = `export fn save(x: any): Promise<string> rejects(Error)
export fn log(...xs: any[]): void
export pure fn get(x: any): Promise<string> rejects(Error)
export pure fn pick(x: any, f: (x: any) => any): any
export pure fn mark(x: any): string
export fn sync(x: any): void
export const K: string
`;
const HEAD = `import { save, log, get, pick, mark, sync, K } from "./api"\n`;

/** An expression with a hole, by the node kind and the part the hole is. */
const holes: [string, (h: string) => string][] = [
  ["un", h => `-(${h})`], ["not", h => `!(${h})`], ["typeof", h => `typeof (${h})`],
  ["bin.l", h => `(${h}) + 1`], ["bin.r", h => `1 + (${h})`], ["and.r", h => `on && (${h})`], ["or.l", h => `(${h}) ?? note`],
  ["if.c", h => `(${h}) ? 1 : 2`], ["if.t", h => `on ? (${h}) : 2`], ["if.f", h => `on ? 1 : (${h})`],
  ["tpl", h => "`a${" + h + "}b`"], ["tpl.2", h => "`${on}${" + h + "}`"],
  ["member", h => `(${h}).t`], ["member?", h => `(${h})?.t`], ["index.o", h => `(${h})[0]`], ["index.i", h => `xs[${h}]`], ["index?.i", h => `xs?.[${h}]`],
  ["call.arg", h => `mark(${h})`], ["call.arg2", h => `pick(1, ${h})`], ["call.f", h => `(${h})()`], ["method.o", h => `(${h}).trim()`], ["method.arg", h => `xs.indexOf(${h})`],
  ["iter", h => `xs.map((x) => (${h}))`], ["arr", h => `[1, ${h}]`], ["arr.spread", h => `[...xs, ...[${h}]]`], ["rec", h => `{ a: ${h} }`], ["rec.spread", h => `{ a: 1, ...{ b: ${h} } }`],
  ["fn", h => `(k) => (${h})`], ["fn.stmts", h => `() => { log(${h}) }`], ["fn.ret", h => `() => { return ${h} }`],
  ["peek", h => `peek (${h})`], ["latest", h => `latest (${h})`], ["pending?", h => `pending? (${h})`], ["pre.init", h => `pre note -> (${h})`],
  ["await", h => `await get(${h})`], ["await.init", h => `await get(1) -> (${h})`], ["await*", h => `await* get(${h})`],
  ["catch.e", h => `get(${h}) catch (w) => w`], ["catch.alt", h => `await get(1) catch (w) => (${h})`], ["catch.alt, no name", h => `await get(1) catch => (${h})`],
  ["throw", h => `on ? 1 : throw Bad(${h})`], ["draft.seed", h => `draft([${h}]) { d[0] := 1 }`], ["draft.body", h => `draft({ a: 1 }) { d.a := ${h} }`], ["draft.seg", h => `draft([1]) { d[${h}] := 2 }`],
];
/** Kinds whose part is an operand: ref/compile/emit.ts writes an arrow there without its parentheses, which is no JavaScript
 *  (`-() => x`). The crate prints it right; nobody writes it, so these are left out. */
const operand = new Set(["un", "not", "typeof", "bin.l", "bin.r", "and.r", "or.l", "if.c", "member", "member?", "index.o", "method.o"]);
/** What is put in the hole: a source, a use of a context, an `await`, a call of an imported fn, a nested closure's read. */
const fills: [string, string][] = [["read", "note"], ["field", "box.a"], ["use", "use Theme"], ["await", "await get(note)"], ["call", "mark(note)"], ["closure", "() => note"], ["pre", "pre note"]];

/** Every construct that binds `note`, the name of a source outside it, and a read after it, which is the source's again. */
const binders: [string, string][] = [
  ["let", `let note = 1\n    log(note)`],
  ["let, its own value", `let note = note + "x"\n    log(note)`],
  ["let in a block", `if (on) { let note = 1\n      log(note) }\n    log(note)`],
  ["let after a read", `log(note)\n    let q = note\n    log(q)`],
  ["destructured let", `let { a, note } = { a: 1, note: 2 }\n    log(note, a)`],
  ["let of an await", `let note = await save(1)\n    log(note)`],
  ["for", `for (const note of xs) { log(note) }\n    log(note)`],
  ["for over itself", `for (const note of [note]) { log(note) }`],
  ["try catch", `try { save(1) } catch (note) { log(note) }\n    log(note)`],
  ["try catch finally", `try { log(1) } catch (note) { log(note) } finally { log(note) }`],
  ["finally alone", `try { await save(1) } finally { log(note) }`],
  ["expression catch", `let r = await save(1) catch (note) => note.message\n    log(r, note)`],
  ["expression catch, the awaited", `let r = await save(note) catch (note) => note.message\n    log(r)`],
  ["closure", `log((note) => note)\n    log(note)`],
  ["closure, statements", `let f = (note) => { log(note) }\n    f(1)\n    log(note)`],
  ["closure, a later parameter", `let f = (a, note) => a + note\n    log(f(1, 2))`],
  ["draft", `let r = draft({ a: 1 }) { d.a := 2 }\n    log(r, d)`],
  ["inline action", `action { let note = await save(1)\n      log(note) }\n    log(note)`],
];
/** A statement with a hole, by kind and part. */
const stmts: [string, (h: string) => string][] = [
  ["write.e", h => `out := ${h}`], ["write.seg", h => `xs[${h}] := 1`], ["write.seg.deep", h => `box.l[${h}].t := 1`], ["guess.e", h => `guess out := ${h}`], ["guess.seg", h => `guess xs[${h}] := 1`],
  ["functional write", h => `out := x => ${h}`], ["let", h => `let r = ${h}\n    log(r)`], ["expr", h => `log(${h})`], ["if.c", h => `if (${h}) { log(1) }`], ["if.t", h => `if (on) { log(${h}) }`], ["if.f", h => `if (on) { log(1) } else { log(${h}) }`],
  ["for.e", h => `for (const x of [${h}]) { log(x) }`], ["for.body", h => `for (const x of xs) { log(x, ${h}) }`], ["return", h => `return ${h}`], ["throw", h => `throw Bad(${h})`],
  ["try.body", h => `try { log(${h}) } catch (w) { log(w) }`], ["try.handler", h => `try { save(1) } catch (w) { log(${h}) }`], ["try.fin", h => `try { save(1) } finally { log(${h}) }`],
  ["action", h => `action { await save(1)\n      log(${h}) }`], ["after await", h => `await save(1)\n    log(${h})`],
];

/** Every block a statement can be in, with a hole for one; and the statements whose rules look for them in a block. */
const blocks: [string, (s: string) => string][] = [
  ["if", s => `if (on) { ${s} }`], ["else", s => `if (on) { log(1) } else { ${s} }`], ["for", s => `for (const x of xs) { ${s} }`], ["try", s => `try { ${s} } catch (w) { log(w) }`],
  ["catch", s => `try { save(1) } catch (w) { ${s} }`], ["finally", s => `try { save(1) } finally { ${s} }`], ["action", s => `action { ${s} }`], ["waited action", s => `action { await save(1)\n      ${s} }`],
  ["closure", s => `xs.forEach((x) => { ${s} })`], ["later closure", s => `setTimeout(() => { ${s} })`], ["returned closure", s => `return () => { ${s} }`],
];
const inBlock: [string, string][] = [
  ["write", `note := "w"`], ["write of itself", `note := note + "w"`], ["functional write", `note := v => v + "w"`], ["path write", `box.a := note`], ["indexed write", `xs[note] := 1`], ["guess", `guess note := "g"`],
  ["await", `await save(note)`], ["awaited let", `let r = await save(note)\n      note := r`], ["return", `return`], ["return closure", `return () => { log(note) }`], ["throw", `throw Bad(note)`],
  ["pending?", `log(pending? box.a, latest note)`], ["peek", `note := peek note`], ["call of an action", `other(note)`], ["cleanup", `onCleanup(() => { log(note) })`], ["refresh", `refresh q`], ["affects", `affects q`],
];

export function nodeRequests(): NodeReq[] {
  const out: NodeReq[] = [], seen = new Set<string>();
  const add = (id: string, main: string, lib?: string) => { const k = main + "\0" + lib; if (seen.has(k)) return; seen.add(k); out.push({ id: `nodes ${id}`, entry: lib ? "lib.rx" : "main.rx", files: { "api.d.rx": API, ...(lib ? { "lib.rx": lib } : { "main.rx": main }) } }); };
  const app = (decls: string, view: string, top = "") => `${HEAD}context Theme: string = "light"\nerror Bad(m) => m\n${top}export default component App(props: { n: number; e: string; pick: (x: any) => void }) {\n  source note := "a"\n  source out := "b"\n  source on := true\n  source d := 0\n  source xs := [1, 2]\n  source box := { a: "x", l: [{ t: 1 }] }\n${decls}\n${view}\n}\n`;
  const shown = (e: string) => `  loading fallback { <i /> } {\n    errored fallback { <b /> } { ${e} }\n  }`;
  // every expression kind, in an equation, a handler, an action, an effect, the view and an exported fn
  for (const [k, hole] of holes) for (const [f, fill] of fills) {
    if (f === "closure" && operand.has(k)) continue;
    const e = hole(fill), id = `${k} ${f}`;
    add(`eq ${id}`, app(`  q = ${e}`, shown(`<p>{mark(q)}</p>`)));
    // is it one value for good (E-10), and what does a server function reach through a fn (SF-3)
    add(`made ${id}`, app(`  fn inst(v) { source n := v\n    { n, v } }\n  q = ${e}\n  c = inst(q)`, shown(`<p>{mark(c.n)}</p>`)));
    if (f !== "await") add(`server fn through ${id}`, app(`  fn g(k) => ${e}\n  server fn f(a) { return g(a) }`, `  <p>{out}</p>`));
    add(`action ${id}`, app(`  action go() {\n    out := ${e}\n  }`, `  <button onClick={go}>{out}</button>`));
    if (f === "read" || f === "await" || f === "use") {
      add(`handler ${id}`, app("", `  <button onClick={() => { log(${e}) }}>{out}</button>`));
      add(`view ${id}`, app("", shown(`<p title={${e}}>{${e}}</p>`)));
      add(`effect ${id}`, app(`  effect (note) { log(${e}) }`, `  <p>{out}</p>`));
      add(`fn ${id}`, "", `${HEAD}context Theme: string = "light"\nerror Bad(m) => m\nexport fn f(note, on, xs, box) => ${e}\n`);
      add(`action lib ${id}`, "", `${HEAD}context Theme: string = "light"\nerror Bad(m) => m\nexport action go(note, on, xs, box) {\n  let r = ${e}\n  log(r)\n}\n`);
    }
  }
  // one kind inside another: the parts of a part
  for (const [k, outer] of holes) for (const [j, inner] of holes) { if (j.startsWith("fn") && operand.has(k)) continue; const e = outer(inner("note")); add(`nest ${k} ${j}`, app(`  q = ${e}`, shown(`<p>{mark(q)}</p>`))); }
  for (const [k, hole] of stmts) for (const [f, fill] of [...fills, ["binds", `note + d`]] as [string, string][]) {
    const s = hole(fill);
    add(`stmt ${k} ${f}`, app(`  action go() {\n    ${s}\n  }`, `  <button onClick={go}>{out}{xs[0]}{box.a}</button>`));
    add(`stmt handler ${k} ${f}`, app("", `  <button onClick={() => {\n    ${s}\n  }}>{out}{xs[0]}{box.a}</button>`));
    add(`stmt effect ${k} ${f}`, app(`  effect (on) {\n    ${s}\n  }`, `  <p>{out}{xs[0]}</p>`));
    add(`stmt lib ${k} ${f}`, "", `${HEAD}context Theme: string = "light"\nerror Bad(m) => m\nexport action go(note, out, on, xs, box, d) {\n    ${k.startsWith("write") || k.startsWith("guess") || k.startsWith("functional") ? `log(1)` : s}\n}\nexport fn each(note, on, xs, box, d) => (out) => {\n    ${k.startsWith("write") || k.startsWith("guess") || k.startsWith("functional") ? `log(${fill})` : s}\n}\n`);
  }
  for (const [k, s] of binders) for (const [w, tail] of [["", ""], [" then written", `\n    note := "z"`], [" then awaited", `\n    await save(note)\n    log(note)`]]) {
    add(`bind ${k}${w}`, app(`  action go() {\n    ${s}${tail}\n  }`, `  <button onClick={go}>{note}</button>`));
    add(`bind handler ${k}${w}`, app("", `  <button onClick={() => {\n    ${s}${tail}\n  }}>{note}</button>`));
    add(`bind effect ${k}${w}`, app(`  effect (on) {\n    ${s}${tail}\n  }`, `  <p>{note}</p>`));
    // in a block of its own: `let note` beside a parameter `note` is refused by JavaScript, and by nothing here
    add(`bind param ${k}${w}`, "", `${HEAD}export action go(note, xs, on, d) {\n    if (on) { ${s} }${tail.replace('note := "z"', "log(note)")}\n}\n`);
  }
  // each such statement in each block, and in a block of a block
  const two: typeof blocks = blocks.flatMap(([a, f]) => blocks.filter(([b]) => b !== a).map(([b, g]) => [`${a} ${b}`, (s: string) => f(g(s))] as (typeof blocks)[number]));
  for (const [b, wrap] of [...blocks, ...two]) for (const [k, s] of inBlock) {
    const body = wrap(s), top = `  source q = await get(1) -> ""\n  action other(x) { note := x }\n`, read = `<p>{note}{box.a}{xs[0]}</p>`;
    add(`block effect ${b} ${k}`, app(`${top}  effect (note, box) {\n    ${body}\n  }`, `  ${read}`));
    if (b.includes(" ") && b.split(" ").length > 2) continue;
    add(`block action ${b} ${k}`, app(`${top}  action go() {\n    ${body}\n  }`, `  <button onClick={go}>${read}</button>`));
    add(`block handler ${b} ${k}`, app(top, `  <button onClick={() => {\n    ${body}\n  }}>${read}</button>`));
  }
  // the parts of the view and of a region, and the names each binds
  const views: [string, string][] = [
    ["if", `if note { <p>{out}</p> } else { <b>{note}</b> }`], ["if decls", `if on {\n    q = note\n    <p>{q}</p>\n  } else {\n    r = out\n    <b>{r}</b>\n  }`],
    ["for", `for note in xs { <p>{note}</p> }\n  <b>{note}</b>`], ["for decls", `for note in xs {\n    q = mark(note)\n    <p>{q}</p>\n  }`], ["for xs", `for x in [note] { <p>{x}</p> }`],
    ["loading on", `loading on(note) fallback { <i>{out}</i> } { <p>{await get(note)}</p> }`], ["loading fallback", `loading fallback { <i>{note}</i> } { <p>{await get(1)}</p> }`], ["loading decls", `loading fallback { <i /> } {\n    q = await get(note)\n    <p>{q}</p>\n  }`],
    ["errored name", `loading fallback { <i /> } {\n    errored fallback (note) { <b>{note.message}</b> } { <p>{await get(note)}</p> }\n  }`], ["errored fallback", `loading fallback { <i /> } {\n    errored fallback { <b>{note}</b> } { <p>{await get(1)}</p> }\n  }`],
    ["attrs", `<p title={note} class={{ a: note }} onClick={() => { log(note) }}>{note}</p>`], ["spread attr", `<p {...{ title: note }} />`], ["style", `<style media={note}>{out}</style>`], ["nested", `<p><b>{note}<i>{out}</i></b></p>`],
    ["braced if", `<p>{if note { <b>{out}</b> }}</p>`], ["braced for", `<p>{for note in xs { <b>{note}</b> }}</p>`], ["component", `<Row note={note} on={on} />`], ["component key", `<Row key={note} note={note} on={on} />`], ["component children", `<Row note={1} on={on}>{note}</Row>`],
    ["component handler", `<Row note={1} on={on} save={() => { note := "c" }} />`], ["text", `<p>plain {note} text</p>`],
  ];
  const row = `component Row(p: { note: any; on: boolean; save?: () => void; children?: any }) {\n  <p onClick={() => { p.save() }}>{p.note}{p.children}</p>\n}\n`;
  for (const [k, v] of views) add(`view ${k}`, app("", `  ${v}`, row));
  const decls: [string, string][] = [
    ["fn params", `  fn f(note) => note + 1`], ["fn body", `  fn f(a) { b = a + note; b }`], ["fn body shadows", `  fn f(a) { note = a + 1; note }`], ["deferred", `  deferred q = note`],
    ["effect changes", `  effect changes (note) { log(note) }`], ["effect let", `  effect (note) { let note = 1\n    log(note) }`], ["provide", `  provide Theme = note`], ["server fn", `  server fn f(note) { return note }`], ["server fn captured", `  server fn f(a) { return note }`],
    ["row list", `  rows = for x in xs { y = x + d; y }`], ["row list shadows", `  rows = for note in xs { y = note + 1; y }`], ["keyed source", `  source rows key id = await get(note) -> []`], ["source of a source", `  source q := note`], ["derived source", `  source q = note`],
    ["source question", `  source q = await get(note) -> note`], ["action params", `  action f(note) { log(note)\n    out := note }`], ["error", `  action f() { throw Bad(note) }`], ["destructured eq", `  { a, ...rest } = box\n  q = rest`], ["two reads", `  q = note + note + out`],
    ["computed key", `  q = { [K]: note }`], ["computed key, not imported", `  q = { [note]: 1 }`], ["fn of a fn", `  fn f(a) => (note) => a + note`], ["effect of a list", `  effect (xs) { xs.forEach(note => log(note)) }`], ["effect cleanup", `  effect (note) { log(note)\n    return () => { log(note) } }`],
    ["on flush", `  action f() { onFlush(() => { note := "x" })\n    await save(1) }`], ["refresh", `  source q = await get(note) -> ""\n  action f() { await save(1)\n    refresh q }`], ["affects", `  source q = await get(note) -> ""\n  action f() { affects q\n    await save(1) }`],
  ];
  for (const [k, d] of decls) for (const use of [`<p>{note}</p>`, `<button onClick={() => { note := "n" }}>{note}</button>`]) add(`decl ${k} ${use.length}`, app(d, `  ${use}`));
  add("provider reads the parent context", `context c: number = 0
component P(props: { children: View }) {
  provide c = (use c) + 1
  <b>{props.children}</b>
}
component Leaf() { <i>{use c}</i> }
export default component App() { <P><Leaf /></P> }`);
  return out;
}
