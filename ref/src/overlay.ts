// 09 MO-8y (2026-11-29): a project's declaration of a package is read **over** the declaration below it (the package's
// own, a shared one, a generated draft — MO-8k's places 2 to 4), row by row. An `export` row of the project's file is the
// export's row, whole; an `extend` row adds words to the row below and restates nothing of it; every export the file
// does not name keeps the row below. `compiler/src/overlay.rs` is the same, function for function.
//
//   export context queryClient
//   extend component QueryClientProvider provides(queryClient)
//   extend fn useQuery: { data: pending fails(Error) } uses(queryClient)
//   extend fn useMutation(options: { onSuccess: handler })
//   extend pure fn useQueryClient
//
// The words are applied to the row as the parser read it (the row's types stay the library's: nothing is written out,
// so nothing is restated and TypeScript holds what it held).
import { Cursor, EVERY_FIELD, ParseError, closes, contextNames, fieldName, isGenerated, memberKey, memberSplit, members, parseClasses, parseDeclarations, type JsDecl } from "./parse.ts";
import { declarationBelow, isPrintedSignature } from "./modules.ts";

type Word = "handler" | "pure" | { catches: string[] | "*" };
type Place = { name: string; ref: boolean; draft: boolean; handler: boolean; fields: [string, Word][] };
export type Extend = { comp: boolean; name: string; start: number; end: number; line: number; pure: boolean; places: Place[]; held: [string, boolean, string[]][]; io: string[]; rejects?: string[]; instantiates: boolean; uses: string[]; provides: string[]; fails: string[]; nests?: { kids: string; inside: string }; renders?: string };

const FORM = "an `extend` row adds words to the row the declaration below has for the export and restates nothing of it: `extend pure fn name`, `extend fn name(ref options, done: handler, options: { onSuccess: handler }): { data: pending fails(Error); refetch: io } rejects(E) instantiates uses(c)`, `extend component Name(props: { onChange: handler; format: pure; children: catches(E) }) uses(c) provides(c) fails(E)` (09 MO-8y)";

