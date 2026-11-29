# Broken modules — what the importer of a broken module is told

When one module of a program is broken, its importer should be told once, at the right place, and stay quiet otherwise:
not refuse every use of what it imported (a cascade), not say something untrue, not hide another module's own error. This
suite asks every surface that reports diagnostics, like `ref/test262/` and `ref/mutants/` (a list of failures that only
shrinks). The behaviour it holds the surfaces to is spec/09 MO-6g (a stand-in for what a broken module would have
exported), implemented on 2026-11-29: every cell passes and the list is empty.

```
node ref/broken/run.mjs                    # every case on every surface (scripts/ci: `broken`)
node ref/broken/run.mjs --only check,ls    # some surfaces; --filter <text>: the cases whose name holds it
node ref/broken/run.mjs --record           # rewrites expected-failures.json from the run, keeping each cause
```

`RXC` runs another `rxc` (also the language server's and rx-tsc's crate: they then call it as a process), `BROKEN_VITE`
another `compiler/vite.mjs`, `BROKEN_REF_CHECK` another `bench/ref-check.ts` — a planted copy each, for a positive control.
`BROKEN_TIMEOUT` (30 s) is the limit of each process. A surface that cannot run (no `rxc`, no Node-API build, no
`ref/node_modules`, no language-server packages) is `UNMEASURED` and fails the run.

## The cases

Each folder of `cases/` is a program: `main.rx` imports a component (`Thing`), an equation (`label`), a `fn` (`fmt`) and an
action (`bump`) from `lib.rx` and uses each twice (in markup, in a call in markup, in a handler). `case.json` says where
the root causes are (file, line, code; `null`: any code) and which modules are importers, with their import lines.

| case | what is broken | root |
| --- | --- | --- |
| `clean` | nothing (the control) | — |
| `parse` | `lib.rx` does not parse | `lib.rx:3 PARSE` |
| `check` | `lib.rx` parses, with a checker error | `lib.rx:7 UNBOUND` |
| `not-exported` | `lib.rx` no longer exports `Thing` and `fmt` (renamed) | `main.rx:1 NOT_EXPORTED` |
| `missing-file` | `main.rx` imports `./nothere.rx` | `main.rx:1 MODULE_NOT_FOUND` |
| `empty-specifier` | `main.rx` imports from `""` (ref/mutants F5) | `main.rx:1`, any code |
| `transitive-parse` | `main.rx` imports `mid.rx`, which parses and imports `lib.rx`, which does not | `lib.rx:3 PARSE` |
| `sibling-check` | `lib.rx` does not parse; `other.rx`, also imported, has a checker error of its own | `lib.rx:3 PARSE`, `other.rx:2 UNBOUND` |

## The surfaces

`check` (`rxc check`, its text), `check-json` (`rxc check --json`), `app` (`rxc app --target dom`), `vite` (the Vite front
end's `compile`, as Solid's plugin calls it, type-check off: the report it throws), `ref` (`ref/`'s loader and checker, as
`bench/ref-check.ts`), `ls` (the language server over LSP, as `tooling/rx-language-server/test/run.js` drives it: each
module opened and its pull diagnostics asked, errors of both sources, the crate's and TypeScript's), `tsc` (rx-tsc on the
case's tsconfig: TypeScript's errors and the crate's). The cases are copied outside the repository, each a project with a
tsconfig and Solid's packages (`ref/node_modules`).

## What is checked

For each case and surface the diagnostics are read as (file, line, code), and:

- **root** — each root of `case.json` is reported at its file and line (and code). A missing root is a failure: the
  mistake is not said where it is (a build that stops at another module, an import of `""` refused nowhere).
- **once** — no other code is reported on a root's line (TypeScript's `TS2304` beside the crate's `UNBOUND`: one
  mistake, two diagnostics).
- **quiet** — nothing else is reported, except at most one code on each importer's import lines (the one line MO-6g allows,
  "imports a broken module"); anything at a use of what was imported, or in another module, is a cascade.

