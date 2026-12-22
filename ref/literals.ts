// What a quoted type holds, and how a quoted key is spelled, says nothing to ReactiveScript. Each program here is written
// with a plain literal and with ones that spell the language's words, a signature's rows and TypeScript's punctuation;
// verdict, diagnostics, advice, signature, model and projection must be the same but for the literal. And each signature
// printed for a module (MO-9) is read back in its place: the importer's verdict must not change.
// `node ref/literals.ts [rxc]` (default compiler/target/release/rxc); `ref/crate.ts --types` compares the same programs
// with ref/. Exits 1 with the literals that changed something.
import { runCompiler } from "../tooling/rx-language-server/src/rxc-process.js";
import { fileURLToPath } from "node:url";
import type { Request } from "./typewords.ts";

const PLAIN = "zzz";
export const LITERALS = ["a: pending b", "a: fails(Error) b", "status: pending review", "pending x", "io x", "lane x", "fails(E) x", "draft x", "handler x", "tracked x", "key x", "keyed (x) => y", "handler (x) => y", "a => b", "a; b", "a, b", "a | b", "a } b", "a { b", "a ( b", "a ) b", "a < b", "a > b",
  "http://x", "a /* b", "a ? b : c", "a: b", "value({x})", "calls(x)", "accepts([", "Promise<x>", "AsyncIterable<x>", "await x", "source x", "x[]", "pure x", "refresh x", "it's", "`x",
  " borrows([", " value({", " mutates([", " nowait([", " relays([[", " keeps([", " lends({", " drops([", " pends([[", " page([", " asks([", " updates([", " runs([", " forwards([[[", " awaits([[", " calls([", " answers([", " rejects(", " shape(", ' value({"args":[]})', " awaits"];
