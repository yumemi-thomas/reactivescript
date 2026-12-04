# Using Solid libraries from .rx

A Solid library (solid-primitives, a design system's hooks, your own `create*` helpers) is plain JavaScript. To use
one from .rx, declare what it exports once, in a `.d.rx` file, and then use it like .rx. The declaration is checked
at every use; the JavaScript itself is not checked (it's the library's).

## Which word do I write?

Most library code needs no word: a component, a hook (its context is checked once you say which hook reads it, below),
a function you call in a handler or an action. A word is asked for where the checker must know what
a call does because of where it is made: in an equation, in the view, as a source's first value, where the component is
made. The message names the words that would do; choose by what the call **does**, not by which one makes the error go
away:

| The call… | Write | Example |
| --- | --- | --- |
| computes from its arguments and from what does not change while the page is open — the host's locale and time zone, configuration set where the program starts (a schema, a parser, a formatter) | `import pure { f } from "lib"` | valibot's builders, `marked.parse`, date-fns `format` |
| reads what changes by itself — the clock, storage, chance, a server — and you call it once (the top level, a source's first value, awaited, a handler) | `import reads { f } from "lib"`, or `export reads fn f(…)` in your own `.d.rx` | `loadNotes()`, `await fetchTeam(id)`, `now()` |
| makes state, a cache, a listener or a client that lives as long as where you call it | `instantiates` on its row: `extend fn f instantiates` (`extend class C instantiates` for `new C(…)`) | `createForm()`, a primitive |
| calls your callback later (after a promise, on an event) | `handler` on that parameter or field: `extend fn f(options: { onDone: handler })` | `useMutation`'s `onSuccess`: `extend fn useMutation(options: { onSuccess: handler })` |
| changes the array you pass, in place | `draft` on that parameter: `export fn moveItem(draft list: T[], …)` | `arrayMove(list, …)` |

If none fits (the call writes: `marked.use(…)`, `i18next.changeLanguage(…)`, a `fetch` that saves), it is io: make it
in a handler, an action or an effect's apply, and keep what it answers in a source.

**When you can't judge the call.** Often you can't tell from outside what a library function does. Then, in order:

1. Ask its code: `npx rx-declare <package> --why` says, for every function, what proved each word, or the first thing
   in the way, with its file and line (`format: pure not proven — it calls .getTimezoneOffset() …
   [date-fns/_lib/format/formatters.js:724]`).
2. If nothing is proven, the word that is always true is **none**: make the call where io is allowed (a handler, an
   action, an effect's apply) and keep the answer in a source. It costs a source and a write, never a wrong screen.
3. If you write the word anyway, because you know what the analyser can't read (valibot's builders only compute;
   your app never calls `marked.use`), it is a **claim**, and it is counted and watched: `rx-tsc` prints `words: N
   claimed`, `npx rx-verify rx-types/<package>.d.rx` runs it against the package, and the development build tells you
   when it turns out false (`FALSE_WORD`, and for `pure` the re-ask audit, MO-15d). Production checks nothing.

Don't write a word only because an error went away. A formatter that reads the host's time zone or locale (date-fns
`format`, `toLocaleString`) is `pure` in a program that never changes them while the page is open (spec/04 R-io-6): the
zone and the locale change only by the system's settings, which a page does not follow, and configuration set where
the program starts (`setDefaultOptions` at the top level) is the same. So `import pure { format } from "date-fns"` is
true there, and a formatted date in a view is written so. Where the program changes the configuration later (a
language switch), give it as an argument, `format(d, "PP", { locale })` with `locale` a source: the call then follows
it. The clock is different: it changes by itself, so a call that reads it is `reads`, refused in a view, where the text
would never tick. The development build re-asks a claimed `pure` and tells you if an answer goes stale.

Words a library's author knows best: `ref`, `uses(c)`/`provides(c)`, `renders(H)`, `nests(…)`, `rejects(E)`,
`pending fails(E)`. Until a library ships them in its own `.d.rx`, they are yours to write in `rx-types/<package>.d.rx`,
where they ask for checks: `extend fn useParams uses(router)` makes a router hook outside its router
`CONTEXT_NOT_FOUND`, `extend fn useQuery: { data: pending fails(Error) }` makes a query's `data` read with no `errored`
region a refusal. The draft declares the context they name (`export context router`, from the package's
`RouterContext`; `export context queryClient`, from `QueryClientContext`): each context the package makes with no
default, named after its export with `Context` left off. Where a program cannot compile without a word — a callback
called later, a router that renders its routes inside their layout (`nests(children in component)`), a class whose
instance lives with the component — the refusal prints the row and the file to paste it into. The repository ships no
library's words (only Solid's own, below): a word is a claim of the app's, counted by `rx-tsc` as claimed, until the
package's maintainer ships it.

## Declare it

To start from a draft, run `npx rx-declare <package> --out <name>.d.rx` (the language server's package): it writes
what the package's TypeScript types show, the words the package's code proves (below), and leaves a `// TODO` line
where an answer only you have changes what the checker does: what the row does now, what the word changes, and why the
code does not prove it, with its place.

**Words read from the code.** Seven words are in no type: `pure`, `handler` on a callback, `draft` on a parameter a
function changes in place, `rejects(E)`, `instantiates`, and a context's `uses(c)` and `provides(c)`. `draft` and `rejects(E)` are yours to write; for the others `rx-declare` reads the
JavaScript your import resolves to — your own module, a package's shipped ES module (its JSX source where it has a
`solid` build), as Node and Vite load it — and writes a word **only where the code proves it**:

```rx
// Read from the code that runs (MO-8v): 1 pure, 2 handler, 1 uses, 1 provides — read, not guessed. …
export context tabs
export fn onShortcut(key: string, run: handler () => void): () => void
export component Tabs(props: { initial: string; children?: View }) provides(tabs)
export component Tab(props: { onSelect?: handler (e: MouseEvent) => void; children?: View }) uses(tabs)
export pure fn sortedBy<T>(ref list: T[], comparator: (a: T, b: T) => number): ref T[]
```

- `pure`: the call only computes — no write outside what it makes, no clock, no randomness, no `window`, no
  `fetch`, no call into code it cannot read. (So a loader that really fetches is not *proven* pure, though it is
  `pure`: that word is still yours to write.)
- `handler`: every call of the callback is later and outside any owner and computation: a timer, a promise, a
  microtask, an observer, after an `await` nothing passes by; or the platform calls it as a listener (`addEventListener`, `onclick =`, an element's
  attribute, on an element the function is given too) and no file of the package sends that event (`el.click()`, `el.focus()`, `dispatchEvent`).
- `handler` on a component's prop: the prop is an element's event, `onClick={props.onPress}` or a closure written there.
  Called while the component renders, or handed to another component, it gets no word.
- `instantiates`: every path makes what needs an owner (an effect, a cleanup, a context read). Signals and memos alone
  need none: no word.
- `uses(c)`: `useContext(C)` runs on **every** path of the call and `C` has no default (or the code throws on its
  `null`) — and a component of the same draft is shown to provide it. A context read only when a prop says so, or
  inside a function the hook hands back, is not one every call needs: no word.
- `provides(c)`: the component renders `<C value={…}>` and everything it is given that may be a view is written among
  that provider's children. `props.children` read before the provider, beside it, or on a branch without it: no word.
- A value made by a call (a component made by a factory) is read as the function its factory hands back, where the code
  shows which that is. A call is read with the arguments it is given: a wrapper of your own that never passes
  `{ dirty: true }` can be `pure` where the library's function is not.

Nothing in the file says which words came from the code: the first line of the draft counts them, and the tools
read the code again when they need to know. `npx rx-declare --audit <file.d.rx>` goes through **every** word a
declaration has, whoever wrote it, and says of each whether the code proves it, or the first thing the reading stops at,
which is what to check by hand. `rx-verify` runs them: a `pure` function that sorts its argument in place, a `handler`
called while the call runs, is a mismatch. `npx rx-declare <module> --why`
says, for every row, what proved each word or the first thing in the way, with its file and line:

```
rx-declare: fetchPerson: pure proven — its own code only computes
rx-declare: savePerson: pure not proven — it assigns saves, a variable of the module [api.js:5]
rx-declare: each: handler(visit) not proven — called while the call runs or in a computation: given to .forEach(…), which calls it [api.js:7]
```

`--no-infer` drafts from the types alone. Where a word is not proven the draft is what it always was — the function
is io, the callback is pure, the promise rejects with `Error` — and the question is asked where its answer
changes what the checker does.

The draft's types are the library's own, by name: `import("@tanstack/solid-query").QueryClient`, a generic row's type
parameters, a callback's signature. You rarely need to touch them, and never need to restate them: TypeScript checks
your `.rx` against the package's types either way, and the checker reads only a row's shape and words.

A component's props can be the library's own type, with only the fields that carry a word written after it —
`export component Dialog(props: import("@ui-sdk/solid/dialog").DialogProps & { onOpenChange?: handler (open: boolean,
details: DialogOpenChangeDetails) => void }) provides(dialog)`. A function with several signatures (TypeScript's
overloads) has one row, as every export has: one of its signatures, with the words, which are the function's — your
calls are typed by the library's own overloads either way. A part whose props no module
names, with every attribute of its element among them, is drafted by its place, `props: Parameters<typeof
import("@ui-sdk/solid").DatePickerClear>[0] & { … }`: the record shows what the checker reads, and your editor the rest. A field in that record is the library's prop written again: `rx-tsc` refuses one the
props' type has no prop for, or one given another type than the library's (it may be narrower). Don't write `any` where the library has a type: name the type (`rx-declare --explain`
says which `any`s are the library's own and which are the draft's).

Solid itself needs none of this: its declaration (`createStore`, `snapshot`, `merge`, `omit`, `flush`) is
`@rx-types/solid-js`, found as an `@types` package is. It is not on npm yet (`npm i -D @rx-types/solid-js` answers 404):
install the tarball `node scripts/pack-local.mjs` makes (README, *Install*), or this repository's folder, `npm i -D <path to the repository>/declarations/solid-js`, or copy its
`index.d.rx` to your project's `rx-types/solid-js.d.rx`, which is read first. Without either, the rows are a draft from
Solid's own types (`node_modules/.rx-types/`), and a draft never says `pure`.

