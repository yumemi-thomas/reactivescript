# S-action-5 — an action that hands its failure to its caller (`rejects`)

Rules: R-f-6, R-f-8, AC-7, DV-2. An action may declare `rejects(A | B)` after
its parameters: a failure of those classes leaves the body and rejects the
promise the call answers, instead of being `UNCAUGHT_ACTION_FAILURE`.
Awaiting the call then fails with those classes (an action that declares
nothing still fails with nothing), so the caller catches them or declares
them in turn. A call whose promise nobody awaits — a statement, or a
handler that answers it to the element — is `REJECTION_DROPPED`: the failure
would reach no one. Found porting TanStack Query's `mutate`, whose promise
rejects with the mutation's error (ports/tanstack-solid-query, G7).

## Modules

```rx
-- module: ./cart.rx
export error Declined(code: number) => `declined ${code}`
export action place(n: number) rejects(Declined) {
  try { let receipt = await fetch("checkout") } catch (e) { throw Declined(n) }
}
```

```rx
-- module: ./later.rx
import { place } from "./cart"
export later = place
```

```rx
-- module: ./again.rx
export { place as later } from "./cart"
```

```rx
-- module: ./picks.rx
import { place } from "./cart"
export action quiet() {}
export fn pick(ok: boolean) => ok ? place : quiet
```

```rx
-- module: ./barrel.rx
export { pick } from "./picks"
export { later } from "./later"
```

```json
-- module: ./node_modules/@demo/acts/package.json
{ "name": "@demo/acts", "exports": { ".": { "reactivescript": "./src/index.rx" } } }
```

```rx
-- module: ./node_modules/@demo/acts/src/index.rx
export action send(n: number) rejects(Error) { let r = await fetch(`send ${n}`) }
export action idle() {}
export fn choose(ok: boolean) => ok ? send : idle
export component Pay(props: { onPay: () => void }) { <button onClick={() => props.onPay()}>pay</button> }
```

```json
-- module: ./node_modules/@demo/pay/package.json
{ "name": "@demo/pay", "exports": { ".": { "reactivescript": "./src/index.rx" } } }
```

```rx
-- module: ./node_modules/@demo/pay/src/index.rx
export action send(n: number) rejects(Error) { let r = await fetch(`send ${n}`) }
export component Pay(props: { onPay: () => void }) { <button onClick={() => props.onPay()}>pay</button> }
```

```rx
-- module: ./ui.rx
export component Button(props: { click: () => void; label: string }) { <button onClick={props.click}>{props.label}</button> }
export component Relay(props: { go: () => void }) { <Button click={props.go} label="relay" /> }
export component Later(props: { go: () => void }) { <button onClick={() => { props.go() }}>later</button> }
```

The same modules, printed (MO-9) and installed as a compiled package: the
error identities in a printed value — an alias's `value(…)`, a factory's
result — are written relative to the signature, like those in its rows, so
they still name the package's `Declined` where it is installed.

```json
-- module: ./node_modules/@demo/moved/package.json
{ "name": "@demo/moved", "exports": { "./*": { "reactivescript": "./dist/*.d.rx", "browser": "./dist/browser/*.js", "node": "./dist/server/*.js", "default": "./dist/browser/*.js" } } }
```

```rx
-- module: ./node_modules/@demo/moved/dist/cart.d.rx
// cart.rx — signature (09-modules MO-3). Sources are read-only to importers (MO-2). rx-signature=16
export error Declined(code)
origin ["Declined","./cart.rx#Declined",1]
export action place(n) rejects(./cart.rx#Declined) awaits
```

```rx
-- module: ./node_modules/@demo/moved/dist/later.d.rx
// later.rx — signature (09-modules MO-3). Sources are read-only to importers (MO-2). rx-signature=16
export later: io value({"effect":"action","awaits":true,"rejects":["./cart.rx#Declined"]})
```

```rx
-- module: ./node_modules/@demo/moved/dist/picks.d.rx
// picks.rx — signature (09-modules MO-3). Sources are read-only to importers (MO-2). rx-signature=16
export action quiet()
export pure fn pick(ok: boolean) rejects(Error) value({"effect":"action","awaits":true,"rejects":["./cart.rx#Declined"]})
```

```rx
-- module: ./node_modules/@demo/moved/dist/barrel.d.rx
// barrel.rx — signature (09-modules MO-3). Sources are read-only to importers (MO-2). rx-signature=16
export pure fn pick(ok: boolean) rejects(Error) value({"effect":"action","awaits":true,"rejects":["./cart.rx#Declined"]})
origin ["pick","./picks.rx#pick",3]
export later: io value({"effect":"action","awaits":true,"rejects":["./cart.rx#Declined"]})
origin ["later","./later.rx#later",2]
```

```rx
-- module: ./node_modules/@demo/moved/dist/ui.d.rx
// ui.rx — signature (09-modules MO-3). Sources are read-only to importers (MO-2). rx-signature=16
export component Button(props: { label }) shape(roots button) drops(["click"])
export component Relay(props: { go: unrendered }) shape(roots button) drops(["go"])
export component Later(props: {}) shape(roots button) drops(["go"])
```

The following empty target modules and contracts are fixtures for the signature loader.

```js
-- module: ./node_modules/@demo/moved/dist/browser/cart.js
export {};
// rx-entry browser 6cbb201293e06aa17a8f5fdccf14cc28e5b5429dc8a0b42f13ab947ada82c324
```

