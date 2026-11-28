# Typed trees inside the crate (2026-11-29)

The crate copied its typed AST into `serde_json::Value` to walk it: 23 internal round trips, up to 7 whole-tree copies
per module compiled, 5 sites that printed the copy to text and searched it (`contains("\"k\":\"await\"")`, a regular
expression), one that compared two copies as equality. The measurement and the inventory that started this are outside
the repository (`rx-json.noindex/json-cost.md`, `inv/inventory.md`, the prototype `proto-scope.rs`); this is the record
of what was changed, and the plan for what is left. rsvelte's rules are the reference: P3 never print and reparse, P5 no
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

## Stage 3, the plan (not done)

One typed visitor exists (`ast::Node` + `ast::children`); what is left is to make it the only one, and to key facts by
node identity rather than by address.

1. **Merge `ast::Scoped` and `check::scope_facts` into one scoped visitor.** Both bind the same scopes (a block's
   declarations, parameters, props, a loop's variable, a caught error, a draft's `d`, a list's `let`s); `Scoped` is the
   mutable one (`exprs_mut`, `namespaces`, `fns_mut`, `free_calls`), `scope_facts` keeps lines. A `trait Visit<'a>` with
   `enter(Node, &Scope)` / `leave`, default-walking through `children`, and a `VisitMut` twin, would serve both and the
   ad hoc recursions that pass `bound` by hand (`free_names`, `param_uses`, `snapshot_reads`, `locals_of`, project's
   `bound_in`).
2. **Facts in side tables keyed by node ids (P6).** 43 tables are keyed by address today (`HashMap<*const Expr, …>`,
   `HashSet<*const Expr>`, `*const Decl`, `*const Markup`: check.rs 28, emit.rs 9, infer.rs 4, devkeys.rs 2), and
   `Plans = HashMap<*const Decl, Plan>` crosses from the checker to the emitter that way. A `NodeId(u32)` given by the
   parser (or by one numbering walk after the loader, which rewrites the tree: `kids_values`, `namespaces`,
   `reexported`) would make them `Vec`/`FxHashMap<NodeId, …>`, safe across a clone of the tree, and remove the
   `unsafe { &*e }` in emit's `reads_ahead`.
3. **The superlinear checker code is the bigger lever for speed at scale** (json-cost.md §3: `sym_fails`,
   `resolve_tree`/`esc`, `Vec<PropRef>` clones), not more of this.

## Stage 4, the plan (not done)

Write JSON directly at the edge (a `Serialize` impl or a writer over the typed tree) for the AST parity dump, the model,
the diagnostics and the protocol — the format `ref/crate.ts` diffs unchanged — and the DEV-2b canonical text from the
typed tree. Then `serde_json::Value` is left only where the input is JSON (requests, `package.json`).
