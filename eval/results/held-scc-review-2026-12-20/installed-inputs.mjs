// Keep the virtual project paths identical and supply each compiler the
// dist of its own libraries. Comparing both against v12 would exercise
// stale-package errors in v11 instead of checking the consumer.
import { prepare, packages } from "../app-work-2026-12-19/boundaries/staging.mjs"
import { root } from "../app-work-2026-12-19/boundaries/projects.mjs"
import { mkdtempSync, realpathSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, relative } from "node:path"
export function inputs(compiler) {
  const dir = mkdtempSync(join(tmpdir(),"rx-scc-inputs-"))
  try {
    prepare({label:"modules",dir,compiler})
    return { map(row) {
      const files = { ...row.files }
      for (const file of Object.keys(files)) {
        if (!file.startsWith(root+"/")) continue
        const path = relative(root,realpathSync(file))
        if (packages.some(p=>path.startsWith(p+"/dist/"))) files[file]=readFileSync(join(dir,path),"utf8")
      }
      return {...row, files}
    }, close() { rmSync(dir,{force:true,recursive:true}) } }
  } catch (e) { rmSync(dir,{force:true,recursive:true}); throw e }
}
