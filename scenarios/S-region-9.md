# S-region-9 — self-closing applications leave optional children absent

Rules RG-4b, RG-4c. Native and host callers get the same default separator.
Plain missing data keeps the language's ordinary formatting.

## Program

```rx
component Separator(props: { children?: View }) {
  <i>{props.children ?? "/"}</i>
}
component Pass({ children }: { children?: View }) { <span>{children}</span> }
component Forward(props: { children?: View }) { <Separator {...props} /> }
export default component App() {
  <Separator />
  <Pass />
  <Forward />
  <Forward>next</Forward>
  <Pass>ok</Pass>
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `//nextok` |
