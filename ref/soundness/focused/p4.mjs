// Batch 4: order of declarations, await and latest, parameters of handlers given to components, trust labels.
const API = ["export error Refused", "export fn save(name: string): Promise<void> rejects(Refused)", "export fn quiet(name: string): Promise<void>",
  "export const roles: string[]", "export fn log(msg: string): void", "export fn host(f: any): void"].join("\n");
const IMPORTS = `import { save, quiet, roles, log, host } from "./api.js"`;
const D = "REJECTION_DROPPED", M = "MUTATION_IN_PLACE", OK = "accepted";
const comp = (body, pre = "", post = "") => `${IMPORTS}\n${pre}export default component App(props: { flags: boolean[] }) {\n  source note := ""\n  source on := true\n  source src := ["s"]\n  ${body}\n}\n${post}`;
const handler = (stmts) => `<button onClick={() => { ${stmts}; note := "x" }}>{note}</button>`;
const c = (id, want, main, extra = {}) => ({ id, want, files: { "/app/api.d.rx": API, "/app/main.rx": main, ...extra } });
const child = `component Toggle(props: { onToggle: (open: boolean) => void }) {\n  source open := false\n  <button onClick={() => { open := !open; props.onToggle(!open) }}>t</button>\n}\n`;
export default [
  // a function declared after its use
  c("order: fn pick after the component (R-f-6)", D, comp(handler(`pick(on)("a")`), "", `fn pick(c) => c ? quiet : save\n`)),
  c("order: fn pick before the component (control)", D, comp(handler(`pick(on)("a")`), `fn pick(c) => c ? quiet : save\n`)),
  c("order: fn add after the component (W-1a, view)", M, comp(`<p>{add(roles)}</p>`, "", `fn add(xs) { xs.push("y") }\n`)),
  c("order: fn add before the component (control)", M, comp(`<p>{add(roles)}</p>`, `fn add(xs) { xs.push("y") }\n`)),
  c("order: fn outer before inner, both after (W-1a)", M, comp(`<p>{outer(roles)}</p>`, "", `fn outer(xs) { add(xs) }\nfn add(xs) { xs.push("y") }\n`)),
  c("order: fn wrap(f) before the fn it is given, after (R-f-6)", D, comp(handler(`wrap()("a")`), "", `fn wrap() => inner()\nfn inner() => save\n`)),
  c("order: equation after the handler's element", D, comp(`<button onClick={() => { table.go("a"); note := "x" }}>{note}</button>\n  table = { go: pickd }\n  pickd = save`)),
  c("order: W-1a equation alias declared later", M, comp(`<p>{later.reverse().join(",")}</p>\n  later = alias\n  alias = roles`)),
  // await: a resumed continuation is another run
  c("await: let was = on; await quiet(x); was ? (on ? quiet : save) : quiet", D, comp(`action go() {\n    let was = on\n    await quiet("x")\n    (was ? (on ? quiet : save) : quiet)("a")\n  }\n  <button onClick={go}>{note}</button>`)),
  c("await control: no await between", OK, comp(`action go() {\n    let was = on\n    (was ? (on ? quiet : save) : quiet)("a")\n  }\n  <button onClick={go}>{note}</button>`)),
  c("latest: on ? (latest on ? quiet : save) : quiet", "?", comp(handler(`(on ? ((latest on) ? quiet : save) : quiet)("a")`))),
  // a handler's parameter is what the caller passes, never undefined
  c("param: DOM handler (e) => (e ? save : quiet)(a)", D, comp(`<button onClick={(e) => (e ? save : quiet)("a")}>{note}</button>`)),
  c("param: DOM handler (e) => (e && save)(a)", D, comp(`<button onClick={(e) => (e && save)("a")}>{note}</button>`)),
  c("param: DOM handler (e) => (e ?? quiet)(a) [control: throws]", OK, comp(`<button onClick={(e) => (e ?? quiet)("a")}>{note}</button>`)),
  c("param: component callback (open) => (open ? save : quiet)(a)", D, comp(`<Toggle onToggle={(open) => (open ? save : quiet)("a")} />`, child)),
  c("param: component callback (open) => (open && save)(a)", D, comp(`<Toggle onToggle={(open) => (open && save)("a")} />`, child)),
  c("param: component callback (open) => { (open ? save : quiet)(a) } [statement body]", D, comp(`<Toggle onToggle={(open) => { (open ? save : quiet)("a") }} />`, child)),
  c("param: component callback (open) => open ? save(a) : quiet(a)", D, comp(`<Toggle onToggle={(open) => open ? save("a") : quiet("a")} />`, child)),
  c("param: DOM handler (e) => [save, quiet][e ? 0 : 1](a)", D, comp(`<button onClick={(e) => [save, quiet][e ? 0 : 1]("a")}>{note}</button>`)),
  c("param: DOM handler (e) => ({ t: save, f: quiet })[e ? \"t\" : \"f\"](a)", D, comp(`<button onClick={(e) => ({ t: save, f: quiet })[e ? "t" : "f"]("a")}>{note}</button>`)),
  c("param: local closure called (f) => (f ? save : quiet)(a) with true", D, comp(handler(`let go = (f) => (f ? save : quiet)("a"); go(true)`))),
  c("param: array callback [1].forEach(x => (x ? save : quiet)(a))", D, comp(handler(`[1].forEach(x => (x ? save : quiet)("a"))`))),
  c("param: array callback [1].map(x => (x ? save : quiet)(a))", "?", comp(handler(`[1].map(x => (x ? save : quiet)("a"))`))),
  // what a JS function does with what it is given
  c("host: depth 5", "?", comp(handler(`let xs = [quiet]; host([[[[[() => { xs.push(save) }]]]]]); xs[1]("a")`))),
  c("host: depth 3 (control: followed)", "?", comp(handler(`let xs = [quiet]; host([[[() => { xs.push(save) }]]]); xs[1]("a")`))),
  c("host: a closure it is given directly (control: followed)", "?", comp(handler(`let xs = [quiet]; host(() => { xs.push(save) }); xs[1]("a")`))),
  c("host: a closure a closure answers", "?", comp(handler(`let xs = [quiet]; host(() => () => { xs.push(save) }); xs[1]("a")`))),
  c("host: a closure in a record a closure answers", "?", comp(handler(`let xs = [quiet]; host(() => ({ go: () => { xs.push(save) } })); xs[1]("a")`))),
  c("host: a bound closure", "?", comp(handler(`let xs = [quiet]; host(((g) => { xs.push(g) }).bind(null, save)); xs[1]("a")`))),
  c("host: an iterator of closures", "?", comp(handler(`let xs = [quiet]; host([() => { xs.push(save) }].values()); xs[1]("a")`))),
];
