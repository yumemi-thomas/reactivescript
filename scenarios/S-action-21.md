# S-action-21 — two actions that guess or write one value are one change

Rules: H-2, D-8, AC-1n. The second is a second proposal for a value that is
held, so an instant of its own does not separate them. The advice has nothing
to offer here and is quiet.

## Program

```rx
export default component App() {
  source busy := 0
  source seen := ""
  action save(k: string) { guess busy := n => n + 1; try { let r = await fetch(k); seen := s => s + r } catch (e) { seen := s => s + e.message } }
  <p>{seen}:{busy}</p>
}
```

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `:0` |
| 1 | handler `onFlush(() => { save("a") }); onFlush(() => { save("b") })` | `:0` |
| 2 | (flush) | `:1` |
| 3 | (flush) | `:2` |
| 4 | resolve "a" "A" | `:2` |
| 5 | resolve "b" "B" | `AB:0` |

## Variant: written plainly

```rx
export default component App() {
  source busy := 0
  source seen := ""
  action save(k: string) { busy := n => n + 1; try { let r = await fetch(k); seen := s => s + r } catch (e) { seen := s => s + e.message } }
  <p>{seen}:{busy}</p>
}
```

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `:0` |
| 1 | handler `onFlush(() => { save("a") }); onFlush(() => { save("b") })` | `:0` |
| 2 | resolve "a" "A" | `:0` |
| 3 | resolve "b" "B" | `AB:2` |

## Accepted variants and advice

```rx
-- accept
-- advice: none
export default component App() {
  source busy := 0
  source seen := ""
  action save(k: string) { guess busy := n => n + 1; try { let r = await fetch(k); seen := s => s + r } catch (e) { seen := s => s + e.message } }
  <p>{seen}:{busy}</p>
  <button onClick={() => { save("a"); save("b") }}>go</button>
}
```

```rx
-- accept
-- advice: none
export default component App() {
  source busy := 0
  source seen := ""
  action save(k: string) { guess busy := n => n + 1; try { let r = await fetch(k); seen := s => s + r } catch (e) { seen := s => s + e.message } }
  <p>{seen}:{busy}</p>
  <button onClick={() => { for (const k of ["a", "b"]) { save(k) } }}>go</button>
}
```
