// Ask immediately after opening each pair, then edit only the dependency.
// Each result must be correct on the first response, without a second pull.
import assert from "node:assert/strict"
import { mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { root, sha } from "./projects.mjs"

const tooling = join(root, "tooling/rx-language-server")
const require = createRequire(join(tooling, "package.json"))
const { startLanguageServer } = require("./test/client.js")
const { URI } = require("vscode-uri")
const compiler = resolve(process.argv[2] ?? join(root, "compiler/target/release/rxc"))
process.env.RXC = compiler
const config = {
  compilerOptions: {
    jsx: "preserve", jsxImportSource: "@solidjs/web", strict: true, noImplicitAny: false,
    target: "ES2022", module: "ESNext", moduleResolution: "Bundler", allowImportingTsExtensions: true,
    noEmit: true, skipLibCheck: true, lib: ["ES2022", "DOM"], types: [],
  },
  include: ["*.rx", "*.ts"],
}

const result = { compiler: sha(compiler), sessions: 0, pairs: 0, diagnostics: 0 }
for (let session = 0; session < 8; session++) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "rx-unsaved-")))
  try {
    symlinkSync(join(root, "ref/node_modules"), join(dir, "node_modules"), "dir")
    writeFileSync(join(dir, "tsconfig.json"), JSON.stringify(config))
    const server = startLanguageServer(join(tooling, "bin/server.js"), dir)
    try {
      await server.initialize(URI.file(dir).toString())
      const open = (file, text) => server.openTextDocument(join(dir, file), "reactivescript", text)
      for (let i = 0; i < 16; i++) {
        const dep = await open(`new-lib${i}.rx`, 'export fn value() => "abc"\r\n')
        const caller = await open(`new-client${i}.rx`, `import { value } from "./new-lib${i}.rx"\r\n` +
          'export default component App() { <p>🌱 {value().toUpperCaze()}</p> }')
        const check = async expected => {
          const { items } = await server.sendDocumentDiagnosticRequest(caller.uri)
          assert.deepEqual(items.map(d => [d.code, caller.getText(d.range)]),
            [[expected, "toUpperCaze"]], `session ${session}, pair ${i}, expected TS${expected}`)
          result.diagnostics++
        }
        await check(2551)
        await server.updateTextDocument(dep.uri, [{ newText: "export fn value() => 3" }])
        await check(2339)
        result.pairs++
      }
      result.sessions++
    } finally { await server.shutdown() }
  } finally { rmSync(dir, { recursive: true, force: true }) }
}
console.log(JSON.stringify(result, null, 2))
