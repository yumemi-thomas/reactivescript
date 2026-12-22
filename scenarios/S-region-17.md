# S-region-17 — a region per identity: a one-row `for` over `[id]`

Rules RG-2a, RG-2c, RG-1a, O-2, EF-5, AC-1. A component whose identity is a
prop (a route param, a selected id) keeps its sources, its `peek` seeds, its
effects and its actions' held writes when the prop changes: the component is
the same instance, only its input moved. To give each identity its own
region, put the component in a row of a one-element list of the identity:

```rx
{for k in [id] { <Page id={k} /> }}
```

The row is identified by its element (RG-2a, `Object.is`): while `id` keeps
its value the list is rebuilt with an identical element and the row stays
(its state with it); when `id` changes, the old row ends (O-2: its effects
clean up, its in-flight actions land nowhere) and a new row is made with its
sources initialized again (RG-2c), every `peek` seed read again, every effect
run first again (EF-2). Going back to an earlier id makes a fresh row, as
reopening a branch does (RG-1a). Found porting the tracker
(ports/tracker/README.md, *Identity*), which used the router's `remountDeps`.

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
    {if shown {
      {for k in (tick >= 0 ? [id] : []) { <Page id={k} /> }}
    } else { <p>gone</p> }}
  </div>
}
```

## Frames

| instant | action | frame | effect |
| --- | --- | --- | --- |
| 0 | mount | `1:10:0t1` | `log(open 1)` |
| 1 | handler `draft := 15` | `1:15:0t1` | |
| 2 | handler `save()` | `1:15:0t1` | |
| 3 | handler `id := 2` | `2:20:0t2` | `log(close 1); log(open 2)` |
| 4 | resolve "save1-0" "ok" | `2:20:0t2` | |
| 5 | handler `draft := 25` | `2:25:0t2` | |
| 6 | handler `save()` | `2:25:0t2` | |
| 7 | handler `tick := 1` | `2:25:0t2` | |
| 8 | resolve "save2-0" "ok" | `2:25:1t2` | |
| 9 | handler `save()` | `2:25:1t2` | |
| 10 | handler `id := 1` | `1:10:0t1` | `log(close 2); log(open 1)` |
| 11 | resolve "save2-1" "ok" | `1:10:0t1` | |
| 12 | handler `shown := false` | `gone` | `log(close 1)` |

Instant 3: row 1 ends (its effect cleans up) and row 2 starts fresh: its
`draft` is seeded from 2, its count is 0, `Title`'s `peek` seed reads `t2`.
Instant 4: row 1's save lands after its row ended: it writes nothing row 2
shows. Instant 7: the list is rebuilt with an identical element (`2`), so the
row and its state stay. Instant 10: going back to 1 makes a fresh row 1; the
save still out for 2 lands nowhere (instant 11). Instant 12: the region's end
disposes the row.

## Variant: without the row — state carries over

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
  <div><Page id={id} /></div>
}
```

| instant | action | frame | effect |
| --- | --- | --- | --- |
| 0 | mount | `1:10:0t1` | `log(open 1)` |
| 1 | handler `draft := 15` | `1:15:0t1` | |
| 2 | handler `save()` | `1:15:0t1` | |
| 3 | handler `id := 2` | `2:15:0t1` | `log(close 1); log(open 2)` |
| 4 | resolve "save1-0" "ok" | `2:15:1t1` | |

The control: one instance across ids. `draft` keeps 15 and `Title` keeps the
seed `t1` (a `peek` is read once), and the save started for 1 counts on
the page now showing 2. Only the effect follows `props.id`.

## Variant: a guess held when the identity changes

```rx
component Page(props: { id: number }) {
  source saves := 0
  action save() {
    try {
      guess saves := n => n + 100
      let r = await fetch(`save${props.id}`)
      saves := n => n + 1
    } catch (e) {}
  }
  <p>{props.id}:{saves}</p>
}
export default component App() {
  source id := 1
  <div>{for k in [id] { <Page id={k} /> }}</div>
}
```

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `1:0` |
| 1 | handler `save()` | `1:100` |
| 2 | handler `id := 2` | `2:0` |
| 3 | resolve "save1" "ok" | `2:0` |
| 4 | handler `save()` | `2:100` |
| 5 | resolve "save2" "ok" | `2:1` |

Row 1's guess belongs to row 1: it ends with the row (instant 2), and row 1's
action landing later changes nothing row 2 shows (instant 3).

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
  <div>{for k in [id] { <Page id={k} /> }}</div>
}
```

The idiom is quiet: a list of one number is not `UNSTABLE_LIST_IDENTITY`
(a number is its own identity). Key on a value whose `Object.is` means "the
same thing": a number or string id, not a record rebuilt on each change.
