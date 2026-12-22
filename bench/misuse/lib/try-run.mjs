// Developer helper: drive one app's control (node lib/try-run.mjs <app> [mode]).
import * as h from "./harness.mjs";
import { loadApp } from "./apps.mjs";
import { runtime } from "./runtime.mjs";
const [id, mode = "reviewed"] = process.argv.slice(2);
const s = h.rxcSnapshot(); h.useRxc(s.path); h.workspace();
const app = await loadApp(id);
const { dir } = h.stage(app, mode);
const t0 = Date.now();
const r = await runtime(app, dir);
await h.closeBrowser();
for (const c of r.checks) console.log(c.ok ? "✓" : "✗", c.name, c.ok ? "" : c.got);
console.log("problems:", r.problems, "error:", r.error, "stopped:", r.stopped, r.why ?? "", `${Date.now() - t0}ms`);
process.exit(0);