function dotted(c: Cursor, what: string): string {
  let name = c.ident() ?? c.fail(what);
  while (c.peek() === ".") { c.i++; name += "." + (c.ident() ?? c.fail(what)); }
  return name;
}
/** `{ a: word; b: word }` after its `{`: each field with the one word it is given. `comp`: a component's props. */
function fields(c: Cursor, comp: boolean): [string, Word][] {
  const out: [string, Word][] = [];
  for (;;) {
    c.ws();
    if (c.eat("}")) return out;
    // N8-2 (2026-12-03): \`[key: string]: handler\` — the record's index signature, every field it does not name
    let name: string;
    if (!comp && c.peek() === "[") { const end = closes(c.src, c.i); if (end === undefined) c.fail(FORM); c.i = end!; name = EVERY_FIELD; } else name = c.ident() ?? c.fail(FORM);
    c.ws(false); c.eat("?"); c.ws(false); c.expect(":"); c.ws(false);
    let word: Word;
    if (c.keyword("handler")) word = "handler";
    else if (comp && c.keyword("pure")) word = "pure";
    else if (comp && c.keyword("catches")) { c.ws(false); c.expect("("); c.ws(); const classes = c.eat("*") ? "*" as const : parseClasses(c) ?? "*" as const; c.ws(); c.expect(")"); word = { catches: classes }; }
    else c.fail(comp ? "a prop of an `extend` row has one word and no type: `handler`, `pure` or `catches(E)` (09 MO-8y)" : "a field of a parameter in an `extend` row has the word `handler` and no type (09 MO-8y)");
    out.push([name, word]);
    c.ws(false);
    if (!c.eat(";") && !c.eat(",") && c.peek() !== "\n") { c.ws(); c.expect("}"); return out; }
  }
}
/** One `extend` row, the cursor on its `extend`. */
function parseExtend(c: Cursor): Extend {
  const row0 = c.i, line = c.line;
  c.keyword("extend"); c.ws(false);
  const e: Extend = { comp: false, name: "", start: row0, end: row0, line, pure: c.keyword("pure"), places: [], held: [], io: [], instantiates: false, uses: [], provides: [], fails: [] };
  c.ws(false);
  if (c.keyword("component")) { e.comp = true; if (e.pure) c.fail(FORM); }
  else if (!c.keyword("fn") && !c.keyword("class")) c.fail(FORM);   // (SV-7a, 2026-12-03: \`extend class C\`, a class's row — its constructor's, which takes a fn's words)
  c.ws(false);
  e.name = dotted(c, FORM);
  c.ws(false);
  if (c.eat("(")) {
    for (;;) {
      c.ws();
      if (c.eat(")")) break;
      const p: Place = { name: "", ref: false, draft: false, handler: false, fields: [] };
      // (a parameter named `ref` or `draft` stays a name: the word is one before a name)
      if (!e.comp) for (const w of ["ref", "draft"] as const) {
        const save = c.i;
        if (c.keyword(w)) { c.ws(false); if (c.peekIdent() !== null) { p[w] = true; break; } c.i = save; }
      }
      if (!e.comp && !p.ref && !p.draft) c.eat("...");   // (R9-2, 2026-12-04: `...args`, a rest parameter written as the row writes it — the same place as `args`)
      p.name = c.ident() ?? c.fail(FORM);
      c.ws(false); c.eat("?"); c.ws(false);
      if (c.eat(":")) {
        c.ws();
        if (c.eat("{")) p.fields = fields(c, e.comp);
        else if (!e.comp && c.keyword("handler")) p.handler = true;
        else c.fail("a parameter of an `extend` row has no type: a word before its name (`ref options`, `draft list`), `handler` after it (`done: handler`), or the fields that take `handler` (`options: { onSuccess: handler }`) (09 MO-8y)");
      } else if (!p.ref && !p.draft) c.fail("a parameter an `extend` row names is given a word: `ref options`, `draft list`, `done: handler`, `options: { onSuccess: handler }` (09 MO-8y)");
      e.places.push(p);
      c.ws();
      if (!c.eat(",")) { c.ws(); c.expect(")"); break; }
    }
    c.ws(false);
  }
  if (!e.comp && c.eat(":")) {
    c.ws();
    if (!c.eat("{")) c.fail("the result of an `extend` row is the fields that wait or fail where they are read and the functions that do something, `: { data: pending fails(Error); refetch: io }` (09 MO-10m, MO-10b, MO-8y) — any other word of a result is written in the row whole, `export fn …`");
    for (;;) {
      c.ws();
      if (c.eat("}")) break;
      const name = c.ident() ?? c.fail(FORM);
      c.ws(false); c.eat("?"); c.ws(false); c.expect(":"); c.ws(false);
      if (c.keyword("io")) { e.io.push(name); c.ws(false); if (!c.eat(";") && !c.eat(",") && c.peek() !== "\n") { c.ws(); c.expect("}"); break; } continue; }
      let pending = false, fails: string[] = [], any = false;
      for (;;) {
        c.ws(false);
        if (c.keyword("pending")) pending = true;
        else if (c.keyword("fails")) { c.ws(false); c.expect("("); c.ws(); fails = parseClasses(c) ?? ["Error"]; c.ws(); c.expect(")"); }
        else break;
        any = true;
      }
      if (!any) c.fail("a field of the result in an `extend` row has `pending`, `fails(E)` or both, or `io` (a function of the result that does something), and no type (09 MO-10m, MO-10b, MO-8y)");
      e.held.push([name, pending, fails]);
      c.ws(false);
      if (!c.eat(";") && !c.eat(",") && c.peek() !== "\n") { c.ws(); c.expect("}"); break; }
    }
  }
  for (;;) {
    c.ws(false);
    if (!e.comp && c.keyword("rejects")) { c.ws(false); c.expect("("); e.rejects = parseClasses(c) ?? ["Error"]; c.ws(); c.expect(")"); }
    else if (!e.comp && c.keyword("instantiates")) e.instantiates = true;
    else if (c.keyword("uses")) { c.ws(false); e.uses.push(...contextNames(c)); }
    else if (c.keyword("provides")) { c.ws(false); e.provides.push(...contextNames(c)); }
    else if (e.comp && c.keyword("fails")) { c.ws(false); c.expect("("); e.fails.push(...(parseClasses(c) ?? ["Error"])); c.ws(); c.expect(")"); }
    else if (!e.comp && c.keyword("nests")) {
      c.ws(false); c.expect("("); c.ws();
      const kids = c.ident() ?? c.fail("nests(children in component) (MO-11i)"); c.ws();
      if (!c.keyword("in")) c.fail("nests(children in component) (MO-11i)");
      c.ws(); const inside = c.ident() ?? c.fail("nests(children in component) (MO-11i)"); c.ws(); c.expect(")");
      e.nests = { kids, inside };
    }
    else if (!e.comp && c.keyword("renders")) { c.ws(false); c.expect("("); c.ws(); e.renders = dotted(c, "renders(H): H is a component the declaration has (MO-11u)"); c.ws(); c.expect(")"); }
    else break;
  }
  c.ws(false);
  if (!c.eof() && c.peek() !== "\n") c.fail(FORM);
  e.end = c.i;
  if (!e.pure && !e.places.length && !e.held.length && !e.io.length && !e.rejects && !e.instantiates && !e.uses.length && !e.provides.length && !e.fails.length && !e.nests && e.renders === undefined) { c.i = row0; c.fail(`\`extend\` of ${e.name} adds no word — ${FORM}`); }
  return e;
}
/** A declaration file's `extend` rows, and its text with each of them blank (every other character where it was, so a
 *  row's line is the file's). A file with none is given back as it is. */
