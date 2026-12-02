import { render } from "@solidjs/web";
import { createStore, createMemo, snapshot, deep } from "solid-js";
import { total } from "./slow.js";
function App() {
  const [xs, setXs] = createStore([1, 2, 3]);
  // JavaScript is handed a plain copy of the list, read whole
  const sum = createMemo(() => { deep(xs); return total(structuredClone(snapshot(xs))); });
  return <div><button id="add" onClick={() => setXs(() => [...snapshot(xs), xs.length + 1])}>add</button><p>{sum()}</p></div>;
}
render(() => <App />, document.getElementById("app"));
