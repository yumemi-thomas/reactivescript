# The projection's names, measured against the syntax tree (2026-11-28)

What was asked: the architecture review of 2026-11-28 (item 2, on branch `rx-arch`) found that `ref/crate.ts --project`
cannot see a name mapped to the wrong occurrence of the same text ("plant B": each name mapped to its last occurrence
passed 872/872), and that 5,457 of 27,558 lookups had more than one candidate. How many picked wrongly was UNMEASURED.
Decided: map names from the syntax tree instead of searching the text, and add a check that fails plant B; no tree
rewrite of the projection now.

**Tree and versions.** Measured on `81b24337` (fork `claude/magical-bell-pfhb1w`), Solid at `caba92afb`, the crate's
release build; corpus `ref/crate.ts --project`: 875 accepted programs of 1,721 requested (1,375 files, 50,772 mappings),
and `--text --project`: 1,756 of 3,442 (2,756 files, 101,532 mappings).

## What the tree has

The crate's AST keeps a span for every expression, statement, declaration, markup item and attribute name (CP-8a),
not for a declared name, a parameter, a written type, a write's target or an import's names: those are fields of
their node, as strings. `ref/`'s AST keeps no spans, and `ref/types/project.ts` makes no mappings, so there is nothing to
change there and no mapping of the reference to compare the crate's with. Expressions were already placed by their
spans; `Proj::find` served only the names without one. Giving each its own span is a change of `compiler/src/parse.rs`
(not made here: another change is under way in that file).

So the truth used is the tree's: such a name is in the **own text** of the node that declares it — its span less the
spans of every node within it. A parameter's mapping onto a read of it in the body is in a node within the
declaration; a write's target, a key, a type written in a head are in the node's own text.

## The check

`project.rs` records for each mapping the node it claims to be the text of, and whether it was found by its text
(`find`) or placed by a span. `names_misplaced` (run by `rxc project`, reported per file; `ref/crate.ts --project`
fails a program on any) asks of each mapping: inside its node; in no node within it; and, for one found by text, no
other name of the same node on the same place. With `unverified` (the same text on both sides) that is the check.

**Positive controls** (each planted in `find`, the crate rebuilt, both corpora run):

| plant | what | `--project` | `--text --project` | caught by |
|---|---|---|---|---|
| A | a name's source offset one byte on, for `props` | 315 of 875 fail | 634 of 1,756 | the text (`unverified`) |
| B | each name mapped to its last occurrence in its node | 694 of 875 fail | 1,388 of 1,756 | the tree (in a node within) |
| C | the cursor not moved on: each name the first in its node's own text | 87 of 875 fail | 174 of 1,756 | the tree (two names on one place) |
| none | | 875 / 875 | 1,756 / 1,756 | |

A unit test (`a_name_maps_to_its_own_occurrence_and_the_check_sees_another`) moves a parameter's mapping onto the body's
read of it (the text still holds) and a return type onto the parameter's type: each is one misplaced mapping.

## The count

With the head's `find` and the check: **0 misplaced** of 15,785 names found by text (31,604 with `--text`); 3,678 of
them have their word more than once in their node (7,310), 459 more than once in its own text (916: a type written
twice in one head, `fn f(x: T): T`, which the order of the head settles and rule C checks). The head's mappings with the
check added are the head's, byte for byte (80,952 over every requested program; 161,734 with `--text`). The real bug
count is 0: the cursor `find` moves on kept every name in its place. What the review's plant showed is that nothing
would have said so.

## The change

`find` looks only in the node's own text. **Mappings changed: 0** (80,952 kept, 0 moved, 0 gone, 0 new; 161,734 with
`--text`). **Projected text: byte-identical** in all 2,641 files (5,280 with `--text`), line tables too. Rebased onto
`e7256372` (which changed the projection itself a little) and compared with it again: 876 accepted programs of 1,726
(1,758 of 3,452 with `--text`), every one of 2,651 files byte-identical (5,300), 81,017 mappings all kept (161,864), the
check passing; ranges 67,614 → 78,302, the same 10,688 added.

## The ranges around a sub-expression (the review's item 1, step 1)

The crate wrote no range for what it puts around an expression, so an error TypeScript reports on that text was placed
from the enclosing range. Added: a record's key (written quoted) onto where it is written; the expression inside the
parentheses the projection adds (arrow, binary, conditional, unary, record, `await`); a `ref` argument's accessor
`() => (a)` onto `a`. Ranges 67,553 → 78,241 (+10,688, none removed; by the text they cover: 3,078 keys, 2,632 binary,
2,010 arrows, 1,295 records, 1,019 conditional, 251 unary, 215 accessors, 188 `await`). Text and mappings unchanged.

The review's 121-unit run (31 benchmark tasks without a `prepare` step and `examples/shop`; its scripts, pointed at this
tree; TypeScript `7.1.0-dev.20261102.1`, tsrs `7.1.0-beta.tsrs5`, rsvelte's mapper at `88df103a7c`), once per arm:

| | same file, line, column, code, message as rx-tsc | same but the column | only in one arm |
|---|---|---|---|
| before (head's rxc): native TS 7.1 + mapper | 78 / 97 | 19 | 0 |
| before: tsrs + mapper | 78 / 97 | 19 | 0 |
| after: native TS 7.1 + mapper | **97 / 97** | 0 | 0 |
| after: tsrs + mapper | **97 / 97** | 0 | 0 |

The "before" row is the review's, reproduced. rx-tsc itself moved too: 18 of its 97 errors start 1 to 3 columns
earlier, no line changed (79 kept their place). Each now starts on the token TypeScript names (`lines:`, `(rs) =>`,
`details.reason == …`, `header:`); each started 1 to 3 bytes into it before (`ines:`, `s) =>`, `etails…`, `der:`).
`wardic-values` `types0`, the review's example, was already on `props.progress` in rx-tsc; the mapper now is too.

## Not done

- A span per name (parse.rs, and `spans.rs`'s promise extended to it): then `find` goes, and the check compares each
  mapping with its node's span. Only that settles a word written twice in one node's own text by more than the order.
- A comparison of mappings crate against reference: the reference makes none.
