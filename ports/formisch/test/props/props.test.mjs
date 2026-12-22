// Review #7: `const props = field.props`, then the field's path changes. Upstream's useField answers one props object
// for the field's life whose `name` is a getter (and whose handlers read the current field), so the captured object is
// `field.props` still and names the new field; `autofocus` is read once, when the field is made.
import { createRoot, createSignal, flush } from "solid-js";
import * as v from "valibot";
import { expect, test } from "vitest";
import { createForm, useField } from "#suite/primitives/index.ts";
import { getInput } from "#suite/index.tsx";

function setup() {
  const [path, setPath] = createSignal(["first"]);
  let form, field;
  const dispose = createRoot(d => {
    form = createForm({ schema: v.object({ first: v.string(), last: v.pipe(v.string(), v.minLength(3)) }), initialInput: { first: "a", last: "" } });
    field = useField(form, () => ({ path: path() }));
    return d;
  });
  return { form, field, setPath, dispose };
}

test("a captured field.props keeps its identity and follows the path", () => {
  const { field, setPath, dispose } = setup();
  const props = field.props;
  const keys = Object.keys(props).sort();
  expect(props.name).toBe('["first"]');
  setPath(["last"]);
  flush();
  expect(field.path).toEqual(["last"]);
  expect(field.props).toBe(props);
  expect(props.name).toBe('["last"]');
  expect(field.props.name).toBe('["last"]');
  expect(Object.keys(props).sort()).toEqual(keys);
  expect(props.autofocus).toBe(false);
  dispose();
});

test("the captured props' handlers act on the field the path names now", () => {
  const { form, field, setPath, dispose } = setup();
  const props = field.props;
  setPath(["last"]);
  flush();
  const input = document.createElement("input");
  input.name = props.name;
  input.value = "xyz";
  props.ref(input);
  props.onInput({ currentTarget: input });
  flush();
  expect(getInput(form, { path: ["last"] })).toBe("xyz");
  expect(getInput(form, { path: ["first"] })).toBe("a");
  props.onFocus();
  props.onBlur();
  flush();
  expect(field.isTouched).toBe(true);
  dispose();
});
