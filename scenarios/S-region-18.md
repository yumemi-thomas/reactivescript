# S-region-18 — `key={id}` on a component: one instance per identity

Rules RG-2e, RG-2a, RG-2c, RG-1a, O-2, EF-5, AC-1. `<Page key={id} id={id} />`
is `{for k in [id] { <Page id={id} /> }}` (S-region-17): while `id` keeps its
value the instance stays, with its state; when it changes, the instance ends
and a new one starts. The program, the module and the frames below are
S-region-17's, with the component keyed.

## Modules

```rx
-- module: ./issue.rx
export component Title(props: { id: number, title: string }) {
  source label := peek(props.title)
  effect (props.id) { log("open " + $0); return () => { log("close " + $0) } }
  <i>{label}</i>
}
```

## Program

```rx
import { Title } from "./issue.rx"
component Page(props: { id: number }) {
  source draft := peek(props.id) * 10
  source saves := 0
  action save() {
    try {
      let r = await fetch(`save${props.id}-${saves}`)
      saves := saves + 1
    } catch (e) {}
  }
  <p>{props.id}:{draft}:{saves}<Title id={props.id} title={`t${props.id}`} /></p>
}
export default component App() {
  source id := 1
  source tick := 0
  source shown := true
  <div>
    {if shown { <Page key={id} id={id} /> } else { <p>gone</p> }}
    <i>{tick}</i>
  </div>
}
```

## Frames

| instant | action | frame | effect |
| --- | --- | --- | --- |
| 0 | mount | `1:10:0t10` | `log(open 1)` |
| 1 | handler `draft := 15` | `1:15:0t10` | |
| 2 | handler `save()` | `1:15:0t10` | |
| 3 | handler `id := 2` | `2:20:0t20` | `log(close 1); log(open 2)` |
| 4 | resolve "save1-0" "ok" | `2:20:0t20` | |
| 5 | handler `draft := 25` | `2:25:0t20` | |
| 6 | handler `save()` | `2:25:0t20` | |
| 7 | handler `tick := 1` | `2:25:0t21` | |
| 8 | resolve "save2-0" "ok" | `2:25:1t21` | |
| 9 | handler `save()` | `2:25:1t21` | |
| 10 | handler `id := 1` | `1:10:0t11` | `log(close 2); log(open 1)` |
| 11 | resolve "save2-1" "ok" | `1:10:0t11` | |
| 12 | handler `shown := false` | `gone1` | `log(close 1)` |

Instant 3: instance 1 ends (its effect cleans up) and instance 2 starts fresh: its
`draft` is seeded from 2, its count is 0, `Title`'s `peek` seed reads `t2`.
Its effects run once each way, though `props.id` reads the same `id` the key
does. Instant 4: instance 1's save lands after it ended: it writes nothing
instance 2 shows. Instant 7: another source changes and the instance stays.
Instant 10: going back to 1 makes a fresh instance; the save still out for 2
lands nowhere (instant 11). Instant 12: the region's end disposes it.

## Variant: a page that loads its own data

```rx
component Page(props: { id: number }) {
  row = await fetch("row:" + props.id)
  source note := ""
  action send() { try { let r = await fetch("send:" + props.id); note := r } catch {} }
  effect (props.id) { log("open " + $0); return () => { log("close " + $0) } }
  errored fallback(e) { <p>failed</p> } { loading fallback { <p>…</p> } { <p>{row}{note}</p> } }
}
export default component App() {
  source id := 1
  <Page key={id} id={id} />
}
```

| instant | action | frame | effect |
| --- | --- | --- | --- |
| 0 | mount | `…` | `log(open 1)` |
| 1 | resolve "row:1" "one" | `one` | |
| 2 | handler `send()` | `one` | |
| 3 | handler `id := 2` | `…` | `log(close 1); log(open 2)` |
| 4 | resolve "send:1" "!" | `…` | |
| 5 | resolve "row:2" "two" | `two` | |

A new instance asks its own question and shows its own `loading`; the answer
of the instance that ended reaches no one.

## Variant: the key is compared, not read

```rx
component Page(props: { name: string }) {
  source n := 0
  <p>{props.name}{n}</p>
}
export default component App() {
  source user := { id: 1, name: "Ann" }
  <Page key={user.id} name={user.name} />
}
```

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `Ann0` |
| 1 | handler `n := 5` | `Ann5` |
| 2 | handler `user.name := "Anna"` | `Anna5` |
| 3 | handler `user := { id: 1, name: "Anne" }` | `Anne5` |
| 4 | handler `user := { id: 2, name: "Bob" }` | `Bob0` |

## Rejected variants

```rx
-- accept
-- advice: none
component Page(props: { id: number }) {
  source draft := peek(props.id) * 10
  <p>{draft}</p>
}
export default component App() {
  source id := 1
  <div><Page key={id} id={id} /></div>
}
```

A component that has a prop of its own named `key` would not be given it:
rename the prop, or hand it in a spread, `{...{ key: id }}`, which names a
prop and no identity.

```rx
-- reject: KEY_IS_IDENTITY
component Page(props: { key: string }) {
  <p>{props.key}</p>
}
export default component App() {
  <Page key="a" />
}
```

```rx
-- accept
component Page(props: { key: string }) {
  <p>{props.key}</p>
}
export default component App() {
  <Page {...{ key: "a" }} />
}
```

On an element `key` is the attribute it was. It keys nothing: rows live by
their list (`source rows key id := …`, ST-4).

```rx
-- accept
export default component App() {
  source rows := [1, 2]
  <ul>{for r in rows { <li key={r}>{r}</li> }}</ul>
}
```
