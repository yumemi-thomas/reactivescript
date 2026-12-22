# 14 — One analysis for equivalent expressions (design note)

**Status: implemented 2026-12-15** (§9, where a function or a list may
stand: 2026-12-16) in `compiler/src/value.rs` + `check.rs`
(Rust) and `ref/src/value.ts` + `check.ts` (reference), with the E-4 setup
analysis in `compiler/src/emit.rs`, `ref/compile/emit.ts` and
`ref/oracle/lower.ts`. The rules it serves stay where they are normative
(02 E-4, W-1a; 04 R-f-6; 09 MO-3a, MO-10i, MO-11t). This note gives the
design, what it replaced, where it is sound and what it costs. It adds no
syntax and no declaration word.

---

## 1. The problem

Several rules asked the same question about a value: *which value is this?*
A rejecting function, a shared array, a pending prop, a given callback. Each
rule answered it with its own walk over the expression's syntax. Each walk
knew a different set of shapes, so equivalent programs got different
verdicts. The review found five such gaps (`[roles][0].reverse()`,
`[save].slice()[0]("a")`, `fns.map(x => x)[0]("a")`, a peek through a
called closure, a callback set and then unset inside a nested spread). A
sixth walk would have closed those shapes and left the next ones open.

## 2. Inventory (before)

| question | where it was answered | shapes it knew |
|---|---|---|
| does this callee reject (R-f-6) | `rejecting_answer` / `reach_at` / `reach_step` (check.rs, check.ts), plus a special case in the `Id` arm for a JS row's `rejects_declared` | names, aliases, `let`s, literal paths into record literals, `?:`, logical operators; the value summary (`Value.rejects`) only for RX actions |
| is this receiver shared state (W-1a) | `reactive_place` / `row_place` for reactive state; `js_const_root` for a JS module's value | aliases, `?:`, `&&`/`\|\|`/`??`, `peek`/`latest`, member paths, a row's item; no items of literals, no answers of calls, no copies |
| does this draft method mutate (MO-10i) | `callee.mutates` with `reactive_place` | the same as W-1a |
| which callback is given (MO-11t) | `given_prop`: the last attribute, and spread fields one level deep | no nested spreads, no ordered override inside a spread |
| does this setup argument wait (E-4) | `note_pends` / `reads_pending` / `pending_reads` (emit.rs, emit.ts, oracle `lower.ts`) | names, aliases, equations, seeds, other instances; no calls |

The value summary (09 MO-3a, `Value`) already followed most of these
shapes for other facts: fields and items (`select`), conditionals
(`join`), calls of known functions with parameter substitution
(`invoke`/`apply`), array methods (`collection`, `collection_result`), and
imports and printed signatures. What it lacked was the *identity* facts:
"this is that JS module's value", "this is the rejecting function itself".

## 3. Design

### 3.1 Identity in the value summary

`Value` gains three fields (Rust and ref alike):

- **`rejecting: bool`.** The value is a function whose call answers a
  promise that may reject, as its declaration says (a JS row with
  `rejects(…)`). It is set where the name is inferred (an import with
  `rejects_declared`), and kept by `join`, `select`, substitution and
  printing (it is serialized in signatures, so it crosses modules). R-f-6
  asks `value_rejects(value(callee))`, which reads `rejects` (RX actions)
  or `rejecting` (JS rows) on the callee's value, whatever shape produced
  it.
- **`origins: Vec<(symbol, is_js_module)>`.** The shared values this value
  may *be*, the same object rather than a copy. It is set where a name is
  inferred (`name_origin`): a JS module's value (an import whose call is
  io), or a source, a prop, an equation, or a local that names a path of
  one. `select` keeps it (a part of a shared value is shared), `join`
  unions it (a conditional may be either), and substitution carries it
  through a function's or a callback's answer. `public()` strips it, so
  it never enters a signature (like `inputs`). The Rust summary keeps the
  symbol, and `origin_text` makes the message text only when a rule
  reports (§6).
- **`rest_origins: Vec<(symbol, is_js_module, except: [key])>`.** A copy's
  unnamed fields. `copied()` (a spread, `slice()`, `Omit`) moves the
  copy's `origins` here: the copy is a new container, but its items and
  unknown fields are still the shared value's. `set_field(key, v)` (a
  field written by name in a record literal) removes any earlier field of
  that name and adds `key` to each `except`, so a field written after a
  spread overrides the spread's. `select(key)` adds each rest origin whose
  `except` lacks `key`.

Record literals are now read **in order**: a named field replaces what came
before under that name, and a spread joins its copied value. This is the
same last-wins order Solid uses for props (§3.3).

### 3.2 Consumers

- **R-f-6 (REJECTION_DROPPED).** `rejecting_value` is `value_rejects` on
  the summary. The `Id`-arm special case for `rejects_declared` is
  retired. It became the `rejecting` flag, which every shape carries.
  `rejecting_answer` still walks statement bodies (lets, a named fn's
  result) for RX actions, and falls back to the summary for anything else.
- **W-1a / MO-10i (MUTATION_IN_PLACE).** The mutation check
  (`mutation_check`) takes the receiver's place from the summary's
  `origins`, falling back to `reactive_place` for its wording.
  `js_const_root` is retired. A JS module's value is refused only where a
  computation runs (an imperative handler may change its own module's
  value, as before). Reactive state is refused in either scope. MO-10i's
  `mutates` check falls back to the same origins.
- **MO-11t (CONTROLLED_WITHOUT_CHANGE, DEFAULT_PROP_CHANGES).**
  `given_prop` reads attributes last first. `given_spread` reads a spread of
  a record literal last field first, recursing into nested spreads. A
  computed field or a spread of anything that is not a literal answers
  *unknown*, and a nullish constant answers *nothing given*. The value
  and the callback are read by the same function.
- **E-4 (`__rt.instance`).** The emitters' pending analysis gains
  *callers*: the callables whose call reads a pending value (a closure
  bound to a name, an alias of one, a record literal's field `o.get`, an
  RX `fn` whose tail or inner equations read one). They are found in the
  same fixpoint as the pending names, with parameters shadowing. A call
  to a caller, or of a closure where it stands, reads pending.
  (Third review, 2026-12-15.) The analysis now decides only *whether* a
  setup call waits, not *what* it reads. The first version also listed
  the pending sub-expressions as a separate, tracked `deps` thunk. That
  evaluated them a second time and outside their control flow:
  `makeBox(peek(false ? a() : "safe"))` called `a()` (a JSON.parse that
  threw on the client and failed SSR), and a call through an alias chain
  the list missed (`o = {get: …}; q = o; a = q.get`) was never tracked, so
  the instance never appeared. Now the arguments are the program's
  expression, evaluated once per attempt by a memo whose reads are
  tracked, the `peek`s in them included (`ref/compile/setup-first.ts`,
  shared by the client runtime, the server runtime and the oracle). A
  dead arm or a short-circuited operand never runs, nothing is evaluated
  twice, and once the call is made the memo reads nothing more. An
  over-approximation in the static part costs a memo, never a call. The
  reference emitter and the oracle share one copy of the static part
  (`ref/src/pends.ts`); the crate's copy is `emit.rs` (`note_pends`).

