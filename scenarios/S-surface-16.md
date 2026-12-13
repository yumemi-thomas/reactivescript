# S-surface-16 — an empty fragment renders nothing

Rules exercised: 07 §4, DV-13. Credit: solidjs/reactivescript#98 (675cd04b) found that the crate wrote an empty
fragment as the text `null`; the reference writes `<></>`.

## Program

```rx
component Empty() {
  <></>
}

export default component App() {
  source on := false
  <>start<Empty/>middle</>
  <p>end<></>{if on { <></> } else { <b>off</b> }}</p>
}
```

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `startmiddleendoff` |
| 1 | handler `on := true` | `startmiddleend` |
