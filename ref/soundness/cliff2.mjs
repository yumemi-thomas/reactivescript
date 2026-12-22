const API = ["export error Refused","export fn save(name: string): Promise<void> rejects(Refused)","export fn quiet(name: string): Promise<void>","export const roles: string[]"].join("\n");
const lib = (n) => `import { save, quiet, roles } from "./api.js"
export fn nest() => ({ ${Array.from({ length: n }, (_, i) => `g${i}: { run: quiet, id: ${i} }`).join(", ")}, bad: { run: save, id: -1 } })
export fn deep() => ({ ${Array.from({ length: n }, (_, i) => `g${i}: { a: { run: quiet } }`).join(", ")}, bad: { a: { run: save, list: roles } } })
export fn lists() => ({ ${Array.from({ length: n }, (_, i) => `l${i}: { v: ["x"] }`).join(", ")}, shared: { v: roles } })
`;
const local = (n) => `api = { ${Array.from({ length: n }, (_, i) => `f${i}: quiet`).join(", ")}, bad: save }`;
const main = (body, n) => `import { nest, deep, lists } from "./lib.rx"\nimport { save, quiet } from "./api.js"\nexport default component App() {\n  source note := ""\n  ${local(n)}\n  ${body}\n}\n`;
const cases = [];
for (const n of [50, 100, 130, 300, 600]) {
  const files = (m) => ({ "/app/api.d.rx": API, "/app/lib.rx": lib(n), "/app/main.rx": main(m, n) });
  const h = (s) => `<button onClick={() => { ${s}; note := "x" }}>{note}</button>`;
  cases.push({ id: `n=${n} nest().bad.run("a")`, want: "REJECTION_DROPPED", files: files(h(`nest().bad.run("a")`)) });
  cases.push({ id: `n=${n} nest().g0.run("a")`, want: "accepted", files: files(h(`nest().g0.run("a")`)) });
  cases.push({ id: `n=${n} deep().bad.a.run("a")`, want: "REJECTION_DROPPED", files: files(h(`deep().bad.a.run("a")`)) });
  cases.push({ id: `n=${n} deep().bad.a.list.reverse()`, want: "MUTATION_IN_PLACE", files: files(`<p>{deep().bad.a.list.reverse().join(",")}</p>`) });
  cases.push({ id: `n=${n} lists().shared.v.reverse()`, want: "MUTATION_IN_PLACE", files: files(`<p>{lists().shared.v.reverse().join(",")}</p>`) });
  cases.push({ id: `n=${n} local api.f0("a") [same module]`, want: "accepted", files: files(h(`api.f0("a")`)) });
  cases.push({ id: `n=${n} local api.bad("a") [same module]`, want: "REJECTION_DROPPED", files: files(h(`api.bad("a")`)) });
}
export default cases;
