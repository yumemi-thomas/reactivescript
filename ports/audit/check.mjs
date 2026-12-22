import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"

const cwd = fileURLToPath(new URL("./cases/", import.meta.url))
const compiler = "../../../compiler/target/release/rxc"
const tsc = "../../../tooling/rx-language-server/bin/tsc.js"
function check(command, args, expected, status = expected ? 1 : 0) {
  const result = spawnSync(command, args, { cwd, encoding: "utf8" })
  if (result.error) throw result.error
  const output = result.stdout + result.stderr
  assert.equal(result.status, status, args.join(" ") + "\n" + output)
  if (expected) assert.match(output, expected)
  return output
}

for (const target of ["dom", "ssr"]) {
  for (const [name, diagnostic] of Object.entries({
    names: null,
    "duplicate-type": /DUPLICATE_DECLARATION .*Ref is exported twice/,
    overload: /DUPLICATE_DECLARATION .*read is declared twice/,
    signature: null,
    visibility: /PARSE .*same export visibility/,
    "no-input": /PARSE .*effect changes requires at least one input/,
    "ref-overload": /PARSE .*an overload with `ref` and rest parameters where its implementation has them/,
    "wrong-name": /PARSE .*immediately precede the same function/,
    write: /ACTION_CALLED_IN_OWNED_SCOPE/,
    inline: /REACTIVE_WRITE_IN_OWNED_SCOPE/,
    later: null,
    path: null,
    indirect: /ACTION_CALLED_IN_OWNED_SCOPE/,
    typed: /ACTION_CALLED_IN_OWNED_SCOPE/,
    callback: /ACTION_CALLED_IN_OWNED_SCOPE/,
  })) {
    check(compiler, ["check", name + ".rx", "--target", target], diagnostic)
  }
  console.log(target, "callback rejection enforced")
}
const typed = check(process.execPath, [tsc], /ACTION_CALLED_IN_OWNED_SCOPE/, 2)
assert.deepEqual([...typed.matchAll(/^(\w+\.rx)[:(].*error (\w+):/gm)].map(m => [m[1], m[2]]).sort(), [
  ["incompatible.rx", "TS2394"],
  ["indirect.rx", "ACTION_CALLED_IN_OWNED_SCOPE"],
  ["typed.rx", "ACTION_CALLED_IN_OWNED_SCOPE"],
])
check(process.execPath, [tsc, "--rx-strict"], /UNVERIFIED_ROW/, 2)
console.log("rx-tsc rejects indirect actions and requires strict evidence")
