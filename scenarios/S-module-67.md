# S-module-67 — a context read only when an optional argument is left out

Rules: MO-12e, MO-12b, RG-7b, MO-3.

## Modules

```json
-- module: ./node_modules/@q/query/package.json
{ "name": "@q/query", "types": "./dist/index.d.ts", "exports": { ".": { "default": "./dist/index.js" } } }
```

```rx
-- module: ./node_modules/@q/query/dist/index.d.rx
// as a data library declares its hooks: each takes an optional client, and reads the provider's only without one
export context client
export component ClientProvider(props: { client: any; children?: View }) provides(client)
export pure fn makeClient(): any
export pure fn useClient(queryClient?: any): any uses(client unless queryClient)
export pure fn useData(key: string, queryClient?: any): any uses(client unless queryClient)
// as a router declares a hook whose options may carry the instance: the context is read only without `opts.client`
export pure fn useState(ref opts?: { client?: any; select?: (state: any) => any }): any uses(client unless opts.client)
// a library call that may answer nothing
export pure fn maybeClient(): { id: string } | undefined
```

```rx
-- module: ./hooks.rx
import { useData, useClient, useState } from "@q/query"
// an .rx hook that passes its own optional client on: it needs the context only when its caller passes none
export fn useItems(key: string, queryClient?: any) {
  d = useData(key, queryClient)
  d
}
// .rx hooks that pass their own options' client on, as a field or as the whole object: they need the context only
// when their caller's options carry none
export fn useStateOf(opts?: { client?: any }) {
  s = useState({ client: opts?.client })
  s
}
export fn useStateAll(opts: { client?: any; select?: (state: any) => any }) {
  s = useState(opts)
  s
}
// an .rx hook that always passes one: it never reads the context
export fn useMine(key: string) {
  own = useClient(1)
  d = useData(key, own)
  d
}
```

```rx
-- module: ./barrel.rx
export { useItems as useStock } from "./hooks.rx"
export { useStateOf as useStateVia } from "./hooks.rx"
```

```rx
-- module: ./bad.d.rx
export context c
export pure fn f(x?: any): any uses(c unless y)
```

```rx
-- module: ./bad2.d.rx
export context c
export pure fn g(o: any): any uses(c unless p.client)
```

`uses(client unless queryClient)` says a call reads `client` only when it
leaves `queryClient` out (MO-12e). A call that passes a value is no read of
the context; one that passes nothing, `undefined`, `null`, an optional
chain, a conditional that may answer either, or a props field (which the
component's caller may leave out) is a read, checked by RG-7b. An `.rx` fn
that passes its own optional parameter on carries the same condition in its
signature (`useItems`: `uses(…#client unless queryClient)`), so its callers
are checked the same way, across modules and re-exports.

## Program

```rx
import { makeClient, useData, useClient, useState, ClientProvider } from "@q/query"
import { useItems, useMine, useStateOf, useStateAll } from "./hooks.rx"
import { useStock, useStateVia } from "./barrel.rx"

type Client = { id: string }

component Supplied() {
  c = makeClient()
  a = useData("a", c)
  b = useItems("b", c)
  m = useMine("m")
  e = useStock("e", c)
  s1 = useState({ client: c })
  s2 = useStateOf({ client: c })
  s3 = useStateVia({ client: c })
  s4 = useStateAll({ select: (x) => x, client: c })
  base = { select: (x) => x }
  s5 = useState({ ...base, client: c })
  opts = { client: c }
  s6 = useState(opts)
  <p>{a}{b}{m}{e}{s1}{s2}{s3}{s4}{s5}{s6}</p>
}
// a props field the component's type requires, and types as never nothing
component Typed(props: { client: Client; nested: { client: Client } }) {
  s = useState({ client: props.client })
  t = useState(props.nested)
  <p>{s}{t}</p>
}
component Provided() {
  a = useData("a")
  b = useItems("b")
  e = useStock("e")
  k = useClient()
  s = useState()
  t = useStateOf({})
  <p>{a}{b}{e}{k}{s}{t}</p>
}

export default component App() {
  <Supplied />
  <Typed client={{ id: "a" }} nested={{ client: { id: "b" } }} />
  <ClientProvider client={1}><Provided /></ClientProvider>
}
```

Accepted. `Supplied` passes a client to every hook and renders outside any
provider; `Provided` passes none and renders under `<ClientProvider>`.
`useState`'s condition names a field of its options (`unless opts.client`):
a record literal that writes the field last, an equation naming one, and a
props field the component's type requires (`client: Client`, a path of
required fields too) give it. The `.rx` hooks that pass their own options'
field, or their whole options, on carry `uses(…#client unless opts.client)`.

