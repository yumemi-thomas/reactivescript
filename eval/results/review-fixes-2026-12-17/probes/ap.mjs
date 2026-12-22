import { chk } from "./lib.mjs";
const host = { "raw.js": "export const start = () => () => {};", "raw.d.rx": "export fn start(): cleanup () => void\n" };
for (const [n, body] of [["in effect", "run()"], ["onFlush", "onFlush(() => { run() })"]]) {
  const lib = `export fn apply(run: () => void) { effect () { ${body} }\n source z := 0\n { z } }\n`;
  for (const [u, app] of [["grab in cb", `import { start } from "./raw.js"\nimport { apply } from "./lib.rx"\nexport default component App() { action go() { start() }\n x = apply(go)\n <p>{x.z}</p> }`],
                          ["write in cb", `import { apply } from "./lib.rx"\nexport default component App() { source n := 0\n action go() { n := v => v + 1 }\n x = apply(go)\n <p>{x.z}{n}</p> }`]])
    chk(`${n} | ${u}`, { ...host, "lib.rx": lib, "main.rx": app });
}
