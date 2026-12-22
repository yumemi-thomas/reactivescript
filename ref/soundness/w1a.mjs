const API = ["export error Refused","export fn save(name: string): Promise<void> rejects(Refused)","export fn quiet(name: string): Promise<void>","export const roles: string[]"].join("\n");
const helpers = `fn same(y) => y\nfn copy(y) => [...y]\nfn rev(y) => y.reverse()`;
const js = `const same = y => y, copy = y => [...y], rev = y => y.reverse();`;
const view = (e) => `import { roles } from "./api.js"
${helpers}
export default component App() {
  source on := true
  <p>{${e}.reverse().join(", ")}</p>
}`;
const handler = (e) => `${helpers}
export default component App() {
  source roles := ["a", "b"]
  source on := true
  <button onClick={() => { ${e}.reverse() }}>{roles.join(",")}</button>
}`;
const want = (e) => { let hit = false; for (const on of [true, false]) { try { const R = ["r1", "r2"]; const f = new Function("on", "roles", `${js}\nreturn ${e};`); if (f(on, R) === R) hit = true; } catch (x) { return "JSERR " + x.message; } } return hit ? "MUTATION_IN_PLACE" : "accepted"; };
const X = [
  `roles`, `[...roles]`, `[roles][0]`,
  `[["x"], roles].reverse()[0]`,
  `[roles, ["x"]].reverse()[1]`,
  `[roles, ["x"]].reverse()[0]`,
  `[["x"], roles].reverse().at(0)`,
  `[["x"]].fill(roles)[0]`,
  `[["x"], roles].sort(() => -1)[0]`,
  `[roles, ["x"]].copyWithin(1, 0)[1]`,
  `[].valueOf.call(roles)`,
  `({}).valueOf.call(roles)`,
  `[["x"]].at.call([roles], 0)`,
  `[["x"]].at.bind([roles])(0)`,
  `[["x"]].valueOf.call([roles])[0]`,
  `[].slice.call(roles)`,
  `[].concat.call(roles)`,
  `roles.valueOf.call(roles)`,
  `roles.slice.call(roles)`,
  `roles.valueOf.call(["x"])`,
  `["x"].valueOf.call(roles)`,
  `[[roles]].flat()[0]`,
  `[roles].flat()`,
  `[roles].flatMap(x => [x])[0]`,
  `[roles].flatMap(x => x)`,
  `[["x"]].concat([roles])[1]`,
  `[["x"]].concat(roles)`,
  `[roles].reduce((a, x) => x)`,
  `[["x"], roles].reduce((a, x) => x)`,
  `[["x"]].reduce((a, x) => a, roles)`,
  `(() => { let t = [["x"]]; t.push(roles); return t[1] })()`,
  `(() => { let t = [["x"]]; t.unshift(roles); return t[0] })()`,
  `(() => { let t = [["x"], roles]; t.reverse(); return t[0] })()`,
  `(() => { let t = [roles]; return t.pop() })()`,
  `(() => { let t = [["x"], roles]; t.shift(); return t[0] })()`,
  `(() => { for (const r of [roles]) { return r } return ["x"] })()`,
  `(() => { if (on) { return roles } return ["x"] })()`,
  `(() => { try { return ["x"] } finally { } })()`,
  `rev([["x"], roles])[0]`,
  `[roles].find(() => true)`,
  `[roles].filter(() => true)[0]`,
  `[roles].toSorted()[0]`,
  `[["x"], roles].toSorted(() => -1)[0]`,
  `[roles].toSpliced(0, 0)[0]`,
  `[["x"]].toSpliced(0, 1, roles)[0]`,
  `[roles].entries().next().value[1]`,
  `[roles].keys().next().value`,
  `[roles][on ? 0 : 1]`,
  `({ k: roles, j: ["x"] })[on ? "k" : "j"]`,
  `({ ...[roles] })[0]`,
  `[...[["x"]], roles][1]`,
  `[...same([["x"]]), roles][1]`,
  `(on && roles)`,
  `(on || roles)`,
  `(roles || ["x"])`,
  `(roles && ["x"])`,
  `(roles ?? ["x"])`,
  `(null || roles)`,
  `(0 ?? roles)`,
  `("" || roles)`,
  `("a" && roles)`,
  `(!on ? ["x"] : roles)`,
  `(1 > 0 ? roles : ["x"])`,
  `(on ? (on ? ["x"] : roles) : ["y"])`,
  `(on ? (!on ? roles : ["x"]) : ["y"])`,
  `(on ? ["y"] : (on ? roles : ["x"]))`,
  `(on ? [roles, ["x"]] : [["x"], roles])[on ? 1 : 0]`,
  `((f) => f())(() => (on ? ["y"] : (on ? roles : ["x"])))`,
  `(on ? ["y"] : (() => (on ? roles : ["x"]))())`,
];
export default [
  ...X.map(x => ({ id: "view  " + x, want: want(x), files: { "/app/api.d.rx": API, "/app/main.rx": view(x) } })),
  ...X.map(x => ({ id: "source " + x, want: want(x), files: { "/app/main.rx": handler(x) } })),
];
