// The bench's kobalte-select app written in plain Solid 2 JSX: same options, same interactions.
import { createSignal } from "solid-js";
import { render } from "@solidjs/web";
import { Select } from "@kobalte/core/select";
function Option(props) {
  return <Select.Item item={props.item} class="option"><Select.ItemLabel>{props.item.rawValue.label}</Select.ItemLabel></Select.Item>;
}
function App() {
  const [fruits, setFruits] = createSignal([{ id: "a", label: "Apple", ripe: true }, { id: "b", label: "Banana", ripe: false }]);
  const [picked, setPicked] = createSignal(null);
  return <>
    <Select options={fruits()} optionValue="id" optionTextValue="label" optionDisabled={f => !f.ripe}
      value={picked()} onChange={next => setPicked(next)} placeholder="Pick a fruit" itemComponent={Option}>
      <Select.Trigger class="trigger"><Select.Value><span class="value">{picked() == null ? "" : picked().label}</span></Select.Value></Select.Trigger>
      <Select.Portal><Select.Content class="content"><Select.Listbox class="list" /></Select.Content></Select.Portal>
    </Select>
    <p class="picked">picked: {picked() == null ? "nothing" : picked().label}</p>
    <button class="grow" onClick={() => setFruits(fs => [...fs, { id: "c", label: "Cherry", ripe: true }])}>more fruit</button>
  </>;
}
render(() => <App />, document.getElementById("app"));
