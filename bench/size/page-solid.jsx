import { render } from "@solidjs/web";
import { createSignal, createMemo, action, refresh, For, Loading, Errored } from "solid-js";
async function loadNotes(tag) { "use server"; return [{ id: "a", text: "first " + tag }, { id: "b", text: "second " + tag }]; }
async function addNote(text) { "use server"; return { id: "n", text }; }
function App() {
  const [tag] = createSignal("x");
  const notes = createMemo(() => loadNotes(tag()));
  const [last, setLast] = createSignal("");
  const add = action(function* (text) { try { const n = yield addNote(text); setLast(n.text); refresh(notes); } catch (e) { setLast("failed"); } });
  return <div>
    <button onClick={() => add("new")}>add</button><p>{last()}</p>
    <Errored fallback={e => <p>failed</p>}><Loading fallback={<p>loading…</p>}>
      <ul><For each={notes()}>{n => <li>{n.text}</li>}</For></ul>
    </Loading></Errored>
  </div>;
}
render(() => <App />, document.getElementById("app"));
