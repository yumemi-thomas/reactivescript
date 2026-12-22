// Copy of eval/results/package-audit-2026-12-17/ports.mjs that writes here and checks what it sees: the Tracker Pager
// advances 1 to 2, and the native timer's interval is cleared when its region ends, in both modes, with no page error.
import fs from "node:fs";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
const w = process.argv[2],
  root = process.cwd(),
  bin = root + "/compiler/target/release/rxc",
  req = createRequire(w + "/main.js");
process.env.PLAYWRIGHT_BROWSERS_PATH ??=
  root + "/compiler/node_modules/.ms-playwright";
const browser = await req(
  root + "/compiler/node_modules/playwright",
).chromium.launch();
const entry = w + "/main.rx",
  output = [];
fs.writeFileSync(
  w + "/clock.d.rx",
  "export const schedule: (callback: VoidFunction, delay: number) => number",
);
fs.writeFileSync(
  w + "/clock.js",
  "export const schedule=(cb,n)=>setInterval(cb,n)",
);
fs.writeFileSync(
  entry,
  `import {makeTimer} from "@rx-ports/solid-primitives/timer"
import {Pager} from "@tracker/ui"
import {schedule} from "./clock.js"
export default component App() {
 source page := 1
 source visible := true
 <div><Pager page={page} pages={3} onGo={p => {page := p}}/>
 {if visible { effect () { makeTimer(() => {}, 10, schedule) } <span>mounted</span> }}
 <button id="hide" onClick={() => { visible := false }}>hide</button></div>
}`,
);
try {
  const a = JSON.parse(
    execFileSync(bin, ["app", entry, "--target", "dom", "--spa"], {
      encoding: "utf8",
    }),
  );
  fs.writeFileSync(w + "/built.js", a.modules[a.entry ?? entry].code);
  for (const mode of ["development", "production"]) {
    const js = req("esbuild").buildSync({
      stdin: {
        contents:
          'import main from "./built.js";import {createApp} from "@reactivescript/runtime";const a=createApp({root:document.body});a.mount(main(a))',
        resolveDir: w,
      },
      logLevel: "silent",
      bundle: true,
      write: false,
      platform: "browser",
      conditions: ["browser", mode],
      define: { "process.env.NODE_ENV": JSON.stringify(mode) },
    }).outputFiles[0].text;
    const page = await browser.newPage(),
      log = { mode, errors: [] };
    output.push(log);
    page.on("pageerror", (e) => log.errors.push(String(e)));
    await page.evaluate(() => {
      const set = window.setInterval,
        clear = window.clearInterval;
      window.live = new Set();
      window.setInterval = (...a) => {
        const id = set(...a);
        live.add(id);
        return id;
      };
      window.clearInterval = (id) => {
        live.delete(id);
        clear(id);
      };
    });
    await page.addScriptTag({ content: js });
    const state = () =>
      page.evaluate(() => [document.body.innerText, live.size]);
    await page.waitForTimeout(100);
    log.before = await state();
    for (const b of ["next", "hide"]) {
      await page.locator("#" + b).click({ timeout: 2000 });
      await page.waitForTimeout(100);
      log[b] = await state();
    }
    console.log(log);
    await page.close();
  }
} finally {
  await browser.close();
  const want = (log) => log.errors.length === 0 && /previous1 \/ 3next/.test(log.before[0]) && log.before[1] === 1 && /previous2 \/ 3next/.test(log.next[0]) && log.next[1] === 1 && !/mounted/.test(log.hide[0]) && log.hide[1] === 0;
  const bad = output.filter(log => !want(log));
  if (bad.length || output.length !== 2) process.exitCode = 1;
  fs.writeFileSync(
    import.meta.dirname + "/ports.json",
    JSON.stringify(output, null, 2) + "\n",
  );
}
