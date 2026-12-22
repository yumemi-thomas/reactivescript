// Types written every way RX's words can stand in them, right and wrong: `key`, `keyed`, `tracked`, `handler`, `draft`, `io`,
// `ref`, `pending`, `fails(…)` before a function type, a name, a literal and a group, in each place a declaration row, a
// native parameter, an alias and a component's props write a type. The two compilers read types by different means (a tree
// in the crate, the text here), so each shape is a question to both. And the other way: a text that only looks like one of
// those words, inside a literal or as a field's name, says what any other text there says.
// `node ref/crate.ts --types` compares them; ref/literals.ts changes the literals' text and expects nothing else to change.
export type Request = { id: string; entry: string; files: Record<string, string> };

const WORDS = ["key", "keyed", "tracked", "handler", "draft", "io", "ref", "pending", "fails(Error)", "keyed tracked", "keyed handler", "pending fails(Error)"];
// what a word marks
const MARKED = ["(x: string) => void", "<T>(x: T) => T", "((x: string) => void)", "() => Promise<number>", "F", "string", '"handler (x) => y"', "{ a: number }", "[number, (x: string) => void]", "string[]"];
// where a type stands inside another: `_` is the marked type
const PLACES = ["_", "{ a: _ }", "{ a?: _; b: number }", "{ readonly a: _, b?: string }", '{ "a-b": _ }', '{ "a: b": _ }', "{\n  a: _\n  b: number\n}", "{ a: { b: _ } }", "{ a: _ } & { b: number }", "{ b: number } & { a?: _ }", "{ a: _ } | undefined", "{ a: _ } | { a: _ }", "{ a: _ } | { a: number }",
  "(x: _) => void", "(x?: _, ...y: any[]) => void", "(x: string) => _", "{ m(x: _): void }", "{ m(x: string): _ }", "[_, number]", "[a: _, b?: string]", "readonly [_]", "Array<_>", "Record<string, _>", "{ [k: string]: _ }", "(_) | null", "(_)[]", "string | _", "{ a: string; /* note: _ */ b: number }"];
const row = (t: string) => `export type F = (x: string) => void\nexport type V<A = any> = A\n${t}\n`;
const importer = (names: string, body = "") => `import { ${names} } from "./m.js"\nsource n := 1\nexport default component App() {\n  <p>{n}</p>\n${body}}\n`;
/** Types where a word's letters are a name's: a member, a method, a parameter, a type. */
const names = (w: string) => [`{ ${w}: string }`, `{ a: number; ${w}?: () => void }`, `{ a: number, ${w}(x: string): void }`, `{ a: number; ${w} (x: string): void }`, `{\n  a: number\n  ${w}(x: string): void\n  b: string }`, `{\n  a: number\n  ${w} (x: string): void\n}`,
  `{ ${w}<T>(x: T): void }`, `(${w}: string) => void`, `(a: number, ${w}: string) => void`, `(${w}?: string) => void`, `[${w}: string]`, `[${w}]`, `${w}`, `${w}<string>`, `${w}.a`, `a.${w}<string>`, `typeof ${w}`, `(x: string) => ${w}`, `(${w}: any) => ${w} is string`, `"${w} (x) => y"`, `{ "${w} a": ${w}s }`, `\`${w} (\${string}) => a\``,
  `/* ${w} (x) => y */ string`, `{ a: number; // ${w} (x) => y, it's\n  b: string }`];
