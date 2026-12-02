// A scenario program compiled for the runners: ref/compile/emit.ts then Solid's transform() — or, with RX_CRATE=1, the
// Rust crate (compiler/, `rxc lower`, spec/11 CP-7), so that compile/run.ts and ssr/run.ts run the crate's output.
// `handlers` are a table's handler rows (their statements, unparsed), compiled into the program as both runners need.
import { readFileSync, existsSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { moduleSet, type Scenario } from "../src/scenario.ts";
import { parseStmts } from "../src/parse.ts";
import { loadModules } from "../src/modules.ts";
import { compileModules, CompileError } from "./emit.ts";
import { lowerViews, STRING_RENDERER, type Lowering as Target } from "./jsx.ts";

export type Built = { entry: string; css: string; views: (target: Target) => Map<string, string> };
export const crate = !!process.env.RX_CRATE;
/** 14 DEV-4b: RX_DEV=1, the browser's modules (dom, universal) are a development build's — each source under its key —
 *  and the server's (ssr) the production lowering, as under the dev server. */
export const devClient = !!process.env.RX_DEV;
const rxc = fileURLToPath(new URL(`../../compiler/target/${process.env.RX_PROFILE ?? "release"}/rxc`, import.meta.url));
// (RX_BUILT: whoever runs this built it. On macOS cargo takes target/release/rxc away for a moment to write it again, also when nothing changed)
if (crate && process.env.RX_BUILT !== "1") execFileSync("cargo", ["build", "--profile", process.env.RX_PROFILE ?? "release", "--quiet"], { cwd: fileURLToPath(new URL("../../compiler/", import.meta.url)), stdio: "inherit" });

/** Throws CompileError when the program is not compiled; the caller has run the checker. */
export function build(sc: Scenario, src: string, handlers: string[]): Built {
  if (!crate) {
    const extraStmts = handlers.map(h => { try { return parseStmts(h); } catch { return []; } });
    const out = compileModules(moduleSet(sc, src), { extraStmts });
    const dev = devClient ? compileModules(moduleSet(sc, src), { extraStmts, dev: "" }) : out;
    return { entry: out.entry, css: out.css, views: t => lowerViews(t === "ssr" ? out.files : dev.files, t) };
  }
  const files: Record<string, string> = {};
  const read = (p: string) => { const s = p === sc.entry ? src : sc.modules.get(p) ?? (existsSync(p) && statSync(p).isFile() ? readFileSync(p, "utf8") : undefined); if (s !== undefined) files[p] = s; return s; };
  loadModules(sc.entry, read);
  const req = { id: sc.name, entry: sc.entry, files, conformance: true, extra: handlers, renderer: STRING_RENDERER };
  const [r, rd = r] = JSON.parse(execFileSync(rxc, ["lower"], { input: JSON.stringify(devClient ? [req, { ...req, dev: "" }] : [req]), maxBuffer: 1 << 30 }).toString());
  if (r.compileError) throw new CompileError(r.compileError);
  if (r.refused || r.error || r.panic) throw new Error(`crate: ${JSON.stringify(r)}`);
  const views = (t: Target) => {
    const m = new Map<string, string>();
    for (const [name, ts] of Object.entries((t === "ssr" ? r : rd).files as Record<string, Record<Target, string | { error: string }>>)) {
      const code = ts[t];
      if (typeof code !== "string") throw new Error(`crate: ${name} ${t}: ${code.error}`);
      m.set(name, code);
    }
    return m;
  };
  return { entry: r.entry, css: r.css, views };
}
