import { render } from "@solidjs/web";
import { createSignal, createOptimisticStore, action, refresh, isPending, For, Loading, Errored } from "solid-js";
import { search, setFav } from "./api.js";
function App() {
  const [q, setQ] = createSignal("");
  const [results, setResults] = createOptimisticStore(() => search(q()), [], { key: "id" });
  const [failed, setFailed] = createSignal("");
  const fav = action(function* (i, id, on) {
    try { setResults(d => { d[i].fav = on; }); yield setFav(id, on); refresh(results); } catch (e) { setFailed(id); }
  });
  return <div>
    <input value={q()} onInput={e => setQ(e.currentTarget.value)} />
    <p>{failed()}</p>
    <Errored fallback={e => <p>failed</p>}>
      <Loading fallback={<p>loading…</p>}>
        <ul class={isPending(() => results.length) ? "busy" : ""}><For each={results}>{(r, i) => <li><button onClick={() => fav(i(), r.id, !r.fav)}>{r.fav ? "★" : "☆"}</button> {r.name}</li>}</For></ul>
      </Loading>
    </Errored>
  </div>;
}
render(() => <App />, document.getElementById("app"));
