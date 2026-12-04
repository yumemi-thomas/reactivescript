# The known limits, revisited — 2026-11-29

The limits accepted after the 2026-11-22 round, each looked at again once the crate had typed trees (node ids, side
tables by id, one scoped visitor). The rule for each: closed if it can be closed soundly and cheaply now, with a positive
control; else kept, with the reason written where the rule is. Scope as 08 CN-8 rules it: the ecosystem is reachable,
and no package's own rules are enforced.

| # | limit (2026-11-22) | now | where |
| --- | --- | --- | --- |
| 1 | `duplicate-keys`: keys computed at run time are not caught | **closed before this revisit** (2026-11-24): the development build's runtime reads the rows a keyed list is given and names the list and the key on the console; a production build reads nothing. The static half is DUPLICATE_KEY for literal rows. The bench variant is green (`bad 2/2`) | 06 ST-4d |
| 2 | `ssr-divergence`: `pure` JS that differs between server and client | **closed before this revisit** as far as it can be (2026-11-24): rx-verify runs a `pure` row on both sides and refutes one whose steady answers differ. A hydration-time comparison stays out: Solid's `insert` does not read the node's text while hydrating, and comparing `pure` calls one by one is unsound (`pure` is not "a function of its arguments", and a streamed render does not make its calls in one order) | 10 SV-7c |
| 3 | a structured source keeps one identity; identity-comparing libraries need `[...rows]` | **kept**: a fresh identity on each write is a root replacement, which gives up per-key tracking (the reason a structured value is a store), and which libraries compare identity is theirs, not the language's, to say (CN-8). The bench red left with Kobalte's tasks (23395991); it was Kobalte's read, not this limit's: kobalte#786, and `kobalte-select` is back and green (below) | 06 ST-2a |
| 4 | the prop forwarding summary (MO-11o `renders`) reads only `props.x` passed as is | **moot**: MO-11o (`renders(later)`, a prop's `renders T`, `keeps(…)`) was withdrawn 2026-11-23, and both parsers refuse it. No forwarding summary is left to widen | 09, *Withdrawn* |
| 5 | named store updaters only with a plain-name setter call | **closed**: a named draft callback given to a setter that is a field of a result (`thing.set(bump)`) is that callback. S-module-25 | 09 MO-10i rule 3 |
| 6 | MUTATION_IN_PLACE covers Array methods only | **closed** for a Map, a Set and a Date (and a WeakMap, a WeakSet) that a type says is one: their mutating methods on reactive state are refused. A store's draft is not covered (its type is the library's generic `T`, and MO-10i's `draft` makes a Map's `set` on it a write of the draft). The language has no `=`, so a record's fields change only by `:=`. S-mutation-builtin | 02 W-1a |
| 7 | advice is not shown in the language server | **closed**: `rxc serve`'s `analyze` answers an `advice` list, and the language server shows each as information (severity 3). rx-tsc counts diagnostics only | 99, the advisory rows |
| 8 | writing through a row found in a draft (`let t = d.items.find(…); t.done := true`) | **kept**: it would make a `let` bound to a draft's read a place and not a copy. That is per-local tracking in the checker plus a change to both emitters' copy rule, for a shape the message already shows two ways to write (`findIndex`, a loop's turn) | 09 MO-10i rule 2 |
| M1 | a router imported from `""` under a host declaration: the host view still placed its pages | **closed**: a component given to a stand-in fn is checked under a root that discharges and provides everything, and a component that applies one that is not known may render its children through it | 09 MO-6g |
| M2 | a component left unbound by an edit of its import: its parts CONTEXT_NOT_FOUND | **closed**: the children of a component that is not known (unbound, or a stand-in) are checked in a region that discharges and provides everything | 09 MO-6g |
| DEV-8f | HMR: rows of a JS component's render prop, `.rx` components under a JS host, identical elements with one inserted before the others | **kept**: none is trivial. The first two need hooks in a library's own loop or in a JS host. The third cannot be detected: the elements are the same tag and attributes | 14 DEV-8f |
| R1 | a router hook above the router — **closed 2026-12-01 for `@solidjs/router` and `@tanstack/solid-query`** by their shared, verified declarations (09 MO-15c; below, *the honest-words round*); `solid-i18next` has a shared declaration too (below, *shared declarations of Solid hooks*), with no context word: its context has a default, the global instance, so a hook outside its provider is correct and there is nothing to check; kept for every other library context (added 2026-11-29, from the final review: given up in the newcomer port, entry 8, when `useParams` became `instantiates`, and not on this list until now) | **kept**, and now said where it is run. *Impact, stated plainly:* with `@solidjs/router`'s declarations as `rx-declare` drafts them (the generated draft, or a project's copy without hand-written words), `useParams`, `useLocation`, `useNavigate` called in a component that is not below the router are accepted by both checkers; the app fails at run time, by the router's own check (`useRouter()`'s `invariant` on the missing context; the message as printed was not re-run here: UNMEASURED). The same holds of every library context whose provider the code does not prove — TanStack Query's client before this round, Kobalte's, any UI kit's — so with generated declarations the language's context check covers `.rx` contexts and the few a draft proves, not the two most common library contexts (router, query client). *Why kept:* `provides(router)` needs following components — `createRouter`'s component hands `props.children` to `Root`, a component of the package, inside the provider, and whether what it is given renders below the provider is `Root`'s to show; the words crate does not follow components (its third review found 16 false `provides` in the reading that tried, `compiler/words` DESIGN.md). Neither this round's C-3 run nor MO-10m makes it provable: both are checker rules over declarations, not readings of a library's code. A hand-written `uses(router)` / `provides(router)` restores the check (the benchmark's router tasks keep theirs). *Said now:* rx-tsc prints a note for every generated draft the program imports that says no context and nothing that waits or fails (and rx-declare as it drafts one), naming the package and the importing modules — so what is not checked is visible in the run, not only in the draft's head comment | 09 MO-8w, MO-10m; `compiler/words` DESIGN.md |
| R2 | an effect loop through a handler prop (added 2026-11-29, from the second review's N4, probe e01): a child's `effect (props.value) { props.onChange($0 + 1) }`, the parent's handler writing the source the prop reads | **kept — the static half; at run time a named error since 2026-12-01 (below).** Both checkers accept it; at run time Solid's development build stops it ("Potential Infinite Loop Detected. Kept alive by scheduled work", on the oracle and both emitters; the interpreter does not end: stopped at the 40 s limit in the review's run). *Why kept:* C-3 reads one module's effects against the sources they name; a prop is not traced to the parent's source (one component, many parents), and the form that converges — a child that corrects a controlled value, `if ($0 > max) props.onChange(max)` — is a correct program a static rule over the prop's name could not tell from the loop. Not cheap, so not taken (the second review's decision said: unless cheap). *What a user sees, measured 2026-12-01* (the fifth review's N5-4; bench/harness.mjs's Runner, Chromium, a child's `effect (props.value) { props.onChange($0 + 1) }` with the parent's handler writing the source, and r5/s/c02's `btn.click()` in an effect running the button's own `onClick`): **development build (until 2026-12-01):** "Potential Infinite Loop Detected", the view frozen at 99998; **production build (until 2026-12-01): the tab hung** (the navigation never reached "load" in 30 s). *The spelling that avoids it:* a value the child derives from the prop is the parent's equation (`clamped = clamp(n)`), and the child calls `onChange` from the event that changes it, not from an effect on the prop **Since 2026-12-01 (02 C-3c, the effect-run breaker): a named run-time error in both builds, no longer a hang.** *What a user sees now, measured* (`compiler/test/loops.mjs`, Chromium, both builds; the two programs above): the page opens and answers, the view rests at 2000, and the page's `error` event carries `EFFECT_LOOP [C-3c] main.rx:2, effect (props.value): its apply ran 1000 times before the page got a turn, and was about to run again, for props.value (999 → 1000) …`, then a second saying the effect feeds itself and is stopped (`main.rx:4, effect (n, btn)` for the click). Solid's own count (100,000) is no longer reached. *What is still wrong:* the run is still a mistake, now a reported one — the checkers accept the program, the state it is left with is where the loop was stopped (a counter at 2000) and not a value the program meant, and the effect is not run again while its component lives. | 02 C-3, C-3b, C-3c |
| R3 | an effect loop through an action of another `.rx` module (the second review's probe e18: `effect (count) { bump() }`, `count` and `bump` imported) | **kept — the static half; at run time a named error since 2026-12-01 (below).** A module's signature says an action is one, not what it writes (09 MO-3); carrying its writes would be a new part of every signature, for a loop Solid reports at run time as R2's. *What a user sees, measured 2026-12-01* (N5-4; `effect (count) { bump() }` with `count` and `bump` exported by another `.rx` module): **development build (until 2026-12-01):** "Potential Infinite Loop Detected", the view at 99998; **production build (until 2026-12-01): the tab hung** (the navigation never reached "load" in 30 s). *The spelling that avoids it:* what the effect would keep in step is an equation in the module that owns the source, or the action is called from the event that changes the input **Since 2026-12-01 (02 C-3c): a named run-time error in both builds, no longer a hang.** *Measured* (`compiler/test/loops.mjs`): the page opens, the view rests at 2000, and `EFFECT_LOOP [C-3c] main.rx:3, effect (count)` is reported twice (stopped; then: it feeds itself). *What is still wrong:* the run is still a mistake, now a reported one — the checkers accept the program, the state it is left with is where the loop was stopped (a counter at 2000) and not a value the program meant, and the effect is not run again while its component lives. | 02 C-3, C-3c |
| R4 | an accessor property inside plain data JavaScript handed a source (added 2026-11-30, from the third review's R3-2): `source cart = await loadCart()`, where the record has `get total() { return this.qty * this.price }`, read by an effect that writes `cart.qty` | **kept.** The same loop as a store with a getter (which is now compared whole unless the module writes its state out, 02 C-3 *A store JavaScript made*). *Why kept:* a source's data is compared by its paths (N1), and falling back to the whole value wherever a source was ever given what JavaScript answered would refuse N1's programs for all fetched data — the common shape, which has no getters. Solid's development build stops the loop ("Potential Infinite Loop Detected") | 02 C-3 |
| R5 | a row changed in place where the checker cannot see who is given it (added 2026-11-30, with W-1a's default-deny reading): a closure handed to another `.rx` component as a prop and called there with that component's state (`onPick={(row) => { row.tags.push("x") }}`); a JS fn given a local that names the state (`let t = todos[0]; helper(t)`: the emitter lends `todos` and `props.x` behind the development guard, not a local) | **kept (the first half), and said in the rule; the second half corrected below.** The first is another module's call (a component, many callers); the second needs the emitter's `lendState` to follow a local as the checker's reading now does — not done in this round. Run time of both: UNMEASURED. **Corrected 2026-12-01 (the design study, measured): the second half was stale when it was written down.** A JS fn given a local that names the state (`let t = todos[0]; tagRow(t)`) *is* lent (the emitters' `mayHold` reads a local as state, N5-1, 2026-12-01) and guarded: the development build throws `tagRow(…) changed what it was given — its first argument, at .tags (its length 1 → 2): a value made from the program's state …`, and the view keeps `a`. In production it was R10 (the helper's count went 2, then 3: its pushes piled up in the store's row, unseen), and is closed with it: the helper is handed a copy (2, then 2; `compiler/test/lending.mjs`, its last section). **What remains of R5 is its first half only:** a closure handed to another `.rx` component and called there with that component's state — another module's call; run time UNMEASURED | 02 W-1a |
| R6 | a callback given to JavaScript that no declaration calls a `handler`, in an effect, writing what the effect reads (added 2026-11-30, with C-3's default-deny reading) | **a refusal now, not a limit — listed because it costs a word.** `effect (n) { every(1000, () => { n := n + 1 }) }` with `every` undeclared (or declared with a plain function parameter) is `EFFECT_WRITES_OWN_SOURCE`: nothing says the callback runs later. `export fn every(ms: number, f: handler () => void): () => void` in the module's `.d.rx` (or a project's `rx-types/`) says it, and `rx-declare` writes the word where the code proves it (MO-8v). Three modules of the examples needed it (02 C-3, *What it costs*) | 02 C-3 |
| R7 | a write JavaScript makes (added 2026-11-30, from the fourth review's N4-5): a signal pair a JS module made (`[count, setCount] = makeCounter()`, `effect (count) { setCount($0 + 1) }`), and TanStack Query's `qc.setQueryData(["n"], …)` in an effect on the same query's `data` — a mistake TanStack users make, "sync the cache from an effect" | **kept — the static half; at run time a named error since 2026-12-01 (below)** —, and two benchmark variants say so (`effect-derived`: "…through a setter JavaScript made"; `query-forward`: "the query's own data written into its cache from an effect on it", each accepted by both checkers and listed in the task's `known`). *Why kept:* C-3's run reads what `.rx` writes, and a store's draft that a declaration hands out (MO-10i); a declaration says what a JS fn is (`io`), not what it writes. The rule the review offered — an `io` function from the same JS result as one of the effect's inputs counts as a write of it — would refuse correct programs (`[todos, api] = makeTodos()`, `effect (todos) { api.log(…) }`, an `io` part that writes nothing), and does not reach the second program, whose client comes from another call. Solid's development build stops both ("Potential Infinite Loop Detected", the review's `srt/s21` and `s22`); **the production build did not (until 2026-12-01): the tab hung** (the fifth review's N5-4: s21 and s22, the navigation never reached "load" in 30 s; s21 measured again 2026-12-01). *The spelling that avoids it:* what the effect computes from the query is an equation over it, or the query's own `select`; a value a promise answers is an async equation (`x = await load(…)`, R-1), not a write from an effect. The class is R2's and R3's: a write the module cannot see **Since 2026-12-01 (02 C-3c): a named run-time error in both builds, no longer a hang.** *Measured* (`compiler/test/loops.mjs`): both programs open; the signal pair rests at 2000 with `EFFECT_LOOP [C-3c] main.rx:4, effect (count)`, the query at 2001 with `main.rx:6, effect (q.data)`, each reported twice (stopped; then: it feeds itself). The two benchmark variants stay accepted and listed (the card's 268/270). *What is still wrong:* the run is still a mistake, now a reported one — the checkers accept the program, the state it is left with is where the loop was stopped (a counter at 2000) and not a value the program meant, and the effect is not run again while its component lives. | 02 C-3, C-3c |
| R8 | ~~a declared `handler` that JavaScript calls in a microtask~~ **closed 2026-12-01** (the fifth review's N5-3) — a declared `handler` that JavaScript calls in a microtask (added 2026-11-30, with the platform's callbacks, 10 SV-7a) — `soon` of `@reactivescript/std/time` (`queueMicrotask`), its `onMutation` (a `MutationObserver`), a helper that calls back from a promise's `then` or after an `await` of a settled promise — in an effect, writing what the effect reads | **kept.** `handler` is MO-10g's word: the callback has no owner where it runs, and is called when its event happens; `rx-declare` proves it of a microtask too (`compiler/words` DESIGN.md: "a timer, a microtask, a promise of the language's, after an `await`"), and C-3 reads the word as "later". A microtask runs before the page renders again, as `onFlush`'s callback does, so a write there of the effect's own input froze the page in Chromium (`queueMicrotask` and a resolved promise's `then`, each behind a declaration that says `handler`: the navigation did not reach "load" in 30 s) — where the program writes the built-in (`queueMicrotask`, `.then`, `new MutationObserver`) it is refused. *Why kept:* telling "later" from "no owner" is a second word, and a word is the owner's call (MO-8r). **Closed 2026-12-01 (N5-3) — what was wrong with "kept":** the word was not the owner's. `rx-declare` *generated* it from a microtask proof (`export const nextTick = (f) => { Promise.resolve().then(f) }` drafted `nextTick(f: handler () => void)`), and C-3, reading it as "later", accepted `effect (n) { nextTick(() => { n := n + 1 }) }`, which hung the tab in the development build too, with no message (r5/s/c21d: each flush is a new one, so Solid's loop detector never fires). Now `rx-declare` writes no `handler` where a callback is delivered in a microtask — a promise's reaction, `queueMicrotask`, a `MutationObserver`'s, what follows an `await` (compiler/words `place.rs`: such a proof is marked, and one on any path refuses the word; the draft format is 21, so drafts written under 20 are written again) — and default-deny counts the callback in the run: c21d is EFFECT_WRITES_OWN_SOURCE from both checkers, and its message says that a promise's reaction or what follows an `await` is not later. std's `soon` (`queueMicrotask`) and `onMutation` (a `MutationObserver`) no longer say `handler` (std/src and the three copies under examples/). No second word: what is left is a person who writes `handler` by hand on such a parameter, which states what is not so — the MO-10g word's meaning is "after this run" for C-3 (02 C-3), and the message says so where it offers the word. **Since 2026-12-01 (02 C-3c) that false word is a named run-time error too:** `export fn nextTick(f: handler () => void): void` over a promise's reaction, `effect (n) { nextTick(() => { n := n + 1 }) }` — until then a hang in both builds with no message in either (Solid's count never fires: each flush is a new one) — opens, rests at 2000 and reports `EFFECT_LOOP [C-3c] main.rx:4, effect (n)` twice, in both builds (`compiler/test/loops.mjs`, *W-false-handler*). The word is still false, and nothing checks it where it is written: what changed is what the run does with it | 02 C-3, 10 SV-7a, 09 MO-8v |
| R9 | a class instance's own method that changes it, called on what a source holds (added 2026-11-30, from the fourth review's N4-8: `st.c.inc()` in a field, `c.inc()` at the root — the view keeps the old frame, and nothing is said) | **kept.** ST-1 makes every such instance a leaf the store serves as it is (R3-4), so the field form no longer draws Solid's `STORE_WRITE_OUTSIDE_SETTER` either. *Why kept:* the checker sees a method that answers nothing, called on a value a source holds — the shape of `el.focus()` on an element a `ref` put in a source and of `player.play()`, which are correct and common; a Map's, a Set's and a Date's mutating methods are refused because their names say what they change (W-1a), a class's names say nothing, and no declaration word says it. The ways to write it are said in ST-1: a new value (`c := bumped(c)`), or the object kept in an equation | 06 ST-1 |
| R10 | ~~in production, a helper's change in place lands in the store's own data, unseen by the view~~ **closed 2026-12-01** (lending, step 1) — in production, a helper's change in place lands in the store's own data, unseen by the view (added 2026-12-01, from the sixth review's N6-4) — `addTo({ list: todos })`, `reverseIt(props.items)`, `todos.forEach(tagRow)` where the JS fn pushes into, reverses or edits what it was lent | **closed 2026-12-01** (09 MO-10i, *Lending, step 1*): what a JS fn is handed is a copy of its own of Solid's plain value, in both builds, so a change it makes in place — in the call, or later to what it kept — is in its copy and never in the store's data. *Measured* (`compiler/test/lending.mjs`, its last section: `addTo({ list: todos })`, `reverseIt(props.items)`, `rows.forEach(tagRow)`, `let t = rows[0]; tagRow(t)`, then the store's data read raw by the next lend; Chromium): **production, before** (eef62e69): the view keeps `a \| a,b,c \| a` and the data holds `todos: a,x`, `names: c,b,a`, three pushes in the row, the helper's counts 3, 4; **production, after:** the view and the data are as they were, the helper's counts 2, 2, nothing on the console; **development, both:** each call is the guard's error naming the helper, the view and the data as they were. *What the entry said in its "why kept" did not hold against a measurement:* the larger part of what a lend cost is the walk, not a copy — `deep(store)` subscribes the caller to every row before it snapshots, which a handler does not need. With `snapshot` where nothing tracks and a copy for the callee, a handler's lend costs about half of what it did — the source given, at 1,000 / 10,000 / 50,000 rows, 0.77 → 0.40, 8.8 → 4.3, 46.8 → 25.1 ms a call; an equation over the source 0.89 → 0.55, 9.3 → 5.5, 46.5 → 31.4; `todos.map(format)` 1.00 → 0.60, 10.9 → 7.0, 60.1 → 39.0 —; an equation over a JS fn, where `deep`'s walk is needed and the copy is added to it, costs about a quarter more: 0.70 → 0.85, 8.0 → 9.8, 43.0 → 55.7 ms a computation (Chromium, Solid's production build, eef62e69 against this, 21 samples a way, three takes a side run by turns, 1-minute load 7–12; 09 MO-10i has the method). *What changed for a correct program, measured:* a row a helper answers as it was given, written to a second path (`st.cur := same(st.rows[0])`), is a row of its own in both builds; before, it was the store's own row — one object under two paths — where that row had never been written, and a copy where it had (09 MO-10i). *Not closed by this:* R13 (an equation's own list is no store). **The entry as it was kept:** What a JS fn is lent is Solid's plain value (`deep`), which is the store's own objects where nothing was written since (Solid's documented contract for `snapshot`/`deep`), so the production build hands the helper the store's data and its change lands there behind the store's signals. *What a user sees, measured* (r6/re5s/g05, g07, r6/s/L2, production build): the view keeps the old frame (`a`; `a,b,c`), and the next thing that reads the raw data — a lend, a save, a `postMessage`, a `structuredClone` — sees the change (`a,x`): **data that is sent or persisted differs from what the view shows.** A later functional write that rebuilds the list from the signals hides it again. *How it is found:* the development build throws at the call, naming the helper, the argument and the place (`tagRow(…) changed what it was given — the rows it was called with, at [0].tags (its length 0 → 1): …`), with the write to make instead (`let v = [...xs]; f(v); xs := v`, or a `draft` parameter). *Why kept:* a copy at every call in production costs a row's copy for every row lent (the plain value is Solid's, at about 1 µs a row, 09 MO-10i); plain Solid with `snapshot(store)` does the same. *Not told in development either:* a change to an equation's list nested in a record written at the call (`{ list: sorted }`, 09 MO-10i *The call's own record*) | 09 MO-10i |
| R11 | an event dispatched where C-3's run does not look (added 2026-12-02, from the seventh review's N7-4 and the sixth review's E2): a listener the apply adds (`$1.addEventListener("ping", () => { n := n + 1 })`), its event dispatched in the same apply inside a JS helper (`emit($1, "ping")`, r6 E2) or inside an action of the same module the apply calls (`action fire() { el.dispatchEvent(…) }`, r7/s/T-later/T07), writing what the effect reads | **kept — the static half; at run time a named error since 2026-12-01 (below).** *What a user saw, measured* (the seventh review, Chromium): both checkers and rx-tsc accept it; Solid's **development build** reported "Potential Infinite Loop Detected"; the **production build hung the tab** (the navigation never reached "load" in 30 s). *Why kept:* the dispatch the run counts is the apply's own call of a method that dispatches at once (`names::sync_dispatch`: `dispatchEvent`, `click()`, `focus()`, … and, since 2026-12-02, a popover's `showPopover`/`hidePopover`/`togglePopover`); a JS helper's body is not read (a declaration says what a fn is, not what it dispatches: R7's class), and an action's body would be read for its dispatches only to catch an apply that adds a listener and fires its event through one more name — a loop plain Solid makes the same way, and that the same apply written out is refused. *The spelling that avoids it:* the work the listener does is the action's, called where the event is fired; or the listener is added once (in a `ref` callback, or an effect on the element alone) and the event fired from a handler **Since 2026-12-01 (02 C-3c): a named run-time error in both builds, no longer a hang.** *Measured* (`compiler/test/loops.mjs`, both programs): the page opens, the view rests at 2000, and `EFFECT_LOOP [C-3c] main.rx:5, effect (n, el)` (the helper's dispatch; `main.rx:6` for the action's) is reported twice. *What is still wrong:* the run is still a mistake, now a reported one — the checkers accept the program, the state it is left with is where the loop was stopped (a counter at 2000) and not a value the program meant, and the effect is not run again while its component lives. | 02 C-3, C-3c |
| R12 | a popover's `beforetoggle` run by the module's own markup handler (added 2026-12-02, from the seventh review's N7-4: r6 E3, r7/s/T-later/T14): `effect (open, n, el) { if ($0) { $2.togglePopover() } }` beside `<div popover onBeforeToggle={() => { n := n + 1 }}>` | **kept, and narrowed — the static half; at run time a named error since 2026-12-01 (below).** `showPopover`, `hidePopover` and `togglePopover` fire `beforetoggle` in the call, and are now on the dispatch list: a `beforetoggle` listener the same apply adds is part of the run, as for `click()` (both checkers; ref/spellings.ts). *What a user sees, measured* (the seventh review, Chromium) for the markup handler: both checkers and rx-tsc accept it; the **development build** reported "Potential Infinite Loop Detected"; the **production build hung the tab** (until 2026-12-01). *Why kept:* it is R2's class — a handler of the view that the apply's call runs at once, as `btn.click()` runs the button's own `onClick` (r5/s/c02) — and counting the view's handlers in the run would refuse the popover people write (r7/s/T-later/T13: `effect (open, el) { show/hide }` with `onBeforeToggle={(e) => { open := e.newState == "open" }}`, which converges and works in both builds: its write is equal the second time, and C-3 does not read a write's value). *The spelling that avoids it:* the handler writes what follows from the event (`open := e.newState == "open"`), not a count **Since 2026-12-01 (02 C-3c): a named run-time error in both builds, no longer a hang.** *Measured* (`compiler/test/loops.mjs`): the click returns, the count rests at 2000, later clicks answer, and `EFFECT_LOOP [C-3c] main.rx:5, effect (open, n, el)` is reported twice (naming `n` as the input that moved); the popover that converges (T13) is unchanged and says nothing. *What is still wrong:* the run is still a mistake, now a reported one — the checkers accept the program, the state it is left with is where the loop was stopped (a counter at 2000) and not a value the program meant, and the effect is not run again while its component lives. | 02 C-3, C-3c |
| R13 | a helper's change in place to an equation's own list: untold in development where the list is nested in a record written at the call, and in production also where it is given alone (added 2026-12-02, from the seventh review's N7-5 and the sixth round's own "given up"): `addTo({ list: sorted })`, `sorted = names.toSorted()`, where `addTo` pushes into `o.list` | **kept.** *What a user sees, measured* (r7/s/N4-eq-in-literal, Chromium): no message in either build; the view keeps `a,b` while the equation's array holds `a,b,x,x`, until the equation is computed again (a write of `names`), which drops the change. *Why kept:* the development guard reads what a call's own record holds of a store (N6-3: a list or a record written at the call is the call's own, and a helper may fill it in — `send({ rows: todos, opts: {} })` filling `opts.tries` is correct); an equation's value is the memo's own array, not a store's data, and reading every value an equation nests in every literal at every call, before and after, costs a snapshot of each and would have to tell a helper's fill-in from a change. The equation given alone (`addTo(sorted)`) is the guard's error, as before. *The spelling that avoids it:* give the helper a copy (`addTo({ list: [...sorted] })`), or derive the extra rows as an equation **Read again 2026-12-01, with lending step 1 (R10's closing): still open, and wider in production than the entry said.** An equation's own list is no store, so the copy a callee is now handed of a store's value does not reach it. *Measured* (Chromium, eef62e69 and after, the same): the nested form is as above in both builds (`lit 3`, `lit 4`); **the equation given alone, `pushTo(sorted)`, is the guard's error in development and in production is lent the equation's own array** — the helper answers 3, then 4, the view keeps `a,b` — which no entry said (R10 named a store's data). *Why still kept:* closing it at the call needs the emitter to say, for each field of a call's record and each argument, that it is an equation's value and not a list the callee may fill (`send({ rows: todos, opts: {} })`), in both emitters and the three runtimes; a copy of every value made from the state would also copy a list the handler made to be filled (`let v = [...xs]; f(v); xs := v` was kind `e` too; since 2026-12-01 a local written out like that is told apart — the guard's own fix, below — but an equation's array is still not). Not cheap, so not taken with this step. The spelling that avoids it is the same: give the helper a copy (`pushTo([...sorted])`) | 09 MO-10i |

What remains, then: 3 (one identity, by design), 8 (writing through a found row: two other forms exist), the
uncovered halves of 1 and 2 (production keys; a `pure` row the probe's arguments do not refute), 6's draft half,
DEV-8f's three, R1 (a library context a draft does not prove: unchecked, now said by a note), R2 and R3 (an effect loop through a handler prop, or through another module's action: accepted by the checkers; at run time a named error, `EFFECT_LOOP`, in both builds since 2026-12-01 — until then Solid's development build reported it and production hung), and since 2026-11-30 R4 (a getter inside data JavaScript handed a source), R5 (a row changed in place by another component's call; its second half, a JS fn given a local, was stale and is R10's, closed), R7 (a write JavaScript makes: a signal pair a JS module made, a query client's `setQueryData` — `EFFECT_LOOP` at run time), R8 (a declared `handler` that JavaScript calls in a microtask — closed 2026-12-01; a `handler` written by hand where it is not so is `EFFECT_LOOP` at run time) R9 (a class instance's own method that changes it, on what a source holds), ~~and since 2026-12-01 R10 (in production, a helper's change in place lands in the store's data, unseen by the view)~~ (R10 closed 2026-12-01: the callee is handed a copy), and since 2026-12-02 R11 (a dispatch in a JS helper or a same-module action — `EFFECT_LOOP` at run time), R12 (a popover's `beforetoggle` run by the view's own handler — `EFFECT_LOOP` at run time) and R13 (a helper's change to an equation's list nested in a call's record, untold in development; in production also the equation given alone). `ref/mutants`' list of failures is empty.

**Limit 3, re-checked on `@kobalte/core` 2.0.0 (2026-11-29).** The red the record kept for it — Solid's development
build warning `STRICT_READ_UNTRACKED` when Kobalte's Select is given a store row as its `value` — is gone, and was
Kobalte's read, not the one identity: `SelectBase`'s effect called `selectionManager.setSelectedKeys` in its callback,
which reads the collection; kobalte#786 (d40f260, 2026-11-23) wraps it in `untrack`. `bench/tasks/kobalte-select`
(restored from 23395991^, its `known` entry removed) runs green, "no console errors or warnings" included, on 2.0.0
and on the solid2 build at 9c237a06 (which already has #786). Positive control: with that one `untrack` taken out of
2.0.0's dist (`dist/select/CfEW7KfH.js` and `FaLJFvQd.jsx`), the same run fails with the warning. The design
decision stays as written (a structured source keeps one identity; ST-2a): what changed is that no benchmark task
needs it as a reason any more.


**2026-12-02 (fix round I, the seventh review's blockers).**

- *N7-1, a field of an options record:* it carries its declared word as a parameter does (09 MO-10g). Until now a
  field typed to answer nothing was a handler with no word, and r7/s/N5-record-callback (`effect (n) {
  watchRecord({ onChange: (v) => { n := … } }) }`, rx-declare's own draft) was accepted and hung the production tab;
  it is EFFECT_WRITES_OWN_SOURCE from both checkers and rx-tsc now, its message naming the field and the word where it
  is written. Priced over the benchmark (39 tasks): one good program needed the word (`query-mutation`'s `onSuccess`,
  21 → 24 hand-written words in that task; 425 → 428 in all), and a coverage entry's existing word is needed now
  (solid-codemirror's `onValueChange: handler`); ref/census.ts over the 1,865 programs of the scenarios and examples,
  against c8b8f4fc's record: 0 newly refused, 0 newly accepted, 0 other changes (2 added: S-surface-23).
- *The `instantiates` b09b used* (`extend fn getInput instantiates`, accepted, and the form's input never stored): the
  word is the person's claim (MO-8r), and the checker did what it says — the call is made once, where it is bound, and
  what it answers is what it answered then. `getInput` makes nothing; it reads the form's state, so its answer is a
  snapshot. That is a word that states what is not so, not a rule of the checker that is wrong: plain Solid's `const
  input = getInput(form)` in a component body is the same snapshot. What was wrong is the message, which printed the
  word first for a call whose answer is only read; it now leads with `import pure` there and says that `instantiates`
  calls it once and never again (IO_IN_REACTIVE, both checkers). A check that the word is true is rx-verify's, which
  cannot load Formisch's module on the server (UNMEASURED, as in the review).


**2026-12-04 (fix round K, re-check 9's blockers).**

- *R9-1, closed:* `x = new C(…)` over an `instantiates` class row is constructed in both emitters (10 SV-7a). The
  instance path (`__rt.inst`) still gives a JS import's arguments as untracked values, not lent (MO-10i lends the same
  argument where the call is no instantiation): kept as it was, since lending there would change what every
  instantiating primitive of the benchmark is handed (a store's own object for a plain copy); not met by a review.
- *R9-2, closed:* `...args` in an `extend` row, a list's items under the parameter's word, the project's own row printed
  where the word goes, a row's side, no `pure` for a `draft` row (09 MO-8y, MO-10g).
- *R9-3, closed by origin (02 W-1a) and by message:* what a JavaScript class instance's method answers is JavaScript's; a
  closure where a handler is taken is imperative scope whatever its body; ACTION_CALLED_IN_OWNED_SCOPE in a closure given
  to a JS fn prints the parameter's word. *Decided, not a word:* a closure that answers a closure that writes (an undo
  history's source) has no row word; its message prints a helper module (09 MO-10g), and the history draft keeps the
  list form (MO-8v). *Kept:* a field of a class instance changed in place (`pad.items.pop()`) is read as a path of the
  source, as before — conservative, not met by correct code in a review.
- *R9-4, closed in the messages:* INSTANTIATION_NOT_BOUND prints `new` for a construction, IMPORT_ROW_MISMATCH `class`
  for a class's row, WRITE_TO_NON_SOURCE's helper its `.d.ts`, and the PARSE for `new C<T>(…)` the spelling that works.
  *Kept:* IO_IN_REACTIVE for a class still prints `import pure { C }` among its spellings; with a `handler` row already
  written for the class that import is IMPORT_ROW_MISMATCH, whose message then prints the row's word; the corpus does not
  synthesize that order (a handler first, then the io), so it is UNMEASURED there.
- *R9-5, kept:* SNAPSHOT_IN_EFFECT's advice on a module constant, DISPOSER_DROPPED not raised for a method's result, no
  dev error for a constructor's lent argument changed in place (Q04: a copy is lent, nothing is lost). Advice, or no
  loss: outside C1/C2.
- *The corpus property (99), its edges:* it synthesizes calls of fns and classes; a declared component's props (a prop's
  `handler`, `pure`), a context, and a method's own row (`toast.success`) are not synthesized yet; nor are rows of a
  package without types (rx-declare's hand rows: pasted.mjs's `*/package-without-types` cases hold them). The sample run
  uses a stand-in package that calls back on an event; what the real library does with the closure is not run.

**2026-12-05 (fix round L, re-check 10's blockers, and the classes they came from).**

- *R10-1, closed:* a path written into a source the runtime holds whole (an element's, a class instance's, a record that
  begins as `null`) is WRITE_TO_NON_SOURCE (06 ST-1), with the JavaScript helper or the whole write printed; it is no
  write of the source to EFFECT_WRITES_OWN_SOURCE, STALE_OWN_READ or C-3a. *Kept:* a source whose first value is a
  call's answer or a name's and whose type says nothing (`source el := pick()`) is read as the runtime decides it, as
  before — the checker cannot tell, and refusing would refuse correct programs whose value is a record. A path into a
  leaf inside a record (`st.when.foo := 1`, a Date in a field) stays the runtime's refusal; TypeScript refuses an unknown
  field first, and no review met a known field of one written by path.
- *R10-2, closed (02 W-1a):* RG-6's instance path lends what it gives a JS import, by origin, as a call does — this
  reverses round K's "kept" item for R9-1. A spread argument's items are lent (`k*`). `compiler/test/lending.mjs` holds
  every way a value reaches JavaScript. *Decided:* a JavaScript component's prop, a library provider's `value` and a
  `.rx` closure's answer to JavaScript are readers and stay what Solid gives (02 W-1a, the reason there).
- *R10-3, closed:* `import d, { X } from "m"` and spread arguments parse in both parsers (tree-sitter had them from TSX;
  its corpus holds them now). A spread is ARGUMENT_COUNT where a place has a rule (06 AC-1f).
- *R10-4, closed:* a method's row prints its object's import and its `extend` rows (09 MO-8t), for IO_IN_REACTIVE and
  IO_IN_FN.
- *R10-5, closed in rx-declare (09 MO-8l, draft format 24):* a small-letter type name is named by its module; `export =`
  of a value is the `default` row; what a draft leaves out it says.
- *R10-6:* SNAPSHOT_INITIALIZER on a constant with no closure, and SNAPSHOT_IN_EFFECT on an instance made once: closed
  (02 E-4). *Kept:* STALE_OWN_READ in a `catch` whose `try` threw before the write is still flow-insensitive (cheap to
  satisfy, as the review said). CALL_AT_TOP for a library's setup: the guide says it (an equation, `ready = await
  i18n.init(…)`, or a `.js` module imported for its effect).
- *The classes (A–D), measured:*
  - A — `ref/syntax/run.mjs`: 239 forms (115 from 768 code blocks of 147 packages' documentation, 124 written out),
    421 instances; bare PARSE 94 instances of 57 forms at 9330f456, 0 now (245 read, 176 refused printing the .rx
    spelling, the parsers agree on all). *Open:* what a refusal prints is checked to be a spelling, not that the
    spelling is accepted when pasted (that is corpus.mjs's and pasted.mjs's ground for the declaration codes; for these
    parse forms it is UNMEASURED). `f?.()`, `x!`, destructured parameters are refused with a spelling, not read: reading
    them is a language change left for its own round.
  - B — `compiler/test/corpus.mjs`: 7,868 trials (4,626 in round K), 6,608 met; codes met 4 → 8 (+ IO_IN_FN,
    INSTANTIATION_NOT_BOUND, SNAPSHOT_ARGUMENT, WRITE_TO_NON_SOURCE), over method rows, `fn` bodies, component callback
    props, packages without types (24, one a package) and class instances' fields; on 9330f456's checkers 1,011 failed,
    0 now; Chromium sample 64/64. *Not synthesized yet:* CONTEXT_NOT_FOUND (a hook read where no library provider is:
    its fix is a component of the app's own under the provider, which no applier writes), REF_PART_CALLED, NOT_EXPORTED,
    IMPORT_ROW_MISMATCH's order after a `handler` row (round K's item), MUTATION_IN_PLACE through `draft` rows.
  - C — `bench/drafts-complete.mjs`: 7,020 exports of 180 modules (128 drafts the benchmark writes, 52 for packages it
    installs and imports nowhere; the runtime and build tools set apart): exports with neither a row nor a reason 93 →
    66; the 66 are @tiptap/core's command names that tsrs lists and does not resolve (62) and graphql's nullable
    function fields in a structural result (4) — recorded as the ratchet's start, both outside what any program of the
    benchmark imports.
  - D — `compiler/test/lending.mjs`: 101 checks, each way × `peek(source)`, an equation, a record around a source, both
    builds; 28 of the 61 it can run fail on 9330f456 (every instantiates case), and its spread programs do not parse there.

### Round L / re-check 11 (2026-12-01, d97e90e4) — the final round

Re-check 11 (`d97e90e4`) found no (a) hole: C1 passes with one (c) item, C2 passes on apps (0 of 8 fresh apps, 1 of 9
with the luxon probe) and fails its message clause in three places, C3–C5 pass. By the agreed rule the project stops
here: the two cheap items were fixed in the final round, and every other item is kept below. Each entry says what the
user sees, the way through, and why it is kept.

**Fixed in the final round.**

- **K-1, a factory's object in a call-initialized source, written by path** (`source h := makeWidget()`, the fn
  answering a class instance its row types by an interface, then `h.field := v`): it threw "a path write to an atomic
  source", at mount (`REACTIVITY_HALTED`) in an effect. Fixed in the runtime (06 ST-1, *What a factory answers*): the
  property is set on the object and the source counts as changed. Not in the checkers: an interface and a `.d.ts`'s
  record alias are the same opaque name to both, and refusing the first refused the second (compiler/test/pasted/b09's
  `source wizard: Wizard := loadWizard()`, a record written by path, correctly). `compiler/test/confined.mjs`, with
  d97e90e4's runtime as the control.
- **M-1, IO on a class's static method printed a row that cannot be written** (`DateTime.fromISO(s)`, `Decimal.max(a,
  b)`): the message prints `import pure { DateTime } from "luxon"` and, where the draft rows the class, `extend pure class
  X` (09 MO-8t, *A class's static*). `compiler/test/pasted.mjs`'s `io/class-static/*`.

**Kept.**

- **K-2: a function written into a source is applied as an updater.**
  - **What the user sees:** `x := f`, where `f` is a function (a cancel, a burst, a callback), calls `f(previous)` and
    stores its result, as Solid's setter does. rx-tsc refuses it when `f` is typed (TS2345, W-6). It is accepted, and
    wrong, when `f` is `any` (an untyped package). Where `f` is a library's function type against the updater type
    (canvas-confetti's), rx-tsc's TS2345 carries no W-6 hint.
  - **Workaround:** write `x := () => f`.
  - **Why kept:** it is W-6, the updater form, which is plain Solid's `setX(fn)`; with `any` there is no type that says
    `f` is a value and not an updater, and plain Solid does the same there.
- **M-2: a field written on an `instantiates` equation is refused with no fix printed.**
  - **What the user sees:** `w = makeWidget()` (instantiates), then `w.field := v`. The message is only "w is an
    equation: only sources are written".
  - **Workaround:** a `.js` helper that sets the property, called as `setField(w, v)` — the helper WRITE_TO_NON_SOURCE
    prints for a source that holds an element.
  - **Why kept:** uncommon (r11's S02e is its only sighting), the refusal is right, and the final round was limited to
    K-1 and M-1.
- **M-3: a `fn` with a destructured parameter is a bare PARSE.**
  - **What the user sees:** `fn len({ x, y }: P) => …` gives "PARSE param near '{ x, y }…'", with no spelling.
  - **Workaround:** take the record whole, `fn len(p: P) => Math.hypot(p.x, p.y)`. A closure's pattern parameter prints
    this itself.
  - **Why kept:** `ref/syntax`'s forms put a pattern parameter on arrows and components, not on `fn`, so the ratchet
    did not reach it; the workaround is one edit; out of the final round's scope.
- **M-4: `while` whose body writes gets a misleading message.**
  - **What the user sees:** `while (c) { x := x + 1 }` gives ASSIGNMENT, suggesting the `x := x + 1` already written.
  - **Workaround:** .rx has no `while`. Loop over the steps,
    `for (const i of Array.from({ length: n }, (_, k) => k)) { … }`.
  - **Why kept:** `while` is a documented limit of the language (language.md), and `while (a) { f() }` prints the right
    text; only a body that writes is read as a record first. Rare.
- **K-3: module-level library setup binds a name.**
  - **What the user sees:** `marked.use({…})` or `Decimal.set({…})` at the top is CALL_AT_TOP.
  - **Workaround:** `configured = marked.use({…})`, with `import pure { marked }`. The equation runs once at module
    load. Or do the setup in a `.js` module the app imports.
  - **Why kept:** a module's top level holds declarations (CALL_AT_TOP's rule), and the printed route runs (r11 f08's
    `breaks: true` takes effect); the unread name is cosmetic. R10-6's open note.
- **S-1: Kobalte 2's Slider warns STRICT_READ_UNTRACKED in development.**
  - **What the user sees:** the same warnings plain Solid shows, plus one for `value.length`, because the array is a
    store in `.rx`.
  - **Workaround:** none needed. It is the library's, and silent in production.
  - **Why kept:** the read is Kobalte's own, inside `<SliderRoot>` (3 warnings in the plain-Solid control); the extra
    one follows from ST-2a (a structured source is a store), which is by design (limit 3).

**Open items of fix round L, kept.**

- **L-A1: the syntax ratchet does not paste.**
  - **What the user sees:** for a JavaScript form `.rx` refuses (`ref/syntax`: 176 instances refused with a spelling,
    0 bare), the printed `.rx` spelling is checked to be a spelling, not to be accepted when pasted. A printed spelling
    that does not compile as written is possible there, though none has been found.
  - **Workaround:** the form's `.rx` spelling in guide/language.md.
  - **Why kept:** pasting 176 forms needs an applier per form; the declaration codes, where the fresh apps met their
    refusals, are pasted by corpus.mjs and pasted.mjs. UNMEASURED for the parse forms.
- **L-A2: `f?.()`, `x!` and destructured parameters are refused with a spelling, not read.**
  - **What the user sees:** a refusal that prints the `.rx` spelling (an explicit test before the call, no `!`, the
    record taken whole), for forms TypeScript accepts.
  - **Workaround:** the printed spelling.
  - **Why kept:** reading them is a language change (both parsers, both emitters, the spec), left for its own round.
- **L-B: corpus.mjs does not synthesize every declaration code.**
  - **What the user sees:** nothing different; what is untested is whether the printed fix pastes, over every row of
    the benchmark, for CONTEXT_NOT_FOUND (a library hook read where no provider is), REF_PART_CALLED, NOT_EXPORTED,
    MUTATION_IN_PLACE through `draft` rows, and IMPORT_ROW_MISMATCH after a `handler` row.
  - **Workaround:** the messages print their fix in words or a spelling (pasted.mjs holds a case or lists the code
    OPEN with why).
  - **Why kept:** CONTEXT_NOT_FOUND's fix is a component of the app's own under the provider, which no applier writes;
    REF_PART_CALLED needs a second module; NOT_EXPORTED's row is the person's (what the export is).
- **L-C: 66 exports with neither a row nor a reason** (`bench/drafts-complete.mjs` on the repository: 7,020 exports,
  6,914 rows, 40 reasons; re-check 11's workspace, with its extra packages: 7,157, 7,051, 40).
  - **What the user sees:** importing one of them (62 of @tiptap/core's command names, which tsrs lists and does not
    resolve; 4 of graphql's nullable function fields in a structural result) finds no row in the draft.
  - **Workaround:** a row written by hand in `rx-types/<package>.d.rx`.
  - **Why kept:** none is imported by a program of the benchmark or a review; resolving them is tsrs's. The 66 are
    recorded as the ratchet's start, so the count cannot grow.

### 2026-12-01, after the review: the design study's roadmap items 1 and 2

The design study of these limits (2026-12-01, on `eef62e69`) grouped them by cause and prototyped two runtime changes.
Both are now in the runtimes, with their tests; nothing in a checker changed, and no program is newly refused or
newly accepted.

**1. The effect-run breaker (02 C-3c).** R2, R3, R7, R11, R12 and a `handler` written where it is not so (R8's
remainder) were, at run time, "production: the tab hangs". Each is now a named error in both builds: `EFFECT_LOOP
[C-3c] <module>:<line>, effect (<inputs>): …`, on the page's `error` event, with the page left answering. The entries
above say what each program shows now.

- **What is still wrong.** The run is still a mistake — now a reported one. Both checkers accept these programs as
  before, so nothing is told before the program runs; what the page shows after the loop is stopped is where it was
  stopped (a counter at 2000), not a value the program meant; and the effect is not run again while its component
  lives. The static half of each limit is kept for the reason its entry gives.
- **What a correct program can meet.** An effect that is only busy — applied more than 1,000 times in one turn of the
  page because JavaScript delivered that many changes each in a microtask of its own — is told `EFFECT_LOOP` once. Its
  applies between the limit and its last value are not made, and it ends on the last value. `createApp({
  effectLoopLimit })` raises the count.
- **Not covered.** A looping effect that is a library's own `createEffect`; a loop through a timer (the page gets its
  turns: a clock, not a hang).

**2. Lending, step 1 (09 MO-10i).** R10 is closed, and R5's second half with it: what a JS fn is handed is a copy of
its own, so a change it makes in place can no longer land unseen in the store's data. R13 stays open, and its entry
now says the form that production has and development does not.

- **What changed for a correct program.** A row that a helper answers as it was given is a row of its own once
  written back (`st.cur := same(st.rows[0])`): before, it was one object under two paths where the row had never
  been written, and a copy where it had. It is a copy always now, in both builds.
- **What it costs.** A handler's lend is about half of what it was; an equation over a JS fn pays the copy on top of
  the walk it needs, about a quarter more (R10's entry has the numbers).

**Found while measuring, not changed (it is as it was on `eef62e69`, in both builds).** The write the development
guard's own message prints — `let v = [...xs]; f(v); xs := v` — is itself the guard's error in development: the local
`v` is a value made from the state (`e`) to both emitters, as a row or an equation's value is, so the guard reads it
before and after and refuses the change `f` was given it to make. In production it works for a list of primitives
(`a,x`); for a list of rows the helper is lent a list of its own around the rows' plain values, and `xs := v` writes
`v` unchanged. *Measured* (Chromium, both builds, eef62e69 and after: three spellings, `[...names]`, `[...rows]`,
`names.slice()`). Telling a copy the handler made to be filled from a value of the state is the emitters' question
(`mayHold`), the one R13 needs answered; a `draft` parameter in the helper's `.d.rx` is the
other spelling the message prints (`compiler/test/drafts.mjs` holds that form; not run again here). Outside the two
items' scope, so recorded here and left.

**Closed 2026-12-01 (the honest-words round, part A; 09 MO-10i, *The guard's own fix*).** The printed write is now
accepted and correct in both builds: a `let` local whose value where it is declared is a list or a record written
out, or a list's copy (`slice`, `toSorted`, …), and that nothing writes again, is the handler's own container — lent
as itself, with what it holds of a store put in it as its own copy, and not read by the guard. *Measured*
(`compiler/test/pasted.mjs`, *the development guard's own printed fix*: the message taken from the page, its spelling
pasted for `pushTo(names)` and `pushTo(rows)`): before (60e12a5e), development `b,a | 1` with the guard's error twice,
production `b,a,x | 1`; after, `b,a,x | 1,9` in both builds and nothing on the console. The three spellings measured
on eef62e69 (`[...names]`, `[...rows]`, `names.slice()`) give `b,a,x | 1`, `… | 2`, `b,a,x,x | 2` in both builds.
*Still open:* R13 — an equation's own array is no container the handler made, and is lent as before.

### 2026-12-01, the honest-words round: roadmap item 3 of the design study

The design study's third root, *trust*: a `.d.rx` word a person writes (`handler`, `listener(…)`, `instantiates`,
`pure`, `import pure`) is believed by both checkers, and a false one does its harm at run time. Three changes (09 MO-15);
no program of the census is newly refused or newly accepted (1,867 programs, 2,104 with the benchmark's: 0, 0, 0 other
changes against 60e12a5e).

**1. A false word is told the first time it matters, in a development build (MO-15a, `FALSE_WORD`).** Each JS import
whose row says one of those words is bound through `__rt.word`, which in production answers the function itself (no
check, no cost a call) and in development watches each call: a `handler`/`listener(…)` callback called before the fn
returns from an effect's apply or where the component is made; an `instantiates` call made while a computation tracks,
or given something live that answers a value or plain data (a frozen reading); a `pure` fn whose first three calls,
made twice, answer otherwise (and the lend guard's error names `pure` when such a fn changes what it was lent). A
drafted row's words are rx-declare's, proven by the code, and only `import pure` is watched of it. *Measured:*
`compiler/test/words-dev.mjs` — 8 false words of 7 kinds told once each in development with the named message,
production unchanged, 6 twins silent in both builds; on 60e12a5e 0 of 8 told. r7–r11's 49 apps in both builds
against 60e12a5e: one `FALSE_WORD`, on r7's b09b (the review's false `instantiates` on Formisch's `getInput`, whose
input was never stored), and nothing else different (a signature pad's pixel count and a debounced search's
intermediate frame vary run to run on both sides). Cost: production none a call; development about 8–10 ns more a
call of a worded fn, and a `pure` fn's first three calls twice.
- *What it changes for these limits.* R8's remainder (a `handler` written where it is not so) is told at its first
  call in development, naming the row, before it loops (`EFFECT_LOOP` is still the production backstop); review 7's
  b09 class (a false `instantiates`) is told in development; a false `pure` is told where its answers differ.
- *What is still wrong.* It is a run's check, not a proof: a word whose falsity no call of the run shows (a callback
  called later but within the same apply through another call; `instantiates` called again by JavaScript; a `pure` fn
  that differs only on inputs the first three calls did not have) is still believed. `uses(c)` and `provides(c)` are
  not checked here (shared declarations, below, are the way past them). Production checks nothing, by design.
- *Found while measuring, fixed before pushing:* the first wrapper was a function of its own and lost what an import is
  besides a function (`marked.parse`, `Decimal.set` under `import pure`: r11's f03 and f08 crashed in development) — it
  is a `Proxy` now; a `pure` claimed by an `extend` row on a store factory (`createStaticStore`, the benchmark's
  primitives-state) was compared inside the equation's computation and subscribed it to its own store — the second
  call and the comparison are untracked now; a `pure` fn that rejects was called twice (a second unhandled rejection) —
  a promise is not called again; drafted rows' `instantiates` (`useSubmissions`) and an id hook answering a string
  (`useTicket`) were told — drafted rows are not watched, and a value is told only where something live (a store, an
  instance, or a record holding one) was given; a primitive declared `pure` with a `ref` result (`createWatcher`) was made
  twice, with two cleanups — a `pure` row that instantiates is not called twice; a server fn's wrapper kept its
  module in the client's bundle — server rows are not wrapped.

**2. A count of what a program rests on (MO-15b).** `rx-tsc` prints `words: N claimed, M proven (P read from the code by
rx-declare, V held by rx-verify's record)` wherever a word is claimed, and `--rx-words` lists each claimed word with its
file and line. *Measured* (the counter over both trees): the benchmark's 39 tasks, 131 claimed and 9 proven → 121
claimed and 152 proven (71 read from the code, 81 held by rx-verify's records: the shared declarations' words); the
r7–r11 apps (49), 66 claimed and 2 proven, unchanged — 43 of the 66 are `import pure` (valibot's builders, marked,
dompurify, decimal.js…), 14 `instantiates`, 5 `pure`, 4 `handler`.

**3. Shared, verified declarations (MO-15c).** `declarations/solidjs__router` and `declarations/tanstack__solid-query`
(`@rx-types/…`): rx-declare's draft with the context words rx-verify holds by running — 14 `uses(router)` and
`createRouter`'s `provides(router)`, all held; `QueryClientProvider`'s `provides(queryClient)` and six hooks'
`uses(queryClient)`, held. Not written, with why (`declarations/shared-not-held.json`): `uses(queryClient)` on
`useMutation` and `useQueries` (a mismatch: they read the client later), `handler` on `useMutation`'s `onSuccess` (the
probe's act was not reached). R1 is closed for these two packages: a hook outside its provider is `CONTEXT_NOT_FOUND`
with no word of the program's (`words-dev.mjs`, *R1*; accepted on 60e12a5e). The benchmark's hand-written words 428 →
398 (file-routes, router-revalidate and start-mode need no router declaration of their own; the router-data and query
tasks keep what the shared declarations do not say, and the provider rows their own probes need).
- *Which packages, and why not more.* Usage over the benchmark and r4–r11's apps: valibot 9, `@formisch/solid` 8,
  `@solidjs/router` 7, `@kobalte/core` 6, `@tanstack/solid-query` 4, `@tanstack/solid-router` 4. rx-verify never
  holds `pure` (a run only refutes it), so valibot's builders cannot ship as verified, nor Formisch's `createForm`'s
  `instantiates`; Kobalte's words are props whose default is already `handler`.
- *Found while measuring, fixed:* a `handler` refusal on a row of a declaration under `node_modules/` (a shared one,
  or a package's own) printed the row's file below `node_modules/` to edit; it prints the word said over it now,
  `extend fn f(x: handler)` in `rx-types/<spec>.d.rx` (MO-8y), as the `io` message did — the corpus over the shared
  rows, 665 trials, 665 pasted and accepted.
- *Kept, said:* a shared declaration rots as its package moves — each is pinned, its record names the version, and
  `rx-tsc --rx-strict` refuses a row whose record does not hold (two rows have a claim rx-verify could not run:
  `createRouter`'s and `serverRouteComponent`'s placement, which needs a scene in the probe — a strict project that
  imports the router is told `UNVERIFIED_ROW` there; the query declaration has none). rx-verify, run over a
  project's own declaration, shows a context only through a provider row of the same file (a probe's own import of the
  package is another instance of it under rx-verify's loader), so three benchmark tasks keep a restated provider row.

### 2026-12-01, the re-ask audit (09 MO-15d): roadmap item 1 of the `pure` study

FABLE-PURE.md's first recommendation. The honest-words round's *what is still wrong* named a `pure` fn whose falsity
the first three calls do not show; the study measured the commonest form of it — an answer that changes later for the
same arguments (configuration another export writes: date-fns, marked, decimal.js, dayjs, culori, i18next; or a mutable
instance: a chess board) — and MO-15a sees none of it. A development build now asks again, after the page has had a
turn, what rests on a claimed `pure` call and tells `FALSE_WORD [MO-15d]` when it went stale.
- *What it changes.* Every `pure` claim that stays a claim (the study's 43 sites: 19–43 of them, by how much the
  analyser of its item 2 will prove) moves from *silent if false* to *told when it goes stale while the page is
  watched*: `words-dev.mjs` tells 7 of 7 stale programs (0 on 7ef57a24) and keeps 6 true twins silent; over the r7–r11
  apps one new tell, true (b11m-msg's `import pure` over a primitive), and none on a correct app.
- *What is still wrong.* It is a run's check: a claim that is false but goes stale only for inputs the run never had,
  or only while nobody looks, is believed; a method of a claimed import called in a view (`{marked.parse(s)}`) is not
  asked again (only in an equation), nor a claimed instance's field read in a view; an instance a claimed *fn*
  answered, changed in place and read by another equation, is not seen (only a constructor's instance is watched
  through its reads). Production says nothing, by design: the stale page
  is the production build's as before, and the fix is still the program's (the word off, the answer kept in a source
  that the handler which changes the configuration writes again). Items 2–4 of the study (the ownership analyser, the
  weaker word and positions, the signals for configuration and instances) remain open.

### 2026-12-01, shared declarations of Solid hooks (09 MO-15c): the `pure` sites that were primitives

FABLE-PURE.md §3 and §5: among the 43 `import pure` sites of the r7–r11 apps, two name a Solid primitive or hook, not
a function — r10's e02 `import pure { useTranslation } from "solid-i18next"` and r7's b11m `import pure { persisted }`
(the app's wrapper of `@solid-primitives/storage`'s `makePersisted`) — and three hand-written `pure` rows say the same of
wrappers: b03's and b11's `persisted`, r9's d06 `undoable` (over `@solid-primitives/history`'s `createUndoHistory`).
Every other site is a function (valibot, culori, d3-zoom's `zoom`, Formisch's `getInput`, which reads only the store it
is given, micromark, date-fns, marked, `loadWizard`) or an instance (i18next, dayjs, decimal.js, DOMPurify).
- *Shipped:* `declarations/solid-i18next` — the draft, with `instantiates` on `useTranslation`, `useLanguage`,
  `useI18n` held by rx-verify (with no owner Solid reports the context read), record and probe beside it. No context
  word: `uses(i18next)` on the hooks is a mismatch (no provider: they run on the global instance), and on `<Trans>` it
  held only because the probe's global instance is uninitialized — the package's README uses it with no provider, so the
  word would refuse a correct program; `provides` then checks nothing. `declarations/shared-not-held.json` lists the five.
- *Not shipped, and why (shared-not-held.json):* `makePersisted` takes a Solid signal and `createUndoHistory` a source
  that answers a writing closure; `.rx` has neither to give (MO-8r, MO-10g), so a program calls each through a module of
  its own, and neither shows `instantiates` (called with no owner, Solid reports nothing). Their wrappers need no word:
  `export fn persisted(…): [ref T, (v: T) => void]` is io, called once where the component is made. The `pure` was
  false (MO-15d told b11m) and was taught: guide/libraries.md's example row and the undeclared-module message both
  offered `export pure fn`. Both now say the io row (the message where the call is bound where the component is made),
  and `IMPORT_ROW_MISMATCH` over an `instantiates` row says the import goes without `pure` (it offered `export pure fn`
  in the shared declaration's file under `node_modules/`).
- *Found, fixed generally:* rx-verify ran a package that ships only `.jsx` compiled (src/jsx-hook.mjs), but not when
  the probe imported it first (the probe was loaded before the hook was registered), nor in its own second processes
  (`--unowned`, `--answer`: `instantiates` was "not run"). And r10's e02 failing to mount (`@solidjs/web` unresolved)
  was the harness's: solid-i18next was linked into the workspace from r10's extra install, and Vite resolved its
  compiled JSX's imports from that real path, where no Solid is installed. The benchmark's install now has
  solid-i18next 0.0.8 and i18next 25.10.10 (the record is reproducible there), and e02 mounts.
- *The apps, corrected as the messages say (rx-review-final.noindex/shared-decls):* e02 without `import pure` is
  refused twice, both true — `IMPORT_ROW_MISMATCH` (the row says `instantiates`) and `REF_PART_CALLED` (`i18nInstance()`
  called a `ref` part, a spelling only `import pure` hid); with `i18nInstance.changeLanguage(…)` it is accepted and
  switches language in both builds. b11m with the row the message prints (no `pure`) renders and persists its settings
  in both builds (before: broken in both, told by MO-15d); b03, b11, d06 with their rows' `pure` removed run as before.
  rx-tsc over the five: 9 claimed → 4, proven 1 → 4 (e02's three hook words, read by the draft and held by the record).
  Over the 43 `import pure` sites: 41 remain, none a primitive; the `pure` rows 5 → 2 (c05's `makeFuse`, d07's pacer).
- *What is still wrong.* The wrappers' `instantiates` (d06's) and `handler` words stay claimed: rx-declare does not read
  `createUndoHistory`'s owner through the wrapper. A Solid primitive a draft does not read as one still gets an `io` row,
  and `import pure` is still accepted over a drafted row (MO-8b); MO-15a/d tell it only at run time.


### 2026-12-01, `pure` read a second way (09 MO-15e): roadmap item 2 of the `pure` study

FABLE-PURE.md's second recommendation, the ownership analyser (`compiler/words/src/own.rs`): summaries of every function
of a host's graph, composed from the export down, with the called functions kept apart from the answered ones, a
capability scan, owned receivers and fields, a scratch name, and state written only at load — each rule with its
refused twin in `test/words/cases.json`, `own/pure/*`, beside the 3,938 adversarial cases (none proven falsely).
- *What it changes.* Over the 283 modules the benchmark drafts (`bench/pure-census.mjs`): 7 rows proven that were refused (valibot's metadata actions and identity transformations), none lost; every refusal of `pure` now says, besides the reading of the call's reason, the summaries' reason with its file and line. Claims on the r7–r11 apps (66 claimed; proven 2 → 5, all three MO-15c's shared solid-i18next rows) and on the benchmark (121 / 152) gain nothing from it.
- *What it found about the study's estimate.* The study expected 24 → 28 of the r7–r11 apps' 43 `import pure` sites
  proven (valibot's six builders at four sites, culori's two at two), up to 33. Under general, sound rules **none** is:
  the study's bundles were tree-shaken to the claimed exports, so the configuring exports had gone — in the package,
  valibot's `setGlobalConfig` writes the store its builders' answered `validate` reads, and culori's `useMode`,
  `useParser` and `removeParser` write the tables `interpolate` and `formatHex` read (the study's own `truth.mjs` shows
  culori's answer change after `useMode`). That is configuration, MO-15d's stale case, not state written at load; a
  drafted `pure` there would be a false word nothing watches. Each of the 43 is refused with a reason and a line
  (MO-15e lists them); the claims stay claims, watched by MO-15a and MO-15d.
- *What is still wrong, or left.* (1) Configuration: a fn `pure` *given* a configuration that only its exports write
  needs the study's item 4 (a signal the configuring export writes), or a weaker word (item 3); until then such a fn is
  io in the draft. (2) No heap model beyond owned fields: a write through a field of an object the call made, where that
  field's name also holds something not made by the call anywhere in the call's code (a spread of what the caller gave
  poisons every name), is refused — micromark's and marked's tokenizers. (3) A call of what is not known reaches every
  function that is a value, so a package with one such call is read as a whole (valibot's answered `validate` reaches
  its async functions). (4) The caller's values are typed only at the export; an answered function's are typed only where
  it is the whole result and the row types it, so a closure that converts what an earlier call was given is refused.
  (5) Solid's functions are not read here (the reading of the call reads the six it lists); a `pure` that makes signals
  stays the reading of the call's. (6) A module the graph cannot read (a CommonJS `debug`, a `umd` condition) gives no
  word, as before: `zoom` and `micromark`. (7) The census found 214 false proofs in the first build of this reading and
  each became a rule; the adversarial suites were written against the reading of the call, so a hole particular to the
  summaries' technique (field names, the load-only rule's escape analysis) is held only by the 29 twins written here.

### 2026-12-01, `reads` and position-sensitive checking (09 MO-15f, 04 R-io-5): roadmap item 3 of the `pure` study

FABLE-PURE.md's third recommendation: a call made once needs only *quiet*, and one weaker word says "writes nothing,
reads what may change". `reads` is accepted at a module's top level (an equation that never changes), as a source's
first value, awaited and in a handler; refused in a view, an equation that may compute again, an effect's inputs and a
`fn`, with why it is not `pure`. rx-declare drafts it where own.rs's quiet reading proves the call quiet and not `pure`.
- *What it changes.* Over the benchmark's 283 drafted modules, 9 rows drafted `reads` that were io (each read by hand);
  over the 72 packages r7–r11's apps import, 3, none called by an app. The 49 apps: what the checkers say and the
  claim counts (66 / 5) unchanged. The false word goes where the apps call a package once: b09's `loadWizard` (a
  seed: `import reads`, or a plain import over its drafted `export reads fn`) and e02's `i18next.createInstance()` (the
  top level: `import reads i18next`); both run as before, and an io call made once is told `import reads` would do.
  Bench card unchanged; census 0 newly refused.
- *What the study expected and did not get.* (1) c04's `formatDistanceToNow` is not a named refusal: date-fns is not
  read as quiet — `normalizeDates` hands `constructFrom.bind(…)` to `map`, a call of a parameter fed with the caller's
  dates, which the summaries cannot follow (a bound function, a callback's parameter); the reading of the call stops
  at `defaultOptions`, written by `setDefaultOptions`. c04 keeps its `import pure`, watched by MO-15d. (2) `marked.use`
  and `Decimal.set` are writes of configuration: `reads` is false of them, as `pure` is. f08 and f03 need `import pure`
  anyway for `marked.parse` and `new Decimal` in equations, so nothing changes there. Position alone removes the false
  word only where a package is called once and nowhere else: r7's `loadWizard` (a seed) and r10's
  `i18next.createInstance` (the top level).
- *What is still wrong, or left.* (1) "pure given configuration" (§7.2's third row) is not built: a configuring export
  is handed out, so any module may call it at any time; sound only with item 4's signal. (2) The quiet reading's escape
  rule is conservative: state that may change, read through a call of what it holds or put in a list, refuses even where
  nothing writes it. (3) A call inside a closure made in a once-position is not once (the closure may be called later),
  and a `.rx` fn that calls a `reads` fn is refused even where the fn is only called once. (4) rx-verify's SV-7c check of
  a `reads` row runs with the probe's arguments only; a stored value that differs between server and browser only after
  a write (storage filled by a handler) is not seen. (5) `extend reads fn` is not a form: a project says `reads` over a
  draft at the import (`import reads`), or with a whole `export reads fn` row.

### 2026-12-01, the `pure` track, closed (09 MO-15a–f)

The work on `pure` (MO-15a–f: 7ef57a24, 257442a1, 370e6003, cb35d6ed, a34a1754) ends here. This is where it stops.

- *What stays claimed.* The 41 `import pure` sites in the r7–r11 review apps (43 less MO-15c's two Solid hooks) stay
  claims; none is proven. No sound general rule proves them, and the reasons come from the packages, not the apps:
  - they export calls that configure them: valibot's `setGlobalConfig`, culori's `useMode`, date-fns'
    `setDefaultOptions`, `marked.use`, `Decimal.set`, i18next's `changeLanguage`. Any module may call one at any time,
    and an answer kept before it goes stale;
  - they read the clock (date-fns' `formatDistanceToNow`);
  - their calls pass through code the analyser cannot follow (date-fns' `constructFrom.bind(…)` handed to `map`).
- *How they are guarded.* In a development build: MO-15a (`FALSE_WORD`) tells a `pure` fn whose first calls answer
  otherwise, and MO-15d (the re-ask audit) asks again what rests on a claimed call after the page has had a turn, and
  reports an answer that has gone stale. Production checks nothing.
- *The full fix, not built.* The study's item 4 (FABLE-PURE.md): a signal per configuration or instance, written by the
  configuring export and read by every call that depends on it. It is not built for two reasons. It costs something in
  production, on every call of a configured package. And it needs the same reader/writer analysis (which export writes
  what another reads) that MO-15e and MO-15f could not do soundly over these packages.


### 2026-12-02, round B: install, bundle size, shared declarations, docs (re-check 12, the cold start)

Closed:

- **K-a (TanStack Query's `useMutation` outside its provider).** Now `CONTEXT_NOT_FOUND`: the shared declaration's
  `useMutation` says `uses(queryClient)`, held by rx-verify once its probe mutates (the hook reads its client when it
  mutates, so a run that only made it showed nothing). `onSuccess`, `onError` and `onSettled` are `handler`, held.
- **C2-1 (pages under a router layout with regions).** `createRouter` `nests(children in component)` in
  `@rx-types/solidjs__router`, held by the probe's scene: re-check 12's a01 v2 is accepted with no word of its own.
- **The cold start's setup stop (S4–S6, N1).** `scripts/pack-local.mjs` and README's *Install*; proved from a fresh
  clone (a cold build of the crate, 3.5 minutes), then the cold start's notes app installed by README's lines alone,
  `rx-tsc` clean, 16 checks passing under `vite` and under `vite build` + `vite preview`.

Kept, each with what the user sees and why:

- **npm's packages are 0.3.1 (2026-11-13), behind the repository.** README says so and installs from a checkout. Not
  published, by decision (2026-12-02).
- **The runtime's peer range on Solid is `>2.0.4`; npm's newest is 2.0.4.** The README's lines pass
  `--legacy-peer-deps`. A client-rendered app runs on 2.0.4; six checks of the runtime's test do not (hydration keys
  in server-rendered HTML, the values hot replacement keeps), so the range stays until a release passes them
  (`runtime/npm.mjs` holds it there).
- **The runtime is not tree-shaken.** After the development parts left the production file (`web.js` 80.2 → 50.1 KB),
  a counter is 55.3 KB gzip against plain Solid's 12.0 KB (kanban 58.3 against 23.4). By its source map the counter's
  bundle is about 26 KB of the runtime and about 115 KB of Solid, most of `@solidjs/signals` (the store engine, 32 KB;
  boundaries, async and lanes, 22 KB; optimistic layers, projections, deferred), where plain Solid's counter takes 21
  KB of it. Why: the runtime is one `__rt` table that every compiled module is handed, and its helpers choose at run
  time — `source` makes a signal, a store or an optimistic layer by the value it is given and the writes the compiler
  saw — so every helper, and every Solid primitive one may call, is reachable from `createApp`. The fix is the
  compiler's: each module imports the helpers it calls by name (in both emitters, kept alike by `ref/crate.ts`), and
  `source` is split by what the compiler knows of its shape, so a bundler drops what no module names. Not done in this
  round: it changes what both emitters print for every program, and the runtime's 2,000 lines with it.
  *2026-12-02: done in part* (DECISION.md, "The runtime as a module"): the runtime is a module of named exports and
  each compiled module imports what it names (11 CP-4b); `source` and question sources are split where the first value
  is written out. bench/size.mjs holds it: counter 54.6 → 18.8 KB gzip, 1,000 rows 56.6 → 30.1, a search 58.0 → 47.5, a
  server-fn page 69.8 → 43.6. Left: the row timings are the store a list source is (ST-1), not the runtime; an action's
  argument copy keeps the store engine in a program with an action that takes parameters; `mount` keeps hydration's code.
- **The router README's root layout, `<Router>{view (p) { … }}</Router>`, is refused** (`VIEW_FN_MISPLACED`): the
  checkers take what `createRouter`'s row hands back, a `Component` with no `children` function, and a component a JS
  factory made takes no view lambda. The message now says what to write, a layout route with no path; with the
  `nests` word above its regions hold for its pages. Taking the render prop would need the checkers to read the made
  component's props from the factory's row (a rule, round A's).
- **`useQueries` has no `uses(queryClient)`** (with no provider it neither throws nor warns); `useQuery(…).data` has no
  `pending fails(Error)`: its readers need regions the program writes (README says so now).
- **Left to round A (rules, and the `reads` design):** a formatted date in a view (`format` reads the host's zone; the
  guide says `import pure { format }` is a claim, with a TODO for A's spelling); the clock as a source's first value
  (U3, a TODO in the guide); a write in an action no one can see (U5: the guide's async form says not to keep a
  `submitting` boolean, no advice is printed); the editor and `rxc check` not reporting the client-only
  `ASYNC_OUTSIDE_LOADING_BOUNDARY` that `vite build` enforces (C2-3).
### 2026-12-02, re-check 12 and the cold start (round A)

What was fixed is in the CHANGELOG and the rules it names (06 AC-1l, AC-1c, AC-1d; 04 R-io-5, R-io-6; 02 W-1a, C-3a;
09 MO-6d, MO-10i, MO-15a–c; 08 CN-3d). What stays, and why:

- *(Superseded by round C1, below: AC-1l is one rule now.)* *AC-1l is told only of what a run writes from its own values.* A write that also reads another source (`results :=
  r.filter((x) => x != selected)`) is not an answer of the run alone, and lands in the order the runs end, as before:
  dropping it could drop an update. A callback an apply hands out is followed where it is written in the apply (its
  parameters are its own values); one made elsewhere and passed in is not. The interpreter (`ref/src/runtime.ts`)
  follows a declared action's runs, not an apply's (no scenario holds the second; the emitted runtime does, and
  `compiler/test/races.mjs` runs it).
- *`UNSEEN_WRITE` is advice, not an error.* Made an error, it newly refused four correct programs of the census
  (`examples/ai/wizard.rx` holds `status := "submitting"` on purpose, and says so; `cover-primitives-promise`,
  `p-share`), whose first write is only useless. Solid's `SILENT_HOLD` says the same at run time.
- *STALE_OWN_READ with a key that may be the one written stays refused.* `board.columns[col + by]` after a write of
  `board.columns[col]` with `by: number` is refused, as `by` may be 0 (the read would then be of the written row, stale).
  The message says what tells keys apart (`by: -1 | 1`), and the functional write is the other fix. A key of a loop's
  turn (`rows[i]` in `for i in …`) is not told apart from another turn's.
- *The development checks of N12-2, N12-4, N12-5 are development checks.* Production says nothing, as of every
  `FALSE_WORD`. The kept-copy check reads a copy again after the page's events, so a change made in a timer is told at
  the next event, not at the write.
- *`ALIASED_STATE` is advice, and reads what is written into a list or a record literal by itself.* A source kept
  through a call (`history := keep(items)`) or a local is not followed.
- *A query's data with no region is still accepted.* The note now says so of the shared declaration too; the word that
  would check it (`data: pending fails(Error)` on `useQuery`) belongs in `declarations/tanstack__solid-query`, round B's.
  So does `nests(children in component)` on the shared router's `createRouter` (re-check 12's C2-1).
- *`rxc check` and `ref/check.ts` still check as an SSR build unless given `--spa`.* They read no project; the editor and
  rx-tsc read the tsconfig, else the vite.config beside it, and say what `vite build` does.
- *R-io-6 adds no word.* `import pure` over a configured package (date-fns, marked, valibot, i18next's `t`) is true where
  the program sets the configuration where it starts, if ever, and gives configuration it changes later as an argument;
  the claim stays a claim (rx-tsc counts it), watched by MO-15d in development.
### 2026-12-02, re-check 13's C2 and C3 (round C2)

Closed: round A's two left gaps (a query's `data` read with no region is checked with the shared declaration alone;
`rxc check` and `ref/check.ts` read the project's build as rx-tsc does), and the fixes re-check 13 found did not paste or
were not printed (b02, b06, b08, the loader's word). What stays, and why:

- *`new QueryClient()` written inline in a prop is refused* (`INSTANTIATION_NOT_BOUND`, the binding printed): the shared
  row says `instantiates`, as `createForm()`'s does, and a call that instantiates is bound. No program of the census or
  the reviews writes it inline. Taking it would need the checker to tell a constructor whose arguments read nothing from
  one that is made again where it is read (a prop's expression is read wherever the provider reads `props.client`).
  The same word refuses a client made in a handler or an effect's apply and kept in a source (`client := new
  QueryClient()`), as every instantiating call made where nothing owns it is; a client made where the component is made
  and given to the source (`c = new QueryClient()`, `source client := peek(c)`) is accepted. No program of the census
  or the reviews makes one in a handler.
- *A primitive called as a statement where the component is made stays `CALL_AT_TOP`* (07 §2: a block's top level is
  declarations and markup). The message prints the binding, which is made once whether or not its name is read.
- *Solid's accessor lambda given to a `ref` parameter stays a type error* (TS2345, `() => () => …`): the expression
  given there is the accessor already (RG-6b), and a `ref` parameter of a function type could not tell the two apart.
  rx-tsc says what to write beside it; `rxc check` and `ref/check.ts`, which check no types, say nothing.
- *`ASSIGNMENT` on a local's element prints one statement's fix.* A swap is two writes: the second message, after the
  first is pasted, prints the next (`let a3 = a2.with(i, t)`, once `a[i]` is read as `a2[i]`). A local's path with a
  computed key inside a key (`a[xs[0]]`) gets the old message.
- *rx-verify holds a constructor's `instantiates` only where it writes nothing outside its instance and leaves nothing to
  run.* A client that registers a listener or starts a timer when made is shown nothing, and its word stays a person's.
- *`pure` over a loader stays accepted* (R-io-4's old reading, the guide's `import pure { fetchUser }`): rx-verify never
  compares promises and the audit never asks a promise again. The messages offer `reads`, which is true.


### 2026-12-02, re-check 13 (round C1): the run that started last writes

What was fixed is in the CHANGELOG and the rules it names (06 AC-1l, made one rule; AC-1h, *after an `await`*; 05
DV-32). What stays, and why:

- *What lands from an older run, on purpose.* Once a later run of the same action has started, an older run's writes
  after its `await` are dropped to a whole source and to a path whose keys are written out (`state.results`), and to a
  place the later run wrote already. These land: a functional write (`x := v => …`, a path's too — a count or a list
  every run adds to), a path a run's own values choose (`done[id] := …`: two rows saved at once both land; only a later
  run that wrote the same row drops the older one's), a guess, and a write before the first `await`. So "the last run
  to finish" (`lastDone := name` after an upload; re-check 13's N13-5) shows the last *started*, as a search should:
  the program that means the other writes it functionally (`lastDone := _ => name`). Nothing is said about it: the
  checkers cannot tell the two intents apart, and the search is the common case (guide/async.md says which to write).
- *A later run that writes nothing still drops an older one's.* A cleared box whose run returns early drops the older
  query's answer (the screen keeps what it showed before the first query). A run that fails before writing does too.
- *A path whose key is computed is followed by the place written, not by the run.* `rows[i].title := r` from two runs
  with the same `i` drops the older one only once the later one has written it; with keys from another source
  (`rows[selected]`), as with `i`, each run's place is its own. A path written in a closure the run calls, rather than
  in the action's body, is followed the same way (its keys are not known to be written out).
- *An inline `action { … }` is a run of its own each time it runs:* two of one are not numbered against each other (no
  program of the census or the review sets has two out at once). A handler that is an action (AC-1b) is numbered per
  closure the program makes (for rule (a), since re-check 14, among every handler of the app too: see the last section); the scenario harness drives a handler's body, not the closure in the markup, so the
  interpreter's half of that is held by `compiler/test/races.mjs` in the browser, not by a scenario.
- *An effect's callbacks keep round A's rule* (a write of what the callback was called with, by an older run of the
  apply that a later run's write of the same source overtook, is dropped). A constant or a computed value a callback
  writes lands in the order the callbacks run; a listener the apply hands out is the cleanup's to end (EF-5).
- *STALE_NEXT_READ after an `await` does not ask whether the action can overlap itself.* A run started per click can,
  and the language has no word that says one can't; the functional write is right either way, and the message prints
  it from the write's own text (where `x` is read through a local or an equation, `x := v => …` with what to compute).
  S-action-1 held the shape and was rewritten; the 2,608 review-set programs that hold an action, an `await`, a guess,
  `refresh` or `affects` do not.


### 2026-12-02, re-check 14 and the final round (by the agreed stop rule)

Re-check 14 (`rx-review-final.noindex/RECHECK-14.md`, at 5c259e78) found seven holes (F1–F7) and two messages. The final
round fixed what each names (DECISION.md, *Re-check 14, the final round*); what follows is what is left, each with what a
user sees, the way through, and why it is kept. Nothing below is a wrong program accepted that was refused before.

- *F1, the rest: a later click on another handler drops an older click's write only once it has written that place.*
  Every handler that awaits is judged with every other (06 AC-1l, rule (a) across handlers), so a list's rows, two
  buttons written apart and a row component's handler end on the last click. Rule (b) — a later run that has only
  started drops the older run's writes to the places every run writes — stays the closure's own: a later click on
  another row's button, or another instance's, may write another source altogether (each instance's own state), and
  dropping on its start would drop a correct write. *What a user sees:* click a slow row, then a row whose handler
  returns early without writing: the slow row's answer lands. *Way through:* a declared action called by every row
  (`action show(u: U) { … }`, `onClick={() => show(u)}`), which is one action for both rules.
- *Two declared actions that write one source are two actions* (s06): a run of `showTeam` does not drop a run of
  `showUser`, so the older click's answer can show. *Way through:* one action that both buttons call. Kept: an action is
  named once, and two named actions writing one place may mean both (a log and a status); the guide says it.
- *F2/F5, the rest: the re-ask audit is advice, and two of its new edges are said.* A plain object an `import pure` names
  is held behind a Proxy in a development build; a field frozen with `Object.freeze` is handed out as it is (a Proxy may
  not answer another value for it), so its methods' calls are not kept or asked again. A field an instance's method
  changes while a computation reads it is taken for the instance's cache and not compared: a method that is not a cache
  but changes state each time it is read (an iterator's `next()` in a view) is then not told stale. An instance of a
  built-in class a claimed fn answers (a `Map`, a `Date`) is compared as before, by its fields. Production is unchanged
  in all of it, and the audit never refuses anything.
- *F3, the rest: `REF_GIVEN_ACCESSOR` is known by what is written and the row's text.* It is said where a closure with no
  parameter answers a record literal at a `ref` parameter of a JS fn that instantiates (a hook: `useQuery`,
  `useMutation`), and the row's type has no `=>` at its top. An accessor that answers a name (`useQuery(() => opts)`)
  is TypeScript's to refuse (rx-tsc's TS2345 hint, round C2), and a `ref` parameter of a row that does not instantiate is
  not checked: the library then sees an accessor of an accessor, as before. A named type that is a function's type (`ref
  pick: Picker`, `type Picker = () => …`) would be refused wrongly; measured, it is said nowhere but where it was meant:
  the census (1,909 programs) newly refuses only S-module-55's wrong variant, and of the 189 review programs rerun only
  the review's own accessor form (s16a, and s17, already refused for another reason) meets it.
- *F4, the rest: `reads` is asked once in a closure given to JavaScript only for a loader's call.* A `reads` row whose
  result is a promise, answered by an expression closure (or an arm of `?:`, `??`, `||`, `&&` in it). A `reads` call that
  answers no promise (a stored value, the clock) in such a closure stays `IO_IN_REACTIVE`: a library may keep it from a
  computation, as an equation would, and the language cannot tell which. A statement closure (`queryFn: async () => {
  … }`) is refused as before (W-2: a statement closure in reactive scope goes where a handler is taken).
- *F4, a loader kept where nothing asks it again prints no word to paste.* `compiler/test/corpus.mjs` puts every row's
  call where its answer is kept and pastes the word the message prints; for a `reads` loader (the bench's
  `fetchTodo`) the message printed `pure`, false of a server's answer, and prints none now: its fix is the program's —
  await it (`x = await fetchTodo(…)`), or give it to a library that asks it again — which the corpus does not paste.
  Its five trials are recorded in compiler/test/corpus.json as failures with this reason.
- *F6, the rest: a server fn's word is what its body's direct calls say.* A body that calls a fn of the module that calls
  a `reads` row is judged by that fn (a fn is pure by definition, IO_IN_FN). A server fn's row in a `.d.rx`
  (`export server reads fn entries`) is believed as written: its body is the server's and not read (`rx-tsc --rx-words`
  says so).
- *F7, the rest: `vite preview` of a client-only app does not answer its server fns.* The build says so, once, where it
  lowers a server fn for the browser, and the guide gives Solid's client start mode (`start: { nodeServer: true }`, an
  `entry-client` that mounts into a node it makes, `node dist/server/node.js`), measured by `compiler/test/server-fns.mjs`
  in production. The note is also printed in start mode, where a server is made: a front end is not told Solid's plugin's
  options.
- *Kept from the review as it found it:* `new QueryClient()` in a handler is `INSTANTIATION_NOT_BOUND` (s18, round C2's
  ruling); a client made where the component is made and given on with `peek` is the way.

## Round D1 (2026-12-02): the platform from std, async by restriction, habits' messages, one check in `vite`

Closed: rx-remaining's B1 platform family (19 of 30 handler lines UNBOUND → 0, `@reactivescript/std/platform`), B2-1
(`fn f({ x, y }: P)` accepted), B2-2 (`async` arrow), B2-3 (`while`), B2-4 (`onCleanup`), B2-5 (`throw new Error`: one
fix), B2-6 (`document.title = …`: the setter helper, no refused spelling), A1 for the shapes measured (AC-1m), A4/D5
under `vite` (the dev server runs rx-tsc), D6 inside Vite, the editor and rx-tsc (each drafts before it checks).

Open, each with what the user sees and why it is kept:

- **A function given to two components, each calling it after an `await` in a declared action of its own.** The older
  click's answer can stay (two families; the write is the given function's, which neither checker reads across the
  components). *Way through:* the component that holds the state does the awaiting, one action, given by prop or
  context (what `AWAIT_THEN_CALL` prints for a given function). *Why kept:* telling it needs which prop each component
  calls after an `await` in its signature; not built this round.
- **A handler that awaits and calls a prop's function after its `await` in one component**: refused with the
  restructure (the state's component awaits), a template and not a paste — the honest fix crosses two components. An
  action of the child's own is right while only one component calls the function, and the message does not offer it.
- **`rxc check` drafts nothing.** Run beside rx-tsc's first drafting in a fresh install, it can read before the drafts
  exist (re-check 14's setup note); it names the draft to make (`npx rx-declare <pkg> --out rx-types/<pkg>.d.rx`). The
  editor, rx-tsc and `vite` draft first.
- **The dev server's check is synchronous.** A module compiled after an edit waits for rx-tsc when the project's last
  check is stale (by content; rx-tsc's own cache makes a repeated check cheap). `RX_TYPECHECK=0` turns it off. A
  failing check shows on the next compile of a module (Vite's overlay), as a build would fail.
- **std's classes are io** (`new URL(href)` in an equation is refused): their words are not proven by the words reader
  (a global's class), and a person's `extend pure class URL` is a claim. **`Map`/`Set` held in a source and changed by
  `.set`/`.add`** is W-1a's refusal, as before; R9 (a class's own mutating method) is unchanged.
- **std/platform's `client` values are `undefined` on the server**, read only where the browser is; a `.js` module of
  the app's that reads `window` at its top level is the app's.

## Round E (2026-12-02): re-check 15's F-A, F-B, F-C and its C2 messages

Closed: F-C (a history kept the live list: a held root moves before its next root write, every runner), F-B (a later
write that does not await orders the place: AC-1l (c)), F-A (a write in a callback a handler hands out: refused,
`LATE_CALLBACK_WRITE`, the awaited form printed), c02/b02 (the merged `extend` row), c05 (the boundary printed around the
reader), c06 (the helper's `.d.ts` line; a template value printed whole), c08 (`server reads`), TWO_ASYNC_WRITERS (the one
action printed whole where the two differ only in literals), the README's claim about a hook outside its provider.

Open, each with what the user sees and why it is kept:

- **A path write of a record another source keeps** (`trail := t => [...t, pos]; pos.x := pos.x + 1`, r15 p45) changes
  the kept entry, in every runner: objects are shared by identity (06 ST-2, S-region-3 instant 6), and the language's
  path write changes the object in place. `ALIASED_STATE` advises it (now for an updater too), with the copy to keep,
  which pasted keeps the history as it was (`compiler/test/aliasing.mjs`). *Why kept:* a copy at every keep would undo
  ST-2's sharing, which S-region-3 holds as the language's.
- **A keyed source written whole and written back from a local in one handler** (`let b = rows; rows := [...]; rows :=
  b`) shows the kept rows as they were before the handler, where the interpreter shows them as the first write changed
  them (the write back reads the rows inside Solid's transaction, where the first write's change is not yet there).
  Not generated by `ref/aliasing.ts` (said there). Unkeyed sources and a write back in a later handler agree.
- **A guessed source or a question source whose root is kept** is not moved: its view is an optimistic store derived
  from the truth, written in place. Not measured this round; the undo shapes measured hold plain sources.
- **A library callback that is a listener created by a click**: `LATE_CALLBACK_WRITE` refuses a plain write of what it
  is called with; the printed `new Promise` form takes only its first call, so for a listener the functional form is
  the one (the message prints both and says which is which). A listener that writes a constant is not refused.
- **A timer's callback in a handler** (`setTimeout(() => { msg := "" }, 2000)`) is not ordered and not refused: of two
  clicks, the first one's timer clears the second's message early. *Why kept:* not reported, and a timer is no answer
  the run is waiting for; `await sleep(…)` in the handler is the ordered form.
- **The size margins of `guess` and `lend` rose by 128 bytes each** (bench/size.mjs): the root move and the later
  writer's order ship with every program that has a store source or an action.
- **DV-33 is for the user to file** (a root write handed another store, Solid's browser build); the runtime reads the
  root through the proxy until it is fixed.

## Round F (2026-12-03): re-check 16's F1, F2, F3, c01 and its messages

Closed: F1 (a keyed list written whole changed the rows a history kept: a row held elsewhere is left as it was, every
runner; 06 ST-4a), F2 (a callback's write through a call: `LATE_CALLBACK_WRITE` reads what the callback calls, and a
handler with no braces), F3 (`ALIASED_STATE` through an action's argument), c01 (`as` after a list, a record or a literal
written out), M1 (`.finally`, `.catch` alone, the write before the chain), M2 (a name for each printed action), M3 (an
action and a handler: the one action printed), M5 (`PENDING_NEVER`), T-1 (`rx-declare --out` in another folder). Two of
round E's open items are closed with them: a keyed source written whole and written back from a local in one handler
(generated by `ref/aliasing.ts` now, and right), and a guessed source kept in a history (what keeps its view keeps its
value).

Open, each with what the user sees and why it is kept:

- **A keyed row that is kept elsewhere and then changed by a whole write is a new row**: its region is made again, so
  what the row's block declared (a row's own `source`, an input's focus) starts over, as it does for every row of a list
  with no key. `past := p => [...p, todos]` followed by `todos := todos.map(…)` on each keystroke of a row's input loses
  the focus at each (r17 k10, confirmed). *What to write (reworded in round G, measured on k10 in both builds):* keep
  copies in the history, `past := p => [...p, todos.map((t) => ({ ...t }))]` — nothing is held, the edited row stays the
  same row and the input keeps its focus; or push the history once the edit is done (`onChange`, not `onInput`). A path
  write (`let i = todos.findIndex(…); todos[i].text := v`) keeps the row too, but the history then holds the changed row
  unless it keeps copies (ALIASED_STATE).
  *Why kept:* the history must stay as it was (W-1a), and a row's region is found by its object.
- **"Held" is said once and kept**: a row a history held and has dropped is still replaced, once, by the next whole
  write that changes it. A count of holders would need every store to tell when a value leaves it.
- **A row a local names** (`let first = todos[0]`, then a keyed whole write that changes that row in the same handler)
  is the row as the write left it: only a local that names the whole source holds it (`let before = todos`). With no
  key the local keeps the old row. *Why kept:* marking every row a `let` names would make a row a handler merely looked
  up a new row at its next edit (`let t = todos.find(…)` beside `todos := todos.map(…)` is ordinary code).
- **A keyed equation's rows kept in a source** (`rows key id = …; saved := rows`) follow the equation's next value:
  they are derived, reconciled by Solid's projection, and not read by `apart`.
- **A question source (`source x = await …`) kept in a history** is not moved (round E's item, still not measured
  beyond one undo that held).
- **A list kept through an action's argument, then written along a path**, is shared where the store was never
  written since it was made, and a copy where it was (Solid's `snapshot` answers the object itself or a copy). The
  interpreter always copies (AC-1j). ALIASED_STATE advises the copy, which is right in both.
- **A callback's write through a closure's own parameter, or through a function of another module's**, is not read:
  `const run = (cb) => { load().then(r => cb(r)) }` called with a closure that writes, an imported `.rx` fn that writes
  a module source. A closure's parameter cannot be read as a writer without refusing `new Promise((res) => …)`.
- **`LATE_CALLBACK_WRITE` prints no exact form where the awaited steps read the handler's own names** (its event, a
  `let`) and call an action or a given function: the printed action cannot see them. The message says to write the
  action with what it reads as its parameters.
- **A printed action for a prop's function, twice in one component** (two chains, two printed actions, `awaited` and `awaited2`, each
  calling the same given function): two families, and the function's write is neither's — round D1's limit (a function
  given to two components), reached by pasting. TWO_ASYNC_WRITERS cannot see a given function's writes.
- **`PENDING_NEVER` is not said** where anything but an action's write after its `await` (or a guess) writes the
  source — a plain handler's write, a closure's — though the probe may be as idle there; and never for an exported
  source or a prop.
- **The first run of a new scenario under the development condition** failed once with an empty message for each of
  the two scenarios this round added, and passed on every run after (cause not found; `ref/compile/run.ts`, seen with
  the production run just before it in one shell loop).

## Round G (2026-12-04): re-check 17's F1, F2, C2 messages, C3

Closed: F1 (a keyed row written into a source by itself or inside a record: held in every runtime, ST-4a; generated by
`ref/aliasing.ts`), F2 (a writer reached through a record's field: a context's value, a destructured context, a prop's
record, the component's own record, a field handed to a `handler`), c03/c04/c05/c06's messages (each prints the edit),
C3 (`import reads` of a module with no row in a library option's closure), the development build's
`IMMUTABLE_UPDATE_IN_STORE` on the runtime's own writes, the README's tsconfig, the server fn's error text in the guide.
Round F's "`selected := row` no longer follows" is now what runs, advised by `KEPT_ROW` with the key to keep.

Open, each with what the user sees and why it is kept:

- **`KEPT_ROW` is advised only where its edit pastes whole**: a source with a declared type and `null` as its first
  value, every write of it a row of one keyed source (a name or a path, not a call such as `todos.find(…)`) or `null`.
  A selection written otherwise (`selected := todos.find(…)`, an untyped source, a source first given a row) is the
  same copy and is not advised. *Why kept:* an advice that prints a partial edit would not paste.
- **`KEPT_ROW` is advice, not a refusal**: a selection meant to follow and a kept value meant to stay are one shape. It
  is not said where the row is read in imperative code that also writes the keyed list (a put-back), and is said, with
  "nothing is to change", for a copy kept on purpose that is put back another way.
- **An action provided through a prop or a context under a name that is also a reader of plain data** (`join`, `map`,
  `find`, `includes`, … the list `READ_ONLY_METHODS`) is not read as a writer by `LATE_CALLBACK_WRITE`, and a member call
  of a prop or a context's value under any other name is read as one, whatever the provided value does (a B1 refusal of
  a late callback that only computes; its awaited form pastes). The provided value is not read: it may be another
  module's.
- **A closure's pattern parameter is not accepted**; its message prints the edit (with one name) where the pattern holds
  names only (no default, rest, quoted key; a typed pattern prints the general form) and the closure ends on its line.
- **UNHANDLED_FAILURE's printed boundary** uses `<span>` for the fallback, which a `<table>`'s or a `<ul>`'s content
  model refuses (CONTENT_MODEL then says where); and over several lines it prints what to write before the first line
  and after the last, not a replacement.
- **TWO_ASYNC_WRITERS's functional paste** makes the last answer to land show, which is right for an error's message or
  a log and not for a value shown from the newest request: the message says which it is for, and prints the one
  action's pattern beside it; it prints nothing where a write is a path.
- **`IMMUTABLE_UPDATE_IN_STORE`** can still fire in development for a write the runtime does not make on purpose (an
  updater the author writes that answers a copy of a record, written by a guess), and the development build writes a
  held row or a path in two batches (one in production); nothing reads between them.
- **Observations of re-check 17 not taken this round** (not in the brief): `ALIASED_STATE` not said for a path of a record
  written into another source's record (s01); `` `k${n}` as Key `` and `-1 as number` are `PARSE` (a06, a08); o07's save
  dropped after another row's delete (follows AC-1l (c)).

## Round H (2026-12-04): re-check 18's F1–F5, its C2 messages and C6

- **A held row written is a new row, along a path too.** Since round H a record or a list held in two places is never
  changed in place by any write (06 ST-2a, *A path write*): the writer takes a copy, the holder keeps the old one. A
  row's region is made again where its row is held and written (an input in it loses its focus). The case that shows:
  an input in a row whose `onInput` both pushes the list to a history and writes the row
  (`past := p => [...p, todos]; todos[i].text := e.target.value`) — every keystroke holds the rows again, so every
  keystroke makes the row anew. The way through, as before for a whole write: keep copies in the history
  (`past := p => [...p, todos.map((t) => ({ ...t }))]` holds nothing, and the edited row stays the same row), or push
  the history on `onChange`. (Moved here from the retired ALIASED_STATE's guide entry.)
- **"Held" is kept once said.** A row a history held and has since dropped is still copied once by its next write (the
  copy is then held by nothing). Cost only: a region made again once.
- **02 C-3's "one object under two paths" is conservative now.** The effect-loop reading still links `sel := rows[0]` to
  `rows[0]` (and a place given what another holds), though a path write of one no longer reaches the other: an effect
  that writes one and reads the other may be refused as a loop it no longer is. Nothing is newly refused (the census
  is unchanged); narrowing it is a rule change of its own, not taken this round.
- **The sequence fuzzer's reach** (`ref/sequences.ts`, `compiler/test/sequences.mjs`): one component, a keyed list (or
  a plain one, or a keyed list of rows that hold a keyed list) and the holders of 06 ST-4a; handlers and actions with no
  `await`. Not generated: a local held across an `await` while another handler writes (the emitters hold a `let` read
  after an `await`, `holds.ts`), a guessed source (AC-3) in a sequence, a draft lent to a JS helper (MO-10i), a value
  kept through a context or a prop. Solid's development census (IMMUTABLE_UPDATE_IN_STORE) runs only where Solid's
  diagnostics are loaded (Vite's dev server): the Chromium tier, through bench/harness.mjs, does not see it; r18's c01
  under `vite` is where F5 is measured.
- **An action's argument given another store's raw rows** (`snapshot` at the call, 06 AC-1j) and written into a keyed
  source is reconciled as Solid's `reconcile` takes raw objects; `detach` copies another store's proxies only.
