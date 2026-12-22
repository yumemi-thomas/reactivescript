// Developer helper: check one app's control in each mode (node lib/try.mjs <app> [mode]).
import * as h from "./harness.mjs";
import { loadApp } from "./apps.mjs";
const [id, only] = process.argv.slice(2);
const s = h.rxcSnapshot(); h.useRxc(s.path); h.workspace();
const app = await loadApp(id);
for (const mode of only ? [only] : ["reviewed", "generated", "permissive"]) {
  const { dir, gen } = h.stage(app, mode);
  if (gen) console.log("generated:", JSON.stringify(gen.packages ?? gen), JSON.stringify(gen.locals ?? ""), gen.error ?? "");
  for (const e of app.entries) { const c = h.check(dir, e, { spa: app.spa }); console.log(mode, e, `${c.ms}ms`, c.diags.map(d => `${d.code}@${d.file}:${d.line} ${d.msg.slice(0, 150)}`).join("\n  ") || "clean"); }
  if (!process.env.NOTS) { const t = h.typescript(dir); console.log(mode, "ts", `${t.ms}ms`, [...t.errors, ...t.rx].map(d => `${d.code}@${d.file}:${d.line} ${d.msg.slice(0, 300)}`).join("\n  ") || "clean", t.raw ?? ""); }
}
