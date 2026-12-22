# tree-sitter-rx

A [tree-sitter](https://tree-sitter.github.io) grammar for `.rx` (and `.d.rx`),
for editors that highlight and navigate with tree-sitter: Zed (`../zed-rx`),
Neovim, Helix. It is not the language: `compiler/src/parse.rs` is, and this
grammar follows it. Where the two disagree, `parse.rs` is right and this is a
bug.

`grammar.js` extends tree-sitter-typescript's TSX grammar
(`grammar(tsx, { … })`, as TypeScript's extends JavaScript's). Expressions,
types and JSX keep TSX's node names, so a TSX query applies to them unchanged.
What `.rx` adds has nodes of its own:

| | nodes |
| --- | --- |
| module | `import_statement` (`side`, `pure`, `fails_clause`), `export_statement` |
| declarations | `source_declaration`, `equation` (a `row_list`'s `row_body`: `rows = for id in ids { … }`), `key_clause`, `fn_declaration` (`fn_body`), `fn_signature` (`.d.rx`: `rejects_clause`, `row_word`, `uses_clause` (`context_use`, `unless`), `provides_clause`, `renders_clause`, `nests_clause`, `joins_clause`), `component_signature` (`member_component_name`, `fails_row`, `shape_clause` (`content_shape`), `controls_clause` (`controlled_prop`); its props a record type), `const_signature`, `server_function_declaration`, `action_declaration` (`rejects_clause`), `component_declaration` (type parameters), `effect_declaration`, `error_declaration`, `context_declaration`, `provide_declaration` |
| markup | `view_block` (a reactive block: declarations, then markup), `if_block`, `else_block`, `for_block`, `loading_block`, `errored_block`, `portal_block`, `render_block` (`view (item) { … }`), `style_element` (`raw_text`) |
| statements | `write_statement` (`x := e`), `guess_statement`, `refresh_statement`, `affects_statement`, `action_statement` |
| types (`.d.rx`) | `ref_type`, `callback_type` (`handler`, `tracked`, before any type), `io_type`, `setup_type`, `cleanup_type`, `key_type`, `row_type` (`pending`, `fails(…)`), `renders_type`, `catches_type`, `import_type` (`import("m").A.B<T>`, wherever a type stands: in parentheses, a rest, `keyof`, an index); a parameter's `ref_modifier`, `signal_modifier`, `draft_modifier`; TypeScript 4.7's `in`/`out` on a type parameter |
| expressions | `pending_expression`, `latest_expression`, `peek_expression`, `pre_expression`, `use_expression`, `throw_expression`, `catch_expression`, `draft_expression`, `fn_expression`, `server_fn_expression`; `await_expression` has `initial` (`-> v`) |

A declaration's name is its `name` field, its right side `value`, a block
`body`; a write's target is `target`. Imperative code (handlers, `action` and
`effect` bodies) is TSX's `statement_block`. TSX's assignment expressions are
gone: a statement-level `x = e` is an `equation`.

The words `.rx` puts before a type (`handler`, `tracked`, `key`, `keyed`, `io`, `setup`, `cleanup`) are names
wherever TSX's reserved words are (`(key === k)`, `key => …`, `[key: string]: T`, `setup = …`), as parse.rs reads a
word by where it stands; `fn` is a name only where a parameter's or a tuple member's name stands (`(fn: handler () =>
void)`), since in an expression it is always a fn's. `import(` is one token, so an import type is read in
parentheses too, where TSX also tries an expression's `import(…)` call as a function type's parameter.

`src/scanner.c` is tree-sitter-typescript's external scanner with the changes
`.rx` needs, each marked `rx:`: a newline ends a statement before `<`, `(`, `[`
and a template (`parse.rs` reads none of them across a line) but not before
`catch`; on one line, a write (`a := 1 b := 2`) starts a new statement, as
`parse.rs` reads statements back to back; and a `<style>`'s CSS is raw text up
to `</style>`.

## Regenerating and testing

```sh
pnpm install
pnpm run generate          # src/parser.c, src/grammar.json, src/node-types.json
pnpm test                  # test/corpus
pnpm run parse:repo        # every tracked .rx file; none should have an ERROR or MISSING node
pnpm run parse:all         # every .rx/.d.rx file on disk, tracked or not, against the compiler's parser (needs rxc)
pnpm run query -- ../../examples/todos.rx
```

`parse:all` (scripts/parse-all.mjs) finds the files on disk, so a port or an app not yet added to git is read too, and
asks `rxc parse` (compiler/src/main.rs) what each one is: every file rxc reads as a module or a declaration file must
parse here with no ERROR or MISSING node, or it fails. A file rxc refuses is reported by whether this grammar refuses it
too (it reads some forms more loosely: what parse.rs checks after reading, such as an overload's agreement). A
compiler-printed module signature (`rxc build --lib`'s `dist/*.d.rx`, MO-3: JSON rows, `origin` lines, escaped rows) is
a format this grammar does not read; such files are counted apart. Files under a folder the repository's .gitignore
files name as generated or a cache (`dist`, `.out`, `.cache`, `.work`, `.test`, `.scratch`, `.upstream`) or a
`*.noindex` scratch folder are reported as `output`, the rest as `source`; both are checked.

`src/` is generated but committed: Zed compiles `src/parser.c` and
`src/scanner.c` as they are. Regenerate after changing `grammar.js`, and
commit the result with it.

## Queries

`queries/highlights.scm` is tree-sitter-javascript's `highlights.scm` and
`highlights-jsx.scm` and tree-sitter-typescript's `highlights.scm`, then the
`.rx` patterns. Patterns are ordered general first, specific last: a later
pattern wins, as in Zed and Neovim. Helix (and `tree-sitter highlight`) take
the first match, so Helix needs the order reversed. `queries/injections.scm`
parses a `<style>`'s content as CSS.
