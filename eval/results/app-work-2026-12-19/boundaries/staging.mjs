// Stage independent builds of the same application corpus with the same host packages.
// The installed native packages point back to their copies inside each temporary build.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, symlinkSync } from "node:fs"
import { execFileSync } from "node:child_process"
import { join, relative } from "node:path"

const root = process.cwd()
const areas = ["ports", "examples", "bench", "packages"]
export const packages = ["ports/solid-primitives", "ports/kobalte", "ports/formisch", "ports/ui-sdk",
  "ports/tanstack-solid-query", "ports/tanstack-solid-router", "packages/edits",
  "ports/tracker/packages/domain", "ports/tracker/packages/ui", "ports/tracker/packages/features",
  "examples/packages/forms", "examples/packages/ui", "examples/packages/query"]
const scopes = new Set(packages.map(pkg => JSON.parse(readFileSync(join(pkg, "package.json"))).name.split("/")[0]))

export function prepare({ label, dir, compiler }, appFiles = new Set()) {
  function stage(base, folder, installed = false, depth = 0) {
    const dir = join(base, folder)
    mkdirSync(dir, { recursive: true })
    for (const entry of readdirSync(folder, {withFileTypes:true})) {
      const name = entry.name, file = join(folder, name), dest = join(base, file)
      if (name.startsWith(".")) continue
      if (installed) {
        if (depth === 0 && scopes.has(name) && name.startsWith("@")) {
          stage(base, file, true, 1)
        } else {
          if (!existsSync(file)) continue
          const target = realpathSync(file), pkg = relative(root, target)
          symlinkSync(packages.includes(pkg) ? join(base, pkg) : target, dest)
        }
      } else if (entry.isDirectory() && name !== "dist") {
        stage(base, file, name === "node_modules")
      } else if (entry.isFile() && /\.(rx|json|[mc]?[jt]sx?)$/.test(name) && !name.endsWith("lock.json")) {
        if (file.endsWith(".rx") && !file.endsWith(".d.rx")) appFiles.add(file)
        cpSync(file, dest)
      }
    }
  }
  for (const area of areas) stage(dir, area)
  for (const pkg of packages) {
    console.error(label, pkg)
    execFileSync(compiler, ["build","--lib"], {cwd:join(dir,pkg),
      stdio:["ignore","ignore","inherit"], env:{...process.env, RXC:compiler, RX_GENERATE:"1", RX_BUILD_JOBS:"2"}})
  }
}