No library's declaration is shipped here (09 MO-15c, revised 2026-12-02): the router's, the query client's and
solid-i18next's were, and were removed — a word one run of a probe holds is a claim about every call, and one of them
was false (`uses(queryClient)` on `useQuery`, whose second argument is a client: `useQuery(opts, () => client)` reads
no provider, and the shared word refused it). A library's words are the app's (`rx-types/`), and later its maintainer's,
in the package's own `.d.rx`. For TanStack Query, the words most apps write:

```rx
// rx-types/@tanstack/solid-query.d.rx — an app that passes no client of its own to the hooks
extend component QueryClientProvider provides(queryClient)
extend fn useQuery: { data: pending fails(Error) } uses(queryClient)
extend fn useMutation(options: { onSuccess: handler }) uses(queryClient)
```

and for @solidjs/router, the factory that renders each route record's `children` inside its `component`, and the hooks
the app calls:

```rx
// rx-types/@solidjs/router.d.rx
extend fn createRouter provides(router) nests(children in component)
extend fn useParams uses(router)
```

`rx-tsc` prints how many of the words your program rests on nothing showed (`words: N claimed, …`), and `rx-tsc
--rx-words` lists them with their file and line; `npx rx-verify rx-types/<package>.d.rx` runs them against the package,
with a probe of yours beside it (`<name>.probe.mjs`: the provider, the arguments), and its record counts them as held.

```rx
// media.d.rx, beside media.js — or shipped by the package beside the file its import resolves to
export pure fn createToggle(initial: boolean): [ref boolean, (v: boolean) => void]
export pure fn createDebounced(ref source: string, ms: number): ref string
export pure fn createMediaQuery(query: string): ref boolean
export pure fn createEventListener(target: EventTarget, type: string, handler: (e: Event) => void) instantiates
```