const app = (body: string, imports = "") => `${imports}source s := 1\nexport default component App() {\n  ${body}\n}\n`;
const TEMPLATES: Record<string, (l: string) => Record<string, string>> = {
  "a prop's type": l => ({ "main.rx": `export default component B(props: { label: ${l}; n: number }) {\n  <p>{props.label}{props.n}</p>\n}\n` }),
  "a prop's type after a row word": l => ({ "main.rx": `export default component B(props: { label: pending ${l} }) {\n  {loading fallback { <i>…</i> } { <b>{props.label}</b> }}\n}\n` }),
  "a quoted key of props": l => ({ "main.rx": `export default component B(props: { ${l}: string; n: number }) {\n  <p>{props.n}</p>\n}\n` }),
  "a callback prop's parameter": l => ({ "main.rx": `export default component B(props: { pick: (x: ${l}) => void; n: number }) {\n  <button onClick={() => props.pick(${l})}>{props.n}</button>\n}\n` }),
  "a template literal type": l => ({ "main.rx": `export default component B(props: { label: \`\${string}${l.slice(1, -1).replace(/`/g, "\\`")}\`; n: number }) {\n  <p>{props.label}{props.n}</p>\n}\n` }),
  "a fn's parameter": l => ({ "main.rx": `fn f(x: ${l}, y: number) { y }\n${app(`<p>{f(${l}, s)}</p>`)}` }),
  "a fn's record parameter": l => ({ "main.rx": `fn f(x: { k: ${l}; ${l}: number }) { 1 }\n${app(`<p>{f({ k: ${l}, ${l}: s })}</p>`)}` }),
  "a source's type": l => ({ "main.rx": `source s: ${l} | "q" := "q"\nexport default component App() {\n  <p>{s}</p>\n}\n` }),
  "an alias": l => ({ "main.rx": `type T = { k: ${l}; n: number }\nexport default component B(props: T) {\n  <p>{props.k}{props.n}</p>\n}\n` }),
  "an action's parameter": l => ({ "main.rx": `source s := 0\naction go(x: ${l}, n: number) {\n  s := n\n}\nexport default component App() {\n  <button onClick={() => go(${l}, 2)}>{s}</button>\n}\n` }),
  "a server fn's types": l => ({ "main.rx": `type R = { k: ${l} }\nserver fn load(x: ${l}): R[] {\n  return []\n}\n${app(`<p>{s}</p>`)}` }),
  "an exported fn": l => ({ "main.rx": app(`<p>{f({ k: ${l}, n: s })}</p>`, `import { f } from "./m.rx"\n`), "m.rx": `export fn f(x: { k: ${l}; n: number }): ${l} | number { x.n }\n` }),
  "an exported fn that changes and calls": l => ({ "main.rx": app(`<button onClick={() => f(stack, { k: ${l} }, (x) => x)}>go</button>`, `import { f } from "./m.rx"\nimport { stack } from "./s.js"\n`), "s.d.rx": `export const stack: any\n`, "s.js": "", "m.rx": `type Stack = { push(x: any): void }\nexport fn f(xs: Stack, o: { k: ${l} }, g: (x: ${l}) => any) { [xs.push(1), g(${l}), o.k] }\n` }),
  "an exported component": l => ({ "main.rx": app(`<C k={${l}} n={s} pick={(x) => x} />`, `import { C } from "./m.rx"\n`), "m.rx": `export component C(props: { k: ${l}; n: number; pick: (x: ${l}) => void }) {\n  <p onClick={() => props.pick(${l})}>{props.k}{props.n}</p>\n}\n` }),
  "a fn's row": l => ({ "main.rx": app(`<p>{f({ k: ${l}, n: s })}</p>`, `import { f, g } from "./m.js"\n`), "m.d.rx": `export pure fn f(x: { k: ${l}; n: number }): ${l} | number\nexport fn g(cb: (x: ${l}) => void): void\n`, "m.js": "" }),
  "a component's row": l => ({ "main.rx": app(`<C k={${l}} n={s} />`, `import { C } from "./m.js"\n`), "m.d.rx": `export component C(props: { k: ${l}; n: number; onPick?: (x: ${l}) => void; at?: { ${l}: ${l} } })\n`, "m.js": "" }),
  "an alias's row": l => ({ "main.rx": app(`<p>{f(s)}</p>`, `import { f } from "./m.js"\n`), "m.d.rx": `export type K = { k: ${l}; ${l}: (x: ${l}) => void } | ${l}\nexport const K1: K\nexport pure fn f(x: any): K\n`, "m.js": "" }),
  "a context's type": l => ({ "main.rx": `context ctx: ${l} | "q" = "q"\nexport default component App() {\n  v = use ctx\n  <p>{v}</p>\n}\n` }),
};
/** An export may have the name of a signature's word: `export fn calls(…) … calls([…])`. */
const NAMES = ["plain", ..."answers accepts mutates nowait awaits relays keeps lends borrows value drops pends forwards calls page asks updates runs uses made shape rejects instantiates takes provides outlet pure server fn action component context source error type key keyed tracked handler io ref pending fails".split(" ")];
const EXPORTS: Record<string, (n: string) => [module: string, use: string]> = {
  "a fn that calls its parameter": n => [`export fn ${n}(ref f: () => number) {\n  y = f() + 1\n  y\n}\n`, "v = it(() => s)\n  <p>{v}</p>"],
  "a fn with two reads": n => [`export fn ${n}(x: { k: number }, g: (n: number) => number) => g(x.k)\n`, "<p>{it({ k: s }, (n) => n + 1)}</p>"],
  "a fn that answers a closure": n => [`export fn ${n}(by: number) => (x: number) => x + by\n`, "<p>{it(s)(2)}</p>"],
  "a fn with no parameter": n => [`export fn ${n}() => { n: 1, twice: (x: number) => x * 2 }\n`, "<p>{it().twice(it().n)}</p>"],
  "an action": n => [`export source c := 0\nexport action ${n}(by: number) { c := v => v + by }\n`, "<button onClick={() => it(s)}>go</button>"],
  "an action given a callback": n => [`export action ${n}(done: () => void, o?: { n: number }) { done() }\n`, "<button onClick={() => it(() => {})}>go</button>"],
  "a source": n => [`export source ${n}: number := 1\n`, "<p>{it}</p>"],
  "a source with no type": n => [`export source ${n} := { a: [1, 2] }\n`, "<p>{it.a[0]}</p>"],
  "a value": n => [`export ${n} = { n: 1, twice: (x: number) => x * 2 }\n`, "<p>{it.twice(it.n)}</p>"],
  "a value that is a function": n => [`export ${n} = (xs: number[]) => xs.map((x) => x + 1)\n`, "<p>{it([s])[0]}</p>"],
  "a context": n => [`export context ${n}: string = "q"\n`, "<p>{use it}</p>"],
};
export const nameRequests = (): Request[] => Object.entries(EXPORTS).flatMap(([what, f]) => NAMES.map(n => { const [m, use] = f(n); return { id: `${what} called ${n}`, entry: "main.rx", files: { "main.rx": app(use, `import { ${n} as it } from "./m.rx"\n`), "m.rx": m } }; }));
export const literalRequests = (): Request[] => Object.entries(TEMPLATES).flatMap(([t, f]) => [PLAIN, ...LITERALS].map(l => ({ id: `${t}: ${JSON.stringify(l)}`, entry: "main.rx", files: f(JSON.stringify(l)) })));