```js
-- module: ./node_modules/@demo/moved/dist/server/cart.js
export {};
// rx-entry server 6cbb201293e06aa17a8f5fdccf14cc28e5b5429dc8a0b42f13ab947ada82c324
```

```json
-- module: ./node_modules/@demo/moved/dist/cart.rx.json
{"abi":6,"rows":3,"signature":"6cbb201293e06aa17a8f5fdccf14cc28e5b5429dc8a0b42f13ab947ada82c324","trust":[],"browser":{"files":["cart.js"],"dependencies":{}},"server":{"files":["cart.js"],"dependencies":{}}}
```

```js
-- module: ./node_modules/@demo/moved/dist/browser/later.js
export {};
// rx-entry browser 9745fdee46d3f5630e0c302c9d406ca4658eee9ed9c8fc930c269dad4c1bc65c
```

```js
-- module: ./node_modules/@demo/moved/dist/server/later.js
export {};
// rx-entry server 9745fdee46d3f5630e0c302c9d406ca4658eee9ed9c8fc930c269dad4c1bc65c
```

```json
-- module: ./node_modules/@demo/moved/dist/later.rx.json
{"abi":6,"rows":3,"signature":"9745fdee46d3f5630e0c302c9d406ca4658eee9ed9c8fc930c269dad4c1bc65c","trust":[],"browser":{"files":["later.js"],"dependencies":{}},"server":{"files":["later.js"],"dependencies":{}}}
```

```js
-- module: ./node_modules/@demo/moved/dist/browser/picks.js
export {};
// rx-entry browser a9b10f2ed61e2db6c2a4df7f8d21e4cd81e6ad9083f5d4d81a9e378b1db7d083
```

```js
-- module: ./node_modules/@demo/moved/dist/server/picks.js
export {};
// rx-entry server a9b10f2ed61e2db6c2a4df7f8d21e4cd81e6ad9083f5d4d81a9e378b1db7d083
```

```json
-- module: ./node_modules/@demo/moved/dist/picks.rx.json
{"abi":6,"rows":3,"signature":"a9b10f2ed61e2db6c2a4df7f8d21e4cd81e6ad9083f5d4d81a9e378b1db7d083","trust":[],"browser":{"files":["picks.js"],"dependencies":{}},"server":{"files":["picks.js"],"dependencies":{}}}
```

```js
-- module: ./node_modules/@demo/moved/dist/browser/barrel.js
export {};
// rx-entry browser fcafe04f7a43a99f936f20406257d84b61febdba6e7532b195929e06bc9ff877
```

```js
-- module: ./node_modules/@demo/moved/dist/server/barrel.js
export {};
// rx-entry server fcafe04f7a43a99f936f20406257d84b61febdba6e7532b195929e06bc9ff877
```

```json
-- module: ./node_modules/@demo/moved/dist/barrel.rx.json
{"abi":6,"rows":3,"signature":"fcafe04f7a43a99f936f20406257d84b61febdba6e7532b195929e06bc9ff877","trust":[],"browser":{"files":["barrel.js"],"dependencies":{}},"server":{"files":["barrel.js"],"dependencies":{}}}
```

```js
-- module: ./node_modules/@demo/moved/dist/browser/ui.js
export {};
// rx-entry browser f668770ddd3b73796d416ca5a734ec90495df078448f7bfa3e19de15c0af2894
```

```js
-- module: ./node_modules/@demo/moved/dist/server/ui.js
export {};
// rx-entry server f668770ddd3b73796d416ca5a734ec90495df078448f7bfa3e19de15c0af2894
```

```json
-- module: ./node_modules/@demo/moved/dist/ui.rx.json
{"abi":6,"rows":3,"signature":"f668770ddd3b73796d416ca5a734ec90495df078448f7bfa3e19de15c0af2894","trust":[],"browser":{"files":["ui.js"],"dependencies":{}},"server":{"files":["ui.js"],"dependencies":{}}}
```

## Program

```rx
import { place, Declined } from "./cart"
export default component App() {
  source cart = [1, 2]
  source status := ""
  action checkout() rejects(Declined) {
    guess cart := []
    status := "placing"
    try {
      let receipt = await fetch("pay")
      await fetch("charge")
      cart := []
      status := `ok ${receipt}`
    } catch (e) { throw Declined(402) }
  }
  action submit() {
    try { await checkout() } catch (e: Declined) { status := `failed: ${e.message}` }
  }
  action remote() {
    try { await place(7) } catch (e: Declined) { status := `remote: ${e.code}` }
  }
  <p>{cart.length} items / {status}</p>
}
```

## Frames

| instant | action                    | frame                           |
| ------- | ------------------------- | ------------------------------- |
| 0       | mount                     | `2 items / `                    |
| 1       | handler `submit()`        | `0 items / `                    |
| 2       | resolve "pay" "r1"        | `0 items / `                    |
| 3       | reject "charge" "no"      | `2 items / failed: declined 402` |
| 4       | handler `remote()`        | `2 items / failed: declined 402` |
| 5       | reject "checkout" "down"  | `2 items / remote: 7`           |