## Rejected variants

```rx
-- reject: CONTEXT_NOT_FOUND
import { useData } from "@q/query"
export default component App() {
  a = useData("a")
  <p>{a}</p>
}
```

No client and no provider: the library would throw at run time.

```rx
-- reject: CONTEXT_NOT_FOUND
import { useItems } from "./hooks.rx"
export default component App() {
  b = useItems("b")
  <p>{b}</p>
}
```

The condition crosses modules through `useItems`'s signature.

```rx
-- reject: CONTEXT_NOT_FOUND
import { useStock } from "./barrel.rx"
export default component App() {
  e = useStock("e")
  <p>{e}</p>
}
```

And through a re-export.

```rx
-- reject: CONTEXT_NOT_FOUND
import { useData } from "@q/query"
export default component App() {
  a = useData("a", undefined)
  <p>{a}</p>
}
```

`undefined` is no client.

```rx
-- reject: CONTEXT_NOT_FOUND
import { useData } from "@q/query"
component Page(props: { client?: any }) {
  a = useData("a", props.client)
  <p>{a}</p>
}
export default component App() {
  <Page client={1} />
}
```

A props field may be left out by the component's caller.

```rx
-- reject: CONTEXT_NOT_FOUND
import { makeClient, useData } from "@q/query"
export default component App() {
  c = makeClient()
  a = useData("a", c ? c : undefined)
  <p>{a}</p>
}
```

A conditional that may answer `undefined` passes nothing on that path.

```rx
-- reject: PARSE
import { f } from "./bad.js"
export default component App() {
  x = f()
  <p>{x}</p>
}
```

`unless` names one of the fn's optional parameters.

An equation naming an absent client cannot discharge the requirement, even
through a second alias or an imported wrapper. A definite value still can.

```rx
-- reject: CONTEXT_NOT_FOUND
import { useStock } from "./barrel.rx"
export default component App() {
  missing = undefined
  alias = missing
  items = useStock("a", alias)
  <p>{items}</p>
}
```

```rx
-- reject: CONTEXT_NOT_FOUND
import { useClient } from "@q/query"
export default component App() {
  missing = null
  client = useClient(missing)
  <p>{client}</p>
}
```

```rx
-- accept
import { makeClient, useClient } from "@q/query"
export default component App() {
  c = makeClient()
  alias = c
  client = useClient(alias)
  <p>{client}</p>
}
```

### Field conditions (`unless opts.client`)

Each of these renders outside any provider.

```rx
-- reject: CONTEXT_NOT_FOUND
import { useState } from "@q/query"
export default component App() {
  s = useState({ select: (x) => x })
  <p>{s}</p>
}
```

Options without the field give no client.

```rx
-- reject: CONTEXT_NOT_FOUND
import { useState } from "@q/query"
export default component App() {
  s = useState({ client: undefined })
  <p>{s}</p>
}
```

```rx
-- reject: CONTEXT_NOT_FOUND
import { useState } from "@q/query"
export default component App() {
  s = useState({ client: null })
  <p>{s}</p>
}
```

```rx
-- reject: CONTEXT_NOT_FOUND
import { makeClient, useState } from "@q/query"
export default component App() {
  c = makeClient()
  extra = makeClient()
  s = useState({ client: c, ...extra })
  <p>{s}</p>
}
```

A spread after the field may override it with nothing.

```rx
-- reject: CONTEXT_NOT_FOUND
import { useState } from "@q/query"
component Page(props: { client?: { id: string } }) {
  s = useState({ client: props.client })
  <p>{s}</p>
}
export default component App() {
  <Page client={{ id: "a" }} />
}
```

An optional prop may be left out by the component's caller.

```rx
-- reject: CONTEXT_NOT_FOUND
import { useState } from "@q/query"
component Page(props: { client: { id: string } | undefined }) {
  s = useState({ client: props.client })
  <p>{s}</p>
}
export default component App() {
  <Page client={{ id: "a" }} />
}
```

A required prop whose type admits `undefined` may be given nothing.

```rx
-- reject: CONTEXT_NOT_FOUND
import { useState } from "@q/query"
component Page(props: { client: any }) {
  s = useState({ client: props.client })
  <p>{s}</p>
}
export default component App() {
  <Page client={1} />
}
```

And so may one typed `any`: its caller can write `client={undefined}`.

```rx
-- reject: CONTEXT_NOT_FOUND
import { useState } from "@q/query"
component Page(props: { nested?: { client: { id: string } } }) {
  s = useState(props.nested)
  <p>{s}</p>
}
export default component App() {
  <Page />
}
```

A path is given only when every step of it is required.

