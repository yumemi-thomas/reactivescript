import { packages } from "../app-work-2026-12-19/boundaries/staging.mjs"
import { createHash } from "node:crypto"
import { join, relative } from "node:path"
import { readdirSync, readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import assert from "node:assert/strict"
const sha=data=>createHash("sha256").update(data).digest("hex")
const {artifacts}=JSON.parse(gunzipSync(readFileSync(join(process.argv[2],"cost.json.gz"))))
const files=[], headers={}, unlisted=[]
for (const pkg of packages) {
  const listed=new Set([".rx-build.json", ...JSON.parse(readFileSync(join(pkg,"dist",".rx-build.json"))).files])
  for (const f of readdirSync(join(pkg,"dist"),{recursive:true,withFileTypes:true})) {
    if(!f.isFile()) continue
    const path=join(f.parentPath,f.name), data=readFileSync(path)
    if(!listed.has(relative(join(pkg,"dist"),path))) { unlisted.push(path); continue }
    files.push([relative(process.cwd(),path),sha(data)])
    if(path.endsWith(".d.rx")) {
      const version=data.toString("utf8").split("\n",1)[0].match(/rx-signature=(\d+)/)?.[1]
      if(version) headers[version]=(headers[version]??0)+1
    }
  }
}
const digest=sha(JSON.stringify(files.sort(([a],[b])=>a<b?-1:a>b?1:0)))
console.log(JSON.stringify({packages:packages.length,files:files.length,headers,unlisted,digest,staged:artifacts.afterDigest}))
assert.deepEqual(Object.keys(headers),["12"])
assert.equal(files.length,artifacts.after)
assert.equal(digest,artifacts.afterDigest)
