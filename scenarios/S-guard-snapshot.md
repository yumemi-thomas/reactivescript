# S-guard-snapshot — a handler's snapshot of a loading or failing value is covered by what reads its value

Rules exercised: R-8, R-9, R-f-4.

## Program

```rx
export default component App() {
  source id := 1
  labels = await fetch("labels:" + id)
  errored fallback(e) { <p>failed</p> } {
    loading fallback { <p>loading</p> } {
      <p>{labels.length}</p>
      <button disabled={pending? labels} onClick={() => { log(labels.length) }}>probe</button>
    }
  }
}
```

The click reads `labels` as a snapshot (R-8). The element sits in a
`loading` region and an `errored` region whose content reads the value
(`labels.length`), so before the first answer the button is not there, and
after a failure the boundary shows its fallback in its place: the click
never sees an absent value nor throws.

## Frames

| instant | action | frame | effect / probe verdicts |
| ------- | ------ | ----- | ----------------------- |
| 0 | mount | `loading` | |
| 1 | resolve "labels:1" ["a","b"] | `2probe` | |
| 2 | handler `id := 2` | `2probe` | |
| 3 | reject labels "down" | `failed` | |

## Rejected variants

```rx
-- reject: UNGUARDED_SNAPSHOT
export default component App() {
  source id := 1
  labels = await fetch("labels:" + id)
  errored fallback(e) { <p>failed</p> } {
    loading fallback { <p>loading</p> } {
      <button disabled={pending? labels} onClick={() => { log(labels.length) }}>probe</button>
    }
  }
}
```

The regions' content reads `labels` only under `pending?`, which takes no
failure (`pending? x` of a failed `x` is false; ruled 2026-11-13): after a
failed load the boundary never shows its fallback and the button stays
enabled, so the click throws the load's error. Found by the pre-application
audit (eval/results/pre-application-2026-12-12, B1): `rxc` refused it and
`ref/` accepted it, since the reference had no R-8 check.

```rx
-- reject: UNGUARDED_SNAPSHOT
export default component App() {
  source id := 1
  labels = await fetch("labels:" + id)
  errored fallback(e) { <p>failed</p> } {
    loading fallback { <p>loading</p> } { <p>{labels.length}</p> }
  }
  <button onClick={() => { log(labels.length) }}>outside</button>
}
```

Outside both regions the click can run before the first answer, and after a
failure.

```rx
-- accept
export default component App() {
  source id := 1
  labels = await fetch("labels:" + id)
  errored fallback(e) { <p>failed</p> } {
    <button disabled={labels.length > 9} onClick={() => { log(labels.length) }}>disabled</button>
  }
}
```

The `disabled` reads the value, which covers both halves on its own (a
reader of a failing value still needs its `errored` boundary, R-f-5).

```rx
-- accept
export default component App() {
  source id := 1
  labels = await fetch("labels:" + id) -> []
  <button onClick={() => { try { log(labels.length) } catch (e) { log("down") } }}>held</button>
}
```

A first paint (`-> []`) means there is always a value, and the `try` takes
the failure.

```rx
-- accept
-- advice: none
component Editor(props: { id: number }) {
  title = await fetch("title:" + props.id)
  source draft := peek(title)
  <input value={draft} onInput={(e) => { draft := e.target.value }} />
  <button onClick={() => { log(draft) }}>rename</button>
}
export default component App() {
  errored fallback(e) { <p>failed</p> } {
    loading fallback { <p>loading</p> } { <Editor id={1} /> }
  }
}
```

A source seeded once from a failing value (E-4) takes the failure where its
seed is read, as the component is set up: `Editor` then fails as a whole,
and no `<button>` of it exists to be clicked. Once `draft` holds a value it
holds one, so the click reads no failure (ruled 2026-12-14, the package
misuse benchmark's qc09; the guide's form for a seed).
