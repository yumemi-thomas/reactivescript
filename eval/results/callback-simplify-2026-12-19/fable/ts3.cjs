const leaf = `export source count := 0
export action bump() { count := count + 1 }
export action invoke(f: any) { f() }
`;
const mk = t => ({ "main.rx": leaf + `source f: ${t} | null := null\naction install(h: ${t}) { f := () => h }\nexport default component App() {\n  effect (count, f) { if ($0 < 4 && $1 != null) { invoke($1) } }\n  <button id="go" onClick={() => { install(bump) }}>{count}</button>\n}\n` });
module.exports = [{ id: "S4 { name: string } | null, the program run in the browser", files: mk("{ name: string }") }, { id: "S5 { length: number } | null", files: mk("{ length: number }") }, { id: "control { id: string } | null", files: mk("{ id: string }") }];