A failure not listed in `expected-failures.json`, a listed one that passes, or one whose counts (importer, broken modules,
roots missing, cascade, twice, import lines with several codes) changed fails the run.

## On this tree

8 cases × 7 surfaces = 56; 56 pass, `expected-failures.json` is empty (it held 32 before MO-6g). Each cell is
*diagnostics in the importers / in the other modules*:

| case | check | check-json | app | vite | ref | ls | tsc |
| --- | --- | --- | --- | --- | --- | --- | --- |
| clean | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 |
| parse | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 |
| check | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 |
| not-exported | 1/0 | 1/0 | 1/0 | 1/0 | 1/0 | 1/0 | 1/0 |
| missing-file | 1/0 | 1/0 | 1/0 | 1/0 | 1/0 | 1/0 | 1/0 |
| empty-specifier | 1/0 | 1/0 | 1/0 | 1/0 | 1/0 | 1/0 | 1/0 |
| transitive-parse | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 |
| sibling-check | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 | 0/2 |

Before MO-6g (ef258112 plus this suite), the same run: 24 pass, 32 fail —

| case | check | check-json | app | vite | ref | ls | tsc |
| --- | --- | --- | --- | --- | --- | --- | --- |
| parse | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 2/1! | 2/1! |
| check | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 0/2! | 0/2! |
| not-exported | 4/0! | 4/0! | 4/0! | 4/0! | 4/0! | 6/0! | 6/0! |
| missing-file | 3/0! | 3/0! | 3/0! | 3/0! | 3/0! | 4/0! | 4/0! |
| empty-specifier | 4/0! | 4/0! | 4/0! | 4/0! | 4/0! | 4/0! | 4/0! |
| transitive-parse | 0/1 | 0/1 | 0/1 | 0/1 | 0/1 | 4/1! | 4/1! |
| sibling-check | 0/2 | 0/2 | 0/1! | 0/1! | 0/1! | 2/3! | 2/3! |

- A module that does not parse or does not check: the command line, the builds and `ref/` leave the importer quiet (11
  CP-8f). The editor and rx-tsc put `NOT_EXPORTED` (untrue) and `TS2614` on the importer's import line, and on its
  importer's too — now a module the editor's parse noted an error in gives its importers no signature: its names stand in.
- A name not exported, a file not there: the root at the import, then `UNKNOWN_COMPONENT` at each `<Thing>` on every
  surface — now one `NOT_EXPORTED` for the declaration (every name it lacks), one `MODULE_NOT_FOUND`, and stand-ins.
- `from ""`: no root on any surface; `UNKNOWN_COMPONENT` at each `<Thing>`, `IO_IN_REACTIVE` at each `fmt(…)` — now
  `MODULE_NOT_FOUND` at the import, and stand-ins.
- `TS2304` beside the crate's `UNBOUND` (`check`, `sibling-check` on `ls`, `tsc`) — now dropped on the line `UNBOUND` is on.
- `rxc app`, the Vite front end and `ref/` stopped at the module that does not parse, and `other.rx`'s own error was not
  reported with it — now each reports what `rxc check` does (`app.rs` `check_past_broken`, `loadModulesPastBroken`).

Measured on the commit that implements MO-6g (its message names the tree), solid-js at ref/SOLID_NEXT (caba92a), Node
26.13.0: 56 of 56 case×surface measured, 3.0 s. The run before it, on the same tree less MO-6g, is its positive control: the
same command failed 32 cells, each as the earlier table shows.

**Positive controls** (each in a throwaway copy, removed after): an `rxc` with CP-8f's filter of the importers removed and
the editor's recovering parse stopped at the first declaration it refuses, and the parse error left out of `--json` —
`parse`, `sibling-check` and `transitive-parse` fail on `check` (a cascade: 6–8 diagnostics in the importers), on
`check-json` (the root missing), and change on `ls` and `tsc` (through `RXC`); a `vite.mjs` whose report drops its first
line and a `ref-check.ts` that drops `UNBOUND` fail `vite` (7 cases) and `ref` (`check`).
