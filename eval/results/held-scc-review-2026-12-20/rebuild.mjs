import { packages } from "../app-work-2026-12-19/boundaries/staging.mjs"
import { resolve } from "node:path"
import { execFileSync } from "node:child_process"
const bin = resolve("compiler/target/release/rxc")
for (const cwd of packages) {
  console.log(cwd)
  execFileSync(bin,["build","--lib"],{cwd,stdio:"inherit",timeout:120000,
    env:{...process.env,RXC:bin,RX_GENERATE:"1",RX_BUILD_JOBS:"2"}})
}
