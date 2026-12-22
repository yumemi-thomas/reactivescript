# S-action-25 — an edit form takes its id before its `try`

Rules: R-f-6 (what a click reads), R-8, SC-2e. A form's `save` takes what it
needs of the task, then waits. The task can fail, and reading it then throws.
No click can find it so: `key={task.id}` reads the task around the form, and
when the task fails the `errored` region shows its fallback in the form's
place.

## Program

```rx
type Task = { id: number; title: string }
component Editor(props: { task: Task }) {
  source draft := peek(props.task.title)
  source failure := ""
  action save() {
    const id = props.task.id
    try { await fetch("save:" + id + draft) } catch (e) { failure := e.message }
  }
  <button onClick={save}>save {draft}</button>
  <i>{failure}</i>
}
export default component App() {
  source saved := "-"
  task = await fetch("task")
  action keep() {
    const id = task.id
    try { await fetch("keep:" + id); saved := "kept" + id } catch (e) { saved := e.message }
  }
  {errored fallback(e) { <p>failed</p> } {
    {loading fallback { <p>loading</p> } {
      <Editor key={task.id} task={task} />
      <button onClick={keep}>keep {task.title}</button>
    }}
  }}
  <p>{saved}</p>
}
```

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `loading-` |
| 1 | resolve "task" {"id":7,"title":"a"} | `save akeep a-` |
| 2 | handler `keep()` | `save akeep a-` |
| 3 | resolve "keep:7" 0 | `save akeep akept7` |
| 4 | handler `refresh task` | `save akeep akept7` |
| 5 | reject "task" "down" | `failedkept7` |

## Accepted and rejected variants

The form shows the task itself: nothing is needed at the application.

```rx
-- accept
component Editor(props: { task: { id: number; title: string } }) {
  source failure := ""
  action save() { const id = props.task.id; try { await fetch("save:" + id) } catch (e) { failure := e.message } }
  <h1>{props.task.title}</h1>
  <button onClick={() => { save() }}>save</button><i>{failure}</i>
}
export default component App() {
  task = await fetch("task")
  {errored fallback(e) { <p>failed</p> } { <Editor task={task} /> }}
}
```

Nothing shows it: a task that fails leaves the form up, and the click throws.

```rx
-- reject: UNCAUGHT_ACTION_FAILURE
component Editor(props: { task: { id: number; title: string } }) {
  source failure := ""
  action save() { const id = props.task.id; try { await fetch("save:" + id) } catch (e) { failure := e.message } }
  <button onClick={() => { save() }}>save</button><i>{failure}</i>
}
export default component App() {
  task = await fetch("task")
  {errored fallback(e) { <p>failed</p> } { <Editor task={task} /> }}
}
```

Read after an `await`, the task may have failed since the click.

```rx
-- reject: UNCAUGHT_ACTION_FAILURE
export default component App() {
  source saved := "-"
  task = await fetch("task")
  action keep() { try { await fetch("first") } catch (e) { return }; saved := task.title }
  {errored fallback(e) { <p>failed</p> } { <button onClick={keep}>keep {task.title}</button> }}
  <p>{saved}</p>
}
```

An effect starts it too, whether the button is there or not.

```rx
-- reject: UNCAUGHT_ACTION_FAILURE
export default component App() {
  source saved := "-"
  source n := 0
  task = await fetch("task")
  action keep() { const id = task.id; try { await fetch("keep:" + id) } catch (e) { saved := e.message } }
  effect (n) { keep() }
  {errored fallback(e) { <p>failed</p> } { <button onClick={keep}>keep {task.title}</button> }}
  <p>{saved}</p>
}
```
