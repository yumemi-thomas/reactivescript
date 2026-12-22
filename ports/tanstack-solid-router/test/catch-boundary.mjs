// R-a: what upstream's CatchBoundary (kept as JavaScript, src/upstream/CatchBoundary.js) does on Solid 2 at the pin, so the
// README's account of it and of RX's `errored` (scenarios/S-fail-5.md) stays checked. The kept file is loaded as it is,
// with its two imports of the port (ErrorComponent, renderInNonRouteComponentContext) stubbed, under no DOM: the boundary
// applies only components, and the children here answer text.
//   node test/catch-boundary.mjs        (re-runs itself under the browser and development conditions: Solid's client build)
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

if (!process.execArgv.includes("--conditions=browser")) {
  const r = spawnSync(process.execPath, ["--conditions=browser", "--conditions=development", ...process.execArgv, ...process.argv.slice(1)], { stdio: "inherit" });
  process.exit(r.status ?? 1);
}
const here = new URL("..", import.meta.url);
const solidUrl = import.meta.resolve("solid-js", here);
const webUrl = import.meta.resolve("@solidjs/web", here);
let code = readFileSync(new URL("src/upstream/CatchBoundary.js", here), "utf8");
const stub = (from, to) => { assert.ok(code.includes(from), `CatchBoundary.js: no \`${from}\``); code = code.replace(from, to); };
stub(`import { ErrorComponent } from "../rx.js";`, `const ErrorComponent = () => "ERR";`);
stub(`import { renderInNonRouteComponentContext } from "./nonRouteComponentContext.js";`, `const renderInNonRouteComponentContext = f => f();`);
code = code.replaceAll(`from "solid-js"`, `from ${JSON.stringify(solidUrl)}`).replaceAll(`from "@solidjs/web"`, `from ${JSON.stringify(webUrl)}`);
const dir = mkdtempSync(join(tmpdir(), "rx-catch-"));
writeFileSync(join(dir, "CatchBoundary.mjs"), code);
const { CatchBoundary } = await import(pathToFileURL(join(dir, "CatchBoundary.mjs")).href);
const Solid = await import(solidUrl);
const { createComponent } = await import(webUrl);
rmSync(dir, { recursive: true, force: true });
const { createRoot, createSignal, createMemo, flush, untrack } = Solid;

const text = x => typeof x === "function" ? text(x()) : Array.isArray(x) ? x.map(text).join("") : x == null ? "" : String(x);
const wait = () => new Promise(r => setTimeout(r, 5));   // the boundary resets on its key from a microtask

function mount() {
  const [key, setKey] = createSignal(1);
  const [fail, setFail] = createSignal(false);
  const s = { mounts: 0, setNote: null, reset: null, setKey, setFail };
  function Child() {
    s.mounts++;
    const [note, setNote] = createSignal("-");
    s.setNote = setNote;
    const v = createMemo(() => { if (fail()) throw new Error("boom"); return key(); });   // fails on `fail`, which the key does not reach
    return () => `${v()}:${note()}`;
  }
  createRoot(() => {
    const out = createComponent(CatchBoundary, {
      getResetKey: () => key(),
      errorComponent: p => { s.reset = p.reset; return `ERR(${p.error.message})`; },
      get children() { return createComponent(Child, {}); },
    });
    const m = createMemo(() => text(out));
    s.frame = () => untrack(m);
  });
  s.step = async f => { f?.(); flush(); await wait(); flush(); return [s.frame(), s.mounts]; };
  return s;
}

{ // a key change with no error showing keeps the children: the same instance, its state with it
  const s = mount();
  assert.deepEqual(await s.step(), ["1:-", 1]);
  assert.deepEqual(await s.step(() => s.setNote("kept")), ["1:kept", 1]);
  assert.deepEqual(await s.step(() => s.setKey(2)), ["2:kept", 1]);
}
{ // Solid recovers the boundary when what threw answers again (D-41): no reset, no key, the same instance
  const s = mount();
  await s.step(() => s.setNote("kept"));
  assert.deepEqual(await s.step(() => s.setFail(true)), ["ERR(boom)", 1]);
  assert.deepEqual(await s.step(() => s.setFail(false)), ["1:kept", 1]);
  // Upstream at the pin: the boundary keeps the fallback's `reset` after that recovery (only its cleanup clears it), so
  // every later key change remounts the children although no error shows: healthy state is dropped. Kept for parity; an
  // RX `errored` has no such state (S-fail-5 instants 8–9). If this fails, upstream changed: update README R-a.
  await s.step(() => s.setNote("kept2"));
  assert.deepEqual(await s.step(() => s.setKey(2)), ["2:-", 2]);
  await s.step(() => s.setNote("kept3"));
  assert.deepEqual(await s.step(() => s.setKey(3)), ["3:-", 3]);
}
{ // a key change while the fallback shows remounts the children; a failure the key does not reach fails again
  const s = mount();
  await s.step(() => s.setFail(true));
  assert.deepEqual(await s.step(() => s.setKey(2)), ["ERR(boom)", 2]);
  assert.deepEqual(await s.step(() => s.setFail(false)), ["2:-", 2]);
}
{ // the error component's `reset` re-runs what threw, without a remount (RX: `refresh x`, or a retry row, S-fail-5)
  const s = mount();
  await s.step(() => s.setNote("kept"));
  await s.step(() => s.setFail(true));
  assert.deepEqual(await s.step(() => s.reset()), ["ERR(boom)", 1]);
  assert.deepEqual(await s.step(() => s.setFail(false)), ["1:kept", 1]);
}
console.log("catch-boundary: 4 groups pass (upstream CatchBoundary on Solid at the pin)");
