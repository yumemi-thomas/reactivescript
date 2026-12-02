// One lane of ref/test262/run.mjs, run in a process of its own (the runner kills it when a case outlives its time or its
// memory, and starts another): it is sent one case at a time and answers what the lane made of it.
//   ref       ref/'s parser and checker (src/check.ts), its interpreter (src/runtime.ts) and its compiler (compile/emit.ts,
//             universal) — node --experimental-strip-types --conditions=browser --conditions=development
//   universal the crate's universal module over compile/rt.ts                 (the same conditions)
//   dom       the crate's dom module over compile/rt-web.ts, in happy-dom      (the same conditions)
//   ssr       the crate's ssr module over compile/rt-server.ts, rendered       (default conditions: Solid's server build)
// The value is caught where the program hands it to `str` (`w = str(v)`): the runtime's `__B.str`, or the interpreter's,
// is replaced by a function that keeps what it is given — the equation's own value, before any formatting.
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { runtimeAt } from "../compile/runtime-at.mjs";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { enc } from "./encode.mjs";

const lane = process.argv[2];
const outDir = process.argv[3];
type Case = { id: string; path: string; entry?: string };
type Answer = { kind: "value"; enc: string } | { kind: "refused"; codes: string[] } | { kind: "error"; msg: string } | { kind: "none"; msg?: string };
process.on("unhandledRejection", () => {});
const tick = () => new Promise(r => setTimeout(r, 0));
const caught = (got: unknown[], err?: unknown): Answer => got.length ? { kind: "value", enc: enc(got[0]) } : err ? { kind: "error", msg: String((err as Error)?.stack ?? err).split("\n").slice(0, 3).join(" | ") } : { kind: "none" };

let run: (c: Case) => Promise<Record<string, Answer>>;
if (lane === "ref") {
  const { moduleSet } = await import("../src/scenario.ts");
  const { checkModules } = await import("../src/check.ts");
  const { Runtime } = await import("../src/runtime.ts");
  const { compileModules } = await import("../compile/emit.ts");
  const { lowerViews } = await import("../compile/jsx.ts");
  const { createApp, flush } = await import("../compile/rt.ts");
  let got: unknown[] = [];
  const proto = Runtime.prototype as any; const langFn = proto.langFn;
  proto.langFn = function (name: string) { return name === "str" ? (x: unknown) => { got.push(x); return "ok"; } : langFn.call(this, name); };
  run = async (c) => {
    const src = readFileSync(c.path, "utf8");
    const sc = { entry: c.path, modules: new Map() } as any;
    const r: Record<string, Answer> = {};
    let set: any;
    try { set = moduleSet(sc, src); const d = checkModules(set).diags; r["ref-check"] = d.length ? { kind: "refused", codes: [...new Set(d.map((x: any) => x.code))] as string[] } : { kind: "value", enc: "accepted" }; }
    catch (e) { const code = (e as any)?.code ?? ((e as Error)?.constructor?.name === "ParseError" ? "PARSE" : undefined); r["ref-check"] = code ? { kind: "refused", codes: [code] } : { kind: "error", msg: String((e as Error)?.message ?? e).slice(0, 300) }; }
    if (r["ref-check"].kind !== "value") return r;
    got = []; try { const rt = new Runtime(set); rt.step([]); r["ref-interp"] = caught(got); } catch (e) { r["ref-interp"] = caught(got, e); }
    got = [];
    try {
      const out = compileModules(set); const files = lowerViews(out.files, "universal");
      const dir = `${outDir}/ref/${c.id}/`; mkdirSync(dir, { recursive: true });
      for (const [name, js] of files) writeFileSync(dir + name, runtimeAt(js, "universal"));
      const app = createApp(); const seen: unknown[] = []; (app.B as any).str = (x: unknown) => { seen.push(x); return "ok"; };
      const main = (await import(pathToFileURL(dir + out.entry).href)).default;
      const dispose = app.mount(main(app)); flush(); await tick(); flush();
      r["ref-compiled"] = caught(seen); try { (dispose as any)?.(); } catch {}
    } catch (e) { r["ref-compiled"] = { kind: "error", msg: String((e as Error)?.message ?? e).slice(0, 300) }; }
    return r;
  };
} else if (lane === "universal") {
  const { createApp, flush } = await import("../compile/rt.ts");
  run = async (c) => {
    const app = createApp(); const seen: unknown[] = []; (app.B as any).str = (x: unknown) => { seen.push(x); return "ok"; };
    try { const main = (await import(pathToFileURL(c.entry!).href)).default; const dispose = app.mount(main(app)); flush(); await tick(); flush(); try { (dispose as any)?.(); } catch {} return { "crate-universal": caught(seen) }; }
    catch (e) { return { "crate-universal": caught(seen, e) }; }
  };
} else if (lane === "dom") {
  const require = createRequire(import.meta.url);
  const { GlobalRegistrator } = require(require.resolve("@happy-dom/global-registrator", { paths: [new URL("../../bench/.out/ws/", import.meta.url).pathname] }));
  GlobalRegistrator.register();
  const { createApp, flush, prelude } = await import("../compile/rt-web.ts");
  run = async (c) => {
    const root = document.createElement("div"); document.body.appendChild(root);
    const app = createApp({ root } as any) as any; const seen: unknown[] = []; prelude(app).str = (x: unknown) => { seen.push(x); return "ok"; };
    try { const main = (await import(pathToFileURL(c.entry!).href)).default; const dispose = app.mount(main(app)); flush(); await tick(); flush(); try { dispose?.(); } catch {} root.remove(); return { "crate-dom": caught(seen) }; }
    catch (e) { return { "crate-dom": caught(seen, e) }; }
  };
} else if (lane === "ssr") {
  const { createApp } = await import("../compile/rt-server.ts");
  run = async (c) => {
    const app = createApp({ conformance: true }) as any; const seen: unknown[] = []; app.B.str = (x: unknown) => { seen.push(x); return "ok"; };
    try {
      const main = (await import(pathToFileURL(c.entry!).href)).default;
      await new Promise<void>((resolve, reject) => { try { app.stream(main(app), { write: () => {}, end: () => resolve() }); } catch (e) { reject(e); } });
      return { "crate-ssr": caught(seen) };
    } catch (e) { return { "crate-ssr": caught(seen, e) }; }
  };
} else throw new Error(`unknown lane ${lane}`);

process.on("message", async (c: Case | null) => {
  if (c === null) process.exit(0);
  let r: Record<string, Answer>;
  try { r = await run(c); } catch (e) { r = { [lane]: { kind: "error", msg: String((e as Error)?.message ?? e).slice(0, 300) } }; }
  process.send!({ id: c.id, r });
});
process.send!({ ready: true });
