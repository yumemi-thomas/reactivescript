# 02 — Core: the synchronous calculus

**Status: DRAFT.** The fragment with no async, no holds, no structured values,
no regions beyond "a program is one region." It is the part that rests on
proven ground (Lustre's equations and `pre`; Adapton's demand-driven
consistency) and it must be closed — rules fixed, `ref/` passing
`scenarios/S-core-*` — before `05-holds.md` opens.

Everything later in the spec is an extension of this document. Nothing later
may contradict a rule here; a case that seems to need that is a proposed change
to this file, raised as a scenario.

---

## 1. Abstract syntax

Concrete syntax is `07-surface.md`, decided last. All examples in `spec/` and
`scenarios/` use this form.

```
Program   ::= RBlock                          -- the program is a reactive block

RBlock    ::= Decl* Markup*                   -- declarations, then the block's view (V-5); no keyword
                                              -- (markup begins at '<', '{', 'if', 'for'; a declaration at a keyword or 'x =')

Decl      ::= source x := Expr                -- V-1; ':=' assigns now — a snapshot (E-4)
            | x = Expr                        -- V-2, equation
            | x = for y in Expr { Decl* ; Expr }  -- 03 RG-2d: a row list, a row region per element
            | effect changes (Expr+) Block   -- EF-2b
            | effect (Expr*) Block            -- V-3; compute exprs ‖ apply block
            | deferred x = Expr               -- V-16; declared lag (05 H-1)
            | fn f (Param*) => Expr           -- pure function (E-9)
            | fn f (Param*) { Decl* ; Expr }  -- function with a body: decls then a value
            | component C (props) RBlock      -- RG-4: a function from props to a region with a view
            | error C (x*) [=> Expr]          -- R-f-1: an error class; the expression is its message
Param     ::= x | ref x | x? | ref x? | ...x                -- E-9: value, ref or final rest parameter

Arg       ::= Expr | ...Expr                  -- E-9: spread in a rest position
Expr      ::= lit | x | op(Expr*) | f(Arg*)  -- pure
            | pre x | pre x -> Expr            -- x's value before its last change; with initial (C-2, C-2a)
            | peek Expr                       -- snapshot read (V-11)
            | Expr ? Expr : Expr
            | Expr . field | Expr [ Expr ]    -- projections (full treatment: 06-stores)
            | fn (x*) => Expr                 -- pure function value
            | { Decl* ; Expr }                -- reactive block: local declarations, then value
            | throw Expr                      -- R-f-3: the value is the error (E-12)
            | await Expr catch (x [: C|…]) => Expr  -- R-f-4: a rejection of those classes becomes the answer
            | { [K]: Expr, … }                -- E-13: a field keyed by an imported value (K a name, or a path of one)

Markup    ::= Element | Control                  -- at block level, control forms are bare
Element   ::= <tag attr={Expr}*> (Element | text | {Expr} | {Control})* </tag>
            | <C attr={Expr}*> Markup* </C>      -- RG-4a: component application (C capitalised)
Control   ::= if Expr RBlock else RBlock         -- each branch is a reactive block (region)
            | for x in Expr RBlock               -- each row is a reactive block; keyed form: 06-stores
            | loading [on(Expr)] fallback { Markup* } RBlock    -- 05 H-5/H-6
            | errored fallback [(x [: C|…])] { Markup* } RBlock   -- 05 H-12; typed: R-f-4
                                              -- inside an element, text is literal: control forms are braced,
                                              -- `{if c { … }}`, the way JSX braces `{cond && …}` (found by ref/: S-hold-1)

Block     ::= Stmt*                            -- imperative scope (SC-2)
Stmt      ::= x := Expr                        -- write to a source
            | let y = Expr | y := Expr         -- imperative locals
            | Expr                             -- call for effect
            | if Expr Block else Block | while Expr Block
            | try Block catch (x [: C|…]) Block finally Block | throw Expr   -- AC-7, R-f-6: imperative failure
            | fn-decl, return, …               -- ordinary JS statements
```

Function application `f(e…)` covers both language functions and FFI imports;
`04-rows.md` separates them. In core, every function is pure.

## 2. Scopes (summary of 01-scopes)

- **SC-1 Reactive scope.** Program top level, equation initializers, reactive
  blocks, compute expressions of effects, and views. Contains declarations and
  expressions only. Has no statement position.
