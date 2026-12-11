# S-module-33 — A child can operate on a table without rendering its cells

Rules: MO-3, MO-9, MO-11l, R-io-3.

## Modules

```rx
-- module: ./table.d.rx
export pure fn opaqueTable(ref options: { cell: Component }): { count: () => any; state: () => { page: number }; first: () => void } renders
export pure fn createTable(ref options: { cell: Component }): { count: () => number; state: () => { page: number }; first: () => void; cell: any } renders
```

```rx
-- module: ./helpers.rx
export fn pages(input: any) { input.count() }
export fn expose(input: any) { { count: input.count(), table: input } }
```

```rx
-- module: ./pager.rx
import { pages } from "./helpers.rx"
fn readPages(t: any) { pages(t) }
export component Pager(props: { table: any }) {
  t = props.table
  <button disabled={t.state().page == 0} onClick={() => { t.first() }}>{readPages(t)}</button>
}
```

```rx
-- module: ./layout.rx
import { Pager } from "./pager.rx"
export component Layout(props: { data: any }) {
  <Pager table={props.data} />
}
```

```rx
-- module: ./legacy.d.rx
export component Legacy(props: { table })
```

## Program

```rx
import { createTable } from "./table.js"
import { Layout } from "./layout.rx"
component Cell() { <b>cell</b> }
component Wrapper(props: { table: any }) {
  alias = props.table
  <Layout data={alias} />
}
export default component App() {
  table = createTable({ cell: Cell })
  <Wrapper table={table} />
}
```

## Rejected variants

One safe use cannot hide another that keeps the table, including through
an alias or a forwarded prop.

```rx
-- reject: RENDERS_ESCAPES
import { createTable } from "./table.js"
import { Layout } from "./layout.rx"
component Cell() { <b>cell</b> }
source saved := []
component Leak(props: { data: any }) {
  t = props.data
  <Layout data={t} />
  <button onClick={() => { saved := [t] }}>save</button>
}
export default component App() {
  table = createTable({ cell: Cell })
  <Leak data={table} />
}
```

```rx
-- reject: RENDERS_ESCAPES
import { createTable } from "./table.js"
component Cell() { <b>cell</b> }
component Grid(props: { table: any }) {
  <p>{props.table.count()} {props.table.cell}</p>
}
export default component App() {
  table = createTable({ cell: Cell })
  <Grid table={table} />
}
```

```rx
-- reject: RENDERS_ESCAPES
import { createTable } from "./table.js"
component Cell() { <b>cell</b> }
component Grid(props: { table: any }) {
  source field := "count"
  <p>{props.table.count()} {props.table[field]()}</p>
}
export default component App() {
  table = createTable({ cell: Cell })
  <Grid table={table} />
}
```

```rx
-- reject: RENDERS_ESCAPES
import { createTable } from "./table.js"
component Cell() { <b>cell</b> }
component Grid(props: { table: any }) {
  <button onClick={props.table.first()}>first</button>
}
export default component App() {
  table = createTable({ cell: Cell })
  <Grid table={table} />
}
```

```rx
-- reject: RENDERS_ESCAPES
import { createTable } from "./table.js"
component Cell() { <b>cell</b> }
component Grid(props: { table: any }) {
  <p>{props.table.first()}</p>
}
export default component App() {
  table = createTable({ cell: Cell })
  <Grid table={table} />
}
```

The same pager needs proof from each producer. A missing operation summary
on an older consumer also gives no permission.

```rx
-- reject: RENDERS_ESCAPES
import { opaqueTable } from "./table.js"
import { Layout } from "./layout.rx"
component Cell() { <b>cell</b> }
export default component App() {
  table = opaqueTable({ cell: Cell })
  <Layout data={table} />
}
```

```rx
-- reject: RENDERS_ESCAPES
import { createTable } from "./table.js"
import { Legacy } from "./legacy.rx"
component Cell() { <b>cell</b> }
export default component App() {
  table = createTable({ cell: Cell })
  <Legacy table={table} />
}
```

A helper that also returns the whole argument cannot justify a borrow.

```rx
-- reject: RENDERS_ESCAPES
import { createTable } from "./table.js"
import { expose } from "./helpers.rx"
component Cell() { <b>cell</b> }
component Grid(props: { table: any }) {
  <p>{props.table.count()} {expose(props.table).count}</p>
}
export default component App() {
  table = createTable({ cell: Cell })
  <Grid table={table} />
}
```
