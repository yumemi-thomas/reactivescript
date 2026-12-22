# S-action-20 — two actions that guess rows of their own

Rules: H-11, AC-3, EF-8, AC-1n. Each guess shows and ends with its own action
when each action is an instant's own: two clicks, or a loop that starts each
in an `onFlush`. Started together they are one change.

## Program

```rx
export default component App() {
  source rows := [{ id: 0, saving: false, saved: "-" }, { id: 1, saving: false, saved: "-" }]
  action save(i: number) { guess rows[i].saving := true; try { let r = await fetch(`row${i}`); rows[i].saved := r } catch (e) { rows[i].saved := e.message } }
  <p>{rows[0].saved} {rows[0].saving ? "saving" : "calm"} / {rows[1].saved} {rows[1].saving ? "saving" : "calm"}</p>
}
```

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `- calm / - calm` |
| 1 | handler `for (const r of rows) { onFlush(() => { save(r.id) }) }` | `- calm / - calm` |
| 2 | (flush) | `- saving / - calm` |
| 3 | (flush) | `- saving / - saving` |
| 4 | resolve "row1" "B" | `- saving / B calm` |
| 5 | reject "row0" "offline" | `offline calm / B calm` |

## Variant: two clicks

| instant | action | frame |
| ------- | ------ | ----- |
| 1 | handler `save(0)` | `- saving / - calm` |
| 2 | handler `save(1)` | `- saving / - saving` |
| 3 | resolve "row0" "A" | `A calm / - saving` |
| 4 | resolve "row1" "B" | `A calm / B calm` |

## Variant: started together

| instant | action | frame |
| ------- | ------ | ----- |
| 1 | handler `for (const r of rows) { save(r.id) }` | `- saving / - saving` |
| 2 | resolve "row0" "A" | `- saving / - saving` |
| 3 | resolve "row1" "B" | `A calm / B calm` |

## Accepted variants and advice

The loop is told: another item of it gives another row, and the instants
separate them. So are a row found from the item, two names given as the keys,
and two fields.

An inner binding leaves the action parameter visible for the row write.

```rx
-- accept
-- advice: STARTED_TOGETHER
export default component App() {
  source rows := [{ id: 0, saving: "calm", saved: "-" }, { id: 1, saving: "calm", saved: "-" }]
  action save(i: number) {
    if (i < 0) { let i = 0; log(i) }
    guess rows[i].saving := "saving"
    try { let r = await fetch("x"); rows[i].saved := r } catch (e) { rows[i].saved := e.message }
  }
  <button onClick={() => { save(0); save(1) }}>save</button>
}
```

```rx
-- accept
-- advice: STARTED_TOGETHER
export default component App() {
  source rows := [{ id: 0, saving: false, saved: "-" }, { id: 1, saving: false, saved: "-" }]
  action save(i: number) { guess rows[i].saving := true; try { let r = await fetch(`row${i}`); rows[i].saved := r } catch (e) { rows[i].saved := e.message } }
  <p>{for r in rows { <i>{r.saved} {r.saving ? "saving" : "calm"}</i> }}</p>
  <button onClick={() => { for (const r of rows) { save(r.id) } }}>go</button>
}
```

```rx
-- accept
-- advice: STARTED_TOGETHER
export default component App() {
  source rows := [{ id: 0, saving: false, saved: "-" }, { id: 1, saving: false, saved: "-" }]
  action save(i: number) { guess rows[i].saving := true; try { let r = await fetch(`row${i}`); rows[i].saved := r } catch (e) { rows[i].saved := e.message } }
  <p>{for r in rows { <i>{r.saved} {r.saving ? "saving" : "calm"}</i> }}</p>
  <button onClick={() => { rows.forEach(r => { save(r.id) }) }}>go</button>
}
```

```rx
-- accept
-- advice: STARTED_TOGETHER
export default component App() {
  source rows := [{ id: 0, saving: false, saved: "-" }, { id: 1, saving: false, saved: "-" }]
  action save(i: number) { guess rows[i].saving := true; try { let r = await fetch(`row${i}`); rows[i].saved := r } catch (e) { rows[i].saved := e.message } }
  <p>{for r in rows { <i>{r.saved} {r.saving ? "saving" : "calm"}</i> }}</p>
  <button onClick={() => { rows.forEach(r => save(r.id)) }}>go</button>
}
```

