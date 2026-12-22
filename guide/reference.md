# .rx reference: the rules on one page

[Write an app](app.md) comes first. [The language](language.md) explains each form.
The rule numbers below refer to `spec/`.

## Grammar

```
Module    ::= Import* Decl*                                  -- no markup at a module's top level: the view is a component
Import    ::= "import" "pure"? "{" Name ("as" Name)?,* "}" "from" String ("fails" Classes)?
            | "import" "type" Names "from" String
            | "export" "type"? Names "from" String
Names     ::= "{" Name ("as" Name)? ("," Name ("as" Name)?)* ","? "}"
Decl      ::= "export"? Decl' | "export" "default" "component" …
Decl'     ::= "source" Name Type? ("key" Name)? (":=" | "=") Expr      -- `:=` seed; `=` a question (ST-5)
            | Name Type? ("key" Name)? "=" Expr                       -- an equation; `const x = e` is the same
            | "type" Name "=" …  |  "interface" Name { … }
            | "effect" "(" Expr,* ")" Block
            | "fn" Name TypeParameters? "(" Params ")" Type? ("=>" Expr | "{" (Decl | Step)* "return"? Expr "}")
            | "action" Name "(" Params ")" Block
            | "component" Name "(" Name Type? ")" "{" Decl* Markup* "}"
            | "error" Name ("(" Params ")")? ("=>" Expr)?
            | "context" Name (":" Type)? ("=" Expr)?  |  "provide" Name "=" Expr
Step      ::= ("let" | "const") Name "=" Expr | "if" "(" Expr ")" "{" Step* "}" ("else" …)? | "return" Expr   -- a computation's
Control   ::= "if" Expr "{" … "}" ("else" ("{" … "}" | "if" …))?    -- `else if` chains, in markup too
            | "for" Name "in" Expr "{" … "}"
            | "loading" ("on" "(" Expr ")")? "fallback" "{" … "}" "{" … "}"
            | "errored" "fallback" ("(" Name (":" Classes)? ")")? "{" … "}" "{" … "}"
Stmt      ::= Target ":=" Expr | "guess" Target ":=" Expr | "refresh" Name | "affects" Name
            | ("let" | "const") Name "=" Expr | "await" Expr | ("let" | "const") Name "=" "await" Expr
            | Name "=" Expr                                           -- a `let` of the same body
            | "for" "(" "const" Name "of" Expr ")" Block
            | "if" "(" Expr ")" … ("else" …)? | "try" … "catch" … "finally" … | "throw" Expr | "return" Expr? | Expr
Expr      ::= TypeScript's, without assignment, `this`, `function`, `new` on reactive values
            | "await" Expr | "await" "Promise.all" "(" … ")" | "pending?" Expr | "latest" Expr | "peek" "(" Expr ")" | "use" Name
            | "await" Expr "catch" ("(" Name (":" Classes)? ")")? "=>" Expr   -- only after an await (CATCH_NOT_ON_AWAIT)
            | "throw" Expr
```

## Built-in values

- `String(x)` and `Number(x)` take a primitive. `Boolean(x)` tests any value. `str(record)` shows JSON.
- `Number.isInteger`, `Number.isSafeInteger`, `Number.isFinite` and `Number.isNaN` test without converting.
- `Math.abs`, `ceil`, `floor`, `round`, `sign`, `trunc`, `min` and `max` take numbers. `Math.min(...xs)`
  and `Math.max(...xs)` accept spreads. Constants include `Math.PI`, `Math.E`, `Infinity` and `NaN`.
- `Array.isArray(x)` tests for a list. `Array` has no other member.
- Regular expressions are JavaScript's. One with the flag `g` or `y` is written where it is used (`REGEX_STATE`).
- `x == null` covers `null` and `undefined`, not `0` or `""` (E-6a). `===` tells the two apart.
- A local binding of the same name wins. Import other host operations from JavaScript.

## Helpers