- **SC-2 Imperative scope.** Apply blocks and event handlers. Ordinary JS
  statements. Writes are legal only here. Every read of a reactive value here
  is a snapshot of the committed state; no `peek` is needed or allowed.
  - **SC-2d (What a run keeps, 2026-12-16).** A value a run took, in a
    parameter, a `let` or a `for` statement's element, and reads after an
    `await`, in an inline action or in a closure that runs later, is what it
    was when it was taken. A store hands out a live record (ST-1), so such a
    value is copied where it is bound: path writes, reconciled answers and
    other runs' writes that come later do not change it. The rule covers plain
    data at any depth: primitives, arrays, records, and the records in an
    array or record the run made itself (`{ row, at }`, `rows.filter(…)`).
    - *Not copied.* A class instance, a `Map`, a `Set`, a `Date`, a DOM node,
      a function, and an object with a function or a getter of its own (a
      form, a query's result, a library's handle) are kept as they are and
      stay live; a copy of one would come apart from what its methods work
      on. A plain record that holds one keeps that member live, and is still
      a record of its own.
    - *Which reads are later.* One after an `await`, in an inline `action`,
      or in a closure that may run after the step that made it: a handler, a
      functional write's, an `onFlush`'s, one handed to a function the
      checker does not know. A closure run where it is written is part of the
      run: one given to a list's own method (`rows.filter(r => r != row)`) or
      to the prelude's `filter`, `map`, `every` and `indexOf`, and one called
      at once. A list method's closure that outlives it (`rows.map(r => () =>
      r.title)`), or that awaits, is later again (S-snapshot-2).
    - *Identity.* A kept record is never the store's, edited since or not,
      from the moment it is taken: `row == kept`, `rows.includes(kept)` and
      `rows.indexOf(kept)` are false, false and -1, and `rows.filter(r => r !=
      kept)` removes nothing. Comparing one is advice, `KEPT_IDENTITY`: where
      one side is a name the run keeps whose value came from a source, a prop
      or a caller, the other is not taken from that same name, and a record
      is what is compared. Compare ids. `row == null`, a string, a number and
      two reads of one kept list are compared as before (S-snapshot-3). A
      plain value that holds nothing of a store (a literal, a server's
      answer, a list `map` made) is kept itself, and costs a walk. The
      interpreter copies a record the program made once a source holds it,
      and the compiled program keeps that very object: its comparison is the
      one place the two differ, and it gets the advice too.
    - *Cost.* Which bindings are read later is decided when the program is
      compiled (`ref/src/kept.ts`, `compiler/src/kept.rs`); one read only
      before the first `await` is not touched. 10 000 rows take about 7 to
      10 ms untouched and 20 ms once read, one row 0.001 ms
      (eval/results/review-fixes-2026-12-16).
    - *Not covered.* A `for` region's row used directly in a handler of that
      row is read where it is used, and is live: it is the region's binding,
      not the run's. A JS function given a record gets the live one when the
      run does not keep it.
    S-snapshot-1, S-snapshot-2, S-snapshot-3.
  - **SC-2e (What a component was given, after a wait, 2026-12-17).** A run
    of a component (a handler, an action, a closure of its) that reads
    `props.…`, or an equation computed from the props, after one of its own
    `await`s is a compile error, `PROP_AFTER_AWAIT` (bin S). By then the
    parent may have given the component another entity (an editor switched to
    another note), or none (the editor closed), and the work would go on with
    the wrong one: `let ok = await check(draft); await save(props.note.id,
    ok)` saved the draft of note 1 as note 2's. An action the run calls after
    its wait is read as part of it. The fix is the value taken before the
    wait, `let id = props.note.id`, which SC-2d then keeps; `peek(props.…)`
    says the value as it is at that moment is meant (it may be nothing once
    the component is gone). A prop the parent gives as a callback
    (`props.onSaved(…)`) is the parent's to answer and is not refused:
    calling it after a wait is how a child reports back. Also refused, with
    the same code (2026-12-17, review fixes): a read after the wait through a
    `let` that names the props themselves (`let p = props; await …;
    p.note.id`: the props are live, not a record SC-2d keeps; `let n =
    props.note` is kept as it was, and `n.id` after the wait is note 1's); a read after the wait of a name an `{if x { … }}` narrows
    (RG-1c: a truthy→truthy switch keeps the branch open, so `x` may hold
    another entity by then, or be gone); and a closure the run hands on to be
    called later (a timer's callback, a debounced call, a listener) that reads
    the props or a narrowed name beside a value the run took as it made the
    closure — `let d = draft; later(() => { save(props.note.id, d) })` would
    send note 1's draft as note 2's. Its fix is to take the id with the
    draft, `let id = props.note.id`, or `peek(…)` when the value at the time
    the closure runs is meant. A closure that reads only the props (a live
    listener), a parent's callback, and a `for` row's binding are not
    refused. The rule is a check of the text: a value handed on to a JS
    function, or a record of the props kept whole before the wait, is not
    followed (compiler/test/safety.mjs, "props after a wait").
    *After a wait* is the paths that reach the read (2026-12-17, review
    fixes): a branch that cannot reach the code after it — it returns or
    throws, in every one of its own paths, `try`/`catch`/`finally`
    included — does not make what follows late. `if (draft == "") { try {
    await ask() } catch (e) {} return }; open(props.note.id)` reads the props
    before any wait, and so does the same with `e.preventDefault()`
    (`EXPIRED_EVENT_FIELD`); a branch that falls through after its `await`,
    a `catch` that falls through, or a `finally` that reads after the body's
    wait still makes it late.
- **SC-3 Lexical inheritance.** A closure created in a scope is in that scope.
  A `fn` value created in reactive scope is a pure function; a closure created
  in an apply block or handler is imperative and may write.
- **SC-4 Handler positions.** An event attribute in a view (`on*={…}`) takes an
  imperative function. An arrow literal written there is imperative scope
  regardless of the enclosing view; a named function there must be `io` or
  pure. The event is the function's parameter. An arrow there, as anywhere
  in imperative scope, is a plain run or an action by its body (06 AC-1b).
  *A handler is passed, not called (2026-11-22).* The attribute takes a
  function; `onClick={save()}` calls `save` while the view computes and
  hands the event what it answered. Where what is called is io — an
  action, an io import, a setter a library handed back, a method its
  declaration says answers nothing — the call is refused there
  (`ACTION_CALLED_IN_OWNED_SCOPE`, `IO_IN_REACTIVE`), on an element and on
  a component's handler prop, in the arms of a condition too, with the
  closure it meant: `onClick={() => { save() }}`. A call of a pure fn that
  answers a handler (`onClick={pick(id)}`) is an expression like any
  other.
- **SC-4a (Dispatch lifetime).** A browser event's `currentTarget` is
  borrowed during dispatch. At handler entry, capture the element for
  direct reads of that parameter's `currentTarget`, including simple local
  aliases, nested closures, named actions and `onFlush`. Keep the actual
  event and receiver. Reading the element's `value` later sees later edits.
  Save that field in a local for a dispatch-time value. Ordinary records
  retain ordinary field access. Stable fields such as `type` remain usable.
  Passing the event to another function after dispatch cannot restore its
  target. `EXPIRED_EVENT_FIELD` rejects recognized forwarding to a deferred
  reader. Arbitrary record storage, helper chains and JS callbacks are
  outside that check. (2026-12-17) What steers the dispatch —
  `preventDefault()`, `stopPropagation()`, `stopImmediatePropagation()` — is
  over once the handler has waited: called on the handler's event after an
  `await`, or in an action the handler calls after one, it is also
  `EXPIRED_EVENT_FIELD`; before the first `await` it works as written. The
  runtime recognises an event by its tag (`[object …Event]`), not by
  `instanceof Event`, so an event from an iframe's window, another realm,
  has its `currentTarget` captured as well.

---

## 3. Static rules

### E — Equations

- **E-1 (Equation rule).** In reactive scope, `x = e` declares `x` as the
  equation `e` over its free reactive variables. `x` has no statement position
  and is never a write target.
- **E-2 (Lifting).** Every expression in reactive scope denotes an equation. A
  constant is an equation with no inputs. `op(e₁…eₙ)` and `f(e₁…eₙ)` for pure
  `f` are equations whose inputs are the union of their arguments' inputs.
- **E-3 (Eager equations).** Each bound reactive equation, standing question and
  provision in a live instance evaluates at installation and settles when its
  tracked inputs change, even without readers. This can start a request or join
  changes through a shared result (05 H-3, S-core-eager). Place the request
  itself in the selected arm to condition it. Naming the request outside the
  conditional and selecting its answer later still starts the request. An
  untaken expression arm and an unmounted region do no work. Intermediates
  local to a value function follow E-9.
- **E-4 (Initializer is an assignment).** A source is declared with `:=`:
  `source x := e` assigns `x` the value of `e` once, in the instant the
  declaration is reached, and `e`'s inputs do not become inputs of `x`. The
  operator carries the meaning: `=` is always an equation (holds for all
  time), `:=` is always "assign the current value now" — once in a
  declaration, on every execution in imperative scope. There is no implicit
  snapshot anywhere; the other explicit one is `peek`. `source x = e` is
  a source with a standing question (06-stores ST-5).
  **Ruled 2026-10-23 (DV-6):** an initializer that reads a reactive value
  is a compile error (`SNAPSHOT_INITIALIZER`, bin S) unless the snapshot is
  written as one: `source email := peek(form.email)`. The text then shows
  what happens — `peek` is the snapshot read (E-5) — and an edit buffer
  seeded from the form is written exactly that way (examples/ai/wizard.rx).
  An equation proven fixed, including an imported `fixed` binding, needs
  no `peek`. A closure the initializer calls reads what its body reads: a
  record of closures is fixed, but `source s := fmt.total()` reads what
  `total` reads. This includes the selected answer of a named helper and
  the inputs it reads through another call, including private module
  sources, props and `ref` parameters. E-10 checks the same reads in
  value arguments. An explicit `peek` samples its operand. A row can
  still seed an editable field directly (S-surface-9). For a value that
  should follow its input, use an equation.
  A reactive argument to a value parameter is the same shape at a call
  (E-10).
  **Ruled 2026-12-14 (a seed that peeks a value with none yet):** when the
  value a seed peeks has none yet — a parent's first load, the component's
  own await — the seed waits for it: the source is assigned the first
  answer, and its readers are held under the nearest `loading` until then.
  The peek adds no input once the seed has answered; a write before it
  wins. The compiler reads such a seed in a computation of its own
  (`__rt.seed`), since Solid marks a component's setup pending for good
  when a caught pending read happens in it: the page stayed on its
  fallback (the package misuse benchmark's rc06; S-seed-peek). A setup
  call's value argument (MO-10, E-10) is the same read: when one peeks, the
  arguments wait as a seed does and the instance is made from their first
  answers, under its component, by its first reader (`__rt.instance`; f22,
  Formisch's `createForm({ initialInput: peek(props.profile) })`;
  S-seed-peek-setup). **Revised 2026-12-14 after review:** what may have
  no value yet is followed through the component, not only at the props:
  an argument waits when it reads (outside a closure) the props, an
  `await`, or a name bound to one of those — an alias (`p = props.profile`),
  an equation over one, a seed, or another waiting instance
  (`outer = createBox(inner)` where `inner = createBox(peek(p))`) — found
  as a fixpoint over the component's equations. Every shape of result
  waits: a plain value, a `ref` part (`() => instance()()`), a tuple or
  record of parts (each part read through the instance when called), and
  an RX fn that instantiates (MO-10) given such a value. The arguments are
  read untracked for the instance (they are a snapshot), but the names
  they wait on are first read tracked, so an alias whose own value is
  still pending is brought up to date before the snapshot is taken (Solid
  recomputes a memo only on a tracked read). The instance is made, under
  an owner of its own made in place, by a render effect of its own as the
  component is set up whenever the arguments are there, so a setup call
  made only for its effects still runs at once and once; its owner, and
  so whatever it set up, is disposed with the component (a component
  unmounted before the value comes never makes it); a rejection of what
  it waits for reaches the nearest `errored` as the read would. The
  component's view waits for it in a computation of its own (`__rt.after`),
  because a component in the view (a JS one: Formisch's `<Form of={form}>`)
  reads the instance as it is set up, which is the same pending read one
  level down. Both emitters, the oracle and the interpreter agree
  (S-seed-peek-setup-2; `bench/misuse/repros/peek-seed-under-await`
  drives each shape in a browser, server-rendered and hydrated). A known
  limit remains: a peek of a context, or of an instantiating fn's `ref`
  parameter, is not followed. (A server render whose awaited value
  rejects renders the `errored` fallback, with the message Solid's
  serializer masks, "Internal Server Error", as the same program without
  a setup call does.)
  **Revised 2026-12-15 after review.** A call reads what the callable's
  body reads: `a = () => props.name; box = makeBox(peek(a()))` waits, as
  do a closure called where it stands (`(() => props.name)()`), an alias
  of a pending caller (`b = a`, `c = () => b()`), a record field
  (`o = { get: () => props.name }`, `o.get()`) and an RX `fn` whose body
  reads one, found in the same fixpoint. A closure that is not called
  reads nothing, and its parameters shadow the names they bind
  (`f = (props) => props.name` read through a parameter is not the
  component's props). The call itself is the tracked read. Before, such a
  setup call was made at once from the pending read, and in a browser
  the component stayed on its loading view with no instance made
  (S-seed-peek-setup-3; `peekcall*.rx` in the repro).
- **E-5 (peek).** `peek e`, in reactive scope only, evaluates `e` against the
  values of the pass it runs in and contributes no inputs to the enclosing
  equation. A region instantiated by a change sees that change's answers:
  a component mounted by the frame in which its data lands seeds from that
  data (`source draft := peek(props.initial.name)`). (Refined 2026-10-24,
  found by S-ai2-settings: the first text said "the committed state", which
  seeded the draft from the failure the change was replacing; Solid's
  `untrack` reads the current values, and so does `ref/` now. Imperative
  reads still see σ, H-10.) It has
  no meaning in imperative scope, where every read is already a snapshot
  (SC-2). Reading an equation through `peek` adds no tracking edge.
  The equation itself still follows E-3.
- **E-5a (A kept peek of what changes).** (Proposed 2026-11-20.) A `peek` is
  *kept* when the expression it is in is kept and read again: an equation, a
  provision or a context's default, what a view reads (a `{…}`, an attribute,
  an `if` condition, a `for` list), a component's argument, a `ref` argument.
  A source's seed (E-4) and a value argument (E-10) are snapshots by rule, an
  effect's compute half runs its apply, and a closure reads when it is
  called: none is kept. A kept `peek e` whose expression reads nothing else
  that changes freezes it, and if `e` can change — a source written,
  guessed, refreshed or affected; something that awaits; a `ref` parameter;
  a JS reader or a field declared to hold (MO-10b, MO-10f); a field read
  through the instance a declared primitive made (`peek size.width`), or an
  equation bound to one, since the instance never changes but its fields
  track (MO-10b); a field read through a `for` row (`peek r.x`) whose list
  can change, since the row is a constant (RG-2b) whose fields are written
  by path or reconciled by key (ST-4a) while it lives (both revised
  2026-11-21 after review; the row itself, `peek r`, and a method called
  on an instance, which reads no field, stay constant; S-surface-8) —
  every reader keeps the first value. That is a compile error (`SNAPSHOT_KEPT`, bin S):
  drop the `peek` to read it live, or name the snapshot, `source saved :=
  peek e`. When the rest of the expression changes the `peek` is a sample
  (`n * 2 + peek n`) and is accepted. Writes to a source are always in its
  own module (MO-2) and a context is read-only beneath its provision (RG-7c),
  so what only another module can tell is a prop's arguments, a context's
  provisions and an `.rx` import. Checked one module at a time (the default)
  each of those can change; checked as the whole program (`--whole-program`)
  they change when an application, a provision or the export passes
  something that does (a least fixpoint over all modules). The whole-program
  check assumes JS applies the entry's exported components, the
  components passed to it as values, and the exported components of every
  module a JS host imports with `?rx-lib` (CP-4d; `--host m.rx`, which the
  Vite plugin's `rx({ wholeProgram: true })` finds by scanning the
  project's JS and TS modules and single-file components (`.vue`,
  `.svelte`, `.astro`, `.mdx`) for such imports, however spelled (an import,
  a re-export, a dynamic import or a `require`, in any quotes, with
  `rx-lib` anywhere among the query's parameters: whatever the plugin
  compiles as a library), each resolved as the bundle resolves it:
  by Vite itself where Solid's plugin hands front ends its resolver
  (`context.resolve`, every plugin's `resolveId`), else relative, through
  the aliases given as `rx({ alias })`, the same object as Vite's
  `resolve.alias`, and tsconfig.json's `paths`; one that names no file is
  reported, and a change to the hosts re-checks the build; Vite's answers
  are kept per plugin, since another configuration in the same process may
  resolve the same import elsewhere, and a host is matched under every name
  the checker may key its module by: hosts and modules are matched by their
  real paths, so a linked root, folder or file is one module, and the scan
  follows linked folders, a relative import resolved from where its file
  really is, as Node and Vite resolve it; the scan covers the Vite root,
  and a host beyond it, another app's page or a server's entry, is counted
  when `rx({ hostRoots: ["../site"] })` names its folder or file, its
  imports resolved relatively, then by its own project's tsconfig.json
  `paths`, then as this build does, revised 2026-11-21 after review; a host
  nowhere named is not seen),
  whose props can change, and nothing else;
  a module known only by its signature (MO-9) is not seen. It is opt-in:
  builds and the editor check one module at a time unless asked. (Solid:
  `untrack(data)` in a memo with no other source, or `<Ctx
  value={untrack(data)}>`, which `createContext`'s provider reads once
  anyway.) S-surface-6.
- **E-6 (Equality cuts).** An equation whose re-evaluation yields a value equal
  to its previous value has not changed: it is not part of the instant's cone
  from that point on, its dependents are not re-evaluated through it, and
  effects over it do not run. Equality for atomic values is `Object.is`.
  Equality for structured values is per path (06-stores); there is no
  per-equation override. "Notify even if unchanged" is not a thing an
  equation can ask for — a re-ask is quiet (V-9, H-9).
- **E-6a (Null tests) — 2026-12-21.** `x == null`, `x == undefined` and their
  `!=` forms, where `null` or `undefined` is written there, are JavaScript's:
  they hold for both and for nothing else, so `0`, `""` and `false` are
  there. `===` and `!==` against a written `null` or `undefined` tell the two
  apart, as in JavaScript. Between other operands `==` and `===` are the
  equality above. The language keeps `null` and `undefined` distinct
  everywhere else: `rows.find(…)` answers `undefined`, and a test written
  `== null` covers it (S-null-1).
- **E-7 (Equations are a system).** Within a reactive block the order of
  equation declarations is irrelevant; an equation may be used before the line
  that declares it. Only sources (their initializers, E-4) and effects (EF)
  keep declaration order. Each name is declared once. C-1 rejects cycles.
- **E-8 (Retention).** A bound equation keeps its result and change history
  for the instance's lifetime even when no reader currently displays it.
  Disposal ends that history. See E-6 and P-6.
- **E-9 (Parameters: value or ref).** A `fn` parameter is a *value* parameter
  by default; `ref x` declares a *ref* parameter, which denotes an equation
  inside the body. A call with only value parameters is **lifted** (E-2): it
  is an equation over its arguments' inputs and re-evaluates with them. A call
  to a function with any `ref` parameter, or whose body declares a source,
  effect, or region, or captures a context through `use`, is an **instantiation** (03 RG-6): it happens once at the
  call site. In an instantiation, value arguments are snapshots (E-4) and ref
  arguments are passed as equations.

  **Intermediate equations.** A value function can name ordinary,
  synchronous intermediates with `=`. The final expression computes
  the answer (S-core-3). Each call evaluates a local on first demand,
  at most once per call. E-7 and E-11 apply, including forward references
  and unselected branches. These locals need no persistent owner.
  A final record of calculated data can share these intermediates (S-core-4).
  For distinct explicit keys the call reads its field expressions in this
  evaluation and returns a read-only record. A panic in a field is raised
  when that field is read. Comparing records cannot demand that field.
  A block still instantiates when it publishes one of its own equations by
  name, returns a closure or retains a closure over its local equations,
  or binds an instance. An explicit record that depends on changing
  external bindings or has checked failures retains its live fields (RG-6d).
  The checker must establish that a calculated record depends only on
  parameters and fixed bindings (E-4).
  Keyed, deferred and per-row bindings, `pre`, `use`, `peek`, drafts,
  server functions, waits and pending or latest reads retain their
  existing owner. The optional `return` spelling has no effect on the kind.
  The calling convention follows the declaration through imports and
  re-exports. A call through an alias of a function that answers later
  still waits at an equation and has the same restrictions inside a helper.

  A trailing `?` on a parameter name
  permits omission. Subsequent fixed parameters must also be optional. An omitted
  value is `undefined`. An omitted `ref` denotes the constant equation
  `undefined`. A final value parameter `...xs: T[]` gathers the remaining
  arguments into an array, empty if omitted. Each argument follows the same
  snapshot rule as an individual value parameter. Selecting an element
  preserves the effect of that argument. A rest parameter cannot be marked
  `ref` or `?`. These markers survive signatures and TypeScript projection.
  Calls of named native functions may mix individual values and spreads
  in the rest positions, as in `join(prefix, ...a, "end", ...b)`. Each
  spread is evaluated once in source order. Pass every fixed argument
  explicitly before a spread. Use `undefined` to skip an optional one.
  The built-in `Math.min` and `Math.max` have only rest positions.
  Other positions report `INVALID_ARGUMENT_SPREAD`. Forwarding `...xs`
  preserves the effects of each element. For mixed arguments after a
  variable-length spread the checker considers every possible element
  at an uncertain index (S-module-54).
- **E-9b (A `ref` argument from JavaScript).** (Added 2026-12-13, G9, found
  porting @tanstack/solid-query and @formisch/solid.) A JavaScript host calls
  an exported function through the module factory (CP-4a, packages.md "What
  ships"), where an RX caller passes each `ref` argument as an accessor. A
  JavaScript caller may pass a getter, a plain value, or nothing for an
  optional one, as Solid libraries' `MaybeGetter` allows: the body reads the
  argument through the runtime's `refArg`, which keeps a function and reads
  anything else as a constant. A function given for a `ref` parameter whose
  value is itself a function is taken as its getter, as `MaybeGetter` takes
  it. RX callers are unaffected: they always pass an accessor.
- **E-9a (Returned setup factories).** A function can return an arrow
  whose expression body directly calls a named native instantiating
  function, as in `fn make(offset: number) => (n: number) => counter(n + offset)`.
  Given `start = make(10)`, each binding such as `one = start(1)` creates
  its own instance under the binding's owner. The factory can also be
  returned in a record and exported through another module. Its call must
  occupy the whole right side of an equation (RG-6). Calling it in a view,
  using it as a handler or passing it to `map` is invalid. The snapshot
  check (E-10) applies to value arguments captured when making the factory
  and to arguments supplied when binding the instance. A conditional can
  select an absent factory for an optional call. A choice between a setup
  factory and an ordinary function needs separate bindings (S-module-52).
- **E-11 (Lazy conditional).** In `c ? a : b` as an expression, only
  the selected arm is demanded; the equation's inputs are `c`'s plus the
  selected arm's, and change as `c` changes. The unselected arm is neither
  evaluated nor an input.
- **E-12 (Errors are values).** An equation whose evaluation throws has an
  *error value* in the frame. An equation or reader reaching an errored input
  is errored. There is no `try` statement in reactive scope: an error becomes
  fallback content at an `errored` boundary (03 RG-5, 05), and a rejection
  becomes an answer through `await e catch (x: C) => alt` (04 R-f-4); which classes may reach a reader is its
  `fails` row, and every one must be discharged (04 R-f). (Solid F-12.) An
  error in an apply block is imperative and ordinary.
- **E-13 (Computed keys).** A record literal may key a field by a value,
  `{ [K]: e }`, where `K` is a name an import binds or a path of one
  (`[keys.TAG]`). The key is read once, where the record is made, and is not
  an input of anything. It exists for JavaScript, which recognizes objects
  by such keys: a library's brand symbol (Formisch's methods read
  `form[INTERNAL]`), `Symbol.iterator` re-exported by a module. A key
  bound by the program (a source, an equation, a parameter) could change
  after the record is made, and is `COMPUTED_KEY_NOT_IMPORTED`; a key
  written as any other expression is `PARSE`. `.rx` has no way to read a
  computed field back. In an instantiating function's record result (03
  RG-6d) the computed field is one of the instance's live fields, beside
  the named ones (S-module-63; added 2026-12-13 for the Formisch port).
- **E-10 (Snapshot arguments).** At an instantiation, a value parameter
  receives a snapshot. Passing a *reactive* expression to a value parameter
  is therefore a silent loss of reactivity and is a diagnostic at the call
  site (`SNAPSHOT_ARGUMENT`, bin S) — not an error, because "options read
  once" is legitimate. The check lives at the call site because that is where
  both facts are known: the parameter's kind and the argument's reactivity.
  (First drafted as a rejection inside the function body; `ref/` S-region-6
  showed that rejects `counter(n, 10)`, the legitimate case.) An equation
  bound to what a declared primitive made, its value result (09 MO-10b), is
  made once and never changes, so reading it in an argument loses nothing
  and is no diagnostic (proposed 2026-11-19: `createRouter({ routeTree:
  rootRoute.addChildren(…) })`, S-module-22); a reader (`ref`) still is.
  A method called on the instance keeps that only when the primitive's
  declaration names the method (revised 2026-11-21 after review:
  `createRootRoute(…): any renders(later) methods(addChildren)`, 09
  MO-8i): a method so named makes its value once, from what it is given,
  which is checked as any argument is. A stable receiver says nothing of
  what another method gives back, so a method the declaration does not
  name is read as a call whose answer may change, and the argument is
  `SNAPSHOT_ARGUMENT` (S-module-22); E-5a reads it the same way, so a kept
  `peek inst.m()` of an undeclared method is `SNAPSHOT_KEPT` (S-module-20).
  **What counts as reading through the instance (ruled 2026-11-22).** The
  instance stays one where the checker knows what is done to it: named,
  passed whole, a declared method called on its own name (or an alias's).
  Anything else that reads through a value that *may be* the instance is
  a read of what may change, and which values may be it is 09 MO-10k's
  rule, by mention, with no value followed: a field read, an index or a
  method call on an expression that mentions the instance — a record or
  an array holding it (`w = [clock]`, then `w[0].now()` and
  `w[0].format()` too: the checker does not read a name's value to know
  which slot is the instance), what a call given it returns, however it is called
  (`keep(keep(clock)).now()`, `o.f(clock).now()`, `mk(clock)().now()`,
  `[].concat([clock])[0].now()`), a parameter of a closure handed it
  (`map([clock], (c) => c.now())`) — and handing it to a function of
  `.rx` the checker cannot see into (an `.rx` fn, a prop, a closure held
  in a record: `o.read(clock)`). A JS fn, or a method of a JS import,
  takes it whole, which is the exemption. And a closure reads when it is called (E-5a), which is also
  here: a call of a closure written at the call, or of the closure a
  name is bound to, reads what its body reads, so `f = () => clock.now()`
  then `createLabel(f())`, and `f = () => n` for a written source `n`,
  are snapshots, as `peek f()` kept is `SNAPSHOT_KEPT` (the earlier
  rule looked at the names an argument reads and took a closure's name
  for a constant).
  **A closure kept in a value (closed 2026-11-22).** The same holds
  wherever the closure is kept: a call whose callee is read out of a
  value — `box.read()`, `fs[0]()`, `mk()()` — may call any closure that
  value holds, by mention (every closure written in its expression and
  in the closures those return, and in the values its names are bound
  to), and reads what each of them reads: `box = { read: () => n }`,
  then `peek box.read()` kept is `SNAPSHOT_KEPT` and `createLabel(
  box.read())` is `SNAPSHOT_ARGUMENT` (the fourth review: a closure in a
  record lost what its body reads, and the value was frozen). Where what
  is written names the slot, the call is of that slot's closure alone:
  a field of a record literal, an index of an array literal, through
  the equations and locals that name it (neither is ever written), so
  `box = { read: () => n, unit: () => "items" }` leaves
  `createLabel(box.unit())` a constant. A method of a JS value — an
  import, the instance — is not a closure of `.rx`: what it answers is
  the rule above. And a slot of a literal written where it is read is
  that slot, for a value as for a closure: `createLabel([clock, 5][1])`
  reads `5`, not through the instance (`w = [clock, 5]; w[1]` is still a
  read through `w`: only what the expression itself says). *Guarantee:* an argument, or a kept `peek`, that the
  checker takes for made once reads no field of a primitive's instance
  and calls no method its declaration does not name, through any `.rx`
  expression; it rests on the declaration's `methods(…)`. S-module-20.
  The word changes nothing at run time
  and nothing of the result's shape. The instance is the object passed
  whole, whether its declared result is a value or a record of parts.
  So is a field read through such an instance, or an equation bound to one
  (`w = size.width`), since a primitive's fields track (MO-10b), revised
  2026-11-21 after review: only the instance passed whole, or a method
  called on it, which reads no field, is exempt (S-module-20).
  So is a field read through a `for` row (`counter(r.x)`), revised
  2026-11-21 after review: the row is a constant (RG-2b), so its name was
  passed over, but its fields are written by path or reconciled by key
  while it lives (ST-4a). The row passed whole reads no field. The two
  snapshots that are meant say so and are no diagnostic: a source's seed
  (`source draft := r.x`, E-4) and `peek r.x` in the argument
  (S-surface-9).
  So is an equation that never changes (proposed 2026-11-19): one that
  awaits nothing, reads no context, and reads only pure JS imports,
  components, error classes and such equations — a validation schema built
  at module level, `schema = object({ email: pipe(string(), isEmail()) })`,
  passed to `createForm({ schema })`. A lifted `fn` whose free names are
  fixed and which reads no context, wait or previous value can also be
  used on fixed inputs. A generated `fixed` row carries that proof for
  callers (MO-3). Check the actual inputs too. A schema that reads a
  source is still a snapshot (`examples/formisch`).

### W — Writes

- **W-1 (Write position).** `x := e` as a statement is legal only in
  imperative scope (SC-2) and only when `x` is a source (V-1); as a
  declaration (`source x := e`) it is the initializer (E-4). An equation, a `peek`, a function
  parameter, or an imperative local written with `:=` is a plain local, not a
  source.
- **W-1a (Nothing is changed in place) — 2026-11-22.** A write is the
  only change of a value `.rx` holds: it is what tells the readers. An
  Array's method that changes it in place — `push`, `pop`, `shift`,
  `unshift`, `splice`, `sort`, `reverse`, `fill`, `copyWithin` — called on
  the value of a source, an equation, a prop, a provision, a row of one
  (a `for`'s, a loop's), the value a functional write is given (`rows :=
  rs => rs.reverse()`), or a local that names a path of one (`let first =
  rows[0]`) is `MUTATION_IN_PLACE` (bin S), in either scope: `rows.push(x)`
  in a handler changes the array and no reader hears of it (a method the
  receiver's declaration gives as a command is its own, not the Array's:
  `router.history.push(path)` is io, 09 MO-10b, S-module-68);
  `props.items.sort()` in an equation reorders the parent's source under
  it. This is Solid's own trap (a signal's array pushed to, a store
  written outside its setter, a memo's value sorted), made a refusal. The
  ways through are the language's: a write (`rows := rs => [...rs, x]`),
  and the methods that answer a copy (`toSorted`, `toReversed`,
  `toSpliced`, `slice`, a spread). What the code made itself is its own
  to change (`let xs = [...rows]; xs.push(x)`), a library's draft is
  changed by its methods (09 MO-10i), and a JS instance's methods are its
  declaration's. The check reads names, as 09 MO-10k's do, and the method
  by its name: a Map's or a Set's `set`, `add`, `delete` and `clear` are
  left out, their names being any object's.

  A literal index such as `rows["splice"]` selects the same method as
  `rows.splice`. A local alias keeps the original restriction through
  `peek`, `latest`, `pre`, a conditional, or either possible result of
  `&&`, `||` and `??`. A new array made by spreading is a separate
  container. Its rows still refer to the original elements. The same
  applies through shallow copies such as `slice()` and `filter(…)`.
  Given a source of arrays, `let copy = rows.slice()` permits
  `copy.push([1])`. Writing `copy[0].push(1)` would change the source
  without a write. Copy the selected row before changing it. A mutator
  invoked through `call`, `apply` or `bind` checks the supplied receiver.
  A JS module's constant (`export const roles`, typed or not) is one value
  every importer of the module shares: changing it in place while a view
  computes changes every other reader's and re-runs reverse it again
  (2026-12-14, the package misuse benchmark; S-module-73), so it is
  checked as an equation is. So is what a JS function's reader answers (a
  `ref` result: `people = useLoaderData(…)`, a router's or a query's cached
  data): the library's value, borrowed as an imported equation is (r36).
  **Revised 2026-12-15 after review.** Which shared value a receiver is
  comes from the value signature (09 MO-3a, the summary's *origins*), not
  from the receiver's syntax: an item or a field of a literal that holds
  it (`[roles][0]`, `({ roles }).roles`, `({ ...{ roles } }).roles`), what
  a function or a callback answers when that is the value
  (`pick(roles)`, `[roles].map(x => x)[0]`, `find`, a called closure)
  are the value itself. A copy is a new container whose items are the
  value's items (`[...roles]`, `roles.slice()`, `{ ...o }`), and a field
  written after a spread overrides the spread's (`({ ...o, roles: [] })
  .roles`). The value's identity is followed this way for every rule that
  asks for it (W-1a and MO-10i's draft check).
  **Revised 2026-12-15 (soundness round, stage 2).** A function's
  parameter is its caller's value, never the function's own: a `fn`, or a
  closure, whose body changes a parameter in place (`fn add(xs) {
  xs.push("y") }`; a path or an alias of one, a helper's answer that is
  one, a callee that changes it, a list of them handed to a built-in's
  callback that changes its item) *changes that argument* — its value
  carries the position (`mutates`, as a draft parameter's, 09 MO-10i), and
  the check is made at each call, where the caller's value is known:
  `add(src)` is `MUTATION_IN_PLACE`, `add([...src])` and a list the
  caller made are not. So is a call through Function.prototype's own
  (`same.call.call(add, null, src)`, `add.apply(null, [src])`), through an
  alias (`let f = ys => ys.push(1); f(src)`), and a built-in that hands
  the items to such a callback (`rows.forEach(add)`, `[roles].map(rev)` in
  the view). A fn or action carries the paths to receivers it may
  change in its signature (09 MO-3, `mutates([…])`). For example, an
  action calling `o.tags.push(t)` can receive `{ tags: rows }` even when
  the parameter type only requires a method named `push`. The check at
  the call still sees the write to `rows`. A fresh copy of the outer
  record alone still shares `tags`. A draft or a module value given in a handler is
  checked as before (a JS module's value only while a computation runs).

  Render prop parameters (MO-11k), imported equations and store reads
  beside a draft setter (MO-10i) are also borrowed. For immediate array
  callbacks, the row and collection parameters come from the receiver.
  A comparator receives two rows. A reduction with an explicit initial
  value takes its accumulator from that value, otherwise from the list.
  A fresh accumulator is local to the reduction. See S-check-3,
  S-module-14 and S-module-25.
- **W-1b (A list changed in place is the function's own) — 2026-12-16.** An
  Array's method that changes it in place (W-1a's nine) is written on a
  list the function made and alone holds: a literal, a copy (`[...rows]`,
  `rows.slice()`, what `map`, `filter`, `concat` or `toSorted` answers), or
  a local bound to one, until something else may hold it. Anywhere else it
  is `LIST_NOT_OWN` (bin S): on a parameter (`fn newest(xs) =>
  xs.reverse()`), on a list since written to a source, put in a record,
  answered or given away, on another name for one, and from a closure given
  to a function that may run it later. W-1a names whose value is changed
  when it can; W-1b refuses the change when nothing says it is the
  function's own. The ways through are W-1a's: a copy first, or the method
  that answers a new list (`toSorted`, `toReversed`, `toSpliced`, `slice`).
  - A list's own callbacks run before it answers: `rows.forEach(r => {
    kept.push(r) })` fills a list of the same function, and `reduce`'s
    accumulator is the list it started from.
  - A callback that takes the whole list may keep it. `xs.forEach((x, i,
    all) => { held := all })`, a rest parameter that reaches it (`(...a) =>
    a[2]`) and a callback named elsewhere share the list. So does `await`:
    a list is no promise, and `let ys = await xs` is another name for it.
  - A method that makes a copy makes one of a list. `table().filter("x")`
    is whatever `table`'s declaration says, which may be a list the module
    keeps, so it is copied before it is sorted. A receiver declared `any`
    has no list's methods to rely on, and may be a list when one changes
    it.
  - A named fn that makes a fresh list on every path gives its caller
    a new list. `let xs = copy(rows)` can be followed by `size(xs)`
    and `xs.push(1)` if `copy` returns `[...rows]` and `size` only reads
    the length. The same proof follows each call across module boundaries.
    Returning the argument, storing it, passing it to unknown code, or
    keeping it through a pending call can all share the list. A call to
    an action that awaits needs to finish first.
  - A library's draft follows MO-10i. A record with a command named
    `push` or `reverse` can use it. A choice between that record and an
    array still needs the list check. A method name alone cannot prove
    the receiver is a record. See MO-3 for the proofs an import carries.
  - A list a JS module owns (a queue, a log) is changed by that module: it
    exports the operation (`export fn enqueue(job: Job): void`), and the
    `.rx` calls it.
  See S-action-7; 14 §9.3 says how it is read.
- **W-2 (No writes in reactive scope).** Reactive scope has no statement
  position; a bare `x := e` there (without `source`) is a parse error, not a
  semantic one.
- **W-3 (Instant).** All writes performed by one imperative run — one handler
  invocation, one apply block, one resumed continuation — form one instant
  (V-6). An action's body, declared or inferred (06 AC-1b), is one change
  across its continuations (AC-1). There is no API to split or merge instants from inside a run:
  `onFlush` (EF-8) does not split one, it schedules another run. A
  run whose writes all equal their slots' values (E-6) changes nothing and
  opens no instant (ruled with DV-5, 2026-10-23: the earlier "an equal
  write still opens an instant" existed only for the frame-indexed `pre`).
- **W-4 (Visibility).** A write is not visible to any read, in any scope, until
  its instant commits. Within the run that wrote it, `x` still reads the
  committed value. (Restates Solid F-10 for the synchronous case.) So a
  read of a source the run's own change has written is a compile error
  (`STALE_OWN_READ`, 06 AC-1d): it could only mean the write.
- **W-5 (Writer scope).** A source is written only through its own name, by
  imperative code in its declaring region or a region nested in it. Props,
  parameters, contexts and imports are read-only; the owner passes an action
  to let other code write. (Full rule: 03-regions O-4, ruled 2026-10-31.)
- **W-6 (Functional writes).** [ruled 2026-10-22] `x := f`, with `f` a
  function, writes the result of applying `f` to the slot *as it stands at
  the instant* — after the writes before it in the same instant — rather
  than to σ. Writes to one slot from several imperative runs in one
  instant therefore compose in run order; value writes still replace. A
  path target applies `f` to the path's value. Solid: the setter's updater
  form, `setX(f)`. The function returns a replacement. Its input remains
  borrowed (W-1a). Starting an action is `ACTION_IN_SETTER`. Writing or
  guessing another value inside the updater is `WRITE_IN_SETTER`. These
  constraints follow aliases and calls to known helpers. Compute the replacement in the enclosing handler
  or action and call the action there (S-infer-called-action). (Found by S-region-7: two fields registering with their
  form in the same instant each read σ and the second value write erased
  the first.)

### IO — Effectful functions

- **IO-1 (One-way taint).** `io` is a row the compiler infers: a function
  is `io` iff its body writes a source, calls an `io` function, or calls a
  value whose type carries `io`. Taint only rises. `fn` is pure by
  definition (an `io` body in a `fn` is a compile error); `action` is `io`.
- **IO-2 (Call position).** An `io` value may be called only in imperative
  scope. Calling one in reactive scope is a compile error (the write rule,
  W-1, cannot be bypassed through a call). Carrying it is not calling it.
- **IO-3 (FFI).** Every JS import is `io`. `import pure { f }` is the one
  assertion that lowers taint; it is the trust boundary and is unchecked
  for JS. There is no `io` keyword. (Full rules: 04-rows R-io-1..4.)

(The other rows — `pending`, `lane` — and inference: 04-rows.)

### C — Causality

- **C-1 (No instantaneous cycle).** The input relation over equations, taken
  within one instant, must be acyclic. A program with a cycle `x → … → x` not
  broken by `pre` is rejected.
- **C-2 (pre).** [ruled 2026-10-23, DV-5: Solid's] `pre x` denotes the value
  `x` had **before its most recent change** — not in the previous frame.
  An unrelated write, equal or not, does not move it; it moves in the same
  instant as the change it precedes (S-core-1 instant 1: `2 prev 0`). Before
  `x`'s first change it is `undefined`. Two cases:
  - inside `x`'s own equation, `pre x` is `x`'s current value — the one this
    recompute replaces (Solid: the memo's `prev` argument). It contributes
    no dependency, which is how a cycle is broken (C-1).
  - of another node `y`, `pre y` is an **input of `y`**: it reads `y`
    (so `y` stays evaluated while something reads `pre y`, S-core-1
    variant instant 5: `prev 14`) and it is an instantaneous edge — `a =
    pre b; b = a + 1` is a cycle (C-1). Lowering: a companion memo carrying
    (current, previous).
  (The first draft, frame-indexed `pre`, moved on unrelated instants —
  S-core-1's old `prev 2` at an equal write — and could not be lowered
  without a frame clock.)
- **C-2a (Initial value).** `pre x -> e` is `pre x` where that is defined and
  `e` otherwise. `pre x` has type `T | undefined`; `pre x -> e` with `e : T`
  has type `T`. This is the only way to discharge the `undefined`; there is no
  implicit default. (Solid's `(prev = v) => …` default parameter is this form
  attached to the operator instead of to the consumer's signature.)
- **C-3 (An apply does not feed its own compute).** [ruled 2026-10-23] An
  apply block whose own statements write a source that its compute half
  reads — directly or through the equations it reads — is a compile error
  (`EFFECT_WRITES_OWN_SOURCE`, bin S): it is a loop across instants that
  either never settles or settles after showing a wrong frame, and every
  converging form has a direct spelling — an equation (`clamped = …`), a
  source with a question (`source selected = …`, ST-5), or the write moved
  to the event that changed the inputs. A call from apply includes the
  source writes in its callee's summary, including an action selected
  from a record or list, a called local closure, a known immediate callback
  and the body passed to `onFlush`. Merely creating a timer, listener or
  cleanup closure does not invoke it. Indirect cycles across effects, props,
  factories or provisions can escape the static check. (2026-12-17) The
  effect's cleanup is part of its apply: a returned cleanup that writes a
  source the compute half reads (`return () => { n := 0 }` in `effect (n)`)
  is the same error, with its own message, and so is an `onSettled` or
  `onFlush` callback registered there that writes one, called directly or
  through an expression closure.
  A helper that returns `p.n * 3` reads the `n` of the instance given
  as `p`. The same applies if a helper reads it through a callback's
  result. Substitute the actual instance at the call, through an import
  too. Writing the other instance's source remains legal. `peek(p.n)`
  samples a getter at that read. It cannot undo the read already made
  when an eager argument was built.
  *Callbacks a callee calls (2026-12-17, package audit).* What an action
  or an `fn` calls of its parameters before its call ends is a fact of the action
  (`invokes`): it calls the parameter, a field or an alias of it, hands it
  to a callee at a position that callee calls (or calls it inside a
  closure handed there), or puts it in a list whose method's callback
  calls its item. The fact is computed to a fixpoint for actions, `fn`s
  and closures (statement-bodied or of one expression), carried by a value
  through aliases, selections and the summaries of fns such as
  `pass(invoke)`, and crosses modules as the action's or `fn`'s signature
  word `invokes([0])` and, for a closure in a value row (an exported
  closure, a record's field, a fn's result), as `"invokes":[0]` in that
  value (09 MO-3; signature version 6). At a call in an
  apply, what is given at such a position runs as part of the apply:
  every function an argument written there holds (a record's fields, a
  list's items) and the functions held in the fields and items of another
  value. So `invoke(bump)`, `invoke(() => { bump() })`, `let a = invoke;
  a(bump)`, `pass(invoke)(bump)`, `apply(bump)` with `fn apply(f: () =>
  void) => f()`, `twice(bump)` (an action that hands its
  callback on), `field({ run: bump })` and `[bump].forEach(f => { f() })`
  are the error whether `invoke` is local, imported from source or from a
  built package, or re-exported; a callback the callee ignores, stores, or
  hands a host as a `handler` (called later) is not.
  *No depth limit (2026-12-18).* The analysis has no cutoff past which a
  callback counts as not called: closures nested at a call or in a body
  are entered each once, however deep (it stopped at 8, and a chain of
  named closures used two of the 8 per link); a value's fields and items
  are read at every depth, the value being bounded already (14 §9.5; it
  stopped at 4); aliases are followed until a name repeats (it stopped
  at 16); and the fixpoint runs until nothing grows — each summary is a
  set of its owner's parameter positions that only grows, so it ends
  within one round more than there are parameters (it stopped at 64
  rounds: a chain of 65 actions handing a callback on was not followed).
  Were that bound reached, every summary would be every position. The
  callables are visited callees first, so a chain settles in one round
  and one to confirm it (eval/results/callback-bounds-2026-12-18).
  *Fields and answers (2026-12-18, follow-ups).* A fact names the part of
  a parameter called, not only its position: `o.k()` is `invokes([[0,
  ["k"]]])`, `o.a.b()` is `[[0,["a","b"]]]`, and a part called through a
  name (`let m = o.k; m()`), a selection of a fn (`pick(o)()` with `fn
  pick(o) => o.get`) or another action's fact is the same part. At the
  call, only the functions held at that part of the argument run: `reach({
  k: bump, j: () => 0 })` is the error and `reach({ k: () => 0, j: bump
  })` is not. A part that cannot be named is the whole of what holds it,
  so the answer is never narrower than the program: a computed key
  (`o[k]()`) is `"*"`, every field; a part chosen by a condition (`(c ?
  o.a : o.b)()`) is each part; a spread or computed key in the record
  written at the call can be any field; a path is cut at 8 segments, the
  cut naming everything below it; and a value the analysis cannot read
  is every function it holds. `"()"` in a path names what calling the
  part answers: `o.get()()` is `[[0,["get"]],[0,["get","()"]]]`. A
  closure a callee returns is followed when it is called: `defer(bump)()`
  and `let d = defer(bump); d()` with `fn defer(f) => () => f()` are the
  error, through any number of results (`curry(bump)()()`), names and
  closures (`apply(() => defer(bump)())`), from source or a built package
  — a fn's result already carries what calling it runs (its `runs` and
  `answers`). `defer(bump)` not called, called in a handler or kept is
  not. A parameter handed to a callee that is itself a parameter
  (`hof(f, g) { f(g) }`) was taken as called whatever `f` is; since
  follow-ups 3 (below) it is called where what is given for `f` may call
  it. Signature version 7 carries the paths (09 MO-3); a version
  6 package, whose facts name whole parameters, is stale
  (eval/results/callback-followups-2026-12-18).
  *What a source holds; what an action answers (2026-12-18, follow-ups
  2).* A source is read, where a call reaches it, as every function it
  may hold, each at the path it is held at: its first value (stored as
  it is), each value written (`f := { k: bump }`, `f.k := …`), and, for a
  function written (an updater, W-6), what it answers given the value
  before — to a fixpoint, a value the updaters keep growing past 8
  rounds being opaque. An effect's `$n` is what its input holds. So
  `$1()`, `reach($1)`, `$1.k()`, `let g = $1; g()` and `($0 > 1 ? $1 : …)()`
  in `effect (count, f)` are the error when anything writes `f` a function
  that writes `count`; a source is never taken to hold only its first
  value. A value written that names a parameter of the action, `fn` or
  named closure it is written in is read with what every call of that
  callable in the module passes there (`set(bump)` with `action set(h) {
  f := () => h }`); if the callable may be called from elsewhere (it is
  exported, or handed on as a value) a parameter whose declared type is
  not data may be any function (which types are data: below). What a call passes to a parameter
  declared as data is not read, and a source declared as data holds no
  function, unless a value given there may hold one all the same (below). A parameter of another callable is
  the same by its type; one of a closure bound to no name is what its call
  passes beside it (MO-10k: the receiver of `[bump].forEach(h => …)`, at
  every path), except a list method's item over a list written here
  (below). A
  function the checker cannot follow (`opaque`: given from elsewhere, or
  past a bound) may write any source: an apply that calls one is the
  error for each source it reads that may change (one this module writes
  after its first value, or an import), with its own message. What an
  action answers (each `return` not in a closure) is part of its value as
  a fn's result is, so `pick({ k: bump })()` with `action pick(o) { return
  o.k }` is the error, through aliases, records answered, other actions'
  answers and `await` (`let c = await pick(o); c()` calls `o.k`); a
  callback a fn or action answers calls only the part of its argument it
  names (`viaFn({ k: () => 0, j: bump })()` is not the error). Both cross
  modules in the signature: an exported source's value carries what it
  may hold (opaque where given from elsewhere) and an action's `value`
  what it answers (signature version 8, 09 MO-3); a version 7 package is
  stale (eval/results/callback-followups-2-2026-12-18).
  *A callee not known here (2026-12-19).* One rule, in place of the
  forwarding and handing-on facts of 2026-12-18 (`passes`, `hands`): a
  function given to a callee the body does not know (a parameter, a part
  of one, what calling one answers, what a closure is called with) is
  taken to run there and then, with everything calling it answers, by the
  body that gives it. So `hof(o, f) { o(f) }` calls `f`, `hofAns(o, f) {
  o(f)() }`, `let r = o(f); r()`, `invoke(o(f))`, `o(f)[0]()` and `o(f).k()`
  too, and `hofW(o) { o(bump) }` writes what `bump` writes, whatever is
  given for `o`. The callee's own position is what is called (`invokes`)
  and what is given is called or written (`invokes`, `writes`): nothing
  about the pair crosses a call, so the same program is read the same way
  in one module, through an import, an installed package and its
  re-exports. The facts it replaced missed the writer a forwarder got back
  and called (`hofAns((g) => g, bump)`). What it refuses beyond them is
  deliberate: `hof(ignore, bump)` and `hofW(ignore)`, where `ignore` is
  known at the outer call, are the error; make the inner call where it is
  written (`ignore(bump)`), or hand the writer to an action that stores it.
  What is called of a value known here (an action, a fn, a closure, a
  `let` or a choice of those, a record or list written here) is still read
  as it is: `keep(bump)`, `later(bump)` and `apply(ignore)` are not it.
  A local closure is a callable like another: what a called one calls, is
  given at the rest of its parameters, or answers is read where it is
  called (`let r = () => f(); r()`, an IIFE, `(() => () => bump())()()`,
  `(...gs) => gs[1]()`), and so is each side of a callee chosen by a
  condition (`let g = c ? o : ignore; g(f)`). What a factory makes keeps
  its instance: `m = mk(); effect (m.c) { m.b() }` is the error when `b`
  writes the `c` the effect reads, and with a second `k = mk()`, `effect
  (k.c) { m.b() }` is not; a factory's own sources are named by the factory
  and the equation that made them. An instance the module cannot name
  (given through a prop, shared through another module's export, or one of
  two that one factory makes inside another) may be any instance of that
  factory.
  *Types (2026-12-19).* A parameter declared as data is not read. A type
  is data only when its grammar says so: a literal or primitive, a record
  whose required fields are data and of which one is not a function's own
  (`{ name: string }` and `{ length: number }` admit a function, `{ id:
  string; name: string }` does not), a list, tuple, choice, mapped or
  conditional type of data, `Record`, `Map`, `Set`, `Promise`, `Partial`,
  `Pick` and the like of data, and a platform object (`HTMLElement`,
  `MouseEvent`). The names in it are resolved in the module, its imports
  (through a module's signature, a `.d.rx` declaration or a relative
  TypeScript file: `import type { Todo } from './api.ts'`), recursively and
  across modules, with their type parameters' arguments and defaults.
  Anything else is open: none written, `any`, `unknown`, `object`, `{}`, a
  function or a method, a record that is all optional function-like names,
  a qualified name, a type of a package's TypeScript, a name nothing
  resolves. A value whose type TypeScript did not check against the
  parameter's (one of `any`, inferred or written, as the argument or a type
  argument of a call, or a default) keeps every function even at a
  parameter declared as data: rx-tsc says nothing there (`holderS(anyOf())`,
  `let c: any = bump; install(c)`). Given to an imported action that keeps
  it and writes a source, it is held by that source in the module that gives
  it; an effect of the action's own module takes the declaration at its word.
  A bare type parameter's value is opaque but *checked*: TypeScript has
  already checked it where it is given, so at a parameter declared as data
  it gives nothing. A type parameter bounded by data (`<T extends H>`) is
  open, since a subtype of `H` may be a function.
  *What a type hides (2026-12-21, second review).* TypeScript looks at the
  extra fields of a value only where it is written in place, so a source,
  a parameter, an answer or an equation declared as data may hold a wider
  value with a closure in it, with no `any` in the program. A value given
  there is followed to where it is written: through names, choices, fields,
  `let`s, the answer of a `fn`, an updater or a list method, the source it
  is read from, and what each call in the module gives a parameter. The
  walk ends at a type of strings, numbers, booleans, `null` and
  `undefined`, which can hide nothing. A value of unknown type counts as a
  function only where no declared type stands between it and the place. A
  function found makes the place read as written. An exported action that
  stores a record or a list says so in its signature (09 MO-3, `stores`),
  and the module that gives the value is checked. What a declared
  JavaScript function answers is what its declaration says, and holds what
  the function was given as far as its types allow (04 R-io-3b). Where a
  type could not be shown to be data the error says which one and what to
  write, at the effect. The boundary against rx-tsc is tested
  (compiler/test/callbacks.mjs).
  *List methods.* A list method's callback that is given an item first
  (`forEach`, `map`, `filter`, `find`, `findIndex`, `findLast`,
  `findLastIndex`, `some`, `every`, `flatMap`), over a list written here
  (through `let`s and choices, no spread), reads its first parameter as
  each item as it is, and calls only the part of each item it names: `[{ k:
  show, j: bump }].forEach(r => { f := { k: r.k } })` then `$1.k()` is not
  the error; `reduce`, `sort`, a spread and a list from elsewhere keep
  MO-10k's reading. Limits: a list method's copy followed by a call of its
  item's answer is cut to the list; a JS host's callback parameter is
  called now only as its declaration says (`onFlush`, `onSettled`, list
  methods) (eval/results/package-fixes-2026-12-17); a JS function given a
  closure is taken to pass it only what the call passes beside it (MO-10k);
  a call through a prop is not a callee not known here. Signature version
  10 (09 MO-3; eval/results/callback-simplify-2026-12-19).
  *At run time (2026-12-17, review fixes).* The guarded runs are an
  effect's apply, an `onFlush` and an `onSettled` callback, of any
  component, counted together: a keyed child that remakes its own effect
  through a changing key is the same work as an effect that feeds itself.
  When over 1,000 of them have run and over a second has passed without the
  browser running an ordinary task (observed as a `setTimeout(0)` and a
  `MessageChannel` message posted together both having run: engines starve
  different queues behind a burst — Chromium every ordinary task, Firefox
  its timers behind a WebSocket's frames, WebKit its network answers
  behind messages. Until 2026-12-17 (remaining fixes) it was a
  user-blocking `scheduler.postTask`, which jumps the queue, so a page with
  `postTask` was never paced and its timers waited behind a whole burst,
  ≈2.7 s for 3,000 updates at 1 ms), the runtime does not stop anything: it *throttles*. Each
  guarded run that follows waits for a task of its own (an effect runs once,
  with its latest inputs), so the browser answers input between them and a
  finite burst — 3,000 worker or `MessageChannel` messages at 1 ms, a
  2,000-line WebSocket replay on a slow device, 1,500 cached `await`s —
  finishes, with or without `postTask`. The deferred runs are posted as a
  pair of tasks, the runs and a closing task behind them; work started
  between the two was started by those runs. A window in which the runs
  restarted themselves is a strike, and three strikes spanning a further
  second make it a loop: the runs then waiting fail with
  `REACTIVE_FEEDBACK`, where their own errors go: an effect's to its
  `<Errored>` (without one Solid halts the page, as for any uncaught effect
  error), an `onFlush` callback's to the page's error handler, the rest of
  the page going on. A real loop blocks the page for about a second, then
  runs throttled — other buttons answer — until it is stopped about a
  second later.
  Limits: this protects responsiveness, with no proof of divergence; a
  loop that waits for a real task each time (a timer chain, a message
  ping-pong) is not a microtask loop and is not stopped; a long valid
  burst is coalesced while throttled, so an effect sees only the latest
  inputs of each window (S-check-2, `ref/units.ts`
  `a_flush_chain_stops_by_count_and_time`, eval/results/review-fixes-2026-12-17).
  Input is not what waits: during such a burst an unrelated click's handler
  runs within ≈3 ms of the click in Chromium, ≈100 ms in Firefox and ≈50 ms
  in Playwright's WebKit; an ordinary timer still waits up to the second
  before pacing starts (≤1.4 s measured), and a burst of messages the
  browser serves before timers (Firefox's `MessageChannel` and worker
  messages) is not paced at all, nothing else waiting
  (eval/results/remaining-fixes-2026-12-17, `resp2.mjs`; composition.mjs in
  the three engines).
- **C-3a (State is not derived through an apply) — 2026-11-22.** An apply
  block's own statement that writes a source declared in the effect's own
  block, with a value or a path computed from reactive values, is a
  compile error (`EFFECT_RELAY_TEAR`, bin S). "Computed from reactive
  values" is read off the write, and only what is written counts: the
  expression reads `$n` (what the effect fired for), a source, an
  equation or a prop — an input read by its name too — directly, through
  operators, pure calls and an updater's body (`x := v => v + $0`), or
  through a local bound to such an expression. Two programs are under it,
  and they are one mistake:
  - the value reads what the effect does not take as an input (`effect ()
    { total := qty * price }`): the block runs when its inputs change —
    with none, once — so the source is computed from the others as they
    were then and never follows them. It is E-4's snapshot (`source total
    := qty * price` is `SNAPSHOT_INITIALIZER`) written as a statement;
  - the value reads only what the effect fired for (`effect (qty, price)
    { total := $0 * $1 }`, `effect (n) { history := [...history, $0] }`):
    an equation written the long way. The apply runs after the instant
    that changed its inputs has been observed (§4), so one frame shows the
    new input beside the old source (H-1 says the screen is one consistent
    frame; this one is not), every reader of the source runs twice, and
    the server, which runs no apply block (10 SV-2a), never computes it:
    the page is served with the seed.
  Every such value has a direct spelling, so nothing is lost by refusing
  it: an equation (`total = qty * price`); a source with a question where
  it is also written by hand (`source draft = props.initial`, ST-5: a
  layer that re-derives when its question changes); `pre` where it builds
  on its own last value (`history = [...(pre history -> []), n]`, C-2);
  the write moved to the event that changed the inputs.
  What stays an apply's to write is what is not derived: a constant (`if
  ($0 > 10) { warned := true }`: the condition is control, the value is
  not computed); the target's own value (`visits := visits + 1`); what an
  `io` call answers (`width := measure($0)`: the page as it is, a JS
  module's state — Solid's "the effect measures the DOM" case); a reading
  said to be taken once (`saved := peek(draft)`, `width :=
  peek($0.offsetWidth)`: E-5's word, in the one imperative position where
  a snapshot is not what was meant by default); every write of a closure
  the apply creates (a listener, a timer: later events, as in C-3); and
  a source of an outer block (a component's effect that registers with,
  or reports to, state its module or its parent declares: that source has
  other writers, and no equation written beside the effect could stand
  for it — an apply is how a value is sent somewhere else, async.md §6).
  A write C-3 already refuses is reported once, as C-3's. Writes through
  an action or a provision are not seen, as in C-3. Solid reports the
  same at run time, graph-proven, as a warning (`EFFECT_RELAY_TEAR`: "it
  is derived state kept one flush late … make it a memo"); here the
  write is in the text, the equation it should have been is too, so it
  is an error (99: until 2026-11-22 it was an advisory row).
  (S-check-2; `bench/tasks/effect-derived`, `projection-selection`.)

### EF — Effects

- **EF-1 (Split).** `effect (e₁…eₙ) B`: each `eᵢ` is an equation (E-2); `B` is
  imperative scope and receives the values of `e₁…eₙ` by position as `$0…$n`
  (07 §5). Reads of reactive names inside `B` are snapshots of the committed
  state (SC-2), so the parameters are how `B` sees the values it fired for.
  A changing value that `B`'s own statements read and the effect does not
  take as an input is read as it stands when `B` runs, and `B` is not run
  again when it changes. That is the split's meaning (Solid: the apply
  half does not track); it is also how a dependency is forgotten
  (`effect () { setTitle(total) }`), so it must be said (EF-1b).
- **EF-1b (Strict inputs).** [ruled 2026-12-13; advice, 99, before] A
  changing value — a source, an equation that is not constant, a prop, a
  field read through the instance a primitive made — that `B`'s own
  statements read is one of the effect's inputs (the value itself, or an
  input above it on its path: `props.user` covers `props.user.name`, a
  sibling does not), or is read under `peek(…)`, the explicit snapshot
  (E-5) that says a reading taken once is meant. Otherwise it is a compile
  error, `SNAPSHOT_IN_EFFECT` (bin S), once per value and effect, at its
  first site: name it as an input (`effect (total) { setTitle($0) }`) to
  run again when it changes, or write `peek(total)`. Where the value read
  is written into a source of the effect's block, C-3a's error says more
  and this one is not given.
  *What `B` reads.* Its own statements: local initializers, conditions,
  a loop's list, what a call is given, a write's value and its path's
  keys, a guess's value. A functional write's closure runs at the write
  (W-6) and is read with it; so is a closure handed to a built-in
  iteration method of a list (`every`, `filter`, `find`, `findIndex`,
  `findLast`, `findLastIndex`, `flatMap`, `forEach`, `map`, `reduce`,
  `reduceRight`, `some`, `toSorted`), which runs it before it returns.
  *What `B` does not read.* (a) Any other closure it creates — a cleanup
  (EF-5), a listener, a callback handed to JS — reads when it is called.
  (b) A function is called or handed on, not depended on: the callee of a
  call (`props.onPick($0)`, `state.watch($0)`, `clock[1]()`), and a name
  or field whose value is a function by its declaration or the checker's
  knowledge (a prop field declared with a function type, through the
  module's own type aliases and an intersection's parts; a prop named
  `on…`, which is a handler position by SC-4; an action, a `fn`, a value
  signature that is callable, MO-3a; a declared JS value whose type is a
  function). The exception is a built-in method of JavaScript's data —
  a list's, a string's, a number's, a date's, a map's or a set's (`at`,
  `includes`, `indexOf`, `slice`, `get`, `has`, `trim`, `getTime`, …,
  the list in `ref/src/check.ts` `DATA_METHODS`) — which reads its
  receiver: `selected.includes(x)` reads `selected`; and so does any
  method called on a source (`fmt.say(x)` with `source fmt := …`), since
  the program may have put another object there. (c) The source a
  write writes, in its own value (`visits := visits + 1`): it can never
  be an input (C-3). (d) The instance a declared primitive made, named
  whole: it is made once and never changes (E-10); a field read through
  it tracks and is a read. (e) What is under `peek`.
  *Why the callee is not a read.* An effect that calls `props.onChange($0)`
  is meant to run when its input changes, not when its parent hands it a
  new closure; the call goes to whatever function is current when `B`
  runs. A name test alone would not do: a method of data does read its
  receiver, and so the data methods are the exception, by name. A record
  of the program's own whose field is called `get` or `map` is then read
  as data — a false refusal that `peek` answers. *A replaced receiver
  (2026-12-13).* A method called on an equation named whole whose value
  is replaced — one that reads, outside `peek`, a source, props, or an
  equation that is itself replaced (`chart.setData($0)` with `chart =
  makeChart(props.theme)`) — reads it, as a source receiver does: a new
  chart is made when the theme changes, and the block, not run again for
  it, would never give it the data. Not replaced: the instance a
  primitive made (bound once, RG-6), an equation made from nothing that
  changes, and a context's value — the rule's one trust, kept because a
  context's value is, in practice, a provider's stable object
  (`ctx.registerLabel($0)`), including through a hook that returns it.
  On the repository's corpus the narrowed rule finds no new site
  (S-effect-receiver).
  *Migrating.* A program written while this was advice keeps its
  behavior when each reported read is wrapped in `peek(…)` (the apply
  half never tracked it). Adding the value as an input changes when `B`
  runs, and is right only where the omission was the mistake.
  (S-check-2; `bench/tasks/effect-derived`; `guide/diagnostics.md`.)
- **EF-2 (When).** `B` runs in an instant iff at least one `eᵢ`'s value
  differs from the value `B` last received for it, or it is the instant in
  which the effect was declared. A value that was pending and lands equal to
  the last received value is not a change (ruled 2026-10-23 with the oracle:
  Solid's effect compares values; E-8's "absent counts as changed" governs
  readers, not applies). It runs after every equation the instant reaches
  has settled (§4). An `eᵢ` that derives from a guess or a lane value
  (H-7, H-11) fires with the lane's reveal — now, not at the hold's commit —
  and again when the guess reverts (S-ai-feed instant 4; both runners).
- **EF-2a (A failure doesn't fire).** [2026-11-19, from Ryan's rule that a failure
  is shown where it's read] An instant in which some `eᵢ` is an error (E-12) does
  not run `B`: the failure is shown by the region that reads it (R-f-5), and an
  apply has nothing to show it with. The next instant in which every `eᵢ` has a
  value runs `B`, even if the values equal the last ones it received. Lowered as
  Solid's `createEffect` with an `error` arm that only forgets the last value.
- **EF-2b (Changes only).** `effect changes (e₁, …, eₙ) B` requires at
  least one input. Each new owner records the first successful input tuple
  as its baseline without applying `B`. An initial pending or failed read
  supplies no baseline. A write after that first read can trigger the body
  even before the first flush completes. Later comparisons, recovery after
  failure and cleanup follow EF-2, EF-2a and EF-5. Leaving and re-entering
  the region creates a new baseline (S-effect-changes-1, S-effect-changes-2).
- **EF-3 (Once, completely).** `B` runs at most once per instant and is never
  interrupted by that instant's settling; its writes begin a new instant.
- **EF-3a (An apply does not suspend).** [taken by default 2026-12-13] An
  `await` among an apply block's own statements (not in a closure it makes,
  which is a run of its own) is a compile error (`AWAIT_IN_EFFECT`). The
  block runs to its end in one go (EF-3), and both emitters lowered such an
  `await` to the bare call, so the block wrote a promise where it meant the
  answer; and two runs' answers would land in either order. Async work is an
  equation (`v = await f(x)`, asked again when `x` changes, a stale answer
  dropped, R-1) or an action the block launches (`effect (x) { load($0) }`),
  where a later run's answer wins (S-infer-8). Returning a known promise
  from the apply block, including a call to a declared action, is also
  `AWAIT_IN_EFFECT`. Cleanup must be available synchronously (EF-5).
- **EF-4 (No inputs).** `effect () B` runs once, in the instant the effect is
  declared, after settle — the mount hook.
- **EF-5 (Cleanup).** `B` may return a function — `return () => { … }`, or a
  function value as its last expression, including one read from a source
  or returned by a call. C-3 counts the writes of that cleanup. It runs before
  the next run of `B` and when the effect's region ends. A recomputation
  that leaves the received values equal keeps its registration. The cleanup
  reads a snapshot outside tracking, even on disposal (S-effect-cleanup-1,
  S-effect-cleanup-2). If the owner ends while setup is running, any
  cleanup that setup returns runs immediately. If cleanup ends the owner,
  the replacement body does not start.
- **EF-5a (Explicit cleanup).** A host IO declaration or method may
  annotate its result `cleanup () => void` or `cleanup VoidFunction`, or,
  for a call that may set up nothing, `(cleanup () => void) | undefined`
  (or `| null`). `instantiates` independently requires a setup binding.
  *Every annotated call is registered, kept or refused (2026-12-17).*
  - *Registered.* The runtime keeps one collector: the effect run that is
    applying now. An annotated call the apply makes while it runs belongs
    to that run, however it was reached — directly,
    in `names.forEach(n => bus.on(n, f))`, `each(start)`, `map`, `c &&
    start()`, a ternary, a helper the apply calls. A closure the apply
    hands on to be called later (a listener, a timer's callback) is not
    part of the run, even when another effect's run makes it run at once
    (an effect that calls `focus()` dispatches a focus listener): what it
    acquires is its own, as in a handler (2026-12-17). It is released, in
    reverse order, before the run's next changed application, when the run
    fails part-way (what it had acquired so far) and when the owner goes. In
    a component's or factory's setup the owner is the instance. A release
    that `return`s from the apply is the cleanup as well, and runs once.
  - *Shielded.* An action, an async handler, and an `onFlush` or
    `onSettled` callback run with no collector, even when an apply launched
    them: their work outlives the run (CP-4g), and what they set up is
    theirs to keep. A call there whose release is dropped is
    `DISPOSER_DROPPED`; so is a call deferred from an apply to where no
    collector is (`later(() => start())`, `onFlush(() => start())`) when
    the release is not kept.
  - *Kept.* A release stored, passed on, returned from a factory (to its
    caller, which then owns it) or returned through an action keeps its
    fact: the checker follows it through aliases, functions, methods,
    barrels, an action's published signature (` value({"disposer":true})`)
    and installed packages. Ordinary uses, including storage and release in
    a `finally`, are allowed. The checker does not prove that a kept
    release is called on every path.
  - *Refused.* `stop := start()` gives a write a function, and a write
    applies a function (W-6): the release would run at once and `stop`
    would hold nothing. It is `RELEASE_AS_UPDATER`, with the fix `let
    release = start(); stop := () => release`. A functional write of
    anything else is unchanged.
  - *The word where it is read.* `cleanup` inside a `Promise<…>`, a
    record's field, a tuple or list, a parameter or an alias's member is not
    a contract RX reads (the release would never be registered): it is
    `CONTRACT_WORD_UNREAD` where the declaration is read.
  The returned release is wrapped so the underlying function runs at most
  once, even when called early, twice, copied or returned as part of a
  larger cleanup. A release that completes during reentrant disposal runs
  at once. If the apply throws and a release then throws as well, both are
  reported (`AggregateError`, "N errors as an effect's run ended").
  A host can register an individual teardown synchronously with
  `onEffectCleanup`. When registering the same resource itself it must make
  the underlying release idempotent. *Not covered:* a release answered in
  a promise, a record field or a tuple (refused only when the word is
  written there); a closure that overwrites a release it kept with a newer
  one (`keep := () => s` twice) loses the first, as any overwritten value is
  lost.
  **Legacy declarations (2026-11-22).** A JS function
  that subscribes — to a DOM event, a store, a timer — answers the
  function that unsubscribes, and its declaration says so: a result of
  `() => void` (`export fn onShortcut(key: string, run: handler () =>
  void): () => void`). A call of it whose result is dropped is
  `DISPOSER_DROPPED` (bin S): the call written as a statement, or its
  result bound to an unused local, including a chain of dead copies. What it
  set up would outlive the region (a listener after the component is
  gone; one more on every click, from a handler). The result is kept and
  called: by an effect's cleanup (`effect () { let stop = onShortcut(…);
  return () => { stop() } }`), or by the handler that ends it. There is
  no way to say "dropped on purpose": a subscription with no end is one
  whose cleanup the region runs. The evidence is the declared type, as
  09 MO-10k's is; a function that answers anything else, or takes
  arguments, is not read as a disposer.
  An io declaration can also spell the result `VoidFunction`, including
  through a transparent type alias. The obligation follows the result
  through native aliases, functions, reexports and published signatures.
  A pure function returning an ordinary callback carries no obligation.
  A native factory with an explicit cleanup result can also be launched
  in imperative scope when it only binds one io host instantiation and
  returns that binding. Its arguments must be values forwarded directly
  or literals. The factory keeps its accessor ABI and the imperative call
  reads that accessor once. Additional state or effects still require
  an owner. See S-module-77.
- **EF-5b (A function named is not called) — 2026-12-14.** A statement in
  imperative scope whose value is a function it only names — `props.onCycle`
  in a handler, `stop` in a block, `{ stop }` as a closure's body, which is
  a record of it, not a block — does nothing: the callback is never run,
  the disposer never disposes (a listener outlives its component). It is
  `NAMED_NOT_CALLED` (bin S), whatever the name is bound to: a prop, a
  local, an import, an action. Call it (`props.onCycle()`, `() => { stop() }`).
  Found by the package misuse benchmark (`bench/misuse`, r33, t50), where
  the program type-checked and ran without a sign (S-module-73).
- **EF-6 (Order is unspecified).** The order in which apply blocks run within
  one instant's observe phase is not specified. A program whose behavior
  depends on it is incorrect. (`ref/` uses declaration order; scenarios must
  not rely on it.) What *is* specified: every cleanup of a region ending in
  the instant runs before any apply block of that instant (O-2), so
  `log(leave, 1); log(enter, 2)` across a step change is a legal
  expectation (S-ai-wizard).
- **EF-7 (onSettled).** [taken by default 2026-10-27] `onSettled(() => B)`,
  called in imperative scope, schedules `B` to run once, as an imperative
  run of its own, in the observe phase of the instant in which the change
  the calling run belongs to commits: the change its writes open, or the
  change that adopts them (a handler that launches an action: AC-1). A
  run whose writes open no instant (an apply block that writes nothing)
  has its callbacks run at the end of the current instant. `B` reads the
  committed state (SC-2); its writes begin the next instant (EF-3). It is
  Solid's `onSettled` in its unowned form: "schedule work to run after the
  action / transition triggered by the event has completed" (S-settled-1).
  The owned form, in a component body, is `effect () { … }` (EF-4), so in
  reactive scope `onSettled` is `IO_IN_REACTIVE`. `B` has no region, so a
  cleanup return (EF-5's shapes) is `SETTLED_CLEANUP_UNOWNED`, a compile
  error (Solid: a dev-mode throw). Any other value of `B` is ignored
  (`onSettled(() => save(x))` answers the action's promise): Solid's
  unowned `onSettled` throws for any value but `undefined`, so the runtime
  hands it only a function (one a call answers, which the checker cannot
  see, keeps Solid's report) (S-settled-2). The argument is a closure with no
  parameters (`HOOK_CALLBACK`). Like `until` (AC-6) it is a function of
  the language, not syntax: a binding named `onSettled` shadows it.
- **EF-7b (Void callbacks).** An expression closure passed to a host callback
  position that definitely discards its result runs its body and returns
  `undefined`. This lets a host pass the closure to Solid without accidentally
  registering an action's promise as cleanup. A callback that can return a
  value, a promise or a cleanup keeps its result.
- **EF-7c (Callback identity).** A named function passed to such a position
  uses a stable wrapper. It forwards the receiver and arguments and discards
  the result. Passing the wrapper itself to another such position leaves it
  unchanged. Thus a host can return its registered listener for later removal.
  Both positions must declare a void callback for this identity guarantee.
- **EF-8 (onFlush).** [taken by default 2026-10-27] `onFlush(() => B)`,
  called in imperative scope, schedules `B` to run once, as an imperative
  run of its own, right after the instant the calling run opens and the
  instants its apply blocks' writes go on to open (EF-3). It never waits
  on a hold. Callbacks run in registration order, each in its own instant.
  Each callback's effective writes and the resulting effect updates flush
  before the next callback runs (S-flush-order). Writes in a single
  callback still land together. A callback can join a hold by writing a
  held slot or through an equation that depends on both changes (H-2,
  H-3, D-8). A view showing both values can use the served value. So `onFlush(() => { open :=
  false }); page := 2` closes a menu now while the page loads (S-flush-1),
  where `open := false; page := 2` is one instant and waits for it (W-3).
  A write in `B` lands after the run's own writes; writing one slot in
  both is legal and composes in that order (W-6). In reactive scope it is
  `IO_IN_REACTIVE` (Solid: the `ON_FLUSH_IN_OWNED_SCOPE` warning); the
  argument is a closure with no parameters (`HOOK_CALLBACK`); a binding
  named `onFlush` shadows it. Solid: `onFlush` (solidjs/solid#4292); a
  no-op on the server, where no imperative run happens (10 SV-2a).

### V — Views

- **V-0 (The view is the tail).** The markup at the tail of a reactive block
  is that block's view. There is no keyword; a block with no markup has no
  readers of its own.
- **V-1 (Readers).** Each `{e}` and `attr={e}` in a view is one reader (V-4 in
  vocabulary) with equation `e`: `{a + b}` is a single reader with inputs
  `{a, b}`, not two. Holds and equality cuts are per reader.
- **V-2 (Conditional).** `if c { M₁ } else { M₂ }` in a view: `c` is an
  equation; the branch markup is a region (03-regions) that exists only while
  `c` selects it; switching ends one region and begins the other.
- **V-3 (Repetition).** `for x in e { … }`: `e` is an equation over a
  collection; each element gets its own region with `x` bound as an equation
  projecting that element. Keying and identity: 06-stores.

---

## 4. Dynamic semantics: an instant

State is a map `σ` from sources to committed values, plus for every equation
and `pre` its last evaluated value. The program starts with `σ₀` from
initializers (E-4), evaluated in declaration order, then settles and commits
instant 0, running effects per EF-2/EF-4.

An instant proceeds in three phases and no phase overlaps another:

1. **Write.** An imperative run executes. Each `x := v` is recorded; `σ` is
   unchanged (W-4). The run ends.
2. **Settle.** Let `Δ` be the set of written sources. The instant's **cone** is
   every equation and reader reachable from `Δ` through the input relation.
   Every live equation in the cone (E-3) is re-evaluated against `σ' = σ[Δ ↦ v]`, in a
   topological order of the input relation (C-1 guarantees one exists). An
   equation whose re-evaluation yields an equal value is cut (E-6): its
   dependents are not in the cone through it.