export function split(src: string): { text: string; extends: Extend[] } {
  if (!src.includes("extend")) return { text: src, extends: [] };
  const out: Extend[] = []; let text = src;
  for (let at = 0; at < src.length;) {
    const n = src.indexOf("\n", at), lineEnd = n < 0 ? src.length : n;
    let i = at; while (i < lineEnd && (src[i] === " " || src[i] === "\t")) i++;
    if ((!out.length || out[out.length - 1].end <= i) && /^extend[ \t]/.test(src.slice(i, i + 7))) {
      const c = new Cursor(src); c.rows = true; c.i = i;
      const e = parseExtend(c);
      const other = out.find(x => x.name === e.name);
      if (other) { c.i = i; c.fail(`${e.name} is extended again: an export has one \`extend\` row, with every word it adds (it has one on line ${other.line}) (09 MO-8y)`); }
      text = text.slice(0, i) + src.slice(i, e.end).replace(/[^\n]/g, " ") + text.slice(e.end);
      out.push(e);
    }
    at = lineEnd + 1;
  }
  return { text, extends: out };
}

type FnRow = Extract<JsDecl, { kind: "fn" }>;
const written = (t: string | undefined): string[] | undefined => { const x = t?.trim(); return x && x.length >= 2 && x.startsWith("{") && x.endsWith("}") ? members(x.slice(1, -1)).flatMap(f => { const m = memberSplit(f); return m ? [memberKey(m[0])] : []; }) : undefined; };
/** The words of `e` put on `row`, the row below. `comps`: the components the two files declare (`renders(H)`). A message
 *  where the row cannot take them. */
