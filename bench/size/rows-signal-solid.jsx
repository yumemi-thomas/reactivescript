import { render } from "@solidjs/web";
import { createSignal, createMemo, For } from "solid-js";
const rowAt = (start, k, bangs) => ({ id: start + k, label: "row " + (start + k) + (k % 10 === 0 ? " !".repeat(bangs) : "") });
const rowsOf = (start, n, bangs, swapped) => Array.from({ length: n }, (_, k) => rowAt(start, swapped && n > 998 ? (k === 1 ? 998 : k === 998 ? 1 : k) : k, bangs));
function App() {
  const [start, setStart] = createSignal(1), [next, setNext] = createSignal(1), [n, setN] = createSignal(0), [bangs, setBangs] = createSignal(0), [swapped, setSwapped] = createSignal(false);
  const rows = createMemo(() => rowsOf(start(), n(), bangs(), swapped()));
  return <div>
    <button id="create" onClick={() => { setStart(next()); setNext(next() + 1000); setN(1000); setBangs(0); setSwapped(false); }}>create</button>
    <button id="update" onClick={() => setBangs(bangs() + 1)}>update</button>
    <button id="swap" onClick={() => setSwapped(!swapped())}>swap</button>
    <button id="clear" onClick={() => setN(0)}>clear</button>
    <table><tbody><For each={rows()}>{r => <tr><td>{r.id}</td><td>{r.label}</td></tr>}</For></tbody></table>
  </div>
}
render(() => <App />, document.getElementById("app"));