- **`ref T` is an accessor.** In a parameter, the library takes an accessor (Solid's `Accessor<T>`); in a result, it
  hands one back. .rx has no accessor type: you pass and read plain values, and the compiler adds the `() => …` and
  the call.
- **A function in a result is io.** A setter can be called only in imperative code (an action, a handler).
- **Anything else is a value.** A store a library returns is a value whose fields track, as in Solid.
- **`instantiates`** says the call creates state and must run once. It is inferred from any `ref`, so you write it
  only for a primitive with no `ref` on either side (one that registers a listener, or returns a store).
- `pure fn` is right for a primitive: making it writes nothing but its own state. `instantiates` alone says only where the
  call is made; the checkers take it with `pure` or without.
- `rx-declare` writes `instantiates` where the code makes something its owner keeps on every path (a signal, an effect, a
  cleanup, a context read). A function that does so sometimes, or hands back a promise or its own undo, is left without it:
  call that one in an action or an effect, or write the word yourself.

Where the file goes:

- **Your own JS module:** `./media.js` with `./media.d.rx` beside it.
- **A package that ships one:** nothing to do. The compiler resolves the import the way a bundler does (`exports`,
  `module`, `main`) and reads the `.d.rx` beside that file (`dist/index.jsx` → `dist/index.d.rx`).
- **A package that doesn't:** what you have to say of it goes in `rx-types/`, named by the import:
  `rx-types/@solid-primitives/media.d.rx` for `import { createMediaQuery } from "@solid-primitives/media"` (a subpath is
  a folder: `rx-types/@ui-sdk/solid/dialog.d.rx`). The file is read **over** the draft (below): write only the rows you
  change, as `extend` rows that add words, or whole `export` rows. Your import stays as written; nothing re-exports it.
- **A shared declaration:** an `@rx-types/<scope>__<name>` package (like `@types`), with `index.d.rx` (and
  `<subpath>.d.rx`). The repository ships one, Solid's own (`@rx-types/solid-js`).
- **Nothing written:** the Vite plugin and the editor draft one from the package's types into
  `node_modules/.rx-types/` (see [Generated declarations](#generated-declarations)).

The first of these that exists is the declaration, in this order: `rx-types/`, the package's own, `@rx-types`,
generated — and a `rx-types/` file is read over the next one that exists, row by row (MO-8y): an `export` row replaces
that export's row, an `extend` row adds words to it, and every export the file does not name keeps the row below. So a
project file corrects a shipped row that is wrong without copying the rest; pin it (`//@ for <package> <range>`) so it
can't go stale silently. rx-tsc checks a `rx-types/` file against the package's own types (`DECLARATION_MISMATCH`), and types a
package that has none from it.

### Generated declarations

A package you import with no declaration anywhere gets one drafted for you. Before a build (and in the editor), the
plugin reads the package's TypeScript types and writes `node_modules/.rx-types/<package>.d.rx`: its components with
their props, its functions as io, accessors as `ref`. A draft never guesses that a function is `pure` (a name like
`useX` is a convention, not a fact): it writes the word where the package's code proves it (`npx rx-declare <package>
--why` says how), and calling any other function where a component computes is refused until you say it is. Say it at
the import, as for a package with no declaration: `import pure { format } from "dates"`, `import pure { getUser,
NotFound } from "api" fails NotFound`. What an import says of a draft stands; of a declaration someone wrote, it must
agree. A draft is made again when you upgrade the package. So `import { Badge } from "some-solid-kit"` just works.

How the code proves `pure` (09 MO-15e): the function's call, and every function it hands back, writes nothing that was
there before it — only what the call itself made — names nothing of the world (a clock, storage, the network, the page,
the console, a timer, chance), and reads nothing a later call of the package could change: a table the module fills as
it loads is fine, a setting another export writes is not (`setDefaultOptions`, a global config — a `pure` there would go
stale, and the draft leaves it io; say `import pure` only if you never call that export, and a development build tells
you if the answer goes stale, MO-15d). What it does with what you give it is held to the package's own types: it may
read your record, convert your number, call your callback, never change them. Where the word is not written, `npx
rx-declare <package> --why` says why, with the file and the line: `format: pure not proven — … it calls
.getTimezoneOffset(), whose answer is the host's (its zone, its locale) [date-fns/_lib/format/formatters.js:724]`.

That is what the code proves, not what `pure` asks. `pure` says the answer depends only on what you give it and on what
does not change while the page is open (04 R-io-6): the host's locale and time zone, and configuration your program sets
where it starts, if ever. So `import pure { format } from "date-fns"` is true in a program that never calls
`setDefaultOptions` later: the zone does not change under a page (a reload follows it). Where your program changes the
configuration later (a language switch), give it as an argument instead, `format(d, "PP", { locale })` with `locale` a
source: the call is then determined by what it is given. The clock, chance and storage change by themselves, and are
never `pure`: that is `reads`, below.

A call that writes nothing but reads what may change — the clock, a stored value, the host's locale, a setting —
is `reads` (09 MO-15f): `export reads fn loadWizard(): Wizard`, or `import reads { loadWizard } from "./session.js"`.
It is right where the call is made once, and nothing keeps its answer waiting for it to change: at the module's top
level (`startedAt = now()`), as a source's first value (`source wizard := loadWizard()`), awaited (`user = await
fetchUser(id)`), in a handler. In a view or an equation it is refused, because the text it shows would never update:

```
loadWizard(…) writes nothing, but reads what may change (rx-declare read its code: it calls sessionStorage.getItem
(storage) at session.js:5), and is called where its answer is kept: … what it shows never updates.
```

The clock itself reads as a `reads` call does (spec/04 R-io-5): `source today := new Date()`, `Date.now()`,
`Math.random()` are accepted where a call is made once — a source's first value, the module's top level — and refused
in a view or an equation, where the value would never change.

Keep the answer in a source and write it again where it should change (a handler, a timer's callback), or, if what it
reads really cannot change for the arguments you give it, say `pure` where the declaration is written. A draft writes
`reads` where the code shows the call is quiet and not `pure`, with the reason on the line above the row
(`//@ reads: …`); `import pure` over such a row is not believed where the answer would be kept. A call that writes —
`marked.use(…)`, `Decimal.set(…)`, `setDefaultOptions(…)`, `i18next.init(…)` — is neither, and no word says it truly:
configure the library where the program starts, in a JavaScript module of your own imported for its effect (`import
"./setup.js"`, with `i18next.init(…)` in setup.js), or from a handler. A constructor whose instance is state of its own
that lives with the component — `new QueryClient()`: a cache, nothing it registers or starts — is `instantiates`, made
once where it is bound (`client = new QueryClient()`, in the component or at the module's top level):
`extend class QueryClient instantiates` in `rx-types/@tanstack/solid-query.d.rx`, which the refusal prints (each call
makes an instance of its own and writes nothing outside it). `reads` would be refused there: an equation keeps its
answer.

A loader you await — `team = await fetchTeam(params.id)` — is asked once (R-io-5): asked again when what it is given
changes, or by `refresh`. It writes nothing, and its answer is the server's, not its arguments', so `reads` is the word
that is true of it (`export reads fn fetchTeam(id: string): Promise<Team>`), and the message for an io loader says so;
`pure` would claim that the same arguments always answer alike.

A draft says only what types show:

- a component you hand to one of its functions is checked under a root of its own (MO-11s): give it its own
  `errored`/`loading` and the contexts it reads;
- a hook's provider and a field that suspends or throws are **not** checked: as in TypeScript, they fail at run time;
- a function is io unless its code proves it `pure`, or you say so at the import or in `rx-types/`;
- an export it could not write a row for (a class) is imported as if undeclared.

To say those, write the words in `rx-types/<package>.d.rx`. It is read over the draft, so it holds only what you add —
no type, no row you leave as it is:

```rx
// rx-types/@tanstack/solid-query.d.rx
//@ for @tanstack/solid-query ^6.0.0-rc.6
export context queryClient
extend component QueryClientProvider provides(queryClient)              // the provider
extend fn useQuery: { data: pending fails(Error) } uses(queryClient)    // a field that waits and fails where it is read; the hook's context
extend fn useQueryClient: { invalidateQueries: io } uses(queryClient)   // a function of the result that does something
extend pure fn keepPreviousData                                         // one word: `import pure { … }` says the same at the import
```

An `extend` row names the export and the words: `pure` before `fn`; a parameter with its word (`ref options`, `done:
handler`, `options: { onSuccess: handler }`); the result's fields (`data: pending fails(Error)`, `refetch: io`); then
`rejects(E)`, `instantiates`, `uses(c)`, `provides(c)`, `nests(…)`, `renders(H)`. For a component: `extend component
Select(props: { onChange: handler; format: pure })`, `uses(c)`, `provides(c)`, `fails(E)`. Anything an `extend` row
cannot say (a word inside a tuple, a whole row you want to retype) is an `export` row, written whole — `npx rx-declare
<package>` prints the draft's rows to start from, with a `// TODO` for each question the code did not answer. `npx
rx-verify rx-types/<package>.d.rx` runs your rows against the package (`--record` keeps the result for `rx-tsc
--rx-strict`). rx-tsc prints a note for a package whose draft read a context, or makes Solid's async state, that no row
names yet: it lists the hooks, once per package.
A part of a result that takes nothing and answers a value is drafted `ref` where the library's type is Solid's
`Accessor`, or its code shows a reader; any other is the function it is (`size: () => number`), and you write `ref` where
you know it is read.
Turn drafting off with `RX_GENERATE=0` or `rx({ generate: false })`.

## Use it

```rx
import { createToggle, createDebounced, createMediaQuery } from "./media.js"

export component Search(props: { start: boolean, q: string }) {
  [isOn, setOn] = createToggle(peek props.start)   // runs once; peek: `start` is read once, and you mean it
  query = createDebounced(props.q, 300)            // passed as an accessor: it follows props.q
  wide = createMediaQuery("(min-width: 768px)")
  action flip() { setOn(!isOn) }

  <button onClick={flip}>{isOn && wide ? query : "off"}</button>
}
```

What a library hands back that waits or throws where it is read is an accessor to `.rx`: declared `ref`, read as a
value, and able to hold like a value from an `await`. A plain `ref` asks nothing of you. Where the accessor is known
to wait for its first value, or to throw, the row says so before the `ref`, and you are asked for the regions an
`await` would need:

```rx
export pure fn createJson(url: string): pending fails(Error) ref User             // the whole result
export pure fn createSSE<T>(ref url: string): { data: pending fails(Error) ref T; readyState: ref number; close: () => void }
```

```rx
user = createJson("/api/user")
errored fallback(e) { <p>failed: {e.message}</p> } {
  loading fallback { <p>loading…</p> } { <p>hello {user.name}</p> }
}
```

Without the `errored` region the read is `UNHANDLED_FAILURE`; in a client-only app, without the `loading` one it is
`ASYNC_OUTSIDE_LOADING_BOUNDARY`. The words go before a `ref` part and nowhere else: the whole result, an item of a
tuple, a field of a record. A record or a tuple with such a part is read a part at a time (`q.data`, never `q` passed
whole: `RESULT_AS_VALUE`); the part itself goes anywhere. You write the words, and `rx-verify` points out an accessor that waited without
saying so.

One library hands back a store whose plain field waits instead (a query's `data`), and no row says so of a plain
field (until 2026-11-23 `pending` and `fails(…)` before the field did: one library wrote them, and they are refused
now). Hand the field out as a function, in a few lines of your own (`data: () => q.data`), and declare it `pending
fails(Error) ref`: see *When no word says what a library does*, below.

A primitive runs in an owner of its own, under the place you wrote it. You don't see it, except that a library whose
server render makes fewer effects than its browser one — many return early under `isServer` — no longer breaks the
hydration of what you write after it, as it does in a `.tsx` app (`Hydration key miss`). What it registers with
`onCleanup` runs when the place you wrote it goes (the branch closes, the row leaves), and a failure while it is made,
or later in what it made, goes to the `errored` region you wrote it under.

`isOn`, `query` and `wide` are equations like any other: read them without calling them. They may hold, like a
value from an `await` (Solid promises nothing about an accessor), so `latest`, `pending?` and `loading` apply; only
one whose row says `pending` or `fails(…)` asks for a region.

What the compiler catches:

| you write | you get |
| --- | --- |
| `createToggle(props.start)` | `SNAPSHOT_ARGUMENT`: a value argument is read once; write `peek props.start`, or the library should take `ref` |
| `x = setOn(true)` | `IO_IN_REACTIVE`: a setter is called from an action or handler |
| `<p>{createMediaQuery(q)}</p>` | `INSTANTIATION_NOT_BOUND`: bind it, `wide = createMediaQuery(q)` |
| `onClick={setOn(true)}`, `onNext={table.nextPage()}` | `IO_IN_REACTIVE`: a handler is passed, not called: `onClick={() => { setOn(true) }}` |
| `rows.push(x)` on a source, `props.items.sort()` | `MUTATION_IN_PLACE`: write it (`rows := rs => [...rs, x]`), or take a copy (`toSorted()`) |
| `listen(…)` as a statement, when `listen` is declared `(): () => void` | `DISPOSER_DROPPED`, advice: keep what it answers and call it in the effect's cleanup |

## What stays the library's

- **Its own rules.** The compiler checks Solid's rules where your program meets the library, as its declaration
  states them; it doesn't check the library's own. A TanStack query key that leaves out a value its `queryFn` reads
  compiles, and answers from the cache for every value: that's the cache's contract, and TanStack's ESLint rule
  (`exhaustive-deps`) is what checks it.

- **Its setters are not writes of a source.** The compiler can't see them as writes, so a read right after one, in
  the same action, gives the value from before it (Solid batches the write), and nothing warns you:

  ```rx
  action flip() {
    setOn(!isOn)
    label := isOn ? "on" : "off"     // still the old isOn
  }
  ```

  Compute the new value once and use it: `let next = !isOn; setOn(next); label := next ? "on" : "off"`.
- **A callback the library calls later is `handler`.** With `onSuccess?: handler () => void` in the declared options,
  `onSuccess: () => { saved := saved + 1 }` may write sources, as an `onClick` may. A function type without the word
  is pure: the library might call it while it computes (a comparator, a mapper), so a statement closure there is
  refused (`REACTIVE_WRITE_IN_OWNED_SCOPE`), and in an effect it is part of the run — a field of an options record
  exactly as a parameter (2026-12-02). The word is the declaration's promise; `rx-verify` checks it by running.
  A JS component's props are the other way round, whatever their names: one typed to answer nothing
  (`onChange: (v: string) => void`, the controlled component's half) is a handler with no word — the library calls
  it, and Solid's run-time checks are the backstop there — while one typed to answer a value (`format: (v: number) =>
  string`) is pure, and the rare one the library calls while it computes and that answers nothing says `pure`
  (`measure: pure (w: number) => void`). Only a prop the declaration leaves untyped (or does not name) is read by its
  name, an `on…` one as an event handler.
- **A function the library calls inside its own computation takes no word.** TanStack Query runs `queryFn` while it
  computes `data`: `queryFn: () => Promise<any>`, a function type without `handler`, is already what that needs — a
  closure there is a pure one, as anywhere in reactive scope (no writes; its reads are tracked by the library).
  `rx-verify` tells the two apart by running: a `handler` called inside a computation is a mismatch, and it reports
  which unmarked functions the library calls later, where `handler` would let a closure write.
- **Callbacks you pass are plain functions.** An action passed as `handler` is checked as an action; a plain closure
  is not checked beyond what any closure is.
- **A store's updater can have a name.** `setTodos((d) => { d.done := d.done + 1 })` writes the library's draft (a
  parameter declared `draft`). To share one change between handlers, name the closure and give the name to the setter:
  `bump = (d) => { d.done := d.done + 1 }`, then `setTodos(bump)` wherever it is needed. The name is used for
  nothing else (`DRAFT_ESCAPES`). Inside an updater the draft's own methods work as in JS (`d.items.push(x)`,
  `d.items.forEach((row) => { row.done := true })`), and whatever is read out of it to keep is a copy.
- **A loop over a draft visits what it held when the loop started.** `for (const t of d.items) { … }` is not
  JavaScript's `for … of`, which reads the list as it goes: a turn that pushes to `d.items` is not handed what it
  pushed, and one that removes a row still visits it. A loop's turn is a place of the draft (`t.done := true` writes
  the row).
- **A row of a draft is written where it is read.** A row found by a method is a copy once it has a name of its own
  (`let t = d.items.find((x) => x.id == id)`), so `t.done := true` would change nothing and is refused. Write the
  place: `let i = d.items.findIndex((x) => x.id == id); d.items[i].done := true`, or loop:
  `for (const t of d.items) { if (t.id == id) { t.done := true } }`.
- **A helper that changes a draft says so.** A JS function that changes the list it is given in place
  (`moveItem(list, from, to)`, a drag-and-drop library's `arrayMove`) declares that parameter `draft`:
  `export fn moveItem(draft list: any[], from: number, to: number): void`. Then `setBoard((d) => { moveItem(d.columns,
  0, 2) })` hands it the draft itself, and the store follows. Given anything else that is not its own to change — a
  source's list, a prop, the store outside its setter — the call is `MUTATION_IN_PLACE`. A JS function whose parameter
  is not marked is lent a copy of the draft, to read or to keep; in a development build a change it made to it is
  thrown when it returns, and the error says which word is missing.
- **What a library's value answers is its declaration's.** A table or a client is declared with the type of what the
  app reads of it: `createTable(…): { getPageCount: () => number; nextPage: () => void; getRowModel: () => { rows:
  { id: string }[] } } instantiates`. A method declared to answer nothing (`nextPage`) is called from a handler, one
  that answers a value is read where you like, and the table is a value you may hand to a component of your own.
  `rx-tsc` checks the declared type against the library's own. The components you give such a function (a column's
  cell) are checked each under a root of its own: a cell takes what it needs from the context the table hands it,
  not from a context of your app (until 2026-11-23 `renders` after the row said "where the table is bound"; one
  library wrote it, and it is refused now).
- **A store has one identity.** An `.rx` source of records is a Solid store: a write changes what it holds, not which
  object it is. A library that sees a change by identity (TanStack Table's `data`) is given a fresh list,
  `data: [...rows]`.
- **Without a declaration,** an import is io unless you import it `pure`, and `import pure` of a primitive is
  unchecked: the call is then an equation, re-run (and the primitive rebuilt) whenever an argument changes. Declare
  primitives instead.

## Methods, and a default export

A library's API is often an object. A method has a row of its own, written beside its object's (spec/09 MO-8t) — a
fn's row, with every word a fn has:

```rx
// rx-types/@kobalte/core/toast.d.rx                 // rx-types/solid-sonner.d.rx
export const toaster: typeof import("@kobalte/core/toast").toaster
export fn toaster.show(toast: Component<ToastComponentProps>): number renders(Toast.List)
export fn toaster.dismiss(id: number): number        export fn toast(message: View | (() => View)): string | number renders(Toaster)
export fn toaster.clear(): void                      export fn toast.success(message: View | (() => View)): string | number
```

`rx-declare` drafts them (io, as it drafts any fn: it never guesses `pure`). With the row, `toaster.show(Saved)` is a
call of that fn: io, so `{toast.success("saved")}` in a view is `IO_IN_REACTIVE` — it would show a toast each time the
view computes — and a component given to `toaster.show` is checked beneath `<Toast.List>`. A method with no row is read
by its type where a declaration gives one (`dismiss(id: number): void` answers nothing, so it is io), and a method of
an import with no declaration at all is io, as the import is. One rule comes with it: the object's name is the
import's alone in the module — a parameter or a loop's variable called `toaster` is `SHADOWED_IMPORT`.

This is for an object a library *exports*. A value your program makes (`router.navigate(…)`, a query client's
methods) is read by its declared type.

A module's default export is the export named `default`, and its row is named so (MO-8u):

```rx
// rx-types/solid-use/online-status.d.rx             // in your module
export pure fn default(): ref boolean                import { default as useOnlineStatus } from "solid-use/online-status"
```

## When no word says what a library does

A declaration has few words on purpose (spec/09 MO-8r): one is there only when more than one library needs it to be
used correctly. What a single package does, you say without one, in one of three ways.

- **Leave it undeclared.** An import with no row is io and can fail with `Error`: call it from a handler or an action,
  and TypeScript still types the call from the library's own `.d.ts`. A component you give such a function is checked
  under a root of its own (it must bring its own boundaries and contexts), which is also exactly right for a
  modal manager that mounts what it is given itself. (A library that renders it beneath a component of its own — a
  toaster's `<Toaster>`, a router's provider — says so, `renders(Toaster)`: *Components and routers*, below.)
- **A few lines of your own JavaScript, declared in the words there are.** A module beside your app (`./storage.js`
  with `./storage.d.rx`, and a `.d.ts` or TypeScript source for its types) turns the library's shape into one a row
  can say:

  ```js
  // a primitive that wraps a Solid signal: make the signal here
  import { createSignal } from "solid-js"
  import { makePersisted } from "@solid-primitives/storage"
  export const persisted = (init, options) => makePersisted(createSignal(init), options)
  // one function that reads and writes (an "atom"): a reader and a setter
  import atom from "solid-use/atom"
  export const createAtom = (init) => { const a = atom(init); return [() => a(), (v) => { a(v) }] }
  // a callback the library runs once, on the server, and that is impure on purpose: write it in JavaScript
  import useServerValue from "solid-use/server-value"
  export const useTicket = () => useServerValue(() => Math.random().toString(36).slice(2))
  ```

  ```rx
  export fn persisted(init: string, options?: { name?: string }): [ref string, (v: string) => void]
  export fn createAtom<T>(init: T): [ref T, (v: T) => void]
  export pure fn useTicket(): string
  ```

  `persisted` and `createAtom` make a signal: called where the component is made, an io row is all they need, and
  `pure` is false of them — `pure` lets a call into an equation, made again each time what it reads changes, and each
  time a new signal (spec/09 MO-15). Review 7's settings apps wrote `export pure fn persisted` from an earlier copy of this
  page and `import pure { persisted }`, and the development build tells the second (`FALSE_WORD`, MO-15d).

  The same module is where these go (each met in more than one library, none with a row of its own):

  ```js
  // a function the view calls, handed back by a primitive (a translator's `t`): give it as a field
  import { translator, resolveTemplate } from "@solid-primitives/i18n"
  export const createI18n = locale => ({ t: translator(() => dictionaries[locale()], resolveTemplate) })
  // one function that is the ref and the reading (a Wardic sensor): two names
  import { createHover } from "@wardic/solid"
  export const createHoverSensor = () => { const h = createHover(); return { ref: el => h(el), hovered: () => h() } }
  ```

  ```rx
  export pure fn createI18n(ref locale: "en" | "fr"): { t: (key: string, args?: Record<string, string>) => string } instantiates
  export pure fn createHoverSensor(): { ref: (element: Element) => void; hovered: ref boolean } instantiates
  ```

  A class a library exports needs no module of your own (10 SV-7a): `new Fuse(books, options)` is
  a call of its constructor, read by its row as a fn's call is — `rx-declare` drafts `export class Fuse<T>(…): Fuse<T>`,
  io until a word says otherwise, so it is made where an effect, a handler or an action runs, and in an equation it
  takes `import pure Fuse from "fuse.js"`, `extend pure class default` over the draft, or `instantiates` for one that
  lives with the component (`new ReactiveMap(initial)`, 09 MO-8z).

  `i18n.t("hello")` in the view is then a read: a function that is a *field* of a result and answers a value may be
  called anywhere, while a function a primitive hands back by itself (or as a tuple's part) is io — it is how a setter
  is told from a reader.

  A store whose plain field waits or throws where it is read goes the same way, a function a field:

  ```js
  import { useQuery as useLibraryQuery } from "@tanstack/solid-query"
  export const useQuery = options => { const q = useLibraryQuery(options); return { data: () => q.data, isFetching: () => q.isFetching, refetch: o => q.refetch(o) } }
  ```

  ```rx
  export context queryClient from "@tanstack/solid-query"
  export pure fn useQuery<T>(ref options: { queryKey: unknown[]; queryFn: () => Promise<T> }): { data: pending fails(Error) ref T; isFetching: ref boolean; refetch: () => Promise<unknown> } uses(queryClient)
  ```

  `data` says what the library's field does — it waits for the first answer and throws the query's error — so a read
  of `todos.data` with no `errored` region above it is refused, as a read of an `await` would be.

  **These rows are yours.** `rx-declare ./query.js` drafts what the module's code proves; `pending fails(Error)` and the
  context are what you know of the library, and `rx-verify` runs them.

  **Your wrapper still needs the library's provider, and says so.** `export context queryClient from
  "@tanstack/solid-query"` names the context that package's declaration declares, so `uses(queryClient)` on your hook
  is the library's context: the hook outside `<QueryClientProvider>` is `CONTEXT_NOT_FOUND`, as the library's own is.
  The same line lets a component of yours that renders the library's provider say `provides(…)` of it. The module
  you name must be declared (your `rx-types/`, or the package's own `.d.rx`) and declare that context.

- **The library's own types.** A row restates no more of a type than its words need: props can be the library's type
  (`props: DialogProps & { onOpenChange?: handler (…) => void }`), a result its name, and of several signatures one.
  `rx-tsc` checks your calls against the library's `.d.ts`, not against the row.

Two things the language says itself. A method of a library's object that makes its value once is read once with
`peek`: `createRouter({ routeTree: peek rootRoute.addChildren([indexRoute, personRoute]) })` (without it the checker
cannot know the answer never changes, `SNAPSHOT_ARGUMENT`). And an object of components exported under a small letter
(Motion's `motion`, Wardic's `wardic`) is imported under a capital — `import { wardic as Wardic }`, then
`<Wardic.div>` — because a tag is a component's by its capital; `<wardic.div>` is refused, with that spelling.

## Callbacks the checker can't see

An effect that sets up a timer, a listener or an observer, and whose callback writes what the effect reads, is a clock
or an event — unless the callback runs now, as part of the effect's run, which is a loop (`EFFECT_WRITES_OWN_SOURCE`,
spec/02 C-3). The checker counts a function as running now unless something says it runs later: what JavaScript does
with a function it is given is not in your module. Three things say it.

1. **The platform's own calls are the language's.** `setTimeout`, `setInterval`, `requestAnimationFrame`,
   `requestIdleCallback`, `new IntersectionObserver(…)`, `new ResizeObserver(…)`, `new PerformanceObserver(…)` and a
   listener given to any value's `addEventListener` run their callback later — in a later task, a frame, or when the
   event happens — and the checker knows it (spec/10 SV-7a). `new AbortController()` is there to stop a listener:

   ```rx
   import { doc } from "./dom.js"   // export const doc = () => document  (the page's own objects stay JavaScript's)
   export default component App() {
     source index := 0
     source open := false
     effect (index) { let t = setTimeout(() => { index := i => (i + 1) % 3 }, 200); return () => { clearTimeout(t) } }
     effect (open) {
       if ($0) {
         let ac = new AbortController()
         doc().addEventListener("keydown", (e: KeyboardEvent) => { if (e.key == "Escape") { open := false } }, { signal: ac.signal })
         return () => { ac.abort() }
       }
     }
     <p>{index} {open ? "open" : "closed"}</p>
   }
   ```

   `queueMicrotask`, a `MutationObserver` and a promise's `then`, `catch` and `finally` run theirs in a microtask,
   before the page renders again: writing the effect's own input there freezes the page, so the checker counts them as
   part of the run (a constant written there is fine). Where a value is loaded, an async equation says it
   (`latest = await check(version)`), not a `.then` in an effect.
2. **A declaration that says `handler`.** A function of a JavaScript module whose parameter its `.d.rx` row marks
   `handler` runs that callback later: `export fn every(ms: number, f: handler () => void): () => void`. For a package
   that rx-tsc drafts and that could not prove it, say it over the draft with an `extend` row in `rx-types/` (above).
3. **`rx-declare` for a module of your own.** A helper module with no `.d.rx` (`./util.js`, typed by a `.d.ts` or not)
   is not drafted by rx-tsc; `npx rx-declare ./util.js --out ./util.d.rx` reads its code and writes the rows, with
   `handler` where the code proves it (a timer's, a listener's, an observer's callback). The checker's message, when
   it counted a callback of such a module as running now, gives that command with the module's own path.

`@reactivescript/std` (this repository's `std/`) is a set of such helpers already declared — `after`, `every`
(`std/time`), `on`, `onWindow`, `onDocument`, `onFrame`, `onIntersect`, `onResize` (`std/browser`), each answering
what stops it, each callback `handler`. It is not published; use it from a checkout, `npm install <path>/std`, and
import `@reactivescript/std/time`: both checkers read its rows from the install. (Its `soon` and `onMutation` call back
in a microtask, so their rows do not say `handler`: a write there of the effect's own input is part of the run, as
spec/archive/known-limits-2026-11-29.md, R8, says.) `@reactivescript/std/platform` gives the platform's own objects and
calls by their own names, so a handler's line stays as written: `window`, `document`, `location`, `history`,
`navigator`, the two storages (`export client const`: read in a handler, an action or an effect's apply block), `fetch`,
`crypto`, `performance`, `Promise`, `structuredClone`, the classes `URL`, `URLSearchParams`, `Map`, `Set`, `FormData`,
`Headers` (io), and `encodeURIComponent` and its kin (`pure`). `UNBOUND` on one of those names prints its import
(spec/10 SV-7f).

## Components and routers

A Solid component from JS is declared the same way, with its props as TypeScript types. A function that hands back a
component (a router's `createRouter`) is declared with `Component` as its result:

```rx
// router.d.rx, beside router.js: export { createRouter, useParams, useNavigate } from "@solidjs/router"
export type RouteDefinition = { path?: string; component?: Component; children?: RouteDefinition[] }
export context router
export pure fn createRouter(config: { routes: RouteDefinition[] }): Component provides(router) nests(children in component)
export pure fn useParams(): Record<string, string> uses(router)
export pure fn useNavigate(): (to: string) => void uses(router)

// ui.d.rx, beside ui.js
export component Shell(props: { header?: Component; children?: View })
```

```rx
import { createRouter, useParams } from "./router.js"
import { fetchUser } from "./users.js"

component Home() { <h1>Home</h1> }
component User() {
  params = useParams()                 // the router's store: params.id follows the URL
  user = await fetchUser(params.id)    // asked again when the param changes
  loading fallback { <p>Loading…</p> } { <h1>{user.name}</h1> }
}
Router = createRouter({ routes: [{ path: "/", component: Home }, { path: "/users/:id", component: User }] })

export default component App() {
  errored fallback(e) { <p>{e.message}</p> } {
    <nav><a href="/">Home</a> <a href="/users/1">Ada</a></nav>   // plain links: the router handles their clicks
    <Router />
  }
}
```

- **A component is a value only where JS takes one:** in a factory's arguments (`component: Home`), or on a JS
  component's prop typed `Component` (`<Shell header={Title} />`) — or holding one in a record or a list, in the
  literal you write there (`<Markdown builtins={{ Heading: Heading }}>`, `<Tabs panels={[First, Second]} />`): each is
  checked as applied beneath that component. The record may have a name, at the module's top or in a component
  (`builtins = { Heading: Heading, Paragraph: Paragraph }`, then `<Markdown builtins={builtins}>`), as long as every
  mention of that name is such a prop: read anywhere else (`builtins.Heading`), exported, or computed (`wide ? [A, B] :
  [A]`), it is a value again. Given to any other JS call, it is checked under a root of its own, with
  nothing above the call credited (MO-11s), unless the fn's row says where the library renders it (next); applied
  nowhere else, it is `COMPONENT_AS_VALUE`.
- **A component a library renders later, beneath one of its own.** A toaster is given a toast in a handler and renders
  it in its `<Toaster>`; a router is given a page by `createRoute` and renders it in its provider. The row names that
  component, which the same declaration declares:

  ```rx
  // rx-types/solid-sonner.d.rx
  export component Toaster(props: ToasterProps)
  export fn toast(message: View | (() => View), data?: ExternalToast): string | number renders(Toaster)
  ```

  ```rx
  import { Toaster, toast } from "solid-sonner"
  context accent: string
  component Saved() { <b class={use accent}>saved</b> }
  export default component App() {
    provide accent = "dark"
    <button onClick={() => { toast(Saved) }}>save</button>
    <Toaster />                       // Saved is checked here: `accent` is above it
  }
  ```

  The component is checked among `<Toaster>`'s children, at every place your program applies it — in whichever module
  — with what is above each: move the `provide` beside the toaster and `toast(Saved)` is `CONTEXT_NOT_FOUND`, on the
  line of the call. With no `<Toaster>` anywhere, the component is held to what `Toaster` itself uses and provides.
  A `<Toaster />` in a layout that a router renders is where the router's provider is: what you provide above the
  provider is above the layout, and so above the toaster.
  `rx-declare` asks it of a function that is given a component and does not call it while it runs; the word is yours to
  write. Where the
  library's function is a method of an object, the method has a row of its own (*Methods*, below): `export fn
  toaster.show(toast: Component<ToastComponentProps>): number renders(Toast.List)`, and you call the library's
  `toaster.show(Saved)` as its documentation does (`bench/tasks/kobalte-toast`: no word by hand, and no module of the
  app's own). A library that *calls* what it is given with no owner at all (sonner's
  `toast.custom(fn)`) is another matter: nothing your component reads from above is there (in development Solid
  throws `NoOwnerError` from `useContext`), and nothing it makes is cleaned up. No row describes that; `rx-verify`
  reports it.
- **Each component you hand over is checked as if it were applied there:** its failures need an `errored` above
  `<Router />` (or inside the page), the contexts it uses need a `provide` above `<Router />`, and in a client-only
  app its first load needs a `loading` above it.
- **Layouts count for their nested routes** when the factory is declared `nests(children in component)`: a route
  under a record's `children` is checked inside that record's `component`, so an `errored` or `provide` the layout
  puts above `props.children` covers it. Without the word, put them above `<Router />`.
- **A router can live in its own module.** `export Router = createRouter(…)` exports it; whoever applies `<Router />`
  gets its pages' needs through its signature, so the `errored` or `provide` they need goes above `<Router />` there.
- **A router whose routes are values.** TanStack Router builds its tree from values (`createRoute({ getParentRoute,
  component })`, `createRouter({ routeTree })`, `<RouterProvider router={…} />`) and renders a page at its parent's
  `<Outlet />`. Its rows say where the pages render — `createRoute(…) renders(RouterProvider)`, drafted by
  `rx-declare` — so you write the tree with the library's own functions, the route types register your router (a link
  to no route is a type error), and every page is checked beneath the provider: the router's hooks are found, and what
  you provide or catch above `<RouterProvider>` reaches it (`bench/tasks/router-code-routes`). What the word does not
  say is the tree's nesting: by itself it has pages checked side by side beneath the provider. Which page is whose
  child is the router's knowledge, and **`host.d.rx` is read off the router you export** (spec/09 MO-14g, MO-14h):

  ```sh
  npx rx-declare --host --routes src/main.rx src/main.rx --out src/host.d.rx   # the module that exports the router, then the entry
  ```

  `rx-declare` compiles that module, runs it, and asks the router object for its tree; the declaration places `Home`
  and `Person` among `Root`'s children, and they are checked there — so a root layout's `errored` and `loading` around
  its `<Outlet />` hold its pages, as TanStack's own documentation writes a layout. Export the route components (the
  declaration imports them by name) and the router; the file is kept true as any derived one is (`HOST_VIEW_STALE`
  when a route is added and it is not written again). It needs `@happy-dom/global-registrator` in the project, as
  `rx-verify --dom` does (`bench/tasks/router-code-routes`). Without a host declaration a page holds its own
  failure, or the region goes above the provider.
  (`renders(later)`, a prop's `renders`, `nests(component under parent)` and `outlet`, which followed the route values
  to the provider, stay refused by name.) A tree may also be written as records and given
  to a few lines of JavaScript that build the library's routes from them, in the shape above:

  ```js
  // routes.js
  import { createComponent } from "solid-js"
  import { createRootRoute, createRoute, createRouter, RouterProvider, Outlet } from "@tanstack/solid-router"
  export function createAppRouter(tree) {
    const route = (record, parent) => {
      const component = () => createComponent(record.component, { get children() { return createComponent(Outlet, {}) } })
      const made = parent ? createRoute({ getParentRoute: () => parent, path: record.path, component }) : createRootRoute({ component })
      return record.children?.length ? made.addChildren(record.children.map(child => route(child, made))) : made
    }
    const router = createRouter({ routeTree: route(tree) })
    return () => createComponent(RouterProvider, { router })
  }
  ```

  ```rx
  // routes.d.rx
  export context router from "@tanstack/solid-router"
  export type RouteRecord = import("./routes.js").RouteRecord
  export pure fn createAppRouter(tree: RouteRecord): Component provides(router) nests(children in component)
  ```

  A layout renders its pages as `props.children`, the library's hooks (`useParams`, `<Link>`) are imported from the
  package as usual, and every check above holds: a page's failure needs the layout's `errored` around its children, a
  hook outside `<AppRouter />` is `CONTEXT_NOT_FOUND`. What it gives up is TanStack's registered route types (a link
  to no route is no longer a type error): they need the router's own value to name its type. A route tree kept in
  TypeScript — a file-based router's — keeps them, and keeps the layouts' checks too once you say what the router
  does with your pages: *File-based routers*, below.
- **A provider can be wrapped.** The made router is a component: your app's frame takes it as its children
  (`<Shell title="Directory"><AppRouter /></Shell>`), and the pages are checked under what `Shell` puts around
  `props.children`. (With a router built in JavaScript, name your app's component in `host.d.rx`: *File-based
  routers*, below.)
- **Say which context a hook needs.** `export context router` names the library's context; `uses(router)` on a hook
  makes a call with no router above it `CONTEXT_NOT_FOUND`, instead of a run-time throw, and `provides(router)` on
  `createRouter` (or on a provider component) says where it comes from. A hook that uses a context is called once, where
  it is bound, so `instantiates` is implied.
- **A JS import you apply must be declared.** Without `export component X(…)` in its `.d.rx`, `<X />` is
  `UNKNOWN_COMPONENT`.

### File-based routers

A file-based router finds its route files itself: a generated route tree, or a manifest of the routes directory,
imports each file's component and renders it under the router's provider, inside the layout its file name puts it
in. No `.rx` module applies your pages, so nothing in `.rx` shows the checker what is above them — and a component
JavaScript renders is checked as if nothing were (a root of its own): a page that leaves its failure to its
layout's `errored` region, or calls `useParams`, is refused. Say what the router does, once, in `host.d.rx` (spec/09
MO-14), in the folder of your `.rx` modules or one above it:

```rx
// src/host.d.rx
import { Layout, Home, Person } from "./pages.rx"
export context router from "@tanstack/solid-router"
export default component provides(router) nests(children in component) = [
  { component: Layout, children: [{ component: Home }, { component: Person }] }
]
```

**You do not write this file either: it is read off the router** (spec/09 MO-14g). The router has the tree — the
file it generates, or the directory it scans — and `rx-declare` writes the declaration from it:

```sh
npx vite build                                                        # the router's plugin writes its tree first
npx rx-declare --host --routes src/routeTree.gen.ts src/main.rx --out src/host.d.rx   # TanStack Router, TanStack Start
npx rx-declare --host --routes src/routes src/App.rx --out src/host.d.rx              # filesystem-routing: the routes directory
```

The first line of the file it writes records where it came from (`//@ routes ./routeTree.gen.ts ./main.rx`), and
from then on the file is that tree's: the dev server writes it again when a route file is added, moved or deleted; `rx-tsc`,
`rx-verify` and a build refuse it once it has fallen behind (`HOST_VIEW_STALE`, saying which route and where;
`rx-declare --host --sync src/host.d.rx` writes it again, `--check` only asks). The `.rx` module named after the
source is your entry, where it is `.rx`: its component goes around the routes, with the component of your own it
renders them through (the one from the module that imports the tree) and the router's outlet where a layout uses it.
What follows is what the file says, for when you read one — or write one for a host no reader knows (a JSON tree,
`[{ "file": "./pages/home.rx", "children": [...] }]`, is read too).

A layout does not have to write the router's outlet itself. `Root` may apply `<Frame />`, a component of yours in
another module, with `<Outlet />` inside it: the pages are checked at that outlet, under what the frame has around it
and what the layout has around the frame (spec/09 MO-14f; `bench/tasks/router-rx-routes`). The same holds for your
entry and the router's component (`<App>` applies `<Shell />`, which applies `<AppRouter />`).

It imports the components the host renders, as an `.rx` module would, and states the view the host makes of them
in the words a factory's row has: `provides(router)`, what it provides to all of them, and `nests(children in
component)`, that a record's `children` are rendered among its `component`'s children. The checker walks that view
as your app's: `Person` is checked among `Layout`'s children, under the router. A layout with no `errored` region
around `{props.children}` is then `UNHANDLED_FAILURE` — reported on `host.d.rx`, at the view, naming the page's read
(`person.name at pages.rx:23`) — and a hook in a component the view does not name is still `CONTEXT_NOT_FOUND` in a
whole-program build, since JavaScript may render that one anywhere.

- **TanStack Router, with `.rx` route files** — the native shape, on a fork for now. The generator as released takes
  `.ts`, `.tsx`, `.js`, `.jsx` and `.vue` files and reads a route file as JavaScript. One option changes that:
  `routeComponentExtensions`, which is not upstream yet (`github.com/yumemi-thomas/router`, branch `rx-route-files`).
  With it a route file is its component:

  ```ts
  // vite.config.ts
  tanstackRouter({ target: "solid", routeComponentExtensions: { ".rx": "?rx-page" } })
  ```

  ```rx
  // src/routes/people.$id.rx
  import { useParams } from "@tanstack/solid-router"
  import { fetchPerson } from "../people.js"
  export default component Person() {
    params = useParams({ from: "/people/$id" })
    person = await fetchPerson(params.id)
    <h1>{person.name}</h1>
  }
  ```

  The generator writes the route objects itself into `routeTree.gen.ts`, importing each file's default component as
  a page (`?rx-page`), so links and hooks are typed by the tree as ever, and `host.d.rx` is derived from that tree
  (`bench/tasks/router-rx-routes`, which installs the fork's two packages from tarballs: its `vendor/README.md` says
  which commit and how they were built).

  A route's options — its loader, the search it validates, what runs before it loads — are in the same file, with the
  fork's second option, `routeComponentOptionsExport: "route"`. The file exports a record of functions, and the
  generator spreads it into the route it writes (spec/11 CP-4d):

  ```rx
  // src/routes/index.rx
  import { useLoaderData } from "@tanstack/solid-router"
  import { fetchPeople } from "../people.js"
  export route = {
    loader: () => fetchPeople()
  }
  export default component Home() {
    people = useLoaderData({ from: "/" })          // typed by the loader above, through the generated tree
    <ul>{for p in people { <li>{p.name}</li> }}</ul>
  }
  ```

  The functions are an equation's value, so they are pure: a loader asks (`fetchPeople` is a `pure` import, or a
  server fn); one that does something, `() => log("home")`, is `IO_IN_REACTIVE`. `validateSearch: (search:
  Record<string, unknown>) => ({ tab: … })` types `useSearch({ from })` in the page and the `search` every `<Link>`
  to the route must give. A route's own components (`errorComponent`, `pendingComponent`) are not part of the
  record: a failure and a wait are held by regions, in the layout or the page.
- **TanStack Router and TanStack Start, as released: the fallback.** A route file is a few lines of TSX that hand the
  route a component of yours. (No option of the released generator changes that: a virtual route config may name any
  file, and the generator then parses it as JavaScript.)

  ```tsx
  // src/routes/__root.tsx
  import { createRootRoute } from "@tanstack/solid-router";
  import { Layout } from "../pages.rx?rx-lib";
  export const Route = createRootRoute({ component: Layout });
  ```

  ```tsx
  // src/routes/people.$id.tsx
  import { createFileRoute } from "@tanstack/solid-router";
  import { Person } from "../pages.rx?rx-lib";
  export const Route = createFileRoute("/people/$id")({ component: Person });
  ```

  The layout renders its pages with the router's `<Outlet />`, as TanStack's documentation writes one — see *What
  the router renders through*, below, for the line `host.d.rx` needs for it. (A route file may also pass the outlet
  as the layout's children, `component: () => <Layout><Outlet /></Layout>`, to a layout written with
  `props.children`: `bench/tasks/start-route` does.) The generated `routeTree.gen.ts` registers the router as usual,
  so `<Link to="/peeple/$id">` and `useParams({ from: "/person/$id" })` in `pages.rx` are type errors
  (`examples/tanstack` and `bench/tasks/router-provider`, apps whose entry is `.rx` and whose router is a TSX
  module's component; `bench/tasks/start-route`, served and hydrated by Start).
- **File-system routes on `@solidjs/router`** (`filesystem-routing`: SolidStart's conventions as a package, for
  Solid 2). The route files themselves are `.rx`: the scanner takes the extension, and each file is imported as its
  page, its default component (`?rx-page`):

  ```ts
  // vite.config.ts
  fileRoutes({ extensions: ["rx"], types: "src/file-routes.d.ts",
    toRoute: (src, router) => ({ path: router.toPath(src), page: true, $component: { src: `${src}?rx-page`, pick: ["default"] }, $$route: undefined }) })
  ```

  ```rx
  // src/routes/(app)/people/[id].rx
  import { useParams } from "@solidjs/router"
  import { getPerson } from "../../../people.js"
  export default component Person() {
    params = useParams()
    person = await getPerson(params.id ?? "")
    <h1>{person.name}</h1>
  }
  ```

  `$$route: undefined` leaves out what a route file exports for the router besides its page: a page with
  `export route = { preload: (args: RoutePreloadFuncArgs) => getPerson(args.params.id ?? "") }` needs
  `$$route: { src: \`${src}?rx-page\`, pick: ["route"] }`, or its preload is dropped without a word (a newcomer's port,
  2026-11-29). That asks for the route file's record alone, as SolidStart's `?pick=route` does: a route-only module of
  the page, the record and the fns, types and imports it names, without the page's components, which stay in the page's
  own chunk (spec/11 CP-4d; the HackerNews port's client entry 18.85 kB with the whole page, 13.63 kB with the record
  alone). A route file with no `route` gives the router none, so the same `toRoute` serves every file. The record is a
  module of its own, so it names nothing the page's instance holds — a source, an equation, a server fn of the page:
  call what it needs from a module of its own (`../api.rx`), which is one instance for the record and the page.

  `host.d.rx` imports each route file's page by its name (`import { Person } from "./routes/(app)/people/[id].rx"`).
  With the declaration there, a route file's default component is not a mounted view: it is the host's to render.
  The plugin's `types` option writes the manifest as a literal tuple, which types the router's `paths`:
  `paths.person("9")` in a layout is a type error (`bench/tasks/file-routes`).

  `rx-declare --host --routes src/routes src/main.rx` reads that directory with the package's own convention. A
  convention of your own — a `toPath`, a `toRoute` that leaves files out, `FlatFileSystemRouter` — is the router's to
  say, so write the router once, as a module, and give the same object to the plugin and to the tool:

  ```js
  // src/routes.config.js
  import { fileURLToPath } from "node:url";
  import { PageFileSystemRouter, routePathFromFile } from "filesystem-routing";
  export default new PageFileSystemRouter({
    dir: fileURLToPath(new URL("./routes", import.meta.url)), extensions: ["rx"],
    toPath: file => routePathFromFile(file.replace("/(app)/people/", "/people/")),   // these pages sit outside the (app) layout
    toRoute: (src, router) => ({ path: router.toPath(src), page: true, $component: { src: `${src}?rx-page`, pick: ["default"] }, $$route: undefined }),
  });
  ```

  ```ts
  // vite.config.ts                                       # and: rx-declare --host --routes src/routes.config.js src/main.rx
  import router from "./src/routes.config.js";
  fileRoutes({ router, types: "src/file-routes.d.ts" })
  ```

  The declaration's first line then names the module (`//@ routes ./routes.config.js ./main.rx`), and the tool asks
  the router for its routes: nothing of the convention is computed a second time. A directory named under a Vite
  config that sets `toPath`, `router` or `routers` inline is refused with those words — it would be read with a
  convention the app does not have.
- **Solid's start mode** — server rendering and hydration with nothing but Solid's Vite plugin. SolidStart is not
  needed on Solid 2 (and `@solidjs/start` 2 still asks for Solid 1.9): `@solidjs/vite-plugin` 3 has Start as a mode,
  which owns the entries, the dev server's render and the build. An app is its root component and its routes — no
  `index.html`, no mount file, no server file:

  ```ts
  // vite.config.ts
  export default defineConfig({ plugins: [
    fileRoutes({ extensions: ["rx"], types: "src/file-routes.d.ts", toRoute: /* as above */ }),
    // `vite` renders each request; `vite build`, then `node dist/server/node.js`. The root is the .rx file itself,
    // said once: start mode imports the file it is given, and the front end compiles that file as a page
    solid({ ssr: true, serverFunctions: true, start: { app, nodeServer: true }, frontends: { ".rx": rx({ pages: [app] }) } }),
  ] })                                                      // const app = "src/App.rx"; import rx from "@reactivescript/compiler/vite" (its default export)
  ```

  `serverFunctions: true` turns on Solid's server-function pass, which makes each `server fn` a request to the server
  in the browser's build (spec/12 SF-7a). It is off by default in Solid's plugin, in start mode and in a client-only
  app (`solid({ serverFunctions: true })`) alike: with it off, a module that declares a `server fn` fails the build —
  and the dev server refuses to serve it to the browser — naming the fn and this option, since its body, and the
  server-only modules it imports, would otherwise ship to the browser and run there. A request to a server fn runs in
  an app of its own request (each request its own, whatever page the server rendered before), so a page reached by a
  link and a client-only app call it as a served page does (`compiler/test/server-fns.mjs`).

  *What a server fn's failure tells the browser.* A failure of a class the program declares (`error RoleLocked(role:
  string) => …`, `throw RoleLocked(r)` in the body) reaches the client as itself: its class, its message, its fields,
  and a typed boundary or `catch (e: RoleLocked)` discharges it. Anything else — `throw new Error("the owner's role
  cannot change")`, a panic, a rejection of a JS module with no declared class — reaches it as Solid's generic error, an
  `Error` whose message is `Internal Server Error`: the server keeps what its own failures say (spec/10 SV-5b, SV-5c). A
  message the user is meant to read is a declared class.

  *A client-only app's server fns*, in production: `vite` answers them from the dev server, but `vite build` of
  `solid({ serverFunctions: true })` makes the client's files and no server, and `vite preview` serves those files
  alone — every call answers 404 (the build says so when it lowers a server fn for the browser). Build Solid's client
  start mode instead, which makes a server that serves the client's files (with an `index.html` fallback) and answers
  the calls; its entry mounts the app (start mode writes its own `index.html`, with no `#app`):

  ```js
  // vite.config.js
  export default defineConfig({ plugins: [solid({ serverFunctions: true, start: { nodeServer: true } })] });
  // src/entry-client.js
  import { createApp } from "@reactivescript/runtime";
  import main from "./app.rx";
  const app = createApp({ root: document.body.appendChild(document.createElement("div")) });
  app.mount(main(app));
  ```

  then `vite build` and `node dist/server/node.js` (`PORT`, `HOST`). A server of your own mounts Solid's handler
  instead (`virtual:solid-server-function-handler`, its `handleServerFunctionRequest(request)`, on `/_server`).

  The router's cache over a server fn is the wrapper it is in Solid (spec/12 SF-1d): `server fn (…) { … }` is also an
  expression, and `query` is applied to it where it is declared, once, as the module loads —

  ```rx
  // src/api.rx
  import pure { query } from "@solidjs/router"
  import { fetchStories } from "./hn.ts"             // server-only: hn.d.rx declares it `server pure fn`
  import { StoryTypes } from "./types.ts"
  export getStories = query(server fn (kind: StoryTypes, page: number) {
    let stories = await fetchStories(kind, page)
    return stories
  }, "stories")
  ```

  `getStories` is the server fn `query` answers, with the body's rows (here a loader), so a page imports it from
  `./api.rx` and asks it as it would the server fn itself — `stories = await getStories(kind, page)` — and a route's
  `export route = { preload: … }` calls it the same way. The router keeps each answer: Back, a link to a page already
  seen and a preload followed by its page are answered from its cache, with no request, and `query` makes each call a
  GET. `import pure` is the wrapper's word, the import's (with a declaration of the router kept in `rx-types/`, its row
  says `pure fn query`). The data layer stays `.rx`: no JavaScript module of server functions, and no `.d.rx` for one
  (the HackerNews port, spec/archive/newcomer-port-2026-11-29.md).

  ```rx
  // src/App.rx
  import { Router } from "./router.ts"
  export default component App() {
    provide team = { name: "Directory" }
    loading fallback { <p>loading…</p> } { <Router /> }
  }
  ```

  The routes are the `.rx` files of `src/routes`, as above, and `host.d.rx` is derived from that directory, in two
  steps: first the router's own module, which the root applies, gets its declaration, then the host's is read off the
  routes (until it is there, a page that reads a context the root provides is `CONTEXT_NOT_FOUND`, and the message
  says so):

  ```sh
  npx vite build                                               # filesystem-routing writes src/file-routes.d.ts
  npx rx-declare ./src/router.ts --out src/router.d.rx         # the module that makes the router (`createRouter`)
  npx rx-declare --host --routes src/routes src/App.rx --out src/host.d.rx
  ```

  The draft of `router.d.rx` says what the code proves. A hook of the router read above `<Router />` (`useParams()` in
  the root) is refused only where the router's component is declared `provides(router)` and the hook `uses(router)`
  (`bench/tasks/start-mode` writes both by hand): the router's code hands what it is given to components of its own
  before its provider renders it, which the reading does not follow, so no draft says it. Each request is rendered on the server, streamed, and
  hydrated (`bench/tasks/start-mode`). The app lists `@reactivescript/compiler` and nothing else of ReactiveScript's:
  the runtime is the compiler's dependency, and Solid's plugin — which under the dev server loads with your app's
  copy of Solid every package that runs on Solid — reaches it through the compiler's `package.json`. (An app that
  lists neither, with both installed all the same, gets a runtime on Node's copy of Solid: the first `provide` says
  so, and what to list.)

  `refresh` over a library's cached loader asks the loader again, and the library answers from its cache: `refresh
  person` over `@solidjs/router`'s `query(getPerson, "person")` calls `getPerson` and gets the cached answer back,
  with no request. To have the router fetch again — after a write, or to retry — say so to its cache:
  `revalidate("person")` (or `revalidate(getPerson.keyFor(id))` for one entry), declared in the router's `.d.rx` as
  the io it is (`bench/tasks/router-data`). A `server fn` question that no `query` wraps has no such cache: `refresh
  user` re-asks it over the wire, and so does Back.

For a host with no tree to read, `rx-declare --host src/pages.rx` (or the route files) drafts what it can: the
imports, the contexts those modules' imports are declared to use, and a view with every component at the top; which
page is in which layout is then yours to write. Either way, run it with `rx-verify --dom src/host.d.rx`: a probe
beside it (`host.probe.mjs`) builds the host's view out of recording components, and each page must render inside
its declared layout, with the router's hook working in each (`uses`). For a derived declaration the probe is handed
the routes — `scene(rx, h, routes)`, each with its path and its recording component, and `act(rx, h, route)` called
for each page — so it makes the router's objects from them and names no route itself:

```js
// src/host.probe.mjs (TanStack Router)
export const scene = (rx, h, routes) => {
  const shown = node => node.children.length ? () => h.s.createComponent(node.component, { get children() { return h.s.createComponent(rx.Outlet, {}); } }) : node.component;
  const make = (node, parent) => {
    const route = parent ? createRoute({ getParentRoute: () => parent, path: node.path, component: shown(node) }) : createRootRoute({ component: shown(node) });
    if (node.children.length) route.addChildren(node.children.map(child => make(child, route)));
    return route;
  };
  router = createRouter({ routeTree: make(routes[0]), history: createMemoryHistory({ initialEntries: ["/"] }) });
  return () => h.s.createComponent(rx.App, { get children() { return h.s.createComponent(rx.AppRouter, {}); } });
};
export const act = (rx, h, route) => router.navigate({ to: route.path.replace(/\$\w+/g, "1") });
```

**What the router renders through** (spec/09 MO-14f). A component renders the records nested in it *among its
children*, and an `.rx` component has two ways to say where those are. One is `{props.children}`. The other is a
component of the router's own that it applies: a TanStack layout's `<Outlet />`, or — when your app's entry is `.rx`
— the router's component itself (`<AppRouter />`, `<Router />`). Those are JavaScript, so `host.d.rx` says which
they are by importing them, and names your entry's component around the rest:

```rx
// src/main.rx — the app's own component: what every page shares, around the router's
import { AppRouter } from "./router.tsx"
import { team } from "./team.rx"
export default component App() {
  provide team = { name: "Directory" }
  <header>Directory</header>
  <AppRouter />
}
```

```rx
// src/pages.rx
export component Root() {
  <nav>…</nav>
  errored fallback(e: NotFound) { <p>{e.message}</p> } { <main><Outlet /></main> }
}
```

```rx
// src/router.d.rx, beside router.tsx: the library's <RouterProvider> with your router — rx-declare ./router.tsx
// drafts both rows (the component renders the provider and nothing else, so it takes its word)
export context router from "@tanstack/solid-router"
export component AppRouter(props: {}) provides(router)
```

```rx
// src/host.d.rx
import { App } from "./main.rx"
import { Root, Home, Person } from "./pages.rx"
import { AppRouter } from "./router.tsx"
import { Outlet } from "@tanstack/solid-router"
export default component nests(children in component) = [
  { component: App, children: [{ component: Root, children: [{ component: Home }, { component: Person }] }] }
]
```

The root layout is checked where `App` applies `<AppRouter />`, the pages where `Root` applies `<Outlet />`: a page
may read the context `App` provides, and its failure needs a region around the outlet (or around the router's
component, in `App`). The router's own context is `AppRouter`'s to provide, by its row — the view has no
`provides(router)` — so a hook in `App` above the router is still `CONTEXT_NOT_FOUND`. With `@solidjs/router`, a
layout takes `props.children` and only the entry needs the import (`import { Router } from "./router.ts"`:
`bench/tasks/file-routes`).

A component the view gives children that renders none — a layout that forgot `{props.children}`, an outlet the
declaration does not import — is `NESTED_NOT_RENDERED`. A component of the router's that another component applies
for the layout (`<Frame />` around the outlet, inside `Root`) is that component's: write `<Frame><Outlet /></Frame>`.
In the probe, give each such component as `through.Outlet` and apply `rx.Outlet` in the scene where your component
applies the real one; `rx-verify` holds that a page renders inside it. And strict mode (`rx-tsc --rx-strict`) asks
for `host.d.rx`'s record as it does for any declaration's.

An `.rx` entry the view does not name credits nothing to a page: its regions and provisions are its own.

### An element in a prop

Solid's JSX puts an element in a prop: `<Show fallback={<p>none</p>}>`, a list's `fallback`, a kit's `icon`. In `.rx`
markup is written in a view, so the element is a component of yours, given to the prop by its name:

```rx
component Nobody() {
  <li>nobody yet</li>
}
<Key each={people} by="id" fallback={Nobody}>{view (person) { <li>{person().name}</li> }}</Key>
<ClientOnly fallback={Measuring}><Chart /></ClientOnly>
```

The declaration says which props take one: a prop typed `View` (`fallback?: View`, `icon?: string | View`), other than
`children`. The component is applied there with no arguments — it is `fallback={<Nobody />}` — so it is checked as the
library's children are: under what the library's component provides, above what it catches. It is given no props (one
it requires is a type error on its name), and it is given by name: `fallback={Nobody()}` and `fallback={ok ? A : B}`
are `COMPONENT_AS_VALUE`. A string is still a view: `fallback="none"`. `rx-declare` drafts such props for you; for a
library whose props are a type of its own, they are in the record after it (`props: ClientOnlyProps & { fallback?:
View }`).

### Render props

A component that calls its children for each thing it renders (a virtual list, a headless table) declares `children`
as a function giving a `View`, and `.rx` passes a view lambda as its only child:

```rx
// virtual.d.rx
export component VirtualList(props: { items: any[]; height?: number; children: (item: any, index: number) => View })
```

```rx
<VirtualList items={rows} height={300}>
  {view (row, i) {
    mark = i == picked ? " ✓" : ""
    <button onClick={() => { picked := i }}>{row}{mark}</button>
  }}
</VirtualList>
```

`row` and `i` are what the component passes on each call. The body is checked as the component's children are: a
failure in it needs an `errored` above `<VirtualList>`, a context it uses a `provide` above it. With the component's
`.d.ts`, `rx-tsc` types `row` from `items`.

### Typed params

A page declares the params it reads as a prop, and the route table names it through the router's `defineRoute`, whose
type gives each route's component the params its path supplies:

```rx
// router.d.rx: the router's own types, and defineRoute's type parameter, as TypeScript text
export type RouteParams<S> = import("@solidjs/router").RouteParams<S>
export type RouteDefinition = import("@solidjs/router").RouteDefinition
export pure fn defineRoute<const S extends string | readonly string[]>(route: { path: S; component?: Component<{ params: RouteParams<S>; children?: View }>; children?: RouteDefinition[] }): RouteDefinition
```

```rx
component Person(props: { params: { id: string } }) {
  person = await fetchPerson(props.params.id)        // id: string, not string | undefined
  …
}
Router = createRouter({ routes: [defineRoute({ path: "/people/:id", component: Person })] })
```

`rx-tsc` reads a JS module's types from its `.d.ts` when it has one (else from its `.d.rx`), so for the router's own
inference put one beside the re-export (`router.d.ts`: `export { createRouter, defineRoute, … } from "@solidjs/router"`).
Then `rx-tsc` refuses
`defineRoute({ path: "/people", component: Person })` on that line: `/people` has no `id`. Write
`defineRoute(…)` inside the `createRouter({ … })` call: bound on its own, it is not part of a route table the checker can
see, so its component is checked under a root of its own (MO-11s), with no `errored`, `loading` or `provide` from above
`<Router />`. (`defineRoute` hands its component on to the router because it is `pure` and makes nothing: what it is
given can only come back in its result, MO-11g.) A child route is typed from its own path, as in TSX — the router's
types do not join it with its parents' — so a page under a parent that has the param declares it optional:
`component Member(props: { params: { id?: string } })`.

### Typed search params

A page can't import `paths` from the module that makes the router (that module imports the page). Put the route
definitions in a module of their own and build the typed paths from them:

```rx
// defs.rx: no pages here
export people = defineRoute({ path: "/people", search: pageSearch })   // pageSearch: `export const` in a .d.rx
export paths = pathsOf([people])                                        // router.js: createRouter({ routes }).paths

// pages.rx
[search, setSearch] = useSearchParams(peek paths.people)                // search.page: number, from the schema

// main.rx
Router = createRouter({ routes: [{ ...(peek people), component: People }] })
```

## Publishing a library written in .rx

A package written in `.rx` is built once and used by `.rx` apps and by JavaScript or TypeScript Solid 2 apps. Nothing
is declared by hand: the package's `.d.rx` is the signature the compiler prints.

```jsonc
// package.json
{
  "name": "@demo/rates",
  "type": "module",
  "files": ["dist"],
  "scripts": { "build": "rx-lib" },
  "reactivescript": { "entries": ["src/index.rx", "src/theme.rx"] },   // each becomes an export: ".", "./theme"
  "peerDependencies": { "solid-js": "^2.0.0", "@solidjs/web": "^2.0.0", "@reactivescript/runtime": "*" }
}
```

`npx rx-lib --write` (from `@reactivescript/compiler`; types need `@reactivescript/language-server`) checks the
package, writes `dist/`, and writes the `exports` map; after that `rx-lib` alone fails if the map and the build
disagree. For each module it writes the browser build and the server build (`index.js`, `index.server.js`, picked by
the `browser` / `node` conditions as Solid's own packages are), `index.d.rx` (first line `//@ signature index.rx`),
`index.rx.d.ts` (types for `.rx` apps) and `index.d.ts` (types for TypeScript).

**From .rx**, import it by name. The app is checked against the shipped `.d.rx` exactly as against a local module:

```rx
import { rate, pick, Badge, Offline } from "@demo/rates"
import { ThemeProvider } from "@demo/rates/theme"
```

`<Badge />` outside `<ThemeProvider>` is `CONTEXT_NOT_FOUND`, `rate` under no `errored` is `UNHANDLED_FAILURE`,
`rate := 2` is `WRITE_TO_NON_SOURCE`, and `pick("USD")` in the view is `ACTION_CALLED_IN_OWNED_SCOPE`. Don't write an
`rx-types/` file for such a package and don't run `rx-declare` on it.

**From .tsx**, it is a Solid library. A source or an equation is an accessor. A fn hands back its parts, as a primitive
does, and a `ref` parameter takes an accessor or the value:

```tsx
import { rate, pick, useLabel, Badge } from "@demo/rates";
const label = useLabel(amount);              // amount: number | Accessor<number>; label: Accessor<string>
<Loading fallback="…"><i>{rate()}</i></Loading>
```

```rx
export fn createPager(ref pages: number, first: number) {
  source raw := first
  page = raw > pages ? pages : raw
  action set(n: number) { raw := n }
  { page: page, set: set, first: first }     // a tuple, [page, set], is handed out as one
}
```

```tsx
const { page, set, first } = createPager(() => props.pages, 1);   // page: Accessor<number>; set: the action; first: 1
<button onClick={() => set(2)}>{page()}</button>
```

What changes is an accessor, an action is the action, and what is made once (a literal, a closure, a value parameter) is
the value. Each accessor waits and fails by itself. `dist/index.d.rx` says what you handed out: `{ page: ref; set: io;
first: value }`. Names in the fn's body and other fns it calls are followed (`p = createPager(pages, 1)`, then
`[p.page, p.set]`). A record picked by a condition, or with a spread, is one value, so one accessor: `ref { set: io; … }`.
Write a tuple's type (`: [number, (n: number) => Promise<void>]`), or TypeScript infers a list. Apps must have a
`@reactivescript/runtime` as new as the compiler the package was built with; an older one is refused by name.

TypeScript checks the types and nothing else: a component outside its provider, a read with no boundary or an action
called during render compile, and fail at run time as with any Solid library. The package's state is one per page, shared with an `.rx` program in the same page. On the server it is per request
inside Solid's request event (a framework's), and per render otherwise: a plain `renderToString(() => <App />)` works,
and two renders never share it. Two renders in one request share the request's state, which is released when the last of them has ended; with an `await`
between two renders and nothing open meanwhile, hold it (`const release = holdRequest()` from `@reactivescript/runtime`, `release()` when the request is answered). Reading an export where nothing renders and no request is answered (a module's top
level, a timer) throws on the server, unless its module holds no state (only fns, components, actions, contexts and
types at its top level): keep such fns in a module of their own, and they work there too. Else do it in the render, or inside `provideRequestEvent` from `@solidjs/web/storage`. A package cannot export a server
fn or a context to JavaScript: export a provider component and the components or fns that read it. It needs Solid 2.

Rules: `spec/09-modules.md` MO-10, MO-11 and MO-12 (and MO-8 for declaration files); MO-13 for packages written in `.rx`.
