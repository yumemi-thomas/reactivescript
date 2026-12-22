// A fresh Node process per program. Emit ordered diagnostic locations.
import { resolve } from "node:path"
import { readFileSync } from "node:fs"
const [path, file] = process.argv.slice(2)
const { checkModules } = await import(resolve(path, "src/check.ts"))
const { loadModules } = await import(resolve(path, "src/modules.ts"))
const input = readFileSync(file, "utf8")
const result = checkModules(loadModules("main.rx", p => p === "main.rx" ? input : undefined), false)
console.log(JSON.stringify(result.diags.map(d => [d.code, d.line])))
