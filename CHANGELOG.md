# Changelog

## Unreleased

**Server functions in an app, 2026-12-23**

- **A `server` module was in the page's files.** `import server { readThread } from "./db.js"` in a module the page imports
  put `db.js` in the client bundle, though only server functions called it. It is no longer there. Rebuild an app that
  uses `import server` or `export server`, and change any secret written in such a module.
- So was one that nothing used yet, or of which one name was unused.
- A `server fn` can use a function, an error class and a server function of another `.rx` file, through a barrel too. The
  checker accepted it and the build stopped at `unbound`. So did a function that reads a source, in the same file as any
  `server fn`.
- A `server fn` can use a constant, `LIMIT = 50`, of its file or another. It was `SERVER_CAPTURE`.
- A `server fn` that calls another file's function that reads a source is `SERVER_CAPTURE`, as in one file.
- `import server { … }` of an `.rx` module is refused: it is on the page all the same.
- New advice `SERVER_IMPORT`: only server functions use an import, and it is not marked `server`, so its module is on the
  page. `import server { … }` is accepted for a function whose declaration is for both sides.
- A `server fn` answers a request where no page is rendered on the server, as with `solid({ serverFunctions: true })`: each
  call was a 500, since only a page's render set up what it runs in. After a render it ran in that page's app, another
  visitor's. Each request has its own now.
- A build that does not split server functions (`solid()` without `serverFunctions: true`) put their bodies in the page. It
  fails now, and names the option.
- An error class a server module's `.d.rx` declares reaches the page with its fields and is caught by its class. It was
  "Internal Server Error". What an undeclared failure was is printed on the server.
- A `server fn` that answers nothing is no longer `WIRE_VALUE` in `rx-tsc`, and that error is now at the function.
- `e.by` of `export error Closed(by: string)` in a `.d.rx` has its type.
- `rx-tsc` prints all advice, as warnings. It printed two codes of it.
- [Server functions](guide/server.md) in the guide, and [examples/inbox](examples/inbox), an app made with them.

**One change across files, 2026-12-23**

- Reading after a write in the same change gives the old value, and was refused only inside one component. It is
  `STALE_OWN_READ` wherever the names come from: `add("a"); save()` of a store module, `c.set(c.k + 1); c.set(c.k + 1)` of a
  hook, a record, a context, and props: `<Twice n={n} set={set} />` where `Twice` calls `props.set` and then reads
  `props.n`. The message is at the application and names the component.
- What is computed from the source counts: `items := […]; sent := total` where `total = items.length`, and a `fn`.
- `LOST_UPDATE` follows the same paths: `props.set(props.n + 1)` where an action holds `n`, `set(total + 1)`, and
  `add({ id: nextId }); bump()` where two clicks would give one id.
- An action that counts after its `await` is followed through records, hooks, contexts, props and closures. `<Save
  add={add} />`, where `Save` guesses and then awaits `props.add`, loses a click if `add` ends with `n := n + 1`. The
  error is at that write.
- An action that cannot fail needs no `try`, however it is reached: `await cart.add(id)` of a hook, a record or a context,
  and `await props.save(id)`. It was `UNCAUGHT_ACTION_FAILURE` for all but the action's own name. An application that
  gives such a prop a function that can fail is refused there.
- `DRAFT_IDENTITY` (advice) reaches an editor in another file or package, and one inside the component applied: `<Page
  id={selected} />` where `Page` hands `props.id` to it. It also covers a draft that starts empty, and a form made once
  from a prop. The signature word is `drafts`.
- New advice `REFRESH_TOO_EARLY`: `add(x); refresh list`, where nobody waits for `add`, and `refresh list; await add(x)`
  get the old answer. `add` may be an import, a server function, or an action of a hook or another file.
- `refresh fetchPerson` takes the function: every answer on the page that called it is asked again, in any component,
  file or package. The module that saves no longer has to know who shows what it changed. It works for a function
  imported `pure`, an RX `fn` and a `server fn`; a command, or a function that answers at once, is
  `INVALID_REFRESH_TARGET`.
- A `.d.rx` can say what a command changes: `export fn rename(id: string): Promise<void> updates(person, people)`. An action
  or handler that calls it, in any file or package, and never asks those again gets advice, `STALE_AFTER_UPDATE`.
  It passes through RX functions and `server fn`s: their signatures say what they ask (`asks`) and change (`updates`).
- It passes through props too. `<Save save={rename} />` gets the advice where neither `Save` nor another prop it calls asks
  again, and so does a component that calls `rename` and then `props.onDone()`, where `onDone` does not. A component's
  signature says what its runs call, change and ask (`runs`). A closure given to a component that asks after it no longer
  gets the advice, and a run that calls an action of its file which asks nothing now does.
- An action of another file, of a hook or of a record is followed too: its signature says what it asks again (`again`, in
  `state`). A run that calls the command and then such an action, which asks nothing, gets the advice. It was left alone.
- In the reference interpreter, what an action writes beside a `refresh` now waits for the answer, as in Solid.
- A signature says it: `state`, `changes` and `gives`. Version 16 covers them. The word `counts` of an action is in `state`.
- `ref/shapes.ts` writes one program in sixteen shapes and asks the same verdict of each. `npm run overlaps -- --shapes`
  does so for actions that overlap, in nine.

**Component props, 2026-12-22**

- A prop typed `Component` takes a component, and `<props.icon />`, or `<Icon />` for `{ icon: Icon = Star }`, applies it.
  Each component given is checked where the receiver applies it, also across modules. `Icon = on ? A : B` is a component
  too. Before, `<props.icon />` was built as an HTML element of that name, and said nothing.
- `Component` is a known type in `.rx`. A prop typed `Component` no longer takes a named view, `{view icon () { … }}`:
  type that one as a function, `icon: () => View`.
- A route table may choose: `component: beta ? NewHome : Home`, or a whole route or list by `? :`. Both sides are checked.

**Actions that call actions, 2026-12-22**

- What an awaited action writes is its caller's change until the caller ends. `n := n + 1` at the end of an action that
  another one awaits, or that starts in a larger change (`guess busy := true; save()`, `save(); other()`), could count one
  for two quick clicks, and said nothing. It is `LOST_UPDATE`, across modules too. `v => v + 1` counts both.
- `await save(); n := n + 1` is accepted when `save` writes and guesses nothing. It was refused.
- A signature says it: `joins` for actions that await, `strays`, and what each `counts`. Version 16 covers it.

**What writing an app from the guide showed, 2026-12-22** (`examples/desk`)

- Two overlapping runs of an action that guesses or writes before its `await` land together, so `n := n + 1` after the
  `await` counted one for both, and said nothing. It is `LOST_UPDATE`, also for an imported action that counts
  (`notify(…)` giving two notices one id), and when the guess or the early write is made by an action it calls, imported or
  not. A library's signature says so, so its version is 16: rebuild packages.
- An app's own `./api` module is imported. The compiled app looked for an injected one and threw at start.
- `rx-tsc` and the editor report a first load with no `loading` above it in a client-only app, as the build does; the
  message names the reader. `"reactivescript": { "client": false }` in `package.json` turns it off.
- `x := await f()` may be written without a `let`.
- The guide and `examples/ai2` lost error messages: a clear after the `await` wiped a later save's error, and one in an
  `onFlush` wiped an error thrown before the first `await`. The clear is now `err := ""` at the start, with
  `guess err := ""` to hide the old message at once. `WRITE_BEFORE_AWAIT` suggests that guess beside the write.
- `text := t => t === "" ? sent : t` is accepted: it puts a value back only where nothing changed.
- `Array.isArray` is built in and narrows.
- A guess after a guard (`if (row == null) return`) keeps its source's type; it was TS2345.
- A declaration that does not parse is reported once, not again at every use of its name. The message for `as` shows how
  to turn text into one of a list of values.

**Five fixes from upstream, 2026-12-22**

- Two questions asked together and awaited in turn (`let a = ask("A"); let b = ask("B"); await a …; await b catch …`) no
  longer raise a page-wide unhandled rejection when B fails first. A question the body never awaits is reported if it
  fails (AC-1o). `let p = save()` of an action that `rejects(…)` may wait behind an `await` that cannot fail; it was
  `REJECTION_DROPPED`. Compiled code calls a new helper, so the runtime's number is 6: rebuild packages.
- `GUESS_WHILE_LOADING` also covers a guess built from a value that has no first answer yet, which threw, and follows
  callback props (`props.onAdd(t)`, `onClick={props.onAdd}`).
- `HELD_TRANSIENT_READ`: a view that reads a `busy` an action sets and puts back before it ends never sees it change.
  Write `guess busy := true`.
- `WRITE_BEFORE_AWAIT` is no longer given for a source every view reads with `latest`.
- `refresh x` of an equation that awaits nothing itself is `INVALID_REFRESH_TARGET`: it gave the same value again.

**A callback that is io only by a draft, 2026-12-22**

- `useQuery({ queryFn: () => fetchMe() })`, where only `fetchMe`'s generated draft leaves it io, is refused with the draft's
  name and the question to decide, and is `DRAFT_UNDECIDED` advice under `"drafts": "advice"`. It was a plain
  `IO_IN_REACTIVE` that named neither, and that the policy did not reach.

**A source written in a `forEach`, 2026-12-22**

- `rows.forEach(r => { total := total + r.n })` is `STALE_OWN_READ`: every turn reads the committed `total`, so only the
  last row counted. The same loop written with `for (const r of rows)` was refused already. Write
  `total := t => t + r.n`, or `total := rows.reduce((sum, r) => sum + r.n, total)`. The closures of `map`, `filter`, `reduce` and the other list
  methods are read the same way: `k := 1; rows.filter(r => r.id > k)` compares with the old `k`.
- `() => call(save)`, where `fn call(f) => f()`, is accepted wherever `() => save()` is. It was `ASYNC_CALLBACK`, whose
  advice, to await the call, does not fit a closure that answers it.

**Two mistakes that said nothing are advice, 2026-12-22**

- `try { save(x); note := "saved" } catch (e) { … }` with no `await` is `CATCH_WITHOUT_AWAIT`: the `catch` never sees a
  refusal.
- A `guess` of a server's answer with no `refresh` is `GUESS_WITHOUT_REFRESH`: the page goes back to the old answer though
  the server took the change. It speaks only where nothing else can ask again.

**React habits name their `.rx` form, 2026-12-22**

- `{xs.map(x => <li>…</li>)}`, `{open && <p>…</p>}` and `{c ? <a/> : <b/>}` are `JS_MARKUP`, and the message writes the
  form to use: `{for x in xs { … }}`, `{if open { … }}`. They said only "expression near". `component: <Home />` names
  `component: Home`.
- `new Set(…)`, `new Map()` and any `new C(…)` are `JS_NEW`; the message advised binding `Set(…)`, which fails too.
- `source rows key id: Row[] := []` says that the type goes before the key.

**Handlers a removed field fires, and first paints, 2026-12-22**

- A handler of `onBlur`, `onFocusOut`, or `onChange` on a text field that reads a value that can fail is
  `UNGUARDED_SNAPSHOT` even inside an `errored` region. When the value fails, the browser takes the focused field away and
  fires those, and the handler threw. Read it inside `try { … } catch (e) { … }`. `onChange` of a `<select>`, a checkbox
  or a radio counts as a click, for actions too.
- A question written or guessed by path (`rows[0].done := true`) shows its first paint: `source rows = await f() -> []`
  showed nothing until the answer came. Its answer may be of any shape: a list without a key failed with "map is not a
  function", and `null` read as `{}`.

**An edit form that takes its id before its `try`, 2026-12-22**

- `action save() { const id = props.task.id; try { await saveTask(id, draft) } catch (e) { … } }` is accepted when only
  clicks, keys, typing or a submit start the action and something that always shows around the form reads the task, such as
  `key={task.id}` where the form is applied. It was `UNCAUGHT_ACTION_FAILURE`, though a task that fails takes the form
  away. The same holds of a value read beside the button that shows it. It is still refused after an `await`, when
  nothing shows the value, and when a timer, an effect, a prop, another action or `onBlur`/`onChange` may start the action: Chromium fires
  those as it removes a focused field.
- A form in its own file is covered too: a signature says `clicked` of such a prop. One built before is refused as it was.

**A local assigned inside a `try`, 2026-12-22**

- `let id = 0; try { id = task.id } catch (e) { … }` is accepted. It was `UNCAUGHT_ACTION_FAILURE`: what a local is given
  later was checked at its `let`, outside the `try` that catches it. Given outside a `try`, it is still refused.

**Functions in sources, values that waited, several asks, 2026-12-21**

- A command kept in a source is refused where a view or an equation calls that source (`IO_IN_REACTIVE`,
  `ACTION_CALLED_IN_OWNED_SCOPE`). It ran on every render. The refusal stands where the function is given: the first
  value, a write, or the argument of an action that stores it, by name, through wrappers, records, lists and props, and
  from other modules and installed packages. A function that only computes passes, and so does a command that only
  handlers call.
