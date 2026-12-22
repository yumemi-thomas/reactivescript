// Local, diagnostic-only probes. Report what happens without treating today's failures as expected behavior.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import rx from "../../../compiler/vite.mjs";
import { checkModules } from "../../../ref/src/check.ts";
import { loadModules } from "../../../ref/src/modules.ts";
import { readDisk } from "../../../ref/disk.ts";

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const compiler = createRequire(path.join(repo, "compiler/package.json"));
const { app } = compiler("./index.js");
const { analyze } = compiler("../tooling/rx-language-server/src/rxc.js");
const { chromium } = compiler("playwright");
const { buildSync } = createRequire(path.join(repo, "runtime/package.json"))("esbuild");
const fixture = name => readFileSync(new URL(name + ".rx", import.meta.url), "utf8");
const root = mkdtempSync(path.join(tmpdir(), "rx-audit-"));
function write(name, text) {
  const file = path.join(root, name);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
}
function report(file) {
  const native = JSON.parse(app(file));
  if (native.error) throw Error(native.error);
  const ref = checkModules(loadModules(file, readDisk));
  console.log(path.basename(file), "native", native.diagnostics?.map(d => d.code) ?? [], "reference", ref.diags.map(d => d.code));
  return native;
}

async function exercise(file) {
  const result = JSON.parse(app(file, "dom", null, true));
  if (!result.modules) return console.log("Browser fixture rejected", result.diagnostics ?? result.error);
  write("fixture.js", result.modules[file].code);
  const script = buildSync({
    stdin: { contents: `import {createApp} from "./dist/web.js";
      import main from "fixture";
      const rt = createApp({root: document.body});
      rt.mount(main(rt));`, resolveDir: path.join(repo, "runtime") },
    alias: { fixture: path.join(root, "fixture.js") }, nodePaths: [path.join(repo, "runtime/node_modules")],
    bundle: true, write: false, conditions: ["browser", "development"], define: { "process.env.NODE_ENV": '"development"' },
  }).outputFiles[0].text;
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", e => console.log("Browser error", e.message));
    await page.setContent("<body></body>");
    await page.addScriptTag({ content: script });
    for (const id of ["register", "close", "invoke"]) {
      await page.click("#" + id, { timeout: 4000 });
      console.log(id, "register buttons", await page.locator("#register").count(), "output", await page.locator("output").innerText());
    }
  } finally { await browser.close(); }
}

try {
  const lifetime = fixture("lifetime");
  const file = write("lifetime.rx", lifetime);
  report(file);
  report(write("direct.rx", lifetime.replace("register(() => n)", "handlers := [...handlers, () => n]")));
  report(write("safe.rx", lifetime.replace("register(() => n)", "register(() => 2)")));
  report(write("handler.rx", fixture("handler")));
  report(write("snapshot.rx", fixture("snapshot")));
  await exercise(file);

  const repeated = 'action save() {}\nexport default component App() {\n  <button onClick={save()} /><button onClick={save()} />\n}';
  const editor = analyze(file, repeated);
  console.log("Identical same-line calls", editor.diagnostics.length, "diagnostics for", editor.fixes.length, "proposed edits");

  const first = 'export default component App() { <b>first</b> }';
  const current = first.replace("first", "later");
  const entry = write("view.rx", first);
  const plugin = rx({ generate: false });
  const compile = source => plugin.compile(source, { id: entry, moduleId: entry, root, solid: { generate: "dom" }, addWatchFile() {} }).code;
  utimesSync(entry, 1700000000, 1700000000);
  const before = compile(first);
  write("view.rx", current);
  utimesSync(entry, 1700000000, 1700000000);
  console.log("Preserved mtime", { reusedOldCode: before === compile(current), freshHasEdit: JSON.parse(app(entry)).modules[entry].code.includes("later") });

  const store = "export source handlers: (() => number)[] := []\nexport action register(read: () => number) { handlers := [...handlers, read] }";
  const consumer = from => 'import { register } from "' + from + '"\n' + lifetime.replace(/^  (?:source handlers|action register).*\n/gm, "").replace("result := handlers[0]()", "result := 0");
  write("store.rx", store);
  report(write("across.rx", consumer("./store.rx")));
  const kit = path.join(root, "node_modules/kit");
  for (const name of ["typescript", "solid-js", "@solidjs"]) {
    mkdirSync(path.join(root, "node_modules"), { recursive: true });
    symlinkSync(path.join(repo, "ref/node_modules", name), path.join(root, "node_modules", name), "dir");
  }
  const row = name => ({
    reactivescript: "./dist/" + name + ".d.rx", types: "./dist/" + name + ".d.ts",
    browser: "./dist/browser/" + name + ".js", node: "./dist/server/" + name + ".js", default: "./dist/browser/" + name + ".js"
  });
  function build(extra) {
    write("node_modules/kit/package.json", JSON.stringify({ name: "kit", version: "1.0.0", type: "module", files: ["dist"], exports: { ".": row("index"), ...extra } }));
    execFileSync(process.execPath, [path.join(repo, "compiler/build-lib.mjs")], { cwd: kit });
  }
  write("node_modules/kit/src/index.rx", store);
  write("node_modules/kit/src/extra.rx", "export fn read() => 1");
  build({ "./extra": row("extra") });
  rmSync(path.join(kit, "src/extra.rx"));
  build({});
  const pack = JSON.parse(execFileSync("npm", ["pack", "--dry-run", "--ignore-scripts", "--offline", "--json"], { cwd: kit, encoding: "utf8" }));
  console.log("Removed entry still in pack list", pack[0].files.filter(f => f.path.includes("extra")).map(f => f.path));
  rmSync(path.join(kit, "src"), { recursive: true });
  report(write("package.rx", consumer("kit")));
  const project = write("tsconfig.json", JSON.stringify({ compilerOptions: { jsx: "preserve", jsxImportSource: "@solidjs/web", strict: true,
    target: "ES2022", module: "ESNext", moduleResolution: "Bundler", allowImportingTsExtensions: true, skipLibCheck: true, types: [] },
    files: ["lifetime.rx", "across.rx", "package.rx", "handler.rx"] }));
  const typed = spawnSync(process.execPath, [path.join(repo, "tooling/rx-language-server/bin/tsc.js"), "--noEmit", "-p", project], { encoding: "utf8" });
  console.log("rx-tsc status", typed.status, typed.stdout, typed.stderr);
} finally { rmSync(root, { recursive: true, force: true }); }
