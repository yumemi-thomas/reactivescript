// Local checks independent of the archived author and Board harness.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { parseProgram } from "../../../ref/src/parse.ts";
import { checkWithSignature } from "../../../ref/src/check.ts";

const tmp=mkdtempSync(join(tmpdir(),"rx206-"));
const file=join(tmp,"main.rx");
const rxc=resolve(import.meta.dirname,"../../../compiler/target/release/rxc");
function check(source) {
  writeFileSync(file,source);
  const run=spawnSync(rxc,["check","--json",file],{encoding:"utf8"});
  const rust=JSON.parse(run.stdout);
  const {diags,advice}=checkWithSignature(parseProgram(source));
  const codes=ds=>ds.map(d=>d.code).sort();
  assert.deepEqual(codes(diags),codes(rust.diagnostics),source);
  assert.deepEqual(codes(advice),codes(rust.advice),source);
  return {diags,advice};
}
try {
  const program=body=>`export default component App() {
    source items := [1]
    source store := { users: [1] }
    source other := 0
    <button onClick={() => { ${body} }}>add</button>
  }`;
  for(const example of ["menu","split","peek"]) {
    const {diags,advice}=check(readFileSync(join(import.meta.dirname,"cases",example+".rx"),"utf8"));
    assert.deepEqual(diags,[]);
    assert.equal(advice.some(d=>d.code==="COUPLED_WRITES"),example==="menu");
  }
  const equation=declaration=>`export default component App() {
    source open := true
    source page := 1
    ${declaration}
    action go() { page := 2; try { await fetch("save") } catch {} }
    <button onClick={() => { open := false }}>{page}</button>
  }`;
  for (const [body,expected] of [["both = {open: open, page: page}",true],["shown = open\nnumber = page",false]]) {
    const {diags,advice}=check(equation(body));
    assert.deepEqual(diags,[]);
    assert.equal(advice.some(d=>d.code==="COUPLED_WRITES"),expected);
  }
  for(const body of [
    "items := xs => xs.push(2)",
    "store := s => { s.users.pop() }",
    "store.users := us => { let alias = us; alias.push(2) }",
    "items.unshift(3)", "items.splice(0, 1)", "items.reverse()", "items.sort()",
    "let ys = items; ys.push(2)", "let current = 3; items.push(current)"
  ]) {
    const d=check(program(body)).diags.find(d=>d.code==="MUTATION_IN_PLACE");
    const fix=d?.msg.match(/replace the update with `([^`]+)`/)?.[1];
    assert.ok(fix,body);
    const prefix=body.startsWith("let current") ? "let current = 3; " : "";
    assert.deepEqual(check(program(prefix+fix)).diags,[],fix);
    const run=spawnSync(rxc,["compile",file,"--out",join(tmp,"out")],{encoding:"utf8"});
    assert.equal(run.status,0,fix+" "+run.stderr);
    console.log(body,"→",fix);
  }
  for(const [expr,needle] of [['"error" in answer',"no `in` operator"],["Array.isArray(answer)","pure JS predicate"]]) {
    const source="fn ready(answer) => ("+expr+")\nexport default component App() { <p>ok</p> }";
    writeFileSync(file,source);
    let message;
    try { message=checkWithSignature(parseProgram(source)).diags[0]?.msg; } catch(e) { message=e.message; }
    const run=spawnSync(rxc,["check",file],{encoding:"utf8"});
    assert.ok(message?.includes(needle),message);
    assert.ok((run.stderr+run.stdout).includes(needle),run.stderr+run.stdout);
  }
  console.log("Both checkers agree on coupling controls, replacements and Board syntax hints.");
} finally { rmSync(tmp,{recursive:true,force:true}); }
