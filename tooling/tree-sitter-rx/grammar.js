/**
 * @file ReactiveScript (.rx) grammar for tree-sitter
 * @license MIT
 *
 * TSX's grammar (tree-sitter-typescript), with the forms .rx adds (spec/07-surface.md). The parser this follows is
 * compiler/src/parse.rs. Expressions, types and JSX keep TSX's node names, so TSX queries apply to them.
 *
 * A file is imports, declarations and markup. A reactive block (a component's body, an `if`/`for`/`loading`/
 * `errored`/`portal` body) is a `view_block`: declarations, then markup. Imperative code (handlers, `action` and
 * `effect` bodies) is TSX's `statement_block`, with writes (`x := e`), `guess`, `refresh`, `affects` and an inline
 * `action { … }` added to its statements.
 */

/// <reference types="tree-sitter-cli/dsl" />
// @ts-check

const tsx = require('tree-sitter-typescript/tsx/grammar');

module.exports = grammar(tsx, {
  name: 'rx',

  // appended after TSX's externals: src/scanner.c's TokenType lists them in this order
  externals: ($, previous) => previous.concat([
    $._style_text,
  ]),

  precedences: ($, previous) => previous.concat([
    ['ternary', 'catch', $.arrow_function],
    ['unary_void', 'catch'],
  ]),

  conflicts: ($, previous) => previous.concat([
    [$.export_clause, $._equation_object_pattern],
    [$._module_export_name, $._equation_object_pattern],
    // as TSX does for `await`: `<` after a prefix form's operand is a comparison or type arguments
    ...['throw_expression', 'pending_expression', 'latest_expression', 'peek_expression', 'pre_expression']
      .map((name) => [$.call_expression, $.instantiation_expression, $.binary_expression, $[name]]),
    [$.object, $._property_name],
    [$.primary_expression, $._equation_object_pattern],
    [$.side, $.server_fn_expression],
    [$.primary_expression, $.draft_expression],
    [$.primary_expression, $._property_name, $.draft_expression],
    // `{view (a) { … }}` is a render prop, `{view(a)}` a call: told apart by the `{` after the `)`
    [$.primary_expression, $.render_block],
    // `(draft) => …`, `(draft state: T) => …` and `(draft)`: as TSX's own parameter conflicts
    [$.primary_expression, $.draft_modifier],
    [$.primary_expression, $.signal_modifier],
    [$.primary_expression, $.draft_expression, $.draft_modifier],
    // `(cleanup () => void)` and `f<handler () => void>(…)` are types, `(cleanup: T) => R` a parameter and
    // `a < handler * 2` a comparison: told apart by what follows, as TSX's `<` after an expression
    [$._rx_type_word, $.callback_type],
    [$._rx_type_word, $.io_type],
    [$._rx_type_word, $.setup_type],
    [$._rx_type_word, $.cleanup_type],
    [$._rx_type_word, $.key_type],
    // `new key id = …` is an equation (named `new`, keyed by `id`), `new key(…)` an expression
    [$._binding_name, $.new_expression],
    // `component C(props: { … })` is a declared component's row, or a component's head before its `{` body
    [$.pattern, $._component_prop],
    // `async key => …` and an equation named `async` keyed by a name
    [$._binding_name, $.arrow_function],
    // `{} key = 1`: an empty `{}`, then an equation named `key`; `{ a } key id = …` a destructuring keyed by `id`
    [$.jsx_expression, $._equation_object_pattern],
  ]),

  rules: {
    // ---------------------------------------------------------------- modules

    program: $ => seq(
      optional($.hash_bang_line),
      repeat($._module_item),
    ),

    _module_item: $ => choice(
      $.import_statement,
      $.export_statement,
      $._view_item,
    ),

    // `import pure { a } from "./x"`, `import server { … }`, `… fails A | B`. `server`/`client` is a side before
    // `pure` or `{` (parse.rs's IMPORT_SIDE); in `import server from "./x"` it is the default import's name
    import_statement: $ => seq(
      'import',
      choice(
        seq('type', $.named_imports, $._from_clause),
        seq(
          optional(field('side', $.side)),
          optional($.pure),
          choice(
            seq($.import_clause, $._from_clause),
            field('source', $.string),
          ),
          optional($.fails_clause),
        ),
      ),
      $._semicolon,
    ),

    _import_identifier: ($, previous) => choice(
      previous,
      alias(choice('server', 'client'), $.identifier),
    ),

    // `import { client as client_ }`: an exported name, as `import { client }` is
    _module_export_name: ($, previous) => choice(previous, alias(choice('server', 'client'), $.identifier)),

    side: _ => choice('server', 'client'),
    pure: _ => 'pure',

    fails_clause: $ => seq('fails', $._error_classes),
    _error_classes: $ => seq($._error_class, repeat(seq('|', $._error_class))),
    _error_class: $ => alias($.identifier, $.type_identifier),

    // `export` at a declaration's start is always the export (parse.rs): never an equation's name, `export key id = …`
    export_statement: $ => prec(1, seq(
      'export',
      choice(
        seq(optional('default'), field('declaration', $._declaration_item)),
        seq(optional('type'), $.export_clause, $._from_clause, $._semicolon),
      ),
    )),

    // ---------------------------------------------------------------- declarations

    _declaration_item: $ => choice(
      $.source_declaration,
      $.equation,
      $.const_declaration,
      $.effect_declaration,
      $.fn_declaration,
      $.fn_signature,
      $.component_signature,
      $.const_signature,
      $.server_function_declaration,
      $.action_declaration,
      $.component_declaration,
      $.error_declaration,
      $.context_declaration,
      $.provide_declaration,
      $.type_alias_declaration,
      $.type_signature,
      $.interface_declaration,
    ),

    _view_item: $ => choice(
      $._declaration_item,
      $._markup_item,
      $.empty_statement,
    ),

    _binding_name: $ => choice($.identifier, alias($._reserved_identifier, $.identifier)),

    // `source x: T key id := e` (a seed) or `source x = e` (a question)
    source_declaration: $ => seq(
      'source',
      field('name', $._binding_name),
      optional(field('type', $.type_annotation)),
      optional($.key_clause),
      field('operator', choice(':=', '=')),
      field('value', $.expression),
      $._semicolon,
    ),

    key_clause: $ => seq('key', field('name', $.identifier)),

    // `x = e`, `deferred x = e`, `rows key id = e`, `{ a, b } = props`
    equation: $ => seq(
      optional($.deferred),
      field('name', choice($._binding_name, alias($._equation_object_pattern, $.object_pattern), $.array_pattern)),
      optional(field('type', $.type_annotation)),
      optional($.key_clause),
      '=',
      field('value', choice($.expression, $.row_list)),
      $._semicolon,
    ),

    // `rows = for id in ids { c = counter(id); c }`: a row per element, the list of the rows' values (RG-2d)
    row_list: $ => seq(
      'for',
      field('name', $._binding_name),
      'in',
      field('value', $.expression),
      field('body', alias($.fn_body, $.row_body)),
    ),

    deferred: _ => 'deferred',

    // TSX's object_pattern without its precedence, which prefers a block's `{ a }` as an expression: in a view,
    // `{ a, b } = props` (an equation per name, RG-4b) and `{a}` (markup) are told apart by the `=` that follows
    _equation_object_pattern: $ => seq(
      '{',
      commaSep(optional(choice(
        $.pair_pattern,
        $.rest_pattern,
        $.object_assignment_pattern,
        alias(choice($.identifier, $._reserved_identifier), $.shorthand_property_identifier_pattern),
      ))),
      '}',
    ),

    // `effect (a, b) { … }`
    effect_declaration: $ => seq(
      'effect',
      optional('changes'),
      field('inputs', $.effect_inputs),
      field('body', $.statement_block),
    ),

    effect_inputs: $ => seq('(', optional(seq(commaSep1($.expression), optional(','))), ')'),

    // `fn f(a: T): R => e` or `fn f(ref a) { decls; tail }`
    fn_declaration: $ => seq(
      'fn',
      field('name', $._binding_name),
      optional(field('type_parameters', $.type_parameters)),
      field('parameters', $.formal_parameters),
      optional(field('return_type', choice($.type_annotation, $.asserts_annotation, $.type_predicate_annotation))),
      choice(
        seq('=>', field('body', $.expression), $._semicolon),
        field('body', $.fn_body),
      ),
    ),

    // the value after the declarations, which parse.rs lets a `return` introduce; or statements that only compute it:
    // `const n = …`, `if (c) { return a }`, `return b` (07 §5b)
    fn_body: $ => seq(
      '{',
      repeat(choice(
        $._declaration_item,
        $.empty_statement,
        $.if_statement,
        alias($._let_declaration, $.lexical_declaration),
      )),
      optional(seq(
        optional('return'),
        field('value', $.expression),
        optional(';'),
      )),
      '}',
    ),
    _let_declaration: $ => prec(1, seq(field('kind', 'let'), $.variable_declarator, $._semicolon)),

    // A declaration file's row: `server pure fn f<T>(a: T): R rejects(E) instantiates uses(ctx)`. As TSX's
    // function_signature, it does not end at a newline that a `{` follows: that is a fn's body (parse.rs skips
    // newlines before it). After the result, the row's words in any order (parse.rs reads `rejects` first)
    fn_signature: $ => seq(
      optional(field('side', $.side)),
      optional($.pure),
      'fn',
      field('name', $._binding_name),
      optional(field('type_parameters', $.type_parameters)),
      field('parameters', $.formal_parameters),
      optional(field('return_type', choice($.type_annotation, $.asserts_annotation, $.type_predicate_annotation))),
      repeat($._signature_row),
      choice($._semicolon, $._function_signature_automatic_semicolon),
    ),

    _signature_row: $ => choice(
      $.rejects_clause,
      $.row_word,
      $.uses_clause,
      $.provides_clause,
      $.renders_clause,
      $.nests_clause,
      $.joins_clause,
      $.methods_clause,
      $.keeps_clause,
      $.relays_clause,
      $.updates_clause,
    ),

    // `instantiates`, `forwards` (MO-11g), `trusted` (MO-8j), a component's `outlet` (MO-11p), a fn's bare `renders`
    // (MO-11l)
    row_word: _ => choice('instantiates', 'forwards', 'trusted', 'outlet', 'renders'),

    rejects_clause: $ => seq('rejects', '(', $._error_classes, ')'),

    // `uses(router, theme)`, `provides(router)`: contexts the declaration file declares (MO-12)
    uses_clause: $ => seq('uses', '(', optional(seq(commaSep1($.context_use), optional(','))), ')'),
    provides_clause: $ => seq('provides', $._context_names),

    // `uses(router unless opts.router)`: a context the fn reads unless the parameter (or its field) is given (MO-12e)
    context_use: $ => seq(
      field('name', $.identifier),
      optional(seq('unless', field('unless', choice($.identifier, $.nested_identifier)))),
    ),
    _context_names: $ => seq('(', optional(seq(commaSep1(field('name', $.identifier)), optional(','))), ')'),

    // `renders(later)`, `renders(root, ctx)` (MO-11r)
    renders_clause: $ => seq(
      'renders',
      token.immediate('('),
      choice('later', seq('root', repeat(seq(',', field('name', $.identifier))))),
      ')',
    ),

    // `nests(children in component)`, `nests(component under getParentRoute)` (MO-11r)
    nests_clause: $ => seq(
      'nests',
      '(',
      field('field', alias($.identifier, $.property_identifier)),
      choice('in', 'under'),
      field('of', alias($.identifier, $.property_identifier)),
      ')',
    ),

    // `joins(path)` (MO-11i)
    joins_clause: $ => seq('joins', '(', field('field', alias($.identifier, $.property_identifier)), ')'),

    // A JS host retains these parameters beyond the call (O-4a).
    keeps_clause: $ => seq('keeps', '(', commaSep1(field('name', $.identifier)), ')'),

    // A JS host calls a parameter with another: `relays(send(read))`, `_` skips a position (O-4a).
    relays_clause: $ => seq('relays', '(', commaSep1($.relay_call), ')'),
    relay_call: $ => seq(field('receiver', $.identifier), token.immediate('('), commaSep1(field('argument', $.identifier)), ')'),

    // `updates(fetchPerson)`: the questions whose answers a call of it may put out of date (06 AC-4b)
    updates_clause: $ => seq('updates', '(', commaSep1(field('name', $.identifier)), ')'),

    // `methods(addChildren)`: the methods of the instance a primitive makes that make a value once (02 E-10)
    methods_clause: $ => seq('methods', '(', commaSep1(field('name', alias($.identifier, $.property_identifier))), optional(','), ')'),

    // A declaration file's component: `component Dialog.Title(props: { id?: string }) uses(coreDialog)` (MO-11a,
    // MO-11q). As a fn's row, it does not end at a newline that a `{` follows: that is a component's body
    component_signature: $ => seq(
      'component',
      field('name', choice($.identifier, $.member_component_name)),
      field('parameters', alias($._component_props, $.formal_parameters)),
      repeat(choice(
        $.row_word,
        $.uses_clause,
        $.provides_clause,
        $.fails_row,
        $.shape_clause,
        $.controls_clause,
      )),
      choice($._semicolon, $._function_signature_automatic_semicolon),
    ),

    // `controls(value by onChange default defaultValue, open by onOpenChange)`: a controlled prop (MO-11t)
    controls_clause: $ => seq('controls', '(', commaSep($.controlled_prop), optional(','), ')'),
    controlled_prop: $ => seq(
      field('value', alias($.identifier, $.property_identifier)),
      'by',
      field('by', alias($.identifier, $.property_identifier)),
      optional(seq('default', field('default', alias($.identifier, $.property_identifier)))),
    ),

    // `()` or `(props: { … })`: a declared component's props are a record type (parse.rs, MO-11a)
    _component_props: $ => seq('(', optional(alias($._component_prop, $.required_parameter)), ')'),
    _component_prop: $ => seq(field('pattern', $.identifier), field('type', alias($._record_annotation, $.type_annotation))),
    _record_annotation: $ => seq(':', $.object_type),

    member_component_name: $ => seq(
      field('object', choice($.identifier, $.member_component_name)),
      '.',
      field('property', alias($.identifier, $.property_identifier)),
    ),

    // `fails(NotFound | Timeout)`: a component's row, and a result field's (MO-10f)
    fails_row: $ => seq('fails', '(', optional($._error_classes), ')'),

    // `shape(Item[])`: what a component's content must be; `shape(roots section; children-at section)`: the elements
    // it renders at its root and where its children go (SV-7d's words, MO-9b, MO-11a)
    shape_clause: $ => seq('shape', '(', choice($.type, $.content_shape), ')'),
    content_shape: $ => seq(
      choice($._shape_names, 'closes-p'),
      repeat(seq(';', choice($._shape_names, 'closes-p', 'a', 'form'))),
      optional(';'),
    ),
    _shape_names: $ => seq(field('word', choice('roots', 'children-at')), repeat(field('tag', alias($._jsx_identifier, $.identifier)))),

    // `export type Todo`: a declaration file names a type TypeScript keeps (MO-8m)
    type_signature: $ => seq(
      'type',
      field('name', $._type_identifier),
      optional(field('type_parameters', $.type_parameters)),
      $._semicolon,
    ),

    // `fn object(...)`, `fn createTable(ref options, ...)`: a declaration file's open parameter list, the rest
    // TypeScript checks (MO-8m)
    _formal_parameter: ($, previous) => choice(previous, $.open_parameters),
    open_parameters: _ => '...',

    // `const STEPS = [1, 2, 3]`: an equation that nothing changes (07 §2)
    const_declaration: $ => seq(
      'const',
      field('name', $._binding_name),
      optional(field('type', $.type_annotation)),
      '=',
      field('value', $.expression),
      $._semicolon,
    ),

    // `export const promoteForm: any` (MO-8g)
    const_signature: $ => seq(
      'const',
      field('name', $._binding_name),
      optional(field('type', $.type_annotation)),
      $._semicolon,
    ),

    server_function_declaration: $ => seq(
      $.side,
      'fn',
      field('name', $._binding_name),
      field('parameters', $.formal_parameters),
      optional(field('return_type', $.type_annotation)),
      field('body', $.statement_block),
    ),

    // `action save(t: Todo) rejects(Conflict) { … }`: the failures it hands to its caller's promise (R-f-6)
    action_declaration: $ => seq(
      'action',
      field('name', $._binding_name),
      field('parameters', $.formal_parameters),
      optional($.rejects_clause),
      field('body', $.statement_block),
    ),

    component_declaration: $ => seq(
      'component',
      field('name', $.identifier),
      optional(field('type_parameters', $.type_parameters)),
      field('parameters', $.formal_parameters),
      field('body', $.view_block),
    ),

    // `error NotFound(id: number) => \`no user ${id}\``
    error_declaration: $ => seq(
      'error',
      field('name', alias($.identifier, $.type_identifier)),
      optional(field('parameters', $.formal_parameters)),
      optional(seq('=>', field('message', $.expression))),
      $._semicolon,
    ),

    // `context theme: Theme = dflt`
    context_declaration: $ => seq(
      'context',
      field('name', $._binding_name),
      optional(seq(':', optional('source'), field('type', $.type))),
      optional(seq('=', field('value', $.expression))),
      $._semicolon,
    ),

    provide_declaration: $ => seq(
      'provide',
      field('name', $._binding_name),
      '=',
      field('value', $.expression),
      $._semicolon,
    ),

    // ---------------------------------------------------------------- markup

    view_block: $ => seq('{', repeat($._view_item), '}'),

    _markup_item: $ => choice(
      $.jsx_element,
      $.jsx_self_closing_element,
      $.style_element,
      $.jsx_expression,
      $._control_block,
    ),

    _control_block: $ => choice(
      $.if_block,
      $.for_block,
      $.loading_block,
      $.errored_block,
      $.portal_block,
      $.render_block,
    ),

    // `view (item, i) { … }`, a render prop's body; `view header (n) { … }` for a named one (MO-11k)
    render_block: $ => prec.dynamic(1, seq(
      'view',
      optional(field('prop', alias($.identifier, $.property_identifier))),
      '(',
      optional(seq(commaSep1($._render_parameter), optional(','))),
      ')',
      field('body', $.view_block),
    )),

    _render_parameter: $ => field('parameter', $.identifier),

    if_block: $ => prec.right(seq(
      'if',
      field('condition', $.expression),
      field('consequence', $.view_block),
      optional(field('alternative', $.else_block)),
    )),

    else_block: $ => seq('else', choice($.view_block, $.if_block)),

    for_block: $ => seq(
      'for',
      field('name', $._binding_name),
      'in',
      field('value', $.expression),
      field('body', $.view_block),
    ),

    loading_block: $ => seq(
      'loading',
      optional(seq('on', '(', field('trigger', $.expression), ')')),
      'fallback',
      field('fallback', $.view_block),
      field('body', $.view_block),
    ),

    errored_block: $ => seq(
      'errored',
      'fallback',
      optional(seq(
        '(',
        field('parameter', $._binding_name),
        optional(seq(':', field('type', $._error_classes))),
        ')',
      )),
      field('fallback', $.view_block),
      field('body', $.view_block),
    ),

    portal_block: $ => seq(
      'portal',
      optional(seq('to', '(', field('target', $.expression), ')')),
      field('body', $.view_block),
    ),

    // `{expr}`, and inside an element the braced control forms, `{if c { … }}`
    jsx_expression: $ => seq(
      '{',
      optional(choice(
        $.expression,
        $.sequence_expression,
        $.spread_element,
        $._control_block,
      )),
      '}',
    ),

    // `<style>` holds CSS, read as raw text up to `</style>` (CSS-1); as an expression it is a class map (CSS-5)
    style_element: $ => seq(
      '<',
      alias('style', $.identifier),
      '>',
      optional(alias($._style_text, $.raw_text)),
      '</',
      alias('style', $.identifier),
      '>',
    ),

    // CSS-1a: a `<style>` written with attributes is the HTML element, parsed as any element is
    _jsx_start_opening_element: ($, previous) => choice(
      previous,
      seq('<', field('name', alias('style', $.identifier)), repeat1(field('attribute', $._jsx_attribute))),
    ),
    jsx_closing_element: $ => seq('</', optional(field('name', choice($._jsx_element_name, alias('style', $.identifier)))), '>'),

    // parse.rs reads a `<style>` as raw CSS at any depth (the compiler then reports where it may not be)
    _jsx_child: ($, previous) => choice(previous, $.style_element),

    // `value=1`, `value=name`: parse.rs reads a primary expression after `=`
    _jsx_attribute_value: ($, previous) => choice(
      previous,
      $.identifier,
      $.number,
      $.template_string,
      $.true,
      $.false,
      $.null,
      $.undefined,
      $.parenthesized_expression,
      $.array,
    ),

    // ---------------------------------------------------------------- imperative statements

    statement: ($, previous) => choice(
      previous,
      $.write_statement,
      $.assignment_statement,
      $.guess_statement,
      $.refresh_statement,
      $.affects_statement,
      $.action_statement,
    ),

    _write_target: $ => choice(
      $._binding_name,
      $.member_expression,
      $.subscript_expression,
      $.use_expression,
    ),

    // `x := e`, `xs[i].done := v`, `x := old => …`
    write_statement: $ => seq(
      field('target', $._write_target),
      ':=',
      field('value', $.expression),
      $._semicolon,
    ),

    // `x = e`: a local of the same body, given its next value (07 §5a)
    assignment_statement: $ => seq(
      field('left', $._binding_name),
      '=',
      field('right', $.expression),
      $._semicolon,
    ),

    guess_statement: $ => seq(
      'guess',
      field('target', $._write_target),
      ':=',
      field('value', $.expression),
      $._semicolon,
    ),

    refresh_statement: $ => seq('refresh', field('name', $.identifier), $._semicolon),

    affects_statement: $ => seq('affects', field('name', $.identifier), $._semicolon),

    // `action { … }`: an inline action, one run
    action_statement: $ => seq('action', field('body', $.statement_block)),

    // ---------------------------------------------------------------- expressions

    // 07 §3: no assignment operators (`=`, `+=`): a statement-level `x = e` is an equation (in a view) or
    // an assignment_statement, a write is `x := e`
    expression: ($, previous) => choice(
      ...previous.members.filter((member) =>
        member.name !== 'assignment_expression' && member.name !== 'augmented_assignment_expression'),
      $.pending_expression,
      $.latest_expression,
      $.peek_expression,
      $.pre_expression,
      $.use_expression,
      $.throw_expression,
      $.catch_expression,
      $.draft_expression,
      $.fn_expression,
      $.server_fn_expression,
      $.style_element,
    ),

    // `await e`, `await e -> first`, `await* stream -> first`
    await_expression: $ => prec.right('unary_void', seq(
      'await',
      optional(field('stream', '*')),
      field('argument', $.expression),
      optional(seq('->', field('initial', $.expression))),
    )),

    pending_expression: $ => prec.left('unary_void', seq('pending?', field('argument', $.expression))),

    latest_expression: $ => prec.left('unary_void', seq('latest', field('argument', $.expression))),

    peek_expression: $ => prec.left('unary_void', seq('peek', field('argument', $.expression))),

    // `pre x`, `pre x -> init`
    pre_expression: $ => prec.right('unary_void', seq(
      'pre',
      field('name', $.identifier),
      optional(seq('->', field('initial', $.expression))),
    )),

    use_expression: $ => prec('unary_void', seq('use', field('name', $.identifier))),

    // TC39's throw expression: `c ? a : throw NotFound(id)`
    throw_expression: $ => prec.left('unary_void', seq('throw', field('argument', $.expression))),

    // `e catch (x: A | B) => alt`, looser than every operator; a chain folds left, `(a catch => b) catch => c`
    catch_expression: $ => prec.left('catch', seq(
      field('value', $.expression),
      'catch',
      optional(seq(
        '(',
        field('parameter', $._binding_name),
        optional(seq(':', field('type', $._error_classes))),
        ')',
      )),
      '=>',
      field('alternative', $.expression),
    )),

    // `draft(e) { d[id] := true }`
    draft_expression: $ => seq(
      'draft',
      '(',
      field('value', $.expression),
      ')',
      field('body', $.statement_block),
    ),

    // `fn (a, b) => e`
    fn_expression: $ => prec.right(seq(
      'fn',
      field('parameters', $.formal_parameters),
      '=>',
      field('body', $.expression),
    )),

    // `server fn (a: T): R { … }`
    server_fn_expression: $ => seq(
      'server',
      'fn',
      field('parameters', $.formal_parameters),
      optional(field('return_type', $.type_annotation)),
      field('body', $.statement_block),
    ),

    // `fn area(ref w: number)`: an instantiation parameter (E-9). In a declaration file, `signal init: string` takes
    // a Solid signal (MO-10h) and a callback's `draft state: T` is a library's draft (MO-10i)
    _parameter_name: ($, previous) => seq(
      optional(choice($.ref_modifier, $.signal_modifier, $.draft_modifier)),
      choice(previous, field('pattern', alias($._rx_word, $.identifier))),
    ),

    tuple_parameter: ($, previous) => choice(
      previous,
      seq(field('name', alias(choice($._rx_word, $._rx_type_word), $.identifier)), field('type', $.type_annotation)),
    ),

    optional_tuple_parameter: ($, previous) => choice(
      previous,
      seq(field('name', alias(choice($._rx_word, $._rx_type_word), $.identifier)), '?', field('type', $.type_annotation)),
    ),

    ref_modifier: _ => 'ref',
    signal_modifier: _ => 'signal',
    draft_modifier: _ => 'draft',

    // `): ref string`, `): [ref boolean, (v: boolean) => void]`: an accessor in a signature's return (MO-10b); and a
    // declaration file's words before a type
    type: ($, previous) => choice(
      // TSX's `import("m").A` where a whole type stands, which primary_type now reads (import_type, below)
      ...previous.members.filter((member) =>
        !(member.type === 'PREC' && member.content.type === 'ALIAS' && member.content.value === 'member_expression')),
      $.ref_type,
      $.callback_type,
      $.io_type,
      $.setup_type,
      $.row_type,
      $.cleanup_type,
      $.renders_type,
      $.catches_type,
    ),

    // `import("@solidjs/router").RouteParams<S>`, wherever a type stands: `import("m").A[]`, `import("m").A["k"]`,
    // `keyof import("m").JSX.IntrinsicElements`, `(import("m").A | null)[]`, `[...import("m").S<T>]`. TSX reads one
    // only where a whole type stands, without type arguments, and not in parentheses, where its `import(…)` is also an
    // expression's call that a function type's parameter could start with. `import(` is one token here, so a type
    // that starts with it is this one, wherever both could be
    import_type: $ => prec.right(seq(
      alias(token(prec(1, 'import(')), $.import),
      field('source', $.string),
      ')',
      repeat1(seq('.', field('name', alias($.identifier, $.type_identifier)))),
      optional(field('type_arguments', $.type_arguments)),
    )),
    primary_type: ($, previous) => choice(previous, $.import_type),

    // TypeScript 4.7's variance annotations, `type Fn<in T, out R>` (tree-sitter-typescript 0.23 has none)
    type_parameter: $ => seq(
      optional('const'),
      optional(choice('in', 'out', seq('in', 'out'))),
      field('name', $._type_identifier),
      field('constraint', optional($.constraint)),
      field('value', optional($.default_type)),
    ),

    ref_type: $ => prec.right(seq($.ref_modifier, $.type)),

    // `onSubmit: handler (e: Event) => void` (called later, MO-10g), `queryFn: tracked () => T` (called inside a
    // computation, MO-10j)
    callback_type: $ => prec.right(seq(field('kind', choice('handler', 'tracked')), $.type)),

    // `io (x: T) => R`: a callback field that is io (MO-10b); `setup () => R`: a pure fn's setup result (E-9)
    io_type: $ => prec.right(seq('io', $.type)),
    setup_type: $ => prec.right(seq('setup', $.type)),

    // `queryKey: key unknown[]`, `queryFn: keyed tracked () => T`: a parameter's key, and a callback called again
    // when it changes (MO-10l, MO-10m)
    // Only right after a `:`, where TypeScript has no expression: `m < key ? m : key` stays a comparison.
    key_type: $ => prec.right(seq(field('kind', choice('key', 'keyed')), $.type)),
    type_annotation: ($, previous) => choice(previous, seq(':', $.key_type)),
    opting_type_annotation: ($, previous) => choice(previous, seq('?:', $.key_type)),

    // A host function or method returns a release (EF-5a).
    cleanup_type: $ => prec.right(seq('cleanup', $.type)),

    // a result's field rows: `data: pending fails(Error) any` (MO-10f)
    row_type: $ => prec.right(seq(choice('pending', $.fails_row), $.type)),

    // `router: renders any`: a prop that carries components the component renders (MO-11o)
    renders_type: $ => prec.right(seq('renders', $.type)),

    // `fallback: catches(NotFound) (e: Error) => View`, `catches(*)`: a prop called with what the component catches
    catches_type: $ => prec.right(seq('catches', '(', choice('*', optional($._error_classes)), ')', $.type)),

    _reserved_identifier: ($, previous) => choice(
      previous,
      'server',
      'client',
      'error',
      'draft',
      'signal',
      'view',
      $._rx_type_word,
    ),

    // parse.rs reads a word by where it stands (ty.rs: "a word is a word by where it stands"): the words it puts before
    // a type, and `fn`, are names where a parameter's or a tuple member's name stands — `(fn: handler () => void)`,
    // `(tracked: unknown)`, `[type: string, handler: H]`, `key?: string`
    _rx_word: _ => 'fn',
    // which are names wherever TSX's reserved words are (`(key === k)`, `key => …`, `[key: string]: T`, `setup = …`);
    // `fn` only where a parameter's or a tuple member's name stands, since in an expression it is always a fn's
    _rx_type_word: _ => choice('handler', 'tracked', 'key', 'keyed', 'io', 'setup', 'cleanup'),
  },
});

/**
 * @param {RuleOrLiteral} rule
 * @returns {ChoiceRule}
 */
function commaSep(rule) {
  return optional(commaSep1(rule));
}

/**
 * @param {RuleOrLiteral} rule
 * @returns {SeqRule}
 */
function commaSep1(rule) {
  return seq(rule, repeat(seq(',', rule)));
}