```rx
-- accept
-- advice: STARTED_TOGETHER
export default component App() {
  source rows := [{ id: 0, saving: false, saved: "-" }, { id: 1, saving: false, saved: "-" }]
  action save(id: number) { let i = rows.findIndex(r => r.id == id); guess rows[i].saving := true; try { let r = await fetch(`row${id}`); rows[i].saved := r } catch (e) { rows[i].saved := e.message } }
  <p>{for r in rows { <i>{r.saved} {r.saving ? "saving" : "calm"}</i> }}</p>
  <button onClick={() => { for (const r of rows) { let id = r.id; save(id) } }}>go</button>
}
```

```rx
-- accept
-- advice: STARTED_TOGETHER
export default component App() {
  source busy: Record<string, boolean> := {}
  source seen: Record<string, string> := {}
  action load(k: string) { guess busy[k] := true; try { let r = await fetch(k); seen[k] := r } catch (e) { seen[k] := e.message } }
  <p>{seen.a ?? "-"} {busy.a ? "busy" : "calm"} / {seen.b ?? "-"} {busy.b ? "busy" : "calm"}</p>
  <button onClick={() => { load("a"); load("b") }}>go</button>
}
```

```rx
-- accept
-- advice: STARTED_TOGETHER
export default component App() {
  source f := { a: "-", b: "-", askingA: false, askingB: false }
  action askA() { guess f.askingA := true; try { let r = await fetch("a"); f.a := r } catch (e) { f.a := e.message } }
  action askB() { guess f.askingB := true; try { let r = await fetch("b"); f.b := r } catch (e) { f.b := e.message } }
  <p>{f.a} {f.askingA ? "asking" : ""} {f.b} {f.askingB ? "asking" : ""}</p>
  <button onClick={() => { askA(); askB() }}>go</button>
}
```

Quiet where the row may be the same one, and where each start has its own
instant.

```rx
-- accept
-- advice: none
export default component App() {
  source rows := [{ id: 0, saving: false, saved: "-" }, { id: 1, saving: false, saved: "-" }]
  action save(i: number) { guess rows[i].saving := true; try { let r = await fetch(`row${i}`); rows[i].saved := r } catch (e) { rows[i].saved := e.message } }
  source at := 0
  <p>{for r in rows { <i>{r.saved} {r.saving ? "saving" : "calm"}</i> }}</p>
  <button onClick={() => { for (const r of rows) { save(at) } }}>go</button>
}
```

```rx
-- accept
-- advice: none
export default component App() {
  source rows := [{ id: 0, saving: false, saved: "-" }, { id: 1, saving: false, saved: "-" }]
  action save(i: number) { guess rows[i].saving := true; try { let r = await fetch(`row${i}`); rows[i].saved := r } catch (e) { rows[i].saved := e.message } }
  source at := 0
  <p>{for r in rows { <i>{r.saved} {r.saving ? "saving" : "calm"}</i> }}</p>
  <button onClick={() => { save(at); save(1) }}>go</button>
}
```

```rx
-- accept
-- advice: none
export default component App() {
  source busy: Record<string, boolean> := {}
  source seen: Record<string, string> := {}
  action load(k: string) { guess busy[k] := true; try { let r = await fetch(k); seen[k] := r } catch (e) { seen[k] := e.message } }
  <p>{seen.a ?? "-"} {busy.a ? "busy" : "calm"} / {seen.b ?? "-"} {busy.b ? "busy" : "calm"}</p>
  <button onClick={() => { load("a"); load("a") }}>go</button>
}
```

```rx
-- accept
-- advice: none
export default component App() {
  source rows := [{ id: 0, saving: false, saved: "-" }, { id: 1, saving: false, saved: "-" }]
  action save(i: number) { guess rows[i].saving := true; try { let r = await fetch(`row${i}`); rows[i].saved := r } catch (e) { rows[i].saved := e.message } }
  <p>{for r in rows { <i>{r.saved} {r.saving ? "saving" : "calm"}</i> }}</p>
  <button onClick={() => { for (const r of rows) { let id = r.id; onFlush(() => { save(id) }) } }}>go</button>
}
```

```rx
-- accept: a copy of a list of one item is one item too, so its closure runs once
export default component App() {
  source rows := ["a"]
  action keep(k: string) { ["x"].map(p => p + k).forEach(p => { rows := [...rows, p] }) }
  <button onClick={() => { keep("b") }}>{rows.length}</button>
}
```

```rx
-- reject: STALE_OWN_READ
-- of two items, the second turn reads what the first replaced
export default component App() {
  source rows := ["a"]
  action keep(k: string) { ["x", "y"].map(p => p + k).forEach(p => { rows := [...rows, p] }) }
  <button onClick={() => { keep("b") }}>{rows.length}</button>
}
```
