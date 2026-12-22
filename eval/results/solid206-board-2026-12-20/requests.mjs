// Compare which requests start on mount. No request leaves the scenario harness.
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { compileDynamic } from "../../../ref/compile/emit.ts";
import { parseProgram, parseStmts } from "../../../ref/src/parse.ts";
import { Runtime } from "../../../ref/src/runtime.ts";
import { build } from "../../../ref/compile/lowered.ts";
import { createApp, flush } from "../../../ref/compile/rt.ts";

import assert from "node:assert/strict";

for (const observed of [false, true]) {
  const source = `export default component App() {
    source enabled := false
    answer = await fetch("probe") -> "" catch (e) => ""
    skipped = enabled ? (await fetch("skipped") -> "" catch (e) => "") : ""
    <p>${observed ? "{answer}" : "ready"}</p>
  }`;
  const interpreter = new Runtime(parseProgram(source));
  interpreter.step([]);
  const dir = mkdtempSync(join(tmpdir(), "rx-demand-"));
  try {
    symlinkSync(resolve(import.meta.dirname, "../../../ref/node_modules"), join(dir, "node_modules"), "dir");
    const compiled = build({ entry: "main.rx", modules: new Map() }, source, ["enabled := true"]);
    for (const [name, body] of compiled.views("universal")) writeFileSync(join(dir, name), body);
    const main = (await import(pathToFileURL(join(dir, compiled.entry)))).default;
    const app = createApp();
    const dispose = app.mount(main(app));
    try {
      flush();
      console.log({ observed, interpreter: [...interpreter.flights.keys()], compiled: [...app.flights.keys()] });
      assert.deepEqual([...interpreter.flights.keys()], ["probe"]);
      assert.deepEqual([...app.flights.keys()], ["probe"]);
      const change = parseStmts("enabled := true");
      interpreter.handler(change);
      new Function("__rt", "__B", compileDynamic(change))(app, app.b);
      flush();
      assert.deepEqual([...interpreter.flights.keys()], ["probe","skipped"]);
      assert.deepEqual([...app.flights.keys()], ["probe","skipped"]);
    } finally { dispose(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
