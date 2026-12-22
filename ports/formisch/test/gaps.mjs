// What the checker says about the port's API when it is misused, and the controls (README, "Language gaps" and
// "What RX refuses"). Each case is compiled with this checkout's compiler against the built package; the expected
// codes are today's behaviour, so a change shows up here.
// Usage: node test/gaps.mjs (after the package is built)
import assert from "node:assert/strict";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { app } from "../../../compiler/index.js";

const dir = join(dirname(fileURLToPath(import.meta.url)), "gaps");
const cases = [
  ["io-in-equation.rx", ["IO_IN_REACTIVE"], "a writing method (reset) where a value is computed: refused"],
  ["action-in-equation.rx", ["ACTION_CALLED_IN_OWNED_SCOPE"], "a field's onInput (an action) called while computing: refused"],
  ["write-through-instance.rx", ["WRITE_TO_NON_SOURCE"], "a handler writing a form flag: refused"],
  ["hook-in-view.rx", ["INSTANTIATION_NOT_BOUND"], "useField made in a view expression: refused"],
  ["hook-per-item.rx", ["INSTANTIATION_NOT_BOUND"], "useField made in a map callback: refused (a row list or <Field> per row instead)"],
  ["snapshot-kept.rx", ["SNAPSHOT_KEPT"], "a kept peek of form.isValid: refused"],
  ["submit-uncaught.rx", ["UNCAUGHT_ACTION_FAILURE"], "a submit handler that lets a failure out undeclared: refused"],
  ["submit-rejects.rx", [], "control: a submit action declaring rejects(Error), handed to Form (handleSubmit awaits it)"],
  ["../app.rx", [], "control: the native consumer"],
];
for (const [file, expected, label] of cases) {
  const result = JSON.parse(app(join(dir, file), "dom"));
  const actual = result.modules ? [] : [...new Set((result.diagnostics ?? [result.error]).map(d => d.code))];
  assert.deepEqual(actual, expected, `${file}: ${JSON.stringify(result.diagnostics ?? result.error)}`);
  console.log(`✓ ${label} (${expected.join(", ") || "compiles"})`);
}
