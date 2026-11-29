//! TY-1, CP-8c: the TSX projection as an `oxc_ast::Program`, printed by `oxc_codegen`, and what each printed piece is of the
//! `.rx` read back from the print (spec/archive/projection-tree-2026-11-29.md says why this way and not another).
//!
//! **Spans are keys.** Every node the projection builds takes a span of its own, `3k..3k+2` for the `k`-th node built, and
//! `Place` `k` says what that node is of the `.rx`: text that is the same on both sides (a name, a literal, a written type:
//! `copy`, a CP-8c mapping), text written for a node of the `.rx` (`atom`, a range), or the projection's own (neither: a
//! helper, a keyword). The program's `source_text` is that many blanks, so the printer's source map gives, for each node it
//! maps, where its text starts in the print: a token's original column is its key's span start (`3k`; `3k+1` is the
//! printer's end of a node, `3k+2` the end after a postfix operand, neither read).
//!
//! **Extents from the print.** oxc's printer maps where a node starts and not where it ends, and it puts parentheses where
//! precedence needs them (TypeScript reports an error on `(a + b)` at its parenthesis). So the printed text is parsed once
//! (`oxc_parser`, parentheses kept) and walked beside the tree that was built, node for node in the visitor's order: each
//! built node's printed extent is its twin's span, and a parenthesis the printer added is the extent of a range around it.
//! Nothing is read from that parse but positions; a node the two walks do not agree on is counted (`Printed::drift`) and
//! the extents fall back to the source map's starts.
//!
//! **Raw text.** A written type, a type parameter list, a literal as the projection writes it, are text in the `.rx` tree
//! (07 §2) and are printed as they are: an identifier whose name is the text (`raw`, `raw_type`), which the printer writes
//! verbatim and the parse reads as whatever it is; the walk takes the whole twin as the raw node's extent.

use crate::ast::Span as RxSpan;
use oxc_allocator::{Allocator, ArenaBox, ArenaVec};
use oxc_ast::ast::*;
use oxc_ast::builder::AstBuilder;
use oxc_ast::{AstKind, AstType};
use oxc_ast_visit::Visit;
use oxc_span::{GetSpan, SourceType, Span};
use rustc_hash::FxHashMap;
use std::cell::{Cell, RefCell};

/// One mapping: `len` bytes at `gen` in the projection are the same text as `len` bytes at `src` in the `.rx`.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Mapping {
    pub gen: u32,
    pub src: u32,
    pub len: u32,
}

/// A coarser correspondence: `glen` bytes at `gen` in the projection were written for the `len` bytes at `src` (an
/// expression, a statement, a declaration), not the same text. An editor maps through it what falls between mappings (a
/// type error on `(a + b)` starts at its parenthesis); it is listed innermost first.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Range {
    pub gen: u32,
    pub glen: u32,
    pub src: u32,
    pub len: u32,
}

/// The node of the `.rx` syntax tree a mapping is the text of, and whether it was found by its text in that node (a name
/// a node holds as a string) or placed by a span.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Of {
    pub node: RxSpan,
    pub found: bool,
}

/// Text the same on both sides: `len` bytes of the `.rx` at `src`, starting `lead` bytes before the node's own start in the
/// print (a member's `.p`: its dot is the node's parent's).
#[derive(Debug, Clone, Copy)]
pub struct Copy {
    pub lead: u32,
    pub src: u32,
    pub len: u32,
    pub of: Of,
}

/// What a node is of the `.rx`.
#[derive(Debug, Clone, Copy, Default)]
pub struct Place {
    pub copy: Option<Copy>,
    /// a range: the node's printed text was written for this span of the `.rx`
    pub atom: Option<RxSpan>,
    /// the node's printed text is raw (`raw`, `raw_type`): its twin in the parse is whatever the text is
    pub raw: bool,
    /// helper text the projection writes on purpose with no place in the `.rx` (the prelude's imports, the entry's mount, a
    /// slot bound again after an `await`): listed as such (`Printed::generated`), so a check of the names in a projection
    /// tells it from a name left unmapped
    pub design: bool,
}
impl Place {
    pub const GEN: Place = Place { copy: None, atom: None, raw: false, design: false };
    pub const DESIGN: Place = Place { copy: None, atom: None, raw: false, design: true };
    pub fn atom(sp: RxSpan) -> Place {
        Place { atom: (!sp.is_none()).then_some(sp), ..Place::GEN }
    }
    /// `text` at `src` in the `.rx`, of node `of` (nothing when `src` is not known).
    pub fn copy(text: &str, src: Option<usize>, of: Of) -> Place {
        Place { copy: src.map(|s| Copy { lead: 0, src: s as u32, len: text.len() as u32, of }), ..Place::GEN }
    }
    /// Nothing of the `.rx`: a helper (kept for no node).
    fn is_gen(&self) -> bool {
        self.copy.is_none() && self.atom.is_none() && !self.raw && !self.design
    }
    pub fn with_atom(mut self, sp: RxSpan) -> Place {
        if !sp.is_none() {
            self.atom = Some(sp);
        }
        self
    }
}