### 3.3 Why not one walker for everything

E-4 is answered in the emitters, which do not run value inference (they run
after the checker, over the checked AST). Moving E-4 onto the summary would
mean recording a `pending` origin per name in the checker and handing it to
both emitters and the oracle. Since the third review the static part is
only a yes/no per setup call (§3.2), and the runtime evaluates what the
call reads, so a shape the static part misses can no longer produce a
wrong read, only a call made at once. The ref copies are one module
(`ref/src/pends.ts`); the crate keeps its own, in parity by scenarios
(S-seed-peek-setup, -2, -3, -4) run in the interpreter, the oracle, the
reference compiler and `crate.ts --lower` (§7).

### 3.4 Copies through substitution (third review)

A function's or a closure's answer is summarized once, over placeholders
for its arguments (`args`), and substituted at each call. Before, a copy of
a placeholder was not recorded on the placeholder, so `fn copy(y) => [...y]`
answered `roles` itself at `copy(roles)`, and `copy(roles).reverse()` was
refused. Likewise a field written after a spread did not override what the
spread's placeholder would bring. The summary now records both on the
path:

- **`\0copy[except]` step.** `copied()` appends it to every `args` path and
  every answer path. Substitution applies it: the substituted value is
  `copied()` (its origins move to `rest_origins`), then each key in
  `except` is overwritten.
- **`overwrite(key)`.** A field written by name after a spread removes the
  field, adds `key` to every rest origin's `except`, and adds it to the last
  copy step's `except` on the placeholders. `set_field` is `overwrite` then
  `add`. `Omit<…>` uses the same `overwrite`.
- **Definite keys.** A spread overrides an earlier field only for keys it
  surely has: `definite_keys` reads a record literal's named keys and its
  nested spreads, an equation or value name's literal, and a conditional
  (the keys both arms have). A spread of anything else may or may not
  bring a key, so it joins (either).
- **Exact items.** `[save, quiet].slice(1)[0]`, `.at(-1)`, `.map(y => y)[1]`
  select the item when the array's length is known (`exact_items`: a
  literal without spread, a name bound to one, `map`/`toReversed`/
  `toSorted`/`with`, `slice`, `concat`), with literal indices. An index
  past the end answers nothing (no claim); an unknown length or index
  joins every item, as before. `map` invokes its callback per item when
  the length is known and at most 16. `reactive_place`'s item step uses
  the same exact selection (`exact_item`), so a message names the right
  item.

### 3.5 Shared facts across modules (third review)

`public()` strips `origins` before a signature is printed, because an
origin is a lexical symbol of the exporting module. So an exported RX
`fn getRoles() => roles` (a module-level shared array) lost its protection
at the importer: `getRoles().reverse()` was accepted. An exported fn's
answer now keeps a *place-free* form of the fact: `shared()` turns each
origin that names a place (a JS module's value or reactive state, as
`origin_text` decides) into `shares: [is_js_module]`, and each rest origin
into `copies: [(is_js_module, except)]`, recursively over fields and the
answer. Origins that are not places (a local, a parameter) are dropped,
so nothing lexical leaks. At the importer `localized(id)` turns them back
into origins on the imported name, and the message names it ("a JS
module's value that getRoles gives, which every reader of it shares", or
"reactive state that getRoles gives"). Copies made in the exporter stay
copies (`getRoles().slice().reverse()` is accepted). Sources' exported
values stay `public()` only (a source is its own place at the importer).

## 4. Soundness boundaries