Instant 3: `checkout`'s catch throws `Declined(402)`, which its
`rejects(Declined)` hands to the promise `submit` awaits; `submit`'s catch
writes the status. `checkout`'s guess reverts with its hold, as for any
failure that ends a body (DV-2). Instant 5: the same through an import — the
printed signature carries `rejects(Declined)`.

The rejection travels with the action's value, not its name: an alias
(`later = place`, `let f = save`), a record field, a conditional or a `&&`,
`||`, `??` that may answer it, an arrow's result, a statement-bodied arrow's
`return` and an exported alias (its printed value carries
`"rejects":["Declined"]`) all answer the same rejecting promise, so each is
checked as the call itself. The promise is handled where it is awaited, and
handed on where it is returned from an action (whose own `rejects(…)` must
cover it — a `return` is past the body's `try`) or bound to a local the block
names again; anywhere else — a handler's answer, a statement, an argument, a
written value, a local never used — it is `REJECTION_DROPPED`.

## Rejected variants

```rx
-- reject: UNCAUGHT_ACTION_FAILURE
import { place } from "./cart"
export default component App() {
  source status := ""
  action remote() { await place(1); status := "ok" }
  <button onClick={() => { remote() }}>{status}</button>
}
```

```rx
-- reject: REJECTION_DROPPED
import { place } from "./cart"
export default component App() {
  <button onClick={() => { place(1) }}>go</button>
}
```

```rx
-- reject: REJECTION_DROPPED
import { place } from "./cart"
export default component App() {
  <button onClick={() => place(1)}>go</button>
}
```

```rx
-- reject: REJECTION_DROPPED
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  <button onClick={save}>{status}</button>
}
```

```rx
-- reject: REJECTION_DROPPED
import { place } from "./cart"
export default component App() {
  source status := ""
  action twice() rejects(Error) { place(1); status := "sent" }
  action go() { try { await twice() } catch (e) { status := "failed" } }
  <button onClick={() => { go() }}>{status}</button>
}
```

```rx
-- reject: UNCAUGHT_ACTION_FAILURE
error Declined(code: number) => `declined ${code}`
error Other => "other"
export default component App() {
  source status := ""
  action save() rejects(Declined) {
    try { let r = await fetch("save"); status := r } catch (e) { throw Other() }
  }
  action go() { try { await save() } catch (e) { status := "failed" } }
  <button onClick={() => { go() }}>{status}</button>
}
```

```rx
-- accept
import { place, Declined } from "./cart"
export default component App() {
  source status := ""
  action relay() rejects(Declined) { await place(1); status := "ok" }
  action go() { try { await relay() } catch (e: Declined) { status := "declined" } }
  <button onClick={() => { go() }}>{status}</button>
}
```

```rx
-- reject: REJECTION_DROPPED
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  alias = save
  <button onClick={alias}>{status}</button>
}
```

```rx
-- reject: REJECTION_DROPPED
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  <button onClick={() => { return save() }}>{status}</button>
}
```

```rx
-- reject: REJECTION_DROPPED
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  <button onClick={() => status == "" ? save() : save()}>{status}</button>
}
```

```rx
-- reject: REJECTION_DROPPED
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  alias = save
  <button onClick={() => { alias() }}>{status}</button>
}
```

```rx
-- reject: REJECTION_DROPPED
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  <button onClick={() => status != "" && save()}>{status}</button>
}
```

```rx
-- reject: REJECTION_DROPPED
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  <button onClick={() => { let f = save; return f() }}>{status}</button>
}
```

```rx
-- reject: REJECTION_DROPPED
import { later } from "./later"
export default component App() {
  <button onClick={later}>go</button>
}
```

```rx
-- reject: REJECTION_DROPPED
import { place } from "./cart"
export default component App() {
  api = { go: place }
  <button onClick={api.go}>go</button>
}
```

```rx
-- reject: REJECTION_DROPPED
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  action go() { let p = save(); status := "sent" }
  <button onClick={go}>{status}</button>
}
```

```rx
-- reject: REJECTION_DROPPED
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  action go() { status := save() }
  <button onClick={go}>{status}</button>
}
```

```rx
-- reject: UNCAUGHT_ACTION_FAILURE
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  action go() { try { return save() } catch (e) { status := "failed" } }
  <button onClick={go}>{status}</button>
}
```

Since 2026-12-16 (R-f-6a) a function that can reject is called, handed
straight to what awaits it or named by a field: a name of its own (`alias =
later`, and `later.rx`'s `export later = place`) is refused where it is
written, and so is a function that answers one (`picks.rx`). A re-export
keeps the action itself.

```rx
-- reject: REJECTING_FUNCTION_VALUE
import { Declined } from "./cart"
import { later } from "./later"
export default component App() {
  source status := ""
  alias = later
  action go() { try { await (status == "" ? alias(1) : later(2)) } catch (e: Declined) { status := "declined" } }
  action keep() { try { let p = later(3); await p } catch (e) { status := "failed" } }
  action relay() rejects(Declined) { return later(4) }
  action top() { try { await relay() } catch (e) { status := "relayed" } }
  <button onClick={go}>{status}</button>
  <button onClick={keep}>{status}</button>
  <button onClick={top}>{status}</button>
}
```

```rx
-- accept
import { Declined } from "./cart"
import { later } from "./again"
export default component App() {
  source status := ""
  action go() { try { await (status == "" ? later(1) : later(2)) } catch (e: Declined) { status := "declined" } }
  action keep() { try { let p = later(3); await p } catch (e) { status := "failed" } }
  action relay() rejects(Declined) { return later(4) }
  action top() { try { await relay() } catch (e) { status := "relayed" } }
  <button onClick={go}>{status}</button>
  <button onClick={keep}>{status}</button>
  <button onClick={top}>{status}</button>
}
```

A local that holds the promise (`let p = save()`) hands it on only where every
path after the `let` surely awaits it, returns it or binds it to another
local (checked in turn): a branch that skips the `await`, an early `return`
or `throw`, a `let` of the same name before it, or a use that only passes it
on (`console.log(p)`, `status := p`) drops it. A call that answers a
rejecting action — `pick(ok)`, a named `fn`'s result or an imported one's
printed `value(…)`, through a barrel or an installed package — is followed
like the action itself. The classes travel too: `await p`, `return p` and
`await pick(ok)()` fail with what the action declares.

```rx
-- reject: REJECTION_DROPPED
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  action go() { let p = save(); console.log(p) }
  <button onClick={go}>{status}</button>
}
```

```rx
-- reject: REJECTION_DROPPED
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  action go() { let p = save(); status := p }
  <button onClick={go}>{status}</button>
}
```

```rx
-- reject: REJECTION_DROPPED
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  action go() { let p = save(); if (status == "") { try { await p } catch (e) { status := "failed" } } }
  <button onClick={go}>{status}</button>
}
```

```rx
-- reject: REJECTION_DROPPED
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  action go() { let p = save(); if (status == "") { return }; try { await p } catch (e) { status := "failed" } }
  <button onClick={go}>{status}</button>
}
```

```rx
-- reject: REJECTION_DROPPED
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  action go() { let p = save(); if (status == "") { let p = 1; status := `${p}` } else { try { await p } catch (e) {} } }
  <button onClick={go}>{status}</button>
}
```

```rx
-- reject: REJECTION_DROPPED
import { pick } from "./picks"
export default component App() {
  source ok := true
  <button onClick={pick(ok)}>go</button>
}
```

```rx
-- reject: REJECTION_DROPPED
import { pick } from "./barrel"
export default component App() {
  source ok := true
  <button onClick={() => pick(ok)()}>go</button>
}
```

```rx
-- reject: REJECTION_DROPPED
export default component App() {
  source status := ""
  source ok := true
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  action other() { status := "other" }
  fn pick(b: boolean) => b ? save : other
  <button onClick={pick(ok)}>{status}</button>
}
```

```rx
-- reject: REJECTION_DROPPED
import { choose } from "@demo/acts"
export default component App() {
  source ok := true
  <button onClick={choose(ok)}>go</button>
}
```

```rx
-- reject: REJECTION_DROPPED
import { send } from "@demo/acts"
export default component App() {
  source status := ""
  action go() { let p = send(1); if (status != "") { try { await p } catch (e) { status := "failed" } } }
  <button onClick={go}>{status}</button>
}
```

```rx
-- reject: UNCAUGHT_ACTION_FAILURE
import { Declined } from "./cart"
import { send } from "@demo/acts"
export default component App() {
  source status := ""
  action go() { let p = send(1); try { await p } catch (e: Declined) { status := "declined" } }
  <button onClick={go}>{status}</button>
}
```

What chose between two actions and answered one (`pick(ok)()`) calls the
one it chose.

```rx
-- reject: REJECTING_FUNCTION_VALUE
import { place, Declined } from "./cart"
import { pick } from "./barrel"
import { choose } from "@demo/acts"
export default component App() {
  source status := ""
  source ok := true
  action busy() { let p = place(1); status := "busy"; try { await p } catch (e: Declined) { status := "declined" } }
  action both() { let p = place(2); try { if (ok) { await p } else { let r = await p; status := "other" } } catch (e: Declined) { status := "declined" } }
  action relay() rejects(Declined) { let p = place(3); let q = p; return q }
  action top() { try { await relay() } catch (e: Declined) { status := "relayed" } }
  action picked() { try { await pick(ok)() } catch (e: Declined) { status := "picked" } }
  action chosen() { try { await choose(ok)() } catch (e) { status := "chosen" } }
  <button onClick={busy}>{status}</button>
  <button onClick={both}>{status}</button>
  <button onClick={top}>{status}</button>
  <button onClick={picked}>{status}</button>
  <button onClick={chosen}>{status}</button>
}
```

```rx
-- accept
import { place, Declined } from "./cart"
import { send } from "@demo/pay"
export default component App() {
  source status := ""
  source ok := true
  action busy() { let p = place(1); status := "busy"; try { await p } catch (e: Declined) { status := "declined" } }
  action both() { let p = place(2); try { if (ok) { await p } else { let r = await p; status := "other" } } catch (e: Declined) { status := "declined" } }
  action relay() rejects(Declined) { let p = place(3); let q = p; return q }
  action top() { try { await relay() } catch (e: Declined) { status := "relayed" } }
  action picked() { try { await (ok ? place(4) : place(5)) } catch (e: Declined) { status := "picked" } }
  action chosen() { try { await (ok ? send(1) : place(6)) } catch (e) { status := "chosen" } }
  <button onClick={busy}>{status}</button>
  <button onClick={both}>{status}</button>
  <button onClick={top}>{status}</button>
  <button onClick={picked}>{status}</button>
  <button onClick={chosen}>{status}</button>
}
```

A promise can reject while the action waits for another answer. Every path
must handle it before then. An alias that selects it on only one branch
does not suffice.

```rx
-- reject: REJECTION_DROPPED
export default component App() {
 source status := ""
 action save() rejects(Error) { let r = await fetch("save"); status := r }
 action go() { let p = save(); try { await fetch("other"); await p } catch (e) { status := "failed" } }
 <button onClick={go}>{status}</button>
}
```

```rx
-- reject: REJECTION_DROPPED
export default component App() {
 source status := ""
 action save() rejects(Error) { let r = await fetch("save"); status := r }
 action go() { let p = save(); let q = status == "" ? 1 : p; try { await q } catch (e) { status := "failed" } }
 <button onClick={go}>{status}</button>
}
```

```rx
-- reject: REJECTION_DROPPED
export default component App() {
 source status := ""
 action save() rejects(Error) { let r = await fetch("save"); status := r }
 action go() { let p = save(); let q = (status != "") && p; try { await q } catch (e) { status := "failed" } }
 <button onClick={go}>{status}</button>
}
```

```rx
-- accept
export default component App() {
 source status := ""
 action save() rejects(Error) { let r = await fetch("save"); status := r }
 action go() { let p = save(); try { await (status == "" ? p : p) } catch (e) { status := "failed" } }
 <button onClick={go}>{status}</button>
}
```

```rx
-- reject: REJECTION_DROPPED
export default component App() {
 source status := ""
 action save() rejects(Error) { let r = await fetch("save"); status := r }
 action go() { let p = save(); try { let z = await fetch("other"); await p } catch (e) {} }
 <button onClick={go}>{status}</button>
}
```

```rx
-- accept
export default component App() {
 source status := ""
 action save() rejects(Error) { let r = await fetch("save"); status := r }
 action go() { let p = save(); try { await p; await fetch("other") } catch (e) {} }
 <button onClick={go}>{status}</button>
}
```

A `&&` answers its right side, since a promise is truthy: `p && x` drops
`p` where it stands, and `x && p` rejects with what `p` does. `||` and `??`
answer either side, so `p || x` and `x ?? p` reject with `p`'s classes —
awaited, returned from an action or bound to a local.

```rx
-- reject: REJECTION_DROPPED
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  action go() { try { await (save() && 1) } catch (e) { status := "failed" } }
  <button onClick={go}>{status}</button>
}
```

```rx
-- reject: UNCAUGHT_ACTION_FAILURE
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  action go() { await (true && save()) }
  <button onClick={go}>{status}</button>
}
```

```rx
-- reject: UNCAUGHT_ACTION_FAILURE
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  action go() { return false || save() }
  <button onClick={go}>{status}</button>
}
```

```rx
-- reject: REJECTION_DROPPED
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  action go() rejects(Error) { return save() && 1 }
  action top() { try { await go() } catch (e) { status := "failed" } }
  <button onClick={top}>{status}</button>
}
```

```rx
-- accept
import { place, Declined } from "./cart"
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  action a() { try { await (true && save()) } catch (e) { status := "a" } }
  action b() { try { await (status == "" && place(1)) } catch (e: Declined) { status := "b" } }
  action c() rejects(Error) { return false || save() }
  action d() { try { await c() } catch (e) { status := "d" } }
  action f() { try { let p = place(2) ?? 1; await p } catch (e: Declined) { status := "f" } }
  <button onClick={a}>{status}</button>
  <button onClick={b}>{status}</button>
  <button onClick={d}>{status}</button>
  <button onClick={f}>{status}</button>
}
```

A component that calls a prop where what the call answers is dropped — its
handler, a statement, a closure a handler runs, a component it gives the
prop to that drops it in turn — cannot be given a rejecting action there:
the application is `REJECTION_DROPPED`. Its signature names those props,
`drops(["click"])`, so the check holds through modules and packages.

```rx
-- reject: REJECTION_DROPPED
component Button(props: { click: () => void }) { <button onClick={props.click}>save</button> }
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  <Button click={save} />
}
```

```rx
-- reject: REJECTION_DROPPED
component Button(props: { onSave: () => void }) { <button onClick={() => { props.onSave() }}>save</button> }
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  alias = save
  <Button onSave={alias} />
}
```

The prop is found however the component reaches it: a spread of its props
onto another component or an element (a field given after the spread
overrides it), another name for them (`q = props`), a key bound to a
literal (`props[key]`; a key the checker cannot read is any prop, printed
`drops(["*"])`; props spread on an element print `drops(["on*"])`), and
`.bind`, `.call` and `.apply`. A handler's `return` sees the locals of the
blocks around it, not those of a sibling branch.

```rx
-- reject: REJECTION_DROPPED
component Button(props: { click: () => void }) { <button onClick={props.click}>save</button> }
component Wrap(props: { click: () => void }) { <Button {...props} /> }
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  <Wrap click={save} />
}
```

```rx
-- reject: REJECTION_DROPPED
component Button(props: { click: () => void }) { <button onClick={props.click}>save</button> }
component Wrap(props: { click: () => void }) { source shown := ""
  action ok() { try { await props.click() } catch (e) { shown := "failed" } }
  <Button click={ok} {...props} />
  <p>{shown}</p> }
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  <Wrap click={save} />
}
```

```rx
-- reject: REJECTION_DROPPED
component Button(props: { click: () => void }) { <button onClick={props.click}>save</button> }
component Wrap(props: { click: () => void }) { q = props
  <Button click={q.click} /> }
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  <Wrap click={save} />
}
```

```rx
-- reject: REJECTION_DROPPED
component Button(props: { click: () => void }) { <button onClick={props.click}>save</button> }
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  <Button {...{ click: save }} />
}
```

```rx
-- reject: REJECTION_DROPPED
component Button(props: { click: () => void }) { key = "click"
  <button onClick={props[key]}>save</button> }
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  <Button click={save} />
}
```

```rx
-- reject: REJECTION_DROPPED
component Button(props: { onClick: () => void }) { <button {...props}>save</button> }
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  <Button onClick={save} />
}
```

```rx
-- reject: REJECTION_DROPPED
component Button(props: { onClick: () => void; label: string }) { { label, ...rest } = props
  <button {...rest}>{label}</button> }
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  <Button onClick={save} label="go" />
}
```

```rx
-- reject: REJECTION_DROPPED
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  <button onClick={save.bind(null)}>{status}</button>
}
```

```rx
-- reject: REJECTION_DROPPED
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  <button onClick={() => { let cb = save; if (true) { return cb() } else { let cb = 1 } }}>{status}</button>
}
```

```rx
-- reject: REJECTION_DROPPED
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  action go() { let p = save(); try { await (status == "" || p) } catch (e) { status := "failed" } }
  <button onClick={go}>{status}</button>
}
```

A field given after the spread overrides it, and a literal left side that
surely runs the right one (`true && p`, `false || p`) answers the promise:

```rx
-- accept
component Button(props: { click: () => void }) { <button onClick={props.click}>save</button> }
component Safe(props: { click: () => void }) { source shown := ""
  action run() { try { await props.click() } catch (e) { shown := "failed" } }
  <button onClick={run}>{shown}</button> }
component Wrap(props: { click: () => void }) { source shown := ""
  action ok() { try { await props.click() } catch (e) { shown := "failed" } }
  <Button {...props} click={ok} />
  <Safe {...props} />
  <p>{shown}</p> }
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  action a() { let p = save(); try { await (true && p) } catch (e) { status := "failed" } }
  action b() rejects(Error) { let p = save(); return false || p }
  action c() { try { await b() } catch (e) { status := "failed" } }
  <Wrap click={save} />
  <button onClick={a}>{status}</button>
  <button onClick={c}>{status}</button>
}
```

A prop's field is a path: `onClick={props.h.click}` prints
`drops(["h.click"])`, and the record given for `h` is followed through
literals, aliases, a local `fn`'s result and wrappers; a key the checker
cannot read in the path is any field (`h.*`).

```rx
-- reject: REJECTION_DROPPED
component Button(props: { h: { click: () => void } }) { <button onClick={props.h.click}>save</button> }
component Wrap(props: { click: () => void }) { <Button h={{ click: props.click }} /> }
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  <Wrap click={save} />
}
```

```rx
-- reject: REJECTION_DROPPED
component Button(props: { h: { click: () => void } }) { <button onClick={props.h.click}>save</button> }
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  fn make() => ({ click: save })
  <Button h={make()} />
}
```

```rx
-- reject: REJECTION_DROPPED
component Button(props: { h: { onClick: () => void } }) { <button {...props.h}>save</button> }
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  <Button h={{ ...{ onClick: status }, onClick: save }} />
}
```

A field the component never calls, a field overridden by a later spread,
a handler given after a spread of the props (`<button {...props}
onClick={ok}>` prints `drops(["on*!onClick"])`), and a closure parameter
that shadows the action are not refused:

```rx
-- accept
component Button(props: { h: { click: () => void; other: () => void } }) { <button onClick={props.h.click}>save</button> }
component Over(props: { onClick: () => void }) { source shown := ""
  action ok() { try { await props.onClick() } catch (e) { shown := "failed" } }
  <button {...props} onClick={ok}>{shown}</button> }
component Retry(props: { run: (f: () => void) => void; fallback: () => void }) { <button onClick={() => props.run(props.fallback)}>retry</button> }
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  action safe() { try { await save() } catch (e) { status := "failed" } }
  action quiet() { status := "quiet" }
  <Button h={{ click: safe, other: save }} />
  <Button h={{ click: save, ...{ click: safe, other: safe } }} />
  <Over onClick={save} />
  <Retry run={(save) => save()} fallback={quiet} />
  <p>{status}</p>
}
```

```rx
-- reject: REJECTION_DROPPED
import { place } from "./cart"
import { Button } from "./ui"
export default component App() {
  <Button click={place} label="go" />
}
```

```rx
-- reject: REJECTION_DROPPED
import { place } from "./cart"
import { Relay } from "./ui"
export default component App() {
  <Relay go={place} />
}
```

```rx
-- reject: REJECTION_DROPPED
import { later } from "./later"
import { Later } from "./ui"
export default component App() {
  <Later go={later} />
}
```

```rx
-- reject: REJECTION_DROPPED
import { send, Pay } from "@demo/acts"
export default component App() {
  <Pay onPay={send} />
}
```

```rx
-- reject: REJECTION_DROPPED
import { place } from "@demo/moved/cart"
import { Relay } from "@demo/moved/ui"
export default component App() {
  <Relay go={place} />
}
```

The same with a package none of whose functions answers an action that
can reject:

```rx
-- reject: REJECTING_FUNCTION_VALUE
import { place, Declined } from "./cart"
import { Button, Relay } from "./ui"
import { Pay } from "@demo/acts"
import { Later } from "@demo/moved/ui"
export default component App() {
  source status := ""
  action safe() { try { await place(1) } catch (e: Declined) { status := "declined" } }
  <Button click={safe} label="go" />
  <Relay go={safe} />
  <Pay onPay={safe} />
  <Later go={safe} />
  <p>{status}</p>
}
```

```rx
-- accept
import { place, Declined } from "./cart"
import { Button, Relay } from "./ui"
import { Pay } from "@demo/pay"
import { Later } from "@demo/moved/ui"
export default component App() {
  source status := ""
  action safe() { try { await place(1) } catch (e: Declined) { status := "declined" } }
  <Button click={safe} label="go" />
  <Relay go={safe} />
  <Pay onPay={safe} />
  <Later go={safe} />
  <p>{status}</p>
}
```

The installed copy: catching the package's `Declined` covers `place`, the
alias `later` and the factory's `pick(true)`; an unrelated `Declined` of the
program's own does not.

```rx
-- accept
import { place, Declined } from "@demo/moved/cart"
import { later } from "@demo/moved/later"
import { pick } from "@demo/moved/barrel"
export default component App() {
  source status := ""
  action a() { try { await place(1) } catch (e: Declined) { status := "a" } }
  action b() { try { await later(1) } catch (e: Declined) { status := "b" } }
  action c() { try { await pick(true)(1) } catch (e: Declined) { status := "c" } }
  <button onClick={a}>{status}</button>
  <button onClick={b}>{status}</button>
  <button onClick={c}>{status}</button>
}
```

```rx
-- reject: UNCAUGHT_ACTION_FAILURE
import { Declined } from "./cart"
import { later } from "@demo/moved/later"
export default component App() {
  source status := ""
  action b() { try { await later(1) } catch (e: Declined) { status := "b" } }
  <button onClick={b}>{status}</button>
}
```

```rx
-- reject: UNCAUGHT_ACTION_FAILURE
import { Declined } from "./cart"
import { pick } from "@demo/moved/barrel"
export default component App() {
  source status := ""
  action c() { try { await pick(true)(1) } catch (e: Declined) { status := "c" } }
  <button onClick={c}>{status}</button>
}
```

A `source` record is followed through each of its whole-value writes as well
as its first value (a functional write through its body): an event that
writes `h := { click: save }` leaves `h.click` rejecting for every later
call — a closure, an action's statement, a prop the component drops, a
spread, and a handler attribute read when its element mounts again.

```rx
-- reject: REJECTION_DROPPED
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  action quiet() { status := "quiet" }
  source h := { click: quiet }
  action arm() { h := { click: save } }
  <button onClick={arm}>arm</button>
  <button onClick={() => h.click()}>{status}</button>
}
```

```rx
-- reject: REJECTION_DROPPED
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  action quiet() { status := "quiet" }
  source h := { click: quiet }
  action arm() { h := o => ({ ...o, click: save }) }
  action go() { h.click() }
  <button onClick={arm}>arm</button>
  <button onClick={go}>{status}</button>
}
```

```rx
-- reject: REJECTION_DROPPED
component Button(props: { h: { click: () => void } }) { <button onClick={() => props.h.click()}>go</button> }
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  action quiet() { status := "quiet" }
  source h := { click: quiet }
  action arm() { h := { click: save } }
  <button onClick={arm}>arm</button>
  <Button h={h} />
}
```

```rx
-- reject: REJECTION_DROPPED
component Button(props: { click: () => void }) { <button onClick={() => props.click()}>go</button> }
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  action quiet() { status := "quiet" }
  source h := { click: quiet }
  action arm() { h := { click: save } }
  <button onClick={arm}>arm</button>
  <Button {...h} />
}
```

```rx
-- reject: REJECTION_DROPPED
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  action quiet() { status := "quiet" }
  source h := { click: quiet }
  source shown := false
  action arm() { h := { click: save }; shown := true }
  <button onClick={arm}>arm</button>
  {if shown {
    <button onClick={h.click}>{status}</button>
  }}
}
```

A source keeps no function that can reject (R-f-6a): what is written there
is one that handles its failure.

```rx
-- reject: REJECTING_FUNCTION_VALUE
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  action safe() { try { await save() } catch (e) { status := "failed" } }
  action quiet() { status := "quiet" }
  source h := { click: quiet, other: quiet }
  action arm() { h := { click: safe, other: save } }
  action go() { try { await h.other() } catch (e) { status := "failed" } }
  <button onClick={arm}>arm</button>
  <button onClick={() => h.click()}>{status}</button>
  <button onClick={go}>{status}</button>
}
```

```rx
-- accept
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  action safe() { try { await save() } catch (e) { status := "failed" } }
  action quiet() { status := "quiet" }
  source h := { click: quiet, other: quiet }
  action arm() { h := { click: safe, other: safe } }
  action go() { try { await h.other() } catch (e) { status := "failed" } }
  <button onClick={arm}>arm</button>
  <button onClick={() => h.click()}>{status}</button>
  <button onClick={go}>{status}</button>
}
```

A statement that calls `h.click()` sees every write of `h`, also one in an
action declared after it. A function written to a source or a path of one
is an updater (W-1a, W-6): the write calls it with the value before, so
writing a rejecting action drops its promise.

```rx
-- reject: REJECTION_DROPPED
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  action quiet() { status := "quiet" }
  source h := { click: quiet }
  action go() { h.click() }
  action arm() { h := { click: save } }
  <button onClick={arm}>arm</button>
  <button onClick={go}>{status}</button>
}
```

```rx
-- reject: REJECTION_DROPPED
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  action quiet() { status := "quiet" }
  source h := { click: quiet }
  alias = save
  action arm() { h.click := alias }
  <button onClick={arm}>{status}</button>
}
```

```rx
-- reject: REJECTION_DROPPED
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  action quiet() { status := "quiet" }
  source cb := quiet
  action arm() { cb := save }
  <button onClick={arm}>{status}</button>
}
```

```rx
-- reject: ACTION_IN_SETTER
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  action safe() { try { await save() } catch (e) { status := "failed" } }
  action quiet() { status := "quiet" }
  source h := { click: quiet }
  action arm() { h.click := safe }
  <button onClick={arm}>{status}</button>
}
```

Even a non-rejecting action like `safe` runs when supplied directly as an updater. To store it, write `h.click := c => safe`.

A functional write stores what its function answers (W-1a), at the field it
names: `h.click := c => save` puts save in `h.click`, so a later call drops
its promise; a function that answers a rejecting promise stores it, and
nothing handles the failure. A field the write does not name keeps its value.

```rx
-- reject: REJECTION_DROPPED
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  action quiet() { status := "quiet" }
  source h := { click: quiet }
  action arm() { h.click := c => save }
  <button onClick={arm}>arm</button>
  <button onClick={() => h.click()}>{status}</button>
}
```

```rx
-- reject: REJECTION_DROPPED
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  action quiet() { status := "quiet" }
  source cb := quiet
  action arm() { cb := c => save }
  <button onClick={arm}>arm</button>
  <button onClick={() => cb()}>{status}</button>
}
```

```rx
-- reject: REJECTION_DROPPED
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  source q := { n: 0 }
  action arm() { q := o => save() }
  <button onClick={arm}>{status}</button>
}
```

An updater that answers one is a source that keeps it:

```rx
-- reject: REJECTING_FUNCTION_VALUE
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  action safe() { try { await save() } catch (e) { status := "failed" } }
  action quiet() { status := "quiet" }
  source h := { click: quiet, other: quiet }
  action arm() { h.other := c => save; h.click := c => safe }
  <button onClick={arm}>arm</button>
  <button onClick={() => h.click()}>{status}</button>
}
```

```rx
-- accept
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  action safe() { try { await save() } catch (e) { status := "failed" } }
  action quiet() { status := "quiet" }
  source h := { click: quiet, other: quiet }
  action arm() { h.other := c => quiet; h.click := c => safe }
  <button onClick={arm}>arm</button>
  <button onClick={() => h.click()}>{status}</button>
}
```

A local or an argument that calls `h.click()` is judged against every write of
`h`, also one in an action declared after it. A function written is applied as
an updater through an alias of it (`up = () => save; h.click := up`), and a
whole write's updater is given the value before — the source's initial value
too — so `g := c => ({ ...c, click: c.other })` moves save into `click`.

```rx
-- reject: REJECTION_DROPPED
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  action quiet() { status := "quiet" }
  source h := { click: quiet }
  action go() { let p = h.click() }
  action arm() { h.click := c => save }
  <button onClick={arm}>arm</button>
  <button onClick={go}>{status}</button>
}
```

```rx
-- reject: REJECTION_DROPPED
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  action quiet() { status := "quiet" }
  source h := { click: quiet }
  action go() { let n = [h.click()].length }
  action arm() { h.click := c => save }
  <button onClick={arm}>arm</button>
  <button onClick={go}>{status}</button>
}
```

```rx
-- reject: REJECTION_DROPPED
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  action quiet() { status := "quiet" }
  source h := { click: quiet }
  up = () => save
  action arm() { h.click := up }
  <button onClick={arm}>arm</button>
  <button onClick={() => h.click()}>{status}</button>
}
```

```rx
-- reject: REJECTION_DROPPED
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  action quiet() { status := "quiet" }
  source g := { click: quiet, other: save }
  action arm() { g := c => ({ ...c, click: c.other }) }
  <button onClick={arm}>arm</button>
  <button onClick={() => g.click()}>{status}</button>
}
```

```rx
-- accept
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  action safe() { try { await save() } catch (e) { status := "failed" } }
  action quiet() { status := "quiet" }
  source g := { click: quiet, other: safe }
  action arm() { g := c => ({ ...c, click: c.other }) }
  <button onClick={arm}>arm</button>
  <button onClick={() => g.click()}>{status}</button>
}
```

A block updater can store an action without calling it. The later handler
drops the promise, even through a local returned from the updater.

```rx
-- reject: REJECTION_DROPPED
export default component App() {
  action save() rejects(Error) { let response = await fetch("save") }
  action quiet() {}
  source h := { click: quiet }
  action arm() { h.click := c => { let next = save; return next } }
  <button onClick={arm}>arm</button>
  <button onClick={() => h.click()}>save</button>
}
```