- `fn double(n: number) => n * 2` computes a value. A [block](language.md#calculations) names its steps with `const`,
  chooses with `if (…) { return … }` and answers with `return`. Return several results with `{ fee, total: n - fee }`.
- Bind a factory once, as in `cart = createCart()`. State, effects, `ref` parameters, nested setup and
  publishing a local equation by name require an instance. See [reusable state](language.md#reusable-state).

## Callback effects

- An action or an io function is a value: choose it, keep it, hand it on. It is refused where it is called in an
  equation, a view or a prop's value, through any `fn` that calls it (R-io-2, R-io-3).
- A helper that calls a parameter inherits the callback's effect at each call. A returned function carries
  its own requirements until called. A promise-returning callback needs an await on its forwarded result
  and cannot serve as a synchronous collection callback (R-io-5, MO-3a).
- Only the result of an exclusively invoked callback is stored. A retained closure must fit its owner's lifetime (O-3).

## Writes and instants

- A write `x := v` happens in imperative code only (handlers, actions, effect apply blocks), in the block that
  declares `x` or one nested in it. Others get an action to call (W-5, O-4).
- All the writes of one run (one handler call, one apply block) are one **instant**. Nothing sees `v` until the run
  ends, the run itself included: after `x := v`, `x` still reads the old value (W-3, W-4, H-10).
- An instant is held while anything downstream of it is loading, with or without an `await` (H-2): in
  `open := false; page := 2`, the menu closes when page 2 lands. To land a write on its own, `onFlush` (EF-8).
- An `effect (a, b) { … }` runs after an instant in which `a` or `b` changed, once, with `$0`, `$1` the values; its
  writes are a new instant; `return () => …` is its cleanup (EF-2, EF-3, EF-5). It may not write what it reads (C-3),
  in its body, its cleanup or an `onSettled`/`onFlush` it registers, nor write a source declared beside it from
  reactive values: that is an equation (C-3a, `EFFECT_RELAY_TEAR`). A loop that escapes the check is slowed at run
  time once effects and flush callbacks have run 1,000 times without the browser getting a turn for over a second
  (each later run waits for a task, so the page stays responsive and a finite burst finishes), and stopped
  (`REACTIVE_FEEDBACK`) when it keeps restarting itself through those turns for another second.
- A call declared `cleanup () => void` that an effect's apply makes, directly or in a callback that runs during the
  call it is given to (`forEach`, `map`, a helper), is released before the effect's next run and when the component
  goes. In setup it belongs to the instance. In an action, an async handler, `onFlush`, `onSettled`, or a listener the
  apply hands on to be called later (even one another effect makes run at once, as `focus()` runs a focus listener),
  keep the release yourself (EF-5a, `DISPOSER_DROPPED`). `stop :=
  start()` is refused (`RELEASE_AS_UPDATER`): `let r = start(); stop := () => r`.

## Actions

- An `action`'s body is **one change** across its awaits: every write in it, and every plain write of the handler that
  launched it, is held until the body returns (AC-1). A handler that guesses, declares `affects`, or writes and awaits
  is an action too (AC-1b).
- An action with no `await` (`select(id) { selected := id }`) is an ordinary instant.
- A call passes one argument per parameter (AC-1f, `ARGUMENT_COUNT`).
- A handler launches an action and goes on without waiting for it. An action that awaits another action waits for
  it; that await can't fail, since every action catches its own failures (AC-1, R-f-6).
- `await` is a statement: `await f(x)` or `let r = await f(x)`, optionally `… catch (e) => alt` (AC-1). Several at once:
  `let [a, b] = await Promise.all([f(x), g(y)])` (R-io-5b).
- A failure inside the body must be caught there: `try { … } catch (e) { … }` (R-f-6, AC-7). The catch runs inside the
  same change: its writes land with the body's end. A rejected body commits its plain writes and reverts its guesses
  (AC-1, DV-2).
- `guess x := e`: a guess on a source or an equation, shown now, kept until the action's change commits or `x`'s own
  answer differs (AC-3, H-11); on a `:=` source the truth is its plain writes, which land with that change. Guesses on one source hold together.
- `refresh x`: asks `x` again, quietly (no `pending?`; the old value stays up until the new one lands). Inside an
  action, the answer lands with what the action wrote (AC-4).
- `refresh fetchIssue`, a function that answers later: asks again every answer on the page that called it, in any file
  (AC-4a). Use it when the answers are not in the module that saves.
- `affects x` makes `pending? x` true until this change commits (AC-5). Probe the source the action updates.
- A plain write before the `await` of a declared action, or beside an inline `action` or a prop that awaits, shows only
  when the work ends: advice, `WRITE_BEFORE_AWAIT` (AC-1c). `onFlush` shows it now and keeps it, `guess` shows it now and takes it back.
- A parameter or `let` read after an `await`, or by a later closure, is still the value taken: plain data is copied,
  an object with functions or getters, a class instance, a `Map` or a `Date` stays live (SC-2d). Compare it by id, never
  as an object (`KEPT_IDENTITY`).
- A component's run may not read its props' data after its own `await`: take it before (`let id = props.note.id`), or
  say `peek(props.…)` (SC-2e, `PROP_AFTER_AWAIT`). Calling a callback prop afterwards is fine. Event controls such as
  `preventDefault()` come before the first `await` (SC-4a, `EXPIRED_EVENT_FIELD`).
- Work keeps going when its view closes: an action or async handler runs to its end, `catch` and `finally` included,
  even an `await` inside `finally`. Only what it set up for the view is gone.
- Actions started after the same commit are one change, in whatever component: one handler that starts two, two apply
  blocks, two mounts. None of their plain writes shows until the last one ends. A later click is not held by them
  (AC-1, DV-35). Start each in an `onFlush` to give it an instant of its own. Two that one run starts get advice,
  `STARTED_TOGETHER` (AC-1n).
- A `try` whose JS call nobody awaits catches nothing (`CATCH_WITHOUT_AWAIT`, AC-7), and a guess needs a `refresh` of
  what it guessed (`GUESS_WITHOUT_REFRESH`, AC-3). The `refresh` goes after the `await` (`REFRESH_TOO_EARLY`, AC-4). All
  three are advice.
- `updates(fetchTasks)` on a command in a `.d.rx` says what it changes. An action that calls the command and never asks
  again gets advice, `STALE_AFTER_UPDATE` (AC-4b), in any file. So does `<Save save={moveTask} />`, where neither `Save`
  nor what it is given asks.
- An action's error: `err := ""` at the start and `err := e.message` in the catch. Add `guess err := ""` to hide the old
  one at once. Clearing after the `await` can wipe a later run's error (guide/async.md §3).
- `onFlush(() => { … })`: runs right after this run's instant, even while the action holds it. Use it for a write
  that must land now, such as clearing an input (EF-8). Each callback gets its own instant,
  in registration order. `onSettled(() => { … })` runs when the change
  commits (EF-7).
- Reading in a handler gives the committed value (what the screen shows). A handler that reads an equation that may
  have no value yet (first load) or may have failed must handle that: a `try`, a first value on the equation
  (`await e -> v`), the element inside that value's `loading` and `errored` regions, or `disabled={…}` reading it
  (R-8). For a failure, the region or the `disabled` must read the value itself: `pending? x` takes no failure.

## Holds (what the screen shows while work is out)

- The screen is always one consistent frame. A change whose readers are still waiting is **held**: nothing of it
  shows until all of it can (H-1, H-2).
- A `loading` region shows its fallback instead of holding while it is **armed**: before it first showed content,
  and again each time its `on(x)` value changes. Otherwise a change below it holds (H-5). Put a read that waits on
  `x` inside the `loading on(x)` region; a read of it outside holds the change (CN-3e).
- `pending? x` includes time waiting for the change to commit. `latest x` reads ahead (R-9).
  Use `pending? latest x` with `latest x` to show [answers as they arrive](async.md#showing-answers-as-they-arrive)
  while a plain read waits for a group of answers. An explicit `affects x` lasts until commit.
- Only the probe reads ahead. Beside it, a plain read of the same `x` shows what is on screen, and a plain read of
  another held value waits for its change, probe or not (R-11). `loading on(latest x)` shows its fallback at once;
  `loading on(x)` shows it with `x`'s change (H-6).
- `await e -> v` gives `v` until the first answer, so there is no first-load wait (R-7).

## Failures

- A rejected `await` is an error value: it flows through every equation and prop that reads it (R-6).
- Every reader of a value that can fail needs an `errored` region above it (UNHANDLED_FAILURE, R-f-5).
  `errored fallback(e: NotFound) { … }` takes only that class (R-f-4).
- `catch` follows an `await` only: `await f(x) catch (e) => alt` makes a matching rejection the answer
  (CATCH_NOT_ON_AWAIT, R-f-4). A handler or action that reads a value which can fail uses `try`/`catch`.
- An error stays on screen until a new answer replaces it: `refresh x` (quiet) retries; changing an input asks a new
  question (H-12, D-41).
- A value borrowed from another section (a list passed into a detail) carries that section's failures: put its
  readers in an `errored` region of their own, or the other section's error shows in this one.
- A handler reads what its region shows, and passes it on as plain values.
- `throw NotFound(id)` in an equation's arm is a failure value: `found(it, id) => it == null ? throw NotFound(id) : it`.

## Collections

- `rows key id = …` or `source xs key id = …` keeps rows' identity by `id` (ST-4); `for r in rows` gives each row
  its own region. Write one row with `xs[i].field := v` or a functional write (W-6).
- `<Page key={id} />`: the component starts over when `id` changes (RG-2e). `key` is not given to it
  (`KEY_IS_IDENTITY` if it has a prop of that name), and it is a string or a number, not a record (`KEY_NOT_SCALAR`). On
  an element it is an ordinary attribute.
- `source xs = f(server)` is a client-owned layer over server data: written locally, reset when the server answer
  changes (ST-5). A write on server data guesses on the answers the screen reads (`async.md`, "Guesses go on the answer").
