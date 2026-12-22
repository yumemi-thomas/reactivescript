// Same checked-in entries and module reads for size and whole-output comparisons.
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync, realpathSync } from "node:fs"
import { resolve } from "node:path"
import { gunzipSync } from "node:zlib"
import { loadModules } from "../../../../ref/src/modules.ts"

export const root = resolve(import.meta.dirname, "../../../..")
export const basis = JSON.parse(gunzipSync(readFileSync(new URL("sizes.json.gz", import.meta.url))))
export const sha = file => createHash("sha256").update(readFileSync(file)).digest("hex")

export function collect({ file, sha: expected }) {
  const files = {}, entry = resolve(root, file)
  assert.equal(sha(entry), expected, "Changed entry " + file)
  try {
    loadModules(entry, name => {
      try {
        const text = name.startsWith("\0realpath:") ? realpathSync(name.slice(10)) : readFileSync(name, "utf8")
        files[name] = text
        return text
      } catch { return undefined }
    })
  } catch {
    // Some entries deliberately fail to load. Send the recorded
    // reads to the crate even for them and retain its verdict.
  }
  return { entry, files }
}
