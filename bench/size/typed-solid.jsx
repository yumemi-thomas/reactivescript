import { render } from "@solidjs/web";
import { createSignal, createMemo, Errored } from "solid-js";
class NotFound extends Error { constructor(id) { super(`no item ${id}`); this.name = "NotFound"; this.id = id; } }
const find = id => { if (id > 2) throw new NotFound(id); return "item " + id; };
function App() {
  const [id, setId] = createSignal(1);
  const item = createMemo(() => find(id()));
  // a boundary of one class: what it does not name goes on up
  return <div>
    <button id="next" onClick={() => setId(id() + 1)}>next</button>
    <Errored fallback={err => { const e = err(); if (!(e instanceof NotFound)) throw e; return <p>missing</p>; }}>
      <p>{item()}</p>
    </Errored>
  </div>;
}
render(() => <App />, document.getElementById("app"));
