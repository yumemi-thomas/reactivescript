// Repeat the largest changes from modules.json.gz in a single staged project.
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { execFileSync } from "node:child_process"
import { prepare } from "../app-work-2026-12-19/boundaries/staging.mjs"

const binaries = process.argv.slice(2).map(f => resolve(f))
const dir = mkdtempSync(join(tmpdir(), "rx-repeat-"))
try {
  prepare({ label: "repeat", dir, compiler: binaries[1] })
  execFileSync("python3", [join(import.meta.dirname, "measure.py"), "cost", ...binaries,
    "ports/ui-sdk/src/index.rx", "ports/ui-sdk/test/composition.rx", "ports/ui-sdk/test/app.rx",
    "ports/tracker/packages/features/src/issue.rx", "ports/tanstack-solid-router/test/instances/app.rx"],
    { cwd: dir, stdio: "inherit", env: { ...process.env, RX_GENERATE: "1" } })
} finally {
  rmSync(dir, { recursive: true, force: true })
}
