import { proj, h, chk } from "./lib.mjs"; import { writeFileSync } from "node:fs"; import path from "node:path";
const host = { "host.js": "export const start=()=>()=>{}; export const sub=(f)=>()=>{}", "host.d.ts": "export declare function start(): () => void; export declare function sub(f: () => void): () => void", "host.d.rx": "export fn start(): cleanup () => void\nexport fn sub(f: handler () => void): cleanup () => void" };
for (const [n, body, decl] of [["stop := start()", "stop := start()", ""], ["stop := sub()", "stop := sub(() => {})", ""], ["kept action", "if (stop) { stop(); stop := null } else { stop := start() }", ""]]) {
  const files = { ...host, "tsconfig.json": JSON.stringify({ compilerOptions: { jsx: "preserve", jsxImportSource: "@solidjs/web", strict: true, target: "ES2022", module: "ESNext", moduleResolution: "Bundler", noEmit: true, allowImportingTsExtensions: true, skipLibCheck: true, lib: ["ES2022","DOM"] }, include: ["**/*.rx", "**/*.ts"] }), "main.rx": `import { start, sub } from "./host.js"
export default component App() {
  source stop: (() => void) | null := null
  <button onClick={() => { ${body} }}>x</button>
}` };
  const r = chk(n, files); console.log(JSON.stringify(h.typescript(r.dir)).slice(0, 800), r.advice.map(a => a.msg.slice(0, 200)));
}
