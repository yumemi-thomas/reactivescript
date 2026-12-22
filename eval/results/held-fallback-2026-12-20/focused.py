"""Generate differential and installed-package cases from the earlier harnesses."""
from pathlib import Path
import sys
w=Path(sys.argv[1])
d=Path(__file__).resolve().parent.parent/'checker-cycles-2026-12-20'
s=(d/'cycles.mjs').read_text()
a=s.index('  for(const [j,write]'); b=s.index('    const set=',a)
s=s[:a]+'''  for(const [j,[write,call]] of [
    ["v1[0] := () => bump","[0][0]()"],
    ["v1[0] := () => bump","[0][1]()"],
    ["v1 := () => () => bump","[0]()()"],
    ["v1 := () => () => quiet","[0]()()"],
    ["v1 := prev => [prev, bump]","[0]()"],
    ["v1 := prev => [prev, alias]","[0][1]()"],
    ["v1 := () => ({f:put, g:quiet})","[0].g()"],
    ["v1[0] := () => bump; v2 := () => () => quiet","[0][0]()"],
    ["v1 := [v2, v0]; v1[0] := () => bump","[0][0]()"],
    ["v1 := () => cb","[0]()"],
    ["v1 := () => [quiet, put]","[0][0]()"],
    ["v1[1] := () => quiet; v1[0] := () => bump","[0][0]()"],
    ["v1 := prev => [prev, bump]; v2 := () => quiet","[0]()"],
    ["v1[0] := () => bump; v1 := () => () => quiet","[0][0]()"]
  ].entries()) {
    const [src,edges]=ring(n,d,rev,false)
'''+s[b:]
s=s.replace('v1 := ${write}', '${write}').replace('j>=10?"fallback":external','[7,9,11,12].includes(j)?"mixed":external')
s=s.replace('$1[0]${j===5?"[0]":""}()', '$1${call}').replace('j===6 || j===9','j===6 || j===10').replace('v0[${index}](() => local)','v0[0]${j===6?(index?".g":".f"):"["+index+"]"}(() => local)')
s=s.replace('n===4 && j<10','n===4')
s=s.replace('for(const depth of [','for(const write of ["v1 := p => [p,bump]","v1[0] := () => bump","v1 := () => () => bump"]) for(const depth of [').replace('action set() { v1 := () => bump }','action set() { ${write} }')
(w/'focused.mjs').write_text(s)
s=(d/'package.mjs').read_text().replace('"../../../ref/disk.ts"',repr(str(Path('ref/disk.ts').resolve())))
s=s.replace('v1 := () => increment; v2 := () => store', 'v1 := () => ({inc:increment, keep:store})')
s=s.replace('v1 := () => bump; v2 := () => save', 'v1 := () => ({inc:bump, keep:save})')
s=s.replace('${value}[${unsafe?1:0}]','${value}[0].${unsafe?"keep":"inc"}').replace('$1[0]()','$1[0].inc()')
# After a successful build, attempt a producer whose held table cannot fit.
s=s.replace('      builds.push(summary)', '''      if (n===18) {
        const core=join(pkg,"src/core.rx")
        writeFileSync(core,lib(n).replace("install() { v1 := () => ({inc:increment, keep:store}) }","install(cb: any) { v1 := () => cb }"))
        const r=spawnSync(compiler,["build","--lib"],{cwd:pkg,encoding:"utf8",env:{...process.env,RXC:compiler,RX_BUILD_JOBS:"2"},timeout:60000})
        assert.equal(r.status,1,r.stdout+r.stderr)
        assert.match(r.stdout+r.stderr,/combinations of cyclic source writes/)
        const again=createHash("sha256")
        for (const file of ["core","index"]) again.update(readFileSync(join(pkg,"dist",file+".d.rx")))
        assert.equal(again.digest("hex"),summary.signature)
        const checked=checkModules(loadModules(join(pkg,"src/index.rx"),readDisk),false)
        assert(checked.diags.some(d=>d.msg.includes("combinations of cyclic source writes")))
        assert(checked.diags.some(d=>d.msg.includes("was refused at the analysis limit")))
        summary.refusedRebuild={status:r.status,priorSignaturesPreserved:true,diags:checked.diags.map(d=>[d.code,d.line,d.msg])}
      }
      builds.push(summary)''')
(w/'package.mjs').write_text(s)
