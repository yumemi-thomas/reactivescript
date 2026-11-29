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

What remains, then: 3 (one identity, by design), 8 (writing through a found row: two other forms exist), the
uncovered halves of 1 and 2 (production keys; a `pure` row the probe's arguments do not refute), 6's draft half, and
DEV-8f's three. `ref/mutants`' list of failures is empty.

**Limit 3, re-checked on `@kobalte/core` 2.0.0 (2026-11-29).** The red the record kept for it — Solid's development
build warning `STRICT_READ_UNTRACKED` when Kobalte's Select is given a store row as its `value` — is gone, and was
Kobalte's read, not the one identity: `SelectBase`'s effect called `selectionManager.setSelectedKeys` in its callback,
which reads the collection; kobalte#786 (d40f260, 2026-11-23) wraps it in `untrack`. `bench/tasks/kobalte-select`
(restored from 23395991^, its `known` entry removed) runs green, "no console errors or warnings" included, on 2.0.0
and on the solid2 build at 9c237a06 (which already has #786). Positive control: with that one `untrack` taken out of
2.0.0's dist (`dist/select/CfEW7KfH.js` and `FaLJFvQd.jsx`), the same run fails with the warning. The design
decision stays as written (a structured source keeps one identity; ST-2a): what changed is that no benchmark task
needs it as a reason any more.