/// The builder: oxc's, and the places of the nodes built so far — of those that are something of the `.rx` (most nodes
/// are helpers, and keep nothing but their key).
pub struct Tsx<'a> {
    pub b: AstBuilder<'a>,
    alloc: &'a Allocator,
    next: Cell<u32>,
    places: RefCell<FxHashMap<u32, Place>>,
    /// copies inside one raw node's text (a props type written in pieces): `(key, offset in its text, copy)`
    pieces: RefCell<Vec<(u32, u32, Copy)>>,
    /// a node's ranges after its first (`latest x` is `x`'s node, written for both)
    atoms: RefCell<Vec<(u32, RxSpan)>>,
}

impl<'a> Tsx<'a> {
    pub fn new(alloc: &'a Allocator) -> Self {
        Tsx { b: AstBuilder::new(alloc), alloc, next: Cell::new(0), places: RefCell::new(FxHashMap::default()), pieces: RefCell::new(vec![]), atoms: RefCell::new(vec![]) }
    }
    /// A span of its own for a node that is `p`.
    pub fn key(&self, p: Place) -> Span {
        let k = self.next.get();
        self.next.set(k + 1);
        if !p.is_gen() {
            self.places.borrow_mut().insert(k, p);
        }
        Span::new(3 * k, 3 * k + 2)
    }
    /// The projection's own node: a key, empty, so the printer's map has no token for it (most nodes are helpers; a range
    /// added to one later, `set_atom`, is read from the walk, which reads every node).
    pub fn gen(&self) -> Span {
        let s = self.key(Place::GEN);
        Span::new(s.start, s.start)
    }
    /// Adds a range onto `sp` to a node already built (what an expression is written as; a node written for two, both).
    pub fn set_atom(&self, node: Span, sp: RxSpan) {
        if sp.is_none() || node.start % 3 != 0 {
            return;
        }
        let k = node.start / 3;
        {
            let mut ps = self.places.borrow_mut();
            let p = ps.entry(k).or_insert(Place::GEN);
            match p.atom {
                None => p.atom = Some(sp),
                Some(a) if a != sp => self.atoms.borrow_mut().push((k, sp)),
                Some(_) => {}
            }
        }
    }
    /// Marks a node already built as written by design with no place in the `.rx` (`Place::design`).
    pub fn set_design(&self, node: Span) {
        if node.start % 3 == 0 {
            self.places.borrow_mut().entry(node.start / 3).or_insert(Place::GEN).design = true;
        }
    }
    pub fn s(&self, x: &str) -> &'a str {
        self.alloc.alloc_str(x)
    }
    pub fn vec<T>(&self, it: impl IntoIterator<Item = T>) -> ArenaVec<'a, T> {
        ArenaVec::from_iter_in(it, &self.b)
    }
    pub fn boxed<T>(&self, x: T) -> ArenaBox<'a, T> {
        ArenaBox::new_in(x, &self.b)
    }

    // ---- leaves ----
    /// A name read (`x`), `p` what it is of the `.rx`.
    pub fn id(&self, name: &str, p: Place) -> Expression<'a> {
        Expression::Identifier(self.boxed(self.id_ref(name, p)))
    }
    /// (a name that is not one word — a method named `toast.success`, MO-8t — is its text, raw)
    pub fn id_ref(&self, name: &str, p: Place) -> IdentifierReference<'a> {
        IdentifierReference::new(self.key(Place { raw: p.raw || !is_word(name), ..p }), self.s(name), &self.b)
    }
    pub fn bind(&self, name: &str, p: Place) -> BindingIdentifier<'a> {
        BindingIdentifier::new(self.key(p), self.s(name), &self.b)
    }
    pub fn name(&self, name: &str, p: Place) -> IdentifierName<'a> {
        IdentifierName::new(self.key(p), self.s(name), &self.b)
    }
    /// Text printed as it is, as an expression.
    pub fn raw(&self, text: &str, p: Place) -> Expression<'a> {
        self.id(text, Place { raw: true, ..p })
    }
    /// Text printed as it is, as a type; `pieces`: the copies inside it, by offset in `text`.
    pub fn raw_type(&self, text: &str, p: Place, pieces: &[(u32, Copy)]) -> TSType<'a> {
        let span = self.key(Place { raw: true, ..p });
        let k = span.start / 3;
        self.pieces.borrow_mut().extend(pieces.iter().map(|&(o, c)| (k, o, c)));
        let name = IdentifierReference::new(span, self.s(text), &self.b);
        TSType::new_ts_type_reference(self.gen(), TSTypeName::IdentifierReference(self.boxed(name)), None, &self.b)
    }
    pub fn ann(&self, t: TSType<'a>) -> ArenaBox<'a, TSTypeAnnotation<'a>> {
        self.boxed(TSTypeAnnotation::new(self.gen(), t, &self.b))
    }
    /// `<text>` (the brackets the printer's), a type parameter list written as text.
    pub fn raw_tparams(&self, inner: &str, p: Place) -> ArenaBox<'a, TSTypeParameterDeclaration<'a>> {
        let name = BindingIdentifier::new(self.key(Place { raw: true, ..p }), self.s(inner), &self.b);
        let tp = TSTypeParameter::new(self.gen(), name, None, None, false, false, false, &self.b);
        self.boxed(TSTypeParameterDeclaration::new(self.gen(), self.vec([tp]), &self.b))
    }
    /// `<text>` as type arguments.
    pub fn raw_targs(&self, inner: &str, p: Place) -> ArenaBox<'a, TSTypeParameterInstantiation<'a>> {
        let t = self.raw_type(inner, p, &[]);
        self.boxed(TSTypeParameterInstantiation::new(self.gen(), self.vec([t]), &self.b))
    }
    pub fn targs(&self, ts: Vec<TSType<'a>>) -> ArenaBox<'a, TSTypeParameterInstantiation<'a>> {
        self.boxed(TSTypeParameterInstantiation::new(self.gen(), self.vec(ts), &self.b))
    }
    /// A type written by the projection: `typeof x`.
    pub fn type_of(&self, name: IdentifierReference<'a>) -> TSType<'a> {
        TSType::new_ts_type_query(self.gen(), TSTypeQueryExprName::IdentifierReference(self.boxed(name)), None, &self.b)
    }
    pub fn string(&self, value: &str, p: Place) -> StringLiteral<'a> {
        StringLiteral::new(self.key(p), self.s(value), None, &self.b)
    }
    pub fn null(&self) -> Expression<'a> {
        Expression::new_null_literal(self.gen(), &self.b)
    }
    pub fn bool_(&self, v: bool) -> Expression<'a> {
        Expression::new_boolean_literal(self.gen(), v, &self.b)
    }

    // ---- expressions ----
    /// `__.name`: the prelude's helper.
    pub fn helper(&self, name: &str) -> Expression<'a> {
        let span = self.gen();
        let o = self.id("__", Place::GEN);
        Expression::new_static_member_expression(span, o, self.name(name, Place::GEN), false, &self.b)
    }
    pub fn member(&self, span: Span, o: Expression<'a>, p: IdentifierName<'a>, optional: bool) -> Expression<'a> {
        Expression::new_static_member_expression(span, o, p, optional, &self.b)
    }
    pub fn call(&self, span: Span, f: Expression<'a>, targs: Option<ArenaBox<'a, TSTypeParameterInstantiation<'a>>>, args: Vec<Argument<'a>>) -> Expression<'a> {
        Expression::new_call_expression(span, f, targs, self.vec(args), false, &self.b)
    }
    /// A call of a helper: `__.name<targs>(args)`.
    pub fn call_helper(&self, name: &str, targs: Option<ArenaBox<'a, TSTypeParameterInstantiation<'a>>>, args: Vec<Expression<'a>>) -> Expression<'a> {
        let span = self.gen();
        let f = self.helper(name);
        let a = args.into_iter().map(Argument::from).collect();
        self.call(span, f, targs, a)
    }
    pub fn spread(&self, x: Expression<'a>) -> Argument<'a> {
        Argument::new_spread_element(self.gen(), x, &self.b)
    }
    pub fn params(&self, ps: Vec<FormalParameter<'a>>) -> ArenaBox<'a, FormalParameters<'a>> {
        self.boxed(FormalParameters::new(self.gen(), FormalParameterKind::ArrowFormalParameters, self.vec(ps), None, &self.b))
    }
    pub fn fn_params(&self, ps: Vec<FormalParameter<'a>>) -> ArenaBox<'a, FormalParameters<'a>> {
        self.boxed(FormalParameters::new(self.gen(), FormalParameterKind::FormalParameter, self.vec(ps), None, &self.b))
    }
    /// A parameter: its name, whether it may be left out, its type.
    pub fn param(&self, name: BindingIdentifier<'a>, optional: bool, ty: Option<TSType<'a>>) -> FormalParameter<'a> {
        let pat = BindingPattern::BindingIdentifier(self.boxed(name));
        FormalParameter::new(self.gen(), self.vec([]), pat, ty.map(|t| self.ann(t)), None, optional, None, false, false, &self.b)
    }
    pub fn body(&self, ss: Vec<Statement<'a>>) -> ArenaBox<'a, FunctionBody<'a>> {
        self.boxed(FunctionBody::new(self.gen(), self.vec([]), self.vec(ss), &self.b))
    }
    /// `(params) => x` (or `async`).
    pub fn arrow(&self, span: Span, is_async: bool, ps: Vec<FormalParameter<'a>>, x: Expression<'a>) -> Expression<'a> {
        Expression::new_arrow_function_expression(span, is_async, None, self.params(ps), None, ArrowFunctionBody::from(x), &self.b)
    }
    /// `(params) => { ss }` (or `async`).
    pub fn arrow_block(&self, span: Span, is_async: bool, ps: Vec<FormalParameter<'a>>, ret: Option<TSType<'a>>, ss: Vec<Statement<'a>>) -> Expression<'a> {
        let body = ArrowFunctionBody::FunctionBody(self.body(ss));
        Expression::new_arrow_function_expression(span, is_async, None, self.params(ps), ret.map(|t| self.ann(t)), body, &self.b)
    }
    pub fn array(&self, span: Span, xs: Vec<ArrayExpressionElement<'a>>) -> Expression<'a> {
        Expression::new_array_expression(span, self.vec(xs), &self.b)
    }
    pub fn object(&self, span: Span, ps: Vec<ObjectPropertyKind<'a>>) -> Expression<'a> {
        Expression::new_object_expression(span, self.vec(ps), &self.b)
    }
    /// `"key": v` (a string, so the printer never shortens it to `key`).
    pub fn prop(&self, key_text: &str, key: Place, v: Expression<'a>) -> ObjectPropertyKind<'a> {
        let k = PropertyKey::StringLiteral(self.boxed(self.string(key_text, key)));
        ObjectPropertyKind::ObjectProperty(self.boxed(ObjectProperty::new(self.gen(), PropertyKind::Init, k, v, false, false, false, &self.b)))
    }
    pub fn spread_prop(&self, x: Expression<'a>) -> ObjectPropertyKind<'a> {
        ObjectPropertyKind::SpreadProperty(self.boxed(SpreadElement::new(self.gen(), x, &self.b)))
    }
    pub fn await_(&self, span: Span, x: Expression<'a>) -> Expression<'a> {
        Expression::new_await_expression(span, x, &self.b)
    }
    pub fn as_(&self, span: Span, x: Expression<'a>, t: TSType<'a>) -> Expression<'a> {
        Expression::new_ts_as_expression(span, x, t, &self.b)
    }


    /// A statement printed as it is (`text`; the printer's `;` after it), with a copy inside it at an offset.
    pub fn raw_stmt(&self, text: &str, p: Place, piece: Option<(u32, Copy)>) -> Statement<'a> {
        let span = self.key(Place { raw: true, ..p });
        if let Some((o, c)) = piece {
            self.pieces.borrow_mut().push((span.start / 3, o, c));
        }
        let x = Expression::Identifier(self.boxed(IdentifierReference::new(span, self.s(text), &self.b)));
        Statement::new_expression_statement(self.gen(), x, &self.b)
    }
    /// `f(o)`, where `o` may be an optional chain (`a?.b`): the link joins its spine, which stays one chain (as oxc's parser
    /// reads `a?.b.c`); `optional`: the link itself is one (`?.`).
    pub fn chain(&self, o: Expression<'a>, f: impl FnOnce(Expression<'a>) -> Expression<'a>, optional: bool) -> Expression<'a> {
        let (inner, was) = match o {
            Expression::ChainExpression(c) => {
                let c = c.unbox();
                let x = match c.expression {
                    ChainElement::CallExpression(x) => Expression::CallExpression(x),
                    ChainElement::TSNonNullExpression(x) => Expression::TSNonNullExpression(x),
                    ChainElement::ComputedMemberExpression(x) => Expression::ComputedMemberExpression(x),
                    ChainElement::StaticMemberExpression(x) => Expression::StaticMemberExpression(x),
                    ChainElement::PrivateFieldExpression(x) => Expression::PrivateFieldExpression(x),
                };
                // the chain's range is the link's it held
                let (from, to) = (c.span.start / 3, x.span().start / 3);
                let mut ps = self.places.borrow_mut();
                if let Some(a) = ps.get(&from).and_then(|p| p.atom) {
                    let p = ps.entry(to).or_insert(Place::GEN);
                    if p.atom.is_none() {
                        p.atom = Some(a);
                    }
                }
                (x, true)
            }
            o => (o, false),
        };
        let x = f(inner);
        if !(was || optional) {
            return x;
        }
        let el = match x {
            Expression::CallExpression(x) => ChainElement::CallExpression(x),
            Expression::TSNonNullExpression(x) => ChainElement::TSNonNullExpression(x),
            Expression::ComputedMemberExpression(x) => ChainElement::ComputedMemberExpression(x),
            Expression::StaticMemberExpression(x) => ChainElement::StaticMemberExpression(x),
            Expression::PrivateFieldExpression(x) => ChainElement::PrivateFieldExpression(x),
            x => return x,
        };
        Expression::new_chain_expression(self.gen(), el, &self.b)
    }
    /// A template literal: its texts (as written between the backticks) and the expressions between them.
    pub fn template(&self, quasis: Vec<String>, xs: Vec<Expression<'a>>) -> Expression<'a> {
        let n = quasis.len();
        let qs = quasis.into_iter().enumerate().map(|(i, q)| {
            let raw = self.s(&q);
            TemplateElement::new(self.gen(), TemplateElementValue { raw: raw.into(), cooked: Some(raw.into()) }, i + 1 == n, &self.b)
        });
        let qs: Vec<_> = qs.collect();
        Expression::new_template_literal(self.gen(), self.vec(qs), self.vec(xs), &self.b)
    }
    /// `<>kids</>`
    pub fn fragment(&self, kids: Vec<JSXChild<'a>>) -> Expression<'a> {
        Expression::new_jsx_fragment(self.gen(), JSXOpeningFragment::new(self.gen(), &self.b), self.vec(kids), JSXClosingFragment::new(self.gen(), &self.b), &self.b)
    }
    /// `(params): T => x`
    pub fn arrow_ret(&self, span: Span, ps: Vec<FormalParameter<'a>>, ret: TSType<'a>, x: Expression<'a>) -> Expression<'a> {
        Expression::new_arrow_function_expression(span, false, None, self.params(ps), Some(self.ann(ret)), ArrowFunctionBody::from(x), &self.b)
    }

    // ---- statements ----
    pub fn expr_stmt(&self, span: Span, x: Expression<'a>) -> Statement<'a> {
        Statement::new_expression_statement(span, x, &self.b)
    }
    /// `const|let name: T = init;` (`declare`: no init).
    pub fn var(&self, span: Span, kind: VariableDeclarationKind, name: BindingIdentifier<'a>, ty: Option<TSType<'a>>, init: Option<Expression<'a>>, declare: bool) -> Statement<'a> {
        Statement::VariableDeclaration(self.boxed(self.var_decl(span, kind, name, ty, init, declare)))
    }
    pub fn var_decl(&self, span: Span, kind: VariableDeclarationKind, name: BindingIdentifier<'a>, ty: Option<TSType<'a>>, init: Option<Expression<'a>>, declare: bool) -> VariableDeclaration<'a> {
        let pat = BindingPattern::BindingIdentifier(self.boxed(name));
        let d = VariableDeclarator::new(self.gen(), pat, ty.map(|t| self.ann(t)), init, false, &self.b);
        VariableDeclaration::new(span, kind, self.vec([d]), declare, &self.b)
    }
    pub fn block(&self, ss: Vec<Statement<'a>>) -> Statement<'a> {
        Statement::new_block_statement(self.gen(), self.vec(ss), &self.b)
    }
    pub fn block_box(&self, ss: Vec<Statement<'a>>) -> ArenaBox<'a, BlockStatement<'a>> {
        self.boxed(BlockStatement::new(self.gen(), self.vec(ss), &self.b))
    }
    pub fn ret(&self, span: Span, x: Option<Expression<'a>>) -> Statement<'a> {
        Statement::new_return_statement(span, x, &self.b)
    }
    /// A function declaration.
    #[allow(clippy::too_many_arguments)]
    pub fn function(&self, span: Span, is_async: bool, name: BindingIdentifier<'a>, tparams: Option<ArenaBox<'a, TSTypeParameterDeclaration<'a>>>, ps: Vec<FormalParameter<'a>>, ret: Option<TSType<'a>>, ss: Vec<Statement<'a>>) -> Function<'a> {
        Function::new(span, FunctionType::FunctionDeclaration, Some(name), false, is_async, false, tparams, None::<ArenaBox<'a, TSThisParameter<'a>>>, self.fn_params(ps), ret.map(|t| self.ann(t)), Some(self.body(ss)), &self.b)
    }
    /// `export` before a declaration, when `export`.
    pub fn exported(&self, export: bool, span: Span, d: Declaration<'a>) -> Statement<'a> {
        if export {
            Statement::ExportDeclaration(self.boxed(ExportDeclaration::new(span, d, &self.b)))
        } else {
            Statement::from(d)
        }
    }
    /// `type name = t;`
    pub fn type_alias(&self, span: Span, name: BindingIdentifier<'a>, t: TSType<'a>) -> Declaration<'a> {
        Declaration::new_ts_type_alias_declaration(span, name, None, t, false, &self.b)
    }

    // ---- printing ----
    /// The program of `body`, printed, with its mappings and ranges.
    pub fn print(&self, body: Vec<Statement<'a>>) -> Printed {
        let n = self.next.get();
        let source_text = self.s(&" ".repeat(3 * n as usize + 3));
        let program = Program::new(Span::new(0, 3 * n + 2), SourceType::tsx(), source_text, self.vec([]), None, self.vec([]), self.vec(body), &self.b);
        let options = oxc_codegen::CodegenOptions {
            indent_char: oxc_codegen::IndentChar::Space,
            indent_width: 2,
            comments: oxc_codegen::CommentOptions::disabled(),
            source_map_path: Some("rx".into()),
            ..Default::default()
        };
        let printed = oxc_codegen::Codegen::new().with_options(options).build(&program);
        let code = printed.code;
        let places = self.places.borrow();
        let mut keys: Vec<u32> = places.keys().copied().collect();
        keys.sort_unstable();
        // where each node's text starts, from the printer's map
        let mut starts: FxHashMap<u32, u32> = FxHashMap::default();
        if let Some(map) = &printed.map {
            let mut at = Cursor::new(&code);
            for t in map.get_tokens() {
                let col = t.get_src_col();
                if t.get_src_line() != 0 || col % 3 != 0 {
                    continue;
                }
                let Some(g) = at.seek(t.get_dst_line(), t.get_dst_col()) else { continue };
                let k = col / 3;
                if places.contains_key(&k) {
                    starts.entry(k).or_insert(g);
                }
            }
        }
        // each node's printed extent, from a parse of the print walked beside the tree built
        let (ext, wrap, drift) = extents(&program, &code, &places);
        let mut out = Printed { code: String::new(), mappings: vec![], of: vec![], ranges: vec![], drift, starts_off: 0, generated: vec![] };
        let start_of = |k: u32| -> Option<u32> { starts.get(&k).copied().or_else(|| ext.get(&k).map(|e| e.start)) };
        for &k in &keys {
            let p = &places[&k];
            if let Some(c) = p.copy {
                if let Some(s) = start_of(k) {
                    out.mappings.push(Mapping { gen: s.saturating_sub(c.lead), src: c.src, len: c.len });
                    out.of.push(c.of);
                }
            }
            if let (Some(e), Some(s)) = (ext.get(&k), starts.get(&k)) {
                // the printer's map and the parse agree on where a node starts (a parenthesis aside)
                if e.start != *s {
                    out.starts_off += 1;
                }
            }
            if let (true, Some(e)) = (p.design, ext.get(&k)) {
                out.generated.push((e.start, e.end - e.start));
            }
            if let Some(a) = p.atom {
                let e = ext.get(&k).copied().or_else(|| start_of(k).map(|s| Span::new(s, s)));
                if let Some(e) = e.filter(|e| e.end > e.start) {
                    out.ranges.push(Range { gen: e.start, glen: e.end - e.start, src: a.start, len: a.end - a.start });
                    if let Some(w) = wrap.get(&k) {
                        out.ranges.push(Range { gen: w.start, glen: w.end - w.start, src: a.start, len: a.end - a.start });
                    }
                }
            }
        }
        for &(k, a) in self.atoms.borrow().iter() {
            if let Some(e) = ext.get(&k).filter(|e| e.end > e.start) {
                out.ranges.push(Range { gen: e.start, glen: e.end - e.start, src: a.start, len: a.end - a.start });
                if let Some(w) = wrap.get(&k) {
                    out.ranges.push(Range { gen: w.start, glen: w.end - w.start, src: a.start, len: a.end - a.start });
                }
            }
        }
        for &(k, o, c) in self.pieces.borrow().iter() {
            if let Some(s) = start_of(k) {
                out.mappings.push(Mapping { gen: s + o, src: c.src, len: c.len });
                out.of.push(c.of);
            }
        }
        // innermost first: of two ranges one of which holds the other, the shorter
        out.ranges.sort_by_key(|r| (r.glen, r.gen));
        out.code = code;
        out
    }
}

/// A printed projection.
pub struct Printed {
    pub code: String,
    pub mappings: Vec<Mapping>,
    pub of: Vec<Of>,
    pub ranges: Vec<Range>,
    /// nodes of the tree built whose twin the parse of the print did not have (0, when the printer keeps its promise)
    pub drift: usize,
    /// nodes whose start the printer's map and the parse disagree on
    pub starts_off: usize,
    /// `(start, length)` of the helper text written by design with no place in the `.rx` (`Place::design`)
    pub generated: Vec<(u32, u32)>,
}

/// The nodes of a program in the visitor's order: their type and span, `raw` ones whole.
struct Walk<'p> {
    out: Vec<(AstType, Span, bool)>,
    raw: Option<&'p dyn Fn(Span) -> bool>,
    skip: usize,
}
impl<'a> Visit<'a> for Walk<'_> {
    fn enter_node(&mut self, kind: AstKind<'a>) {
        if self.skip > 0 {
            self.skip += 1;
            return;
        }
        let span = kind.span();
        let raw = self.raw.is_some_and(|r| r(span));
        self.out.push((kind.ty(), span, raw));
        if raw {
            self.skip = 1;
        }
    }
    fn leave_node(&mut self, _kind: AstKind<'a>) {
        if self.skip > 0 {
            self.skip -= 1;
        }
    }
}

/// For each node built (by key): its printed extent, and the parentheses the printer put around it; and how many nodes
/// the two walks did not agree on.
type Spans = FxHashMap<u32, Span>;
fn extents<'a>(built: &Program<'a>, code: &str, places: &FxHashMap<u32, Place>) -> (Spans, Spans, usize) {
    let mut ext = Spans::default();
    let mut wrap = Spans::default();
    // (an arena of its own, dropped with the parse once its positions are read)
    let alloc = Allocator::default();
    let parsed = oxc_parser::Parser::new(&alloc, code, SourceType::tsx()).with_options(oxc_parser::ParseOptions { preserve_parens: true, ..Default::default() }).parse();
    // (a print the parser recovers from is walked: TypeScript reads it so too, `await` in a function that is not async)
    if parsed.panicked || !parsed.diagnostics.is_empty() && std::env::var_os("RX_DEBUG_PROJ").is_some() {
        if std::env::var_os("RX_DEBUG_PROJ").is_some() {
            for d in &parsed.diagnostics {
                let at = d.labels.first().map(|l| l.offset() as usize).unwrap_or(0);
                eprintln!("DRIFT parse: {d} at {at}: {:?}", code.get(at.saturating_sub(40)..(at + 40).min(code.len())));
            }
        }
        if parsed.panicked {
            return (ext, wrap, places.len());
        }
    }
    // a raw node: a type reference or a type parameter whose name is raw, or a raw identifier
    let raw_keys: std::collections::HashMap<u32, u32> = {
        let mut w = RawNames { places, keys: Default::default() };
        w.visit_program(built);
        w.keys
    };
    let is_raw = |s: Span| raw_keys.contains_key(&s.start);
    let mut b = Walk { out: vec![], raw: Some(&is_raw), skip: 0 };
    b.visit_program(built);
    let mut z = Zip { bs: &b.out, i: 0, paren: None, raw_in: None, drift: false, places, raw_keys: &raw_keys, ext: &mut ext, wrap: &mut wrap, code };
    z.visit_program(&parsed.program);
    let drift = if z.drift || z.i < b.out.len() { b.out.len() - z.i } else { 0 };
    (ext, wrap, drift)
}

/// The parse of the print, walked node for node beside the tree built (`bs`, in the same visitor's order): each built node's
/// twin gives its extent, a parenthesis the printer added gives the range around the node after it, a raw node's twin is
/// taken whole, and the printer's `;` after a statement written as text (an interface, a class) is no node of the tree.
struct Zip<'z> {
    bs: &'z [(AstType, Span, bool)],
    i: usize,
    paren: Option<Span>,
    /// the twin of a raw node, whose nodes are skipped
    raw_in: Option<Span>,
    drift: bool,
    places: &'z FxHashMap<u32, Place>,
    raw_keys: &'z std::collections::HashMap<u32, u32>,
    ext: &'z mut Spans,
    wrap: &'z mut Spans,
    code: &'z str,
}
impl<'a> Visit<'a> for Zip<'_> {
    fn enter_node(&mut self, kind: AstKind<'a>) {
        if self.drift {
            return;
        }
        let (ty, span) = (kind.ty(), kind.span());
        if let Some(r) = self.raw_in {
            if span.start >= r.start && span.end <= r.end {
                return;
            }
            self.raw_in = None;
        }
        let Some(&(bty, key, raw)) = self.bs.get(self.i) else {
            self.drift = true;
            return;
        };
        if ty == AstType::EmptyStatement && bty != AstType::EmptyStatement {
            return;
        }
        if !raw && matches!(ty, AstType::ParenthesizedExpression | AstType::TSParenthesizedType) {
            self.paren.get_or_insert(span);
            return;
        }
        if !raw && ty != bty {
            if std::env::var_os("RX_DEBUG_PROJ").is_some() {
                eprintln!("DRIFT at built #{} {:?} vs parsed {:?} at {:?}: {:?}", self.i, bty, ty, span, self.code.get(span.start as usize..(span.end as usize).min(span.start as usize + 60)));
            }
            self.drift = true;
            return;
        }
        let k = key.start / 3;
        if key.start % 3 == 0 && (key.end == key.start + 2 || key.end == key.start) {
            if self.places.contains_key(&k) {
                self.ext.insert(k, span);
                if let Some(p) = self.paren {
                    self.wrap.insert(k, p);
                }
            }
            // the raw name inside a raw type: the type's extent
            if let Some(&inner) = self.raw_keys.get(&key.start) {
                self.ext.insert(inner / 3, span);
            }
        }
        self.paren = None;
        self.i += 1;
        if raw {
            self.raw_in = Some(span);
        }
    }
}

/// The nodes whose text is raw, by span start, each with the key of the raw name in it: a raw identifier (itself), and
/// the type reference or type parameter list around a raw name (its twin in the parse is the type the text is).
struct RawNames<'r> {
    places: &'r FxHashMap<u32, Place>,
    keys: std::collections::HashMap<u32, u32>,
}
impl RawNames<'_> {
    fn is(&self, s: Span) -> bool {
        s.start % 3 == 0 && self.places.get(&(s.start / 3)).is_some_and(|p| p.raw)
    }
}
impl<'a> Visit<'a> for RawNames<'_> {
    fn visit_ts_type_reference(&mut self, it: &TSTypeReference<'a>) {
        if let TSTypeName::IdentifierReference(id) = &it.type_name {
            if self.is(id.span) {
                self.keys.insert(it.span.start, id.span.start);
                return;
            }
        }
        oxc_ast_visit::walk::walk_ts_type_reference(self, it);
    }
    fn visit_ts_type_parameter_declaration(&mut self, it: &TSTypeParameterDeclaration<'a>) {
        if let Some(p) = it.params.iter().find(|p| self.is(p.name.span)) {
            self.keys.insert(it.span.start, p.name.span.start);
            return;
        }
        oxc_ast_visit::walk::walk_ts_type_parameter_declaration(self, it);
    }
    fn visit_expression_statement(&mut self, it: &ExpressionStatement<'a>) {
        if let Expression::Identifier(id) = &it.expression {
            if self.is(id.span) {
                self.keys.insert(it.span.start, id.span.start);
                return;
            }
        }
        oxc_ast_visit::walk::walk_expression_statement(self, it);
    }
    fn visit_identifier_reference(&mut self, it: &IdentifierReference<'a>) {
        if self.is(it.span) {
            self.keys.insert(it.span.start, it.span.start);
        }
    }
    fn visit_identifier_name(&mut self, it: &IdentifierName<'a>) {
        if self.is(it.span) {
            self.keys.insert(it.span.start, it.span.start);
        }
    }
}

/// The byte offsets of 0-based (line, UTF-16 column) positions met in increasing order, as the printer emits them: one
/// pass over the text (rsvelte's `print.rs` `Cursor`).
struct Cursor<'t> {
    text: &'t str,
    byte: usize,
    line: u32,
    column: u32,
}
impl<'t> Cursor<'t> {
    fn new(text: &'t str) -> Self {
        Cursor { text, byte: 0, line: 0, column: 0 }
    }
    fn seek(&mut self, line: u32, column: u32) -> Option<u32> {
        let bytes = self.text.as_bytes();
        // the printer's line breaks: `\n`, `\r`, `\r\n`, LS and PS
        while self.line < line {
            let rest = &bytes[self.byte..];
            let i = rest.iter().position(|&b| b == b'\n' || b == b'\r' || b == 0xE2)?;
            let at = self.byte + i;
            match bytes[at] {
                b'\r' if bytes.get(at + 1) == Some(&b'\n') => self.byte = at + 2,
                b'\n' | b'\r' => self.byte = at + 1,
                _ if bytes.get(at + 1) == Some(&0x80) && matches!(bytes.get(at + 2), Some(0xA8 | 0xA9)) => self.byte = at + 3,
                _ => {
                    self.byte = at + 1;
                    continue;
                }
            }
            self.line += 1;
            self.column = 0;
        }
        if self.line > line || self.column > column {
            return None;
        }
        while self.column < column {
            let c = self.text[self.byte..].chars().next()?;
            self.byte += c.len_utf8();
            self.column += c.len_utf16() as u32;
        }
        Some(self.byte as u32)
    }
}

/// A name the parse reads back as the same node: one word, not starting with a digit (anything else is printed raw).
fn is_word(s: &str) -> bool {
    !s.is_empty() && s.chars().all(|c| c.is_alphanumeric() || c == '_' || c == '$') && !s.starts_with(|c: char| c.is_ascii_digit())
}
