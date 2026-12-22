# S-module-75 — controlled props, list aliases and shared JS values, as the review found them

Rules: MO-11t, R-f-6, W-1a, EF-5b, E-5a.

The misuse benchmark's independent review (2026-12-14) found five ways
around checks the benchmark had just added. Each is closed here, with the
legitimate form beside it.

- MO-11t: a prop is what the application's last write gives it. An
  attribute given `undefined` gives nothing (`onChange={undefined}` is no
  change handler), and a spread after it may give it again: a record
  literal's own field is read, any other spread may hold anything (so a
  refusal that needs the prop absent is not made). A spread no longer
  turns the check off.
- MO-11t: a default prop fed by a wrapper's own prop changes when the
  wrapper's caller changes it. Refused as a kept peek of a prop is (E-5a);
  checked as the whole program, only an application that passes a value
  that changes refuses.
- R-f-6: a declared rejection reached through a list literal
  (`let xs = [save]; xs[0](…)`) is followed to the item.
- W-1a: an imported JS value reached through `?:`, `||`, `??` or `&&`, or
  through a local bound to one, is the module's value.
- EF-5b: a name whose declared type is not a function's is not one to call.

## Modules

```rx
-- module: ./kit.d.rx
export component Switch(props: { checked?: boolean; defaultChecked?: boolean; onChange?: handler (v: boolean) => void; label?: string }) controls(checked by onChange default defaultChecked)
```

```rx
-- module: ./api.d.rx
export error Refused
export fn save(name: string): Promise<void> rejects(Refused)
export const roles: string[]
```

## Program

```rx
import { Switch } from "./kit.js"
export default component App() {
  source lit := false
  <div><Switch checked={lit} onChange={v => { lit := v }} /></div>
}
```

## Rejected variants

```rx
-- reject: CONTROLLED_WITHOUT_CHANGE
import { Switch } from "./kit.js"
export default component App() {
  source lit := false
  <div><Switch checked={lit} onChange={undefined} /><button onClick={() => { lit := true }}>x</button></div>
}
```

```rx
-- reject: CONTROLLED_WITHOUT_CHANGE
import { Switch } from "./kit.js"
export default component App() {
  source lit := false
  <div><Switch onChange={v => { lit := v }} {...{ onChange: undefined }} checked={lit} /></div>
}
```

The spread comes after the handler and gives `onChange` again, as
`undefined`: the last write wins.

```rx
-- reject: CONTROLLED_WITHOUT_CHANGE
import { Switch } from "./kit.js"
export default component App() {
  source lit := false
  <div><Switch {...{ checked: lit }} /><button onClick={() => { lit := true }}>x</button></div>
}
```

```rx
-- reject: DEFAULT_PROP_CHANGES
import { Switch } from "./kit.js"
component W(props: { lit: boolean }) { <Switch defaultChecked={props.lit} /> }
export default component App() {
  source lit := false
  <div><W lit={lit} /><button onClick={() => { lit := true }}>x</button></div>
}
```

```rx
-- reject: DEFAULT_PROP_CHANGES
-- whole-program
import { Switch } from "./kit.js"
component W(props: { lit: boolean }) { <Switch defaultChecked={props.lit} /> }
export default component App() {
  source lit := false
  <div><W lit={lit} /><button onClick={() => { lit := true }}>x</button></div>
}
```

```rx
-- reject: REJECTION_DROPPED
import { save } from "./api.js"
export default component App() {
  <button onClick={() => { let xs = [save]
    xs[0]("a") }}>go</button>
}
```

```rx
-- reject: REJECTION_DROPPED
import { save } from "./api.js"
export default component App() {
  <button onClick={() => { let xs = [() => 1, save]
    let g = xs[1]
    g("a") }}>go</button>
}
```

```rx
-- reject: MUTATION_IN_PLACE
import { roles } from "./api.js"
export default component App() {
  source all := true
  <p>{(all ? roles : roles).reverse().join(",")}</p>
}
```

```rx
-- reject: MUTATION_IN_PLACE
import { roles } from "./api.js"
export default component App() {
  rs = roles
  <p>{rs.reverse().join(",")}</p>
}
```

## Rejected variants: the legitimate forms beside them (accepted)

```rx
-- accept
-- advice: none
import { Switch } from "./kit.js"
export default component App() {
  source lit := false
  <div><Switch {...{ onChange: undefined }} onChange={v => { lit := v }} checked={lit} /></div>
}
```

The handler comes after the spread: it is what the component is given.

```rx
-- accept
-- advice: none
import { Switch } from "./kit.js"
component W(props) { <Switch {...props} checked={props.lit} /> }
export default component App() {
  source lit := false
  <W lit={lit} onChange={v => { lit := v }} />
}
```

`{...props}` may hold `onChange` (it does): nothing proves it absent.

```rx
-- accept: whole-program
-- advice: none
import { Switch } from "./kit.js"
component W(props: { lit: boolean }) { <Switch defaultChecked={props.lit} /> }
export default component App() {
  <W lit={true} />
}
```

A list holds no function that can reject (R-f-6a), whichever item is called.

```rx
-- reject: REJECTING_FUNCTION_VALUE
-- advice: none
import { save } from "./api.js"
export default component App() {
  <button onClick={() => { let xs = [() => 1, save]
    xs[0]() }}>go</button>
}
```

```rx
-- accept
-- advice: none
export default component App() {
  <button onClick={() => { let xs = [() => 1, () => 2]
    xs[0]() }}>go</button>
}
```

```rx
-- accept
-- advice: none
import { roles } from "./api.js"
export default component App() {
  source all := true
  <p>{(all ? roles : roles).toReversed().join(",")}</p>
}
```

```rx
-- accept
-- advice: none
import { roles } from "./api.js"
export default component App() {
  source n := 0
  <button onClick={() => { n := roles.length }}>go{n}</button>
}
```
