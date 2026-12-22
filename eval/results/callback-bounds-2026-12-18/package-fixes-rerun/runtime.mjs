// Browser half of harness.mjs (argv[2]: its workspace, with rx-leaf, rx-one and rx-two installed). Through the two
// installed barrels: the audit's counterexamples are refused before anything runs (by `rxc app` and by strict rx-tsc),
// and the accepted controls run in Chromium, development and production, as the program says. Exit 1 on any difference.
import fs from "node:fs";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
const w = process.argv[2],
  root = process.cwd(),
  bin = root + "/compiler/target/release/rxc",
  req = createRequire(w + "/main.js");
process.env.PLAYWRIGHT_BROWSERS_PATH ??= root + "/compiler/node_modules/.ms-playwright";
for (const p of ["solid-js", "@solidjs"]) if (!fs.existsSync(w + "/node_modules/" + p)) fs.symlinkSync(root + "/bench/misuse/.out/ws/node_modules/" + p, w + "/node_modules/" + p);
fs.mkdirSync(w + "/node_modules/@reactivescript/runtime", { recursive: true });
for (const p of ["dist", "package.json", "rx-lib.d.ts"]) fs.cpSync(root + "/runtime/" + p, w + "/node_modules/@reactivescript/runtime/" + p, { recursive: true });
const rows = JSON.parse(fs.readFileSync(import.meta.dirname + "/matrix.json"));
const entry = w + "/main.rx", output = [], failures = [];
const names = rows.find((r) => r.port === "custom") && "register, kept, relay, boxed, pair, via, pack, pass, count, bump, invoke, call, ignore, saved, stash, twice, each, field";
fs.writeFileSync(w + "/tsconfig.json", JSON.stringify({ compilerOptions: { strict: true, target: "ESNext", module: "ESNext", moduleResolution: "Bundler", jsx: "preserve", skipLibCheck: true }, include: ["main.rx", "main.ts"] }));
fs.writeFileSync(w + "/main.ts", "export {}");
const browser = await req(root + "/compiler/node_modules/playwright").chromium.launch();
// [id, refused with, clicks, what the page shows after the last click in both modes]
const plan = [
  ["retain-3-false", "REGION_ESCAPE"], ["retain-5-false", "REGION_ESCAPE"], ["retain-8-false", "REGION_ESCAPE"],
  ["feedback-invoke(bump)", "EFFECT_WRITES_OWN_SOURCE"], ["feedback-invoke(() => { bump() })", "EFFECT_WRITES_OWN_SOURCE"],
  ["feedback-[bump].forEach(f => { f() })", "EFFECT_WRITES_OWN_SOURCE"], ["feedback-pass(invoke)(bump)", "EFFECT_WRITES_OWN_SOURCE"],
  ["retain-3-true", null, ["keep", "close", "read"], "closeread9disposed"],
  ["retain-5-true", null, ["keep", "close", "read"], "closeread9disposed"],
  ["retain-8-true", null, ["keep", "close", "read"], "closeread9disposed"],
  ["immediate pack({send:call},() => n)", null, ["keep", "close"], "closeread0disposed"],
  ["immediate [call].forEach(f => { f(() => n) })", null, ["keep", "close"], "closeread0disposed"],
  ["no-feedback-ignore(bump)", null, [], "0"],
  ["no-feedback-stash(bump)", null, [], "0"],
  ["no-feedback-invoke(() => {})", null, [], "0"],
];
try {
  for (const [id, refused, clicks, shows] of plan) {
    const body = rows.find((x) => x.id === id && x.port === "custom").body;
    fs.writeFileSync(entry, "import { " + names + ' } from "rx-two"\nexport default component App() {\n' + body + "\n}");
    const t = spawnSync(process.execPath, [root + "/tooling/rx-language-server/bin/tsc.js", "--noEmit", "--pretty", "false", "-p", "tsconfig.json", "--rx-strict"],
      { cwd: w, encoding: "utf8", env: { ...process.env, RXC: bin } });
    const result = { id, ts: t.status, diagnostics: (t.stdout + t.stderr).slice(0, 600), body };
    const r = spawnSync(bin, ["app", entry, "--target", "dom", "--spa"], { encoding: "utf8", maxBuffer: 1 << 26 });
    const app = JSON.parse(r.stdout);
    if (refused) {
      result.refused = [...new Set((app.diagnostics ?? []).map((d) => d.code))];
      result.built = !!app.modules;
      const ok = !app.modules && result.refused.includes(refused) && t.status !== 0 && result.diagnostics.includes(refused);
      if (!ok) failures.push(id);
      console.log(ok ? "✓" : "✗", id, "refused before it runs:", result.refused.join(","), "| rx-tsc --rx-strict exit", t.status);
      output.push(result);
      continue;
    }
    if (!app.modules || t.status !== 0) { failures.push(id); console.log("✗", id, "not built", JSON.stringify(app.diagnostics ?? app).slice(0, 300), t.status, result.diagnostics); output.push(result); continue; }
    fs.writeFileSync(w + "/built.js", app.modules[app.entry ?? entry].code);
    for (const mode of ["production", "development"]) {
      const js = req("esbuild").buildSync({
        stdin: { contents: 'import main from "./built.js";import {createApp} from "@reactivescript/runtime";const a=createApp({root:document.body});a.mount(main(a))', resolveDir: w },
        logLevel: "silent", bundle: true, write: false, platform: "browser", conditions: ["browser", mode], define: { "process.env.NODE_ENV": JSON.stringify(mode) },
      }).outputFiles[0].text;
      const page = await browser.newPage(), log = (result[mode] = []);
      page.on("pageerror", (e) => log.push("error: " + String(e)));
      page.on("console", (m) => { if (m.type() === "error") log.push("error: " + m.text()); });
      await page.addScriptTag({ content: js });
      await page.waitForTimeout(150);
      log.push(await page.locator("body").innerText());
      for (const b of clicks) {
        await page.locator("#" + b).click({ timeout: 1800 });
        await page.waitForTimeout(100);
        log.push(await page.locator("body").innerText());
      }
      await page.close();
      const ok = log.at(-1).replace(/\s+/g, "") === shows && !log.some((l) => l.startsWith("error: "));
      if (!ok) failures.push(id + " " + mode);
      console.log(ok ? "✓" : "✗", id, mode, JSON.stringify(log));
    }
    output.push(result);
  }
} finally {
  await browser.close();
  fs.writeFileSync(import.meta.dirname + "/runtime.json", JSON.stringify(output, null, 2) + "\n");
}
if (failures.length) { console.log("runtime failures:", failures); process.exit(1); }
