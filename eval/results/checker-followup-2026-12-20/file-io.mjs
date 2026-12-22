// Keep the existing comparison drivers and timeouts. Use regular files for
// synchronous conform I/O so large request/response pairs cannot block pipes.
import child from "node:child_process"
import { syncBuiltinESMExports } from "node:module"
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
const original = child.execFileSync
child.execFileSync = function (bin, args, options) {
  if (args[0] !== "conform" || !options?.input) return original(bin, args, options)
  const dir = mkdtempSync(join(tmpdir(), "rx-conform-"))
  const { input, ...rest } = options
  const files = []
  try {
    writeFileSync(join(dir, "in"), input)
    files.push(openSync(join(dir, "in"), "r"))
    files.push(openSync(join(dir, "out"), "w"))
    original(bin, args, { ...rest, stdio: [...files, "pipe"] })
    return readFileSync(join(dir, "out"))
  } finally {
    for (const fd of files) closeSync(fd)
    rmSync(dir, { recursive: true })
  }
}
syncBuiltinESMExports()