function apply(row: JsDecl, e: Extend, comps: string[]): string | undefined {
  const name = e.name;
  if (row.kind === "fn" && !e.comp) {
    const r = row as FnRow;
    r.line = e.line;
    if (e.pure) r.pure = true;
    let refs = r.refs ? [...r.refs] : r.params.map(() => false);
    let draftArgs = r.draftArgs ? [...r.draftArgs] : [];
    let cbs = r.cbs ? [...r.cbs] : undefined;
    for (const p of e.places) {
      const i = r.params.findIndex(n => n.replace(/^\.\.\./, "") === p.name);
      if (i < 0) return `extend fn ${name}: the row below has no parameter ${p.name} (it has ${r.params.length ? r.params.join(", ") : "none"})`;
      if (p.ref) { while (refs.length < r.params.length) refs.push(false); refs[i] = true; }
      if (p.draft && !draftArgs.includes(i)) { draftArgs.push(i); draftArgs.sort((a, b) => a - b); }
      if (p.handler || p.fields.length) {
        // a record written out says its fields: one it has not is a word that checks nothing
        const w = written(r.ptypes?.[i]);
        const every = !!w?.includes(EVERY_FIELD);   // (N8-2: a record with an index signature has every name; \`[key: string]\` is the index signature's)
        for (const [f] of p.fields) if (w && !w.includes(f) && !(every && f !== EVERY_FIELD)) return `extend fn ${name}: the row below types ${p.name} as a record with ${f === EVERY_FIELD ? "no index signature (`[key: string]: …`)" : `no field ${f}`} (it has ${w.join(", ")})`;
        cbs ??= []; while (cbs.length < r.params.length) cbs.push(null);
        const [whole, fs] = cbs[i] ?? [false, []]; const all = [...fs];
        for (const [f] of p.fields) if (!all.includes(f)) all.push(f);
        // N8-2: an index signature's word does not reach a field the record names without it
        if (p.fields.some(([f]) => f === EVERY_FIELD)) for (const k of w ?? []) if (k !== EVERY_FIELD && !all.includes(k) && !all.includes(`!${k}`)) all.push(`!${k}`);
        cbs[i] = [whole || p.handler, all];
      }
    }
    if (r.pure && draftArgs.length) return `extend fn ${name}: a fn that changes what it is given (\`draft ${r.params[draftArgs[0]].replace(/^\.\.\./, "")}\`) is not \`pure\` (MO-10i)`;
    const shape = r.shape ?? "value";
    let held = r.held ? [...r.held] : [];
    const ioParts = [...(r.ioParts ?? [])];
    if (e.held.length || e.io.length) {
      const w = written(r.ret);
      if (shape === "ref" || shape === "comp" || (typeof shape === "object" && "items" in shape)) return `extend fn ${name}: the result below is no record — a field that waits or fails where it is read is a field of the result's record (09 MO-10m); any other word of a result is written in the row whole, \`export fn ${name}(…)\``;
      for (const [f, pending, fails] of e.held) {
        if (w && !w.includes(f)) return `extend fn ${name}: the row below types the result as a record with no field ${f} (it has ${w.join(", ")})`;
        held = held.filter(h => h[0] !== f); held.push([f, pending, [...fails]]);
      }
      for (const f of e.io) {
        if (w && !w.includes(f)) return `extend fn ${name}: the row below types the result as a record with no field ${f} (it has ${w.join(", ")})`;
        if (!ioParts.includes(f)) ioParts.push(f);
      }
    }
    if (e.rejects) r.rejects = [...e.rejects];
    const uses = [...(r.uses ?? [])]; for (const c of e.uses) if (!uses.includes(c)) uses.push(c);
    if (e.provides.length || e.nests) {
      if (shape !== "comp") return `extend fn ${name}: only a fn that hands back a Component provides a context to what it renders, or nests it (MO-12c, MO-11i) — the row below hands back none`;
      const provides = [...(r.provides ?? [])]; for (const c of e.provides) if (!provides.includes(c)) provides.push(c);
      if (provides.length) r.provides = provides;
      if (e.nests) r.nests = { ...e.nests };
    }
    if (e.renders !== undefined) {
      if (shape === "comp") return `renders(${e.renders}) on fn ${name}: a fn that hands back a Component renders what it is given inside the component it makes (MO-11f) — leave the word out`;
      if (!comps.includes(e.renders)) return `renders(${e.renders}) on fn ${name}: neither this file nor the declaration below declares a component ${e.renders} (MO-11u)`;
      r.renders = e.renders;
    }
    if (e.instantiates || e.uses.length) r.makes = true;
    if (uses.length) r.uses = uses;
    if (held.length) r.held = held;
    if (ioParts.length) r.ioParts = ioParts;
    if (cbs?.some(x => x)) r.cbs = cbs;
    if (draftArgs.length) r.draftArgs = draftArgs;
    const instantiates = !!r.instantiates || e.instantiates || refs.some(Boolean) || uses.length > 0 || held.length > 0 || ioParts.length > 0 || (r.pure && r.renders !== undefined);
    if (instantiates) { r.refs = refs; r.shape = shape; r.instantiates = true; }
    return undefined;
  }
  if (row.kind === "comp" && e.comp) {
    row.line = e.line;
    row.props = row.props.map(p => ({ ...p }));
    for (const p of e.places) for (const [f, w] of p.fields) {
      let x = row.props.find(y => y.name === f);
      // a row that writes its props out, and names no type for them, says its props: one it has not is a word that checks
      // nothing (2026-11-30, the third review's R3-1; a type the row names is asked by rx-tsc, TY-6g)
      if (!x && row.propsType === undefined && row.props.length) return `extend component ${name}: the row below writes its props out, and has no prop ${f} (it has ${row.props.map(y => y.name).join(", ")})`;
      if (!x) { x = { name: f, optional: true, component: false }; row.props.push(x); }
      if ((w === "handler" || w === "pure") && (x.render || x.component)) return `extend component ${name}: the row below types ${f} as a ${x.render ? "render prop" : "component"} — it is called as one, and takes no \`handler\` or \`pure\` (MO-10g)`;
      if (w === "handler") { x.callback = true; delete x.pure; delete x.pureWord; }
      else if (w === "pure") { delete x.callback; x.pure = true; x.pureWord = true; }
      else x.catches = w.catches === "*" ? "*" : [...w.catches];
    }
    const add = (to: string[] | undefined, more: string[]) => { const out = [...(to ?? [])]; for (const c of more) if (!out.includes(c)) out.push(c); return out; };
    if (e.uses.length) row.uses = add(row.uses, e.uses);
    if (e.provides.length) row.provides = add(row.provides, e.provides);
    if (e.fails.length) row.fails = add(row.fails, e.fails);
    return undefined;
  }
  return `extend ${e.comp ? "component" : "fn"} ${name}: the row below is ${row.kind === "fn" ? "a fn's: `extend fn`" : row.kind === "comp" ? "a component's: `extend component`" : "no fn's and no component's: only those take words"} (09 MO-8y)`;
}

