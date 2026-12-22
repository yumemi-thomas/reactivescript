import { checkSplit } from "../../check-split.mjs";

checkSplit(import.meta.url, pkg => {
  const values = ["createForm", "useField", "Form"];
  const type = "FormStore";
  const dependent = `import { createForm } from "${pkg.name}"
export { createForm, Form } from "${pkg.name}"
export fn keyOf(k: string): string => k + "!"
export make = createForm
`;
  const rxModule = `import { createForm, Form, FormStore } from "${pkg.name}"
import { object, string } from "valibot"
import { keyOf } from "dep"
export fn same(f: FormStore): FormStore => f
export component Show() {
  form = createForm({ schema: object({ name: string() }), initialInput: { name: keyOf("a") } })
  <Form of={form} onSubmit={() => {}}><p>{keyOf("b")}</p></Form>
}
`;
  const runFactory = `eq("factory member", typeof api.createForm, "function");
eq("component member", typeof api.Form, "function");
eq("dep factory", d.keyOf("k"), "k!");
eq("dep re-export", typeof d.make(), "function");`;
  return { values, type, dependent, rxModule, runFactory, hostDeps: ["valibot"] };
});
