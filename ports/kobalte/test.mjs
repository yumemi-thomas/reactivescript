import "../fresh.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildSync } from "esbuild";
import { chromium } from "playwright";
import { app } from "@reactivescript/compiler";
import { createApp, generateHydrationScript } from "@reactivescript/runtime/server";

import { trackResources } from "./test/lifecycle.mjs";
import { buttons, toggles, disclosures, ranges } from "./test/elements.mjs";
import { listboxes } from "./test/listbox.mjs";
import { wizard, segments, groups, accordions, tabCases, pages } from "./test/collections.mjs";
import { forms, textFields, radios, numbers } from "./test/fields.mjs";
import { images, dashboard } from "./test/media.mjs";

const dir = fileURLToPath(new URL("./", import.meta.url));
const work = path.join(dir, ".test");
const pkg = path.join(work, "node_modules/@rx-ports/kobalte");
rmSync(work, { recursive: true, force: true });
mkdirSync(pkg, { recursive: true });
rmSync(path.join(dir, "dist"), { recursive: true, force: true });
execFileSync(process.execPath, ["../../compiler/build-lib.mjs"], { cwd: dir, stdio: "inherit" });
for (const file of ["package.json", "dist"]) cpSync(path.join(dir, file), path.join(pkg, file), { recursive: true });
const entry = path.join(work, "cases.rx");
for (const file of readdirSync(path.join(dir, "test"))) {
  if (file.endsWith(".rx") || file === "tsconfig.json") cpSync(path.join(dir, "test", file), path.join(work, file));
}
const check = ["../../tooling/rx-language-server/bin/tsc.js", "-p", ".test"];
execFileSync(process.execPath, check, { cwd: dir, stdio: "inherit" });

// Exercise inference through the published barrel and the installed package,
// including the argument types of default and named render props.
const fixture = path.join(work, "negative.rx");
writeFileSync(fixture, `import { ToggleButton, NumberField, Pagination, PaginationItems, Polymorphic, Listbox } from "@rx-ports/kobalte"
export default component Bad() {
  <NumberField step="two" />
  <ToggleButton>{view (state) { <i>{state.pressed().getTime()}</i> }}</ToggleButton>
  <Pagination count={2}>
    {view itemComponent (item) { <i>{item.page.toUpperCase()}</i> }}
    <PaginationItems />
  </Pagination>
  <Polymorphic as="a" href={2} />
  <Listbox options={[{ name: "Bergen" }]} optionValue="name">
    {view renderItem (item) { <i>{item.rawValue.nonexistent}</i> }}
  </Listbox>
}
`);
const negative = spawnSync(process.execPath, check, { cwd: dir, encoding: "utf8" });
rmSync(fixture);
const diagnostics = negative.stdout + negative.stderr;
assert.notEqual(negative.status, 0);
for (const [line, code] of [[3, "TS2322"], [4, "TS2339"], [6, "TS2339"], [9, "TS2322"], [11, "TS2339"]]) {
  const message = diagnostics.split("\n").find(item => item.includes("negative.rx(" + line + ","));
  assert.ok(message?.includes(code), diagnostics);
}

