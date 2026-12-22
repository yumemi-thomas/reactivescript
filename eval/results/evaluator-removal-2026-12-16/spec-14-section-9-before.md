<!-- spec/14-analysis.md §9 as it stood before the core analysis was removed (2026-12-16). Historical: nothing here is
     current. The evaluator it describes is in removed-sources.tar.gz beside this file. -->

## 9. The core analysis (fourth round, 2026-12-15)

The value summary (§3.1) answers "which value is this?" by composing
per-expression facts. It is precise for the forms it was written for and
blind to the rest: each rule that needed a value (R-f-6's rejecting
answer, W-1a's shared receiver, IO_IN_REACTIVE's callee) grew its own walk
over syntax, and an equivalent program written another way (a factory's
record, `.call`, a correlated choice, an item of a concatenation) got
another verdict. This round adds **one semantic evaluation** of an
expression's value, shared by those rules, in each implementation:
`ref/src/core.ts` and `compiler/src/analysis.rs` (not `core.rs`: Rust's
`core` crate owns the name). It adds no syntax, no declaration word and no
rule; it changes which programs a rule's existing question is answered for.

### 9.1 IR

An expression (or a statement body) is lowered to a small IR whose
operations are JavaScript's own:

| op | what |
|---|---|
| `const`, `local` | a primitive literal; a name (resolved by the checker's hook) |
| `join` | `?:`, `&&`, `\|\|`, `??`, the test kept (a `?:`'s test is evaluated) |
| `array`, `record`, `closure` | allocations, each a numbered site (pre-order) |
| `get` | a field or an item, the key literal or an IR |
| `call` | a call; a method call keeps its receiver (`this`) |
| `await`, `coerce`, `copy` | a promise's value; an operator whose answer is a primitive; an object rest |
| `opaque` | what the analysis does not model (named) |

Statements: `let`, `expr`, `return`, `if`, `iterate`, `write`, `try`.
`rxc core-ir` prints the lowering of a JSON list of expressions;
`ref/core-parity.ts` holds both lowerings to 63 golden vectors
(`ref/core-golden.json`) byte for byte.

### 9.2 Evaluation

One bounded abstract evaluator. An abstract value is a set of

- **objects**, interned by `site@callstring` (call strings of length 2): a
  site allocated again in one query is a *summary*, updated weakly (its
  fields, items and closure scopes joined, never overwritten);
- **leaves**: what the analysis does not see into (an import, a source, a
  prop, an action, another module's function), each carrying its value
  summary (`Value`, MO-3), which is how facts still cross modules. A leaf
  whose calls another walk records (props, sources, context) is *held*:
  calling it answers *unknown*, so the core never decides for that walk;
- **primitive constants**; and
- an explicit **unknown**, with the reason (a bound spent, an operation
  not modelled).

Built-ins are a declarative table keyed by the receiver's kind (array,
function, iterator, record, promise), looked up by own key only: a record's
own field `call` is that field, `Function.prototype.call` is a function's
adapter, and a built-in does what it does to the `this` it is called with
(`[].valueOf.call(roles)` is roles; §9.10). A `?:` that tests a held value
again inside one of its branches answers as the enclosing test did
(`on ? x : (on ? y : z)`), keyed by the value's identity (the binding and
every key read from it), never by its text: `flags[0]` and `flags[1]` are
two values. The assumptions end at any call (a call may write the source).
A record's field lookup is
memoized per (object, key, heap version) with a cycle guard. Without it, 40
levels of conditional spreads were exponential, and `rxc conform` hung on
`equiv.ts`'s deep chains.

Bounds: 20 000 steps per query, call depth 12, call strings of length 2,
`map` over at most 16 known items, 6 rounds for code that may run more than
once (a loop's body, a callback, a block's changes in place). A spent bound
is *unknown* for the whole query, never a verdict, including a bound spent
on a path whose answer was dropped (a callback's, a block's: §9.10).

### 9.3 Consumers

A rule asks the evaluation and gets an answer only when it is **complete**
(nothing unknown on the way). An incomplete one leaves the rule to the
value summary and its walks, as before. A complete answer skips those
walks, so a complete answer must be a sound one: an evaluator that says
"complete" while missing a change in place or an assumption that no longer
holds accepts what the walks would have refused. The fourth round's
evaluator did, in 36 of the review's 436 probes (§9.10). "Losing precision
never invents a verdict" holds only of answers marked incomplete.

- **R-f-6** (`rejecting_answer` / `rejectingAction`): does this call
  answer the promise of a function whose row declares `rejects(…)`?
  Asked first for member, index, call, `?:` and `&&`/`||`/`??` callees.
- **W-1a** (`mutation_check`): the places a receiver may be. A complete
  answer with no shared place accepts; otherwise the summary's origins
  decide, as before.
- **IO_IN_REACTIVE / effect of a method call** (`infer_call`,
  `invocation`): a method the value summary would read as the callee's own
  field (`*` matched any name) is an array built-in when the receiver is
  only arrays (`builtin_method`).
- **ASYNC_CALLBACK** (not the core: the summary) looks through
  `.call`/`.apply`/`.bind` adapters for the callback's own promise.

### 9.4 Staged migration (what moved, what did not)

1. *Done.* The IR, the evaluator and the three consumers above, in both
   implementations, with byte parity of the IR and of every verdict
   (`crate.ts` in all modes, `equiv.ts`, `props.ts`).
2. *Done.* Signatures: canonical, deterministic text (the ref prints a
   value with the crate's field order: a signature read in place with
   its keys reordered prints the same), bounded size (§9.5).
3. *Not done.* The syntax walks are still there as fallbacks for
   incomplete answers: `reactive_place`/`row_place` (messages),
   `rejecting_answer`'s statement-body walk, `given_prop`. Each can go when
   the core answers its whole domain. The property suite (§9.6) is the
   measure.
4. *Not done.* E-4's static part (§3.3) is not on the core. Since this
   round it is runtime-first (§9.7), so its precision is now a cost
   question, not a soundness one.

### 9.5 Bounds

`ref/bounds.ts` (in CI) checks both checkers on adversarial modules and
compares their signatures byte for byte:

| case | before | now |
|---|---|---|
| copies 14 deep (`aN = on ? {...aPrev, kN: []} : aPrev`), signature | 2.52 MB | 0.2 KB |
| records 64 deep (`aN = {x: aPrev, y: aPrev}`), signature | 2^64 nodes (not printable) | 7.3 KB (budget 10 KB) |
| records 64 deep, crate time | 1.5 s after the bound (n² re-inference) | 58–83 ms; 94–108 ms with `LOCAL_NODES = 512` (§9.10) at load 13–18 (budget 200 ms) |
| two modules (`getBoth() => ({cmd: save, list: roles})` re-exported) | R-f-6 and W-1a found | same, both checkers |
| MO-9 signature read in place, keys reordered | different `b.rx` signature | identical text |

Three changes make it hold:

- **Copy steps join.** Two parameter paths that differ only in their
  trailing copy steps are one path whose except-list is the intersection
  (`args_add` / `argsJoin`). A copy of a copy is one copy.
- **`bounded()`** (value.rs, value.ts). A record or list summary keeps at
  most `MAX_NODES = 256` nodes in a signature (`exported`, applied to every
  export's value, its fields' and its result's) and `LOCAL_NODES = 512`
  inside the module (§9.10). Past that it keeps its fields to the deepest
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
records (211–455 ms across runs, at load 10–14). It has no budget.

### 9.6 Property tests

`ref/props.ts` (in CI, `npm run props`) generates programs from a seed: a
base shape per rule (R-f-6 dropped and handled, W-1a in the view and in a
handler, IO_IN_REACTIVE), wrapped in semantics-preserving forms (records,
spreads, factories, IIFEs, `.call`/`.apply`/`.bind`, `?:` with correlated
tests, items of literals and of `concat`/`slice`/`at`, aliases, `let`s).
Each form has a valid near neighbour (the other item, a copy, a handled
promise). Every program runs in both checkers. A failure is a refusal
missed, a valid program refused, a crash, or a parity difference.
`ref/props-regressions.json` keeps 44 seeds the pre-change checkers got
wrong. They run on every invocation.

| run | result |
|---|---|
| pre-change crate (rxc 150ca07c), seed 20261215, 400 cases + 25 probes | 171/425 |
| now, seed 20261215, 400 + 25 probes + 44 regressions | 469/469, 0 parity differences |
| now, seeds 7 and 99, 2000 cases each | 2067–2069/2069, 0 parity differences |
| stage 2 (§9.10), seeds 1–3, 10 000 cases each | 10 062–10 067/10 069, 0 refusals missed, 0 parity differences |

The remaining failures at 2000 cases are all safe-direction refusals:

- a choice tested in two separate fields, e.g.
  `({k: …(on ? roles : …)…, ...(on ? {k: ["x"]} : {})}).k`, where the
  correlation is across fields, not nested;
- one `({bind: concat…}).bind` IO_IN_REACTIVE case.

**Misuse benchmark** (`bench/misuse`, 230 cases + 60 controls × 3 modes,
run `.out/after8`, reported in `results/after5-2026-12-15/`;
`node lib/compare.mjs .out/after7 .out/after8`): 870 rows, 0 static
verdicts and 0 runtime outcomes differ from the pre-change crate's run.
Every app's unmodified program compiles and passes its drive in reviewed
and permissive modes. Of the 60 controls, none gets an RX or TS false
positive in reviewed mode, and one is faulty at runtime as before (rc06,
the known hang). The benchmark's mistakes are not the rewrites this round
targets. What it shows is that the core and runtime-first E-4 changed no
verdict or runtime outcome on six real apps.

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
`__rt.instance` reads the arguments in a tracked memo and makes the
instance once. When the arguments are already there, it makes the
instance during the component's setup render effect. The cost is one
owner, one memo and one render effect per call site per component
instance.

Tests: the three counterexamples, a side-effect-only setup, three near
neighbours and seeded compositions in `compiler/test/ssr-setup-wait.mjs`
(Chromium: fresh, server-rendered, hydrated; 113/113; the pre-change
build and runtime get 99/113), and the S-seed-peek-setup scenarios in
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

### 9.8 Watch fallback

`rx-tsc --watch` lists folders through one bounded, rotating scan
(`createScan` in `tooling/rx-language-server/src/watch-fallback.js`). Each
check lists at most 4000 names and resumes where the previous check
stopped. Before, the same prefix was relisted every time, so a lost event
for `zbad.rx` beside 4020 other files was never made up for. It is now
found within two checks (`test/watch.js`).

### 9.9 Left for later

- **Rule policy and guarded dev**: designed, not implemented. The design:
  - Each fact a rule rests on has a provenance:
    - *proven*: a complete core answer, or the summary over RX code;
    - *declared*: a reviewed `.d.rx` row;
    - *observed*: rx-verify-browser's record;
    - *drafted*: an MO-8l draft;
    - *assumed*: an incomplete answer the rule accepted on the summary's
      default;
    - *unknown*: an unchecked callback, or IO the program cannot observe.
  - The policy maps each provenance to *accept*, *refuse* or *guard*:
    - default and strict production: today's verdicts, unchanged;
    - the existing permissive policy (`"drafts": "advice"`): drafted →
      accept with advice;
    - **guarded dev** (opt-in, dev builds only): assumed, drafted and
      unknown → guard. A guard is a runtime check emitted at the call or
      write the fact concerns: a promise answered and not handled
      (R-f-6), a write to an array another module holds (W-1a), IO run
      while rendering. A failed check is a dev diagnostic naming the rule,
      the site and the declaration to fix. Nothing is silently trusted:
      an unknown fact is never accepted without a guard. Guarded dev
      differs from permissive in that it checks what it accepts.
  - §9.3's complete/incomplete split is the first input: an incomplete
    answer is exactly an *assumed* fact; since stage 4 every core fact
    carries it (`proven` / `assumed <kind>`, §9.11). Not started: the provenance in
    `Value`, the guard emitters in both builds, the runtime checks, and the
    six benchmark apps run under it.
- The fallbacks listed in §9.4 (3).
- Correlations across fields (§9.6).
- Interprocedural `settled` for E-4 (§9.7).
- Reference checker speed on the bounds cases (§9.5).
- Nested wide records past `LOCAL_NODES` (§9.10).
- A signature format version, so that an older generated `.d.rx` is not
  read as declaring no `mutates` (§9.11).
- A per-site side table taken after inference, which the rules and the
  emitter read (§9.11), and per-site IO facts, which render-phase guards
  need (§9.11).
- The extended suite's precision (§9.10, stage 2): flow-sensitive block
  changes, the value summary's positions for `concat`/`slice` in IO.

### 9.10 Soundness round (2026-12-15)

The Fable review ran 436 probes (`ref/soundness/*.mjs`, each with the
verdict JavaScript gives) against the fourth round's crate (rxc 44b70c13)
and the crate before it (150ca07c): 36 programs JavaScript refuses were
newly accepted. Each came from a complete answer that was wrong (§9.3),
through one of five mechanisms or two older gaps. All are fixed in both
implementations, without a fixture-specific case:

| | mechanism | example | fix |
|---|---|---|---|
| a | a change in place not seen | `let xs = [quiet]; xs.push(save); xs[1]("a")`, `[quiet].fill(save)[0]`, `[(g) => g("a")][0](save)` | `mutate`: a strong update only for one known array where the call surely runs, otherwise each array it may be is joined weakly (`push` adds to what may follow, `reverse`/`sort`/`copyWithin`/`fill` blend items, the rest smear). Code that may not run (an undecided branch, `&&`, a callback, a second callee, statements after a possible `return`) counts as `cond`. Code that may run again (loops, callbacks) runs to a fixpoint (`repeat`, 6 rounds, else the query is unknown). A statement's local applies its block's statements first, flow-insensitively, its `let`s bound to the objects the query reads. A call written out is evaluated with its own arguments (`rejecting_answer`), not unknown primitives. A JS function's `mutates` positions are havoc'd, and the functions it is given are run, unknown arguments in. |
| b | a `?:` keyed by text | `(flags[0] ? (flags[1] ? quiet : save) : quiet)`, `props.flags` | assumptions are keyed by the leaf's identity (binding and every key) and end at any call |
| c | an optional host callable taken as truthy | `(maybe \|\| save)("a")` | a leaf is truthy or non-null only when `sure`: an action, a fn, an imported `export fn` |
| d | an empty summary read as a primitive; a built-in's receiver fixed where it was read | `save.call.call(save, null, "a")`, `quiet.bind.call(save, null)("a")`, `[].valueOf.call(roles).reverse()` | a leaf's `call`/`apply`/`bind`, list and record built-ins are built-ins whether read or called; a built-in acts on the `this` it is called with; `bind` keeps its `this` |
| e | `bounded()` cleared nested may-facts and merged unrelated fields | `nest().bad.run("a")` (130 `{run, id}`), a local record of 255 commands | recursive `*`; own keys always kept; 256 nodes in a signature, 512 inside the module |
| f | the value summary across modules | `pick() => [save].values().next().value`, `[save].slice(0, 1, 2)[0]`, `[save].valueOf()[0]` | `values`/`entries`/`keys`/`valueOf` in the collection table (an iterator's items under a key no program writes: `*` is any key), `slice` reads two arguments, `toReversed`/`with` keep positions, a lone spread of an iterator is its items |
| g | IO through a built-in's adapter | `[1].map.call([log], f => f(x))` | `xs.m.call(r, …)` / `xs.m.apply(r, […])` on a built-in the core proves is the method called on `r` |

`builtin_method` also admits a primitive's method (a string's, or
`undefined`'s, which throws): never a call the summary holds.

**Controls.** `ref/soundness.ts` (`npm run soundness`, in CI) runs the
review's probes and `ref/soundness/controls.mjs` (one or more per mechanism;
R-f-6 callees in place, through a function of the module and through an
exported function of another, `want` computed by running the expression in
JavaScript; record widths 10 to 1000, local and exported) in both checkers:
505 programs (566 after stage 2), 0 refusals missed, 0 parity differences,
6 not ReactiveScript (JavaScript syntax the language does not have). 19
valid programs (20 after stage 2: a block's `reverse` read
flow-insensitively) are refused by both, listed in
`ref/soundness/known-refusals.json`: correlated
tests through `!` or a function, a held value of unknown truthiness
(`roles && ["x"]`), weak changes (`shift`, `pop`, `sort`), positions lost
across a module boundary (`concat`), ASYNC_CALLBACK on a closure called at
once, one correlated `?:` across a module boundary. A new one fails the
suite; one that is accepted again is reported for removal.

| the review's probes with a verdict (432) | rxc 150ca07c | rxc 44b70c13 | now |
|---|---|---|---|
| refusals missed | 67 | 93 (36 of them new) | 0 |
| valid programs refused | 42 | 25 | 17 |
| crate ≠ ref/ | | 0 | 0 |

**Bounds.** `LOCAL_NODES` is 512, not more: the bound is paid each time the
module reads a record, and `{x: a, y: a}` 64 deep must stay within
`bounds.ts`'s 200 ms (4096 took 0.7 s; 512 takes 94–108 ms at load 13–18).
A record's own keys are kept whatever its width, so a flat record of 10 to
1000 unrelated fields does not change a verdict. A record nested in another
past 512 nodes is cut below its parent's keys: its fields merge under the
recursive `*` (a refusal possibly too many, never one missed). Left for
later.

**Property suite.** `props.ts` (469/469) did not see the 36: its rewrites
are single expressions, it calls the callee with the rule's own arguments,
and it has no statement-level changes in place, no optional declarations,
no nested adapters across modules. Stage 2 extends it (below).

**Stage 2: the extended generator.** `props.ts --extended` (`npm run
props:extended`, in CI) is a second generator; the default one keeps its
programs. It writes the forms the 436 probes found and the old generator
never did:

- statements that change a local list in place before it is read
  (`push`, `unshift`, `fill`, `reverse`, `splice`, `copyWithin`, a read
  taken before the change);
- two items of one source tested in turn (`flags[0] ? (flags[1] ? …)`,
  identity, not text), and the same test twice;
- declarations that may be undefined (`maybe || f`, `maybeList ?? xs`);
- nested adapters (`f.call.bind(f, null)`, `f.bind(null).bind(null)`),
  Function.prototype's own read off another function (`d.bind.call(f,
  null)`), a built-in given another `this` (`[d].at.call([f], 0)`,
  `[].valueOf.call(xs)`);
- iterators spread (`[...[f].values()][0]`, `entries`), positions kept by
  `toReversed`.

The final rules are R-f-6 dropped, a promise handled in an action (always
valid), IO_IN_REACTIVE in the view, W-1a in the view on a JS module's
value and W-1a in a handler on a source (the module's value is W-1a's
only while a computation runs). Each expression is used in place, through
a fn of the module, and through an exported fn of another module (`pick(on,
flags, src)`); `want` is what JavaScript does under every value of the two
sources. Seeds a checker got wrong are kept in `props-regressions.json`
(`extended`, 10) and run every time.

The core analysis's own answers are exposed (`CoreFact`: `[line,
question, site, answer]` — `call`, `answer` or `places`, the expression as
diagnostics show it, a name, places, null for complete-none, `?` for not
known; since stage 4 a fifth element, its trust: §9.11), by
`checkModules(…).core` and `rxc conform`'s `core`. `crate.ts`
and `equiv.ts` compare them between the checkers on the whole corpus
(1551 and 219 programs, 0 differences). `props.ts --extended` compares the
answer at the final call with JavaScript: a complete answer that misses
what JavaScript reaches is a failure whatever the verdict (a fallback can
hide it). A valid program refused is counted, not a failure, in this mode.

| 3 seeds × 10 000 (2026-12-15) | refusals missed | valid refused | parity | core answers (wrong / imprecise / left to the summary) |
|---|---|---|---|---|
| default, seeds 1–3 (+25 probes, 44 regressions) | 0, 0, 0 | 2, 4, 7 | 0 | — |
| extended, seeds 1–3 (+10 regressions) | 0, 0, 0 | 329, 313, 356 | 0 | 6642 (0 / 278 / 23), 6543 (0 / 257 / 33), 6683 (0 / 302 / 37) |

The default suite's refusals are all one shape: a choice tested in two
separate fields (§9.6). The extended suite's (about 3.3%) are, by the
rewrites they contain: a statement's change read flow-insensitively (a
block's `fill`/`push`/`reverse` counted before the read too), `concat`'s
and `slice`'s other item and `toReversed`'s first in the value summary
(IO_IN_REACTIVE, which the core does not decide), and fields a spread or a
choice may write. None is a refusal missed.

What stage 2 found and fixed, in both implementations (controls in
`soundness/controls.mjs`, 566 programs now, 20 known refusals):

| | escape | example | fix |
|---|---|---|---|
| h | an inert function's adapter dropped | `calm.bind.call(log, null)` in the view (IO) | `call`/`apply`/`bind` read off any value are adapters (an object's own field of that name is joined, as before) |
| i | Function.prototype's own applied to the function it was read from, not to the `this` it is called with | `quiet.bind.call(save, null)` across a module | `rethis`: run through call, apply or bind, `F.k` acts on the call's `this` (`F.bind.call(T, …)` is `T.bind(…)`); `mutates_at` and `call_rejects` follow the same chain |
| j | a bound function's rejection lost at a signature | `export fn pick() => save.bind(null)`, `pick()("a")` | the core's leaf call asks `call_rejects` (the leaf's adapters), not only its own `rejecting` |
| k | a fixpoint never reached, the answer left to an unsound summary | `let s0 = [save, quiet]; s0.reverse(); s0[1].call.bind(s0[1], null)("a")` | built-in method objects and a rejecting call's promise are interned (one per method, one per function): a fresh one per round grew a bound function's target |
| l | an iterator's `next` read a helper's parameter at the wrong depth | `export fn pick(xs) => [xs].values().next().value`, `pick(src).reverse()` | `next`'s answer is shifted one level out, as a closure's |
| m | a function's parameter changed in place, unchecked | `fn add(xs) { xs.push("y") }`, `add(src)`; `let f = ys => ys.push(1); f(src)`; `rows.forEach(add)`; `[roles].map(ys => ys.reverse())` in the view | each fn and closure's `mutates` (its parameters its body changes, `frame_mutates`), in the value and in an exported fn's signature (`mutates([…])`, 09 MO-3); a call is checked where the argument is known (02 W-1a); a built-in's callback that changes its item changes the list's items |
| n | a draft-style call given a JS module's value in the view | `add(roles)` in `<p>{…}</p>` | the `mutates` check takes a module's value while a computation runs, as W-1a's own does |

The first run of the extended generator (seed 1, 300 cases) missed 24
refusals; most were a generator error (W-1a in a handler on the module's
value, which W-1a allows); h, i and m were real. j, k, l and the rest of m
were found by later runs and by the controls written for them.

### 9.11 Stages 3–6 of the soundness round (2026-12-15)

**Stage 3 (E-4 fast path): implemented, measured, taken out** (§9.7
"Stage 3"): a runtime probe of the arguments is either caught in the
component's pass (Solid forbids it) or ownerless (a context read behind
an accessor answers nothing: ui-sdk crashed). A failing setup call is
now made once.

**Stage 4 (one evaluator per module, per-site facts): in part.**

- *Per-site trust.* Each core fact now says what its answer rests on:
  `CoreFact` is `[line, question, site, answer, trust]`, with `trust`
  either `proven` (a complete answer) or `assumed <kind>: <why>`, where
  the value summary's default decided. The kinds are `bound` (a work,
  depth or repetition bound spent), `host` (what a JS function does with
  what it is given, or a callee another walk follows), `async`,
  `recursion`, `shape` (arguments or a spread of unknown length, an index
  past the end) and `model` (an operation or built-in the analysis does
  not model). They are read from the reason's text (`unknownKind` /
  `unknown_kind`, `trustOf` / `trust_of`). `crate.ts` and `equiv.ts`
  compare the facts, trust included, on 1551 and 219 programs (0
  differences). `props.ts --extended` checks that an answer is complete
  exactly when it is `proven`, and counts the assumed sites by kind. Over
  3 seeds × 10 000 every site left to the summary at the final call is
  `assumed shape` (23, 33, 37).
- *One list.* W-1a's in-place array methods (`ARRAY_MUTATORS`, both
  checkers) are now the core's built-in table's `mutate` row. Before,
  they were a second list of the same names.
- *Not done.* A per-site side table that the rules and the emitter read
  instead of asking again. The reference keeps one evaluator per module
  already. The crate makes one per question, because its `Evaluator`
  borrows the checker. A table filled during checking would also have
  to be taken after the checker's values stop changing (inference
  refines symbols as it goes); without that barrier a cached answer can
  be stale, which is a soundness risk rather than a speed-up. The
  emitter consumes no core fact yet: the guards of stage 6 would be its
  first reader.
- *Not done.* A compatibility strategy for signatures. A signature
  carries no format version. A generated `.d.rx` printed before stage 2
  has no `mutates([…])` word, so it reads as a function that changes no
  argument: an older package compiled from `.rx` is trusted on W-1a. The
  fix needs a version line, with older generated signatures read
  conservatively and hand-written declarations kept as declared. It
  changes verdicts on existing packages (the ports' `dist/`), so it was
  not made during this round's benchmark.
- *Standalone compiler.* No TypeScript dependency in the check, app and
  serve paths. `rxc build --lib` uses the library workspace's TypeScript
  only to emit `.d.ts` declarations.

**Stage 5 (retire legacy walks): not done; the gates are not met.**

- Met: 0 refusals missed on 3 seeds × 10 000 (default and extended); the
  same verdict through a local, a local fn and a module (parity 0); no
  verdict change from unrelated fields 10 to 1000 (controls).
- Not met: a core-only comparison. The core is asked only about compound
  callees (`compoundCallee`) and W-1a's receivers. Every plain-name callee
  is the walk's alone, and where the core is incomplete the summary
  decides. Removing either changes verdicts. With no removal there is no
  net code reduction to measure.

**Stage 6 (guarded development): not started.** Its prerequisites:

- *Render-phase IO, first in order: no per-site facts.* IO_IN_REACTIVE
  reads the callee's `effect` from the value summary, not from the core,
  so nothing records which reactive calls were accepted on an assumed
  "pure". A guard there would have to trust an unknown. Not done, by the
  rule that an unknown is never treated as proven.
- *Rejection (R-f-6) and mutation (W-1a): facts now, no consumer.* The
  per-site trust of stage 4 exists for these, but no emitter reads it and
  the runtime has no checks. A rejection guard must leave a dropped
  promise unhandled, as it was, while still reporting it. A mutation guard
  needs a dev registry of the arrays modules hold.

**Misuse benchmark** (`bench/misuse`, 870 rows, the final build:
`results/soundness-final-2026-12-15`): against `after5`, 0 newly caught,
0 regressions, the same totals in every mode (reviewed 147/229 either,
generated 115/228, permissive 103/228; control false positives 0 / 6 / 0).
Row by row the only difference is q38's permissive runtime check
"hydrate", which alternates between runs. The rounds' new refusals are
shapes the benchmark's cases do not contain. `results/soundness-2026-12-15`
was measured with the fast path still in, and agrees on every row.

### 9.12 Follow-up review (2026-12-15)

This section supersedes the stage 4 status in §9.11. The historical
measurements above describe the earlier builds.

**Evaluation and reuse.** Both checkers collect lexical sites, then solve
the changed-parameter sets to a fixed point. Each iteration reads the
previous sets and adds positions. Publishing function reads still follows
the original pending-equation phase order. Earlier publication can make a
synchronous read look like a second suspension for LOST_UPDATE.

The checker freezes scope links, name resolutions and function and closure
values before deferred queries. A module's evaluator reuses lowering but
starts each query with a fresh heap, work counter, assumptions and evidence.
The check result exposes a module-local table indexed by node and question
(call, written answer, places or built-in method). Two expressions on one
line have distinct entries. Substitutions, synthetic expressions, other
scopes and early inference queries bypass this cache. A new check builds a
new table. The ordered core trace remains available for differential tests.

**Trust.** Each observation records `kind`, `sources`, `complete` and
`reason`. Sources join over contributing leaves, including dependencies
through a helper, barrel or generated signature. Known origins range from
`proven` through `declared` and `drafted` to `unknown`. A complete
evaluation may depend on an unknown caller. An incomplete result reports
`assumed` and a reason while retaining the sources. A positive witness,
such as a rejecting command in one possible list item, survives an
incomplete path. Absence requires completeness. The existing summary and
syntax walks still participate when the core cannot answer. These facts
grant no runtime authority. Guarded development and walker removal remain
out of scope.

**JavaScript semantics.** An external invocation has unknown arity.
Ordinary calls still supply undefined for an omitted argument. An optional
chain includes its short-circuit path. Await separates earlier snapshots
from later reactive reads, and latest has its own identity. Flat uses the
requested depth within the evaluation bound. Unknown members and rebound
built-ins retain uncertainty. A host may call reachable closures, including
those returned by callbacks and reached through iterators or promise
continuations. The heap walk visits object identities iteratively and
charges work to the query. A host may also transfer leaves between nested
arguments and lists. A bounded summary can stop early without cancelling
that traversal. This models possible flows among values supplied to the
host. Arbitrary hidden JavaScript state remains outside the model.

**Function summaries.** Mutation follows parameter paths, indexed items,
callback arguments and higher-order relays. A fresh copy can be sorted
without changing the input. The items of a shallow copy may still alias
shared objects. Generated signatures carry `rx-signature=2` and may record
per-export evidence in `rx-basis`. When consuming a generated signature
without a version, both readers recover changes from borrow operations and
parameter paths, including copy steps. A parameterized function with no
usable summary, borrows or relays requires a rebuild. Unknown versions
also require a rebuild. Handwritten JavaScript rows retain their declaration
semantics.

**Checks.** The focused corpus contains 617 probes. Nine use syntax
outside the language, 608 parse and 18 of those are exploratory. Both
checkers issue the expected diagnostic for all 68 previously accepted
unsafe cases, including all 18 regressions against the earlier snapshot. The original labels also yield
27 refusals of expected accepts and 23 refusals with a different diagnostic.
The differences are recorded individually. Some labels depend on a
particular JavaScript sample, such as sorting an already sorted shared
array. Separate controls use a Proxy to detect writes even when the final
contents match. Seeds 2, 3 and 2027 each ran 10,000 extended cases plus
10 regressions. They produced 320, 345 and 318 conservative refusals,
respectively. Additional runs with seeds 1, 4242 and 77 produced 289,
350 and 323 conservative refusals. Across all 60,060 executions there
were no missed refusals, incorrect negative core answers, crashes or
parity differences. The ten fixed regressions are repeated for each seed.

The default 469-program run passed. The larger default runs with seeds
2, 3 and 2027 exited nonzero on 4, 7 and 1 false positives. All twelve
case IDs also failed on the pre-fix snapshot. They involve a conditional
field and a conditional spread that tests the same value (§9.6). These
runs had zero missed refusals and zero disagreements between the checkers.
The default suite still treats every false positive as a failure.

**Setup lifetime.** A waiting instance samples its value arguments once.
Anonymous ref memos created during that sample belong to the instance and
survive invalidation of the arguments memo. A package factory invoked
outside an owner starts synchronously and can retry a pending read via its
accessor. It installs no ownerless render effect. A failed instance
retains its failure until remount. The SSE hydration test includes a
deliberately misaligned client in both settled and waiting cases.

**Package misuse.** The follow-up measurement in
`bench/misuse/results/review5-2026-12-15` agrees with
`soundness-final-2026-12-15` on all 870 static verdicts and runtime
outcome classifications. No new catch or regression was observed. Control
false positives remain 0, 6 and 0 in reviewed, generated and permissive
modes. The generated controls could not compile, so the 112 misses in
that mode have no runtime evidence.
