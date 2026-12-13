# Typed trees inside the crate (2026-11-29)

The crate copied its typed AST into `serde_json::Value` to walk it: 23 internal round trips, up to 7 whole-tree copies
per module compiled, 5 sites that printed the copy to text and searched it (`contains("\"k\":\"await\"")`, a regular
expression), one that compared two copies as equality. The measurement and the inventory that started this are outside
the repository (`rx-json.noindex/json-cost.md`, `inv/inventory.md`, the prototype `proto-scope.rs`); this is the record
of what was changed: stages 1 and 2 first, then stage 3, stage 4 and the checker's superlinear paths (below). rsvelte's rules are the reference: P3 never print and reparse, P5 no
`serde_json::Value` inside, P6 facts in side tables (`spec/archive/rsvelte-architecture-2026-11-28.md`).

## What changed

| stage | inventory | what reads the typed tree now |
|---|---|---|
| 3 (begun) | — | `ast::Node` (expression, statement, declaration, markup) and `ast::children` in `to_json`'s key order — the walker moved from check.rs to ast.rs, with `program_nodes`, `any_node`, `has_await`, `uses_now`, `own_use` beside it; `ast → check`, `awaits → check` and `check → emit` left `scripts/structure.json` |
| 1 | #1, #12 | `check::scope_facts` (the prototype's walk) and `through_pre`; emit's `arg_calls` |
| 1 | #3 | the CP-6 model is `model::Model`, typed; JSON only in `rxc model` and `conform` |
| 1 | #2 | `style_scope`, `view_names` |
| 1 | #4, #11, #13–#17 | emit's `usage`, `deps`, `uses_now`, `own_use`, `reads_ahead`, `placed`, `has_await` (two printed-text searches) |
| 1 | #18–#22 | the projection's `decls` (written, held), `shadows`, `free_ids`, `bound_in`, `has_await` (a printed-text search) |
| 1 | #7–#9 | the loader's `kids_values`, `type_only`, `other_mention` |
| 2 | #5, #6, #10 | `constant_eq` (a printed-text search for four kinds), `reach` (a regex over printed JSON), `defaulted` (`Expr: PartialEq`, the span left out as `to_json` left it out, a statement's line kept) |

Kept, and why: #23, `devkeys::shape` — a source declaration's DEV-2b key is FNV-1a over its canonical JSON, the format
`ref/compile/devkeys.ts` must match; it is an output format, built only in development builds (stage 4: write the
canonical text from the typed tree). `rxc conform`'s check that the editor's parse is the same tree compares two
`to_json` (main.rs; an edge, run by `ref/crate.ts` only).

Two differences from the JSON walks, neither reachable on any program run: a typed walk does not descend into an import's
metadata maps (`through`, `declaredSide`, `declaredErrorFields`), where the JSON walks would have read an alias named `k`
or `name` as a node's key; `defaulted`'s equality tells `ptypes: []` from `ptypes: [None, …]` (which `to_json` printed
alike) and a NaN literal from itself (which the lexer cannot write).

How each pass was held to its JSON twin before the twin was deleted: both ran side by side (`RX_VERIFY_TYPED=1`, a
throwaway harness), compared on every request `ref/crate.ts` makes (conform 1,748 programs, lower 853, project 880) and
on 53 files (37 bench task entries, 12 eval apps, 4 synthetic): 0 differences. The harness found one: a declared action is
a closure that runs later for the projection's `held` names, because the JSON walk matched `"k":"action"`, which a
declaration has too (fixed in the typed walk). Plant: the scope walk without its `let` bindings, 352 differences.

## Measured

Tree `fcb4a858` (rebased on `b64daee1`; the timings were taken at `da115165`, the same code before the rebase, against the
baseline `502c52e9`). Solid `caba92a` (ref/SOLID_NEXT), rustc 1.99.1, Node 26.13.0, Apple M4 Pro, release builds,
`node scripts/heavy.mjs json-typed --exclusive`, a new process per run (cold process; warm, in-process: UNMEASURED), base
and new interleaved, medians of 5. CPU from `/usr/bin/time -l` has 10 ms resolution: UNMEASURED below about 50 ms.

