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
            | effect (Expr*) Block            -- V-3; compute exprs ‖ apply block
            | deferred x = Expr               -- V-16; declared lag (05 H-1)
            | fn f (Param*) => Expr           -- pure function (E-9)
            | fn f (Param*) { Decl* ; Expr }  -- function with a body: decls then a value
            | component C (props) RBlock      -- RG-4: a function from props to a region with a view
            | error C (x*) [=> Expr]          -- R-f-1: an error class; the expression is its message
Param     ::= x | ref x                       -- E-9: value or ref parameter

Expr      ::= lit | x | op(Expr*) | f(Expr*)  -- pure
            | pre x | pre x -> Expr            -- x's value before its last change; with initial (C-2, C-2a)
            | peek Expr                       -- snapshot read (V-11)
            | Expr ? Expr : Expr
            | Expr . field | Expr [ Expr ]    -- projections (full treatment: 06-stores)
            | fn (x*) => Expr                 -- pure function value
            | { Decl* ; Expr }                -- reactive block: local declarations, then value
            | throw Expr                      -- R-f-3: the value is the error (E-12)
            | await Expr catch (x [: C|…]) => Expr  -- R-f-4: a rejection of those classes becomes the answer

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
- **SC-3 Lexical inheritance.** A closure created in a scope is in that scope.
  A `fn` value created in reactive scope is a pure function; a closure created
  in an apply block or handler is imperative and may write.
  *A statement closure in a record or a list (2026-11-26, B3).* One written as
  a field of a record literal or an item of a list literal, in reactive
  scope, is imperative and an `io` value, as an action written beside and
  named there is (`attrs = { onKeyDown: (e) => { … } }` for `action down(e)
  { … }` and `{ onKeyDown: down }`): it is carried freely — through names,
  spreads, a context, a view's argument, a fn's result — and called where an
  `io` value may be (04 R-io-3; called while the view computes it is
  `ACTION_CALLED_IN_OWNED_SCOPE`, through what holds it too). It ends only
  where a handler is taken: an `on…` attribute or `ref` of an element, by
  name or by a spread's field; a handler prop of a component (SC-4b); a
  parameter, or a record's field, a JavaScript declaration says `handler`
  (09 MO-10g). Given anywhere else — a plain attribute or prop, a spread's
  field that is none, an argument of JavaScript not marked `handler`, which
  may call it while it computes — it is `REACTIVE_WRITE_IN_OWNED_SCOPE`, as
  one written there is. S-check-7.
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
  closure it meant: `onClick={() => { save() }}`. A function a context
  provides or a prop is given is read by its declared type, as a
  method of a JS result is (09 MO-10b, 2026-11-22): `onClick={c.add(id)}`
  with `context cart: { add: (id: string) => void }`. A call of a pure fn that
  answers a handler (`onClick={pick(id)}`) is an expression like any
  other.
- **SC-4b A handler a component is given (2026-11-26).** A component written
  in `.rx` is given `on…` props, and `ref`, as an element is: an arrow literal
  there is imperative scope (SC-4, 07 §4). Inside the component such a prop
  (`props.onPick`, `props.ref`; the same read off a destructuring, a rest or a
  copy of its props) is **io, as an action is**: it is given on — to an
  element, to another component's handler — or called from imperative scope.
  Called in reactive scope, by its name (`IO_IN_REACTIVE`), carried in a
  record or an array of the component, or given to what calls it while the
  call runs (`ACTION_CALLED_IN_OWNED_SCOPE`, R-io-3, 09 MO-8j), it is
  refused: where the component is applied its closure may write, and
  would write while the view computes. A prop of such a name whose type, as
  written, answers a value (`onFormat: (n: number) => string`) is no
  handler but a function the component calls for what it answers: a
  closure given to it is pure (SC-3), and the component's printed
  signature says `pure` of it.
  A JavaScript component is what its declaration says (09 MO-10g):
  `handler` on the prop's type; with no declaration, `ref` is no handler.
  S-view-10.
