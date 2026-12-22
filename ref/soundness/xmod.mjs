const API = ["export error Refused","export fn save(name: string): Promise<void> rejects(Refused)","export fn quiet(name: string): Promise<void>","export const roles: string[]"].join("\n");
const D = "REJECTION_DROPPED", OK = "accepted", M = "MUTATION_IN_PLACE";
const shapes = [
  [`[save].values().next().value`, D], [`[save].entries().next().value[1]`, D], [`({ call: save }).call`, D],
  [`[quiet, save].toReversed()[0]`, D], [`[save, quiet].toReversed()[0]`, OK], [`[save].with(0, quiet)[0]`, OK],
  [`[quiet].concat([save])[1]`, D], [`[save].concat([quiet])[1]`, OK], [`({ k: save, ...{ k: quiet } }).k`, OK],
  [`[save].map(x => ({ c: x }))[0].c`, D], [`[save, quiet].at(-1)`, OK], [`[save].valueOf()[0]`, D], [`[save].slice(0, 1, 2)[0]`, D],
];
const local = (e) => ({ "/app/api.d.rx": API, "/app/main.rx": `import { save, quiet } from "./api.js"\nexport default component App() {\n  source note := ""\n  <button onClick={() => { ${e}("a"); note := "x" }}>{note}</button>\n}` });
const cross = (e) => ({ "/app/api.d.rx": API, "/app/lib.rx": `import { save, quiet } from "./api.js"\nexport fn pick() => ${e}\n`, "/app/main.rx": `import { pick } from "./lib.rx"\nexport default component App() {\n  source note := ""\n  <button onClick={() => { pick()("a"); note := "x" }}>{note}</button>\n}` });
const samefn = (e) => ({ "/app/api.d.rx": API, "/app/main.rx": `import { save, quiet } from "./api.js"\nfn pick() => ${e}\nexport default component App() {\n  source note := ""\n  <button onClick={() => { pick()("a"); note := "x" }}>{note}</button>\n}` });
export default shapes.flatMap(([e, want]) => [{ id: `local  ${e}`, want, files: local(e) }, { id: `fn     ${e}`, want, files: samefn(e) }, { id: `module ${e}`, want, files: cross(e) }]);