3. **Observe.** `σ := σ'`. The frame (V-17) is the value at every reader
   position. Then every effect whose compute half changed (EF-2) runs its apply
   block in declaration order; writes they make are recorded for the next
   instant, which begins when this phase ends.

### Properties (to be checked by `ref/` against scenarios, then proved)

- **P-1 Glitch-freedom.** No reader, apply block, or `peek` ever observes a
  state in which an equation disagrees with its inputs. (Follows from phases
  not overlapping and topological settle.)
- **P-2 Determinism.** Given `σ` and the multiset of writes of an instant, the
  resulting `σ'` and frame are unique, independent of evaluation order within
  the topological constraints.
- **P-3 Consistency with from-scratch.** The value of every equation after an
  instant equals what it would be if every equation were re-evaluated from
  `σ'` with no memoization. (Adapton's correctness criterion.)
- **P-4 Minimality.** Only equations in the cone are evaluated; equations whose
  value did not change cut propagation (E-6).
- **P-6 pre is evaluation-indexed.** For every node `x`, `pre x` read from
  outside `x` equals the value `x` held before its most recent change, and
  reading it uses the current evaluation of `x`; inside `x`, it is the value being replaced.
  (Ruled 2026-10-23; the frame-indexed P-6 is withdrawn.)
- **P-5 Write isolation.** Within an imperative run, no read observes that run's
  own writes (W-4), and two runs never interleave within one instant (W-3).

---

## 5. What core excludes (and where it goes)

| Excluded                                | Document       | Why not here                                              |
| --------------------------------------- | -------------- | --------------------------------------------------------- |
| `await`, pending, `latest`, `pending?`  | 04-rows, 05-holds | Introduces the in-flight version of state (V-13)       |
| Regions other than "the program"        | 03-regions     | Needs `if`/`for` branches as scopes with lifetimes        |
| FFI, impure functions, `io` row         | 04-rows        | Needs function coloring                                   |
| Structured values, paths, draft, key    | 06-stores      | Needs identity and path-granular propagation              |
| Concrete syntax                         | 07-surface     | Decided after the semantics are closed                    |

---

## 6. Worked scenario (abstract syntax)

`scenarios/S-core-1.md` — the counter.

```rx
export default component App() {
  source count := 0
  source show := true
  double = op*(count, 2)
  label  = op+("prev ", pre double -> 0)
  effect (double) { log(double) }
  <p>{show ? double : "-"} {label}</p>
}
```

| instant | action                           | frame `<p>`  | effect    | notes                                           |
| ------- | -------------------------------- | ------------ | --------- | ----------------------------------------------- |
| 0       | mount                            | `0 prev 0`   | `log(0)`  | EF-4; C-2a discharges `undefined`               |
| 1       | handler `count := 1`             | `2 prev 0`   | `log(2)`  | one instant; `pre` is frame 0's `double`        |
| 2       | handler `count := 1`             | `2 prev 0`   | —         | E-6: equal value cuts; effect does not run      |
| 3       | handler `count := 5; count := 7` | `14 prev 2`  | `log(14)` | two writes, one instant (W-3)                   |
| 4       | handler `show := false`          | `- prev 2`   | —         | `double` has not changed since frame 3 |
| 5       | handler `count := 8`             | `- prev 14`  | `log(16)` | `label` reads `pre double` = frame 4's 14       |

Removing the effect leaves the same frames. While `show` is false,
`double` continues to track `count`. Its change to 16 at instant 5
leaves 14 as the previous value (S-core-1).

Rejected programs for the same scenario:

| program fragment                  | rule | diagnostic bin (99) |
| --------------------------------- | ---- | ------------------- |
| `double := 4` in a handler        | W-1  | unwritable          |
| `count := 1` at top level         | W-2  | unwritable          |
| `a = op+(b, 1); b = op+(a, 1)`    | C-1  | static              |
| `effect (count) { count := count + 1 }` | C-3 | static (info)    |
