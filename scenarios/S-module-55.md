# S-module-55 — a `ref` parameter is given the record, not Solid's accessor of it: REF_GIVEN_ACCESSOR

Rules exercised: RG-6b, MO-10b. A row whose parameter is `ref` (TanStack's `useQuery(ref options: …)`) is given what is
written there as an accessor: `.rx` makes the accessor, and the library reads the options again whenever it calls it.
Solid's own spelling, `useQuery(() => ({ … }))`, wrote the accessor as well, so the library was handed an accessor of an
accessor: both checkers accepted it, and TanStack said `Missing queryFn: 'undefined'` in both builds (re-check 14's F3;
rx-tsc said TS2769 alone). It is refused now, the record printed. A closure is still given as it is where the row's
type is a function's (`ref pick: () => T`), and anywhere the parameter is not `ref`.

## Modules

```rx
-- module: ./api.d.rx
export fn useThing(ref options: { key: string[]; size: number }): { n: number } instantiates
export fn usePick(ref pick: () => { key: string }): { n: number } instantiates
export fn useOnce(options: () => { key: string }): { n: number } instantiates
```

## Program

```rx
import { useThing, usePick, useOnce } from "./api"
export default component App() {
  source size := 2
  thing = useThing({ key: ["a"], size: size })
  picked = usePick(() => ({ key: "b" }))
  once = useOnce(() => ({ key: "c" }))
  <p>{thing.n} {picked.n} {once.n}</p>
}
```

## Rejected variants

```rx
-- reject: REF_GIVEN_ACCESSOR
import { useThing } from "./api"
export default component App() {
  source size := 2
  thing = useThing(() => ({ key: ["a"], size: size }))
  <p>{thing.n}</p>
}
```
