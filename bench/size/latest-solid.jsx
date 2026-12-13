import { render } from "@solidjs/web";
import { createSignal, action } from "solid-js";
import { echo } from "./slow.js";
function App() {
  const [shown, setShown] = createSignal("");
  // the run that started last writes (06 AC-1l): an older run's write after its await is dropped
  let started = 0;
  const load = action(function* (v, ms) { const me = ++started; try { const r = yield echo(v, ms); if (me === started) setShown(r); } catch (e) { if (me === started) setShown("failed"); } });
  return <div>
    <button id="slow" onClick={() => load("slow", 80)}>slow</button>
    <button id="fast" onClick={() => load("fast", 10)}>fast</button>
    <p>{shown()}</p>
  </div>;
}
render(() => <App />, document.getElementById("app"));