| unit | command | wall ms, base → new | CPU ms | max RSS MB |
|---|---|---|---|---|
| bench, 37 task entries (sum of medians) | check | 206.2 → 199.7 (−3.1%; per task −7.0…+0.8%) | UNMEASURED | ≤10.0 → ≤9.6 |
| bench, 37 task entries | compile | 213.2 → 204.3 (−4.2%; per task −7.4…−0.5%) | UNMEASURED | ≤12.0 → ≤11.5 |
| eval app, 506 lines (has check errors: compile stops after the check) | check | 15.0 → 12.5 (−16.7%) | UNMEASURED | 17.1 → 13.0 |
| u6 (444 lines) | check / compile | 9.6 → 7.8 (−18.2%) / 12.1 → 8.7 (−28.3%) | UNMEASURED | 14.1 → 10.6 / 17.3 → 12.8 |
| u60 (4,386 lines) | check / compile | 64.5 → 45.5 (−29.5%) / 85.5 → 47.0 (−45.1%) | 50 → 40 / 70 → 40 | 66.1 → 31.1 / 76.4 → 41.5 |
| u200 (14,606 lines) | check / compile | 256.9 → 190.5 (−25.9%) / 329.7 → 196.9 (−40.3%) | 240 → 180 / 320 → 180 | 198.3 → 84.2 / 228.0 → 115.7 |
| u600 (43,806 lines) | check / compile | 1,201 → 996 (−17.1%) / 1,430 → 1,025 (−28.3%) | 1,180 → 990 / 1,410 → 1,010 | 578.7 → 229.4 / 671.7 → 246.4 |
| scenarios + examples, `rxc conform` (1,748 programs, AST and model printed) | conform | 807.0 → 726.7 (−9.9%) | 790 → 710 | 156.6 → 154.3 |
| `rxc lower` (853 programs × 3 targets) | lower | 550.6 → 416.8 (−24.3%) | 540 → 410 | 51.4 → 47.8 |
| `rxc project` (880 programs) | project | 302.5 → 252.7 (−16.4%) | 290 → 240 | 168.5 → 168.2 |

`serde_json` inside `compiler/src` (non-test code; lines naming `to_json()`, `decls_json`/`markups_json`/`stmts_json`,
`serde_json::Value`, `Value::`, `json!`, `serde_json::to_string`/`from_str`): 363 lines and 93 to_json-family calls at
`502c52e9`, 271 and 62 at `fcb4a858`. Every one left is an edge — the AST printer itself (ast.rs, 53 calls),
diagnostics, the model's printer, conform/project/lower/serve/app output, the wasm and NAPI boundary, the mapper's
protocol, `package.json` read, `serde_json::to_string(&str)` as a string quoter — but `devkeys::shape` (above).

## Stage 3: node ids and one scoped visitor (done)

**Node ids (rsvelte P6).** Every expression, declaration, markup node and attribute holds a `NodeId` (`ast.rs`): a
`u32` given at construction from one counter for the process. Decided against the other schemes:

