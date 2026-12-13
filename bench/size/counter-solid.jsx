import { render } from "@solidjs/web";
import { createSignal, createMemo } from "solid-js";
function App() { const [count, setCount] = createSignal(0); const doubled = createMemo(() => count() * 2);
  return <button onClick={() => setCount(c => c + 1)}>{count()} × 2 = {doubled()}</button> }
render(() => <App />, document.getElementById("app"));