- `STALE_WRITE_BACK` follows a value through a `let` that is assigned again and through a loop's item. Both lost what
  arrived during the `await`. A `let` read again after the `await` is no longer refused.
- `STALE_WRITE_BACK` also finds an old value that a `catch` or a `finally` writes back, one that comes round a loop, one
  whose name a block took over, one put in a list with `push`, `unshift`, `splice` or `forEach`, and one that a list
  method, a local closure or a functional write puts back whole (`xs => xs.map(x => x.id === r.id ? { ...r, … } : x)`).
  Programs that did this passed and lost what arrived in the meantime. Adding to the present value, finding a row by its
  id and writing the server's answer stay accepted.
- A command is also refused when a helper hands it to the action that stores it (`each(tick, put)`), and when a JS
  function wraps it (`debounce(tick)`) and a view calls the answer. Pure callbacks pass.
- `await settled(…)` that is refused now says why: every item of the list must be a call, and so must the callback.
- An old value written back in a `catch` is also found when what fails comes after an inner `finally`, or after an inner
  `catch` of one class.
- About 13 loops one inside another in one body are refused (`ANALYSIS_TOO_DEEP`). The checker did not end on them.
- **The checker no longer grows without bound on writes inside loops or after many `if`s.** It listed each path written
  again at every `if` and every turn of a loop, twice as many each time: three loops that write and wait took gigabytes.
  A local moved along one of several fields (`cur = c ? cur.a : cur.b`) no longer takes seconds either.
- `STALE_WRITE_BACK` finds an old value read through an equation or a `fn` of the module (`for (const r of open)`), one
  chosen with `??`, `||` or `&&` in a function applied at the write, and one that leaves a `try` past its `finally` or
  past a `catch` of one class. A `catch` also counts a loop or a list spread over nothing as a place that can fail, as
  it did before 21 December.
- `await Promise.all(…)` takes asks that declare `rejects(…)`. It was `REJECTION_DROPPED` although a `catch` or an
  `errored` region handled every failure. A promise that nothing waits for is still refused.
- The guides say what they left out: refresh every answer you guessed on, actions started together end together,
  `Promise.all` asks every item again, and only a declared error keeps its message after server rendering.
- New advice, `STARTED_TOGETHER`: one run starts two actions that await, or one of them on each turn of a loop. They are
  one change, so the first answer shows when the last request has ended. It is given too when one of them shows
  nothing itself, and when they guess on rows of their own. The message gives both ways apart, an equation for each
  read or each start in its own `onFlush`, and how to say that they belong together. The guide's sentences that said otherwise are corrected.
- A declared type no longer hides a function. TypeScript lets an `any`, or a record with an extra field, into a source, a
  parameter or an answer declared as data. A closure kept that way past its component is `REGION_ESCAPE`, and a command
  called that way while something is computed is `IO_IN_REACTIVE`, with or without an `any` in the program.
- The same holds for a prop or a context that a component gives to a helper (`out = ids(props.rows)`), in this module, an
  imported one or a package, and for a function that a component passes to a function prop it calls while rendering.
- A command that a JavaScript function gives back is followed by one rule: the answer holds what was given, as far as the
  declared types say. Answers typed `T`, `any`, `unknown`, `object`, `Function` or a wider record, what a callback
  answers, and methods taken with `bind` are read, also in another module or a package. Pure callbacks pass as before.
  What a JavaScript function keeps without its declaration showing it stays outside the guarantees.
- `[row].map(same)` with a function named there keeps the closures of the list, so one that outlives its component is
  `REGION_ESCAPE`.
- A `fn` whose declared answer is a function type (`fn f(): (x: number) => number => …`) was misread and answered the
  wrong function. It is read as written.
- `all.map(f => f)` on a named list of closures holds the closures. Three programs that search a source of rows with a
  function field are no longer refused.
- Rebuild native libraries: signatures are at version **15**. An installed package at version 14 or before gives
  `STALE_PACKAGE`; a printed signature copied beside your own files gives the same message as `PARSE`.

**Simpler application code, 2026-12-21**

- Computations and handlers share one way to write steps. A `fn`, and a closure given to `map` or `reduce`, takes
  `const`, `if (…) { return … }` and `return`. `const x = e` in a component or at the top level is the equation `x = e`.
  In a handler or an action, a `let` takes a new value with `=`. Regular expressions, arrow return types and multi-line
  unions read as in TypeScript, and `<style>{`…`}</style>` reads as the CSS it holds.
- An action or an io function is a value: choose one, keep it in a record, or pick it in a `fn`. A `fn` that calls io is
  io, and it is refused where an equation or a view calls it. `IO_IN_FN` remains for the setup of a `fn` that has state.
- `await Promise.all([ask(a), ask(b)])` and `await Promise.all(xs.map(x => ask(x)))` ask several questions and wait once,
  in an equation or an action. The browser does not ask again after server rendering. A JS function declared to take a
  list of promises, such as `settled(asks: Promise<T>[])`, is given one the same way.
- `x == null` and `x != null` cover `null` and `undefined` and nothing else. `{if x != null { … }}` narrows as
  `{if x { … }}` does, so a read of `x` after an `await` is refused there too. This refuses some programs that passed.
- Fewer false refusals: a handler may read a source seeded from an answer that its region shows, a prop that its own
  component shows, and what a helper that catches its own failure answers. A `catch` no longer counts the writes that end
  its `try`.
- A `.d.rx` beside a local module can import types from another one and declare a `const`.
- [Write an app](guide/app.md) is now the one page to read first. It teaches a form for each kind of save: `affects` with
  `pending?`, `guess` with `refresh`, or `createEdits`. The other pages are for looking things up.
- Rebuild native libraries: the runtime ABI is **5**.

**Checks on nested data, and clearer refusals, 2026-12-21**

- A list method called on a value declared as data is the built-in. The checker no longer
  carries it as a call of something unknown, so nested list functions check in
  milliseconds instead of ending in `ANALYSIS_TOO_DEEP`, and a pure function over data
  is no longer refused as IO in another `.rx` module. A caller that gives an `any`
  whose `map` calls io is still refused, across modules and packages. The same holds
  for lists whose rows may hold a function and for `<T extends Row>(rows: T[])`.
- `rows.find(r => r.id == chosen)` holds a row, and nothing of `chosen`: a field of it can be
  given to a prop that keeps it. A list of closures is refused where it outlives what they
  read, however the list was made: `rows.map(r => run)`, `[run].find(…)`, `[run].concat(…)`.
- Rebuild native libraries: signatures are at version **13**, and version 12 gives
  `STALE_PACKAGE`.
- An expression in `<style>` is refused by `check` (`STYLE_EXPRESSION`), as the build always
  refused it.
- `IO_IN_FN`, `ASYNC_CALLBACK`, `UNCAUGHT_ACTION_FAILURE` and four parse errors say what to
  write instead. The guides show how to choose between two writes with an action.

**Compiler, editor and package checks, 2026-12-20**

- The checker shares value and call summaries while their inputs hold. It confirms
  near-limit analyses with the original pass order. The editor indexes package
  exports once per response and notices a type change behind a same-named value.
- Type-only forwarding cycles terminate, and non-ASCII whitespace in JavaScript
  declarations no longer trips the parser. Drafting batches lookups and validates
  declarations in memory. Each import gets a fresh type snapshot. The editor tracks
  files and failed lookups across the whole graph.
- [Compiler measurements](eval/results/app-work-2026-12-19/boundaries/performance.md)
  cover whole commands, warm edits, package builds and memory, separately from
  [application authoring times](eval/results/app-work-2026-12-19/README.md).

**Application calculations and module boundaries, 2026-12-19**

