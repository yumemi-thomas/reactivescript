const leaf = `export source count := 0
export action bump() { count := count + 1 }
action call(o: any) { o() }
`;
const app = (top, eff, click) => ({ "main.rx": leaf + top + `\nexport default component App() {\n  effect (count, f) { if ($0 < 4) { ${eff} } }\n  <button id="go" onClick={() => { ${click} }}>{count}</button>\n}\n` });
module.exports = [
  { id: "control: {id:string} given a function (TS must report)", files: app('source f: { id: string } := { id: "" }\naction install(h: { id: string }) { f := () => h }', "call($1)", "install(bump)") },
  { id: "S4 {name:string} given a function, run through any", files: app('source f: { name: string } := { name: "" }\naction install(h: { name: string }) { f := () => h }', "call($1)", "install(bump)") },
  { id: "S5 {length:number} given a function, run through any", files: app('source f: { length: number } := { length: 0 }\naction install(h: { length: number }) { f := () => h }', "call($1)", "install(bump)") },
  { id: "T4 generic default Box (no any anywhere)", files: app('type Box<T = () => void> = { v: T }\nsource f: Box := { v: () => {} }\naction install(h: Box) { f := () => h }', "$1.v()", "install({ v: bump })") },
  { id: "T2b conditional type naming a function alias", files: app('type F = () => void\ntype Sel<T> = T extends string ? F : number\nsource f: Sel<string> := () => {}\naction install(h: Sel<string>) { f := () => h }', "$1()", "install(bump)") },
  { id: "T2c conditional type, exported install (given from elsewhere)", files: { "main.rx": leaf + 'type F = () => void\ntype Sel<T> = T extends string ? F : number\nsource f: Sel<string> := () => {}\nexport action install(h: Sel<string>) { f := () => h }\nexport default component App() {\n  effect (count, f) { if ($0 < 4) { $1() } }\n  <p>{count}</p>\n}\n' } },
  { id: "E1 CustomEvent detail (host type, detail any)", files: app('source f: CustomEvent | null := null\naction install(h: CustomEvent) { f := () => h }', "$1?.detail()", 'install(new CustomEvent("go", { detail: bump }))') },
];
