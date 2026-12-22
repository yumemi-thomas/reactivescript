# S-shared-pending — A saved quote and a shared readiness verdict

## Program

```rx
component Saved(props: { saved: number; live: number | null; reviewing: boolean }) {
  <p>{props.saved} {props.live === null ? "-" : props.live - props.saved} {props.reviewing ? "checking" : "idle"}</p>{" "}
}

export default component App() {
  source service: string := "economy"
  source saved := 0
  source review := false
  price = (await fetch(service) catch (e) => -1)
  waiting = pending? price
  shown = latest price
  ready = !waiting && shown !== -1
  answer = review ? (await fetch("review") catch (e) => -1) : null
  checking = pending? answer
  loading fallback { <p>loading</p> } {
    <p>{waiting ? "waiting" : shown} {ready ? "pin" : "off"}</p>{" "}
    <Saved saved={saved} live={ready ? shown : null} reviewing={checking} />
  }
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `loading` |
| 1 | resolve "economy" 60 | `60 pin 0 60 idle` |
| 2 | handler `saved := price` | `60 pin 60 0 idle` |
| 3 | handler `service := "rush"` | `waiting off 60 - idle` |
| 4 | resolve "rush" 95 | `95 pin 60 35 idle` |
| 5 | handler `service := "economy:2"` | `waiting off 60 - idle` |
| 6 | handler `if (ready) { saved := price }` | `waiting off 60 - idle` |
| 7 | resolve "economy:2" 75 | `75 pin 60 15 idle` |
| 8 | handler `review := true` | `75 pin 60 15 checking` |
| 9 | resolve "review" 80 | `75 pin 60 15 idle` |