- A synchronous `fn` can name intermediate results with `=` and return a calculation or
  several fields. This works in markup, in handlers and across imports. A helper that
  publishes an equation by name, captures live locals or sets up state keeps its
  instance. Check any JavaScript callers that relied on a live accessor for a
  calculation. See [calculations](guide/language.md#calculations).
- Multiline operator and method chains, `catch => value`, scalar conversions, numeric
  predicates and a small set of deterministic `Math` operations cover common app code.
  The editor offers safe fixes for ES2022 sorting and simple held updates.
- [Write an app](guide/app.md) covers typed SDKs, subscriptions, concurrent requests and
  retries. A named pending probe can show a completed lookup while a dependent read
  is in progress. Async writes still commit together. Drafts keep host promises and
  unverified trust visible. Hover identifies the declaration behind an imported alias.
  Both library builders point TypeScript errors in helpers back to the RX source.
  Type changes behind re-exporting packages refresh generated declarations and expire
  the affected overlay verification records, even without a version change.
- Error classes, effect inputs, list ownership, mutations and cleanup checks follow
  the original bindings across modules and packages. Reinstalling dependencies
  that change which identities coincide can require rebuilding a dependent.
- Recursive source summaries now follow function results and preserve
  callback order within each writer. The checker follows implicit effect
  cleanups and closures copied out of inner sources. Rebuild v11 libraries
  and their re-exports to recover missing effects.
- Upgrade the compiler and runtime together and rebuild native libraries, dependencies
  first. The generated signature is **version 12** and the runtime ABI is **4**.
  [Application measurements](eval/results/app-work-2026-12-19/README.md) separate
  fresh author sessions from rechecking existing programs.

**Keyed rows and generated declarations, 2026-12-19**

- Functional writes returning fresh records keep each surviving key's row state, including through
  optimistic updates and rollback. The checker flags stateful rows over unkeyed record lists that
  can replace their elements. Declare the stable field with `source rows key id := …`.
- `import pure` now takes precedence over a generated draft's default IO classification for that
  import. Other contract checks still apply. Strict checks continue to flag the unverified claim.

**One rule for callbacks given to callbacks, and types read by their grammar, on 2026-12-19 (signature version 10; eval/results/callback-simplify-2026-12-19)**

- **A function given to a callee not known here is taken to run there and then**, with everything calling it answers
  (spec/02 C-3). This replaces version 9's `passes` and `hands` facts, which missed a writer the forwarder got back and
  called: `hofAns(o, f) { o(f)() }` called with `(g) => g` and a writer, and the same through a `let`, `invoke(o(f))`,
  `o(f)[0]()`, `o(f).k()` or a rest parameter, were accepted. The checker is smaller, and one module, an import and an
  installed package now give the same verdict.
- **Refused now on purpose:** `hof(ignore, bump)` and `hofW(ignore)`, where the outer call knows that `ignore` does not
  call what it gets. Version 9 had accepted them. Make the inner call where it is written (`ignore(bump)`). No real
  module in the tree is affected.
- **A type is data only where its grammar says so.** Generic defaults that are functions, conditional types, records a
  function satisfies (`{ name: string }`, `{ length: number }`), inferred `any`, a type parameter defaulting to `any`
  and a closure's `any` parameter no longer count as data. rx-tsc is silent on each of them.
- **Types of relative TypeScript files are read** (`import type { Todo } from './api.ts'`), as are mapped, mutually
  recursive and cross-module data types, so an app whose types are in `.ts` is no longer refused. A refusal that comes
  from a type names the type, says what to write, and is reported at the effect.
- **Called closures, choices, answers and rest parameters** are followed for C-3 and O-4b: `let r = () => f(); r()`,
  an IIFE, `let g = c ? o : ignore; g(f)`, `(() => () => bump())()()`, `o(bump)()`, `register(t())`.
- **A factory's parts keep their instance.** `m = mk(); effect (m.c) { m.b() }` is the error; `effect (k.c) { m.b() }`
  with another `k = mk()` is not.
- **An exported `emit()` over a source of listeners builds.** `rxc build --lib` refused the `writes(["*"])` its own
  printer wrote.
- **Checking takes about a fifth less work** (instructions retired over 520 modules, ×0.78), from sharing values
  instead of copying them.
- **The parity scripts cannot hang.** Each call of the compiler has a limit; past it the input, the process state and a
  sample are saved and the run fails, without a retry.
- **Signatures are version 10.** Packages built at an older version are STALE_PACKAGE; rebuild them with
  `rxc build --lib`.

**Types from elsewhere, forwarding and handing on, on 2026-12-18 (signature version 9; eval/results/callback-followups-3-2026-12-18)**

- **A type name is resolved, not taken as data** (spec/02 C-3, spec/03 O-4b). `install(h: Handler)` with `Handler` an
  imported function type, record with a function, interface with a method, generic wrapper of one, or a type parameter
  without a data constraint now keeps `h`. This holds through source imports, installed packages, `.d.rx` declarations
  and any number of re-exports. Before, `h` was taken as data, so an effect calling what `install` stored was accepted
  (C-3) and a region's closure kept there escaped unseen (O-4b). An imported data type, a type parameter constrained to
  data, a builtin or a platform object (`HTMLElement`, `MouseEvent`) stays data. A qualified name (`ns.T`) or a name
  nothing resolves is not data.
- **A value of a type parameter is checked.** It is opaque, but TypeScript checks it where it is given: at a parameter
  declared as data it gives only its data. `packages/edits`' `run(op: O)` and its app stay precise. `holder<any>()`, a
  value of `any` and an untyped parameter keep every function.
- **A source declared as data that is written a function where it stands is read as written**: an updater answering
  one, a record holding one, a function given first. TypeScript refuses these too. The trusted boundary against rx-tsc
  is in the evidence README. The one step the checker trusts is a function given straight to a parameter declared as
  data, which is TypeScript's error TS2345.
- **Forwarding is read at the call** (C-3). In `hof(o, f) { o(f) }`, `f` counts as called only where what is given for
  `o` may call it. `hof(ignore, bump)` and `hof(keep, bump)` are accepted now, through `let`s and choices. A JS
  function, a parameter or an opaque value still counts.
- **A function handed to a parameter that the callable calls is followed.** With `hofW(o) { o(bump) }`, `hofW(invoke)`
  is the error and `hofW(ignore)` is not. The same holds at a field path, through forwarding actions, returned closures,
  list callbacks and closures it calls. Each of these was missed before, as were `let h = (f) => { f() }; h(bump)` and
  `o(() => r())` calling `r`.
- **A list method's callback reads each item as it is**, for `forEach`, `map`, `filter`, `find` and the like, over a
  list written here. `[{ k: show, j: bump }].forEach(r => { f := { k: r.k } })`, then `$1.k()`, is no longer refused.
  Storing `r.j` still is.
- **The new adversarial sets** have 331 rows, local and through a barrel:
  - the previous build got 167 wrong, accepting unsafe rows and refusing safe ones;
  - now none is wrong in either checker.
- **Real code:** no verdict changed in 4,923 modules. Paired CPU is about 6% more (176.2 s → 187.3 s).
- **Untyped modules cost less.** The C-3 fixpoints no longer clear their cache on every new fact. `todos.rx` with its
  sources' types taken out went from about 90 to 30 ms, and fully untyped from about 130 to 90 ms.
- **Signatures are version 9.** New rows say which exported types and declared parameters are data, and what a
  callable passes or hands to a parameter it calls: `views({"data":true})`, `data([…])`, `"checked"`, `passes(…)` and
  `hands(…)`. Packages built at version 8 are STALE_PACKAGE; rebuild them with `rxc build --lib`.

**Source-held callables, action answers and linear refusals on 2026-12-18 (signature version 8; eval/results/callback-followups-2-2026-12-18)**

- **A function held by a source is followed where it is called** (spec/02 C-3, spec/03 O-4b). `$1()`, `reach($1)`,
  `$1.k()`, `let g = $1; g()` and `($0 > 1 ? $1 : …)()` in `effect (count, f)`, when anything writes `f` a function
  that writes `count` (`f := { k: bump }`, an updater `f := () => bump`, `set(bump)` with `action set(h) { f := () => h
  }`, a named closure, `[bump].forEach(h => { f := () => h })`, an equation `g = f`, a first value `source f := bump`),
  were accepted by both checkers, locally and through packages; they are EFFECT_WRITES_OWN_SOURCE now. A source that
  holds a keeper (`g := { send: register }`) called with a nested region's closure is REGION_ESCAPE. A source is never
  taken to hold only its first value. A function given from elsewhere (an exported action's `any` parameter stored in
  the source) is opaque: an apply that calls it is refused for each source it reads that may change, with a message
  of its own ("calls a function the checker cannot follow").
- **What an action returns is followed into its caller's call** (spec/02 C-3). With `action pick(o) { return o.k }`,
  `pick({ k: bump })()`, `let c = pick({ k: bump }); c()`, `pickW(o)` answering `{ cb: o.k }`, an action answering
  another's answer, `either(o, flag)` with two `return`s, `invoke(pick({ k: bump }))` and `let c = await pick(o); c()`
  inside an action were accepted; they are refused now, and `keeper({ reg: register })(() => n)` is REGION_ESCAPE. A
  callback a fn or action answers calls only the part of its argument it names: `viaFn({ k: () => 0, j: bump })()`
  with `action viaFn(o) { return defer(o.k) }` is accepted (it was taken whole).
- **Declared types decide what may hold a function** (spec/02 C-3). A parameter given from elsewhere is opaque unless
  its declared type is data; a local `type` or `interface` is read through (`type H = () => void`, a record with a
  function field, a method), while a type parameter or an imported type is taken as data, as before. A source declared
  as data at the top of the module holds no function, and a call's argument for a parameter declared as data is not
  read: without these, `examples/todos.rx` took 0.28 s (0.01 s before), reading its sources through each other's
  callers 3,191 times. A module with no declared types still costs more: todos.rx with its types taken out, 0.13 s
  natively where it was 0.01 s.
- Of the 176 new adversarial rows (local and through a two-module barrel), the previous build accepted all 88 unsafe
  ones in both checkers and refused none of the 88 safe ones; now 0 wrong. Real code (4,923 modules under ports/,
  examples/, bench/, packages/): no verdict changes, and the same CPU time (97.1 s before, 96.8 s after, run in
  pairs). One kind of program is refused that was not, by the rule for a
  parameter of a closure bound to no name (all its call passes, at every path): storing a field taken from a list item
  that sits beside a writer (`[{ k: show, j: bump }].forEach(r => { f := { k: r.k } })`).
- **Signatures are version 8.** An action's `value({…})` carries what it answers and an exported source's what it may
  hold (`"opaque":true` where given from elsewhere). Packages built at version 7 are STALE_PACKAGE; rebuild with `rxc
  build --lib`.
- **Refusing far past the limits is linear** (spec/11 CP-9). A 10,000-fn chain was refused in 6.2 s natively and 12.4 s
  in the editor's WebAssembly; now about 0.3 s and 0.4 s. A 1,000-closure chain: 5.6 s and 16.4 s, now about 0.7 s and
  1.4 s. The causes were four quadratic passes (whether a `let` is used after it, whether a copy is used again, a cut
  module's confinement claims, line numbers counted from the start of the text). Both checkers now refuse a long chain
  at the same line (the crate's frame order was a hash map's).

**Returned closures, field-precise callbacks and depth limits on 2026-12-18 (signature version 7; eval/results/callback-followups-2026-12-18)**

- **A closure a callee returns is followed when it is called** (spec/02 C-3). With `fn defer(f) => () => f()`,
  `defer(bump)()`, `let d = defer(bump); d()`, `curry(bump)()()` with `fn curry(f) => () => () => f()`, `apply(() => defer(bump)())` and a returned cleanup
  `return defer(bump)` in an effect that reads what `bump` writes were accepted by both checkers, locally and through
  packages; they are EFFECT_WRITES_OWN_SOURCE now. `defer(bump)` not called, called from a handler or kept stays
  accepted, and a keeper reached through a returned closure (`keepVia(register, () => n)()`) is REGION_ESCAPE.
- **Callbacks are narrowed to the part of a parameter called** (spec/02 C-3, spec/03 O-4b). `invokes` and `relays`
  name a field path (`invokes([[0,["k"]]])`, `relays([[0,0,1,["send"]]])`; `"*"` for a computed key, `"()"` for what
  calling the part answers; at most 8 keys). `reach({ k: bump, j: () => 0 })` is refused and `reach({ k: () => 0, j:
  bump })` accepted, where both were refused; the same for a keeper beside a relay's receiver. Computed keys, choices,
  spreads and unreadable values widen the part, never narrow it. Parameters called through a record (`o.get()()`,
  `pick(o)()`, `let g = o.get(); g()`) and a parameter handed to another parameter were missed by both checkers
  before; the latter is now taken as called, conservatively (`hof(later, bump)` is refused even when `later` only
  keeps). Of the 208 new safety rows, the previous build got 102 wrong in each checker (68 unsafe accepted, 34 safe
  refused); now 0.
- **Signatures are version 7.** Packages built at version 6 are STALE_PACKAGE; rebuild with `rxc build --lib`.
- **Deep programs are refused, not crashed or hung** (spec/11 CP-9). `NESTING_TOO_DEEP`: text nested past 256 counted
  levels (5,000 parentheses, 1,000 nested closures or a sum of 5,000 terms overflowed the stack of `rxc`, the editor's
  WebAssembly or the reference). `ANALYSIS_TOO_DEEP`: an inference opened past 256 others (a chain of 129+ fns; a
  128-fn chain took 27 s, a 400-fn chain aborted); the remedy is moving part of the chain into a module of its own.
  A module importing a refused one is refused at the import, so the editor no longer shows it clean.
  The native check runs on a 256 MB stack thread and the WebAssembly build links a 64 MB stack (it trapped at a
  128-fn chain). Newly refused: a sum of more than 251 terms, more than 124 nested `if`s, records nested 128 deep
  through named equations (checked before, in 0.4 s), and any other shape past the limits.

**Callback analysis depth limits removed on 2026-12-18 (signature version 6; eval/results/callback-bounds-2026-12-18)**

- **A callback past the analysis' old limits is no longer taken as not called or not kept** (spec/02 C-3, spec/03
  O-4b). Both checkers accepted, locally and through packages: `apply(() => … apply(bump))` nested 9 deep in an effect
  that reads what `bump` writes; an fn or action whose parameter is called 9 closures deep; a chain of 5 named closures
  each handing its callback on; a callback held 5 levels down a record or list (`o.k0.k1.k2.k3.k4()`), and a keeper
  held there (`pack(o, () => n)`, a region's `n` read after it ends); 16 `let m = o.k` steps; 15 names for one closure;
  9 equations naming a prop; a chain of 65 actions. Closures are now entered once each (a work list), values are read
  at every depth (they were already bounded), alias chains end where a name repeats, and the `invokes` fixpoint runs
  until nothing grows, ordered callees first (a chain of 130 actions: 109 ms). Capture-free, ignoring, deferred,
  `handler`, same-region and unrelated-data controls stay accepted. A keeper deep in a value now has its own lifetime,
  not the shortest of the functions beside it.
- **An expression closure's `invokes` is in its value**, so an exported closure (`export apply = (f) => f()`), a
  selection of one (`pass(apply)(bump)`) and a closure in a record a fn answers (`mk().run(bump)`) carry it to
  importers. Signatures are **version 6**: packages built before are stale, rebuild them with `rxc build --lib`.
- Not changed: a callback called by a closure a callee *returns* (`defer(bump)()`) is still not followed, at any depth.

**Package audit fixes on 2026-12-17 (signature version 5; eval/results/package-fixes-2026-12-17)**

- **A callback handed to a keeper through a record or a list no longer outlives its region** (spec/03 O-4b).
  `pack({ send: register }, () => n)` with `action pack(o, read) { o.send(read) }`, `pair({ send: register, read: () =>
  n })` and `[register].forEach(f => { f(() => n) })` were accepted, locally and through packages, and a disposed
  region's `n` was read later. A relay now goes through a part of a parameter (`o.send`, `o.read`, aliases of them),
  a receiver holding functions in its fields or items counts what any of them keeps, and a list method hands its
  callback the list's items. REGION_ESCAPE in all layouts; capture-free, immediate and same-region controls stay valid.
- **A callback an imported action or fn calls is part of the caller's run** (spec/02 C-3). `invoke(bump)` in an
  effect that reads what `bump` writes was EFFECT_WRITES_OWN_SOURCE only when `invoke` was local. An action's or fn's
  signature now says which parameters it calls before its call ends (`invokes([0])`), through fields, aliases,
  closures, the callees it hands them to and list methods; `[bump].forEach(f => { f() })` is now refused locally too.
  A callback stored, ignored or handed to a host `handler` is not.
- **`invokes` is in the per-export contract rows**: a helper that starts calling its callback makes every package
  re-exporting it stale; an unused export's change does not. Signatures are **version 5**: packages built before are
  stale, rebuild them with `rxc build --lib`.

**Remaining fixes on 2026-12-17 (package contract rows 3, rebuild packages; runtime guard turns)**

- **A package built against a JavaScript package's declaration goes stale when that declaration changes** (spec/09
  MO-9). A library whose closure writes state because a JS package declares `later(f: handler () => void)` stayed valid
  when installed beside a version whose `.d.rx` dropped `handler`, typed the callback `any`, made `later` io or removed
  it. A contract now lists, per target, each installed JS declaration (shipped beside the JS, a shared `@rx-types`
  package, a generated draft) with a digest of the row of every name the package imports, closed over the declared
  names that row mentions. Comments, unused or new rows and changes to the JS alone still load; the JS stays trusted.
  Contracts carry `"rows": 3`; **packages built before are stale**: rebuild them with `rxc build --lib`.
- **When a function calls its callback is a contract row only where a caller's verdict reads it** (during the call, the
  callback's answer, `handler`); the later times give byte-identical dependents and the same verdicts, so they stay
  one row (eval/results/remaining-fixes-2026-12-17).
- **A burst no longer starves the page's timers when the browser has `scheduler.postTask`** (spec/02 C-3). The feedback
  guard looked for a browser turn with a user-blocking `postTask`, which jumps the queue, so it never paced a burst:
  a timer due 300 ms into 3,000 updates at 1 ms came ≈2.73 s late in Chromium (Firefox: behind a WebSocket's frames).
  A turn is now a timer and a message both having run: ≤1.4 s, and the burst ends in ≈1–1.7 s instead of 3 s. Clicks
  were never what waited: an unrelated click's handler runs within ≈3 ms (Chromium), ≈100 ms (Firefox), ≈50 ms
  (WebKit); the ≈2.8 s measured before was Playwright's own pre-click checks queued behind the burst.
- **composition.mjs runs in Firefox and WebKit too** (`RX_BROWSER`, `.github/workflows/browsers.yml`), with WebSocket
  bursts and in-page responsiveness checks. Playwright's WebKit is not Safari.
- **bench**: query-mutation and query-forward draft TanStack Query's declaration with `--run`, as their context rows
  were drafted (27 → 20 and 14 → 9 hand-written words). sequential-awaits still needs 3 hand-written `pure` words
  against a recorded 0: `ASYNC_WATERFALL` advises only `pure` imports, and drafts never write `pure`.
- **tree-sitter reads every `.rx` and `.d.rx` rxc reads** (1,123 source files, 12,370 generated): generic components,
  `rejects(…)` on actions, row lists, rx words as names, `import("x").T`, variance, type predicates, declaration rows
  `io`/`setup`/`uses(… unless …)`/`controls(…)`/content shapes, `<style>` with attributes. `rxc parse` says what a file
  reads as; `pnpm run parse:all` compares the two on every file on disk.

**Review fixes on 2026-12-17 (third pass; package contract rows 2, rebuild packages)**

- **A listener keeps what it starts, even when another effect makes it fire** (spec/02 EF-5a). A focus listener that
  locks scrolling, fired at once by an effect's `focus()`, had its release collected by that effect, so the next
  keystroke unlocked the page. What an apply hands on to be called later — a listener, a timer's callback — is no longer
  part of its run; calls the apply makes inline (`forEach`, `map`, helpers) still are. **Behaviour change**: a release
  that such a closure drops is now kept until the closure's own code releases it.
- **`REACTIVE_FEEDBACK` throttles before it stops** (spec/02 C-3). Effect applies, `onFlush` and `onSettled` runs are
  counted together; after 1,000 and a second without a browser task, each later run waits for a task of its own, so a
  finite burst finishes and the page answers — 3,000 worker or `MessageChannel` messages at 1 ms each, 1,500 cached
  `await`s, a 2,000-line WebSocket pane at 4x CPU throttle, also without `scheduler.postTask` (where the previous round
  still halted them). Work that keeps restarting itself through those tasks for another second fails with the error: a
  keyed child remaking its own effect, through `onFlush`, a cached `await`, a callback or `onSettled`, now stops in
  about two seconds where it ran until the page was killed. While throttled, an effect sees only the latest inputs.
- **An early exit no longer makes a later read look late** (SC-2d, SC-2e). `if (draft == "") { try { await ask() }
  catch (e) {} return } open(props.note.id)` and the same with `e.preventDefault()` were refused; only branches that can
  reach the code after them count now, through `return`, `throw`, nested branches and `try`/`catch`/`finally`.
- **`PROP_AFTER_AWAIT` follows the props further** (spec/02 SC-2e, spec/03 RG-1c): through `let p = props`, through a
  name an `{if cur { … }}` narrows (a switch keeps that branch open, so `cur` follows to the next entity), and into a
  closure handed on to run later that reads them beside a value the run took (`let d = draft; later(() => {
  save(props.note.id, d) })`). **A program may now be refused where it was accepted**; the message gives the snapshot to
  write. Live listeners, parent callbacks, `peek(…)` and `let n = props.note` (kept as it was) are not refused.
- **`EFFECT_WRITES_OWN_SOURCE` points at the `onSettled`/`onFlush` callback that writes**, not at the source, and says
  how to clamp a value where it is written or derive what is shown.
- **`SNAPSHOT_INITIALIZER` sees through a called closure again** (spec/02 E-4): `source seeded := fmt.total()`, where
  `fmt` is a record of closures and `total` reads `count`, was accepted since constant equations needed no `peek` (the record is
  fixed, what `total` reads is not); bench `frozen-read` caught it. `fmt.unit()` reading nothing that changes stays ok.
- **`DRAFT_IDENTITY` takes `{for id in [cur.id] { <Editor note={cur} /> }}` as the key it is**; a one-item row of a
  record still gets the advice.
- **`STALE_PACKAGE` sees a used type's body and a component's props** (spec/09 MO-9). Each used export's contract row
  now also holds the `.d.ts` declarations it reaches, through the package's own declaration files: a required field
  added to a type a dependent passes, or a required prop added to a component it re-exports, makes the dependent stale,
  through two installed barrels. New exports, unused types, private bodies and comments still do not. Contracts carry
  `"rows": 2`; **packages built before are stale** and say so: rebuild them with `rxc build --lib`.
  The reference checker now gives a stale package the code `STALE_PACKAGE`, as the compiler does (it said `PARSE`).
- **A narrowed region with nothing that can read late is Solid's `Show`** (spec/03 RG-1c): closing it no longer copies
  the value (20,000 rows: ≈9 ms → ≈0.3 ms). A region with a handler, a component, an `await` or a call handed the
  accessor still keeps its copy (≈2.5 ms per 5,000 rows).
- The tree-sitter grammar reads a declaration file's opaque `export type X`, an open parameter list `fn f(a, ...)` and
  the `key`/`keyed` words (16 bench files had parse errors). `S-module-77` declared `resolve` without the `undefined` its
  program passes. The f1 probe of the previous round never ran the no-`postTask` fallback it claimed;
  eval/results/review-fixes-2026-12-17/probes/f1.mjs does, and asserts which ran.

**Safety round on 2026-12-17 (review fixes; runtime ABI 3, rebuild packages)**

- **The feedback limit no longer halts valid pages.** `REACTIVE_FEEDBACK` used to fire after 1,000 effect runs in a
  `setTimeout(0)` window, and then stopped Solid's scheduler for the whole page, unrelated buttons included: 5,000 worker
  messages, a WebSocket replay or 1,500 cached `await`s were enough. It now needs both 1,000 repetitions and over a
  second in which the browser ran no task of its own (observed with `scheduler.postTask`, else `MessageChannel`, else
  `setTimeout`). A real loop, `onFlush` included, still stops within about a second (spec/02 C-3).
- **A component's run may not read its props' data after its own `await`** (`PROP_AFTER_AWAIT`, spec/02 SC-2e). `let ok =
  await check(draft); await save(props.note.id, ok)` saved one note's draft as another's when the editor switched. Take
  the value before the `await`, or write `peek(props.…)` when you mean it. Callback props are exempt. **A program may now
  be refused where it was accepted**; the message says what to write.
- **Inside `{if x { … }}`, a closure that runs after the region closed** (a timer, the rest of a run after an `await`)
  sees `x` as it last was there, where Solid's narrowed accessor threw (spec/03 RG-1c). Solid itself is not changed.
- **`DRAFT_IDENTITY` is simpler and complete**: a draft seeded once from props, used beside another field of the props
  (whole, a separate prop, an equation, a local, an inline handler, a record), where an unkeyed use can replace them. A
  fixed entity, a keyed use or an effect that reconciles the draft gives no advice (spec/03 RG-2e).
- **Every `cleanup` call is registered, kept or refused** (spec/02 EF-5a). The runtime collects whatever such a call
  sets up while an effect applies, through `forEach`, `map`, `each`, `&&`, ternaries and helpers, where the compiler
  used to decide by syntax and missed some. Actions, async handlers, `onFlush` and `onSettled` are shielded: what they
  start is theirs, and dropping it there, or deferring a call from an effect to where nothing collects it, is
  `DISPOSER_DROPPED`. A release survives aliases, functions, methods, barrels and being returned from an action. If an
  effect and a release both throw, you get both errors in an `AggregateError`. `(cleanup () => void) | undefined` is
  accepted. `cleanup` inside a `Promise`, a record or a tuple is `CONTRACT_WORD_UNREAD`.
- **`stop := start()` is refused** (`RELEASE_AS_UPDATER`): the write would call the release as an updater. Write `let
  release = start(); stop := () => release`.
- **`EFFECT_WRITES_OWN_SOURCE` covers an effect's cleanup and its `onSettled`/`onFlush` callbacks** (spec/02 C-3).
- **`preventDefault()`, `stopPropagation()` and `stopImmediatePropagation()` after an `await` are refused**
  (`EXPIRED_EVENT_FIELD`). Events from an iframe have their `currentTarget` captured too: the runtime recognises an event
  by its tag, not `instanceof Event`.
- **`STALE_PACKAGE` checks what a package uses**: one digest per used export of each dependency, so a dependency that
  adds an export or changes an unused one still loads. The message names the export that changed or is gone.
- **An action launched from an effect, `onSettled` or at mount no longer holds the page's next write** (spec/05 DV-35,
  Solid 2.0.5). An autosave started by an effect froze an unrelated counter until it ended. The runtime closes Solid's
  transaction right after the launch; the interpreter, which had the same fault, is fixed too (S-action-11, S-action-12).
- `k = three()`, where `fn three() => 3`, is a constant again: a seed from it is no longer `SNAPSHOT_INITIALIZER`.
- `ports/solid-primitives`: `animation-platform.d.rx`'s `observe` dropped the cleanup its callback returns; it is
  declared `=> void | VoidFunction` now, as in its `.d.ts`.

**Fixed on 2026-12-17**

- Index and generic call signatures on a new line and constrained `infer` types no longer hide callback, IO or key checks.
  RX reports a parse error if it cannot read the type of a declared function parameter, result, component prop or constant.
- Checking a method or setter with no result annotation no longer crashes the CLI.
- A context provider can read its parent value without overflowing the stack during failure analysis.
- A `.d.rx` signature is read part by part, with no text search (spec/09 MO-9b). A type that spells the words after a
  parameter list, `b: ") : pending fails("`, no longer gives the importer an `UNHANDLED_FAILURE`. Read right now too: a
  context in a folder or file whose name holds parentheses or a comma, a prop named `"a;b"` or `"a) fails(X"` (printed as a
  string), and an inline action the compiler named itself (`UNCAUGHT_ACTION_FAILURE`, as from the body).
- **A signature may now be refused where it was accepted.** What follows a component's rows, a clause cut short
  (`fails(E`), an unknown word and a clause written twice used to be passed over. Each is an error that says where reading
  stopped. Only a hand-written or damaged signature has these; what the compiler printed for plain names is unchanged,
  byte for byte, and the format keeps its number. A hand-written contract with such a mistake is no longer taken for a
  signature by the editor and the command-line tools, which reported nothing for it.

**Fixed (2026-12-16: types are read once, as structures; spec/09 "Where a word is a word")**

- A word of ReactiveScript inside a string literal type was taken for the word. `label: "status: pending review"` was
  projected as `"status: review"`, so `rx-tsc` refused the right value and accepted the wrong one; the same for
  `fails(Error)`, a quoted key, a template literal type, and `handler` or `tracked` in a `.d.rx`. It is TypeScript's text
  now, as written.
- A signature whose literal spells the start of a row (`" borrows(["`, `" value({"`, …) was cut at the literal when it was
  read back. The reader takes each row's value whole.
- A word before `<T>(…) => …`, in an array, a tuple or a union, or after `=>`, is read there. What was not read used to
  reach TypeScript as it was. **A program may now be refused where nothing was said before:** a word in a place where it
  means nothing is `CONTRACT_WORD_UNREAD`, and `keyed` with no `key` beside it is `KEYED_WITHOUT_KEY` there too. In a
  `.d.rx`, the same `keyed`, and `draft` anywhere but before the parameter of a callback, are parse errors that say so.
- A function that answers a generic function (`fn later(n): <T>(x: T) => void`) answers a command, as it does without
  `<T>`. `keyed` before a callback's type says nothing of what the callback answers.
- The compiler answers an error, and no longer stops, on a file cut inside a literal or a type (the editor's usual state).

**Changed (2026-12-17: the checker's state; no change of behaviour)**

- What the checker knows is kept by the rule that finds it out, in parts with private fields, where it was one struct every
  file could change. `compiler/README.md` says which part is for what. `compiler/tests/layers.rs` reads Rust tokens now: it
  sees a grouped import and a tree read as JSON by `get` or `pointer`, which its text search missed.
- `node ref/signatures.ts` asks a compiler to read signatures cut short, changed and hand-written, against answers written
  by hand; `node ref/crate.ts --signatures` compares the crate with the reference on the same ones.

**Changed (2026-12-16: the crate's layout; no change of behaviour)**

- `compiler/src` has one description of what each node of the tree holds and binds (`visit.rs`), one reader of types
  (`ty.rs`) and of signature rows, and `check.rs` is one file a subject in `check/`. A module uses only the layers below
  it, which `compiler/tests/layers.rs` checks. `compiler/README.md` has the list.
- For work on the compiler: `node ref/compare.mjs <old rxc> <new rxc> <requests>` compares every output of two builds;
  `ref/crate.ts --nodes` and `--types` ask both compilers about every kind of node and every place of a type word;
  `ref/literals.ts` and `ref/cuts.ts` (`RXC=<path>` picks the binary `ref/crate.ts` runs).

**Added (2026-12-16: edits, kept values, `key` on a component, advice on early writes)**

- `packages/edits` (`@reactivescript/edits`, private, built from this repository): `createEdits({ key, read, save, apply })`
  keeps edits that are out at the same time apart from each other, over the newest answer. A refused one leaves at once
  with its own message; an accepted one stays until an answer asked after it arrives; a list that cannot be asked again is
  `refreshError`, never a failed edit. `examples/edits` is an app on it. Tests: `compiler/test/edits.mjs` and
  `compiler/test/edits-schedules.mjs` (random schedules, with requests that are never answered).
- `<Page key={id} />` (03 RG-2e): the component starts over when `id` changes, as `{for k in [id] { <Page /> }}` does.
  **Migration:** on a component that has a prop named `key`, it is now `KEY_IS_IDENTITY`. Rename the prop, or pass it in
  a spread, `{...{ key: v }}`. Elements are unchanged.
- Advice `WRITE_BEFORE_AWAIT` (06 AC-1c): a plain write before the `await` of a declared `action` shows only when the
  work ends. It names `onFlush`, `guess` and writing after the `await`. Also for a write beside an inline `action` that
  awaits, beside a prop that is given one (`open := false; props.onSave()`), and for what a parent writes when a
  component calls it before an `await`. `HELD_WRITE` is unchanged.
- Advice `KEPT_IDENTITY` (02 SC-2d): a record an action keeps is never the one in the list, so `r != row` and
  `rows.indexOf(row)` do not find it. Compare ids.
- A component's `key` is a string or a number: `<Page key={user} />` is `KEY_NOT_SCALAR` (03 RG-2e), when it is compiled
  if the compiler can tell, else when the key is read. The compiled page used to keep the old user's page, and the
  interpreter did not.
- Compiled modules check the runtime's ABI number when they load (11 CP-4f). Compiled code and a runtime that do not go
  together used to fail at the first click that needed a missing helper, and say nothing; now the page stops at once and
  the message says what to install. Applications, installed packages, server modules and server functions.

**Changed**

- A parameter or `let` that an action reads after an `await`, or that a later closure reads, is the value it was when it
  was taken (02 SC-2d). A record taken from a store used to follow later path writes. Plain data is copied; an object
  with functions or getters, a class instance, a `Map` or a `Date` stays live. A kept row is not `==` to the store's:
  compare ids. This holds in every closure that runs later, in a `forEach` whose callback awaits, and from the moment the
  record is taken. Rebuild the runtime with the compiler, and each package's `dist`.
- `LOST_UPDATE` (06 AC-1h) also refuses `m := n + 1; n := 2` in a change that is held: a second click computes `m` from
  the old `n`. Read `latest n`, or give one local to both writes. A write of `n` after the `await`, in the `try`, its
  `catch`, its `finally` or below it, is not in that change and is accepted.
- An action that fails with nothing to catch it is printed once with `console.error`, in production too (06 AC-7a). It was
  only in `app.asyncError()`.
- `createEdits`: a `key` that is a record works, and `reload()` takes over from a list question that is never answered.
- The guides write an action's error once, `onFlush(() => { error := e.message })`, not twice (S-flush-2).

**Changed (2026-12-16: three restrictions in place of the core analysis; spec/14-analysis.md §9)**

Three rules now say where a function that can reject, a list changed in place and `.call`/`.apply`/`.bind` may be
written. Some valid programs are refused that were accepted; each message names the rewrite.

- `REJECTING_FUNCTION_VALUE` (04 R-f-6a): a function that declares `rejects(…)` is called, handed straight to what takes
  its promise, or named by a field of a record. An item of a list, an alias or a source may not hold one. Handed to a
  parameter typed `any`, `unknown`, `Function` or `() => void`, or to an `.rx` function that does not handle it, it is
  `REJECTION_DROPPED`. This closes promises dropped through untyped JS parameters (directly, in a closure, a record or a
  list), conversions that call a function (a template, `+`, `join`), and callbacks handed on through several functions.
  `queryFn: () => Promise<T>` and submit handlers are accepted as before.
- `LIST_NOT_OWN` (02 W-1b): `push`, `sort`, `reverse`, … change a list the function made and alone holds. Copy first, or
  use `toSorted`, `toReversed`, `toSpliced`, `[...xs, x]`. A draft, a method a declaration names and a record's own
  field of that name are not lists.
- `FUNCTION_ADAPTER` (04 R-io-5a): call the function, or write a closure, instead of `.call`, `.apply`, `.bind`.
- `LOST_UPDATE` (06 AC-1h) also refuses a plain read of a source beside its functional write, where the write may be
  held: `let n = seq + 1; seq := v => v + 1; add(n)` gives two quick clicks one id. Read `latest seq`. In a handler,
  `latest x` now answers what a held write moves `x` toward in the reference interpreter too.
- Signatures: `accepts(["0","1.run"])` on an `fn` or an action lists the parameters, and the fields of records given
  there, whose answer it handles (09 MO-3). The format is now `rx-signature=3`, and `rx-basis`, which no rule read, is
  gone. **Rebuild packages**: a signature of another version is refused with both versions and what to run.
- Fixed (the review of that round): promises dropped through a component's props (a row's `run` in `for a in
  props.actions`, a helper, a context, a JS function typed `any`, `forEach`, `find`, a conversion), in any module; lists
  shared by a callback's third argument, a rest parameter, `await` or a JS object's own `filter`; ids read beside a held
  write through an equation, a `fn`, `peek` or an action. One mistake is reported once. `ref/soundness/followup.mjs`.
- Fixed: an instance made in a setup call was disposed when a value it had peeked at changed, or owned by nothing when
  it was made outside an owner (15 of solid-primitives' upstream tests: dismissable, floating, rootless, tween).
- The core analysis (the abstract evaluator of 2026-12-15) is removed from both checkers: with these rules it changed no
  verdict of the examples, the benchmark, the ports or the 870 misuse rows. `rxc core-ir`, `rxc conform`'s `core`
  output, `npm run core-parity` and the golden vectors go with it.
- `ref/handlers.ts` (`npm run handlers`, CI): seeded handlers, whose verdict is what JavaScript does when they run. Of
  2 947 unsafe ones (seed 1) the compiler before this change accepted 853; now 0. `ref/soundness/forms.mjs` keeps the
  reviews' programs.
- Misuse benchmark (870 rows, `eval/results/evaluator-removal-2026-12-16`): one more mistake caught in each mode (a
  `select` that sorts the query cache's list), 0 regressions, 0 new refusals of a control.
- Fixed: a closure's parameter or local that shadows an action was read as the action (a false refusal).

**Fixed (2026-12-15, soundness round: Fable's review of the core analysis; spec/14-analysis.md §9.7, §9.10, §9.11)**

- 36 programs JavaScript refuses were accepted by the fourth round's core analysis: a change in place not seen, a `?:`
  keyed by text, an optional host callable taken as truthy, an empty summary read as a primitive, `bounded()` merging
  nested facts, the value summary across modules, IO through a built-in's adapter. All fixed in both checkers;
  `ref/soundness.ts` (CI) runs the 436 probes and the controls: 566 programs, 0 refusals missed, 0 parity differences,
  20 known refusals listed.
- A function's parameter changed in place is now W-1a's at each call (`fn add(xs) { xs.push("y") }`, `add(src)`), through
  closures, built-ins' callbacks and an exported fn's signature (`mutates([…])`, 09 MO-3).
- `ref/props.ts --extended` (CI): metamorphic programs over in-place changes, independent indexes, optional declarations,
  nested adapters, iterators and module boundaries, each through a local, a local fn and a module, against what
  JavaScript does. It compares the core analysis's own answers too (`CoreFact`, compared between the checkers by
  `crate.ts` and `equiv.ts`). 3 seeds × 10 000: 0 refusals missed, 0 wrong core answers.
- E-4: a setup call that fails as it is made is made once (the server made it twice: its late attempt and the view's
  read). A fast path that made a waiting call at once when its arguments were there was measured (heap −32% on 1000
  rows) and taken out: probing the arguments either catches a pending read in the component's pass, which Solid
  forbids, or reads with no owner, where a context read behind an accessor answers nothing (the ui-sdk port crashed).
- A core fact says what it rests on (`proven`, or `assumed <kind>: <why>`), for the guards of guarded development.
- Misuse benchmark on the final build (`bench/misuse/results/soundness-final-2026-12-15`): the same 870 rows as
  `after5`, 0 newly caught, 0 regressions.

**Changed (2026-12-15, fourth round: one core analysis; spec/14-analysis.md §9)**

- A core analysis shared by R-f-6, W-1a and IO_IN_REACTIVE, in both checkers (`ref/src/core.ts`,
  `compiler/src/analysis.rs`). It lowers an expression to a small IR and evaluates it with one bounded abstract
  evaluator (allocation sites, call strings of 2, built-ins by receiver kind, held conditions). A rule uses its answer
  only when it is complete; otherwise the value summary decides, as before. Now accepted or refused as the equivalent
  direct form is: factories' records and closures, `.call`/`.apply`/`.bind` (a record's own `call` field is that
  field), correlated `on ? x : (on ? y : z)`, `.at(-1)`, items of `concat`/`slice`, and array built-ins reached
  through items (no longer read as the callee's own field: a false IO_IN_REACTIVE). `rxc core-ir` prints the IR;
  `ref/core-parity.ts` holds both lowerings to 63 golden vectors.
- Signatures are bounded and canonical. A summary keeps at most 256 nodes, and what lies deeper is joined under `*`.
  Copy steps of one path join (a 14-deep chain of copies: 2.52 MB → 0.2 KB). `{x: a, y: a}` nested 64 deep is
  7.3 KB, and the crate checks it in 58–83 ms (consecutive factory reads share one inference). The reference checker
  prints a value with the crate's field order, so a signature read in place with its keys reordered is the same text.
  `ref/bounds.ts` (CI) checks these and a two-module `getBoth` re-export.
- E-4 is runtime-first. A setup call waits (`__rt.instance`) unless its arguments are proven settled, instead of only
  when a pending read was found. A factory's closure, a factory's record and a record's closure through `.call` made
  the instance with a pending value; they now wait (`compiler/test/ssr-setup-wait.mjs`, 113 cases, Chromium fresh,
  SSR and hydrated). The cost on the ports: 342 → 2601 waiting call sites, +1.5% output.
- `ASYNC_CALLBACK`: a callback given through `.call`/`.apply`/`.bind` is checked for its own promise like a direct
  one (a false refusal in both checkers).
- `ref/props.ts` (CI): seeded property tests of semantics-preserving rewrites and their near neighbours over both
  checkers, plus 44 regression seeds (`ref/props-regressions.json`). Pre-change crate: 171/425; now 469/469 with
  parity.

**Fixed (2026-12-15, third review of the analysis round; spec/14-analysis.md §3.2–§3.5, §5–§7)**

- E-4: a waiting setup call's arguments are now the program's own expression, evaluated once per attempt by a tracked
  memo (`ref/compile/setup-first.ts`, shared by the client runtime, the server runtime and the oracle), instead of a
  separate list of pending sub-expressions read first. The list evaluated them outside their control flow:
  `makeBox(peek(false ? a() : "safe"))` called `a()` (a throwing parse: an error on the client, a 500 on the server),
  and a live closure ran twice. Calls through alias chains (`o = { get: () => props.name }; q = o; a = q.get`), a
  choice between closures, a closure a local fn calls, and an item of a literal now wait and appear (before: the page
  hung with no call made). The emitters only decide whether a call waits (`ref/src/pends.ts`, shared by the reference
  emitter and the oracle; `emit.rs` for the crate). S-seed-peek-setup-4; `compiler/test/ssr-setup-wait.mjs` (Chromium:
  fresh, server-rendered, hydrated, call counts, rejection, disposal; in CI).
- Copy provenance no longer grows exponentially: joining copies of one place keeps one entry and intersects what each
  overwrote (`a_n = c ? {...a_{n-1}, k_n: []} : a_{n-1}`: depth 12 took 0.5–3.4 s, depth 16 timed out; now 12–20 ms
  at 16 and 116–131 ms at 64). AC-1e's handler taint is deduplicated (a 24-deep `let` chain: 3.7 s → 46 ms; the
  reference checker overflowed its stack at 16). Records nesting the previous value twice still double (§8).
- Copies, overrides and items through functions: `fn copy(y) => [...y]; copy(roles).reverse()`,
  `[roles].map(y => y.slice())[0].reverse()`, `({ k: roles, ...{ k: [] } }).k.reverse()` and
  `(() => ({ k: save, ...{ k: quiet } }))().k("a")` are accepted by both checkers (a copy step on the summary's
  argument paths; a spread overrides the keys it surely has). `[save, quiet].slice(1)[0]("a")`, `.at(-1)` and
  `.map(y => y)[1]` select the item; the other item is still refused.
- An exported RX fn that answers shared state (`export fn getRoles() => roles`) keeps that fact at the importer
  (`shares`/`copies` in its signature, with no lexical origin): `getRoles().reverse()` is `MUTATION_IN_PLACE` across
  modules and installed packages, and the message names the import ("a JS module's value that getRoles gives").
- `ref/equiv.ts`: 219 cases (copying and overriding helpers, exact items, deep chains, a sibling module and an
  installed RX package); 219/219 with crate/ref parity; the previous crate gets 175/214 (`RXC=… SKIP="deep chain"`).
- `rx-tsc --watch`: lost file system events are caught by one shared, bounded check (`src/watch-fallback.js`): a
  stand-in's `.d.rx` and its folder's declarations, a watched file, and a watched folder's names (a new `include` root
  is not missed); errors from the watchers are said once on stderr instead of ignored; the check stops when nothing is
  watched. `RX_TSC_POLL_MS` sets its interval. test/watch.js drops events on purpose (`RX_TSC_DROP_EVENTS`). Folder
  watchers are shared per folder and closed 5 s after their last user: tsc re-watches a stand-in and its failed-lookup
  folders on each change, and closing an FSEvents stream blocked the process for up to 7 s on a degraded macOS, so a
  `.d.rx` deleted and created again went unseen for ~19 s (now ~0.9 s, through the shared check, with no folder events
  delivered at all).
- The language server read an unsaved entry module through a symlinked folder from disk (old text) while its importers
  saw the editor's text: usage keys texts by real path (test/generate.js).
- `bench/misuse/lib/compare.mjs` (and `merge.mjs`, `try.mjs`) compare the permissive mode too (870 rows: 690 cases and
  180 controls in three modes); a mode only one run has is listed as not compared.

**Changed (2026-12-15, one analysis for equivalent expressions; spec/14-analysis.md)**

- The value summary (09 MO-3a) carries identity: whether a value is a rejecting function (`rejecting`, printed in
  signatures) and which shared values it may be (`origins`, local), kept through items, fields, spreads, copies (a
  copy keeps them on its items only), conditionals, helpers' and callbacks' answers. Record literals are read in
  order, so a field written after a spread overrides it. R-f-6 `REJECTION_DROPPED` and W-1a `MUTATION_IN_PLACE` (and
  MO-10i's draft check) read it instead of their own syntax walks. `[save].slice()[0]("a")`, `fns.map(x => x)[0]("a")`,
  `[roles][0].reverse()` and `({ roles: roles }).roles.reverse()` are now refused like the direct forms, and
  `[...roles].reverse()` and `({ ...o, roles: [] }).roles.reverse()` are accepted. `js_const_root` and the JS-row special
  case of `rejecting_answer` are gone. `ref/equiv.ts` checks 128 rewrites and near-neighbours on both checkers.
- MO-11t reads spreads and attributes in one order, last first, nested spreads included:
  `<Toggle checked={n > 0} {...{ onChange: () => 1, ...{ onChange: undefined } }} />` is `CONTROLLED_WITHOUT_CHANGE`.
- E-4: a setup call whose argument reads a pending value through a call (a closure bound to a name, an alias of one, a
  record field, an RX fn, a closure called where it stands) waits, as a direct read does. Before,
  `a = () => props.name; box = makeBox(peek(a()))` left the page on its loading view in a fresh browser with no instance
  made. An uncalled closure reads nothing, and parameters shadow (S-seed-peek-setup-3; both emitters and the oracle).
  The reference emitter also printed `(() => x)()` without its parentheses.
- `rx-verify` (controls probes) requires the act to ask for a value other than the one given, and the callback to be
  called with it: a toggle that calls back with the value it was given no longer verifies (test/verify.js, with
  `rx-verify --record` and `rx-tsc --rx-strict`, stale evidence included).
- `rx-declare --app` keys modules by their real path: an app named through a link (macOS's `/var` is `/private/var`)
  no longer loses the names its imports read (test/declare.js, symlink cases).
- `bench/misuse`: labels may differ per mode (t49), a harness attribution yields to the compiler when the case moved
  the same way in a mode the harness change does not touch (t50), and the report gives raw counts (the line rule alone)
  beside the adjusted ones, manual promotions, catches with a misleading fix and misses with no runtime evidence.

**Fixed (2026-12-14, from the package misuse benchmark, `bench/misuse`)**

- Generated drafts (MO-8l): a refusal that rests only on a draft's undecided default (an io fn, a callback not
  `handler`, a value parameter, a component it renders under a root of its own) stays an error by default, and names
  the question to decide and where. A project that wants to run on undecided drafts says so,
  `"reactivescript": { "drafts": "advice" }` in its package.json or `rxc check --drafts=advice`; each such refusal is
  then advice `DRAFT_UNDECIDED` naming the file that chose it, counted by `rxc check` and printed by the Vite plugin. A
  proven error is never downgraded (S-module-74: `makeBox(n + id)` as `makeBox(id + n)`). Declarations a person wrote
  are checked as written. The checker knows a draft by its `//@ generated` line as well as its place. S-module-26,
  S-module-73, S-module-74. (Revised after review: the first version made such refusals advice for everyone.)
- Strict declarations (MO-8j): every row of a generated draft (under `node_modules/.rx-types/` or with a
  `//@ generated` line, which `rx-declare` now writes on each draft) and every row an open `// TODO` names is
  `UNDECIDED_ROW`, whatever a record, a static proof or `trusted` says. TY-6 tells a compiler-printed signature by the
  loader's provenance, not by its first line, so a forged header neither hides a draft nor skips a check.
- `rx-declare` counts the imports of the app's own JS module by every bare specifier its package's `exports`/`main`
  publishes it under (`@tracker/domain/api`), not only by relative path; the tracker's domain draft had no rows.
- `rx-declare` drafts full signatures for the app's own JS module when it has no TypeScript declarations (a `.js` file
  TypeScript reads through `allowJs`): it wrote overlay rows (`export fn f(...)`), which TY-6 refuses with nothing to
  overlay (DECLARATION_MISMATCH) and which leave the import untyped (TS7016 under `noImplicitAny`).
- `rx-tsc --rx-strict` read compiler-printed signatures the tsconfig names (`dist/index.d.rx`) as JS declarations, threw
  on their words (`fixed`) and exited 0 with no report. Signatures are told by provenance and skipped; a throw in the
  ReactiveScript checks now fails the run with exit 70 and says so (2 is tsc's own "TypeScript errors present").
- `NOT_EXPORTED` against a draft `rx-declare` wrote names the command that drafts it again for what the app imports now
  (`rx-declare ./api.js --out api.d.rx`), instead of saying to declare the name and remove the `//@ generated` line,
  which would have made every row of the draft a reviewed decision.
- A `//` or `/* */` comment inside a declared type (`.d.rx`) is no longer part of the type's text: an apostrophe in
  one (`// the loader's own option`) opened a string and broke TY-6 for the whole router port.
- `rx-tsc --watch`: a `.rx` root deleted while watching no longer stays a root (`TS6053 File not found` on every later
  build: the folder's event arrives late on macOS, or not at all); each report checks every `.rx` file of the program
  tsc built, so a module only a `.ts` file imports stays checked across a rebuild that reuses it.
- `REJECTION_DROPPED` (R-f-6) now covers a JS function whose declaration says `rejects(…)`: called as a statement, kept
  in a local never awaited, or handed on through an alias or a callback.
- `NAMED_NOT_CALLED` (EF-5b, new): a statement that only names a function (`props.onCycle` in a handler,
  `() => { stop }` as an effect's cleanup).
- `MUTATION_IN_PLACE` (W-1a) covers a JS module's constant, typed or not, and what a JS function's reader answers (a
  `ref` result, such as a router's loader data).
- A seed that peeks a value with none yet (a parent's first load) waits for it instead of leaving the page on its
  fallback (E-4; `__rt.seed`, in the compiler, the reference runtimes, the oracle and the interpreter). S-seed-peek.
- A setup call whose value argument peeks such a value (Formisch's `createForm({ initialInput: peek(props.profile) })`
  under the page's await) waits the same way (E-4; `__rt.instance`; the instance is made by a render effect of its own
  as the component is set up, and the view below waits for it, `__rt.after`). Revised after review: what may have no
  value yet is followed through aliases, equations, seeds and other waiting instances, every result shape waits (a
  `ref` part, a record or tuple of parts, an instantiating RX fn), and the names waited on are read tracked first so a
  pending alias is brought up to date. S-seed-peek-setup, S-seed-peek-setup-2.
- `controls(…)` (MO-11t) reads props as Solid does: `onChange={undefined}` gives none, the last spread or attribute
  wins, a record literal spread is read by field, and a wrapper's forwarded prop (`defaultChecked={props.on}`) is
  followed per module and whole-program. Under strict declarations a `controls` row needs its probe (`rx-verify` mounts
  the component three ways) or `trusted`. `REJECTION_DROPPED` follows a rejecting command through an array
  (`xs[0]()`), and `MUTATION_IN_PLACE` through `(c ? roles : roles).reverse()` and an alias. S-module-75.
- A source seeded once from a failing value no longer makes its handler readers `UNGUARDED_SNAPSHOT` (R-8): the
  component fails as it is set up. An `.rx` export that never changes is printed `fixed` in its signature (the row was
  computed and dropped), so an importer's named `peek` of it is not `SNAPSHOT_KEPT` (E-5a). S-guard-snapshot,
  S-module-73.
- rx-tsc's TY-6 skips compiler-printed signatures; `rx-declare` renames reserved parameter names (`...arguments_`),
  drafts a component whose declared return is `JSX.Element` as a component, emits `export type X` for generic types,
  no longer drafts a promise-answering fn `instantiates`, and asks (a TODO) whether a result's promise-answering
  method is a command (`io`).

**Added**

- `controls(open by onOpenChange default defaultOpen)` on a declared JS component (MO-11t): a controlled prop given a
  changing value without its change callback is `CONTROLLED_WITHOUT_CHANGE`, and its `default…` prop given a changing
  value is `DEFAULT_PROP_CHANGES`. The words are the declaration's; `rx-declare` suggests them as a TODO where the props
  show the convention. S-module-74.

- `rx-declare` drafts what the app imports, with evidence from the package's code (tooling/rx-language-server README
  *Drafting a declaration*; guide/libraries.md *Declare it*). A draft holds the names the project's `.rx` files import
  (aliases, `type` and default imports, named re-exports, through relative `.rx` imports; `--app` names the entries,
  `--all` every export) and what those rows need (parts, named types, thrown error classes, contexts), records them in
  `//@ covers`, and names an import the module lacks in `// NOT IN`. An import clause it cannot read drafts the whole
  module. Overlay rows are the default (`--no-overlay`); rows with one declared signature share one TODO, and the
  header counts decisions. The evidence pass (`src/evidence.js`, `--no-evidence` to skip) reads the installed
  JavaScript with TypeScript's parser and runs nothing: a Solid `useContext` read guarded by a throw or warning adds
  `uses(…)`, Solid primitives created on call add `instantiates`, and what would accept more (provision, a callback
  called later or while computing, async and thrown classes) is written beside its TODO with file and line, never as a
  word. `--run` now checks that evidence: a provider is confirmed by running a reader under it and gets `provides`; a
  reader that runs without one keeps its `uses`. Generated drafts (MO-8l, format 5) are scoped the same way and
  redrafted when an import asks for a name they do not cover. `--legacy` keeps the old output byte for byte (the bench
  uses it, so scorecard words do not move; checked on all 28 bench declarations). On six real entries the app-scoped
  drafts are 1–9 rows with 0–6 open decisions, against 6–294 rows and 0–82 TODO lines for whole-module drafts
  (tooling/rx-language-server/DECLARATION-REGISTRY.md *Measured*, which also proposes versioned, verified shared
  declarations). `test/evidence.js` holds each contract beside a negative control.

- Separate JavaScript and RX views of a package's types (G9 split, opt-in; guide/packages.md *Keeping named exports out
  of JavaScript*). A native row with `"rx-projection": "./dist/<m>.d.ts"` before `"types": "./dist/<m>.abi.d.ts"`
  gets a generated `<m>.abi.d.ts` that has the module factory as its default export and every named export
  type-only. TypeScript then refuses the use of a named value, which has no run-time binding (TS1362, or TS1485 under
  `verbatimModuleSyntax`), while types and `typeof` still work. The editor and `rx-tsc` add `rx-projection` to
  TypeScript's `customConditions`, and the build validates the published types with and without it. Rows without the
  condition are unchanged. `compiler/test/abi.mjs` covers both builders, a dependent split package, strict negatives,
  rx-tsc, and run-time controls in which the named import fails on both builds.
- A generated declaration of the module factory ABI (G9; guide/packages.md *From JavaScript*): each compiled module's
  `.d.ts` keeps its named projection and also declares its default export, `(rt) => members`, from the `.d.rx` rows,
  so `import make from "pkg"`, `functions(make)` and `components(make)` are typed in a JS or TypeScript host. A value
  is an accessor; an instantiating fn keeps its overloads and generics, takes each `ref` argument as a getter or a
  value (E-9b) and answers an accessor; a plain fn, action, component and error class are as projected; a context is
  opaque. `build-lib` writes it (both builders) and checks it with the published types. `compiler/test/abi.mjs`
  type-checks a strict consumer (positive lines and `@ts-expect-error` negatives) and runs it on both builds; the
  Query port's `test/abi.mjs` holds its hooks, call for call, to the reviewed test adapter's types. The ports' surface
  checks now expect `default` (a value) besides upstream's names.
- State per identity (spec/03 RG-2a, S-region-17; guide/language.md *State per identity*): a one-row `for` over an
  id, `{for k in [id] { <Page id={k} /> }}`, gives each value of `id` its own region, with no new syntax. A new id
  ends the old row (effects clean up, guesses go, an action still out lands nowhere the new row shows) and starts a
  fresh one (sources and `peek` seeds again); the same id keeps it; going back makes a fresh row. Checked in the
  interpreter, on Solid, compiled by both compilers and served and hydrated in Chromium, across an imported
  component, with the un-keyed program as the control. The tracker, which used the router's `remountDeps` for this,
  keeps it.
- `uses(c unless p)` on a declared fn (spec/09 MO-12e, S-module-67): the call reads context `c` only when it leaves
  its parameter `p` out. A call that passes a value is accepted with no provider above it; one that passes nothing,
  `undefined`, an optional chain, a conditional that may answer nothing or a props field is checked as a read of `c`
  (`CONTEXT_NOT_FOUND`). An `.rx` fn that passes its own optional parameter on carries the condition in its signature,
  across modules, re-exports and installed packages. TanStack Query's port declares its client context this way, so a
  page outside `QueryClientProvider` that passes no client is refused at compile time (it threw `No QueryClient set` at
  run time), and one that passes its own client is accepted.
- `uses(c unless opts.f)`: the condition may name a field of a parameter (spec/09 MO-12e, S-module-67). The router
  port's `useRouterState` carries `uses(router unless opts.router)`, so `useRouterState({ router })` outside
  `<RouterProvider>` is accepted (it was `CONTEXT_NOT_FOUND`). A record literal gives the field when its last write of
  it is a value; a field left out, a spread after it, a computed key and a conditional that may leave it out give
  nothing. A props field gives a value when the props type requires it and types it as never nothing (an optional,
  `| undefined` or `any` prop still needs the provider). A call or value whose declared type admits `undefined`
  (`maybeClient(): Client | undefined`) now gives nothing at a parameter or a field, and `peek(x)` gives what `x`
  gives (a `peek` of nothing used to count as a value).
- A promise that settles at a commit (spec/06 AC-1m): a promise carrying `Symbol.for("rx.settlesAtCommit")` is a
  commit point of an action that awaits it. The writes held so far commit there, and the rest of the body runs as a
  new transition. Any RX actions waiting on that action commit their held writes too, even if the inner
  action reaches navigation after a network request. Before, `await navigate(…)` after a write that mounts a `<Link>` waited forever: the navigation
  joined the action's transition and each waited for the other (router port R-h). TanStack Router's port marks
  `navigate`'s promise; the tracker's sign-out awaits it again.

- A native package can publish a declared JavaScript subpath (spec/09 MO-6d, MO-10c, S-module-64): an export row
  without `reactivescript` whose file has its declaration resolves as that declared module (an undeclared file or a
  `null` row stays `MODULE_NOT_FOUND`), and a package's own declaration may sit beside the row's `types` file, one for
  both targets. `build-lib` accepts such an entry (`src/<stem>.js`, `.d.rx`, `.d.ts`) and writes `dist/<stem>.d.rx`,
  the file the package's native signatures name, so a context it declares is one context. TanStack Router's port
  publishes `./api`, so an RX app hands its route components to `createRoute` and the provider renders them (MO-11o).
- Overloads of a factory with `ref` parameters (spec/07 OV-1): each overload writes `ref` where the implementation
  does and carries no contract words, so it states types only; the implementation's calling convention and words are
  the contract. Where the implementation has a rest parameter, an overload may take those positions as values or as a
  rest (a fixed `fn total(a: number, b: number)` over `fn total(...xs: number[])`, as solid-primitives' overloads do). TanStack Query's port declares upstream's `DefinedInitialDataOptions` overloads, and its
  upstream type tests pass with 0 errors (were 9).
- `functions(lib)` in the runtime (spec/11 CP-4e): a JS module calls an `.rx` module's exports under the app that is
  rendering (the mount, stream or CP-4d component above the call), sharing its module instance and contexts; the
  server throws outside any render or request. A package's own JavaScript classes use it for methods that are the
  package's hooks (TanStack Solid Router's `Route.useParams()`). A CP-4d `components(lib)` component rendered with no app passed now takes
  the rendering app the same way (it took the page's app, or the request's, even inside another app's tree).
- An action may declare `rejects(A | B)` after its parameters (spec/04 R-f-6): a failure of those classes leaves the
  body as a panic does (held writes commit, guesses revert) and rejects the promise its call answers, which the
  awaiting action must catch or declare in turn. The row is printed in signatures. A call whose promise nobody awaits
  (a statement, `onClick={() => save()}`, `onClick={save}`) is the new compile error `REJECTION_DROPPED`. TanStack
  Query's `mutate` is now its action's own promise (S-action-5). A local holding the promise (`let p = save()`) must
  be handled on every path before another `await` or exit. A conditional alias that drops the promise,
  a shadowing `let` or a use that only passes it on (`log(p)`, `status := p`) is `REJECTION_DROPPED`, and
  `await p` / `return p` fail with the action's declared classes. A call that answers a rejecting action
  (`onClick={pick(ok)}`, `pick(ok)()`) is followed through a named `fn`'s result or the call's printed `value(…)`, so
  through imports, barrels and installed packages (S-action-5). Run `npm run test:rejections` in `ref`
  to exercise handled and dropped promises through compiled button handlers. `p && x` drops `p` (`await (save() && 1)`
  is `REJECTION_DROPPED`), while `await (ok && save())` and `return false || save()` fail with save's classes. A
  component prop the component calls where the answer is dropped (its handler, a closure, a statement, a wrapper that
  gives it on) refuses a rejecting action at the application; the props are printed as `drops(["click"])`. Rejection
  classes inside a printed `value(…)` (an alias, a factory's result) are rebased with the signature, so an installed
  copy's `Declined` is the package's and a local `Declined` no longer covers it. The control now also checks each
  program with rxc and reads S-action-5's modules printed by each printer from `node_modules/@demo/moved/dist`. The
  prop is found through a spread of the component's props onto another component or an element (a field given after
  the spread overrides it; `<Button {...{ click: save }} />` too), another name for them (`q = props`, a destructured
  `{ click } = props`), a computed key bound to a literal (`props[key]`; an unreadable key is any prop, printed
  `drops(["*"])`; props spread on an element print `drops(["on*"])`), and `.bind`, `.call`, `.apply`, also from
  installed wrappers. A handler's `return` now sees only the `let`s of the blocks around it, so a sibling branch's
  shadowing `let` no longer hides a rejecting local. A literal left side that surely runs the right one (`await (true
  && p)`, `return false || p`) handles the local; an unknown left side still does not. A prop's field is followed as
  a path (`onClick={props.h.click}` prints `drops(["h.click"])`; `props.h[k]` prints `"h.*"`), through record literals
  (a later field or a spread's sure fields override), aliases, a local `fn`'s result, wrappers (`h={props.h}`,
  `h={{ click: props.click }}`, `{...props}`), and imported records and function results by their printed value; a
  sibling field the component never calls is not checked. A handler given after a spread of the props overrides it
  (`<button {...props} onClick={ok}>` prints `drops(["on*!onClick"])`), so `<Wrap onClick={save} />` is no longer
  refused there, nor is `{ onClick, ...rest } = props` spread before `onClick={run}`; a closure's parameter now
  shadows the action or props it names. The rejection control has 23 more runtime rows (16 of them losses both
  checkers accepted before), 3 shadowing rows that start no save, and 3 more installed-package rows.
- Row lists (spec/03 RG-2d): `x = for y in xs { Decl*; e }` instantiates its row once per element of `xs`, kept
  by identity as a view's `for` row (made when the element appears, moved with it, disposed when it leaves), and `x`
  is the list of the rows' values. Each row is a bound instantiation, so its instances cannot be stored where they
  would outlive the row (`REGION_ESCAPE`), and a guess on the list is refused. Compiles to Solid's `mapArray`
  (S-region-15).
- Computed keys (spec/02 E-13): `{ [K]: e }` keys a record field by the value of an imported name (or a path of one),
  read once where the record is made, for JavaScript that recognizes objects by a key (a library's brand symbol). In an
  instantiating function's record result the field is one of the instance's live fields (RG-6d). A key the program
  binds is the new compile error `COMPUTED_KEY_NOT_IMPORTED` (S-module-63). Formisch's port builds its form store with
  it (`[INTERNAL]: store`).
- A JavaScript caller of an exported function (the module factory ABI) may pass a `ref` argument as a getter, a plain
  value, or nothing when it is optional (spec/02 E-9b), as Solid libraries' `MaybeGetter`: the body reads it through the
  runtime's `refArg`. Replaces the 2026-12-13 default for an omitted optional `ref` (G9). Formisch's upstream tests call
  `useField(form, { path })` and `useField(() => form, …)` alike.
- A `<style>` written with attributes is the HTML element (spec/07 CSS-1a): it stands where it is written, its text is
  an expression, and its attributes are an element's (`<style media="all">{css}</style>`). Only the bare `<style>` is
  the view's stylesheet (S-surface-12). TanStack Router's `Asset` renders a route's styles this way.

**Fixed**

- `rx-declare` preserves the replacement value of a store updater returning `T | void`.
  The checkers recognize draft parameters on generic callbacks in overlays and on setters
  in readonly or labeled tuples. Captured values stay readable after draft revocation.
  Declarations with an unsupported draft position fail during parsing (MO-10i).
- Rejection checks follow mutable callback fields through path writes, updater aliases
  and block returns. Importers see possible failures in the source's printed signature.
  The Solid oracle now applies functional path writes to the previous field, matching
  both compilers (S-action-5 and S-action-6).
- Callback results survive when any possible host uses the value. For definite void
  callbacks, passing a registered listener back to its host preserves its identity
  so removal works (EF-7b, EF-7c).
- `rx-tsc --watch` reports ReactiveScript diagnostics on rebuilds and includes them in
  the closing error count. Creating, editing or deleting a declaration beside a JS
  module updates its types. Installed declarations and verification records also trigger checks.
- A route tree rendered through a spread is checked at each provider, even if another use
  already handled its failures. Later fields take precedence (MO-11o, S-module-22).
- The reference interpreter starts loading and error fallback effects only while the fallback
  is visible. Recovery disposes them and a later failure starts fresh (S-fail-5 and S-fail-6).
- The TypeScript projection preserves literal equation types and lets those literals widen
  inside writable arrays and records (TY-2, S-module-72).

- A provider wrapper forwarding `{...props}` preserves the rendered fields in its installed signature.
  Consumers can import the RX provider and still get context and failure checks for the components
  it renders (MO-11o, S-module-22).
- TypeScript declarations keep the literal type of an equation bound to a literal constant (TY-2,
  S-module-72). Callback aliases no longer expose the RX word `handler` to TypeScript (S-module-70).
- A callback passed under a key covered by an index signature is checked even if the declaration
  does not name that key explicitly (S-module-71).

- A record type in a declaration written one member a line, with no `;` or `,` (TypeScript allows it), was read as one
  member the checker could not parse, so the commands it declared were lost (spec/09 MO-10b, S-module-68). A top-level
  line break now separates members unless the type continues across it. Calling `router.invalidate()` or
  `router.history.back()` while rendering is now `IO_IN_REACTIVE`. A command declared under an Array mutator's name
  (`history.push`) is the declaration's own, not `MUTATION_IN_PLACE` (02 W-1a). A method that answers what undoes it
  (`subscribe(…): () => void`) is a command, called from an effect that undoes it in its cleanup. Both checkers (crate
  and ref) agree.
- The TanStack Router port's `useRouter()` and `createRouter()` answered the router as `any`, so its methods were
  unchecked (README R-g). api.d.rx now declares the instance with upstream's members, and the native consumer test
  rejects seven commands called while rendering and accepts the reads.
- A method that changes something but answers a value was a read (spec/09 MO-10b): TanStack Router's
  `startViewTransition` while rendering compiled with no diagnostic, and `preloadRoute` (it runs loaders) and
  `startTransition` (it runs its function) were reads. A declaration marks such a method `io` before its function type
  (`preloadRoute: io (opts) => Promise<Match[]>`, an alias's, a fn's result, or `io name(…): T`); the call is a command
  whatever it answers, through an `.rx` hook's signature, an extracted method and an installed package, and the word is
  erased for TypeScript (S-module-69). The Router port marks the three. Both checkers agree.
- A declared record type's method that takes a callback did not say it may call it (spec/09 MO-10g): an action given
  to one while rendering (`w = r.watch2(bump)`) was accepted. Its callback parameters, and callback fields of a record
  parameter, are call positions now, through an alias of the method's type, a destructured method and an `.rx` hook's
  signature (IO-2); one marked `handler` (on it, a field of it, or the alias it names) is not, and a closure written
  there is a handler's. A rejecting action given
  where the callback answers nothing is `REJECTION_DROPPED`; a command given an action while rendering stays the
  command's `IO_IN_REACTIVE` (bench store-updater). A host function answering a promise and taking a synchronous
  callback (`startTransition(fn)`) called from a handler is no longer `ASYNC_CALLBACK` when the callback answers no
  promise (S-module-70). Both checkers agree.
- A rejecting action given to a declared callback that answers nothing escaped when the type was read through an alias
  (spec/09 MO-10g, R-f-6): `r.onIdleAlias(go)` with `fn: Listener`, `r.watchAlias(go)` with `watchAlias: Watch`,
  `app.onIdle(go)` where `app` is an `.rx` hook's answer, and a top-level declared fn's aliased parameter
  (`subscribe(go)`) compiled with no diagnostic. Where a call hands the host a callback that answers nothing, or one it
  calls later (`handler`), is now part of the callee's value summary (`voids`, `handlers`), read through aliases and
  carried by signatures, and every call reads it there instead of the parameter's text: those are
  `REJECTION_DROPPED`, and a closure that writes at a `handler` alias (`fn: Listener`, a top-level fn's included) is a
  handler's. S-module-70 +6 variants; ref/compile/rejection-control.ts +2 installed rows. Both checkers agree.
- Callbacks keyed by any name escaped their contract (Astra P1, spec/09 MO-10g, R-d): with `type Later = handler () =>
  void`, `take(opts: { [k: string]: Later })` accepted a rejecting action under `loader` and refused a writing closure
  there, and `Record<string, Cb>` accepted an action while rendering where `[k: string]: Cb` refused it. The index
  field `*` of a callback position is now every field of the record literal the type does not name (each item of a list
  literal), and `Record<K, T>` reads as `{ [P in K]: T }`. S-module-70 +7 variants; rejection-control +2 installed rows;
  ports/solid-primitives `observe`'s listeners now declared `handler` (`Record<string, VoidFunction>` said they ran at
  once). Both checkers agree.
- MO-10g/j/l's words (`handler`, `tracked`, `key`, `keyed`) in a declared type's text, or in an `.rx` module's `type`,
  were projected to TypeScript as written (`TS1005`). They are left out now, as on a parameter, keeping a field named
  `handler` and words inside a string literal type (S-module-68). Both projections agree.
- A declared JavaScript error class the program does not name is sent as itself (spec/10 SV-5a). The compilers
  registered a `.d.rx`'s `export error C` only where the program imported `C` by name, so a module that awaited a
  fetcher under an untyped boundary, or a library compiled apart from the module that names the class, had its failure
  redacted to Solid's `Internal Server Error` on the server while a fresh client mount showed the class's message. Every
  class a declaration declares is now registered, an unnamed one through the module's namespace (both emitters); the
  runtimes ignore a declared class the module does not export. Found by the tracker app (`ports/tracker`).
- A function in a JavaScript result that answers `Promise<void>` is a command, as one answering `void` is (spec/09
  MO-10b, S-module-66): callable only in imperative scope, and its awaited rejection is still the caller's. Before, a
  router's `navigate: (to) => Promise<void>` was a read, and navigating while rendering was accepted.
- A component that wraps the router's `<Outlet />` is an outlet itself (spec/09 MO-11p, S-module-65). Before, a wrapper
  (`component Slot() { <main><Outlet /></main> }`, an app's own or an imported one) placed the routes nested under its
  caller nowhere, so their failures, context reads and first loads went unchecked. The nested components now render at
  the wrapper's outlet, through its boundaries and provisions, and an exported wrapper's signature prints `outlet`.
- An instantiating fn whose result is a closure answers a constant accessor (spec/03 RG-6a): both compilers wrapped
  it in a memo that could never change, so a JS component that read the hook's result once in its body, as upstream's
  `useNavigate()` is used, logged `STRICT_READ_UNTRACKED` (TanStack Router, ports/).
- `{ children, ...rest } = props` binds `rest` as Solid's `omit` view of `props`, not an equation's accessor
  (spec/03 RG-4b, S-region-16): spread into a JS component, it is that component's props as they are. Both
  compilers derived it, so the spread went through `merge(() => rest())` and a host that reads a prop once in its
  body logged `STRICT_READ_UNTRACKED` for a read Solid itself does not flag (TanStack Router's
  `RouterContextProvider`, ports/). An exported equation keeps the accessor ABI.
- A `:=` source initialized to a function holds the function (spec/06 ST-1): the runtimes handed it to Solid's
  `createSignal(f)`, which computes the signal by calling `f`, so a source holding a component was given its call's
  result (S-store-9). A link given `createLink`'s component as `_asChild` called the component with no props.
- An instance field that only reads a path (`items: store.items.value`) is a getter, not a memo (spec/03 RG-6d): read
  synchronously after a JavaScript library's write, it is as current as the library's own read. Formisch's
  `fieldArray.items` after `insert` was the old list until the next flush.
- A callback row typed `(…) => T | Promise<T>` read as `(…) => T`: a function type's union result was split at its
  `|`, so a closure answering a promise was `ASYNC_CALLBACK` where the host consumes either (spec/04 R-io-5,
  S-callback-6).
- An omitted optional `ref` parameter of an exported factory threw for a JS caller of the module factory: the body read
  the missing accessor. It now reads `undefined` (both emitters).
- A call of a declared value (`export const send: (m: string) => number`) was taken as pure, so it compiled in an
  equation. Its row says nothing of what a call does: the call is io now (`IO_IN_REACTIVE`), directly or through an
  alias. Reading the value and calling it from a handler are unchanged; declare a function that writes nothing
  `pure fn` (spec/09 MO-8g).
- On the server an equation computed once, when it was created, so one over a library's state that changes when the
  library's question lands (a query flag) still had the earlier value where a landed region read it, and the client
  answered differently at hydration. A read in a later turn of the server's render computes it again (spec/10 SV-2a,
  `compiler/test/ssr-host-state.mjs`); within a turn it is computed once, and an awaiting equation is asked once.

**Changed**

- Values the checker confines have a closed set of operations (spec/09 MO-10k, spec/08 CN-7d). A JS result whose
  fields wait or fail is read by the fields its declaration names: `q.valueOf()`, `q.toJSON()`, an undeclared field and
  `q[k]()` are `RESULT_AS_VALUE`. What is called on a library's draft is a method of plain data; a callback given to one
  (`d.items.forEach((row) => { … })`) has parameters that are places of the draft, an iterator read out of one is kept
  as an iterator over copies, and any other method is `DRAFT_ESCAPES`. A method keeps nothing of a `renders` value only
  when `methods(…)` names it and it is called on the value's own name. A call through a record, an array or a call
  (`box.read()`, `fs[0]()`, `mk()()`) reads what the closures it may call read (`SNAPSHOT_KEPT`, `SNAPSHOT_ARGUMENT`).
- The loop `for (const x of xs) { … }` visits what `xs` held when it started, as the spec said; it compiled to a loop
  over `xs` itself, which a turn could lengthen.
- A record result with no accessor part is the library's own object, not a copy with a getter per declared field.
- A declared fn whose result hands out drafts (`createStore`) is a primitive: its setter is io.
- `catch` follows only an `await`: `await f(x) catch (e) => alt` makes a matching rejection the answer. A `catch` after
  anything else is the new compile error `CATCH_NOT_ON_AWAIT` (R-f-4). Show a failed value with an `errored` region
  where it is read; in a handler or action, read it inside `try { … } catch (e) { … }`; write validation as a value
  (`""` or a message), not a thrown class.

**Fixed**

- `affects` on a keyed or structured source that takes a guess threw `INVALID_AFFECTS_TARGET` in a dev build, so the
  action never reached its `await`, and did nothing in a production build, so `pending?` stayed false (#50,
  S-affects-keyed).
- A keyed source that takes a guess (`source rows key id = q.rows`) merges each answer by key instead of replacing every
  row, so a row's readers re-run only when its own leaves change (#51).
- The guide's action example (`guide/async.md` §3) lost an error thrown before the first `await`: the `onFlush` clear
  ran after the catch. The catch now writes the error through `onFlush` as well (#52).
- A `catch` expression read with no observer (a component `fn` called from a handler or an action) built a fresh error
  boundary, which had no value while a `refresh` was out, so the click threw `NotReadyError` and was lost. It is now a
  snapshot: the committed value, or the alternative on a matching failure (R-8, S-catch-snapshot).

**New**

- `bench/`: a representative-task benchmark over the Solid ecosystem's libraries (Formisch, TanStack Query, Router,
  Start and Table, Kobalte, Solid's store). Each task is a good program (accepted by both checkers, typed by the
  library's types, run in Chromium) and one-line mistakes that must be refused. `node bench/run.mjs`; CI holds the
  scorecard.
- A whole query result can be passed to a component whose prop's type keeps the fields' rows:
  `props: { query: { data: pending fails(Error) T; status: string } }` (MO-10f).
- A component that gives a prop on to a provider that renders it (`<RouterProvider router={props.router} />`) renders
  it in turn: a router can be wrapped in the app's own frame, in any module (MO-11o).
- A store updater can have a name: `bump = (d) => { d.done := d.done + 1 }`, then `setTodos(bump)` (MO-10i).
- A part of a `renders` value that its declaration types as a primitive (`getPageCount: () => number`, a row's `id`)
  is passed to a child or a callback as it is, with its type (MO-11l).
- `MUTATION_IN_PLACE` (W-1a): `rows.push(x)`, `props.items.sort()` and the like on the value of a source, an equation,
  a prop or a row.
- `DISPOSER_DROPPED` (EF-5a): a declared JS call whose result is `() => void`, dropped.
- `DUPLICATE_KEY` (ST-4d): two rows of a keyed list written with one key.
- A handler attribute given a call of something io (`onClick={save()}`) is refused (SC-4); a method declared to answer
  nothing is io where the view computes (MO-10b).
- A component a JS host renders (`?rx-lib`) is checked under a root of its own in a whole-program build (CP-4d).
- Advice: `rxc check` lists `advice` beside its diagnostics, never an error. `ASYNC_WATERFALL`: a question awaited
  after another whose answer it does not read.

- `ARGUMENT_COUNT` (AC-1f): a call of an action declared in the module with another number of arguments than its
  parameters is refused.
- `props` in a component declared without props (`component C()`) is `UNBOUND` (RG-4b); it read `undefined`.
- `guide/async.md`: "One store over the server"; the `GUESS_WHILE_LOADING` advice says what holds when a selection
  changes while a guess is out (05 DV-22).

## 0.3.1

**New**

- Spread attributes in markup, `<button {...rest}>` and `<Inner {...rest} />`, lowered to Solid's spread and `merge`:
  later attributes override, and each field keeps updating (07 §4, S-surface-5).

## 0.3.0

`@reactivescript/compiler`, `@reactivescript/runtime`, `@reactivescript/language-server` and the editor extension,
together.

**Breaking**

- `UNGUARDED_SNAPSHOT` (R-8) is stricter: an `errored` region or `disabled` covers a failure only when it reads the
  value. A region whose content reads `x` only under `pending? x` never shows its fallback, so it no longer counts
  (#58).

**New**

- Solid libraries (MO-10): declare a primitive once in a `.d.rx` (`export pure fn createToggle(v: boolean): [ref
  boolean, (v: boolean) => void]`) and use it like .rx: it is called once, `ref` arguments go in as accessors, readers
  are read without a call, and setters are io. A package's `.d.rx` sits beside the file its import resolves to.
  `guide/libraries.md` (#57).
- The guide (shipped in `@reactivescript/compiler`) places data by its lifetime: what a visit, a write or the screen
  needs, with a module only for data whose writes outlive their page (#58, #59).

**Fixed**

- `refresh` of a keyed equation re-asks it. It used to re-ask nothing in compiled code (#58).

## 0.2.0

`@reactivescript/compiler`, `@reactivescript/runtime`, `@reactivescript/language-server` and the editor extension,
together.

**Breaking**

- `optimistic` is now `guess` (`guess todos := …`), and errors clear with `onFlush` (#47). `optimistic` is no longer
  a keyword.
- A new check, `GUESS_WHILE_LOADING` (AC-3a): a guess written before its value has been shown is an error (#53).

**New**

- `rx-tsc`, in `@reactivescript/language-server`: TypeScript's `tsc` with `.rx` files in the program, for CI (#41).
- `else if` in markup: `{if a { … } else if b { … } else { … }}`.
- A guess over an equation, as Solid's `createOptimistic(fn)` (#48).
- Destructuring (RG-4b): live in declarations, a snapshot in `let`, with rest (#49).
- Parse errors are coded and name the JS or React habit they come from; every code has a page in
  `guide/diagnostics.md`, linked from Vite, `rx-tsc` and the editor (#42).

**Fixed**

- A relative JS import (`import pure { f } from "./util.js"`) compiles to an ES import. It used to fail as "not in
  the scenario prelude", so a package.json `#imports` alias was needed. `./api` is still the app's injected API.
