// MO-8l (2026-12-22): what a callback calls may be io only because the draft of its module does not say. The refusal where
// the callback is run names that draft, through helpers and modules, and is advice where the project chose so; a call that a
// person declared io, or that is both, is refused either way. Each is checked by the crate and ref/.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadModules } from "../../ref/src/modules.ts";
import { checkModules } from "../../ref/src/check.ts";

const program = (value, advice) => ({
  "api.d.rx": "//@ generated from ./api.js's types (MO-8l)\nexport fn stamp(): string\n",
  "own.d.rx": "export fn send(): string\n",
  "lib.rx": `import { stamp } from "./api.js"
import { send } from "./own.js"
export fn query() => ({ ask: () => stamp() })
export fn both() => ({ ask: () => stamp() + send() })
export fn run(o) => o.ask()
`,
  "main.rx": `import { query, both, run } from "./lib.rx"
import { stamp } from "./api.js"
import { send } from "./own.js"
fn call(f) => f()
export default component App() {
  x = ${value}
  <p>{x}</p>
}
`,
  ...(advice && { "package.json": '{ "reactivescript": { "drafts": "advice" } }' }),
});
const DRAFTED = ["run(query())", "call(() => stamp())", "run({ ask: () => stamp() })"], DECIDED = ["run(both())", "call(() => send())", "call(() => stamp() + send())", "call(() => send() + stamp())"];
const cases = [...DRAFTED, ...DECIDED].flatMap(value => [false, true].map(advice => ({ id: value + (advice ? ", advice" : ""), entry: "main.rx", files: program(value, advice), drafted: DRAFTED.includes(value), advice })));
const rxc = process.env.RXC ?? fileURLToPath(new URL("../target/release/rxc", import.meta.url));
const crate = JSON.parse(execFileSync(rxc, ["conform"], { input: JSON.stringify(cases.map(({ id, entry, files }) => ({ id, entry, files }))), encoding: "utf8", timeout: 60_000 }));
const told = r => ({ diags: r.diags.map(d => [d.line, d.code, d.msg]), advice: (r.advice ?? []).map(d => [d.line, d.code, d.msg]) });
for (const [i, c] of cases.entries()) {
  const ref = told(checkModules(loadModules("main.rx", f => c.files[f]), false));
  assert.deepEqual(told(crate[i]), ref, `${c.id}: the crate and ref/ disagree`);
  assert.deepEqual([ref.diags.map(d => d[1]), ref.advice.map(d => d[1])], c.drafted && c.advice ? [[], ["DRAFT_UNDECIDED"]] : [["IO_IN_REACTIVE"], []], c.id);
  if (c.drafted) assert.match((ref.diags[0] ?? ref.advice[0])[2], /\.\/api\.js's generated draft/, c.id);
  else assert.doesNotMatch(ref.diags[0][2], /generated draft/, c.id);
}
console.log(`draft callbacks: ${cases.length} cases, the crate and ref/ alike`);
