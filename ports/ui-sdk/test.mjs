import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"
import { app } from "../../compiler/index.js"
import { typecheck } from "./test/types.mjs"
import { checkSurface } from "./test/surface.mjs"
import { fixture, native, run } from "./test/harness.mjs"
import * as scenarios from "./test/interactions.mjs"
const { nativeApp, ...checks } = scenarios

process.chdir(dirname(fileURLToPath(import.meta.url)))
const self = "node_modules/@rx-ports/ui-sdk"
mkdirSync(dirname(self), { recursive: true })
if (!existsSync(self)) symlinkSync(resolve("."), self, "junction")
assert.equal(realpathSync(self), realpathSync("."))

execFileSync(process.execPath, ["../../compiler/build-lib.mjs"], { stdio: "inherit" })
await checkSurface()
typecheck(["test/public.tsx"])
execFileSync(process.execPath, ["../../../tooling/rx-language-server/bin/tsc.js"], { cwd: "test", stdio: "inherit" })
for (const target of ["dom", "ssr"]) {
  const result = JSON.parse(app(resolve("test/composition.rx"), target))
  assert.ok(result.modules, JSON.stringify(result.diagnostics ?? result.error))
}
console.log("✓ native context propagation between root and subpath imports")
const orphan = resolve(".work/orphan.rx")
for (const component of [
  "MenuItem", "TreeItemLabel", "CommandItemText", "SelectItemIndicator", "CalendarGrid", "DatePickerContent",
  "TabsTab", "ToggleIcon", "ToolbarLink", "DialogTitle", "ListboxItemIndicator", "Radio",
  "AccordionTrigger", "InputClear", "SwitchThumb", "ProgressValue", "AvatarImage", "MeterLabel",
]) {
  writeFileSync(orphan, `import { ${component} } from "@rx-ports/ui-sdk"\nexport default component App() { <${component} /> }\n`)
  const result = JSON.parse(app(orphan, "dom"))
  assert.ok(result.diagnostics?.some(d => d.code === "CONTEXT_NOT_FOUND"), component)
}

const browser = await chromium.launch()
try {
  const reference = await fixture("reference")
  const port = await fixture("port")
  const consumer = await native()
  for (const hydrate of [false, true]) {
    const mode = hydrate ? "SSR and hydration" : "client mount"
    await run(browser, consumer, "native", hydrate, nativeApp)
    console.log(`✓ native ReactiveScript consumer, ${mode}`)
    for (const exercise of Object.values(checks)) {
      const name = exercise.name
      const original = await run(browser, reference, name, hydrate, exercise)
      const actual = await run(browser, port, name, hydrate, exercise)
      assert.deepEqual(actual, original, `${name}, ${mode}`)
      console.log(`✓ ${name}, ${mode} and cleanup match @ui-sdk/solid`)
    }
  }
} finally {
  await browser.close()
}