/** What a declaration file reads as: its rows, how many of them are its own (`own`: the file's `export` rows and the rows
 *  its `extend` rows made, their lines the file's; the rest are the rows below, as that file has them), and the
 *  declaration below with whether it is a generated draft. */
export type Declared = { rows: JsDecl[]; own: number; below?: { file: string; drafted: boolean }; /** the exports the file has an `extend` row of (N7-1: where a word the row lacks is written) */ extended?: string[]; /** each one's row as written (re-check 15: a word it lacks is printed merged into it) */ extendedRows?: Record<string, string>; /** MO-8y, MO-15c: from which of `rows` on they are a generated draft's — below a project's declaration where that is a draft, and after a `//@ drafted below` line of the file (or of the one below) */ draftedFrom?: number };
/** MO-15c (2026-12-01): `//@ drafted below` — the rows after this line are rx-declare's draft as it wrote them (a shared
 *  declaration keeps the draft's rows it says nothing more of): drafted, as a generated draft's are (MO-8l). The line it is
 *  on (1-based). The crate's `drafted_below`. */
export const draftedBelow = (text: string): number | undefined => { const i = text.split("\n").findIndex(l => l.trim() === "//@ drafted below"); return i < 0 ? undefined : i + 1; };

/** MO-8y: the declaration below a project's (`<dir>/rx-types/<spec>.d.rx`): MO-8k's places 2 to 4, found from the folder
 *  that holds `rx-types/`. Undefined for any other file, and where nothing is below. */
export function below(file: string, read: (path: string) => string | undefined): string | undefined {
  const segs = file.split("/"); const at = segs.lastIndexOf("rx-types");
  if (at < 0 || at + 1 >= segs.length || segs.slice(0, at).includes("node_modules")) return undefined;
  const rest = segs.slice(at + 1).join("/"); if (!rest.endsWith(".d.rx")) return undefined;
  return declarationBelow([...segs.slice(0, at), "rx-types.rx"].join("/"), rest.slice(0, -".d.rx".length), read);
}

const named = (d: JsDecl): d is Exclude<JsDecl, { kind: "import" | "host" }> => d.kind !== "import" && d.kind !== "host";
/** A declaration file as the checker reads it (MO-8y): alone, or — a project's declaration of a package with one below
 *  it — over that one. `text`: the file's. An `extend` row with nothing below, or in any other file, is an error. */
