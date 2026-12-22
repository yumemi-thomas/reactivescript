# S-seed-peek — a seed that peeks a value still loading waits for it

Rules exercised: E-4, E-5, CN-3.

## Program

```rx
component Editor(props: { name: string }) {
  source seed := peek(props.name)
  <p>{seed}</p>
}
component Page() {
  source id := 1
  profile = await fetch("profile:" + id)
  <Editor name={profile} /><i>{profile}</i>
}
export default component App() {
  errored fallback(e) { <p>failed</p> } {
    loading fallback { <p>loading</p> } { <Page /> }
  }
}
```

A source's seed is read once, as the component is set up (E-4); `peek`
says the snapshot is meant. When the value it peeks is still loading (here
the parent's await, with the only `loading` region above the parent), the
seed waits for it under that region, and the source then holds the first
answer. Until 2026-12-14 the compiled seed was read inside the component's
own setup, which Solid then marked pending for good: the page stayed on
`loading` (the package misuse benchmark's rc06, finding 4). A seed that
peeks is now read in a computation of its own (`__rt.seed`; the oracle
lowers it the same way), which waits and settles; a seed that peeks nothing
is read untracked as before.

Once it has answered, the seed is a snapshot like any other: a later answer
of the parent's question does not reach it (instant 3).

## Frames

| instant | action | frame | effect / probe verdicts |
| ------- | ------ | ----- | ----------------------- |
| 0 | mount | `loading` | |
| 1 | resolve "profile:1" "Ann" | `AnnAnn` | |
| 2 | handler `id := 2` | `AnnAnn` | |
| 3 | resolve "profile:2" "Bo" | `AnnBo` | |

## Variant: the same component awaits

```rx
component Page() {
  profile = await fetch("profile")
  source seed := peek(profile)
  <p>{seed}</p>
}
export default component App() {
  errored fallback(e) { <p>failed</p> } {
    loading fallback { <p>loading</p> } { <Page /> }
  }
}
```

| instant | action | frame | effect / probe verdicts |
| ------- | ------ | ----- | ----------------------- |
| 0 | mount | `loading` | |
| 1 | resolve "profile" "Ann" | `Ann` | |
