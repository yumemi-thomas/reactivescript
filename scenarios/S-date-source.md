# S-date-source — a source that holds a Date holds it as a value

Rules: ST-1, W-1a, 10 SV-7a.

From the second final review (N3, at 2ef09512). `source d := new Date(0)` was accepted, passed the interpreter, and
failed at mount on Solid — "this is not a Date object": the runtime made a store of any object a source began with, a
store's root is a proxy, and a Date's method called on a proxy throws. A store holds records and lists (Solid's own
`isWrappable`); anything else JavaScript made — a Date, a Map, a Set, an instance of a class — is a value like a
number: held in the source's signal as it is, read through its own methods, and changed by writing another. Its
methods that change it in place are refused (W-1a), on a Date the language made as on one a type names.

The interpreter said `1970` after a Date was written over a Date (two Dates compared as two empty records): a value
JavaScript made is the object it is.

## Program

```rx
export default component App() {
  source d := new Date(0)
  source ev := { at: new Date(0) }
  source at := 0
  source late: Date | null := null
  made = new Date(at)
  action go() { d := new Date(946684800000); ev.at := new Date(946684800000); at := 946684800000; late := new Date(946684800000) }
  action copy() { let n = new Date(d.getTime()); n.setUTCFullYear(2010); d := n }
  <p>{d.getUTCFullYear()} {ev.at.getUTCFullYear()} {made.getUTCFullYear()} {late == null ? "none" : late.getUTCFullYear()}</p>
}
```

## Frames

| instant | action           | frame                   |
| ------- | ---------------- | ----------------------- |
| 0       | mount            | `1970 1970 1970 none`   |
| 1       | handler `go()`   | `2000 2000 2000 2000`   |
| 2       | handler `copy()` | `2010 2000 2000 2000`   |

## Rejected variants

```rx
-- reject: MUTATION_IN_PLACE
export default component App() {
  source d := new Date(0)
  <button onClick={() => { d.setFullYear(2000) }}>{d.getFullYear()}</button>
}
```

A Date's setter changes it where it stands, and no reader hears of it: a new Date is written (`copy()` above).

```rx
-- reject: MUTATION_IN_PLACE
export default component App() {
  source ev := { at: new Date(0) }
  <button onClick={() => { let t = ev.at; t.setUTCHours(1) }}>{ev.at.getUTCHours()}</button>
}
```

In a field of a record, through a local that names it.
