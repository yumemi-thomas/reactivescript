// Controlled replay. Only move the three empty-value checks to the
// handler so Playwright can deliver the clicks. Run from upstream eval.
import { readFileSync, writeFileSync, cpSync } from "node:fs";
import { resolve, join } from "node:path";
import assert from "node:assert/strict";
const [key] = process.argv.slice(2);
const { scaffold } = await import(resolve("harness/scaffold.mjs"));
const { runFile } = await import(resolve("harness/test.mjs"));
const { check } = await import(resolve("harness/check.mjs"));
const desk = resolve("work", "empty-" + key);
const react = key === "b";
scaffold("board", react ? "react" : "rx", desk, {brief:"plain"});
cpSync(join(import.meta.dirname,"authors",key,"src"),join(desk,"src"),{recursive:true});
const file = join(desk,"src",react ? "App.tsx" : "main.rx");
const original = readFileSync(file,"utf8");
let changes = 0;
const updated = react ? original.replace("disabled={disabled || !text.trim()}","disabled={disabled}")
  : original.replace(/disabled=\{(\w+)\.trim\(\) == ""\} onClick=\{\(\) => \{/g, (_, name) => {
      changes++;
      return 'onClick={() => { if (' + name + '.trim() == "") { return };';
    });
assert.notEqual(original,updated);
if (!react) assert.equal(changes,3);
writeFileSync(file,updated);
assert.ok(check(desk).ok);
const {build,results} = await runFile(desk,"tasks/board/hidden.mjs");
assert.ok(build.ok);
assert.equal(results.length,45);
console.log(JSON.stringify({key, failed:results.filter(r=>!r.ok).map(({name,error})=>({name,error})), empty:results.filter(r=>/empty.*(nothing|asks)/.test(r.name)).map(({name,ok})=>({name,ok}))},null,2));
