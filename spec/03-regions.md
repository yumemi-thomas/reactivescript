# 03 — Regions

**Status: OPEN (2026-10-21).** Ownership, lifetime, and the regions that `if`,
`for`, components, boundaries and effects introduce. Synchronous only; holds
(05) add nothing here except that a region's *mount* can be held.

A region is a lexical scope with a lifetime (V-8). Everything declared in a
region — sources, equations, effects, readers, nested regions — is released
when the region ends. Regions nest; the program is the root region.

---

## O — Ownership

- **O-1 (Every declaration has a region).** A source, equation, effect, or
  reader is declared in exactly one region: the innermost enclosing block.
  There is no unowned declaration.
- **O-2 (Release).** When a region ends: its readers leave the view, its
  sources and equations cease to exist, its nested regions end first
  (innermost out), and its effects' cleanups run (EF-5) — in the observe phase
  of the instant that ended it, before any apply block of that instant, since
  cleanups are imperative. Nothing outside the region may
  hold a reference to any of them afterward (O-3 is the only way out).
- **O-3 (Escape).** A closure that captures a name declared in region `R`
  may not be stored into a source or a value of a region that outlives `R`;
  the program is rejected (CN-2). Storing a row-local closure into a
  module-level source is the shape this refuses — a stale read waiting to
  happen (Solid: the disposed-read error is this rule's runtime shadow).
  Storing a *value* is never an escape: a value is a value. The earlier
  `escape` keyword is withdrawn, and so is a `lend` construct considered on
  2026-10-22 — downstream registration (a child adding itself to a store
  its provider owns) is an effect with a cleanup, through context (RG-7,
  S-region-7); it needs no construct, only composable writes (W-6).
  - **O-3a (Through names and calls).** A closure is stored however it
    gets there: through a `let`, through an equation whose value holds
    it, through the current value of a source, or as part of what a
    function returns. Copying a source value carries the captures of
    the functions in the copied part. Copying a data field alone carries
    none of its siblings' captures. A closure an instantiation
    returns (RG-6) captures the instance, and the instance lives as long
    as the region of the call. So a counter made in a row cannot be stored
    in a module source, and one made in `App` can be stored in `App`'s
    own sources. A closure that is called is applied, not stored: what
    the call returns is stored, which holds a closure only if the called
    one makes one (`c.get()` stores a number). The same holds for a
    closure handed to a prelude function (`map`, `filter`, `every`).
    An imported instantiation records which returned parts capture its
    instance (MO-3a). The call site supplies their lifetime (S-module-31).
  - **O-3b (Through props).** A prop's value belongs to the caller, so
    what a closure passed as a prop captures is the caller's. A component
    that stores a prop where the stored value outlives the component
    (a source outside it, or a provision above it) is checked where it
    is applied: the closure passed for that prop must not capture a name
    that ends sooner than that place. Handing the prop on to a component
    that stores it counts as storing it. Across modules this is in the
    signature (09 MO-3). (Found by #15, 2026-10-27: both holes accepted a
    row-local closure stored in a module source.)
- **O-4 (Writer scope).** [ruled 2026-10-31] A source is written only
  through its own name, by imperative code in its declaring region or a
  region nested in it (lexically: its handlers, apply blocks and actions).
  Every other way of reaching it is a read: a prop (RG-4b), a parameter of
  either kind (E-9), a local or field bound from it, a context (RG-7), an
  import (MO-2a) — at every path into a store too. To let other code
  write it, the owner passes an action (or an `on*` handler) that writes
  it, so the owner decides what a write may be: Solid's read/write
  segregation, checked statically, nothing added at run time. A write
  through any of these is `WRITE_TO_NON_SOURCE`, which names the fix.
  - **O-4a (Kept arguments) — 2026-12-12.** O-3 follows a closure handed
    to a function that keeps it. A parameter of an action, a fn or a
    closure is *kept* when its body stores it (O-3) or passes it to a
    parameter that is kept, in this module or another; a call that passes a
    closure there stores that closure where the callee stores the
    parameter, so a closure capturing a name of a region that ends sooner
    is `REGION_ESCAPE` (`register(() => v)` where `register` stores its
    parameter in an outer source). The same holds for a component that
    calls a prop with a closure over its own names when the function passed
    for that prop keeps that argument (an `on*` handler that stores it),
    for an instance's action (`registry.add(…)`, kept within the instance
    or beyond it), and through re-exports and a package's `.d.rx`, whose
    signature rows carry it: `action register(read) keeps([0])`,
    `component Lender(...) lends({"onReady":[0]})`. Found by the
    pre-application audit (A1, eval/results/pre-application-2026-12-12;
    S-region-10). A local relay that calls a parameter with a callback
    is checked with the receiver and arguments from the same call site.
    A local fn returning a fixed value parameter directly transfers that
    argument to the result at that use (S-region-11). Host declarations
    can name retained parameters with `keeps(read)` (S-region-12).
    (2026-12-21) What an array method answers, on a list written in place or
    one declared as data (11, CP-9b), holds what the list holds and nothing
    its callback names: `rows.find(r => r.id == chosen)` captures no
    `chosen`. A `map`, `flatMap` or reduction also holds what its callback
    answers, a closure made by a fn it calls included
    (`rows.map(r => remover(r.id))`). A template literal holds nothing.
    (2026-12-21, review) What a callback answers is read as any value is:
    a closure answered by its name (`rows.map(r => run)`), in a record, a
    list or a choice, by a prop, or by a source is held, and one that is
    only called (`rows.map(r => run())`) is not. A callback that answers
    its item gives what the list holds, so `[run].map(f => f)`,
    `[() => n].find(f => true)`, `[run].toSorted(…)`, `.concat([run])`
    and `.flat()` hold the closure, for a list bound to a name too.
    A fn is believed to answer no closure only when it is declared to
    answer a string, a number, a boolean, `null` or `undefined`, and
    neither its answer nor an argument is `any`. (Second review.) A
    record or a list declared as data may be wider than its type:
    `fn narrow(t: Time): Time => t` given `{ id: 1, run: () => n }` is
    accepted by TypeScript, with no `any`, and holds `run`. Its answer is
    read. A read of a source of the module holds what was written there,
    at the path read, typed or not: `kept := times.map(t => wide(t))`,
    then `props.onDone(kept)`. A callback with a statement body holds what it
    returns and each value it names; one that writes a closure holds
    everything it names.
  - **O-4b (Relays) — 2026-12-13.** A relay is a fn, an action or a
    closure that calls one of its parameters with what it is given: its
    own parameter, or a closure over its region. The fact is recorded per
    position, `(r, p, a)`: it calls parameter `r` with parameter `a` at
    position `p`. A relay that hands a receiver it was given to another
    relay is a relay too, so the fact travels through any number of
    relays. Immutable aliases, record and list selection, choices and
    returned callables carry the relay and retention facts of their possible
    callees. A join keeps all possible obligations. If bounded relay
    propagation exhausts its budget, the checker assumes retention. Repeated analysis of a factory in the same lexical
    scope uses one lifetime for that factory (S-region-14).
    Where the receiver is known, at the call that supplies it, the
    argument is checked as O-4a checks a direct call to that receiver. The
    fact crosses modules in the signature row of an exported action or fn,
    `action relay(send, read) relays([[0,0,1]])` (MO-3), through barrels and
    packages built by `rxc build --lib`, and a host declaration states it as
    `relays(send(read))` (`_` skips a position; MO-8). A local fn that
    declares state is a closure over what its declarations and result name
    from outside it, as one without state is (S-region-13). A component
    that hands its own prop to a relay lends what the relay passes it at
    that position, as if it called the prop itself (O-4a's lending). Found
    by the follow-up to the pre-application audit. A JS host must state
    its retention and relay behavior. For callbacks passed directly,
    `rx-verify` can flag undeclared retention when the callback is still
    reachable after the probe disposes the owner and runs garbage
    collection. This observation covers only the executed path. It cannot
    establish whether the host relays a callback on another path.
    *Through a part, and through a list (2026-12-17, package audit).* A
    call through a part of a parameter (`o.send(read)`, `fs[0](read)`,
    `let send = o.send; send(read)`) is a call through that parameter: the
    fact `(r, p, a)` names the whole parameter `r`, and where the relay is
    called every function the argument at `r` holds — each field and item
    of a record or list written there, and the functions held in the
    fields and items of any other value — is taken as the receiver
    (`pack({ send: register }, () => n)` and `pair({ send: register, read:
    () => n })` are refused as `relay(register, () => n)` is). A part's
    argument (`o.read`) is likewise the whole argument. A list method that
    calls its callback now (`forEach`, `map`, `filter`, …) hands the
    callback each item and the list: a callback that keeps an argument
    keeps the items (`[() => n].forEach(register)`), and one that calls its
    item with a closure hands it to each item (`[register].forEach(f => {
    f(() => n) })`), through a name for the list as well. A receiver whose
    value is opaque at an analysis bound keeps what it is given. Limits:
    the receiver is not narrowed to the field the relay calls, so a record
    that holds a keeping function beside the one called is refused too
    (conservative), and a JS value that is not declared to keep or relay
    is taken at its word, as for a direct call
    (eval/results/package-fixes-2026-12-17).
    *At any depth (2026-12-18).* The functions a receiver's value holds
    are read at every depth of its fields and items, each with its own
    lifetime (it was the first four levels, each level's functions taken
    together: a keeper five levels down was not seen, and a function of
    the module beside a keeper made the keeper's lifetime the module's).
    The value itself is bounded (14 §9.5), so this is never more work than
    reading it. A chain of names for a part of a parameter (`let m1 =
    o.k1; let m2 = m1.k2; …`) is followed until a name repeats (it stopped
    at 16), and so is a chain of equations naming a prop (`a1 =
    props.keep; a2 = a1; …`, it stopped at 8: the ninth was taken as no
    prop, so what the component handed it was not lent)
    (eval/results/callback-bounds-2026-12-18).
    *To the field called (2026-12-18, follow-ups).* A relay names the part
    of its receiver it calls: `o.send(read)` is `relays([[0,0,1,["send"]]])`
    (signature version 7), and where it is called only the functions held
    at that part of the receiver keep what it is given: `pack({ send:
    register, read: () => 0 }, () => n)` is refused and `pack({ send: () =>
    0, read: register }, () => n)` is not. The part is named as for C-3's
    facts (02): through names, nested fields and a fn's selection; a
    computed key, a choice by condition, a spread or an unreadable value
    widen it, never narrow it. A record handed whole to a keeper is still
    kept whole (eval/results/callback-followups-2026-12-18).
    *Held by a source; answered by an action (2026-12-18, follow-ups 2).*
    A receiver that is a source, or an effect's `$n`, holds every function
    written to it at the path written (02 C-3): `g.send(() => n)` in a
    nested region is refused when anything writes `g := { send: register
    }`, and `g(() => n)` when an updater answers `register`; one that only
    ever holds non-keeping functions is not. A source that may hold a
    function given from elsewhere (an exported action's parameter typed
    `any`) is opaque there and keeps what it is given. What an action
    answers is its value's answer, as a fn's: `keeper({ reg: register
    })(() => n)` with `action keeper(o) { return o.reg }` is refused, and
    `keeper({ reg: invoke, j: register })(() => n)` is not. Both cross
    modules in the signature (version 8, 09 MO-3)
    (eval/results/callback-followups-2-2026-12-18). A parameter keeps what
    it is given unless its declared type is data (02 C-3, Types), whether
    the type is local, imported (a module's signature, a `.d.rx`, a relative
    TypeScript file) or re-exported: `install(h: Handler)` with `Handler` an
    imported function type keeps `h`, and one with `Handler` an imported
    record of data does not. A fn's parameters declared as data are in its
    row (`data([0])`), so its answer from such a parameter is data where an
    importer gives it a value from elsewhere.
    *Through a closure, a choice, an answer, the rest (2026-12-19).* A
    callable that hands a parameter to a keeper by calling what a parameter
    answers (`regThunk(t) { register(t()) }`), through one side of a choice
    (`(c ? register : ignore)(read)`), inside a closure it calls (`let r =
    () => register(read); r()`, an IIFE) or at a rest parameter (`(...gs)
    => register(gs[0])`) keeps it as a direct call does. What is kept is
    named by its path in the signature, `keeps([[0,["()"]]])` for what
    calling parameter 0 answers, and so is a relay's argument: what is
    given is refused when what is kept of it names a source of the region
    that ends first. A component that calls a function prop with a closure
    lends what it answers apart (`lends({"onUse":[0],"onUse()":[0]})`):
    `onUse={read => { total := total + read() }}` keeps a number, not the
    closure, and is accepted unless what `read()` answers is itself a
    closure over the component's names. A number, a string or a boolean
    (`a + b`, `!a`) holds nothing
    (eval/results/callback-simplify-2026-12-19).
- **O-5 (Inference).** Regions are never annotated. The compiler assigns every
  declaration its region syntactically and checks O-3 by the escape analysis of
  closures and stored references.

---

## RG — Region-introducing forms

### RG-1 Conditional

`if c { A } else { B }` in a view. `c` is an equation. Exactly one of `A`, `B`
is a live region at any instant; the other does not exist.

- **RG-1a (Dispose and recreate).** When `c`'s truthiness changes, the live
  branch region ends (O-2) and the other is created fresh in the same instant:
  its sources re-run their initializers (E-4), its effects run their first
  apply (EF-2). A branch keeps no state across being left and re-entered.
- **RG-1b (Equality of the condition).** The branch switches only when `c`'s
  truthiness changes, not when `c` changes to another truthy value (E-6 on
  `Boolean(c)`). A truthy→truthy change is seen through RG-1c, not by
  recreation.
- **RG-1c (Narrowed binding).** Inside the branch taken by `if (x) { … }` where
  the condition is a bare reactive name, `x` denotes an equation equal to the
  outer `x` with the falsy case removed from its type. It keeps updating while
  the branch is live. (Solid: `<Show when={x}>{(x) => …}</Show>`'s narrowed
  accessor, without the callback.) Compound conditions narrow nothing.
  *Null tests (2026-12-21).* `if x != null { … }` and the `else` of
  `if x == null { … }` narrow the same name the same way (E-6a), so what
  holds in a branch opened by `if x` holds there: the binding, what a closure
  reads after the branch, and SC-2e's refusal of a read after a wait. Before,
  such a branch was plain and those checks did not see it. The branch still
  switches on the test alone (RG-1b): from `1` to `0` it stays open.
  *After the branch (2026-12-17).* A closure made in the branch can run
  later: a timer, a debounced call, a listener, the rest of a run after an
  `await`. While the branch is open, `x` there is what `x` is then — and a
  truthy→truthy change keeps the branch open (RG-1b), so after a switch it is
  the next entity's. Once the branch has closed, `x` is what it last was in
  it, never the falsy value the branch excluded: Solid's narrowed accessor
  throws once its region is gone, and the compiled program wraps `Show`
  (`ref/compile/shown.ts`) to keep a copy of the last value as it closes
  (SC-2d's copy, a store's record being live). A branch with nothing in it
  that can run late — no closure, no `await`, no declaration other than an
  equation, no component or render prop, no call handed the accessor — is
  plain `Show` and copies nothing (closing it costs nothing more than
  `Show`; with a handler in it, the copy is ≈2.5 ms per 5,000 rows,
  ≈9 ms per 20,000, measured in eval/results/review-fixes-2026-12-17).
  The server never reads one late and uses `Show` as it is.
  Which entity a late read means is the author's to say, and the checker
  asks (SC-2e): a run that reads a narrowed `x` after its first wait is
  `PROP_AFTER_AWAIT` — take what it needs first (`let id = x.id`) — and so
  is a closure handed on to run later that reads `x` beside a value the run
  took as it made the closure (`let d = draft; later(() => { save(x.id, d) })`).
  A late closure that reads only `x` reads it as described above; `peek(x)`
  says the reading is meant.

### RG-2 Repetition

`for x in xs { Decl*; Markup }` in a view. `xs` is an equation over an
ordered collection. Each element has a row region.

- **RG-2a (Identity).** In core, rows are identified by element identity
  (`Object.is`). A row region lives while an identical element is present in
  `xs`; a reorder moves the region; an element that disappears ends its region;
  a new element creates one. Duplicates get one region per occurrence, in
  order. (Solid: `<For>` default. Keyed identity: 06-stores ST-4.)
  A one-element list of a value, `for k in [id] { … }`, is therefore a
  region per value of `id` (2026-12-14): the row stays while `id` keeps
  its value (a rebuilt `[id]` holds an identical element) and is replaced
  when it changes, so its sources, `peek` seeds, effects, guesses and the
  writes of its actions still out end with it (O-2) and the next value
  starts fresh (RG-2c). This scopes a component's state to an identity
  (S-region-17; the tracker's `remountDeps`, ports/tracker); RG-2e is its
  short form for one component.
- **RG-2b (Row binding is constant).** Within a row, `x` is a constant for the
  row's lifetime — it cannot change without the row being replaced. The row's
  index is an equation. (Structured mutation of `x` in place is 06-stores'
  question; in core, values are immutable.)
- **RG-2c (Row declarations).** `Decl*` inside the row are declared in the row
  region: a `source` per row re-initializes only when the row is created; an
  equation per row may read `x`, the index, and anything in enclosing regions.
- **RG-2d (Row lists, 2026-12-13).** `x = for y in xs { Decl*; e }` is an
  equation whose value is a list: each element of `xs` gets a row region by
  RG-2a's identity, the row's declarations are declared in it (RG-2c), and its
  value `e` is evaluated there. `x` is the rows' values in the order of `xs`.
  A row is made when its element appears and disposed when it leaves; a
  reorder moves it with its state. The form is an equation's whole right side
  (no `key`: key the list it maps, ST-4; not `deferred`). It is written out as
  a fn of one value parameter declaring the row (an instantiation, RG-6, even
  with no declarations) and an equation instantiating it once per element, so
  every rule of a bound instantiation holds per row: an instantiation in the
  row is bound before it is the row's value (E-9), a row's instance lives as
  long as its row and is not stored where it would outlive it (O-3,
  `REGION_ESCAPE`), and a guess on `x` is refused (its rows are instances,
  `WRITE_TO_NON_SOURCE`). `x` waits and fails as `xs` does and as any row
  does (a row with no value yet is the list's, as for a list literal). The
  rows are fresh records rebuilt on each change: `UNSTABLE_LIST_IDENTITY`, as
  for a view row. Not yet: a row whose value is a JavaScript result with
  fields that hold — the checker follows such fields by name, not by element,
  so the list is `RESULT_AS_VALUE` (MO-10f). (Solid: `mapArray`. Found porting
  TanStack Query's `useQueries`, ports/tanstack-solid-query G8;
  S-region-15.)
- **RG-2e (A component's identity, 2026-12-16).** `<C key={e} …>…</C>`, on a
  component (a capitalised or dotted name), is `for k in [e] { <C …>…</C> }`,
  `k` a name the program cannot write, and means what that means (RG-2a): one
  instance while `e` keeps its value (`Object.is`), ended and made again when
  it changes, once. `e` is an equation read where the element stands; it may
  wait and fail as a `for`'s list may.
  *A key is a primitive.* A string, a number, `null`: what is compared. A
  record or a list is `KEY_NOT_SCALAR`: what a source holds is one object to
  the page however often the program replaces it (ST-1), so `key={user}`
  would go on with the page of another user. The checker refuses one it can
  tell, by its type, what its source is given or the list it was found in;
  one it cannot (an `any`, an untyped answer) fails as the key's equation
  when it is read, with the same code, in every build. Write the record's id,
  or a string of several (`` key={`${a}-${b}`} ``). A `for` the program writes
  (`for u in [user] { … }`) is ST-4's and is not checked so (S-region-19).
  *Leaving and coming back.* While the next page loads, the one shown stays
  (H-2) unless a `loading` inside it, or `loading on(id)` around it, shows
  its fallback. Put one there: what a user types into a page about to leave
  goes with it. If the key goes back before the next page has loaded, the
  page on screen should be kept (RG-2a); Solid makes a new one (DV-34). Nothing else of the form is new: the
  types, the placement words (`renders`, `nests`, MO-11), the server and
  hydration see the row.
  `DRAFT_IDENTITY` (advice, 2026-12-17) is three facts of the text: a
  component writes `source d := peek(props.…)` (a draft seeded once); an
  action or a closure of its uses `d` beside another field of the props,
  whether read whole (`props.note.id`), in a separate prop (`props.id`),
  through an equation or a local, in an inline handler or a record payload;
  and an application of the component, unkeyed, gives that prop something
  that can be replaced (a source, a row of one, what a region carries). Then
  the draft typed for one entity can be sent as another's. A fixed entity
  (a literal, a constant), a row of an id list, a keyed application — the
  short form or a one-item row of the entity's id or of a field path,
  `{for id in [cur.id] { <Ed note={cur} /> }}`, which RG-2a makes a region
  per id (a one-item row of a record is not: it is a key by identity, and
  says nothing of the entity's id) — and an
  `effect changes (…)` that writes `d` (reconciled on purpose, in a branch
  too) say nothing. The fix is a key (`<Editor key={note.id} … />`), which
  starts the draft over. It is advice, not an error: an editor may mean to
  keep what was typed.
  Three more shapes are the same mistake (2026-12-23). *A draft that starts
  empty* and holds what an event brought (`draft := e.currentTarget.value`,
  or a handler's parameter): it counts where an action or an event handler
  uses it beside a read of the props whose last name is an identity's (`id`,
  `key`, `slug`, `uuid`, `…Id`), since any other field may change under it
  with nothing lost. *What a call makes* with a prop taken once, `form =
  createForm({ initial: peek(props.note) })`, used beside such an identity,
  unless an effect touches it (`reset(form)`). *A component that hands on its
  own prop*, unkeyed, to one that keeps a draft: `<Page note={cur} />`, where
  `Page` applies `<Editor id={props.note.id} />`; the advice is at the
  application that can replace the entity, and names the inner one. What a
  component keeps is in its signature (`drafts`, 09 MO-3), so the advice is
  given across modules and packages.
  `key` is not a prop: the component is not given it. A component with a prop
  named `key` — its declared props, its signature, or its body reading
  `props.key` — cannot take one this way, and `key={…}` on it is
  `KEY_IS_IDENTITY` (before this rule it was that prop). The prop is renamed,
  or handed in a spread, `{...{ key: v }}`, which is always props (07 §3). An
  imported component that declares the prop and whose signature does not list
  it, because its body never reads it, is not refused. `key` with no value,
  and two of them, are parse errors. On an element `key` stays the attribute
  it was and keys nothing: a list's rows live by the list (ST-4).
  It is the only form: no `key` on a view's `for`, `if` or boundary.
  S-region-18.

### RG-3 Effects

`effect (…) B` is a region: its apply block's cleanup (EF-5) is the region's
release. An effect cannot declare sources, equations, or nested effects inside
`B` (SC-2 has no declarations), so the region contains only the cleanup.

### RG-4 Components

A component is a function from a props value to a region whose tail is a view.

- **RG-4a (Application is a view form).** `<C attr={e} …>children</C>` is
  markup. It may appear only in a view; there is no expression-position
  application. Applying `C` creates a region nested in the view's region, with
  the view's lifetime (an `if` branch or `for` row that contains `<C/>` owns
  it).
- **RG-4b (Props are one structured equation).** `props` is a single value
  whose fields are equations: `props.x` and `{ x } = props` are projections and
  keep updating. A prop is never a snapshot unless the body takes one (E-4,
  `peek`). Spread, rest, `merge`, and `omit` are operations on this value
  (06-stores treats its path semantics). In `{ children, ...options } = props`,
  reading `options` never counts as reading `children` when tracing the
  providers and error boundaries around that prop (S-context-3).
  The rest is Solid's `omit` view of `props`, as stable as `props` itself:
  spread into a JS component, it is that component's props as they are, so
  a body that reads a prop once reads it as it would read `props`, not
  through a derived value of the caller's (S-region-16).
  Named parameters are not a separate
  form; destructuring covers the signature use. `component C()` declares no
  props: `props` is not a name in its body, and reading it is `UNBOUND`
  (S-check-1; before 2026-11-14 it read `undefined` silently).
- **RG-4c (Children).** `children` is a view value evaluated in the *caller's*
  region: its readers are the caller's, its lifetime is the caller's, and the
  child only decides where it is placed. A self-closing application forwards
  children supplied by a prop or spread. Nested markup takes precedence.
  Otherwise the prop is absent, so `props.children ?? fallback` uses the
  fallback and a direct children read renders nothing (S-region-9).
  A Solid host's JSX children, including an array of text fragments, render
  as JSX. Other arrays retain the data formatting of an ordinary read.
  A child that needs to create its
  content more than once, or conditionally own it, asks for a function prop
  instead, which is ordinary.
- **RG-4d (No return channel).** A component body evaluates to its view and
  nothing else. To expose a value upward, the caller passes a handler (or an
  action) the child calls: a source passed as a prop is read-only in the child
  (O-4). (Solid: `ref` props.)
- **RG-4e (Component props, 2026-12-22).** A prop whose declared type is
  `Component` or `Component<P>` (every member of a union but `null` and
  `undefined`; through type names, imported ones too) takes a component. What
  is given is a component named with a capital, another such prop, either
  side of a `? :` of these, `null` or `undefined`; anything else names no
  component this module can check and is `UNKNOWN_COMPONENT`.
  `<props.icon …>children</props.icon>` applies it; so does `<Icon …>` for an
  equation `Icon` of this module, not exported, whose value is one of the
  same forms (`{ icon: Icon = Star }`, `Icon = props.icon`,
  `Icon = on ? A : B`). An absent one renders nothing. Another component is
  another instance (Solid's `dynamicComponent`). Elsewhere it may only be
  tested for presence: a condition, `!`, or a comparison with a written `null`
  or `undefined`. Any other read is `COMPONENT_AS_VALUE`.
  Which component a prop is (`icon`) and where it is applied (`<icon>`) are
  two entries of the summary. A pending or failing *choice* is met wherever
  the prop is read, a test included. What the *component* lets out or needs
  (R-f-5, RG-7b, CN-3d) is checked, with no arguments, on each path where the
  receiver applies it, across modules (MO-3), and through `{...props}`. What
  the receiver gives it is read in the receiver's region, as a JS component's
  props are: a closure is a handler's by the name `on…`. Its content model
  (SV-7d) is not followed. (S-region-20, S-region-21, S-region-22,
  S-module-component-props.)

### RG-6 Instantiation

A call to a function with a `ref` parameter or a body that needs an owner
(E-9). Intermediate calculations live only for the duration of a call.
A block publishing a named equation, live record or closure retains the
instance. The distinction applies equally to a JavaScript caller
(guide/packages.md).

- **RG-6a (Once, in the caller's region).** The call creates a region nested
  in the region of the call site; the body's sources, effects, and nested
  regions are owned by it. The call is not re-evaluated; its result is a value
  (often an equation) bound in the caller. A result that is a function (a
  closure, as a hook answering a callback returns) is made once: making it
  reads nothing, so its accessor is constant, and a JS caller's one read of
  it in a component body is not a reactive read (runtime/test.mjs).
- **RG-6b (Arguments).** Ref arguments are equations passed by reference and
  keep updating inside the body. Value arguments are snapshots at
  instantiation (E-4). An expression passed to a ref parameter is wrapped as an
  equation at the call site.
- **RG-6c (Composition).** Pure transforms compose by lifting (`double(count)`
  is an equation); primitives compose by instantiation (`debounce(ref query,
  300)` owns an effect). A function's kind is visible in its signature; the
  call site need not know which it is, only that the first re-evaluates and
  the second does not.

- **RG-6d (Live record results).** When an instantiating function ends
  in a record literal with distinct, explicit keys (including shorthand),
  the instance exposes one stable object with enumerable, read-only fields.
  A named source, equation or ref uses its own accessor. A field that only
  reads a path (`store.errors.value`, `config.path`) is read where it is
  read, as fresh as what it reads: a memo of it would add nothing but a value
  held until the next flush, while a JavaScript library's own reads after its
  writes are current (G-f1, 2026-12-13, Formisch's `items` after `insert`).
  Each other field is an equation of the instance. Reading a field observes that field's
  dependencies. Keeping the object, including with `peek(instance)`, keeps
  the live accessors. A snapshot of an individual field keeps its current
  value under the ordinary snapshot rules. A spread, duplicate key or
  `__proto__` key retains ordinary record semantics. A computed field
  (`[K]: e`, 02 E-13) is one of the fields: the object has it under its
  key's value, read once when the instance is made. For a record of
  intermediate calculations (02 E-9, S-core-4), each evaluation of a
  lifted call returns a new record. Only the instance keeps live getters.
  - The instance belongs to the calling region even when it exposes only
    data. Neither the instance nor an action closing over it can be stored
    beyond that region (O-3). An ordinary scalar read can travel independently.
    A write through the instance is refused (W-1). Use an action declared
    alongside the state. The caller's region disposes effects and runs
    cleanups on exit. Each server request creates its own instances (SV-4).
  - A field that can hold or fail carries those requirements where read.
    A sibling action is available without reading the field. Such a result
    cannot be handed off whole to a consumer that would hide the read
    (`RESULT_AS_VALUE`). Pass the field under its boundary.
  - See S-factory-1 through S-factory-4 and S-app-factories.

### RG-7 Context

Three things, in three places (ruled 2026-10-23: a context is declared):

```rx
context theme: Theme = defaultTheme     // declared: once, at module level — what the context is (Solid: createContext)
provide theme = settings.theme          // provided: in a component's block — its value for the tree beneath (the Provider)
palette = (use theme).palette           // used: in any region beneath — the nearest provision above (useContext)
```

- **RG-7a (Declare).** `context name: T` declares a context. The
  type may be a function type, as in `context changed: (open: boolean) => void`.
  A default follows the complete type, including its return type. The
  declaration is its identity: `provide` and `use` name it lexically, like
  any name, so it is imported and aliased like a value, and two modules
  that each declare `context theme` declare two contexts (09 MO-7). A
  `provide` or `use` of a name that is not a context is `NOT_A_CONTEXT`; of
  an undeclared name, `UNBOUND`. A context is not a value: `{theme}` is
  `CONTEXT_AS_VALUE`.
- **RG-7b (Provide, use).** `provide name = e` in a region makes `e` the
  context's value for every region *instantiated beneath* it — the
  instantiation chain (the tree of views), not the lexical one. `use name`
  reads the nearest provision above; it is an equation, and reads of it
  track. A `use` with no provision above on some path of the static
  application tree is `CONTEXT_NOT_FOUND` — unless the context has a
  default, `context density: number = 1`, which is the value where nothing
  above provides it. A component body sees the caller's provisions, never
  the caller's locals.
- **RG-7c (Writing through a provision) — withdrawn 2026-10-31.** A
  context is read beneath its provision; `use x := …` is
  `WRITE_TO_NON_SOURCE` (O-4) and `context x: source T` is
  `SOURCE_CONTEXT`. A provider that lets readers write provides the
  writes it allows, as actions in the context's value:
  `context fields: { add: (r: Row) => void; remove: (r: Row) => void }`,
  `provide fields = { add: add, remove: remove }`. This is how a rendered
  child registers with its provider — an effect that calls `add` and
  calls `remove` in its cleanup (S-region-7). (Until 2026-10-31 the
  provision *was* the source, and a child could write any value to it.)
- **RG-7e (Rows).** A context's rows are the reader's rows at a `use`. When
  the context's type writes row words (`context user: pending
  fails(Error) User`), or the context is exported, its type is the
  contract: every provision (and the default) is checked against it
  (`ROW_NARROWER_THAN_INFERRED`), and every `use` has exactly those rows.
  An exported context with no row words promises none. Otherwise — a
  module's own context — the rows are inferred from its provisions in that
  module (CN-4a: checked where written).
- **RG-7d.** Solid: `createContext` (the declaration; a default is its
  default value) / `useContext`. A region that provides a context gets a
  child owner on the server and client. It establishes the provision before
  eager reads of children, including those in destructuring equations.
  Siblings keep their original owner and context (S-context-2).

### RG-5 Boundaries

`loading` and `errored` are regions whose content is a nested region that the
boundary can take out of the current instant (05-holds). In the synchronous
fragment they are inert wrappers.

A fallback is a region of its own, made when it shows and ended when it
stops (RG-1a): while the content shows, no fallback exists and its effects
do not run; a fallback shown again starts fresh (S-fail-6). An `errored`
fallback recovers when an answer replaces the error, on a key or a
`refresh`; a retry of a question it cannot name remounts the content under
a retry count (S-fail-5).

---

### RG-8 Portals (ruled 2026-10-25: Solid's `Portal`)

`portal { decls; view }` and `portal to(e) { … }` (07 §4).

- **PT-1 (Owned here, shown elsewhere).** A portal is a region owned where
  it is written: it opens and is disposed with its parent region (RG-1a),
  its readers' pending and failures go to the boundaries above it there,
  `use` finds the provisions above it there (RG-7b), and its handlers write
  what any handler there may (O-4). Its view is placed at the end of the
  document, or in `e`, an element. A frame shows the page's text, then
  ` » ` and what portals show.
- **PT-2 (Held with its region).** What a portal shows is placed when its
  region is: behind a fallback it waits for the reveal (Solid D-19,
  S-solid-23).
- **PT-3 (Client-only).** The server renders nothing for a portal; the
  browser renders it once it has taken the page over. So a client question
  read inside a portal is held by it (SV-7b), and data that should come from
  the server is read above the portal and passed in.
- **PT-4 (Its place).** For the content model (10 SV-7d) a portal's view is
  at the end of `<body>`: a `<tr>` there is refused.

Executable: S-solid-23, S-region-8.

## Scenarios

- `S-region-1`: `if` branch with a source — state resets on re-entry (RG-1a).
- `S-region-2`: truthy→truthy change keeps the branch; narrowed binding
  updates (RG-1b, RG-1c).
- `S-region-3`: `for` reorder moves rows; duplicate elements; row-local source
  survives reorder, resets on remove/add (RG-2a, RG-2c).
- `S-region-4`: a closure declared in a row stored into an outer source —
  rejected without `escape` (O-3).