The analysis is meant to be sound for the shapes it can see, and to say
*unknown* rather than guess. That is a goal measured by tests, not a
proof: the soundness round (§9.8) found wrong answers and checks that were
never made (a fn's parameter changed in place), each fixed with a control. The boundaries it keeps on purpose:

- **Unknown JS answers are not refused.** `pickJs(save)("a")` for a JS
  `pickJs` with no declared answer gives no summary, so it is not
  REJECTION_DROPPED. A declaration that says nothing makes no claim (04
  R-f-8).
- **Unknown spreads give either.** A spread of a non-literal in props
  (`{...rest}`), or a computed field, makes MO-11t not read the prop. An
  alias of a spread record (`r = {...}; <C {...r}/>`) is read as unknown
  too: precision is lost, but no verdict is invented.
- **Copies are shallow.** `[...roles]` is not `roles`, but
  `[...roles][0]` is `roles[0]` (W-1a's own wording: `copy[0].push(1)`
  still changes the source).
- **`reverse`, `sort` and `splice` answers.** `collection_result` treats
  their answer as a new array of the same items. In JS, `reverse` and
  `sort` answer the receiver itself. A mutation chained onto that answer
  is not reported as a second refusal, but the first call is already
  refused on the shared value.
- **Callbacks that are not identity.** `fns.map(x => () => 1)[0]` is a new
  function, so neither `rejecting` nor `origins` passes through it (the
  summary substitutes the callback's answer).
- **The summary's fuel.** Inference keeps its existing `busy` guard
  against recursive names. A cycle answers an empty summary, as before:
  an empty summary makes no claim of its own, but a rule that reads
  nothing from it accepts, so a recursion that alone reaches the import
  can be missed by the summary. A fn's `mutates` follows a recursion to what its body
  changes directly.
- **Emit-side E-4.** A pending value read through a context, or through
  an instantiating fn's `ref` parameter's peek, is still not followed
  (02 E-4's known limit, unchanged).
- **Definite keys and exact items are syntactic.** They follow literals
  and names bound by an equation or a value (`=`), not a `let` that may be
  reassigned, a parameter, or a call's answer other than the array
  methods listed in §3.4. Where they do not reach, a spread joins (either)
  and an item joins every item: a rewrite may be refused, nothing is
  accepted that the plain form refuses.
- **Per-item `map` is bounded.** A known length above 16 joins every item
  (one callback summary), as before.
- **Sharing through calls.** An exported fn or action names the
  receiver paths it may mutate. A separate positive proof records
  which arguments it releases and when an answer is a fresh list.
  A record receiver is proved separately on every branch. These
  proofs survive named re-exports (09 MO-3, version 11). A JS row's
  answer belongs to that module only as declared (R-f-8).

## 5. Termination

The new fields are finite sets over the program's symbols (and a field-key
list bounded by the literal's keys). `join` is a set union and `select` and
`copied` only move or filter entries, so every operation is monotone in a
finite lattice. The E-4 caller fixpoint adds a `(name | name.key)` to a set
only when it is absent, and the set is bounded by the block's declarations
and their literal fields, so it terminates in at most that many rounds.
Neither pass adds recursion: inference keeps its `busy` set and per-call
cache, and the emitters' `reads_pending` recursion is over the expression
tree, with closure bodies visited once per call site.

**Size, not only termination (third review).** A finite lattice can still
be exponentially large in its representation. Two growths were found and
removed:

- **Rest origins per place.** Joining two copies of the same place with
  different `except` lists kept both entries, so `aN = c ? {...aPrev, kN: []}
  : aPrev` doubled the list at each step (2^depth entries). `add_rest`
  (Rust) and `rests` (ref) now keep one entry per (place, kind) and
  *intersect* the `except` lists on a join: a key is excluded only if
  every way of reaching the value overwrote it, which is what a join
  means. A list is bounded by the number of places.
- **AC-1e taint.** Inference's handler taint for a `let` appended its
  dependencies' lists without removing repeats, so a chain of `let`s that
  each read the two before it grew as a Fibonacci sum (`infer.rs`,
  `infer.ts`). The lists are now deduplicated at each binding and merge.

What remains is the summary's *tree*: a field's value is cloned into every
record that holds it. A chain that nests the previous value twice
(`aN = {x: aPrev, y: aPrev}`) is a value of 2^depth nodes, whatever the
analysis does with it (§8).

## 6. Cost

Measured on 2026-12-15 with an isolated build (`RX_NO_ORIGINS` switching
`name_origin` off in the same binary, so the comparison isolates this
analysis from the rest of the working tree), 15 interleaved runs per side,
`rxc check`, 1-minute load 9–11 from other work. The numbers are medians:

| file | origins off | origins on |
|---|---|---|
| ports/ui-sdk/src/index.rx (32 kB) | 422 ms | 442 ms (+4.7%) |
| ports/tanstack-solid-router/src/index.rx | 60.1 ms | 60.4 ms |
| ports/solid-primitives/src/floating.rx | 149.5 ms | 148.4 ms |
| ports/solid-primitives/src/drag-drop.rx | 46.0 ms | 46.1 ms |

The first version built the place's message text at every inference of a
name (`reactive_place` per `Id`). It cost +12% on ui-sdk. The summary now
keeps the symbol and makes the text only when a rule reports. The
mutation check is deferred to the end of the walk (`Later::Mutation`, so a
closure in the receiver is summarized). It is queued only for a call to an
array mutator (`push`, …, and `.call`/`.apply`/`.bind` of one). The
remaining cost is the fields being cloned with each summary. No budget
was changed.

**Copy chains (third review).** `rxc check` on generated chains
(`a0 = {...roles}`, then a step per depth, then the shared field read in
the view or changed in a handler), 2026-12-15, one run per point, load
4–14 from other work. Before is the misuse benchmark's `after6` binary:

| chain | before, depth 12 | before, 16 | now, 16 | now, 32 | now, 64 |
|---|---|---|---|---|---|
| choice of a copy (`c ? {...p, kN: []} : p`), read | 492 ms | timeout (20 s) | 12 ms | 25 ms | 116 ms |
| same, changed in a handler | 3378 ms | timeout | 20 ms | 43 ms | 131 ms |
| both arms copies, read / changed | 1824 / 15871 ms | timeout | 11 / 17 ms | 30 / 45 ms | 111 / 150 ms |
| array choice, a copying helper, `map` choice, `\|\|` chain (changed) | — | — | 9–21 ms | 12–65 ms | 31–261 ms |
| handler `let` chain (AC-1e), depth 20 / 24 / 40 | 259 / 3692 ms / timeout (32 s) | | 43 / 46 / 104 ms | | |

The reference checker followed the same curves (its handler `let` chain
overflowed the stack at depth 16; it takes 0.23 s at depth 80 now). Growth
is now polynomial in depth (the remaining factor is cloning the chain's
fields, §5). The guards are the unit tests
`copy_provenance_stays_one_entry_per_origin` (Rust and ref: a 64-deep
choice chain keeps one rest origin) and the `deep chain` cases of
`ref/equiv.ts` (depth 40, five shapes, both checkers), which time out
with the old summary.

## 7. Tests

- **`ref/equiv.ts`**, a matrix of semantics-preserving rewrites and valid
  near-neighbours, run on both checkers (`rxc conform` and ref). It covers
  R-f-6 (dropped / handled / undeclared per form), W-1a on a JS module's
  value (in the view, in a handler, copies, an unknown identity) and on a
  source, and MO-11t (10 attribute orders). The forms are: direct, item,
  item at, field, field of a spread, field written last, item of a copy,
  item of a spread copy, identity `map`, `find`, choice, or, helper, called
  closure, equation alias, nested alias and `let`. 128/128 now, with
  crate/ref parity. With the pre-change compiler (the misuse benchmark's
  `after5` snapshot) it was 103/128: every failure was a rewrite missed,
  none a near-neighbour refused.
  (Third review.) The matrix is 219 cases. Added: copying and
  overriding helpers (`fn copy(y) => [...y]`, a record helper, an
  overriding helper, a closure's record, an IIFE), exact items
  (`.at(-1)`, `.slice(1)[0]`, `.map(y => y)[1]`) with the neighbours that
  select the other item, fields a later spread writes, the five deep
  chains (§6), and the same forms across modules: an RX sibling module
  (`./lib.rx`) and an installed RX package (`node_modules/kit2`, resolved
  through the `reactivescript` export condition), in the view and in a
  handler. 219/219 with crate/ref parity. The pre-change crate (the
  `after6` binary, `RXC=… SKIP="deep chain"`; the five deep chains are
  killed) gets 175/214: 13 refusals missed (10 W-1a, 3 R-f-6: exact
  items, a spread written last, a helper's answer across modules) and 26
  valid programs refused (copies through a helper or a callback, the
  other item, fields a later spread or a helper writes over, copies
  across modules).
- **`copy_steps_and_shares_survive_substitution`** (value.rs and
  ref/units.ts): the copy step and `overwrite` through substitution, a
  signature round trip of `shares`/`copies`, `public()` and `localized`,
  non-place origins dropped, and exact `at`/`slice`.
- **S-seed-peek-setup-4** and **`compiler/test/ssr-setup-wait.mjs`**
  (E-4's arguments evaluated as written). The scenario runs in the
  interpreter, the oracle, the reference compiler and `crate.ts --lower`.
  The Chromium test compiles with the crate's Node build and runs each
  program fresh, server-rendered and hydrated with a JS host that counts
  every call: dead arms and short-circuited operands never run, a live
  closure runs once, alias chains (`o = {get}; q = o; a = q.get`), a
  choice between closures and a closure a local function calls wait and
  appear, a later prop makes nothing again, a rejection makes nothing, a
  component gone first makes nothing, a disposed instance cleans up once,
  and two near neighbours are made at once. 52/52. Against the previous
  Node build and runtime (`RX_BINDING`, `RX_RUNTIME_DIST`) it reports
  20/52: the dead arm's and short-circuited operands' parse runs (a
  client error, and on the server the parse is called), the live closure
  runs twice, the alias/choice/local-fn/literal-item cases never appear on
  a fresh client, and a disposed instance had counted two calls. It runs
  in CI (`suites.yml`).
- **S-seed-peek-setup-3** (E-4 called closures: aliases, nested callers, a
  record field, an IIFE; rejection, disposal, a shadowing parameter). It
  runs in the interpreter, the oracle, the reference compiler and
  `crate.ts --lower`. `bench/misuse/repros/peek-seed-under-await/peekcall*.rx`
  and `uncalled.rx` run it in Chromium, server-rendered and hydrated.
- The parity suites (`crate.ts` in every mode, oracle, compiled, ssr,
  types, `cargo test`).

## 8. Left as it is

- **E-4's static part stays in two copies** (emit.rs; ref/src/pends.ts,
  shared by emit.ts and the oracle). It decides only whether a call waits
  (§3.2); parity is tested, not shared (§3.3).
- **Nested values double.** `aN = {x: aPrev, y: aPrev}` (or a choice
  between two such records) is 2^depth summary nodes: depth 16 takes
  1.1–1.3 s to read and 6–7.7 s to change, depth 32 times out. It was the
  same before this round. Sharing subtrees (an `Rc` per field) would fix
  the representation; it is a larger change than the review asked for.
  *Closed by §9.5*: a summary is bounded to `MAX_NODES` nodes, and an
  equation is inferred once per run of factory reads.
- **`reactive_place` / `row_place` still name the place** for messages,
  and remain the reactive-state test for a direct receiver. Origins
  decide *whether* a receiver is shared, and `reactive_place` says *what*
  it is.
- **`rejecting_answer` keeps its statement-body walk** for RX actions'
  `let`s and named `fn` results, which the summary does not see (a
  statement body is not an expression).
- **`given_prop` reads syntax.** Props are attributes, not a value the
  summary sees. It is now one ordered reader for both the value and the
  callback.

## 9. Where a function or a list may stand (2026-12-16)

The value summary (§3.1) answers "which value is this?" for the forms it
was written for. A fourth round (2026-12-15) put a second analysis beside
it, the *core analysis*: an abstract evaluator of JavaScript's own
operations, in each implementation, asked by R-f-6 and W-1a. It was exact
on the forms it modelled, and reviews kept finding forms it did not: a
conversion that calls `toString`, an untyped JS parameter, a method taken
off one value and run on another. Each was a program accepted with a
promise dropped or a shared list changed.

This round asks less of the analysis and more of the program. Three rules
say where a function that can reject, a change in place and
`Function.prototype`'s adapters may be *written*. They are read from the
syntax, so the summary no longer has to follow every way JavaScript has
of moving a value. With them in place the evaluator decided nothing on
its own any more, and it was removed (§9.1). What it was, its rounds and
their figures are kept in
[eval/results/evaluator-removal-2026-12-16](../eval/results/evaluator-removal-2026-12-16/README.md).
A review of the result the same day found programs the rules themselves
let through; this section is the rules as they stand after it, and
[eval/results/evaluator-removal-followup-2026-12-16](../eval/results/evaluator-removal-followup-2026-12-16/README.md)
has the before and after.

### 9.1 What was removed, and on what evidence

Removed from both checkers: the IR, the evaluator and its built-in table,
the per-site facts and their trust (`CoreFact`), the snapshot the deferred
queries froze, the `core` output of `rxc conform`, `rxc core-ir`, and the
golden vectors with their parity test.

Kept: the value summary, its bounds (§9.5), and the fixed point that finds
which parameters a function changes in place (`mutates`, 02 W-1a).

Before the removal one build ran with the evaluator on and off over 36 982
programs: the scenarios, the examples, the benchmark's tasks, the ports,
the reviews' probes, and 28 000 seeded handlers. Without it no program was
accepted that it had refused. 18 valid ones were refused that it had
accepted: 15 of the reviews' probes, 2 seeded handlers and 1 seeded
expression, none in an example, a port or a task. `ref/props.ts`'s fixed
run lost more: none of its 469 programs was refused wrongly before, and 43
were after (§9.6). The 870 rows of the
package misuse benchmark were the same either way. The reference without
its evaluator agreed with the crate without its own throughout. The same
experiment before these rules (the review's ablation) let 71 unsafe
soundness programs and 141 focused probes through: it is the rules that
made the evaluator redundant, not a lack of cases.

"Without it no program was accepted that it had refused" is a comparison
of two builds, not a proof of either. The review found programs both
builds accepted: a row's action called and dropped by a component, a list
kept by a callback's third argument, an id lost between two clicks. Of the
54 faulty programs written from it (`soundness/followup.mjs`), the checkers
accepted 35; none now.

### 9.2 A function that can reject (04 R-f-6a)

`uses.rs` / `uses.ts` walk each module once, before inference, and record
where every expression stands: called, awaited, given to a call at an
argument and a path in it, a field of a record, an item of a list, what a
function answers, kept in a source. The arms of a `?:`, `&&`, `||` and
`??` stand where the whole does. A function whose value rejects may stand
where its answer's fate is known:

| where | |
|---|---|
| called | what becomes of the promise is R-f-6's question, as before |
| an attribute | its component's or element's own contract (`drops`, R-f-6) |
| an argument | when the parameter is known to take what it answers: an RX function's whose every use awaits or answers its call (`accepts`, inferred), or a JS parameter declared as a function that answers a promise, or whose declaration says it handles it |
| a field of a record, under a name | judged again where the record goes, under that path |
| an equation or a local whose value is that record | its fields are still known by name |

Anywhere else (an item of a list, an alias of the bare function, a source,
a field JavaScript calls by itself such as `toString`, a parameter typed
`any`, `unknown`, `Function` or a bare type parameter) it is refused:
`REJECTION_DROPPED` when it is handed to a call, `REJECTING_FUNCTION_VALUE`
otherwise. The way through is always the same: hand over a function that
catches the failure.

Whether a parameter is handled is a fixed point over the module's
functions (`resolve_params`), written in a signature as `accepts(["0", "1.run"])`
(09 MO-3): the argument, then the field of it, that an exported function
calls and handles. So `run({ run: save, label: "Save" })` is accepted when
`run` awaits and catches `o.run()`, in this module or another. A parameter
is accepted when *every* use of it handles what it answers. One use that
does not (a call whose promise is dropped, a hand-off to something typed
`any`, a template that may convert it) takes the word away. A field the
callee never reads is not accepted either: nothing says what becomes of it.

A component's props are parameters and are judged the same way, through
the component's contract in its signature (`drops`): a prop reached by a
row of a list (`for a in props.actions { … a.run() … }`), by `forEach` or
`find`, given to a helper, put in a context, or handed on whole
(`register(props)`).

The signature's version is 3. One of another version is refused with the
file, both versions and the command that rebuilds the package: a signature without the
word would otherwise read as "accepts nothing", and blame the caller.

**One mistake, one report.** The same function can be reported where it is
called and dropped (`REJECTION_DROPPED`, R-f-6), where it is handed over
(`REJECTION_DROPPED`, R-f-6a) and where it is kept
(`REJECTING_FUNCTION_VALUE`, R-f-6a). The dropped call is told first,
because that is where the failure is lost. The search that found it keeps
the expressions it went through, and a holder it went through is not told
again. Then hand-offs, then holders. A list's method whose callback gives
an item away (`xs.forEach(q => { register(q) })`) is reported at the call
when nothing on the way was.

### 9.3 A change in place (02 W-1b)

`xs.push(x)` and the eight other methods of W-1a are written on a list the
function made and alone holds. The walk tracks a local from the literal or
the copy that made it (`[]`, `[...rows]`, `rows.slice()`, `rows.map(f)`)
until something else may hold it: a write, an argument, a field, an
answer, an alias, a closure given away, a turn of a loop that made it
before. A list's own callbacks (`forEach`, `map`, `reduce`) run before
they answer, so a change inside one counts as the function's. They are
also given the list itself: a callback that names its third parameter, or
takes the rest of them, holds the list, and so does a function given by
name unless its parameters are known to read the item only. `await xs` is
`xs`: a list is no promise, and the await answers the same one.

A name is not enough to know a list's method. A receiver is left alone when
its declared type is no list (`a: Animation`), when the record it names was
written with a field of that name, when the value's summary has one, or
when it is a library's draft (09 MO-10i). And a method that makes a copy
counts only when the receiver is known to be a list: an object that
declares a `filter`, `slice` or `concat` of its own may answer its cache,
whatever the declared type of the answer (`table().filter("x").sort()`).
`NonNullable<string[]>` and `Iterable<string>` are types a caller can
meet with its own list, so a parameter of one is the caller's. For `any`
the two questions are answered separately: it is not trusted to copy, and
a change on it is refused.

### 9.4 Adapters (04 R-io-5a)

`f.call(…)`, `f.apply(…)` and `f.bind(…)` are refused when `f` is a
function the rules ask about: an `fn`, an action, a closure, a declared
function, or a value with an effect, an answer or a change of its own. A
field of that name on a record or a JS instance (`port.bind(close)`) is
that field.

### 9.5 Bounds

`ref/bounds.ts` (in CI) checks both checkers on adversarial modules and
compares their signatures byte for byte:

| case | before | now |
|---|---|---|
| copies 14 deep (`aN = on ? {...aPrev, kN: []} : aPrev`), signature | 2.52 MB | 0.2 KB |
| records 64 deep (`aN = {x: aPrev, y: aPrev}`), signature | 2^64 nodes (not printable) | 7.3 KB (budget 10 KB) |
| records 64 deep, crate time | 1.5 s after the bound (n² re-inference) | 94–108 ms at load 13–18 (budget 200 ms) |
| two modules (`getBoth() => ({cmd: save, list: roles})` re-exported) | R-f-6 and W-1a found | same, both checkers |
| MO-9 signature read in place, keys reordered | different `b.rx` signature | identical text |

Three changes make it hold:

- **Copy steps join.** Two parameter paths that differ only in their
  trailing copy steps are one path whose except-list is the intersection
  (`args_add` / `argsJoin`). A copy of a copy is one copy.
- **`bounded()`** (value.rs, value.ts). A record or list summary keeps at
  most `MAX_NODES = 256` nodes in a signature (`exported`, applied to every
  export's value, its fields' and its result's) and `LOCAL_NODES = 512`
  inside the module. Past that it keeps its fields to the deepest
  level that fits; a record's own keys are always kept (the allowance is at
  least what its keys and one node each below take). Each node at the cut
  holds the join of what is below it under a *recursive* `*` (a `*` cycle):
  a field read below it, at any depth, is any of them, so may-facts are
  kept and paths are lost.
- **One inference per run of factory reads.** Consecutive deferred
  `FactoryRead` jobs share an `Inference` (`factory_inf`/`factoryInf`),
  reset when another kind of job runs or when the inference's cycle count
  grows.

The reference checker is 3–5× slower than the crate on the 64-deep
records. It has no budget.

A fourth, for §9.2: the checks of a function's uses ask for the value of
the same names many times, so they share one `Inference` (`settled`),
dropped when a recursion cut it short, and one answer per name. Without
them the 64-deep records took 3.3 s.

A fifth, for the search that lets a report name every holder it crossed
(§9.2): a chain of copies or choices (`fN = on ? fPrev : gPrev`) has
2^N paths, and the first version followed each. Names are now answered
once per set of entered calls and local bindings (`reach_lets` /
`reachLets`), and after eight different paths asked of one name the path
is widened by dropping its except-list (`new_path` / `newPath`). Widening
only adds places reached, so it can cost a refusal, never miss one.

The time budget is measured on a machine with nothing else to do: the
64-deep records take 94–120 ms then, and have taken 200–313 ms with other
builds running. The budget was not raised. Since 2026-12-18 (follow-ups)
`ref/bounds.ts` measures the crate's CPU time (user + sys, POSIX `time
-p`; the wall clock where `/usr/bin/time` is missing) and re-measures a
miss twice, the least counting: the wall clock measured the run queue,
not the work. The 64-deep records cost the same in the build before the
follow-ups (122 ms alone) and after (125 ms), and 120–130 ms of CPU
whether the machine is idle or runs 28 busy loops on its 14 cores
(eval/results/callback-followups-2026-12-18).

A sixth (2026-12-18): the callback analysis (02 C-3, 03 O-4b) had depth
limits that made it miss a callback past them, not merely cost time — 8
nested closures, 4 levels of a value's fields, 16 alias steps, 8 steps to
a prop, 64 fixpoint rounds. Each became a traversal bounded by what it
reads: a closure is entered once per search (a work list, no recursion),
a value is read whole (it is `LOCAL_NODES` at most), a chain of names
ends where a name repeats, and the fixpoint ends when nothing grows (each
summary a set of parameter positions; one round more than there are
parameters at worst, every position if that were ever reached). The
callables are ordered callees first, so a chain of 130 actions takes one
round and one to confirm. `ref/bounds.ts` has eight cases for it
(closures 40 deep, an fn's closures 40 deep, 130 actions, fields 48 deep,
64 member aliases, 64 closure aliases, one of 400 fields, and a deep value
never called), each with a budget of 1–1.5 s for the crate; the 40-deep
closures spend most of their time in the rejection search (§9.2,
`resolve_drops`), as before. Not bounded by this: that search, and value
inference of a chain of named closures, grow faster than linearly with
nesting (a 200-deep nest took 11.5 s, and 1,000 overflowed the stack,
before this change as after) (eval/results/callback-bounds-2026-12-18).

A seventh (2026-12-18, follow-ups): those overflows and the slow chains
are bounded now (11 CP-9). The parser refuses nesting past 256 counted
levels (`NESTING_TOO_DEEP`), and an inference opened past 256 others
refuses the module (`ANALYSIS_TOO_DEEP`); the name-confinement walk
(`tainted`) counts its own nesting against the same limit. A refusal at
the limit claims nothing, so a pathological program is never passed
unchecked. Callback facts became paths (02 C-3): a position and up to 8
keys, joined so that a covering path absorbs the paths below it except
those through an answer (`"()"`), which keeps each summary a bounded
set; the fixpoint's bound becomes the positions times 9. What remains is
cost within the limits: a chain of 128 fns, the deepest checked, takes
under a second where it took 27 s, and the costliest refusals (a
10,000-fn chain) take seconds; the evidence README has paired timings
(eval/results/callback-followups-2026-12-18).

### 9.6 Tests

Every suite runs the two checkers and compares their diagnostics.

- **`ref/props.ts`** (`npm run props`) writes one use of a value in many
  equivalent ways (records, spreads, factories, IIFEs, adapters, correlated
  tests, items of literals and of `concat`/`slice`/`at`, aliases, `let`s),
  beside a valid near neighbour. `--extended` adds changes in place before
  the read, optional declarations, nested adapters and iterators, in place
  and through functions of the module and of another.
- **`ref/handlers.ts`** (`npm run handlers`) writes whole handlers: two to
  five statements that move a rejecting function and a source's list
  through closures, helpers, records, choices and JS functions, and call or
  change them. `--modules` puts the helpers in a module of their own.
- **`ref/overlaps.ts`** (`npm run overlaps`) writes two to four actions that
  read, wait, write and call one another, starts every ordered pair of them
  and lets their answers arrive in five orders. An update the program loses
  is what must be refused (06 AC-1h). `--modules` puts some of the actions
  in a module of their own, and `--shapes` also hands them to a component
  through a record, a hook, props, closures and a context, of its own
  module and of another. How an action is reached changes nothing of what
  it does, so what loses an update is refused in all nine.
- **`ref/shapes.ts`** (`npm run shapes`) writes one click, a few calls that
  read and write two sources, in sixteen shapes: with names of the
  component, of a module, of a hook, of a record, of a context and of
  props, and through another component or module. The verdict must be the
  same in each. A model of a few lines says which programs lose something
  in one change, and Solid must end where the model does.
- **`ref/soundness.ts`** holds the reviews' programs, one verdict of
  JavaScript's each (§9.8); `compiler/test/followup.mjs` runs the last
  review's in Chromium, the valid ones as compiled now and the faulty ones
  as a compiler from before compiles them (`RXC=`); and **`ref/focused.ts`** the focused review's
  617 probes and 121 controls.
- **`ref/equiv.ts`** is §7's matrix.

The expected verdict is JavaScript's: the program is run, and a promise
nothing handles, a shared list that changed or (`handlers`, 2026-12-22) a
source read after the run wrote it is what must be refused. A
**missed refusal**, a disagreement between the checkers or a crash fails
the suite. A **valid program refused** is counted in one of two ways:
*wrongly*, when a rule believes a fault that cannot happen, or *for its
form*, when every code is one of §9.2–9.4's (`ref/restrictions.ts`). The
two are never added up into a pass: each fixed corpus lists its own by name
and code (`soundness/known-refusals.json`, `focused/differences.json`,
`focused/controls.json`), and the fixed seeded runs have a ceiling.

Measured 2026-12-16, the compiler before the three rules against the one
after, each cell *unsafe programs accepted / valid refused wrongly / valid
refused for their form*:

| corpus | unsafe | valid | before | after |
|---|---|---|---|---|
| `handlers`, seed 2, 6 000 | 2 919 | 3 081 | 810 / 230 / 0 | 0 / 230 / 1 254 |
| `handlers --modules`, 6 000 | 2 902 | 3 098 | 801 / 274 / 0 | 0 / 274 / 1 376 |
| `props --extended`, 4 010 | 2 031 | 1 979 | 0 / 100 / 0 | 0 / 91 / 1 648 |
| `soundness` (before `forms.mjs`) | 417 | 149 | 0 / 20 / 0 | 0 / 39 / 63 |
| `focused` | 481 | 109 | 0 / 27 / 0 | 0 / 38 / 30 |

**What the verdict left out, 2026-12-22.** `handlers` compared the program
with two faults only. Of the 63 valid handlers its fixed run counted as
refused wrongly, 48 read a source after writing it (`STALE_OWN_READ`,
06 AC-1d) and were refused rightly, and 13 hold a closure that nothing in
the handler calls and that would drop a failure or change a shared list if
something did. Those are now counted apart. Two were wrong. Asking for
stale reads also showed unsafe handlers accepted: none of the checks
followed a source into the closure of a `forEach` (AC-1d says what is read
there now). After it, unsafe accepted / valid refused wrongly / for a
closure nothing calls / for their form, over programs that are JavaScript:

| run | unsafe | valid | |
|---|---|---|---|
| fixed, 1 500 | 783 | 717 | 0 / 2 / 14 / 273 |
| seed 7, 2 500 | 1 300 | 1 200 | 0 / 4 / 27 / 460 |
| seed 21, 2 500 | 1 307 | 1 193 | 0 / 3 / 14 / 435 |
| `--modules`, seed 8, 2 500 | 1 330 | 1 170 | 0 / 3 / 21 / 516 |
| `--modules`, seed 22, 2 500 | 1 331 | 1 169 | 0 / 5 / 27 / 497 |

What is still refused wrongly depends on one test written twice (`if (on)
{ … } else { (on ? src : copy).sort() }`), which no rule relates, or on a
loop over a list of one item, whose second turn is taken as possible. The
tables below are of the checkers and the verdict of their day.

**What precision it cost.** Two different things, not to be added up.

*Refused for their form* is the rules' own price, and deliberate: the
program is safe, the rule does not try to find out, and the message names
the rewrite. It is high on these corpora because they are written to spell
one use in unusual ways. The review counted 3 367 of 8 263 valid handlers
(41%). The rules have since learned fields (`accepts(["0.run"])`), lists
filled by a local closure and copies made by a function of the module.

*Refused wrongly* is a defect: a rule believes a fault that cannot happen.
Removing the evaluator added some, and the first version of this section
did not say so. `props`' fixed run had none with the evaluator and 43
without it. The review's work took few of them away; it was about faults.

Valid programs refused, *wrongly / for their form*, by the checkers the
review read and by the ones after it, on the same seeds:

| run | valid | when reviewed | after |
|---|---|---|---|
| `handlers`, fixed, 1 500 | 768 | 63 / 325 | 63 / 275 |
| `handlers`, seed 2, 10 000 | 5 071 | 417 / 2 102 | 417 / 1 772 |
| `handlers`, seed 717171, 10 000 | 5 049 | 397 / 2 039 | 397 / 1 715 |
| `handlers --modules`, seed 3, 10 000 | 5 129 | 401 / 2 243 | 401 / 2 235 |
| `props`, fixed, 469 | | 43 / 156 | 42 / 156 |
| `props`, seed 818181, 1 569 | | 92 / 520 | 90 / 513 |
| `props`, seed 919191, 1 569 | | 85 / 534 | 80 / 526 |
| `props --extended`, seeds 2, 3, 2027, 30 030 | | 824 / 12 368 | 820 / 12 186 |

They are mostly the two §9.9 names: correlated tests and an item read by
position. The ceilings of the fixed runs are where they were. On programs
people wrote the price is small. The examples and the six misuse
applications needed no change; the solid-primitives port needed four
modules (queue, media, sortable, analytics) moved to copies or JS
contracts; no other port changed. Of the benchmark's repros, two valid
ones are refused for their form
(`unawaited-rejecting-command/mapped-awaited.rx`, `not-identity.rx`): both
keep rejecting functions in a list and await each, which the rule does not
follow.

Seeds the code was not written against: handlers 616161, 717171, 20001,
20002, 20003 and two from the clock, plain or with `--modules`, 10 000
each; extended expressions 20001, 20002 and two from the clock. 0 missed,
0 disagreements, 0 crashes. On the way 717171 found one miss
(`[1].map(k => held).forEach(q => { host(q.go) })`), which the first
version of this work had let through; `followup.mjs` keeps it and its
variants, some of which the reviewed compiler accepted too.

**A copy costs time.** A list kept in a source is copied to be changed
(`queue := [...queue, x]`), where the port's queue pushed in place before.
Measured per operation: about 1 µs at 1 000 items, 5 µs at 10 000, 105 µs
at 50 000. That is the price of readers that can hold the old list; a
queue of tens of thousands belongs in a JS module that declares what it
does. Such a declaration is a claim nothing checks.

### 9.7 E-4 runtime-first

Before this round, a setup call waited (`__rt.instance`) only when the
emitter found a pending read in its arguments. The Astra review gave three
programs where the read was reachable but not found: a factory's closure,
a factory's record, and a record's closure through `.call`. Each made the
instance with a pending value. The decision is now inverted. A call waits
unless its arguments are **proven settled** (`note_settled` /
`settled_under` in emit.rs, `ref/src/pends.ts`). Proven settled means one
of:

- an action;
- a pure import;
- an equation or source whose expression is proven settled;
- a local fn whose tail is.

Fn parameters, `ref` arguments and closures over memos are not proven
settled, because a caller may pass a pending value. They wait.
`__rt.instance` reads the arguments in a memo and makes the instance
once (how they are read changed since: "Setup lifetime" below). When the arguments are already there, it makes the
instance during the component's setup render effect. The cost is one
owner, one memo and one render effect per call site per component
instance.

Tests: the three counterexamples, a side-effect-only setup, three near
neighbours and seeded compositions in `compiler/test/ssr-setup-wait.mjs`
(Chromium: fresh, server-rendered, hydrated; 113 checks then, 178 now;
the build and runtime of before got 99 of the 113), and the S-seed-peek-setup scenarios in
the interpreter, the oracle, the reference compiler and
`crate.ts --lower`.

Cost on the ports (396 modules, 362 compiled by both builds):
`__rt.instance` call sites went from 342 to 2601, and compiled output from
10 304 789 to 10 461 250 bytes (+1.5%). Most of the new sites are calls
given a parameter or a ref argument (e.g. ui-sdk's
`create(primitive, options)` in `usePrimitive(…, ref options)`). Proving
those settled would need the callers' arguments (an interprocedural
`settled` fact in the signature), which is left for later.

**Stage 3 (2026-12-15): a fast path, measured and taken out.** The aim
was to make a waiting call whose arguments call nothing (no call,
`await`, spread or context read) at once when those arguments are
already there, falling back to the memo and effect only when they throw.

- *Measured.* 1000 rows × 3 primitives in Chromium: heap after mount
  5127 → 3500 KB (−32%), hydration 15–17 → 13–14 ms, disposal −15%,
  fresh mount −7%. 614 of the ports' 808 waiting sites qualified.
- *First version: the probe under the component.* Its pending read throws
  into the component's pass: "untrack stops dependency tracking, not async
  settlement", and a pass that reads a source with no value is re-run
  when the source answers. Caught there, the throw masks the load.
  Solid's dev build reports CAUGHT_REACTIVE_READ (or
  PENDING_ASYNC_UNTRACKED_READ), and the fresh page failed.
- *Second version: the probe with no owner.* It passed the 180 checks of
  `ssr-setup-wait.mjs`, but the ports refuted it:
  - ui-sdk: `target = targetOf(controller) ?? (use nearest)`; inside a
    helper, `themed(peek owner, …)` read that accessor with no owner, so
    the context read answered null and the call crashed;
  - solid-primitives: a negative control went quiet ("owners made in the
    browser only are caught when hydrating").
  A prop's getter or an accessor anywhere in the chain may read a
  context, so no rule over the argument's syntax makes a read
  owner-independent. Solid has no public owner that keeps the context
  chain without a pass the throw lands in.
- *Taken out, both emitters and the runtime*, as "kept only with
  evidence" requires. What stays:
  - a call that fails as it is made is made once, and its failure is
    thrown to every later reader. Before, the server's late attempt and
    the view's read each made it: called twice, fresh, on the server and
    hydrated (the pre-change runtime fails these 6 checks);
  - the cases written for the fast path, as tests of the waiting path:
    a pending prop's `peek`, an alias, record and template, a closure
    beside a pending read, `await`s around instances (hydration ids), a
    call beside the pending read, and rejection, disposal and a failing
    call on both shapes.

  `ssr-setup-wait.mjs`: 113 → 155 checks.

A sound fast path would need a per-site fact the emitter can trust:
which reads may suspend and which need an owner, through props and
accessors across components. That is the interprocedural `settled` fact
above, not a runtime probe.

**Setup lifetime (rewritten 2026-12-16).** A waiting instance takes its
value arguments once. What they make, and the owner they are handed, live
as long as the component:

- The arguments are read untracked, under an owner of their own below the
  memo that waits for them (`ref/compile/setup-first.ts`, shared by the
  browser runtime, the server runtime and the oracle). The pass that
  succeeds leaves the memo nothing to follow, so it is not run again.
- They were read tracked. A value an argument had only peeked at then ran
  the memo again when it changed, and disposed what the first pass made.
  Solid Primitives' `createSubRoot`, `createDisposable` and
  `createSharedRoot` take their caller as owner by default, so they lost
  their roots: 15 of that port's upstream tests failed (dismissable 6,
  floating 4, rootless 4, tween 1). They failed the same way with the
  compiler of just before the evaluator was removed, so the removal was
  not the cause; the waiting calls of this section were.
- A pass that finds a value missing is made once more, tracked. An
  untracked read waits too, but does not place the memo after the
  equation it waits for, and an alias of a pending prop read `undefined`.
- An instance given to another setup call that waits for the same value is
  brought up to date before it is read. Without it the second call was
  made from nothing.
- A factory called with no owner (`factory()` from JavaScript, outside a
  component) makes its instance at once and installs no effect. If a value
  is missing, its accessor tries again when it is read; a failure is
  thrown to the caller. An instance of a component that failed keeps its
  failure until remount.

Tests: three cases in `compiler/test/ssr-setup-wait.mjs` (an instance
given to another, beside an alias and a closure, a chain of three; fresh,
server-rendered, hydrated), the owner probes of `runtime/test.mjs` on both
builds, and the 3 704 upstream tests. The SSE hydration test keeps its
deliberately misaligned client, in the settled and the waiting case.

### 9.8 Soundness controls

`ref/soundness/*.mjs` are the programs reviews got past the checkers, each
kept with its safe neighbour. `controls.mjs` has one or more per mechanism
the soundness round fixed in the summary, and those fixes stay: recursive
`*` under a bounded record, a record's own keys always kept, items and
iterators of the collection methods, an adapter read off another function
(`quiet.bind.call(save, null)`), a fn's `mutates`. `forms.mjs` (2026-12-16)
has the ones §9.2–9.4 closed: an untyped JS parameter, directly, in a
closure, a record and a list; the conversions that call a function (a
template, `+`, `join`); callbacks handed on through one to three
functions; and names a list's methods share with a record's fields.

`followup.mjs` (2026-12-16) has the programs of the review that came after:
78, in three groups. *callback*: props, rows, contexts and records that
hand a rejecting function on, in one module and several. *list*: the ways
a list is shared or is not the function's own. *update*: an id read beside
a held write. Each fault has its safe neighbour. `compiler/test/followup.mjs`
runs them in Chromium. Of the faults a compiler from before accepts, 34 of
35 show at run time (an unhandled rejection, a list changed under its
reader, two requests with one id). The other is refused as JavaScript has
it, and harmless as compiled: a template prints a record as JSON and never
calls its `toString`.

### 9.9 Limits, and left for later

Not seen, by either checker:

- a list's method named by a value (`let k = "push"; rows[k](1)`); a
  literal name in brackets is;
- what a function typed `() => any` or `() => unknown` answers, when it is
  called: a declaration that says nothing makes no claim (R-f-8);
- hidden state of a JS module: a function it was given legitimately and
  calls again later, dropping the second promise;
- whether a JS function does what its declaration says: `pure` on one that
  sorts its argument in place is believed. The solid-primitives port has
  one (`sortable-platform.js`, `arrange`, which sorts in place when its
  caller asks for it, as upstream's does);
- a list's method taken off it (`let m = src.sort; m()`), which throws
  when it is run;
- for `LOST_UPDATE`: a source written by an action of another module,
  whose signature does not say which writes are functional;
- a function stored in a source (04 R-io-3b) where nobody sees both ends:
  one module gives a command to the store's action, another one calls the
  source while rendering, and neither imports the other. The module that
  imports both is checked for what it gives itself;
- an `any`, or a value wider than its type, that a component gives to a
  closure of its parent's that stores it (`set={(v: Row[]) => { rows := v }}`,
  called as `props.set(bad)`): the closure's parameter is taken as its
  type says;
- what a component of another module gives to a function prop it calls
  while computing (04 R-io-3c): the signature says that it calls the
  prop, not what with;
- the accumulator of `reduce<any>` that starts as data and becomes a
  record with a function;
- a value typed `any` whose origin the module cannot see (a JavaScript
  function's answer, a parameter of an exported callable), once it has passed a
  parameter or an answer declared as data;
- a command stored by an action that a component of another module, or a
  context, was given and calls with it: `each(io, put)`, where a function
  is given both, is read (04 R-io-3b);
- a JS function that keeps what it was given where no declaration shows it
  (`keep(tick)` answers nothing and a later `run()` calls it). This is state
  hidden in JavaScript and outside the guarantees: the declaration is what RX
  reads. Also a JS function whose answer type has the shape of a parameter's
  record under another name, a JS parameter whose declaration marks it as a
  handler, and a primitive that `instantiates`;
- for `STALE_WRITE_BACK` (06 AC-1e): a draft's own statements; a second name
  of a list changed in place; what a function of another module, or one
  bound inside a callback, closes over; and a field named on purpose
  (`{ ...x, name: old.name }`), which is taken as meant; an old row taken
  out and added back (`xs => [...xs.filter(x => x.id !== r.id), r]`), which
  reads as putting a removed row back; a call that joins the present value
  and an old one (`merge(x, r)`, `Math.max(v, old)`); an equation or `fn` of
  another module; and, for what a `catch` starts from, a read of an equation
  that failed;

Refused though nothing can go wrong, and why:

- a command given to a JS function whose answer is a function that could
  call it by its types and does not (`(f: () => number) => () => number`):
  the declaration does not say;
- a command given to an action that stores it in one of two sources by a
  flag, where a view calls the other one only: the arms are joined;
- a body with more than about 13 loops, one inside another (11 CP-9b);
- two tests of the same source in separate fields, or through a function:
  the summary does not correlate them;
- an item read by position after `concat`, `fill`, `reverse` or `sort`:
  the summary joins the items (the evaluator kept the positions);
- a change in place from a closure a JS function runs: whether it runs at
  once is not in its declaration. Give the module that owns the list a
  method that changes it, and declare it;
- an alias of a function that can reject (`let go = save`), and one kept
  in a list, even when each is awaited;
- a source called while rendering when more than 8 sources are called by one
  value: it then counts as calling any source, so a command stored in
  another one is refused too;
- a field the callee never reads (`run({ run: save, done: save })` where
  `run` ignores `done`);
- a count or another scalar read off a list of closures
  (`[all.length]` given to a prop that keeps it): the list is counted as
  kept;
- a list that is always empty, made from closures
  (`all.map(f => () => f()).slice(0, 0)`);
- a copy made by a function of another module (`let xs = fresh(src)`):
  signatures do not say that an answer is new. Within a module it is seen.

Left for later: an interprocedural `settled` for E-4 (§9.7), nested wide
records past `LOCAL_NODES` (§9.5), the reference checker's speed on the
bounds cases, and guarded development (a dev build that checks at run time
what a rule assumed), which lost its per-site facts with the evaluator and
would start from the uses of §9.2 instead.

### 9.10 The language server's watch fallback

`rx-tsc --watch` lists folders through one bounded, rotating scan
(`createScan` in `tooling/rx-language-server/src/watch-fallback.js`). Each
check lists at most 4000 names and resumes where the previous check
stopped. Before, the same prefix was relisted every time, so a lost event
for `zbad.rx` beside 4020 other files was never made up for. It is now
found within two checks (`test/watch.js`).
