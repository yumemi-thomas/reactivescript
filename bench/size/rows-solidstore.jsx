import { render } from "@solidjs/web";
import { createStore, For } from "solid-js";
function App() {
  const [rows, setRows] = createStore([]); let next = 1;
  return <div>
    <button id="create" onClick={() => { setRows(() => Array.from({ length: 1000 }, (_, k) => ({ id: next + k, label: "row " + (next + k) }))); next += 1000 }}>create</button>
    <button id="update" onClick={() => setRows(rs => rs.map((r, k) => k % 10 == 0 ? { id: r.id, label: r.label + " !" } : r))}>update</button>
    <button id="swap" onClick={() => setRows(rs => rs.length > 998 ? rs.map((r, k) => k == 1 ? rs[998] : k == 998 ? rs[1] : r) : rs)}>swap</button>
    <button id="clear" onClick={() => setRows(() => [])}>clear</button>
    <table><tbody><For each={rows}>{r => <tr><td>{r.id}</td><td>{r.label}</td></tr>}</For></tbody></table>
  </div>
}
render(() => <App />, document.getElementById("app"));
