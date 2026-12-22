// Probe library for eval/results/remaining-fixes-2026-12-17 (a copy of ../review-fixes-2026-12-17/probes/lib.mjs), over
// bench/misuse/lib/harness.mjs.
// SIDE=after (default) uses the checkout's builds: compiler/target/release/rxc and runtime/dist.
// SIDE=before uses a snapshot taken before the fixes, which is not in the repository: BEFORE_RXC=<rxc binary>
// BEFORE_RUNTIME=<runtime dist folder> (the run that made logs-before used rxc 5cb162d2b3e0…, runtime web.js 3f895603d790…).
// MISUSE_OUT (default: ./out beside this file, ignored by git) holds the workspaces; each probe removes its own projects.
import path from "node:path"; import { mkdirSync, writeFileSync, rmSync, existsSync, readdirSync, symlinkSync, cpSync, copyFileSync, chmodSync } from "node:fs";
const R = path.resolve(import.meta.dirname, "../../../..");
export const side = process.env.SIDE ?? "after";
const out = path.join(process.env.MISUSE_OUT ?? path.join(import.meta.dirname, "out"), side);
process.env.MISUSE_OUT = out;
const ws = path.join(out, "ws"), nm = path.join(ws, "node_modules");
if (!existsSync(nm)) {
  // the libraries bench/misuse installs, linked rather than installed again (run bench/misuse once first)
  mkdirSync(nm, { recursive: true });
  const from = path.join(R, "bench/misuse/.out/ws/node_modules");
  for (const e of readdirSync(from)) if (e !== "@reactivescript" && !e.startsWith(".")) symlinkSync(path.join(from, e), path.join(nm, e));
  cpSync(path.join(R, "bench/misuse/package.json"), path.join(ws, "package.json"));
}
export const h = await import(path.join(R, "bench/misuse/lib/harness.mjs"));
h.workspace();
const rtFrom = side === "before" ? process.env.BEFORE_RUNTIME : path.join(R, "runtime/dist");
if (!rtFrom) throw Error("SIDE=before needs BEFORE_RXC and BEFORE_RUNTIME");
rmSync(path.join(nm, "@reactivescript/runtime/dist"), { recursive: true, force: true });
cpSync(rtFrom, path.join(nm, "@reactivescript/runtime/dist"), { recursive: true });
const rxc = path.join(out, "rxc");
copyFileSync(side === "before" ? process.env.BEFORE_RXC : path.join(R, "compiler/target/release/rxc"), rxc);
chmodSync(rxc, 0o755);
h.useRxc(rxc);
export const sha = { rxc: h.sha(rxc).slice(0, 12), web: h.sha(path.join(nm, "@reactivescript/runtime/dist/web.js")).slice(0, 12) };
console.log(`# side=${side} rxc=${sha.rxc} web.js=${sha.web}`);
let n = 0;
export function proj(files) { const dir = path.join(out, `p${process.pid}-${n++}`); mkdirSync(dir, { recursive: true }); h.ownModules(dir); for (const [f, t] of Object.entries(files)) { mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); writeFileSync(path.join(dir, f), t); } return dir; }
export const clean = d => rmSync(d, { recursive: true, force: true });
export function chk(name, files, show = true) {
  const dir = proj(files); const r = h.check(dir, "main.rx", { spa: true });
  if (show) { console.log(`${side} ${name}`.padEnd(64), r.diags.map(d => `${d.code}@${d.line}`).join(",") || "ok", r.advice.length ? "| advice " + r.advice.map(d => `${d.code}@${d.line}`).join(",") : ""); clean(dir); if (process.env.MSG) for (const d of [...r.diags, ...r.advice]) console.log("    ", d.msg.slice(0, 500)); }
  r.dir = dir; return r;
}
export async function run(name, files, drive, { mode = process.env.MODE ?? "development", ssr = false, api, init } = {}) {
  const r0 = chk(name, files, false);
  if (r0.diags.length) { console.log(`${side} [${mode.slice(0, 4)}] ✗ refused ${name}`, JSON.stringify(r0.diags.map(d => [d.code, d.line, d.msg.slice(0, 260)]))); clean(r0.dir); return { refused: r0.diags.map(d => d.code) }; }
  const r = new h.Runner(r0.dir, "main.rx", true, mode);
  try {
    const u = await r.serve({ exposeDispose: true, ssr, api }); const p = await r.open(u); p.setDefaultTimeout(3000);
    // a page without `scheduler.postTask`, for instance: run before the app, then the page is loaded again
    if (init) { await p.addInitScript(init); await p.reload(); await p.waitForFunction(() => window.__mounted, null, { timeout: 10000 }); }
    await p.waitForTimeout(50); const out = await drive(p, r);
    console.log(`${side} [${mode.slice(0, 4)}] ${name}:`, JSON.stringify(out), r.problems.length ? `\n      PROBLEMS(${r.problems.length}) ` + JSON.stringify(r.problems.map(x => x.text.slice(0, 260))).slice(0, +(process.env.PW ?? 300)) : "", r0.advice.length ? "advice " + r0.advice.map(a => a.code) : "");
    return { out, problems: r.problems };
  } catch (e) { console.log(`${side} [${mode}] ${name} THREW`, e.message.slice(0, 400), JSON.stringify(r.problems).slice(0, 500)); return { threw: e.message }; }
  finally { await r.close(); clean(r0.dir); }
}
