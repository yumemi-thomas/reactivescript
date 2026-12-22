import fs from "node:fs";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
const w = process.argv[2],
  root = process.cwd(),
  bin = root + "/compiler/target/release/rxc",
  req = createRequire(w + "/main.js");
process.env.PLAYWRIGHT_BROWSERS_PATH ??=
  root + "/compiler/node_modules/.ms-playwright";
for (const p of ["solid-js", "@solidjs"])
  fs.symlinkSync(
    root + "/bench/misuse/.out/ws/node_modules/" + p,
    w + "/node_modules/" + p,
  );
fs.mkdirSync(w + "/node_modules/@reactivescript/runtime", { recursive: true });
for (const p of ["dist", "package.json", "rx-lib.d.ts"])
  fs.cpSync(
    root + "/runtime/" + p,
    w + "/node_modules/@reactivescript/runtime/" + p,
    { recursive: true },
  );
const browser = await req(
  root + "/compiler/node_modules/playwright",
).chromium.launch();
const rows = JSON.parse(fs.readFileSync(import.meta.dirname + "/matrix.json"));
const entry = w + "/main.rx",
  output = [];
const names =
  "register, kept, relay, boxed, pair, via, pack, pass, count, bump, invoke";
fs.writeFileSync(
  w + "/tsconfig.json",
  JSON.stringify({
    compilerOptions: {
      strict: true,
      target: "ESNext",
      module: "ESNext",
      moduleResolution: "Bundler",
      jsx: "preserve",
      skipLibCheck: true,
    },
    include: ["main.rx", "main.ts"],
  }),
);
fs.writeFileSync(w + "/main.ts", "export {}");
try {
  for (const id of [
    "retain-3-false",
    "retain-5-false",
    "retain-8-false",
    "retain-3-true",
    "feedback-invoke(bump)",
    "feedback-[bump].forEach(f => { f() })",
  ]) {
    const body = rows.find((x) => x.id === id).body;
    fs.writeFileSync(
      entry,
      "import { " +
        names +
        ' } from "rx-two"\nexport default component App() {\n' +
        body +
        "\n}",
    );
    const t = spawnSync(
      process.execPath,
      [
        root + "/tooling/rx-language-server/bin/tsc.js",
        "--noEmit",
        "--pretty",
        "false",
        "-p",
        "tsconfig.json",
        "--rx-strict",
      ],
      { cwd: w, encoding: "utf8", env: { ...process.env, RXC: bin } },
    );
    const result = {
      id,
      ts: t.status,
      diagnostics: (t.stdout + t.stderr).slice(0, 550),
      body,
    };
    const r = spawnSync(bin, ["app", entry, "--target", "dom", "--spa"], {
      encoding: "utf8",
    });
    const app = JSON.parse(r.stdout);
    if (!app.modules) {
      console.log(id, app);
      continue;
    }
    fs.writeFileSync(w + "/built.js", app.modules[app.entry ?? entry].code);
    for (const mode of ["production", "development"]) {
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
        log = (result[mode] = []);
      page.on("pageerror", (e) => log.push(String(e)));
      page.on("console", (m) => {
        if (m.type() === "error") log.push(m.text());
      });
      await page.addScriptTag({ content: js });
      for (const b of id.startsWith("retain")
        ? ["", "keep", "close", "read"]
        : [""]) {
        if (b && !(await page.locator("#" + b).count())) break;
        if (b) await page.locator("#" + b).click({ timeout: 1800 });
        await page.waitForTimeout(100);
        log.push(await page.locator("body").innerText());
      }
      await page.close();
    }
    console.log(
      result.id,
      result.ts,
      result.diagnostics,
      result.production,
      result.development,
    );
    output.push(result);
  }
} finally {
  await browser.close();
  fs.writeFileSync(
    import.meta.dirname + "/runtime.json",
    JSON.stringify(output, null, 2) + "\n",
  );
}
