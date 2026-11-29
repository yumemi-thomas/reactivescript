// One lane of ref/mutants/run.mjs, in a process of its own (the runner kills it past its time or its memory and starts
// another): sent one mutant at a time, it answers what the lane made of it.
//   ref       ref/'s loader and checker (src/modules.ts, src/check.ts) as an app is checked (bench/ref-check.ts); for a
//             program both accept, the files the loader read, ref/'s compiler's modules (compile/emit.ts, lowered for
//             universal, dom and ssr) and, for a program of .rx modules only, its interpreter run (src/runtime.ts)
//   universal the crate's universal module over compile/rt.ts              --conditions=browser --conditions=development
//   dom       the crate's dom module over compile/rt-web.ts, in happy-dom   (the same conditions)
//   ssr       the crate's ssr module over compile/rt-server.ts, rendered    (default conditions: Solid's server build)
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { readFileSync } from "node:fs";

const lane = process.argv[2];
type Job = { id: string; path: string; entry?: string };
type Answer = Record<string, unknown>;
process.on("unhandledRejection", () => {});
const tick = () => new Promise(r => setTimeout(r, 0));
const msg = (e: unknown) => String((e as Error)?.stack ?? e).split("\n").slice(0, 3).join(" | ").slice(0, 400);

let run: (j: Job) => Promise<Answer>;
if (lane === "ref") {
  const { loadModules } = await import("../src/modules.ts");
  const { checkModules } = await import("../src/check.ts");
  const { Runtime } = await import("../src/runtime.ts");
  const { compileModules, CompileError } = await import("../compile/emit.ts");
  const { lowerViews, STRING_RENDERER } = await import("../compile/jsx.ts");
  const read = (p: string) => { try { return readFileSync(p, "utf8"); } catch { return undefined; } };
  run = async (j) => {
    const files: Record<string, string> = {};
    const rec = (p: string) => { const s = read(p); if (s !== undefined) files[p] = s; return s; };
    let set: any;
    try { set = loadModules(j.path, rec, false); }
    catch (e) { const code = (e as any)?.code ?? ((e as Error)?.constructor?.name === "ParseError" ? "PARSE" : undefined); return code ? { check: { kind: "refused", load: true, diags: [{ code, line: Number(/\bline (\d+)/.exec(String((e as Error)?.message))?.[1] ?? 0) }] } } : { check: { kind: "error", msg: msg(e) } }; }
    let checked: any;
    try { checked = checkModules(set, false, false, []); } catch (e) { return { check: { kind: "error", msg: `checkModules threw: ${msg(e)}` } }; }
    const row = (d: any) => ({ code: d.code, line: d.line, file: d.file ?? j.path });
    const r: Answer = { check: checked.diags.length ? { kind: "refused", diags: checked.diags.map(row) } : { kind: "accepted" }, advice: (checked.advice ?? []).map(row) };
    if (checked.diags.length) return r;
    r.files = files;
    r.fileNames = Object.keys(files); r.rxOnly = Object.keys(files).every(p => (p.endsWith(".rx") && !p.endsWith(".d.rx")) || p.endsWith("package.json"));
    try {
      const c = compileModules(set, {});
      const out: Record<string, Record<string, string>> = {};
      for (const t of ["universal", "dom", "ssr"] as const) for (const [name, code] of lowerViews(c.files, t)) (out[name] ??= {})[t] = code;
      r.lower = { entry: c.entry, css: c.css, files: out };
    } catch (e) { r.lower = e instanceof CompileError ? { compileError: (e as Error).message } : { error: msg(e) }; }
    // a failure nothing catches is shown by the interpreter as `#error` where it is read (fmt), where Solid's runtimes throw it
    // out of the read: a frame that holds it is a throw here (README F14: read as clean, so the lanes looked unalike)
    if (r.rxOnly) { try { const rt = new Runtime(set); const fr = rt.step([]); r.interp = fr.some(f => f.frame.includes("#error")) ? { kind: "threw", msg: `a failure nothing catches, shown as #error: ${fr.map(f => f.frame).join(" | ").slice(0, 200)}` } : { kind: "ok" }; } catch (e) { r.interp = { kind: "threw", msg: msg(e) }; } }
    void STRING_RENDERER;
    return r;
  };
} else if (lane === "universal") {
  const { createApp, flush } = await import("../compile/rt.ts");
  run = async (j) => {
    const app = createApp();
    try { const main = (await import(pathToFileURL(j.entry!).href)).default; const dispose = app.mount(main(app)); flush(); await tick(); flush(); try { (dispose as any)?.(); } catch {} return { kind: "ok" }; }
    catch (e) { return { kind: "threw", msg: msg(e) }; }
  };
} else if (lane === "dom") {
  const require = createRequire(import.meta.url);
  const { GlobalRegistrator } = require(require.resolve("@happy-dom/global-registrator", { paths: [new URL("../../bench/.out/ws/", import.meta.url).pathname] }));
  GlobalRegistrator.register();
  const { createApp, flush } = await import("../compile/rt-web.ts");
  run = async (j) => {
    const root = document.createElement("div"); document.body.appendChild(root);
    const app = createApp({ root } as any) as any;
    try { const main = (await import(pathToFileURL(j.entry!).href)).default; const dispose = app.mount(main(app)); flush(); await tick(); flush(); try { dispose?.(); } catch {} root.remove(); return { kind: "ok" }; }
    catch (e) { root.remove(); return { kind: "threw", msg: msg(e) }; }
  };
} else if (lane === "ssr") {
  const { createApp } = await import("../compile/rt-server.ts");
  const SETTLE = Number(process.env.MUT_SETTLE ?? 300);   // ms after the stream's last write
  run = async (j) => {
    const app = createApp({}) as any;
    try {
      const main = (await import(pathToFileURL(j.entry!).href)).default;
      // judged as the other lanes judge a mount, by what it throws: a stream still waiting, past its last write, on a flight
      // the harness never answers (an import of a module that is not there, README H1) has rendered what it will — universal
      // and dom mount, flush and go on without waiting for it either
      await new Promise<void>((resolve, reject) => { let quiet: ReturnType<typeof setTimeout> | undefined; try { app.stream(main(app), { write: () => { clearTimeout(quiet); quiet = setTimeout(resolve, SETTLE); }, end: () => { clearTimeout(quiet); resolve(); } }); } catch (e) { reject(e); } });
      return { kind: "ok" };
    } catch (e) { return { kind: "threw", msg: msg(e) }; }
  };
} else throw new Error(`unknown lane ${lane}`);

process.on("message", async (j: Job | null) => {
  if (j === null) process.exit(0);
  let r: Answer;
  try { r = await run(j); } catch (e) { r = { kind: "error", msg: msg(e) }; }
  process.send!({ id: j.id, r });
});
process.send!({ ready: true });