- **SC-4c What a `ref` reads (2026-11-26, revised the same day; 2026-11-27).**
  *A `ref` reads the values its element was made with.* For an element made
  under a hold (an `if` branch or a row a held change opens) those are the
  hold's values, and what its `ref` writes is the hold's: it shows when the
  element does, and a branch the hold drops never calls it (Solid's rule,
  #4767, kept by #5110; S-hold-8). A `ref`'s write at the mount is in the
  mount's frame, before an effect's (EF-2). Otherwise a `ref`'s
  closure is a handler's (SC-4), and reads the screen as a handler does
  (H-10): the `ref`s of the elements one pass makes — on an element, or given
  to a component written in `.rx` (SC-4b), in a `for` row, an `if`, a view
  block — all read what the screen was before the pass, and none sees what
  another wrote in it. Their writes land together, in the frame that shows
  the elements; a region those writes make (an `if` that becomes true) is a
  later pass, whose `ref`s read them. So `made := made + 1` in each row of a
  `for` counts one, and `made := m => m + 1` counts the rows (W-6: functional
  writes compose). Nothing is refused. Solid makes a `for` row, and an `if`
  or a view block written after the writer, in a later pass of the same
  frame, so its `ref` there reads the write (deliberate: #4768, a `ref`
  reads what its element was built for — the same principle, over Solid's
  own order of passes, which the language does not transcribe: 10 DV-28a);
  hydrating, Solid read the screen in a row and rebuilt an `if` (10
  DV-28b: Solid's bug, fixed on Solid main 510bb8d01 by #5235, not in a
  release yet: hydration keeps the served element and its `ref` reads the
  screen).
  What depends on two `ref`s' elements is read once the view is made — an
  equation, an effect — and is the same on every Solid. S-server-8.
  (A first version refused such a read, `REF_READS_REF_WRITE`, because
  rendered and hydrated pages differed; that difference is Solid's bug, which
  is no reason to refuse a program. Withdrawn.)

---

## 3. Static rules

### E — Equations

- **E-1 (Equation rule).** In reactive scope, `x = e` declares `x` as the
  equation `e` over its free reactive variables. `x` has no statement position
  and is never a write target.
- **E-2 (Lifting).** Every expression in reactive scope denotes an equation. A
  constant is an equation with no inputs. `op(e₁…eₙ)` and `f(e₁…eₙ)` for pure
  `f` are equations whose inputs are the union of their arguments' inputs.
- **E-3 (Demand).** An equation's body is evaluated only when a reader, an
  effect's compute half, or another demanded equation reaches it in the current
  instant. Unreached equations have no observable cost or effect.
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
  A reactive argument to a value parameter is the same shape at a call
  (E-10).
  *A value that never changes (2026-12-05, re-check 10's R10-6).* `source results := fruits`, where `fruits` is a list
  written out at a module's top level, was SNAPSHOT_INITIALIZER, and its fix (`peek(fruits)`) said nothing true: an
  equation that never changes (E-10's constant: it reads nothing reactive, and nothing an instance may hold) and holds
  no closure is no value to snapshot. One that holds closures is (``fmt = { total: () => `${count} items` }``: calling
  `fmt.total()` reads `count`, bench `frozen-read`), and so is an instance made once, where a field or a method is read
  (MO-10b: `params.id`, bench `file-routes`, `start-mode`). EF-1's advice (SNAPSHOT_IN_EFFECT) is not given for the
  instance itself (`query$ = new Subject()`, read in an apply block): it is one object for the component's life.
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
  (SC-2). `peek e` of an equation nothing demands evaluates it from scratch
  (P-3) without making it part of the frame: it stays undemanded for E-8/P-6.
  (Solid: `untrack` on a lazy memo.)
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
- **E-7 (Equations are a system).** Within a reactive block the order of
  equation declarations is irrelevant; an equation may be used before the line
  that declares it. Only sources (their initializers, E-4) and effects (EF)
  keep declaration order. Each name is declared once. C-1 rejects cycles.
- **E-8 (Undemanded equations retain nothing).** An equation not demanded in
  an instant has no value in that frame: no cached value for E-6 and no `pre`
  (P-6). When next demanded it is evaluated from scratch and counts as changed.
  Its *region* (03) is unaffected; this is about state, not lifetime.
- **E-9 (Parameters: value or ref).** A `fn` parameter is a *value* parameter
  by default; `ref x` declares a *ref* parameter, which denotes an equation
  inside the body. A call with only value parameters is **lifted** (E-2): it
  is an equation over its arguments' inputs and re-evaluates with them. A call
  to a function with any `ref` parameter, or whose body declares a source,
  effect, or region, or reads a context (`use`, 03 RG-7b), is an
  **instantiation** (03 RG-6): it happens once at the call site. In an instantiation, value arguments are snapshots (E-4) and ref
  arguments are passed as equations.
- **E-9a (Optional parameter).** (Proposed 2026-11-25.) A value parameter may
  be written `b?: T`, after every required parameter; it is `T | undefined`
  in the body. A call may leave it out: `f(a)` is `f(a, undefined)`, in a
  lifted call and in an instantiation, from `.rx` and from JavaScript. A
  `ref` parameter may be optional too (2026-11-26; it was refused): given,
  it follows its argument; left out, it reads `undefined`, as one whose
  argument is `undefined` does. There is no default and no rest.
  S-optional-1.
- **E-9b (A fn that names values).** (Proposed 2026-11-25; E-9 read as it is
  written, where RG-6 says *a node-declaring body*.) A fn with no `ref`
  parameter whose body declares only equations, none of them keyed or
  `deferred` and none a call that instantiates, and in which nothing awaits,
  reads `pre` or a context, drafts, or makes a style or a server fn,
  declares no source, effect or region: its call is lifted. The names stand
  for their expressions: their order is irrelevant (E-7), one that is not
  reached is not evaluated (E-3), and what is read through one is read by
  the caller's equation, as in the one-line form. A name read more than
  once in a call is evaluated once for it; read under `peek`, `latest` or
  `pending?`, or by a closure called when the call is over, it is evaluated
  there. No node is made. S-locals-1.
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
  rootRoute })`, S-module-22); a reader (`ref`) still is.
  A method called on the instance is another matter (revised 2026-11-21
  after review): a stable receiver says nothing of what a method gives
  back, so it is read as a call whose answer may change, and the
  argument is `SNAPSHOT_ARGUMENT` (S-module-22); E-5a reads it the same
  way, so a kept `peek inst.m()` is `SNAPSHOT_KEPT` (S-module-20). Where
  the method makes its value once (`rootRoute.addChildren([…])`), the
  argument says so, as for any value read once: `createRouter({
  routeTree: peek rootRoute.addChildren([…]) })`. (A declaration could
  name such a method, `methods(addChildren)`, and the call then needed no
  `peek`: withdrawn 2026-11-22, 09 MO-8r.)
  **What counts as reading through the instance (ruled 2026-11-22).** The
  instance stays one where the checker knows what is done to it: named
  and passed whole.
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
  read through `w`: only what the expression itself says).
  **A closure given to a closure (2026-11-22, after the review).** A
  closure the checker can see is called with arguments, and may call
  what they hold: `pick = (o) => o.total()`, then
  `createStamp(pick(fmt))` with `fmt = { total: () => n }`, froze `n` —
  the call was read as `pick`'s body alone, in which `o` names nothing.
  So a call of a closure the checker can see also calls, for each of its
  parameters, what the body calls through it: the closure in that slot
  of the argument where what is written says which (`o.total()` and a
  record literal with a `total`; `g()` and the closure `g` is given),
  else any closure the argument holds, by mention; any closure the
  argument holds when the parameter is handed on (`inner(o)`), kept in a
  local, a record or an array, written, looped over, or called through
  a computed slot; and the closures held by what the body gives a
  closure it calls through a parameter (`apply = (g) => g(fmt)`). A
  parameter only read into a primitive (an operand, a template's part, a
  test), dropped, or answered as the closure's value calls nothing here:
  whoever calls what is answered is read where it is called, by mention.
  `SNAPSHOT_ARGUMENT`, `SNAPSHOT_KEPT` and E-5a's "changes" read it the
  same way (S-region-6). *Guarantee:* an argument, or a kept `peek`, that the
  checker takes for made once reads no field of a primitive's instance
  and calls no method of it, through any `.rx`
  expression. S-module-20.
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
  passed to `createForm({ schema })`. An `.rx` `fn` may read a source, so a
  call of one is not constant; a schema that reads a source is still a
  snapshot (`examples/formisch`).
  *A field read lazily (2026-12-01, the sixth review's N6-6, a11) —
  decided: said, not yet written.* `useFloating({ open: open, … })` is
  rightly a snapshot (in plain Solid `{ open: open() }` compiles and breaks
  Escape and outside-click), and the library's documented form is a getter
  (`get open() { return open() }`), which `.rx` cannot write: the message's
  fix, `ref options`, makes the whole record an accessor, which TypeScript
  refuses. Where the argument is a record written at the call whose field
  is the state read, the message now gives the spelling that works today —
  a helper in a `.js` module that writes the getter, its row and the call:
  "…the getter is JavaScript's to write: … `export const withOpen = (open,
  rest) => ({ get open() { return open() }, ...rest })`, declared `export
  pure fn withOpen(ref open: T, rest: …): …`, and
  `useFloating(withOpen(open, { … }))`". A word for a field the library
  reads lazily (`options: { open: ref }`, compiled to a getter) is the
  candidate; it is not taken in this round: generated, it needs a proof
  from the library's code that the field is read where the value is used
  (MO-8v), and hand-written it is a claim no run checks yet.

### W — Writes

- **W-1 (Write position).** `x := e` as a statement is legal only in
  imperative scope (SC-2) and only when `x` is a source (V-1); as a
  declaration (`source x := e`) it is the initializer (E-4). An equation, a `peek`, a function
  parameter, or an imperative local written with `:=` is a plain local, not a
  source.
  *A property of an element (2026-12-01, the sixth review's N6-7, a06).*
  `$0.playbackRate = $1` was `ASSIGNMENT`, whose message offered `:=`,
  which is then `WRITE_TO_NON_SOURCE`. A property of an element or of a
  JavaScript object is no state of the program's; where the target of `=`
  is a path, `ASSIGNMENT` says so, and `WRITE_TO_NON_SOURCE` of `$n.field`
  (an effect's input) or of a callback parameter's field too: "…it is set
  in JavaScript — a helper in a `.js` module, called from here (`export
  const setRate = (el, r) => { el.playbackRate = r }`, then `setRate($0,
  r)`)". Decided: no `.rx` form sets a JavaScript object's property — a
  write in `.rx` is one a reader is told of, which a DOM property's is
  not.
- **W-1c (A local written again) — 2026-11-29.** In imperative scope, `n :=
  e` where `n` is a `let` of the block (or of a block around it, in the same
  closure) writes the local: the handler's own value, no state — no reader
  hears of it, no run holds it, and the run's checks (AC-1d's reads after a
  write, a guess's hold) do not count it. Three conditions, each a
  `WRITE_TO_NON_SOURCE` that says which: (1) it is written by its own
  block's statements — a loop's body, an `if`'s arm, a `switch`'s case —
  and not from a closure made there, which may run after the block has
  ended; (2) it holds a primitive, as its type (`let n: string | null =
  null`) or its first value says (a literal, a template, an operator that
  answers one, a function of the language or a built-in that does), which
  TypeScript then holds every write to — a list or a record a local holds
  may be a source's own, and writing the local another would hide what
  changes it from W-1a's reading, which follows what a name was bound to;
  (3) it is written its new value, not an updater (W-6 is a source's). A
  draft block (ST-3) writes only its draft, as before. Before, `let s = 0;
  for (const x of xs) { s := s + x }` was refused, its message pointing at
  O-4's actions (the final review, F6). S-handler-locals.
- **W-1a (Nothing is changed in place) — 2026-11-22.** A write is the
  only change of a value `.rx` holds: it is what tells the readers. An
  Array's method that changes it in place — `push`, `pop`, `shift`,
  `unshift`, `splice`, `sort`, `reverse`, `fill`, `copyWithin` — called on
  the value of a source, an equation, a prop, a provision, a row of one
  (a `for`'s, a loop's), the value a functional write is given (`rows :=
  rs => rs.reverse()`), or a local that names a path of one (`let first =
  rows[0]`) is `MUTATION_IN_PLACE` (bin S), in either scope, where the value
  is an array by what the program writes (revised 2026-11-24): a type
  (`rows: Row[]`), a list, a call that answers one (`filter`, `slice`). A
  record's own `push` (`router.push("/a")`) is a method of its own, and a
  value nothing says is an array is let be. `rows.push(x)`
  in a handler changes the array and no reader hears of it;
  `props.items.sort()` in an equation reorders the parent's source under
  it. So is a call of a fn of the module given such a value where its body
  changes that parameter in place — on a path of it, of a name it binds to
  one, or through another fn that does (2026-11-27, the apps hunt:
  `sortedCopy(xs)` with `fn sortedCopy(ys) => ys.sort(…)` was accepted and
  showed the list unsorted; S-mutation-fn); a fn of another module is not
  read yet (its signature would carry the parameters). This is Solid's own trap (a signal's array pushed to, a store
  written outside its setter, a memo's value sorted), made a refusal. The
  ways through are the language's: a write (`rows := rs => [...rs, x]`),
  and the methods that answer a copy (`toSorted`, `toReversed`,
  `toSpliced`, `slice`, a spread). What the code made itself is its own
  to change (`let xs = [...rows]; xs.push(x)`), a library's draft is
  changed by its methods (09 MO-10i), and a JS instance's methods are its
  declaration's.

  *What a JavaScript object's method answers (2026-12-04, re-check 9's
  R9-3) — decided by where the value comes from.* A source whose value is an
  instance of a JavaScript class — its written type names a class a JS
  import's row declares (`source pad: SignaturePad | null := null`), or it is
  made by `new` of a JS import — holds JavaScript's object, not the
  program's data: what a method of it answers (`pad.toData()`) is
  JavaScript's own, no row of the source, as what a method of an import
  answers is. signature_pad's README undo, `let d = pad.toData(); d.pop();
  pad.fromData(d)`, is accepted (it was `MUTATION_IN_PLACE`, "a row of the
  source pad", with a fix that had nothing to stand for). The reading is the
  origin's, not the method's name: a method of plain data (a list's, a
  record's) is read by its name as before, a source typed by a type that is
  no class (`PadData`, a record a row declares) holds the program's data,
  and a field of the object (`pad.items.pop()`) is still read as a path of
  the source. ref/spellings.ts `jsobject`.

  *A Map, a Set, a Date (2026-11-29).* The same holds for the methods
  that change one of these in place — a Map's `set`, `delete`, `clear`, a
  Set's `add`, `delete`, `clear` (a WeakMap's and a WeakSet's too), a
  Date's `set…` — on the value of a source, an equation, a prop, a
  provision or a path of one: `MUTATION_IN_PLACE`. Solid's store wraps
  records and arrays and nothing else (`isWrappable`), so a change inside
  a Map tells no reader even where an array's would have been a dev
  warning. The language makes no Map or Set (`new` makes a `Date` alone,
  10 SV-7a): such a value comes from JavaScript,
  and the checker knows one by the type written on it — on the source, the
  prop, or the row of the fn that answers it (`export pure fn tags():
  Set<string>`); a value no type says is one is let be, as an array is.
  The way through is a new value written (`tags := withTag(tags, x)`, a JS
  fn that answers a new Set) or a list or a record held instead. *Not
  covered:* a store's draft (a library's draft is typed by its generic `T`,
  which the checker does not instantiate, and a lambda parameter's type is
  TypeScript's — and what a library's draft holds is the declaration's
  word: 09 MO-10i's `draft` says the library hands out plain data, Maps
  and Sets among it, and a Map's `set` on a draft is a write of the draft),
  and a record's own fields written through a JS method —
  the language has no `=`, so a field of `.rx` data is changed only by `:=`
  (W-1). `scenarios/S-mutation-builtin.md` (each rejected variant is
  accepted by the checkers before it).

  *A loop's turn (2026-11-29, the final review's F4).* The rule said "a
  row of one (a `for`'s, a loop's)", and the checkers read only a view's
  `for`: `for (const t of todos) { t.tags.push("x") }` in a handler was
  accepted, and the push was lost on all four runners. A turn of an
  imperative loop over the value of a source, an equation, a prop or a
  path of one is now the row itself for this rule, as a view's row is —
  its paths, a local naming one, a fn given one, a turn of a loop over a
  turn's path, and a Map or a Set that is an item of a list by the type
  written on the source (stepped through type aliases: `gs: Group[]`, and
  the same alias step now reaches a path written with indices,
  `groups[0].gs[0].items.reverse()`, which was let be). The message says
  where to write it: `let i = todos.findIndex(…); todos[i].tags := v =>
  [...v, x]` (W-6: an updater of a path) in the block that declares the
  source; and a write of a turn's field (`t.done := true`, refused by W-1
  already) names the same place. A turn of a draft's path is MO-10i's (a
  place of that draft, written as it is). `scenarios/S-mutation-loop.md`
  (the program is the written form, on every runner), S-check-3.

  *Rows handed out (2026-11-29, from the second review's N5).* The turn
  was one spelling of eight: `todos.forEach((t) => { t.tags.push("x") })`,
  `let t = todos.find(…); t.tags.push("x")`, a loop over `todos.filter(…)`,
  `todos.at(-1)?.tags.push("x")`, a loop over `Object.values(byId)`,
  `Array.from(todos)[0].tags.push("x")`, a shallow copy written back
  (`let copy = [...todos]; copy[0].tags.push("x"); todos := copy`) and a
  source of what `JSON.parse` answered were accepted, and the five that
  were run lost the write on all four runners. The rule is now about what
  JavaScript's own operations hand out, a closed list of built-ins and no
  library's: (1) the parameter of a function given to one of an Array's
  calling methods (C-3's list; `reduce`'s second, both of a comparator's)
  is a row of the receiver, as a turn is; (2) `find`, `findLast` and
  `at` answer the row itself; (3) `filter`, `slice`, `concat`, `flat`,
  `toSorted`, `toReversed`, `toSpliced`, `with`, a spread (`[...xs]`,
  `{ ...o }`), `Array.from(xs)`, `Object.values(o)`, `Object.entries(o)`
  and `xs.map` whose callback answers a path of its row or a record
  spread from it (`(t) => ({ ...t })`) answer a new list or record, which
  is the program's own to change (`let copy = [...xs]; copy.sort()`), of
  rows that are not: one step below the copy is the state's. A list or a
  record written out is its items' and its fields' (`{ ...t, tags:
  [...t.tags] }` has its own `tags`). A local bound to any of these is
  what it was bound to. What copies all the way down is the program's own
  (`JSON.parse(JSON.stringify(xs))`, `structuredClone` through a `.js`
  module, `xs.map((t) => ({ id: t.id, tags: [...t.tags] }))`). The message
  gives the write: `let i = xs.findIndex(…); xs[i].field := v => [...v,
  x]` (W-6: an updater of a path).

  *What nothing says the shape of (2026-11-29, N5) — decided.* The rule
  reads "an array by what the program writes", and a source typed `any`
  or `unknown`, or untyped with a first value JavaScript answered
  (`source cfg := JSON.parse(…)`, `source user = await fetchUser()`), says
  nothing: `cfg.a.push(2)` was accepted and lost. On a path of a
  **source** (through a row, a turn, a local that names it) whose shape
  is not said there, an Array's mutating method — and a Date's `set…` —
  is refused as on a list, with a message that says why and gives the
  write. The other choice was to keep letting it be, as "a record's own
  `push`" is: taken for equations, props and declared JS results, where
  the name routinely holds a JS object with a method of its own
  (`router = useRouter()`, `router.push("/a")`), and not for a source: a
  source is the program's data, changed only by a write, and since
  2026-11-29 (06 ST-1) even an object JavaScript made is held in one as a
  value replaced whole — so a method that changes what a source holds
  where it stands is lost whatever the object is, and the name that says
  otherwise is an equation (`api = makeApi()`), or a type on the source
  (`source q: Queue := …`: a type that is no list is let be, and is
  TypeScript's to hold the calls to). A Map's and a Set's method names
  (`set`, `add`, `delete`, `clear`) are not refused on what nothing
  says is one: they are common words of library objects. Not covered,
  as before: a prop or an equation typed `any`, and a fn of another
  module. `scenarios/S-mutation-rows.md` (the program is the written
  forms, on every runner; each rejected variant was accepted before).
  *Default-deny (2026-11-30, from the third review's R3-7) — decided.*
  Three reviews each closed the spellings they listed of one mistake — a
  row of the state reaches a mutating method — and the next found more:
  the turn of a loop; then `forEach`, `find`, `filter`, `at`, a copy
  written back; then a row spread (`{ ...todos[0] }.tags.push(x)`), an
  `Object.entries` pair, a conditional, a fn of the module, a closure —
  five accepted, five writes lost on all four runners. A rule that lists
  what hands a row out is a list of the spellings someone thought of. So
  the question is asked the other way round. Every expression says **what
  its value may hold of the state, and where** — the object reached from
  it by some steps may be the object a source (a prop, an equation, a
  provision) holds at some path — and an expression no rule names says
  "whatever anything it was made from holds, anywhere in it". What is the
  program's own to change is what a rule *proves*:
  - a list or a record written out is new; its items and fields are what
    is written there (a field written after a spread is the field);
  - a copy one level deep is a new container of what the copied one held
    — a spread, an object rest, `slice`, `filter`, `concat`, `flat`,
    `toSorted`, `toReversed`, `toSpliced`, `with`, `Array.from`,
    `Object.values`, `Object.entries`, `Object.fromEntries`,
    `Object.groupBy`, and `map` (a new list of what its callback answers
    for each row); `sort`, `reverse`, `fill`, `copyWithin` answer what
    they were called on; `find`, `findLast`, `at`, `pop`, `shift` an item
    of it; `reduce` what it starts from and what its callback answers;
  - a function the module's text holds — a fn, an action that answers at
    the call, a closure under whatever names it (a local, a field or an
    item of what is written out, an arm of a choice, what such a function
    answers, `.call`, `.apply`, `.bind`) — answers what its body does,
    read with what the call gives it; its parameters are what the call
    gave, a callback's are the rows the method hands it, and a closure
    written among the arguments of any other call of the module's own
    code may be handed whatever that call holds;
  - a local is what it was bound to *and what the rest of its block puts
    into it* (`acc.push(row)`: `acc` holds the row);
  - a primitive is nothing (an operator's result, a template, what
    `JSON.parse` answers is new all the way down, and the methods of plain
    data that answer a primitive or a list of primitives — `join`,
    `split`, `indexOf`, `includes`, …: R-io-3d's closed list);
  - what JavaScript answers is JavaScript's — an import, a declared
    result, a method of one: its declaration's to say (MO-10b), and what
    it was *lent* of the state is checked by the development build
    (`__rt.lent`, MO-10i: a change to it throws when the call returns,
    naming the fn). That
    is where the static rule ends and the run-time one begins; a fn
    imported from another `.rx` module has no such guard, and what it
    answers holds whatever it was given.
  Anything else — a method no list names, a built-in the list does not
  have, a callee that is not the module's text, a body too deep to read —
  holds what it was made from. Then the rule: a mutating method called on
  what may be the state's is `MUTATION_IN_PLACE` — for what a **source**
  holds unless something says it is no list (its type, or what it was
  first given, written out: a source holds data, and data has no other
  method of these names; this is the N5 decision, no longer only for a
  path written out), for what a prop or an equation holds where something
  says it is one (`router.push("/a")` stays a JS object's own method). A
  fn or a closure of the module that changes its parameter in place is
  refused where it is called with the state's, at the path it changes
  (`(r) => { r.tags.push(x) }` given a row).
  *What it costs, measured.* Every program of the scenarios and the
  examples through the reference checker before and after
  (`ref/census.ts`: 1838 programs, 900 with no error before): none newly
  refused by this rule but one, by the N5 ruling it already stood under —
  S-check-3's accepted `source held: any := { reverse: … }` with `held :=
  h => h.reverse()`: a source typed `any` is refused the mutating methods
  (N5), and the updater's parameter was a spelling that ruling had missed;
  the variant now types the source (`{ reverse: () => any }`), which is what lets it be. The third
  review's 19 correct copy-change-write-back programs stay accepted, and
  `ref/spellings.ts` holds both sides: 1,633 generated programs that reach
  a row through 65 ways to come by one and 18 ways to hand a value on,
  each refused by both checkers with the same words — 1,075 of them were
  accepted at 92911b63 — and 125 programs that do the same to what is the
  program's own (a copy all the way down, a literal, a JSON round trip),
  each accepted. *Not covered, and said:* a closure given to another
  `.rx` component as a prop and called there with that component's state
  (its parameter is whatever its caller gives; the caller is another
  module); a JS fn given a *local* that names the state, not the state's
  own path (the emitter lends `todos` and `props.x`, not `let t =
  todos[0]`); a Map's and a Set's method names on what nothing says is
  one, as ruled above. `scenarios/S-mutation-rows.md`.
  *Every way a value reaches JavaScript (2026-12-05, re-check 10's R10-2 and D).* By origin was ruled way by way, as each
  review found one: a call, a method, a list written around a source, a JS fn reached as a value. Re-check 10 found the way
  left: `k = new Keeper(peek(items))` under `instantiates`, made where the component is made (RG-6). The instance path
  (`__rt.inst`, the emitters' `foreign`) gave the argument as an untracked value, the store's own list, and what the
  library pushed into it later was dropped in production (said 2, 2; plain Solid with `snapshot` said 3, 4). Round K had
  kept that path unlent on purpose (spec/archive/known-limits, R9-1), reading it as the primitives' hand-off; it is lent
  now as any call is, by the argument's origin — a `ref` parameter still takes the accessor, and a `draft` parameter the
  draft. A spread argument (`f(...xs)`, `new C(...xs)`, 07 §3) gives each of its items as the list is lent: the
  compiler writes the letter once with `*` (`"e*"`), and the runtime lends every argument from the spread's place on.
  `compiler/test/lending.mjs` holds the rule as a family rather than as cases: each way — call, `new`, a method, a field of
  a record written at the call, an item of a list written there, a spread, a `.rx` context's value given to a call, an
  `instantiates` fn and class made where the component is made (and the library's later push into what it kept) — is
  given `peek(items)`, an equation over the source (`sorted`, whose rows are the store's) and a record around it
  (`{ rows: items }`), and asserts in both of Solid's builds that JavaScript is given a plain value (its
  `structuredClone` succeeds), and that a change in place is, in development, the guard's error naming the callee and, in
  production, no change of the source. 101 checks; on 9330f456's compiler and runtime (`LEND_TOOLS`) 28 of the 61
  it can run fail — every instantiates case — and the programs with a spread do not parse.
  *Decided — two ways are a reader, not a value.* A prop given to a JavaScript component (and so a library provider's
  `value`) and what a `.rx` closure answers when JavaScript calls it are not lent: a component reads its props where it
  renders them and again when they change, and a closure's answer is read where the library calls it. A fresh plain copy
  at each read would hand an identity-comparing library a new object each time (the one-identity design, ST-2a) and give
  up per-key tracking for a deep read; and what JavaScript is given there is what plain Solid gives it, the store: a
  change it makes in place is Solid's own refusal (STORE_WRITE_OUTSIDE_SETTER in development, dropped in production),
  never a change kept where plain Solid keeps it. `lending.mjs` asserts that too.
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
  path target applies `f` to the path's value. A function is applied
  whatever the slot holds: one that holds a function, as it may from its
  initializer on, is written another with `x := () => f`, and
  `x := f` is refused by its type (TY-2; S-function-source). Solid: the setter's updater
  form, `setX(f)`. (Found by S-region-7: two fields registering with their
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
  broken by `pre` is rejected. *(2026-11-25)* So are provisions of one region
  (RG-7b) each using the next where it stands, the last the first (`provide c =
  use c`), read by a view with no name between: what is above is read above, and
  provided in a block below.
- **C-2 (pre).** [ruled 2026-10-23, DV-5: Solid's] `pre x` denotes the value
  `x` had **before its most recent change** — not in the previous frame.
  An unrelated write, equal or not, does not move it; it moves in the same
  instant as the change it precedes (S-core-1 instant 1: `2 prev 0`). Before
  `x`'s first change it is `undefined`. Two cases:
  - inside `x`'s own equation, `pre x` is `x`'s current value — the one this
    recompute replaces (Solid: the memo's `prev` argument). It contributes
    no dependency, which is how a cycle is broken (C-1).
  - of another node `y`, `pre y` is an **input of `y`**: it demands `y`
    (so `y` stays evaluated while something reads `pre y`, S-core-1
    variant instant 5: `prev 14`) and it is an instantaneous edge — `a =
    pre b; b = a + 1` is a cycle (C-1). Lowering: a companion memo carrying
    (current, previous).
  (The first draft, frame-indexed `pre`, moved on unrelated instants —
  S-core-1's old `prev 2` at an equal write — and could not be lowered
  without a frame clock.)
  *What is kept (2026-11-24).* The value is the one `x` had, and what an
  equation builds on its own last value (`[...(pre seen -> []), tags]`)
  holds the values it was made of: a write of `tags` replaces its root
  (ST-2a) and changes no list kept before it. Solid writes a store's root
  where it stands, so what is kept of a whole source or projection — an
  item, a field, an argument beside `pre self`, a companion's last value —
  is a copy of its root (`__rt.kept`, 11). What is below the root keeps its
  identity. One instant replaces `x` once, however often it is computed
  there. `pre` is of any equation or source, a `ref` parameter and an
  import included; of `props`, name the field.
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
  to the event that changed the inputs. Writes in closures the apply
  creates — a timer, a listener, its cleanup — are later events and stay
  legal (a clock, a poller); writes through a provision are not visible to
  the checker and are the runtime's. (S-check-2.)
  *The apply's run (2026-11-29, from the final review's F1).* "Its own
  statements" are what the block runs when it runs, not only what is
  written in it: a call there runs its callee now, and a loop spelled
  through one never settles either. So the writes counted are the
  statements' own and those of what the statements call: an action of the
  module (its body, and the actions and closures that body calls in turn —
  the checker already knows an action's writes for AC-1); a closure the
  block calls, bound to a local (`let f = () => { … }; f()`) or called
  where it is written; and a function part of a JS store — a part of a
  result whose declaration hands a callback a draft (MO-10i: `[s, setS] =
  createStore(…)`, `thing.set(…)`), which writes that store, so the store
  read by the compute half (`effect (s.n) { setS(d => { d.n := $0 + 1 }) }`)
  is a loop. The message names the call (`writes count through
  bump(…)`) and is placed on the apply's statement that makes it. What
  stays out: a closure the block makes and does not call (given to a
  library, a timer, returned as the cleanup — the cleanup runs before the
  next run, not as part of it), an action of another module (its body is
  not in the module: its signature says what it is, not what it writes), a
  JS fn's own writes (CN-3b: the edge into JS is not followed), and a
  callback given to a JS fn that calls it at once (`xs.forEach(…)`): which
  ones do is the library's to say, and no declaration says it. Each was
  measured against every program of the scenarios and examples before it
  was taken (1763 programs, 836 correct): one correct program was newly
  refused, `examples/rx-packages`' Kobalte tabs, whose effect corrected its
  own selection through an action — the guarded write C-3 refuses written
  directly; it is written as two effects now, the correction reading the
  selection once (`peek`).
  *A place is a path (2026-11-29, from the second review's N1).* The rule
  above compared a source whole, and once it followed a store's setter it
  refused `effect (s.query) { setS((d) => { d.page := 1 }) }` — "when the
  query changes, go back to page 1", which had run clean in Chromium on
  Solid's development build — and with it `effect (form.q) { reset() }`
  where `reset` writes `form.page`. Neither loops: a structured value's
  readers are told per path (06 ST-2). So what the compute half reads and
  what the run writes are *places*: the source (or the JS store) and the
  path written there, as far as it is written with names and literal keys
  (`form.q`, `rows[0].done`). A write feeds a read when one path is the
  other, holds it or is inside it. What is not written out is the wider
  place: a computed key ends the path where it stands (`rows[i].n` is
  `rows`), a method's receiver is read whole (`form.items.filter(…)`:
  `form.items`), a `length` is its list's, a name read inside a closure
  or through an equation that is not another name for a path is read
  whole, and another name for a path (`q = form.q`, `{ q } = form`) is
  that path. A store's setter writes the paths its callback writes of the
  draft — a statement's (`d.a.b := e`), a turn's of a loop over a path or
  a row's that an Array's calling method hands its callback (that path), a
  method that changes a path in place (`d.items.push(x)`), a path given
  to a fn that may change it — and the whole store where the callback
  answers a value, or where the declaration's types do not say which part
  of the result the draft is: it is the one part typed as the draft
  (`[T, (update: (draft state: T) => …) => void]`: part 0), and with no
  such part, or two, the comparison is the whole value's as before. The
  message names both paths. What stays refused, on purpose: a guarded
  write of the effect's own input (`action clamp() { if (page > max) {
  page := max } }` beside `effect (page, max) { clamp() }`, the second
  review's e22) — it converges, and it is the ruling above: the equation
  `shown = page > max ? max : page` says it without the frame in between.
  *More of the run (2026-11-29, from the second review's N4).* Four
  spellings of a loop were still accepted, and three of them looped on
  every runner ("Potential Infinite Loop Detected"): a closure called
  through a second local (`let g = f; g()`), one kept in a record or a
  list written there (`o.f()`, `fs[0]()`), a function given to an Array's
  method that calls it while it runs (`[1].forEach(() => { … })`), and a
  closure given to a closure the block calls. The run follows them: a
  name is what it was bound to, a field of a record and an item of a list
  written out are what is written there, a parameter of a closure the
  block calls is what the call gave it, and the callbacks of an Array's
  own calling methods (`forEach`, `map`, `flatMap`, `filter`, `find`,
  `findIndex`, `findLast`, `findLastIndex`, `some`, `every`, `reduce`,
  `reduceRight`, `sort`, `toSorted`) run now — that list is JavaScript's
  own and closed, not a library's contract; a method of that name on a JS
  value (an import, a declared result) is its declaration's (CN-3b) and is
  not followed. The callback a store's setter is given runs now too.
  `refresh x` in a run whose compute half reads `x` (or an equation `x`
  is read through) is the same loop — every answer runs the block, which
  asks again — and the one Solid has no run-time check for (each turn
  waits for an answer): refused, with the message saying where to ask
  again from (a handler, a timer the block sets). *Still not seen, and
  listed as limits* (`spec/archive/known-limits-2026-11-29.md`, R2 and
  R3): a child's effect that reads `props.value` and calls
  `props.onChange(…)`, where the parent's handler writes the source the
  prop reads — the checker does not trace a prop to the parent's source,
  and the converging form (a controlled value corrected by its child) is
  a correct program it could not tell apart; Solid's development build
  stops the loop with "Potential Infinite Loop Detected" — and an action
  imported from another `.rx` module, whose signature says what it is and
  not what it writes. And (R7, 2026-11-30, the fourth review's N4-5) a
  write JavaScript makes: a signal pair a JS module made, a query client's
  `setQueryData` on the query the effect reads — a declaration says what a
  JS fn is, not what it writes; Solid's development build stops both.
  (S-effect-paths.)
  *Default-deny (2026-11-30, from the third review's R3-6) — decided.*
  The run was read by what the checker saw it call, and each review found
  another way to call: an action, a closure, a store's setter (F1); a
  second local, a record, a list, an Array's method (N4); then the
  mapping function of `Array.from`, a reviver, a replacer, a closure a
  closure answers, `.call`, a choice between two closures (R3-6) — six
  accepted, six loops on every runner. The reading is turned round, as
  W-1a's is. **A function the apply mentions runs within the run, unless
  it is where a declaration says it runs later.** Mentioned: a closure
  written there, a local bound to one, an action of the module, a name of
  the block bound to a closure or to what holds one — called, given as an
  argument, kept in what is passed on, an arm of a choice, the receiver of
  `.call`. What it answers runs too (a function a called function answers:
  nothing says it is kept). Proven later, and so no part of the run:
  - an argument where the callee's declaration marks the parameter
    `handler`, or the field of an options record that is one (09 MO-10g:
    "called when its event happens" — the word a timer's, a listener's and
    a subscription's callback already carries: `export fn every(ms:
    number, f: handler () => void): () => void`);
  - a closure that is only bound (`let f = () => { … }`) and a record or a
    list written out that is only bound (`let o = { f: () => { … } }`):
    they run where they are named or reached (`f()`, `o.f()`, `later(f)`
    is the handler's case), and a container whose whole value goes
    anywhere runs what it holds;
  - nothing else. A callback given to JavaScript with no declaration, or
    at a parameter its declaration types a function and does not call a
    handler, counts as called: whether `run(f)` calls `f` now is the
    library's to say, and "no declaration says it" (the 2026-11-29 text)
    was the hole — `Array.from`, `JSON.parse`, `replace` are JavaScript's
    own, and every one of them calls now.
  *The cleanup.* What the apply answers is run before the next run, for
  the same change: a part of every run but the first. A write it makes of
  a value computed from the effect's input (`return () => { n := n + 1
  }`) is the loop, and refused; a primitive constant it writes there
  (`return () => { n := 0 }`, S-check-2's program) is equal the second
  time and rests (W-3) — the ruling of 2026-10-23 said "its cleanup stays
  legal" of both, and the first loops. A call the apply answers
  (`return every(ms, () => { … })`) is computed now; its callback is where
  the declaration puts it.
  *`onSettled` and `onFlush` (2026-11-30, from the fourth review's N4-1) —
  decided.* The list above said that what the language's `onSettled` and
  `onFlush` are given is proven later. It is later, but within the same
  flush (EF-7: after the change settles; EF-8: "it starts a run of its own
  after this flush"), so a write there of the effect's own input is the
  loop C-3 exists to refuse: `effect (n) { onSettled(() => { n := n + 1
  }) }` looped at mount on Solid's development build ("Potential Infinite
  Loop Detected"), and the `onFlush` form froze the page with no message —
  both accepted by both checkers. What they are given is part of the run,
  as the cleanup is: a write of a value computed from what the compute
  half reads (directly or through the equations it reads) is refused, and
  a primitive constant rests (`onSettled(() => { open := false })`: equal
  the second time, W-3). A write there of a source the effect does not
  read is untouched (the review's control `s14c`). A `handler` parameter
  keeps its exemption: an event's callback runs when the event happens, not
  in the flush. `ref/spellings.ts` generates both shapes in its effect
  family (each refused by both checkers, a constant beside each accepted).
  *The platform's callbacks, and the way through (2026-11-30, from the
  fourth review's N4-4) — decided.* Ten of the review's 24 correct
  programs were refused here — a timer, a listener, an observer, a frame
  re-armed by an effect — and nothing named the way through. Three ways
  now, and the message names the one that applies: (1) the platform's own
  calls are the language's built-ins (10 SV-7a), and the table says when
  each runs what it is given — a timer's, a frame's, an idle callback's,
  an Intersection, Resize or Performance observer's later (proven later,
  as `handler` is), a listener given to one of the platform's
  EventTargets when its event happens (2026-12-01, N5-2, below); `queueMicrotask`'s, a `MutationObserver`'s and a
  promise's reactions (`then`, `catch`, `finally`) in a microtask, before
  the page renders — part of the run, as `onSettled`'s are (a write there
  of the effect's input freezes the page: measured, SV-7a); (2) a JS
  module's function whose parameter its declaration marks `handler`; (3)
  for a module with no declaration, `rx-declare`, which proves `handler`
  from the code (09 MO-8v). Where the write was reached through a callback
  given to an import that no declaration says calls it later, the message
  ends with the way through for that import: the `rx-declare` command and
  the row to write (an undeclared module), the `extend` row over a
  package's draft, or the word in its declaration — and the built-ins.
  The review's 9 refused programs written with the built-ins are accepted
  by both checkers and rx-tsc and run in Chromium as intended; as written
  (their helpers in a `util.js` with a `.d.ts`) each is still refused, and
  the message gives the command.
  *A listener is later on the platform's targets only (2026-12-01, the
  fifth review's N5-2) — decided.* "A listener given to any value's
  `addEventListener` runs when its event happens" was an exemption by a
  method's name, and three loops went through it, accepted by both
  checkers, "Potential Infinite Loop Detected" in Solid's development
  build and a frozen tab in production: a listener added and its event
  dispatched in the same apply (`$1.dispatchEvent(…)`, r5/s/c01), an
  abort listener and `ac.abort()` (c04: `abort()` dispatches at once),
  and an object of the app's own whose `addEventListener` calls the
  listener at once (c03, BehaviorSubject-like). A listener now runs later
  only where both hold: (1) what it is added to is one of the platform's
  EventTargets, by the type written or declared for it (W-1a's
  `writtenTy`: a source's or an equation's type, a declaration's result,
  `doc(): Document`, `createWS(…): WebSocket`) — a DOM node, the window,
  the document, a socket, a worker, a channel, a media query list, a
  request, an AbortSignal (10 SV-7a's list, `names::platform_target`;
  every member of a union, `null` aside); not `EventTarget` itself (an
  app's subclass dispatches when it calls), not an object of the app's or
  a library's own, not a value nothing types; and (2) nothing in the
  apply — its closures and its cleanup included — dispatches an event of
  the listener's type at once: `dispatchEvent(…)` and `click()` any type,
  `abort()` `abort`, `focus()`/`blur()` the focus events,
  `requestSubmit()` `submit`, `reset()` `reset`, `checkValidity()`/
  `reportValidity()` `invalid`, `showPopover()`/`hidePopover()`/
  `togglePopover()` `beforetoggle` (2026-12-02, the seventh review's N7-4;
  a handler of the view such a call runs is R12 of the known limits)
  (`names::sync_dispatch`), on anything. A
  listener that is not later is part of the run, and the message names
  why: "…through the listener given to $1.addEventListener(…), which
  $1.dispatchEvent(…) runs at once, in the same apply", "…nothing says
  level is one of the platform's EventTargets (a DOM node, the window, a
  socket, …), whose events come later, and a JavaScript object's own
  addEventListener may call the listener at once — where it is one, a
  type written on it says so". The review's 15 programs (n01's socket,
  n12's `doc()`) and r4's 24 keep their verdicts; `ref/spellings.ts`
  holds seven new ways to run a listener now (untyped, an emitter, a
  dispatch, a click, a focus, an abort, a dispatch in the cleanup), each
  refused through all 14 ways to hold a writer and accepted where it
  writes what the effect does not read, and three typed controls (another
  event focused, an abort only in the cleanup) accepted; with the
  checker of a4889a13 127 of those 224 programs fail. *Not covered:* a
  `.rx` handler run by the DOM at once (`btn.click()` with the button's
  `onClick` writing the input, r5/s/c02) is R2's class, listed.
  *A declared `handler` carries both conditions (2026-12-01, the sixth
  review's N6-1) — decided.* The two conditions were asked where `.rx`
  calls `addEventListener` itself, and not where a declaration says
  `handler`: `rx-declare` proved the word from "given to an argument's
  `addEventListener`", whatever the argument is, and std's `on` declared
  it for any `EventTarget`. Four loops went through it, accepted by both
  checkers and rx-tsc, "Potential Infinite Loop Detected" in Solid's
  development build and a frozen tab in production: std's `on($1, "ping",
  …)` and `$1.dispatchEvent(…)` in one apply (r6/s/E1), a drafted
  `listen(t, type, f)` the same way (E5), `@solid-primitives/
  event-listener`'s `makeEventListener` through its generated draft (E6),
  and the same given an object of the app's own whose `addEventListener`
  calls at once (E7). Now:
  (1) *A listener added to what a parameter is, is the caller's to say.*
  `rx-declare` asks again, of a callback it proves `handler`, with every
  parameter typed as the platform's target taken as unknown: where the
  proof still holds (a timer, the window's or the document's own, an
  element the fn finds) the word is `handler`; where it holds only with
  one such parameter a target, the row says which — `f: listener(target)
  (e: Event) => void`, and `listener(target, type)` where every listener
  is added for the event that parameter names (09 MO-10g); where it needs
  two, no word. The checker reads `listener(t)` as `handler` on one more
  condition: the argument given to `t` is one of the platform's
  EventTargets by the type written for it (as for `addEventListener`
  above: `$1` is its input's type, N6-8). std's `on` says `listener(target,
  type)`; `onWindow`, `onDocument` keep `handler` (their target is the
  platform's). Draft format 22.
  (2) *A same-apply dispatch runs any declared later callback.* For every
  callback given to a parameter a declaration marks `handler` or
  `listener(…)`, a dispatch anywhere in the apply (`names::sync_dispatch`)
  makes it part of the run: of the type `listener(t, type)`'s argument
  names, where it is a literal; of any type otherwise — the declaration
  does not say what the callback listens to, and an event bubbles to the
  window and the document. The message names both: "…through the callback
  given to on(…), which its declaration says runs later (`listener`):
  $1.dispatchEvent(…) runs the listeners of its event at once, in the same
  apply — and it may be one of them"; "…a listener makeEventListener adds
  to level: nothing says level is one of the platform's EventTargets …".
  E1, E5, E6 and E7 are refused by both checkers and rx-tsc; their twins
  without the dispatch (E1c, E5c, E6c, on a `source el: HTMLElement |
  null`) are accepted and run. *Cost, decided:* a timer's `handler`
  (`after`, `every`) in an apply that also dispatches (a `click()`, an
  `abort()` in its cleanup) is refused, though a dispatch cannot run a
  timer — the declaration does not say the callback is no listener, and
  the census of the repository's programs and the reviews' finds no such
  apply (`ref/census.ts`).
  *`$n` is its input, typed (2026-12-01, the sixth review's N6-8).* The
  run read `$1` in the module's scope, where no `$1` is, so the type
  written on the input it names was lost: the close-on-Escape effect
  `effect (open, el) { … $1.addEventListener("keydown", …) }`, `el` a
  `source el: HTMLElement | null`, was refused with a message asking for
  the type already there (r6/s/F1), and accepted with `el` named (F2).
  `$n` (and a path below it) is now the n-th input's written type in both
  checkers (`rw_written_ty`/`writtenTy`); F1 is accepted and runs. Where
  the target comes from a JS module with no `.d.rx` (`doc()` typed by a
  `.d.ts`, F3), the refusal is right — a `.d.ts` is TypeScript's, and the
  checker reads none — and the message now gives the command: "doc is
  imported from ./d.js, which has no `.d.rx` — a `.d.ts` beside it is
  TypeScript's, which the checker does not read: `npx rx-declare ./d.js
  --out ./d.d.rx` drafts one, with the type the module answers"; drafted
  (F3b) it is accepted and runs.
  *A flush (2026-12-01, the sixth review's a07) — kept, and said.* An
  offline queue sent when the connection returns, `effect (online, queue) {
  … postOps(queue).then((n) => { queue := (q) => q.slice(n) }) }` (or the
  same through an action that awaits), converges in plain Solid and is
  refused: the write back of `queue` is part of the run wherever the promise
  has settled already, and the checker cannot tell that the guard stops it.
  Kept — a reaction that writes its own input is the loop C-3 exists for —
  and the message now gives the spelling that runs (r6's a07, as built):
  "…flush writes queue: call flush() from the event that changes queue (the
  handler that adds to it) and from an effect on the other inputs,
  `effect (online) { if ($0) { flush() } }`, not from an effect that reads
  queue", and for the promise's reaction, the same with `action send() {
  let r = await …; queue := … }` written out.
  *A microtask is not later (2026-12-01, the fifth review's N5-3; known
  limit R8, closed).* `handler` was MO-10g's word — no owner, called when
  its event happens — and `rx-declare` proved it of a microtask too, so a
  generated word made C-3 accept a loop that hung the tab, the development
  build included, with no message (r5/s/c21d). `rx-declare` writes no
  `handler` where a callback is delivered in a microtask (a promise's
  reaction, `queueMicrotask`, a `MutationObserver`'s, what follows an
  `await`), std's `soon` and `onMutation` no longer say it, and such a
  callback is part of the run by default-deny. Where a write is reached
  through a microtask of the platform's (`.then`, `queueMicrotask`, `new
  MutationObserver`), the message says so and gives the spelling: "…runs
  what it is given in a microtask, before the page renders again — part of
  this run: a value that comes from a promise is an async equation, `x =
  await load(…)` (R-1), not a reaction in an effect". Where it offers
  `handler` for an import, it says the word is for a later task and not a
  promise's reaction or what follows an `await`, and it gives the
  parameter as the declaration writes it, to copy (`f: handler (t:
  number) => void` in frames's row; `extend fn frames(f: handler)` over a
  package's draft — `ref/overlay.cases.json` holds such a row pasted; for
  a module with no declaration, the `rx-declare` command alone: the
  checker has no type to write a row with).
  *What it costs, measured.* `ref/census.ts`, 1838 programs, 900 with no
  error before: three modules of the examples were newly refused, and each
  is the rule working as written, not a spelling: a timer's or a
  listener's callback that writes what its effect reads, given to a JS fn
  whose declaration was not there to say `handler` — `examples/rx-std`'s
  `presence` (`frame`, typed by a `.d.ts` alone: it has a `.d.rx` row
  now) and `timer`, and `examples/rx-packages`' Kobalte tooltip (`every`,
  `after`, `onDocument` of `@reactivescript/std`, which says `handler` of
  each, read here without its install: each of the three packages now
  carries the package's own rows in `rx-types/`). With the word they are
  accepted as before; an undeclared helper (`import { every } from
  "./util.ts"`, the second review's control e19) is refused until its
  parameter is declared `handler`, and the message says so. The
  generative test: 644 programs that hold a function writing the effect's
  input in 14 ways and run it in 46, each refused by both checkers (410
  were accepted at 92911b63), 168 more through a second effect (C-3b), and
  beside them 630 that write a source the effect does not read and 52
  where a declaration says later, each accepted.
  *One object under two paths (2026-11-30, from the third review's
  R3-2).* "A place is a path" compared what is read and what is written by
  their paths, and two paths can name one place (06 ST-2: a shared object
  notifies readers through either name): `st.cur := st.rows[0]` in a
  handler, and `effect (st.cur.n) { st.rows[0].n := $0 + 1 }` then loops
  — refused by the whole-value rule, accepted by the path rule, and the
  same in a JS store (`setS((d) => { d.cur := d.rows[0] })`) and across
  two sources (`sel := rows[0]`). So every value the module gives the
  state is read for what it holds of the state (W-1a's reading, above): a
  source's first value, each write, what an updater answers, each write of
  a store's draft. A place given what another place holds — or may hold:
  the reading is default-deny — is *linked* to it, unless it is that very
  place: a copy written back keeps each thing where it was (`rows :=
  rows.filter(…)`, `rows := [...rows, x]`, `form := { ...form, q }`,
  `rows[i] := { ...rows[i], done }`), and two copies of one list in one
  container do not (`[...xs, ...xs]`). Two places given one thing that is
  not the state's (a prop, a list written out and named) are linked to
  each other. A primitive is no object: a path its type, or what is
  written there, says holds one links nothing (`sel := rows[0].id`). A
  write then feeds a read when their paths meet (as before) **or** when
  the read's place reaches the write's through the links, a path below a
  linked place being the same path below the other. The message names the
  two places and the line that put the one under the other. What stays
  accepted, measured: the second review's N1 programs (e09, e10, e23, the
  store reading one field and writing another), two rows by their literal
  index (x45), and in the generative test 142 programs that put a row
  under a second path refused beside 19 that put a copy there, or write a
  list back, accepted.
  *A store JavaScript made.* A store's paths are compared only where the
  module writes the state out — `createStore({ query: "", page: 1 })`,
  the list or the record written as the call's first argument, and as far
  down as it is written: below a field JavaScript made, the place is that
  field. A store that a JS module made (`makeCart()`) may hold a getter
  (`get total() { return this.qty * this.price }`: Solid's documented
  derived field), a field that is every field it reads under no path the
  module sees; it is compared whole, as before N1. *Not covered, and
  listed* (`spec/archive/known-limits-2026-11-29.md`, R4): an accessor
  property inside plain data JavaScript handed a **source** (`source cart
  = await loadCart()`): comparing every source that was given a JS value
  whole would refuse N1's programs for all fetched data.
  (S-effect-paths, S-check-2.)
- **C-3b (Effects that feed each other) — 2026-11-29.** Effects whose runs
  feed each other's compute halves — the apply of one writes (as C-3 counts
  writes) what the compute half of the next reads, directly or through the
  equations it reads, and so on back to the first — are one loop across
  instants, as an apply that writes its own input is, and the same error
  (`EFFECT_WRITES_OWN_SOURCE`, bin S): `effect (a) { b := $0 + 1 }` beside
  `effect (b) { a := $0 + 1 }`. Solid finds it only at run time ("Potential
  Infinite Loop Detected"), and it used to show here as two pieces of C-3a
  advice that never said "loop". Read over the module's effects (CN-3a: a
  static graph of what is written and read); the message names every step
  (`the effect on line 4 writes b, which the effect on line 5 reads (b); …`)
  and is said once per cycle, on the write that closes it in the effect
  declared last; C-3a's advice on a write of the cycle is not said beside
  it. A cycle that converges (a guarded write) is refused as C-3 refuses
  one: each has a direct spelling — one value an equation of the other, or
  both written from the event that changes the first.
  *A write that settles is no step (2026-11-29, from the second review's
  N1).* Read as first written, the rule refused `effect (text) { open :=
  true }` beside `effect (open) { text := "" }`: two runs and it rests,
  and the message said "a loop". A write of a primitive constant — a
  literal, a negative number, a template with no hole — to a place that
  every effect of the module writes that one constant to (and nothing
  else, at that path or one that holds it or is inside it) changes its
  place at most once for each change something else makes: the second
  write is equal, and an equal write tells no reader (W-3). It carries no
  loop, so it is no step of a cycle; a cycle with one such step is not
  one. A step is a write whose value is computed, the target's own
  (`n := n + 1`), `refresh`, a guess, or one of two constants written to
  one place (`if ($0) { on := false } else { on := true }` beside an
  effect on `on`: by turns they never rest). Steps are places (C-3's
  paths): `effect (form.q) { form.page := 1 }` beside `effect (form.page)
  { log($0) }` is a chain. C-3 itself is not relaxed by this: an effect
  that writes a constant over its own input (`effect (open) { open :=
  false }`) overwrites the very value it ran for, which is the ruling's
  "settles after showing a wrong frame" — written from the event, or as an
  equation. Not seen: a cycle
  through another module (an imported source is read-only, MO-2, so it
  passes through an action of that module, not followed above) or through
  a prop (a child's effect reads `props.x`, which the checker does not
  trace to the parent's source). (S-check-2.)
- **C-3c (The run's breaker) — 2026-12-01.** Where C-3 ends, the run is
  counted. C-3 and C-3b refuse the loops a module's text shows. An apply
  that changes its own input through what the text does not show — a
  handler prop, the view's own handler run by a call that dispatches,
  another module's action, a setter JavaScript made, an event dispatched
  inside a helper, a callback a microtask delivers behind a word that says
  "later" — is accepted, and loops when it runs
  (`spec/archive/known-limits-2026-11-29.md`: R2, R3, R7, R11, R12, and a
  `handler` written where it is not so). Solid's development build stops a
  synchronous one after 100,000 flushes ("Potential Infinite Loop
  Detected"); its production build does not, and neither sees one that
  passes through a microtask: the tab hung, in production always and in
  development where the loop was a microtask's, with nothing said. So the
  runtime counts each effect's runs, in both builds. An effect whose apply
  has run 1,000 times in one turn of the page is not applied again in that
  turn — the run is not made, so what it would write is not written, and
  the loop rests — and an error is reported, `EFFECT_LOOP` (bin R), that
  names the effect by its module, its line and its inputs as written, and
  the inputs it was about to run for: `EFFECT_LOOP [C-3c] src/main.rx:5,
  effect (n): its apply ran 1000 times before the page got a turn, and was
  about to run again, for n (999 → 1000). …`. The compiler gives the runtime
  each effect's place (11 CP-4b: the module as a declaration is named, 10
  SV-5a, so no machine's path; the line of `effect`; each input as the
  checkers' messages print an expression).
  *What was decided, and why.*
  - *A turn is a task of the event loop.* The runtime posts itself a
    message where the first apply of a turn runs, and the turn is over
    when it is delivered: a `MessageChannel`'s message and not a timer,
    which browsers clamp to 4 ms once nested and hold back to a second in
    a hidden tab — a turn that long would count separate tasks as one.
    Microtasks do not end a turn, which is the point: a loop through a
    promise's reaction is inside one.
  - *The run is not made; nothing is thrown.* A throw in Solid's effect
    phase is the effect's own failure — a boundary's to show, or the
    system's halt — and what ends a loop is the write that is not made.
    The inputs of the run that was not made are kept as the last received
    (EF-2), so an equal value after it fires nothing.
  - *One run more, in the next turn,* with what the inputs are then. An
    effect that was only busy — more changes in one turn than the limit,
    none of them its own: a JavaScript callback delivering 5,000 rows each
    in a microtask of its own — ends on its last value and goes on as
    before. One that meets the limit again in that turn feeds itself: it
    says so (`…ran 1000 times again in the turn after it was stopped … it
    feeds itself, and is not run again while its component lives`) and is
    not applied again until its component is made again. A loop is so
    stopped after 2,000 runs, a few milliseconds.
  - *An error, the first time too.* The busy effect's runs between the
    limit and its last value were not made: an apply that sends or logs
    each value has lost those. That is said as an error and not as advice.
  - *The limit is 1,000.* In `.rx` an action's writes are one change and a
    handler's are one flush, so one effect applied 1,000 times in one turn
    needs 1,000 separate flushes — JavaScript calling back in a microtask
    each time. It is met in a millisecond or two, long before Solid's own
    count, so the error that names the effect is the one shown.
    `createApp({ effectLoopLimit: n })` sets another (`Infinity`: none),
    for the program that does deliver more than that on purpose.
  - *Both builds, one behaviour.* The hang was production's, so the breaker
    is not a development check (CN-3b is amended). A development build
    says what each input that moved went from and to; a production build
    names the inputs only — an error goes where errors are collected, and
    an input's value is the user's data.
  - *Where it is said.* In the browser, the page's `error` event
    (`reportError`): the console, and whatever listens for uncaught errors
    — an app's error monitoring hears a loop in production. The error is
    an `Error` whose `code` is `"EFFECT_LOOP"` and whose `effect` is the
    place. The string-rendering runtime the scenarios run on (`rt.ts`)
    gives it to its app's error, where a runner reads it.
  - *The server.* No apply runs there (10 SV-2), so there is no run to
    count: `effect` takes the place and does nothing with it, and
    `createApp` takes `effectLoopLimit` so that one set of options serves
    both sides.
  - *Not a static check's stand-in (CN-3b).* C-3 and C-3b refuse what they
    refused, and nothing they refuse is left to the run. The breaker is
    where the static rule ends, as lending's check is (09 MO-10i).
  *What is still wrong.* The run is still a mistake — now a reported one.
  The page answers, and the state it is left with is that of 2,000 runs
  (a counter at 2000), not a value the program meant; the effect is
  stopped. The fix is the one C-3 names: an equation, or the write moved
  to the event. *Not covered:* an effect that is a library's own
  (`createEffect` in JavaScript: Solid's, as before); a loop that passes
  through a timer or another later task (the page gets its turns: a clock,
  which C-3 accepts by design, not a hang); a loop in a server render
  (none can be written: no apply runs).
  *Measured* (2026-12-01, Chromium, bench/harness.mjs's Runner; the nine
  programs of `compiler/test/loops.mjs`, which are the reviews' probes).
  Before (eef62e69): production, 8 of 9 never reach "load" in 30 s and the
  ninth's click never returns; development, 8 stop at Solid's count with
  the view at 99998 and one hangs with no message. After, both builds: all
  9 open (150–310 ms), rest at 2000 and report the two errors; a countdown
  on a timer and a popover that converges are unchanged, an effect run
  exactly 1,000 times in a turn says nothing, and one run 5,000 times in a
  turn is told once and ends on its last value. *Cost, measured* (2026-12-01, Chromium, Solid's
  production build, eef62e69 against this, three takes a side run by
  turns, 1-minute load 10–25; a hot effect, `effect (n) { tick($0) }`,
  its input written and flushed by a JavaScript helper). What each apply
  pays is a compare and an increment: 1,000 applies in a turn, 300 turns —
  331 ns an apply before (322–332 over the takes), 333 ns after (319–341):
  no difference the takes can tell apart. What a turn pays is the message:
  one apply a turn, 20,000 turns — 6.2 µs a turn before (6.0–6.3), 8.1 µs
  after (8.0–8.1): 1.8 µs for each turn of the page in which some effect
  applies, whatever the number of effects. On the benchmark's runtime
  tasks, counted with the runtime instrumented (an uncached run of
  `bench/run.mjs --tasks-only`; 8 of its 39 tasks have an effect): 34
  applies in 25 turns over 11 pages — some 45 µs in all, below anything
  the run resolves; its card is the recorded one. The browser build is
  4.7 kB larger as built (1.3 kB gzipped, with lending's copy), the
  server's 1.7 kB (the option's check).
  `compiler/test/loops.mjs` holds it (`LOOP_TOOLS=<checkout>`: its positive
  control, on eef62e69 40 of its 58 checks fail: every loop's, and the
  burst's count).
- **C-3a (State is not derived through an apply) — 2026-11-22.** An apply
  block's own statement that writes a source declared in the effect's own
  block, with a value or a path computed from reactive values, is advice
  (`EFFECT_RELAY_TEAR`, 99; an error from 2026-11-22 to 2026-11-24, against
  99's ruling that it stays advisory). "Computed from reactive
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
  A write C-3 or C-3b already refuses is reported once, as theirs. A call
  of an action of the effect's own block that awaits nothing is read as
  its writes (2026-12-02, re-check 12's N12-6: `action setTotal(v) { total
  := v }; effect (qty) { setTotal($0 * 10) }` tore as the direct write
  does, and said nothing): a whole write in its body of a source beside
  it, whose value names only its parameters, is the apply's write of what
  the call gives those parameters, advised so ("through setTotal(…)").
  Writes through a provision, or through an action of another module, are
  not seen here. Solid reports the
  same at run time, graph-proven, as a warning (`EFFECT_RELAY_TEAR`: "it
  is derived state kept one flush late … make it a memo").
  (S-check-2; `bench/tasks/effect-derived`, `projection-selection`.)

### EF — Effects

- **EF-1 (Split).** `effect (e₁…eₙ) B`: each `eᵢ` is an equation (E-2); `B` is
  imperative scope and receives the values of `e₁…eₙ` by position as `$0…$n`
  (07 §5). Reads of reactive names inside `B` are snapshots of the committed
  state (SC-2), so the parameters are how `B` sees the values it fired for.
  A changing value that `B`'s own statements read and the effect does not
  take as an input is read as it stood when `B` last ran, and `B` is not
  run again when it changes. That is the split's meaning (Solid: the
  apply half does not track), so it is no error — but it is also how a
  dependency is forgotten (`effect () { setTitle(total) }`), so the
  checker says it as advice, once per effect (`SNAPSHOT_IN_EFFECT`, 99
  the advisory rows): name the value as an input, or say the snapshot is
  meant, `peek(x)`. Where the value read is written into a source, it is
  C-3a's.
- **EF-2 (When).** `B` runs in an instant iff at least one `eᵢ`'s value
  differs from the value `B` last received for it, or it is the instant in
  which the effect was declared. A value that was pending and lands equal to
  the last received value is not a change (ruled 2026-10-23 with the oracle:
  Solid's effect compares values; E-8's "absent counts as changed" governs
  readers, not applies). It runs after every equation the instant reaches
  has settled (§4). An `eᵢ` that derives from a guess or a lane value
  (H-7, H-11) fires with the lane's reveal — now, not at the hold's commit —
  and again when the guess reverts (S-ai-feed instant 4; both runners).
  A store is part of the value that holds it (2026-11-24): an input
  `{ tags: tags, n: n }`, or an equation that makes one, changes when the
  list does, by a write of the whole or of an item (S-effect-store-3).
- **EF-2a (A failure doesn't fire).** [2026-11-19, from Ryan's rule that a failure
  is shown where it's read] An instant in which some `eᵢ` is an error (E-12) does
  not run `B`: the failure is shown by the region that reads it (R-f-5), and an
  apply has nothing to show it with. The next instant in which every `eᵢ` has a
  value runs `B`, even if the values equal the last ones it received. Lowered as
  Solid's `createEffect` with an `error` arm that only forgets the last value.
- **EF-3 (Once, completely).** `B` runs at most once per instant and is never
  interrupted by that instant's settling; its writes begin a new instant.
- **EF-4 (No inputs).** `effect () B` runs once, in the instant the effect is
  declared, after settle — the mount hook.
- **EF-5 (Cleanup).** `B` may return a function — `return () => { … }`, or a
  closure as its last expression; both are the cleanup — and it runs before
  the next run of `B` and when the effect's region ends.
- **EF-5a (What a call set up is undone) — 2026-11-22.** A JS function
  that subscribes — to a DOM event, a store, a timer — answers the
  function that unsubscribes, and its declaration says so: a result of
  `() => void` (`export fn onShortcut(key: string, run: handler () =>
  void): () => void`). A call of it whose result is dropped is advised of,
  `DISPOSER_DROPPED` (99; an error until 2026-11-24): the type alone does
  not say the function undoes anything (it may be a follow-up the caller
  need not take). The call written as a statement, or its
  result bound to a local that the rest of the block never names. What it
  set up would outlive the region (a listener after the component is
  gone; one more on every click, from a handler). The result is kept and
  called: by an effect's cleanup (`effect () { let stop = onShortcut(…);
  return () => { stop() } }`), or by the handler that ends it. The evidence is the declared type, as
  09 MO-10k's is; a function that answers anything else, or takes
  arguments, is not read as a disposer.

  *The type, and the paths (2026-11-22, after the review).* The
  declared type is read as TypeScript would resolve it, as far as the
  declaration file says: `() => void` written out; a name its own file
  gives it (`export type Unsubscribe = () => void`); TypeScript's
  `VoidFunction`; and a record that holds such a function under the name
  of an ending — `unsubscribe`, `dispose`, `destroy`, `disconnect`,
  `stop`, `cancel`, `close` (`{ unsubscribe: () => void }`, an
  observable's subscription). And "the rest of the block never names
  it" is a statement about every path: a local is kept when each path
  from its binding to the block's end, and to each `return`, names it —
  in a statement's own expression, a closure included (it calls it
  later). `let stop = listen(…); if (on) { return () => { stop() } }`
  drops it where `on` is false; `let later = stop` keeps it only as far
  as `later` is kept. A failure's path is not one the block chose, and a
  `finally` is on every path. `rx-declare` drafts the result's type as
  TypeScript resolves it, so a library's own alias is `() => void` in
  the draft (09 MO-8k).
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
  error (Solid: a dev-mode throw). The argument is a closure with no
  parameters (`HOOK_CALLBACK`). Like `until` (AC-6) it is a function of
  the language, not syntax: a binding named `onSettled` shadows it.
- **EF-8 (onFlush).** [taken by default 2026-10-27] `onFlush(() => B)`,
  called in imperative scope, schedules `B` to run once, as an imperative
  run of its own, right after the instant the calling run opens and the
  instants its apply blocks' writes go on to open (EF-3). It never waits
  on a hold: the callback runs even while that instant is held. Every `onFlush` callback registered in one step
  runs in call order as one instant. Its use is keeping a write out of
  another write's hold: `B`'s writes are a new change, which commits on its
  own unless it joins a hold the way any later change does (H-2, D-8; a
  write to a held slot, or a reader of both). So `onFlush(() => { open :=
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
   Every demanded equation in the cone (E-3: demanded by a reader or an
   effect's compute half) is re-evaluated against `σ' = σ[Δ ↦ v]`, in a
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
  reading it demands `x`; inside `x`, it is the value being replaced.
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
| 2       | handler `count := 1`             | `2 prev 2`   | —         | E-6: equal value cuts; effect does not run      |
| 3       | handler `count := 5; count := 7` | `14 prev 2`  | `log(14)` | two writes, one instant (W-3)                   |
| 4       | handler `show := false`          | `- prev 14`  | —         | `double` still demanded by the effect's compute half; `pre` is frame 3 |
| 5       | handler `count := 8`             | `- prev 14`  | `log(16)` | `label` reads `pre double` = frame 4's 14       |

Variant without the effect (so `double` is undemanded while `show` is false):

| instant | action                  | frame `<p>`  | notes                                                          |
| ------- | ----------------------- | ------------ | -------------------------------------------------------------- |
| 4       | handler `show := false` | `- prev 14`  |                                                                |
| 5       | handler `count := 8`    | `- prev 0`   | P-6: `double` not in frame 4 → `pre double` undefined → `-> 0` |

Solid 2.0's lazy memo would give `prev 14` at instant 5 (last evaluation);
this spec gives `prev 0` (previous frame). Recorded as a known divergence to
confirm against the runtime in `ref/` phase 3.

Rejected programs for the same scenario:

| program fragment                  | rule | diagnostic bin (99) |
| --------------------------------- | ---- | ------------------- |
| `double := 4` in a handler        | W-1  | unwritable          |
| `count := 1` at top level         | W-2  | unwritable          |
| `a = op+(b, 1); b = op+(a, 1)`    | C-1  | static              |
| `effect (count) { count := count + 1 }` | C-3 | static (info)    |
