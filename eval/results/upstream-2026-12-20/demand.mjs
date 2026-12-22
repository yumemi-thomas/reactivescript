// Compare which requests start on mount. No request leaves the scenario harness.
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseProgram } from "../../../ref/src/parse.ts";
import { Runtime } from "../../../ref/src/runtime.ts";
import { build } from "../../../ref/compile/lowered.ts";
import { createApp, flush } from "../../../ref/compile/rt.ts";

for (const observed of [false, true]) {
  const source = `export default component App() {
    answer = await fetch("probe") -> "" catch (e) => ""
    <p>${observed ? "{answer}" : "ready"}</p>
  }`;
  const interpreter = new Runtime(parseProgram(source));
  interpreter.step([]);
  const dir = mkdtempSync(join(tmpdir(), "rx-demand-"));
  try {
    symlinkSync(resolve(import.meta.dirname, "../../../ref/node_modules"), join(dir, "node_modules"), "dir");
    const compiled = build({ entry: "main.rx", modules: new Map() }, source, []);
    for (const [name, body] of compiled.views("universal")) writeFileSync(join(dir, name), body);
    const main = (await import(pathToFileURL(join(dir, compiled.entry)))).default;
    const app = createApp();
    const dispose = app.mount(main(app));
    try {
      flush();
      console.log({ observed, interpreter: [...interpreter.flights.keys()], compiled: [...app.flights.keys()] });
    } finally { dispose(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