```rx
-- reject: CONTEXT_NOT_FOUND
import { useState } from "@q/query"
export default component App() {
  missing = undefined
  opts = { client: missing }
  alias = opts
  s = useState(alias)
  <p>{s}</p>
}
```

An equation keeps its field's condition through aliases.

```rx
-- reject: CONTEXT_NOT_FOUND
import { makeClient, useState } from "@q/query"
export default component App() {
  c = makeClient()
  flag = true
  s = useState(flag ? { client: c } : {})
  <p>{s}</p>
}
```

A conditional whose branch leaves the field out passes nothing on that path.

```rx
-- reject: CONTEXT_NOT_FOUND
import { useStateOf } from "./hooks.rx"
export default component App() {
  s = useStateOf({})
  <p>{s}</p>
}
```

The field condition crosses modules through an `.rx` hook's signature.

```rx
-- reject: CONTEXT_NOT_FOUND
import { useStateAll } from "./hooks.rx"
export default component App() {
  s = useStateAll({ select: (x) => x })
  <p>{s}</p>
}
```

```rx
-- reject: CONTEXT_NOT_FOUND
import { useStateVia } from "./barrel.rx"
export default component App() {
  s = useStateVia()
  <p>{s}</p>
}
```

And through a re-export.

```rx
-- reject: CONTEXT_NOT_FOUND
import { maybeClient, useClient } from "@q/query"
export default component App() {
  k = useClient(maybeClient())
  <p>{k}</p>
}
```

A declared result that may be nothing (`{ id: string } | undefined`) gives
no client, at a parameter or a field.

```rx
-- reject: CONTEXT_NOT_FOUND
import { maybeClient, useState } from "@q/query"
export default component App() {
  m = maybeClient()
  s = useState({ client: m })
  <p>{s}</p>
}
```

```rx
-- reject: PARSE
import { g } from "./bad2.js"
export default component App() {
  x = g(1)
  <p>{x}</p>
}
```

`unless` names a field of one of the fn's parameters.

Literal indexes follow the same path as named fields. A computed key cannot prove a client is present.

```rx
-- reject: CONTEXT_NOT_FOUND
import { useState } from "@q/query"
component Page(props: { client?: { id: string } }) {
  s = useState({ client: props["client"] })
  <p>{s}</p>
}
export default component App() {
  <Page  />
}
```

```rx
-- accept
import { useState } from "@q/query"
component Page(props: { client: { id: string } }) {
  s = useState({ client: props["client"] })
  <p>{s}</p>
}
export default component App() {
  <Page client={{ id: "a" }} />
}
```

```rx
-- reject: CONTEXT_NOT_FOUND
import { useState } from "@q/query"
component Page(props: { client: { id: string } }) {
  key = "client"
  s = useState({ client: props[key] })
  <p>{s}</p>
}
export default component App() {
  <Page client={{ id: "a" }} />
}
```

```rx
-- reject: CONTEXT_NOT_FOUND
import { useState } from "@q/query"
component Page(props: { nested: { client?: { id: string } } }) {
  s = useState({ client: props["nested"]["client"] })
  <p>{s}</p>
}
export default component App() {
  <Page nested={{}} />
}
```

```rx
-- reject: CONTEXT_NOT_FOUND
import { useState } from "@q/query"
export default component App() {
  bag = { client: undefined }
  s = useState({ client: bag["client"] })
  <p>{s}</p>
}
```

Defaulting an options object does not supply its missing fields. Both
possible objects must carry the client. Aliasing a factory also retains
its declared nullable result.

```rx
-- reject: CONTEXT_NOT_FOUND
import { useState } from "@q/query"
component Page(props: { options?: { client?: { id: string } } }) {
  opts = props.options ?? {}
  s = useState({ client: opts["client"] })
  <p>{s}</p>
}
export default component App() { <Page /> }
```

```rx
-- reject: CONTEXT_NOT_FOUND
import { useState, makeClient } from "@q/query"
component Page(props: { options?: { client?: { id: string } } }) {
  opts = props.options || { client: makeClient() }
  s = useState({ client: opts.client })
  <p>{s}</p>
}
export default component App() { <Page options={{}} /> }
```

```rx
-- reject: CONTEXT_NOT_FOUND
import { useClient, maybeClient } from "@q/query"
export default component App() {
  getClient = maybeClient
  load = getClient
  k = useClient(load())
  <p>{k}</p>
}
```

```rx
-- accept
import { useState, makeClient } from "@q/query"
export default component App() {
  getClient = makeClient
  a = { client: getClient() }
  b = a ?? { client: makeClient() }
  s = useState({ client: b.client })
  <p>{s}</p>
}
```
