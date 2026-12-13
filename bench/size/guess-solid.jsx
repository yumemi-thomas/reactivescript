import { render } from "@solidjs/web";
import { createSignal, createOptimistic, action } from "solid-js";
import { bump } from "./slow.js";
function App() {
  const [truth, setTruth] = createSignal(0);
  const [likes, setGuess] = createOptimistic(() => truth());
  let started = 0;
  const like = action(function* () { const me = ++started; const next = likes() + 1; setGuess(next); try { const n = yield bump(next); if (me === started) setTruth(n); } catch (e) { if (me === started) setTruth(-1); } });
  return <div><button id="like" onClick={() => like()}>like</button><p>{likes()}</p></div>;
}
render(() => <App />, document.getElementById("app"));
