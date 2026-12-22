# S-module-82 — a draft typed for one entity, sent as another's, across modules

Rules: RG-2e, MO-3.

An editor keeps what the user types while the props it was given move on. If
the application that replaces the entity has no key, what was typed for one is
sent as the other's. The editor is often in another file, and often inside a
page that only hands the id on. Its signature says what it keeps (`drafts`),
so the application is advised wherever it is.

## Modules

```rx
-- module: ./editor.rx
export component Editor(props: { id: string }) {
  source draft := ""
  source sent := ""
  action send() { sent := `${props.id}: ${draft}` }
  <div><input value={draft} onInput={e => { draft := e.currentTarget.value }} /><button onClick={send}>send</button><p>{sent}</p></div>
}
export component Page(props: { note: { id: string } }) {
  <div><h1>{props.note.id}</h1><Editor id={props.note.id} /></div>
}
```

## Program

```rx
import { Editor, Page } from "./editor.rx"
export default component App() {
  source id := "a"
  <div><button onClick={() => { id := "b" }}>next</button><Editor key={id} id={id} /></div>
}
```

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0       | mount  | `nextsend` |
| 1       | handler `id := "b"` | `nextsend` |

## Accepted variants and advice

```rx
-- accept
-- advice: DRAFT_IDENTITY
-- no key: what was typed for a goes as b's
import { Editor } from "./editor.rx"
export default component App() {
  source id := "a"
  <div><button onClick={() => { id := "b" }}>next</button><Editor id={id} /></div>
}
```

```rx
-- accept
-- advice: DRAFT_IDENTITY
-- the editor is in the page applied, which hands the id on
import { Page } from "./editor.rx"
export default component App() {
  source note := { id: "a" }
  <div><button onClick={() => { note := { id: "b" } }}>next</button><Page note={note} /></div>
}
```

```rx
-- accept
-- advice: none
-- the page is keyed, or its entity never changes
import { Editor, Page } from "./editor.rx"
export default component App() {
  source note := { id: "a" }
  <div><button onClick={() => { note := { id: "b" } }}>next</button><Page key={note.id} note={note} /><Editor id="c" /></div>
}
```