export function declared(file: string, text: string, read: (path: string) => string | undefined): Declared {
  const { text: ownText, extends: extend } = split(text);
  const rows = parseDeclarations(ownText);
  const baseFile = below(file, read); const baseText = baseFile === undefined ? undefined : read(baseFile);
  const failAt = (e: Extend, msg: string): never => { const c = new Cursor(text); c.i = e.start; return c.fail(msg); };
  if (baseFile === undefined || baseText === undefined || isPrintedSignature(baseText)) {
    // MO-15c (2026-12-02, round C2): a shared declaration's `extend` rows name rows of its own draft, the rows after its
    // `//@ drafted below` — words over the draft's row, which restate none of its types. The crate's `declared`.
    const at = draftedBelow(text);
    if (at !== undefined && extend.length) {
      const comps = rows.flatMap(d => d.kind === "comp" ? [d.name] : []);
      let all = [...rows];
      for (const e of extend) {
        const k = e.comp ? "component" : "fn";
        if (e.line >= at) failAt(e, `extend ${k} ${e.name}: an \`extend\` row of this file is written above its \`//@ drafted below\`, over a row of the draft (09 MO-15c)`);
        if (all.some(d => named(d) && d.name === e.name && d.line < at)) failAt(e, `${e.name} has an \`export\` row above this file's draft, which is its row, whole: the words go there (09 MO-8y)`);
        const row = all.find(d => named(d) && d.name === e.name && d.line >= at);
        if (!row) return failAt(e, `extend ${k} ${e.name}: the draft below this file's \`//@ drafted below\` has no row for ${e.name} — write the row whole, \`export ${k} ${e.name}(…)\` (09 MO-8y)`);
        const copy = structuredClone(row);
        const bad = apply(copy, e, comps); if (bad !== undefined) failAt(e, bad);
        all = [...all.filter(d => d !== row), copy];
      }
      all = all.map((d, i) => [d, i] as const).sort((a, b) => a[0].line - b[0].line || a[1] - b[1]).map(x => x[0]);
      return { rows: all, own: all.length, draftedFrom: all.filter(d => d.line < at).length };
    }
    const e = extend[0];
    if (e) { const k = e.comp ? "component" : "fn"; failAt(e, `extend ${k} ${e.name}: no declaration is below this file — an \`extend\` row adds words to the row a package's own declaration, a shared one or a generated draft has (09 MO-8k, MO-8y; drafts are written by rx-tsc, the Vite plugin and the editor before the program is read). Write the row whole, \`export ${k} ${e.name}(…)\``); }
    const m = draftedBelow(text);
    return { rows, own: rows.length, ...(m === undefined ? {} : { draftedFrom: rows.filter(d => d.line < m).length }) };
  }
  let theirs: JsDecl[];
  // (the declaration below as it reads alone: a shared one's `extend` rows over its own draft, MO-15c)
  try { theirs = declared(baseFile, baseText, () => undefined).rows; } catch (x) { if (x instanceof ParseError) throw Object.assign(new ParseError(`${baseFile}: ${x.message}`), { code: x.code, file: baseFile }); throw x; }
  const comps = [...rows, ...theirs].flatMap(d => d.kind === "comp" ? [d.name] : []);
  const made: JsDecl[] = [];
  for (const e of extend) {
    const k = e.comp ? "component" : "fn";
    if (rows.some(d => named(d) && d.name === e.name)) failAt(e, `${e.name} has an \`export\` row in this file, which is its row, whole: the words go there (09 MO-8y)`);
    const row = theirs.find(d => named(d) && d.name === e.name);
    if (!row) return failAt(e, `extend ${k} ${e.name}: ${baseFile} has no row for ${e.name} — write the row whole, \`export ${k} ${e.name}(…)\` (09 MO-8y)`);
    const copy = structuredClone(row);
    const bad = apply(copy, e, comps); if (bad !== undefined) failAt(e, bad);
    made.push(copy);
  }
  // the file's rows in the file's order
  const own = [...rows, ...made].map((d, i) => [d, i] as const).sort((a, b) => a[0].line - b[0].line || a[1] - b[1]).map(x => x[0]);
  const names = new Set(own.flatMap(d => named(d) ? [d.name] : []));
  const kept = theirs.filter(d => named(d) && !names.has(d.name)), drafted = isGenerated(baseFile), m = draftedBelow(baseText);
  const draftedFrom = drafted ? own.length : m === undefined ? undefined : own.length + kept.filter(d => d.line < m).length;   // (MO-15c)
  return { rows: [...own, ...kept], own: own.length, below: { file: baseFile, drafted }, extended: extend.map(e => e.name), extendedRows: Object.fromEntries(extend.map(e => [e.name, text.slice(e.start, e.end).trim()])), ...(draftedFrom === undefined ? {} : { draftedFrom }) };
}