- *An arena index* (oxc's `NodeId` is one: `oxc_semantic` numbers the nodes of a finished tree): the tree is not
  finished when facts are first taken — the loader rewrites it (`kids_values`, `namespaces`, `name_methods`,
  `pick_records`), the emitter lowers a changed copy of a fn, the checker makes nodes of its own (`Expr::made`) — and
  the set's modules are checked together (`Plans` cross modules), so one numbering walk would have to run after every
  rewrite, over every module at once. A number taken at construction is unique across trees with no walk.
- *Ids kept by a clone*: a clone is another node and gets a new id (`OwnId`'s `Clone`, oxc's `clone_in`; nothing needs
  oxc's `clone_in_with_semantic_ids`). It is what an address was: every table keeps its meaning by construction, with
  no audit of the clones (the emitter's lowered copy of a fn, `names_only`'s copy, the loader's rewritten attribute).
- The counter wraps after 2^32 nodes: a long `rxc serve` reaches it only long after the trees that held the first ids
  are gone, and only two live nodes with one id would matter.

The tables: 43 keyed by `*const Expr/Decl/Markup` (check.rs 28, emit.rs 9, infer.rs 4, devkeys.rs 2), 6 keyed by an
address cast to `usize` (the loader's view places, `read_env`, `view_only`, `cur_el`, `sh_depth`, `cc_depth`), the two
DEV-8 added meanwhile (`DevIds::keys`, `sites`) and 13 `std::ptr::eq` identity tests are `IdSet`/`IdMap` (FxHash) and
id comparisons. `Plans` cross from the checker to the emitter by declaration id, a plan's parts by expression id,
resolved in the fn's own declaration; a binding's `of`, `sub` and `FnRef` name a declaration by id, resolved through an
index of the set's declarations or the lowering's own copies (`Gen::holder`). The four `unsafe` derefs in emit.rs
(`parts`, `sub`, `reads_ahead` ×2) are gone: `unsafe` lines in compiler/src 9 → 5, all wasm.rs's FFI. `*const` outside
wasm.rs: 219 lines → 0.

**One scoped visitor (P5).** `scope.rs` (rank 1, `ref/src/scope.ts`'s twin) walks every expression with the names bound
around it (`Scope`: each binding with the line of its declaration or `let`, -1 for a parameter, props, a loop's
variable, a caught error, a draft's `d`) and hands it to a `Visit<'a>`; `ast::Scoped` and `check::scope_facts`, which
bound the same scopes twice, are gone. The mutable passes never read the scope (`namespaces`, `fns_mut`), so they use
`VisitMut`, a plain walk of the tree in place; the one that did, the loader's method naming (MO-8t), finds what to name
with the visit and names it by id. Bindings are `&'a str` (no `String` per binding); `free_calls` and `names_only` no
longer copy what they read. Kept apart, each with its reference's own rules: `free_names` (a `let` bound after its
statement, a server fn opaque), `write_reads` (a statement-bodied closure skipped), `param_uses`, `snapshot_reads`,
`locals_of`, project's `bound_in` — on the block scope they would answer otherwise.

## Stage 4: JSON written at the edge (done)

`json.rs` (rank 1) writes what `serde_json::to_string` / `to_string_pretty` of the old tree of values wrote, byte for
byte: keys in insertion order (a key given twice keeps its first place, as a `Map` did), strings escaped as serde_json
escapes them, numbers as `num_json` made them (its tests hold the three to serde_json's). Written directly now: the AST
printer (`json::program`; ast.rs's 53 `to_json`-family calls, a whole-tree copy as values per module printed), DEV-2b's
shape (`json::canonical_decl`, the writer's canonical mode: each object's keys sorted and its `line` dropped as it
closes — the format `ref/compile/devkeys.ts` matches — and DEV-8a's sites, `canonical_attrs`), conform's check that the
editor's parse is the same tree (the two printed trees compared), the model, a diagnostic, a fn's result, the answers of
`rxc conform`, `project` (both), `lower`, `app`, `model`, `check --json`, the Node binding's app, and the editor's
protocol (`serve::request`: `analyze`, a diagnostic with its range, a parse error, `prelude`, `lookup`, the reply line;
wasm.rs hands the text on). conform, lower and project write each request's answer as it is made, not the whole array
at the end. Left on `serde_json::Value`: what reads JSON (requests, `package.json`, the mapper's protocol) and three
one-off answers about a declaration file (`rows`, `boundary`, `declaration`), each printed once. serde_json in
compiler/src (non-test lines naming `to_json`, `*_json`, `serde_json::Value`, `Value::`, `json!`, `to_string`/`from_str`;
counted per line outside comments and `#[cfg(test)]`, so not the count above): 293 lines, 63 to_json-family calls and 234 mentions of `Value` at
971474ad; 92, 0 and 113 now.

## The checker's work at scale (done)

samply on u600 check at 971474ad (4,631 samples): `sym_fails` 26.4% inclusive, mostly copies of cached failures
(`Vec<PropRef>` 12.8%, `IndexSet` 8.0%, a hash set 4.2%); `resolve_tree`/`esc` 16.4%; a `(0..syms).filter` collect 10.3%.
Three causes, none a verdict: `esc(c)`, memoized per component, went through (and copied) every reader's failures, use,
held argument, application and argument's failures of the module to keep component `c`'s — `esc_groups` gives each
component its indices into each list in the list's order; `prop_snapshot_guards` rebuilt, for every props read in a
handler, the list of values that can fail, copying each one's failures — built once (`snap_failing`), where it was
first built, so every symbol's failures are first computed in the same order; R-8 asks `sym_fails_none` instead of
copying. After: parsing is half of u600's `check` (the CLI parses each module twice: recovering, then strict), the
checker a third, nothing superlinear among the top frames.

## How it was held, and the controls

Each step ran beside the baseline's binary on every call (a throwaway script installed as `compiler/target/cmp/rxc`,
so `ref/crate.ts` with `RX_PROFILE=cmp RX_BUILT=1` sends every request to both and keeps the new answer; stdout, stderr
and status compared byte for byte): the 9 modes (1751, 1751, 1751, 855, 883, 12257, 3420, 3544, 855 programs agree with `ref/`;
9 calls, 0 differences); 53 files (37 bench task entries, 12 eval apps, u6, u60, u600, x1) × `check --json`, `model`,
`compile`, `app`, `app --lib --dev` (46 compiled, 7 diagnostics), `project`: 318 calls, 0 differences; `rxc serve` over
5,902 requests and `check --json` of 53 broken copies: 0 differences. The baseline was 0651317b's rxc, then 971474ad's
after the rebase onto DEV-8 (HEAD against it: the same counts, 0 differences). Plants, each in a throwaway build, each
caught, each removed and the restored binary byte-identical to the verified one:

| step | plant | caught by |
|---|---|---|
| ids | `reads_ahead` without its equations | crate.ts --lower: 2 programs (S-app-signup Frames, examples/signup.rx); the wrapper's lower call (the 53 files do not reach it) |
| visitor | the visit without its `let` bindings | crate.ts: 4 programs (S-module-25 reject(DRAFT_ESCAPES) #10, #11, accept #0, …) |
| JSON | `stream` written only when true | crate.ts: 438 of 1751 (`…/stream: ref false ≠ crate undefined`); 3 of 318 file calls (dev shapes) |
| esc | its applications' group left empty | crate.ts: 152 of 1751 (S-ai-feed Program first) |
| serve | a parse error's `line` before its `message` | 1,886 of 5,902 serve answers, 52 of 53 broken check --json (crate.ts does not ask serve) |

## Measured: before (971474ad) and after

Tree: HEAD as committed with this note (the binary measured is 0abc2565's; this note changes no code). Solid `caba92a`
(ref/SOLID_NEXT), rustc 1.99.1, Node 26.13.0, Apple M4 Pro, release builds, `node scripts/heavy.mjs typed2 --exclusive`,
a new process per run (cold process; warm, in-process: UNMEASURED), base and new interleaved, medians of 5. CPU is
`/usr/bin/time -l` user+sys at 10 ms resolution: UNMEASURED below about 50 ms.

| unit | command | wall ms, before → after | CPU ms | max RSS MB |
|---|---|---|---|---|
| bench, 37 task entries (sum of medians) | check | 203.1 → 202.7 (−0.2%; per task −5.2…+3.6%) | UNMEASURED | ≤9.4 → ≤9.3 |
| bench, 37 task entries (14 compile, 23 stop at emit) | compile | 207.6 → 207.8 (+0.1%; per task −5.1…+5.9%) | UNMEASURED | ≤11.4 → ≤11.2 |
| eval app, 505 lines (has check errors) | check / compile | 13.0 → 12.9 / 10.4 → 10.3 | UNMEASURED | 12.9 → 12.8 / 12.5 → 12.4 |
| u6 (444 lines) | check / compile | 8.0 → 7.9 / 8.8 → 8.7 | UNMEASURED | 10.4 → 10.4 / 12.9 → 12.7 |
| u60 (4,386 lines) | check / compile | 46.6 → 40.4 (−13.4%) / 48.2 → 42.2 (−12.5%) | UNMEASURED | 30.8 → 31.1 / 41.7 → 41.8 |
| u200 (14,606 lines) | check / compile | 192.7 → 131.3 (−31.9%) / 200.2 → 137.0 (−31.6%) | 180 → 120 / 180 → 120 | 84.2 → 85.0 / 116.0 → 116.4 |
| u600 (43,806 lines) | check / compile | 1,018.4 → 424.8 (−58.3%) / 1,098.3 → 474.9 (−56.8%) | 1,000 → 410 / 1,090 → 460 | 228.6 → 232.5 / 248.1 → 248.0 |
| scenarios, `rxc conform` (1,751 programs) | conform | 757.5 → 573.6 (−24.3%) | 750 → 560 | 155.8 → 33.1 |
| `rxc lower` (855 programs × 3 targets) | lower | 430.2 → 431.7 (+0.3%) | 420 → 420 | 48.3 → 28.4 |
| `rxc project` (883 programs) | project | 258.8 → 225.7 (−12.8%) | 250 → 220 | 169.4 → 25.7 |

The curve, check (compile), wall ms: u6 8.0 (8.8) → u60 46.6 (48.2) → u200 192.7 (200.2) → u600 1,018.4 (1,098.3)
before, ×21.9 (×22.8) from u60 to u600; after 7.9 (8.7) → 40.4 (42.2) → 131.3 (137.0) → 424.8 (474.9), ×10.5 (×11.3)
for ×10 the lines. The ids cost memory where nothing else moved: u600 check +3.9 MB (+1.7%; each node holds 4 more
bytes, and the tables hash ids, not addresses).

`scripts/structure.json`: ast.rs 1403 → 900 (its printer moved to json.rs, its scoped walker to scope.rs), check.rs
14424 → 14297 (scope_facts on the visitor), devkeys.rs 190 → 157 (its JSON canonicalizer replaced by the writer's),
model.rs 253 → 242 (--tighten); json.rs 830 and scope.rs 543 new (both rank 1, added to `LAYERS` and spec/11 CP-9's
table); app.rs 230 → 282, main.rs 463 → 563 and serve.rs 412 → 515 raised by hand (a field a line where `json!` took
an object a line).

## Left

- `rows`, `boundary`, `declaration` (serve.rs) build a `Value` to print once; the requests and `package.json` are read
  as `Value` (input is JSON).
- `rxc check` parses each module twice (recovering, then strict, to tell a broken module): half of u600's check now.
  Done 2026-11-29 (`positions-2026-11-29.md`): a module the strict parse accepts is parsed once.
- The ids are not dense (one counter across trees), so tables hash them; a per-set numbering would allow `Vec`-indexed
  tables, at the price of a numbering walk after every rewrite.
- `ref/`'s own walkers (`free_names` and the others above) keep their rules; they could be visits with a different
  `Scope` policy, which this did not try.
