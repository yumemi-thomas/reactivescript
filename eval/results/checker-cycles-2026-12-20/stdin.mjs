// Give synchronous conform calls a regular-file EOF. Preserve stdout,
// stderr, encoding, maxBuffer, kill signal, deadline and child status.
import child from "node:child_process"
import { syncBuiltinESMExports } from "node:module"
import { closeSync, mkdtempSync, openSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
if (/\/(ref|compiler\/test)\//.test(process.argv[1] ?? "")) {
  const spawn = child.spawnSync
  child.spawnSync = function (file,args,opts) {
    if (args?.[0] !== "conform" || opts?.stdio || !opts?.input) return spawn(file,args,opts)
    const {input,...options}=opts
    const dir=mkdtempSync(join(tmpdir(),"rx-cycle-input-"))
    let fd
    try {
      const path=join(dir,"stdin")
      writeFileSync(path,input)
      fd=openSync(path,"r")
      return spawn(file,args,{...options,stdio:[fd,"pipe","pipe"]})
    } finally {
      if (fd!==undefined) closeSync(fd)
      rmSync(dir,{recursive:true,force:true})
    }
  }
  syncBuiltinESMExports()
}
