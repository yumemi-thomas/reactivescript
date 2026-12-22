// Full before/after Rust conform results plus ordered diagnostics and
// printed module signatures in both reference versions.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { resolve } from "node:path"
const work = resolve(process.argv[2])
const rows = []
function add(group, text, files = {}, want) {
  rows.push({group, entry:"main.rx", files:{...files, "main.rx":text+"\n"}, want})
}
const app = (body, local = "", target = "held") => `export default component App() {
  source open := true
  source held: any := []
  <div>{if open {
    source n := 7
    source m := 8
    source own: any := []
    ${local}
    <button onClick={() => { ${body.replaceAll("TARGET",target)} }}>send</button>
  }}</div>
}`
const helpers = [
  "fn id(x: any): any => x",
  "fn box(x: any): any => ({ list: [{ read: x }] })",
  "fn choose(x: any): any => x ? box(x) : box(x)",
  "fn many(...xs: any[]): any => xs[0]",
  "fn loop(n: number, x: any): any => n ? loop(n - 1, x) : box(x)",
  "fn first(o: any): any => o.list[0].read",
  "fn result(cb: any): any => cb()",
]
for (const reverse of [false,true]) {
  const lib = (reverse ? helpers.toReversed() : helpers).join("\n")+"\n"
  for (const raw of ["id(X)", "box(X)", "choose(X)", "many(X)", "many(...[X])", "loop(2, X)", "first(box(X))", "alias(X)", "result(() => X)"]) {
    for (const [a,b] of [["1","2"],["1","m"],["n","1"],["m","n"],["n","m"]]) {
      const pair = [a,b].map(x => raw.replace("X","() => "+x)).join(", ")
      for (const body of [`TARGET := [${pair}]`, `let pair = [${pair}]; TARGET := pair`, `TARGET := id({ a: [[${pair}]] })`]) {
        add("stores",lib+app(body,"alias = choose"),{},a==="1" && b==="2" ? [] : ["REGION_ESCAPE"])
        add("sameRegion",lib+app(body,"alias = choose","own"),{},[])
      }
    }
  }
}
const make = `export fn make() {
  source hits := 1
  action inc() { hits := hits + 1 }
  { hits, inc, read: () => hits }
}
`
const keep = "source kept: any := []\nexport action store(x: any) { kept := [x, x] }\n"
for (const [lib,name] of [[make,"make"],[keep,"store"],[helpers.map(x=>"export "+x).join("\n")+"\n","choose"]]) {
  const files = {"lib.rx":lib, "one.rx":`export { ${name} as exposed } from "./lib.rx"\n`, "two.rx":`export { exposed as ${name} } from "./one.rx"\n`}
  for (const [entry,mods] of [[lib,{}],[`import { ${name} } from "./two.rx"\n`,files]]) {
    if(name==="make") {
      for(const target of ["held","own"]) for(const value of ["a, b","b, a","a.hits, b.hits","a.read, b.read","b.inc, a.inc","a.hits, b.read","{ x:a, y:b }","(a.read), (b.hits)"])
        add("instances",entry+app(`TARGET := [${value}]`,"a = make()\n    b = make()",target),mods)
    } else for(const read of ["0","n"]) {
      const pair = `[() => 1, () => ${read}]`
      for(const code of name==="store" ? [`store(${pair})`,`let a = ${pair}; store(a)`,`store({a:[${pair}]})`] :
        [`held := [choose(() => 1), choose(() => ${read})]`,`let alias = choose; held := alias(${pair})`])
        add("forwarded",entry+app(code),mods,read==="n"?["REGION_ESCAPE"]:[])
    }
  }
}
for(const slot of ["x","y"]) for(const read of ["0","n"]) for (const provide of [true,false]) {
  const child=`context Theme: number
source out: any := []
fn wrap(x: any) => ({ read: x })
component Child(props: { x: any, y: any }) {
  theme = use Theme
  <button onClick={() => { out := [wrap(props.${slot}), wrap(props.${slot})] }}>{theme}</button>
}
`
  add("provider",child+`export default component App() {
  source n := 1
  ${provide?"provide Theme = 1":""}
  <Child x={() => 1} y={() => ${read}} />
}`)
}
const types = ["A","B","C","Component","View","A | Component","B | View","C & A","{ slot?: B }","{ slot: A } | Component","{ slot: C } | View"]
for(const a of types) for(const b of types) for(const c of ["A","B | Component","{ a: A, b: B }","View"]) {
  for(const root of ["{ before: B } & A & C","C & B & { after: A }"])
    add("aliasCycles",`type A = ${a}\ntype B = ${b}\ntype C = ${c}\nexport type P = ${root}`)
}
for(const arg of ["number","any","() => void","{ id: string }"]) for(const other of ["number","() => void"]) {
  add("substitutions",`type Pair<T,U=T> = { left: T, right: U }\ntype Flip<A,B> = Pair<B,A>\nexport type P = Flip<${arg}, ${other}> & Pair<${other}> & Flip<${other}, ${arg}>`)
}
for (const def of ["{ id: string }","() => void","'a' | 'b'","{ next?: T }","{ next?: T, f: () => void }"]) {
  for(const cycle of [false,true]) for(const second of ["T","U","V"]) for(const reverse of [false,true]) {
    const branches=["export * from './left'","export * from './right'"]
    const files={
      "data.ts":`export type T = ${def}\nexport type U = { field: string }\nexport type V = () => void\n`,
      "left.ts":"export { T as Item } from './data'\n",
      "right.ts":`export { ${second} as Item } from './data'\n`,
      "api.ts":(reverse?branches.reverse():branches).join("\n")+(cycle?"\nexport * from './back'":"")+"\n",
      "back.ts":"export * from './api'\n",
    }
    add("stars",`import type { Item } from "./api.ts"\nexport type P = Item\nexport type Q = { row: Item }`,files)
  }
}
const decl="export pure fn createTable(ref options: { columns: { cell: Component }[] }): any renders\nexport fn stashJs(x: any): void\n"
for(const args of ["first, second","second, first","1, second","1, 2","first, first","str(first), 2"]) for(const twice of [true,false]) for(const rev of [true,false]) for(const early of [true,false]){
  const ds=["action a(x: any, y: any) { b(x, y)"+(twice?"; b(y, x)":"")+" }","action b(u: any, v: any) { if (false) { a(u, v) } stashJs(u); stashJs(v) }"]
  if(rev) ds.reverse()
  ds.splice(early?0:2,0,`export default component App() {
 first = createTable({ columns: [{ cell: Cell }] })
 second = createTable({ columns: [{ cell: Cell }] })
 <button onClick={() => { a(${args}) }}>send</button>
}`)
  add("renders",'import { createTable, stashJs } from "./lib.js"\ncomponent Cell() { <b>c</b> }\n'+ds.join("\n"),{"lib.d.rx":decl})
}
// One declaration can be reached as a value and as an immediately
// invoked result. Put each possible escape last, and vary the owner.
for(const reverse of [false,true]) for(const owner of ["held","own"]) {
  for(const tail of ["x.read","x","({ inner: x.read })","x ? alternate(x) : x.read"]) {
    for(const direct of [false,true]) for(const read of ["1","n"]) {
      const calls = ["take({ read: () => 1 })()",`take({ read: () => ${read} })`]
      if(reverse) calls.reverse()
      const top = `fn take(x: any): any => ${tail}\nfn alternate(x: any): any => x ? take(x) : x.read\n`
      const pair="["+calls.join(", ")+"]"
      add("resultMode",top+app(direct?"TARGET := "+pair:"let a = "+pair+"; TARGET := a","",owner))
    }
  }
}
// Same definition text in different imported scopes, with distinct targets.
for(const [a,b] of [["Component","View"],["View","Component"],["number","Component"]]) {
  for(const reversed of [true,false]) {
    const modules=["left","right"].map((key,i)=>`import type { A as ${i?"R":"L"} } from "./${key}.js"`)
    if(reversed) modules.reverse()
    add("foreignViews",modules.join("\n")+"\nexport type P = { x: L; y: R; z: L | R }",{
      "left.d.ts":`export type A = B\nexport type B = ${a}\n`,
      "right.d.ts":`export type A = B\nexport type B = ${b}\n`,
    },[])
  }
}
// Alias merging, both local declaration and barrel boundaries, type arguments
// supplied in both orders. Include a loop on just one star route.
for (const flip of [false,true]) for(const word of ["number","any","() => void"]) {
  const decls=["export interface Row { x: number }",`export interface Row { y: ${word} }`]
  if(flip) decls.reverse()
  add("interfaces",'import type { T } from "./api.ts"\nexport type Result = T',{
    "core.ts":decls.join("\n")+"\n",
    "one.ts":"export { Row as T } from './core'\n",
    "two.ts":"export { Row as T } from './core'\n",
    "api.ts":"export * from './one'\nexport * from './two'\n"
  })
}
const ref = []
for (const dir of [work+"/ref",resolve("ref")]) {
  const {checkModules} = await import(dir+"/src/check.ts")
  const {loadModules} = await import(dir+"/src/modules.ts")
  const {printSignature} = await import(dir+"/src/signature.ts")
  ref.push(({entry,files})=>{
    const r = checkModules(loadModules(entry,p=>files[p]),false)
    return {diags:r.diags.map(d=>[d.code,d.line,d.msg]),sigs:Object.fromEntries([...r.sigs].map(([k,v])=>[k,printSignature(v)]))}
  })
}
const groups = {}
let printed = 0
for (let i=0; i<rows.length; i+=32) {
  const part=rows.slice(i,i+32)
  const cli=v=>JSON.parse(execFileSync(work+"/"+v,["conform"],{input:JSON.stringify(part),maxBuffer:128<<20}))
  const before=cli("base"), after=cli("final")
  for (const [j,row] of part.entries()) {
    const r=before[j], msg=JSON.stringify(row)
    assert.deepEqual(after[j],r,msg)
    assert(!r.panic && !r.error,msg)
    const a=ref[0](row), b=ref[1](row)
    assert.deepEqual(a,b,msg)
    assert.deepEqual(a.diags,r.diags.map(d=>[d.code,d.line,d.msg]),msg)
    if(row.group==="printed") {
      // The reference also returns signatures supplied as inputs.
      for(const [name,s] of Object.entries(a.sigs)) assert.equal(s,r.sigs[name]??row.files[name.replace(".rx",".d.rx")],msg)
      assert.deepEqual(a.diags,row.sourceDiags,msg)
      assert.equal(r.sigs[row.entry],row.entrySig,msg)
    } else assert.deepEqual(a.sigs,r.sigs,msg)
    const codes=[...new Set(r.diags.map(d=>d.code))].sort()
    if(row.want) assert.deepEqual(codes,row.want,msg)
    const g=groups[row.group]??={cases:0,accepted:0,codes:{}}
    g.cases++
    if(!codes.length) g.accepted++
    for(const c of codes) g.codes[c]=(g.codes[c]??0)+1
    if(row.files["two.rx"]) {
      const files={"main.rx":row.files["main.rx"]}
      for(const [name,s] of Object.entries(r.sigs)) if(name!==row.entry) files[name.replace(".rx",".d.rx")]=s
      rows.push({...row,group:"printed",files,want:codes,sourceDiags:a.diags,entrySig:r.sigs[row.entry]})
      printed++
    }
  }
}
console.log(JSON.stringify({total:rows.length,printed,groups},null,2))
