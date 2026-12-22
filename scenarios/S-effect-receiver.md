# S-effect-receiver — a method called on an object an equation replaces

Rules: EF-1b, EF-1, RG-6, E-10.

An apply block that calls a method on an object (`chart.setData($0)`) calls
whatever object is current when the block runs. When that object is an
equation's value made from something that changes (`chart =
makeChart(theme)`), a change of `theme` makes a new chart, and the block is
not run again for it: the new chart never gets the data until the data
changes. So the receiver is read, as a source receiver is, and must be an
input of the effect or read under `peek`. Not replaced, and so not read: the
instance a primitive made (bound once, RG-6), an equation made from nothing
that changes, a context's value (a provider's object, trusted), and the
callee of a function prop (`props.onPick($0)`: the call goes to the current
function, which needs no data of its own).

## Modules

```rx
-- module: ./chart.d.rx
export pure fn makeChart(theme: string): { setData: (d: number) => void }
export pure fn createPlayer(src: string): { play: (at: number) => void } instantiates
```

## Program

```rx
import { makeChart, createPlayer } from "./chart.js"
component Panel(props: { theme: string; onPick: (n: number) => void }) {
  source data := 1
  chart = makeChart(props.theme)
  fixed = makeChart("dark")
  player = createPlayer("clip")
  effect (data, chart) { $1.setData($0) }
  effect (data) { fixed.setData($0) }
  effect (data) { player.play($0) }
  effect (data) { props.onPick($0) }
  effect (data) { peek(chart).setData($0) }
  <button onClick={() => { data := v => v + 1 }}>{data}</button>
}
export default component App() {
  <Panel theme="dark" onPick={n => n} />
}
```

## Rejected variants

```rx
-- reject: SNAPSHOT_IN_EFFECT
import { makeChart } from "./chart.js"
export default component App(props: { theme: string }) {
  source data := 1
  chart = makeChart(props.theme)
  effect (data) { chart.setData($0) }
  <button onClick={() => { data := v => v + 1 }}>{data}</button>
}
```

`chart` is made from `props.theme`: a new theme makes a new chart, which
this block never gives the data to.

```rx
-- reject: SNAPSHOT_IN_EFFECT
import { makeChart } from "./chart.js"
export default component App() {
  source theme := "light"
  source data := 1
  chart = makeChart(theme)
  view = chart
  effect (data) { view.setData($0) }
  <button onClick={() => { theme := "dark" }}>{data}</button>
}
```

Through another equation.