/** Each way a module writes a type. */
const HOSTS: [string, (t: string) => Record<string, string>][] = [
  ["row parameter", t => ({ "m.d.rx": row(`export fn f(x: ${t}): void`), "m.js": "", "main.rx": importer("f", `  <button onClick={() => f(n)}>go</button>\n`) })],
  ["row result", t => ({ "m.d.rx": row(`export pure fn f(x: number): ${t}`), "m.js": "", "main.rx": importer("f", `  v = f(n)\n  <i>{v}</i>\n`) })],
  ["row value", t => ({ "m.d.rx": row(`export const f: ${t}`), "m.js": "", "main.rx": importer("f", `  <button onClick={() => f(n)}>go</button>\n`) })],
  ["row alias", t => ({ "m.d.rx": row(`export type L = ${t}\nexport fn f(x: L): void`), "m.js": "", "main.rx": importer("f", `  <button onClick={() => f(n)}>go</button>\n`) })],
  ["row prop", t => ({ "m.d.rx": row(`export component C(props: { p: ${t}; n: number })`), "m.js": "", "main.rx": importer("C", `  <C p={n} n={n} />\n`) })],
  ["native parameter", t => ({ "lib.rx": `type F = (x: string) => void\nexport fn f(x: ${t}): number { 1 }\n`, "main.rx": importer("f", `  <i>{f(n)}</i>\n`).replace("./m.js", "./lib.rx") })],
  ["native prop", t => ({ "lib.rx": `type F = (x: string) => void\nexport component C(props: { p: ${t}; n: number }) {\n  <p>{props.n}</p>\n}\n`, "main.rx": importer("C", `  <C p={n} n={n} />\n`).replace("./m.js", "./lib.rx") })],
];
export function typeRequests(): Request[] {
  const out: Request[] = [], seen = new Set<string>();
  for (const [host, files] of HOSTS) for (const place of PLACES) for (const marked of MARKED) for (const w of ["", ...WORDS]) {
    // the whole grid where the word may be read; two shapes elsewhere
    if (!["_", "{ a: _ }"].includes(place) && !["(x: string) => void", "F", "<T>(x: T) => T"].includes(marked)) continue;
    const f = files(place.split("_").join(w ? `${w} ${marked}` : marked)), text = JSON.stringify(f);
    if (seen.has(text)) continue;
    seen.add(text); out.push({ id: `${host}: ${place.replace(/\s+/g, " ")} of ${w || "no word"} ${marked}`, entry: "main.rx", files: f });
  }
  for (const [host, files] of HOSTS) for (const w of ["key", "keyed", "tracked", "handler", "draft", "io", "ref", "pending", "fails"]) for (const t of names(w)) out.push({ id: `${host}: the name in ${t.replace(/\s+/g, " ")}`, entry: "main.rx", files: files(t) });
  // These pairs must keep the same contracts when a newline separates the members.
  for (const separator of ["; ", "\n"]) {
    for (const member of ["[k: string]: any", "<T>(x: T): T"]) {
      const options = `{ cb: (x: string) => void; n: Foo${separator}${member} }`;
      out.push({ id: `member boundary ${JSON.stringify(separator)} ${member}`, entry: "main.rx", files: {
        "m.d.rx": `export pure fn on(o: ${options}): number instantiates\n`,
        "main.rx": 'import { on } from "./m"\nexport default component A() {\n  source s := 1\n  action save(x) { s := 2 }\n  v = on({ cb: save, n: 1 })\n  <p>{s}{v}</p>\n}\n',
      } });
    }
  }
  for (const field of ["a(x: string)", "set a(x: string)", "a(x: string): void"]) {
    out.push({ id: `implicit result ${field}`, entry: "main.rx", files: { "main.rx": `export default component B(props: { p: { ${field} } }) { <p>{props.p.a}</p> }` } });
  }
  const infer = "T extends infer U extends string ? U : never";
  out.push({ id: "constrained infer beside io", entry: "main.rx", files: {
    "m.d.rx": `export pure fn mk<T>(x: number): { load: io (x: string) => string; t: ${infer} }\n`,
    "main.rx": importer("mk", "  r = mk(1)\n  <p>{r.load(n)}</p>\n"),
  } });
  out.push({ id: "constrained infer after keyed", entry: "main.rx", files: {
    "m.d.rx": `export pure fn useQuery<T>(id: key string, fetcher: keyed () => ${infer}): string\n`,
    "main.rx": importer("useQuery", '  d = useQuery("rows", () => n)\n  <p>{d}</p>\n'),
  } });
  for (const [name, row] of [
    ["parameter", "export pure fn on(o: { cb: () => void; n: X @ Y }): number instantiates"],
    ["result", "export pure fn on(): { load: io () => void; n: X @ Y }"],
    ["value", "export const on: { load: io () => void; n: X @ Y }"],
    ["prop", "export component C(props: { o: { load: io () => void; n: X @ Y } })"],
  ]) out.push({ id: `unreadable contract ${name}`, entry: "main.rx", files: { "m.d.rx": row, "main.rx": importer(name === "prop" ? "C" : "on") } });
  return out;
}