function main(bin: string): number {
  const run = (mode: string, rs: Request[]): any[] => { const j = JSON.parse(runCompiler(bin, [mode], { input: JSON.stringify(rs), maxBuffer: 1 << 30 })); return j.programs ?? j; };
  const reqs = literalRequests(), checked = run("conform", reqs), projected = run("project", reqs), each = LITERALS.length + 1;
  let bad = 0; const say = (what: string) => { if (bad++ < 30) console.log(what); };
  // spans move with a literal's length; the rest is compared with the literal named as the plain one is, at each depth of quoting
  const bare = (v: unknown) => JSON.stringify(v, (k, x) => /span|mapping|range/i.test(k) ? undefined : x) ?? "none";
  const spelled = (l: string) => [JSON.stringify(l), `}${JSON.stringify(l).slice(1, -1).replace(/`/g, "\\`")}\``];   // in quotes, and after a template's `${string}`
  const named = (text: string, l: string) => { spelled(l).forEach((q, k) => { let p = spelled(PLAIN)[k]; for (let i = 0; i < 5; i++) { text = text.split(q).join(p); q = JSON.stringify(q).slice(1, -1); p = JSON.stringify(p).slice(1, -1); } }); return text; };
  reqs.forEach((r, i) => {
    if (checked[i].error && i % each === 0) say(`FAIL ${r.id}: the program itself does not load: ${checked[i].error}`);
    const first = i - i % each, l = [PLAIN, ...LITERALS][i % each]; if (i === first) return;
    for (const [what, of] of [["diagnostics", (k: number) => bare([checked[k].error, checked[k].diags, checked[k].advice])], ["signature", (k: number) => bare(checked[k].sigs)], ["projection", (k: number) => bare([projected[k].error, projected[k].files])]] as const)
      if (named(of(i), l) !== of(first)) return say(`FAIL ${r.id} changes the ${what}`);
  });
  // a name that is a word is refused by the parser, or says nothing
  const names = nameRequests(), known = run("conform", names); let refused = 0;
  known.forEach((p, i) => {
    const plain = i - i % NAMES.length, n = NAMES[i % NAMES.length];
    if (i === plain) { if (p.error || p.diags?.length) say(`FAIL ${names[i].id}: ${p.error ?? bare(p.diags)}`); return; }
    if (p.error) { refused++; return; }
    if (bare([p.diags, p.advice, p.sigs]).replace(new RegExp(`\\b${n}\\b`, "g"), "W") !== bare([known[plain].diags, known[plain].advice, known[plain].sigs]).replace(new RegExp(`\\b(plain|${n})\\b`, "g"), "W")) say(`FAIL ${names[i].id} changes the verdict or the signature`);
  });
  reqs.push(...names); checked.push(...known);
  const back = reqs.flatMap((r, i) => r.files["m.rx"] !== undefined && checked[i].sigs?.["m.rx"] ? [[i, { ...r, files: { ...r.files, "m.rx": undefined as never, "m.d.rx": checked[i].sigs["m.rx"] } }] as const] : []);
  run("conform", back.map(b => b[1])).forEach((p, j) => { const [i, r] = back[j]; if (bare([p.error, p.diags]) !== bare([checked[i].error, checked[i].diags])) say(`FAIL ${r.id}: read back from its signature, the verdict changes: ${p.error ?? bare(p.diags)}`); });
  console.log(`${reqs.length - names.length - (reqs.length - names.length) / each} literals placed, ${names.length - refused} names of exports (${refused} refused by the parser), ${back.length} signatures read back: ${bad ? `${bad} change a result` : "none changes a result"}`);
  return bad ? 1 : 0;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) process.exit(main(process.argv[2] ?? fileURLToPath(new URL("../compiler/target/release/rxc", import.meta.url))));
