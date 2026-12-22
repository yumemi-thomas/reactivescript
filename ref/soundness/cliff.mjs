const API = ["export error Refused","export fn save(name: string): Promise<void> rejects(Refused)","export fn quiet(name: string): Promise<void>","export const roles: string[]"].join("\n");
const lib = (n) => `import { save, quiet, roles } from "./api.js"\nexport fn api() => ({ ${Array.from({ length: n }, (_, i) => `f${i}: quiet`).join(", ")}, bad: save })\nexport fn lists() => ({ ${Array.from({ length: n }, (_, i) => `l${i}: ["x"]`).join(", ")}, shared: roles })\nexport fn nest() => ({ ${Array.from({ length: n }, (_, i) => `g${i}: { run: quiet, id: ${i} }`).join(", ")}, bad: { run: save, id: -1 } })\n`;
const main = (body) => `import { api, lists, nest } from "./lib.rx"\nexport default component App() {\n  source note := ""\n  ${body}\n}\n`;
const cases = [];
for (const n of [20, 100, 200, 250, 254, 255, 256, 260, 300, 600]) {
  const files = (m) => ({ "/app/api.d.rx": API, "/app/lib.rx": lib(n), "/app/main.rx": main(m) });
  cases.push({ id: `n=${n} api().f0("a") [quiet field of an imported record]`, want: "accepted", files: files(`<button onClick={() => { api().f0("a"); note := "x" }}>{note}</button>`) });
  cases.push({ id: `n=${n} api().bad("a")`, want: "REJECTION_DROPPED", files: files(`<button onClick={() => { api().bad("a"); note := "x" }}>{note}</button>`) });
  cases.push({ id: `n=${n} lists().l0.reverse() [own list of an imported record]`, want: "accepted", files: files(`<p>{lists().l0.reverse().join(",")}</p>`) });
  cases.push({ id: `n=${n} lists().shared.reverse()`, want: "MUTATION_IN_PLACE", files: files(`<p>{lists().shared.reverse().join(",")}</p>`) });
  cases.push({ id: `n=${n} nest().g0.run("a")`, want: "accepted", files: files(`<button onClick={() => { nest().g0.run("a"); note := "x" }}>{note}</button>`) });
}
export default cases;