for (const orphan of [
  "StepsTrigger", "StepsList", "StepsNextTrigger", "StepsIndicator", "StepsCompletedContent",
  "CollapsibleTrigger", "ToggleGroupItem", "AccordionItem", "AccordionTrigger", "AccordionContent",
  "ProgressLabel", "MeterFill", "CheckboxInput", "SwitchThumb", "CheckboxDescription",
  "TextFieldInput", "TextFieldTextArea", "BreadcrumbsSeparator", "RadioGroupItem", "RadioGroupItemInput", "TabsTrigger", "TabsContent", "ImageImg", "ImageFallback",
  "NumberFieldInput", "NumberFieldHiddenInput", "NumberFieldIncrementTrigger", "NumberFieldDecrementTrigger",
  "SegmentedControlIndicator", "SegmentedControlItem", "SegmentedControlItemInput",
  "ListboxItem", "ListboxItemLabel", "ListboxItemIndicator", "ListboxItemDescription",
  "CardTitle", "CardDescription", "StatisticLabel", "StatisticDescription",
  "PaginationItem", "PaginationItems", "PaginationNext", "PaginationPrevious",
]) {
  const missing = path.join(work, "missing-context.rx");
  writeFileSync(missing, `import { ${orphan} } from "@rx-ports/kobalte"\nexport default component Bad() { <${orphan} /> }\n`);
  const rejected = JSON.parse(app(missing, "dom"));
  assert.match(JSON.stringify(rejected.diagnostics ?? rejected.error ?? null), /CONTEXT_NOT_FOUND|RG-7b/, orphan);
}
rmSync(path.join(work, "missing-context.rx"));
for (const target of ["dom", "ssr"]) {
  const result = JSON.parse(app(entry, target));
  assert.ok(result.modules, JSON.stringify(result.diagnostics ?? result.error));
  // Native app modules retain .rx import specifiers. Bundle only those modules
  // here, leaving installed dependencies to resolve via their export conditions.
  const compiled = path.join(work, target);
  mkdirSync(compiled);
  for (const [source, { code }] of Object.entries(result.modules)) {
    assert.equal(path.dirname(source), work);
    writeFileSync(path.join(compiled, path.basename(source)), code);
  }
  buildSync({
    entryPoints: [path.join(compiled, "cases.rx")], outfile: path.join(work, target + ".js"),
    bundle: true, format: "esm", loader: { ".rx": "js" }, packages: "external", tsconfigRaw: {},
  });
}
const { default: render } = await import(pathToFileURL(path.join(work, "ssr.js")));
const ssr = () => new Promise(resolve => {
  const runtime = createApp();
  let html = "";
  runtime.stream(render(runtime), { write(chunk) { html += chunk; }, end() { resolve(html); } });
});
const html = await ssr();
assert.equal(await ssr(), html);
const client = buildSync({
  stdin: { resolveDir: work, contents: `
    import render from "./dom.js";
    import { createApp } from "@reactivescript/runtime";
    const root = document.querySelector("main");
    const runtime = createApp({ root });
    window.unmount = runtime.mount(render(runtime), root.hasChildNodes());
  ` },
  bundle: true, tsconfigRaw: {}, write: false, platform: "browser", conditions: ["browser", "development"],
}).outputFiles[0].text;
const browser = await chromium.launch();
try {
  for (const mode of ["render", "hydrate"]) {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", msg => {
      if (msg.type() === "warning" || msg.type() === "error") errors.push(msg.text());
    });
    page.setDefaultTimeout(10000);
    await page.setContent(generateHydrationScript() + "<main>" + (mode === "hydrate" ? html : "") + "</main>");
    if (mode === "hydrate") {
      assert.equal(await page.locator("#profile img").count(), 0);
      assert.equal(await page.locator("#visitors").textContent(), "12.345,5");
      assert.equal(await page.locator("#amount-input").inputValue(), "1.000,2");
      assert.equal(await page.locator("#amount-input").getAttribute("aria-describedby"), "amount-description amount-error-message");
      assert.equal(await page.locator("#profile i").textContent(), "Guest");
      assert.equal(await page.locator("#deferred-fallback b").count(), 0);
      await page.evaluate(() => window.initial = document.querySelector("#default"));
      assert.equal(await page.locator("#seed-input").getAttribute("aria-describedby"), "seed-description seed-error-message");
      assert.equal(await page.locator("#seed-label").getAttribute("for"), "seed-input");
      assert.equal(await page.locator("#accept-label").getAttribute("for"), "accept-input");
      assert.equal(await page.locator("#agreement-summary").textContent(), "terms accept-input no");
      assert.equal(await page.locator("#accept-input").getAttribute("aria-labelledby"), "more accept-label accept-input");
      assert.equal(await page.locator("#accept-input").getAttribute("aria-describedby"), "accept-description accept-error-message details-text");
    }
    await page.evaluate(trackResources);
    await page.addScriptTag({ content: client });
    await page.evaluate(() => new Promise(requestAnimationFrame));
    assert.deepEqual(errors, []);
    if (mode === "hydrate") assert.ok(await page.evaluate(() => window.initial === document.querySelector("#default")));
    const resources = await page.evaluate(() => window.resourceCounts());
    assert.equal(resources.languagechange, 1);
    assert.ok(resources.reset > 0 && resources.ResizeObserver > 0 && resources.MutationObserver > 0);
    await buttons(page);
    await ranges(page);
    await toggles(page);
    await disclosures(page);
    await groups(page);
    await accordions(page);
    await forms(page);
    await textFields(page);
    await radios(page);
    await tabCases(page);
    await pages(page);
    await images(page);
    await dashboard(page);
    await numbers(page);
    await segments(page);
    await listboxes(page);
    await wizard(page);
    await page.evaluate(() => window.unmount());
    await page.evaluate(() => new Promise(requestAnimationFrame));
    assert.deepEqual(await page.evaluate(() => window.resourceCounts()), {
      languagechange: 0, reset: 0, ResizeObserver: 0, MutationObserver: 0,
    });
    assert.deepEqual(errors, []);
    console.log(mode + " passed");
    await page.close();
  }
} finally {
  await browser.close();
}
