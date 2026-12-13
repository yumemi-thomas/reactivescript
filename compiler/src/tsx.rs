//! TY-1, CP-8c: the TSX projection as a tree of its own, and the printer that writes it and records, as it writes, what each
//! printed piece is of the `.rx` (spec/archive/projection-printer-2026-11-29.md says why this way and not another; it
//! replaced an `oxc_ast` tree printed by oxc's codegen and parsed back, spec/archive/projection-tree-2026-11-29.md).
//!
//! **Keys.** Every node the projection builds that may be something of the `.rx` has a key, `k`, the order it was built in;
//! `Place` says what it is: text that is the same on both sides (a name, a literal, a written type: `copy`, a CP-8c
//! mapping), text written for a node of the `.rx` (`atom`, a range), or helper text written on purpose with no place
//! (`design`). Most nodes are the projection's own and keep nothing but their key (`slot_of[k]` is `NONE`).
//!
//! **The printer records as it writes** (rsvelte's `Emitter`): a placed node's printed extent is where its first token
//! starts and its last ends, and the parentheses it is printed in, when the printer adds them, are a second range from the
//! parenthesis (TypeScript reports an error on `(a + b)` there). Its layout is the one oxc's codegen gave this tree (two
//! spaces, the same parentheses, `<T,>` in TSX, an object of two fields a field a line), so the projection's text did not
//! move when the printer did; nothing is read back from the text.
//!
//! **Raw text.** A written type, a type parameter list, a literal as the projection writes it, are text in the `.rx` tree
//! (07 §2) and are printed as they are: a name whose text is the text (`raw`, `raw_type`).

use crate::ast::Span as RxSpan;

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
    /// helper text the projection writes on purpose with no place in the `.rx` (the prelude's imports, the entry's mount, a
    /// slot bound again after an `await`): listed as such (`Printed::generated`), so a check of the names in a projection
    /// tells it from a name left unmapped
    pub design: bool,
}
impl Place {
    pub const GEN: Place = Place { copy: None, atom: None, design: false };
    pub const DESIGN: Place = Place { copy: None, atom: None, design: true };
    pub fn atom(sp: RxSpan) -> Place {
        Place { atom: (!sp.is_none()).then_some(sp), ..Place::GEN }
    }
    /// `text` at `src` in the `.rx`, of node `of` (nothing when `src` is not known).
    pub fn copy(text: &str, src: Option<usize>, of: Of) -> Place {
        Place { copy: src.map(|s| Copy { lead: 0, src: s as u32, len: text.len() as u32, of }), ..Place::GEN }
    }
    /// Nothing of the `.rx`: a helper (kept for no node).
    fn is_gen(&self) -> bool {
        self.copy.is_none() && self.atom.is_none() && !self.design
    }
    pub fn with_atom(mut self, sp: RxSpan) -> Place {
        if !sp.is_none() {
            self.atom = Some(sp);
        }
        self
    }
}

/// A node's key: the order it was built in.
pub type K = u32;
const NONE: u32 = u32::MAX;

// ---- the tree ----

/// A name, a raw text, a string literal's value: a leaf with a key.
pub struct Name {
    pub k: K,
    pub text: Box<str>,
}

/// A type the projection writes: a written type as text (`T`), or `typeof x`.
pub enum Ty {
    Raw(Name),
    Query(Name),
}
pub struct Param {
    pub name: Name,
    pub optional: bool,
    pub ty: Option<Ty>,
}
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Un {
    Not,
    Neg,
    Plus,
    Typeof,
    BitNot,
    Void,
    Delete,
}
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Op {
    And,
    Or,
    Coalesce,
    Bin(&'static str),
}
pub enum Ex {
    /// a name read, or raw text (a literal, a name that is not one word)
    Id(Name),
    Null(K),
    Bool(K, bool),
    Member(K, Box<Ex>, Name, bool),
    Computed(K, Box<Ex>, Box<Ex>, bool),
    Call(K, Box<Ex>, Option<Vec<Ty>>, Vec<Arg>),
    /// `new f(args)`: 10 SV-7a's `new Date(…)`
    New(K, Box<Ex>, Vec<Arg>),
    /// `l = r`: 02 W-1c's local written again
    Assign(K, Box<Ex>, Box<Ex>),
    Arrow(K, Box<Arrow>),
    Array(K, Vec<Arg>),
    Object(K, Vec<Prop>),
    Unary(K, Un, Box<Ex>),
    Bin(K, Op, Box<Ex>, Box<Ex>),
    Cond(K, Box<Ex>, Box<Ex>, Box<Ex>),
    Seq(K, Vec<Ex>),
    Await(K, Box<Ex>),
    As(K, Box<Ex>, Ty),
    NonNull(K, Box<Ex>),
    /// an optional chain: its links one chain (as a parser reads `a?.b.c`)
    Chain(K, Box<Ex>),
    Tpl(K, Vec<Box<str>>, Vec<Ex>),
    El(Box<El>),
    Frag(K, Vec<Child>),
}
pub enum Arg {
    Ex(Ex),
    Spread(K, Ex),
}
pub enum Prop {
    /// `"key": v` (a string, so it is never shortened to `key`)
    Kv(Name, Ex),
    Spread(Ex),
}
pub struct Arrow {
    pub is_async: bool,
    pub params: Vec<Param>,
    pub ret: Option<Ty>,
    pub body: Body,
}
pub enum Body {
    Ex(Ex),
    Block(Vec<St>),
}
pub struct El {
    pub k: K,
    pub tag: Tag,
    pub attrs: Vec<Attr>,
    /// the children and the closing tag (none: `<tag />`)
    pub kids: Option<(Vec<Child>, Tag)>,
}
pub enum Tag {
    /// lowercase or hyphenated: an intrinsic element's name
    Ident(Name),
    Ref(Name),
    /// `Kit.Part.Sub`
    Member(Name, Vec<Name>),
}
pub enum AttrName {
    Id(Name),
    Ns(Name, Name),
}
pub enum Attr {
    Attr(AttrName, Option<Ex>),
    Spread(Ex),
}
pub enum Child {
    Text(K, Box<str>),
    /// `{x}`
    Ex(K, Ex),
    El(Box<El>),
    Frag(K, Vec<Child>),
}
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum VarKind {
    Const,
    Let,
}
pub struct VarDecl {
    pub k: K,
    pub kind: VarKind,
    pub declare: bool,
    pub name: Name,
    pub ty: Option<Ty>,
    pub init: Option<Ex>,
}
pub struct Func {
    pub k: K,
    pub is_async: bool,
    pub name: Name,
    /// `<T,>`: a type parameter list written as text, between the printer's brackets
    pub tparams: Option<Name>,
    pub params: Vec<Param>,
    pub ret: Option<Ty>,
    pub body: Vec<St>,
}
pub enum Decl {
    Var(VarDecl),
    Fn(Box<Func>),
    Type(K, Name, Ty),
}
pub enum Spec {
    Default(Name),
    Ns(Name),
    /// the imported name and the local one
    Named(Name, Name),
}
pub enum St {
    Expr(K, Ex),
    Decl(Decl),
    Ret(K, Option<Ex>),
    Throw(K, Ex),
    If(Ex, Vec<St>, Vec<St>),
    ForOf(Name, Ex, Vec<St>),
    /// `try`, its `catch (name)`, its `finally`
    Try(Vec<St>, Option<(Name, Vec<St>)>, Option<Vec<St>>),
    Block(Vec<St>),
    Import(K, bool, Vec<Spec>, Name),
    /// `export { local as exported } from "…"`
    ExportFrom(Vec<(Name, Name)>, Name),
    ExportDefault(Ex),
    Export(K, Decl),
    /// a statement written as text, the printer's `;` after it
    Raw(Name),
}

impl Ex {
    pub fn key(&self) -> K {
        match self {
            Ex::Id(n) => n.k,
            Ex::El(e) => e.k,
            Ex::Null(k)
            | Ex::Bool(k, _)
            | Ex::Member(k, ..)
            | Ex::Computed(k, ..)
            | Ex::Call(k, ..)
            | Ex::New(k, ..)
            | Ex::Assign(k, ..)
            | Ex::Arrow(k, _)
            | Ex::Array(k, _)
            | Ex::Object(k, _)
            | Ex::Unary(k, ..)
            | Ex::Bin(k, ..)
            | Ex::Cond(k, ..)
            | Ex::Seq(k, _)
            | Ex::Await(k, _)
            | Ex::As(k, ..)
            | Ex::NonNull(k, _)
            | Ex::Chain(k, _)
            | Ex::Tpl(k, ..)
            | Ex::Frag(k, _) => *k,
        }
    }
}
impl Child {
    pub fn key(&self) -> K {
        match self {
            Child::Text(k, _) | Child::Ex(k, _) | Child::Frag(k, _) => *k,
            Child::El(e) => e.k,
        }
    }
}

/// A placed node: what it is of the `.rx`, and (once printed) its extent and the parentheses the printer put around it.
struct Slot {
    place: Place,
    start: u32,
    end: u32,
    wrap: Option<(u32, u32)>,
    printed: bool,
}

/// The builder: the keys handed out so far, and the places of those that are something of the `.rx` (most nodes are
/// helpers, and keep nothing but their key).
#[derive(Default)]
pub struct Tsx {
    slot_of: std::cell::RefCell<Vec<u32>>,
    slots: std::cell::RefCell<Vec<Slot>>,
    /// copies inside one raw node's text (a props type written in pieces): `(key, offset in its text, copy)`
    pieces: std::cell::RefCell<Vec<(K, u32, Copy)>>,
    /// a node's ranges after its first (`latest x` is `x`'s node, written for both)
    atoms: std::cell::RefCell<Vec<(K, RxSpan)>>,
}

impl Tsx {
    pub fn new() -> Self {
        Self::default()
    }
    /// A key of its own for a node that is `p`.
    pub fn key(&self, p: Place) -> K {
        let mut so = self.slot_of.borrow_mut();
        let k = so.len() as K;
        if p.is_gen() {
            so.push(NONE);
        } else {
            let mut ss = self.slots.borrow_mut();
            so.push(ss.len() as u32);
            ss.push(Slot { place: p, start: 0, end: 0, wrap: None, printed: false });
        }
        k
    }
    /// The projection's own node (a range or a mark added to one later, `set_atom`, `set_design`, gives it a place).
    pub fn gen(&self) -> K {
        self.key(Place::GEN)
    }
    /// The place of node `k`, made when it has none.
    fn place_mut<R>(&self, k: K, f: impl FnOnce(&mut Place) -> R) -> R {
        let mut so = self.slot_of.borrow_mut();
        let mut ss = self.slots.borrow_mut();
        let i = so[k as usize];
        let i = if i == NONE {
            so[k as usize] = ss.len() as u32;
            ss.push(Slot { place: Place::GEN, start: 0, end: 0, wrap: None, printed: false });
            ss.len() - 1
        } else {
            i as usize
        };
        f(&mut ss[i].place)
    }
    fn atom_of(&self, k: K) -> Option<RxSpan> {
        let i = self.slot_of.borrow()[k as usize];
        (i != NONE).then(|| self.slots.borrow()[i as usize].place.atom).flatten()
    }
    /// Adds a range onto `sp` to a node already built (what an expression is written as; a node written for two, both).
    pub fn set_atom(&self, node: K, sp: RxSpan) {
        if sp.is_none() {
            return;
        }
        self.place_mut(node, |p| match p.atom {
            None => p.atom = Some(sp),
            Some(a) if a != sp => self.atoms.borrow_mut().push((node, sp)),
            Some(_) => {}
        });
    }
    /// Marks a node already built as written by design with no place in the `.rx` (`Place::design`).
    pub fn set_design(&self, node: K) {
        self.place_mut(node, |p| p.design = true);
    }

    // ---- leaves ----
    pub fn name(&self, text: &str, p: Place) -> Name {
        Name { k: self.key(p), text: text.into() }
    }
    /// A name read (`x`), `p` what it is of the `.rx`.
    pub fn id(&self, name: &str, p: Place) -> Ex {
        Ex::Id(self.name(name, p))
    }
    pub fn id_ref(&self, name: &str, p: Place) -> Name {
        self.name(name, p)
    }
    pub fn bind(&self, name: &str, p: Place) -> Name {
        self.name(name, p)
    }
    /// Text printed as it is, as an expression.
    pub fn raw(&self, text: &str, p: Place) -> Ex {
        self.id(text, p)
    }
    /// Text printed as it is, as a type; `pieces`: the copies inside it, by offset in `text`.
    pub fn raw_type(&self, text: &str, p: Place, pieces: &[(u32, Copy)]) -> Ty {
        let n = self.name(text, p);
        if !pieces.is_empty() {
            // (placed: the copies inside it are read from where it is printed)
            self.place_mut(n.k, |_| {});
            self.pieces.borrow_mut().extend(pieces.iter().map(|&(o, c)| (n.k, o, c)));
        }
        Ty::Raw(n)
    }
    /// `<text,>` (the brackets the printer's), a type parameter list written as text.
    pub fn raw_tparams(&self, inner: &str, p: Place) -> Name {
        self.name(inner, p)
    }
    /// `<text>` as type arguments.
    pub fn raw_targs(&self, inner: &str, p: Place) -> Vec<Ty> {
        vec![self.raw_type(inner, p, &[])]
    }
    pub fn targs(&self, ts: Vec<Ty>) -> Vec<Ty> {
        ts
    }
    /// A type written by the projection: `typeof x`.
    pub fn type_of(&self, name: Name) -> Ty {
        Ty::Query(name)
    }
    pub fn string(&self, value: &str, p: Place) -> Name {
        self.name(value, p)
    }
    pub fn null(&self) -> Ex {
        Ex::Null(self.gen())
    }
    pub fn bool_(&self, v: bool) -> Ex {
        Ex::Bool(self.gen(), v)
    }

    // ---- expressions ----
    /// `__.name`: the prelude's helper.
    pub fn helper(&self, name: &str) -> Ex {
        let k = self.gen();
        let o = self.id("__", Place::GEN);
        Ex::Member(k, Box::new(o), self.name(name, Place::GEN), false)
    }
    pub fn member(&self, k: K, o: Ex, p: Name, optional: bool) -> Ex {
        Ex::Member(k, Box::new(o), p, optional)
    }
    pub fn computed(&self, k: K, o: Ex, i: Ex, optional: bool) -> Ex {
        Ex::Computed(k, Box::new(o), Box::new(i), optional)
    }
    pub fn call(&self, k: K, f: Ex, targs: Option<Vec<Ty>>, args: Vec<Arg>) -> Ex {
        Ex::Call(k, Box::new(f), targs, args)
    }
    /// `l = r` (02 W-1c).
    pub fn assign(&self, k: K, l: Ex, r: Ex) -> Ex {
        Ex::Assign(k, Box::new(l), Box::new(r))
    }
    /// `new f(args)` (10 SV-7a).
    pub fn new_(&self, k: K, f: Ex, args: Vec<Arg>) -> Ex {
        Ex::New(k, Box::new(f), args)
    }
    /// A call of a helper: `__.name<targs>(args)`.
    pub fn call_helper(&self, name: &str, targs: Option<Vec<Ty>>, args: Vec<Ex>) -> Ex {
        let k = self.gen();
        let f = self.helper(name);
        self.call(k, f, targs, args.into_iter().map(Arg::Ex).collect())
    }
    pub fn spread(&self, k: K, x: Ex) -> Arg {
        Arg::Spread(k, x)
    }
    /// A parameter: its name, whether it may be left out, its type.
    pub fn param(&self, name: Name, optional: bool, ty: Option<Ty>) -> Param {
        Param { name, optional, ty }
    }
    /// `(params) => x` (or `async`).
    pub fn arrow(&self, k: K, is_async: bool, ps: Vec<Param>, x: Ex) -> Ex {
        Ex::Arrow(k, Box::new(Arrow { is_async, params: ps, ret: None, body: Body::Ex(x) }))
    }
    /// `(params) => { ss }` (or `async`).
    pub fn arrow_block(&self, k: K, is_async: bool, ps: Vec<Param>, ret: Option<Ty>, ss: Vec<St>) -> Ex {
        Ex::Arrow(k, Box::new(Arrow { is_async, params: ps, ret, body: Body::Block(ss) }))
    }
    /// `(params): T => x`
    pub fn arrow_ret(&self, k: K, ps: Vec<Param>, ret: Ty, x: Ex) -> Ex {
        Ex::Arrow(k, Box::new(Arrow { is_async: false, params: ps, ret: Some(ret), body: Body::Ex(x) }))
    }
    pub fn array(&self, k: K, xs: Vec<Arg>) -> Ex {
        Ex::Array(k, xs)
    }
    pub fn object(&self, k: K, ps: Vec<Prop>) -> Ex {
        Ex::Object(k, ps)
    }
    /// `"key": v` (a string, so the printer never shortens it to `key`).
    pub fn prop(&self, key_text: &str, key: Place, v: Ex) -> Prop {
        Prop::Kv(self.string(key_text, key), v)
    }
    pub fn spread_prop(&self, x: Ex) -> Prop {
        Prop::Spread(x)
    }
    pub fn unary(&self, k: K, op: Un, x: Ex) -> Ex {
        Ex::Unary(k, op, Box::new(x))
    }
    pub fn bin(&self, k: K, op: Op, l: Ex, r: Ex) -> Ex {
        Ex::Bin(k, op, Box::new(l), Box::new(r))
    }
    pub fn cond(&self, k: K, c: Ex, a: Ex, b: Ex) -> Ex {
        Ex::Cond(k, Box::new(c), Box::new(a), Box::new(b))
    }
    pub fn seq(&self, k: K, xs: Vec<Ex>) -> Ex {
        Ex::Seq(k, xs)
    }
    pub fn await_(&self, k: K, x: Ex) -> Ex {
        Ex::Await(k, Box::new(x))
    }
    pub fn as_(&self, k: K, x: Ex, t: Ty) -> Ex {
        Ex::As(k, Box::new(x), t)
    }
    pub fn non_null(&self, k: K, x: Ex) -> Ex {
        Ex::NonNull(k, Box::new(x))
    }
    /// A statement printed as it is (`text`; the printer's `;` after it), with a copy inside it at an offset.
    pub fn raw_stmt(&self, text: &str, p: Place, piece: Option<(u32, Copy)>) -> St {
        let n = self.name(text, p);
        if let Some((o, c)) = piece {
            self.place_mut(n.k, |_| {});
            self.pieces.borrow_mut().push((n.k, o, c));
        }
        St::Raw(n)
    }
    /// `f(o)`, where `o` may be an optional chain (`a?.b`): the link joins its spine, which stays one chain (as a parser
    /// reads `a?.b.c`); `optional`: the link itself is one (`?.`).
    pub fn chain(&self, o: Ex, f: impl FnOnce(Ex) -> Ex, optional: bool) -> Ex {
        let (inner, was) = match o {
            Ex::Chain(ck, x) => {
                // the chain's range is the link's it held
                if let Some(a) = self.atom_of(ck) {
                    self.place_mut(x.key(), |p| {
                        if p.atom.is_none() {
                            p.atom = Some(a);
                        }
                    });
                }
                (*x, true)
            }
            o => (o, false),
        };
        let x = f(inner);
        if !(was || optional) {
            return x;
        }
        match x {
            Ex::Call(..) | Ex::NonNull(..) | Ex::Computed(..) | Ex::Member(..) => Ex::Chain(self.gen(), Box::new(x)),
            x => x,
        }
    }
    /// A template literal: its texts (as written between the backticks) and the expressions between them.
    pub fn template(&self, quasis: Vec<String>, xs: Vec<Ex>) -> Ex {
        Ex::Tpl(self.gen(), quasis.into_iter().map(String::into_boxed_str).collect(), xs)
    }
    /// `<>kids</>`
    pub fn fragment(&self, kids: Vec<Child>) -> Ex {
        Ex::Frag(self.gen(), kids)
    }

    // ---- statements ----
    pub fn expr_stmt(&self, k: K, x: Ex) -> St {
        St::Expr(k, x)
    }
    /// `const|let name: T = init;` (`declare`: no init).
    pub fn var(&self, k: K, kind: VarKind, name: Name, ty: Option<Ty>, init: Option<Ex>, declare: bool) -> St {
        St::Decl(Decl::Var(self.var_decl(k, kind, name, ty, init, declare)))
    }
    pub fn var_decl(&self, k: K, kind: VarKind, name: Name, ty: Option<Ty>, init: Option<Ex>, declare: bool) -> VarDecl {
        VarDecl { k, kind, declare, name, ty, init }
    }
    pub fn block(&self, ss: Vec<St>) -> St {
        St::Block(ss)
    }
    pub fn ret(&self, k: K, x: Option<Ex>) -> St {
        St::Ret(k, x)
    }
    /// A function declaration.
    #[allow(clippy::too_many_arguments)]
    pub fn function(&self, k: K, is_async: bool, name: Name, tparams: Option<Name>, ps: Vec<Param>, ret: Option<Ty>, ss: Vec<St>) -> Func {
        Func { k, is_async, name, tparams, params: ps, ret, body: ss }
    }
    /// `export` before a declaration, when `export`.
    pub fn exported(&self, export: bool, k: K, d: Decl) -> St {
        if export {
            St::Export(k, d)
        } else {
            St::Decl(d)
        }
    }
    /// `type name = t;`
    pub fn type_alias(&self, k: K, name: Name, t: Ty) -> Decl {
        Decl::Type(k, name, t)
    }

    // ---- printing ----
    /// The program of `body`, printed, with its mappings and ranges; `size`: the `.rx`'s length (the buffers' first size).
    pub fn print(&self, body: &[St], size: usize) -> Printed {
        let slot_of = self.slot_of.borrow();
        let mut slots = self.slots.borrow_mut();
        let mut p = Printer {
            out: String::with_capacity(size * 2 + 1024),
            indent: 0,
            start_of_stmt: usize::MAX,
            start_of_arrow: usize::MAX,
            prev_op: None,
            prev_op_end: usize::MAX,
            slot_of: &slot_of,
            slots: &mut slots,
        };
        for s in body {
            p.stmt(s);
        }
        let code = p.out;
        let n = slots.len();
        let mut out = Printed { code, mappings: Vec::with_capacity(n), of: Vec::with_capacity(n), ranges: Vec::with_capacity(n), generated: vec![] };
        let ext = |s: &Slot| s.printed.then_some((s.start, s.end));
        let range = |out: &mut Printed, s: &Slot, a: RxSpan| {
            if let Some((g, e)) = ext(s).filter(|(g, e)| e > g) {
                out.ranges.push(Range { gen: g, glen: e - g, src: a.start, len: a.end - a.start });
                if let Some((ws, we)) = s.wrap {
                    out.ranges.push(Range { gen: ws, glen: we - ws, src: a.start, len: a.end - a.start });
                }
            }
        };
        // in the order the nodes were built
        for &i in slot_of.iter().filter(|&&i| i != NONE) {
            let s = &slots[i as usize];
            if let (Some(c), Some((g, _))) = (s.place.copy, ext(s)) {
                out.mappings.push(Mapping { gen: g.saturating_sub(c.lead), src: c.src, len: c.len });
                out.of.push(c.of);
            }
            if let (true, Some((g, e))) = (s.place.design, ext(s)) {
                out.generated.push((g, e - g));
            }
            if let Some(a) = s.place.atom {
                range(&mut out, s, a);
            }
        }
        for &(k, a) in self.atoms.borrow().iter() {
            range(&mut out, &slots[slot_of[k as usize] as usize], a);
        }
        for &(k, o, c) in self.pieces.borrow().iter() {
            let i = slot_of[k as usize];
            if let Some((g, _)) = (i != NONE).then(|| ext(&slots[i as usize])).flatten() {
                out.mappings.push(Mapping { gen: g + o, src: c.src, len: c.len });
                out.of.push(c.of);
            }
        }
        // innermost first: of two ranges one of which holds the other, the shorter
        out.ranges.sort_by_key(|r| (r.glen, r.gen));
        out
    }
}

/// A printed projection.
pub struct Printed {
    pub code: String,
    pub mappings: Vec<Mapping>,
    pub of: Vec<Of>,
    pub ranges: Vec<Range>,
    /// `(start, length)` of the helper text written by design with no place in the `.rx` (`Place::design`)
    pub generated: Vec<(u32, u32)>,
}

/// How tightly an expression binds where it is printed (oxc_syntax's `Precedence`, which decides the same parentheses).
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Prec {
    Lowest,
    Comma,
    Yield,
    Assign,
    Conditional,
    Coalesce,
    Or,
    And,
    BitOr,
    BitXor,
    BitAnd,
    Equals,
    Compare,
    Shift,
    Add,
    Multiply,
    Exponent,
    Prefix,
    Postfix,
    New,
}
impl Op {
    fn prec(self) -> Prec {
        match self {
            Op::And => Prec::And,
            Op::Or => Prec::Or,
            Op::Coalesce => Prec::Coalesce,
            Op::Bin(o) => match o {
                "|" => Prec::BitOr,
                "^" => Prec::BitXor,
                "&" => Prec::BitAnd,
                "==" | "!=" | "===" | "!==" => Prec::Equals,
                "<" | "<=" | ">" | ">=" | "instanceof" | "in" => Prec::Compare,
                "<<" | ">>" | ">>>" => Prec::Shift,
                "+" | "-" => Prec::Add,
                "*" | "/" | "%" => Prec::Multiply,
                "**" => Prec::Exponent,
                o => unreachable!("binary {o}"),
            },
        }
    }
    /// The precedence one below this operator's.
    fn lower(self) -> Prec {
        match self.prec() {
            Prec::Or => Prec::Coalesce,
            Prec::And => Prec::Or,
            Prec::Coalesce => Prec::Conditional,
            Prec::BitOr => Prec::And,
            Prec::BitXor => Prec::BitOr,
            Prec::BitAnd => Prec::BitXor,
            Prec::Equals => Prec::BitAnd,
            Prec::Compare => Prec::Equals,
            Prec::Shift => Prec::Compare,
            Prec::Add => Prec::Shift,
            Prec::Multiply => Prec::Add,
            Prec::Exponent => Prec::Multiply,
            p => p,
        }
    }
    fn text(self) -> &'static str {
        match self {
            Op::And => "&&",
            Op::Or => "||",
            Op::Coalesce => "??",
            Op::Bin(o) => o,
        }
    }
}
impl Un {
    fn text(self) -> &'static str {
        match self {
            Un::Not => "!",
            Un::Neg => "-",
            Un::Plus => "+",
            Un::Typeof => "typeof",
            Un::BitNot => "~",
            Un::Void => "void",
            Un::Delete => "delete",
        }
    }
    fn is_keyword(self) -> bool {
        matches!(self, Un::Typeof | Un::Void | Un::Delete)
    }
}
/// The last operator written, so that `- -x` keeps its space (oxc's `print_space_before_operator`).
#[derive(Clone, Copy, PartialEq, Eq)]
enum LastOp {
    Add,
    Sub,
    Plus,
    Neg,
    Not,
    Other,
}

/// Writes the tree, and the extent of each placed node as it is written.
struct Printer<'p> {
    out: String,
    indent: u32,
    start_of_stmt: usize,
    start_of_arrow: usize,
    prev_op: Option<LastOp>,
    prev_op_end: usize,
    slot_of: &'p [u32],
    slots: &'p mut [Slot],
}

impl Printer<'_> {
    fn s(&mut self, s: &str) {
        self.out.push_str(s);
    }
    fn b(&mut self, b: u8) {
        self.out.push(b as char);
    }
    fn len(&self) -> usize {
        self.out.len()
    }
    fn print_indent(&mut self) {
        for _ in 0..self.indent {
            self.out.push_str("  ");
        }
    }
    /// A space when the text before is a name's last character (oxc's `print_space_before_identifier`).
    fn space_before_ident(&mut self) {
        if let Some(c) = self.out.chars().next_back() {
            if c.is_ascii_alphanumeric() || c == '_' || c == '$' || (!c.is_ascii() && oxc_syntax::identifier::is_identifier_part(c)) {
                self.b(b' ');
            }
        }
    }
    /// The extent of node `k` written from `entry` to here (white space around it, a layout's, is not its own).
    fn close(&mut self, k: K, entry: usize) {
        let i = self.slot_of[k as usize];
        if i == NONE {
            return;
        }
        let bytes = self.out.as_bytes();
        let mut start = entry;
        let mut end = bytes.len();
        while start < end && matches!(bytes[start], b' ' | b'\n') {
            start += 1;
        }
        while end > start && matches!(bytes[end - 1], b' ' | b'\n') {
            end -= 1;
        }
        let s = &mut self.slots[i as usize];
        s.start = start as u32;
        s.end = end as u32;
        s.printed = true;
    }
    /// The parentheses the printer put around node `k`.
    fn wrapped(&mut self, k: K, open: usize) {
        let i = self.slot_of[k as usize];
        if i != NONE {
            self.slots[i as usize].wrap = Some((open as u32, self.out.len() as u32));
        }
    }
    fn leaf(&mut self, n: &Name) {
        self.space_before_ident();
        let entry = self.len();
        self.s(&n.text);
        self.close(n.k, entry);
    }
    /// A JSX name: no space before it.
    fn jsx_leaf(&mut self, n: &Name) {
        let entry = self.len();
        self.s(&n.text);
        self.close(n.k, entry);
    }
    fn string(&mut self, n: &Name) {
        let entry = self.len();
        self.b(b'"');
        quote_into(&mut self.out, &n.text);
        self.b(b'"');
        self.close(n.k, entry);
    }

    // ---- statements ----
    fn stmt(&mut self, s: &St) {
        match s {
            St::Expr(k, x) => {
                let entry = self.len();
                self.print_indent();
                self.start_of_stmt = self.len();
                self.ex(x, Prec::Lowest);
                self.s(";\n");
                self.close(*k, entry);
            }
            St::Decl(d) => {
                self.print_indent();
                self.decl(d);
                self.after_decl(d);
            }
            St::Ret(k, x) => {
                self.print_indent();
                let entry = self.len();
                self.space_before_ident();
                self.s("return");
                if let Some(x) = x {
                    self.b(b' ');
                    self.ex(x, Prec::Lowest);
                }
                self.s(";\n");
                self.close(*k, entry);
            }
            St::Throw(k, x) => {
                self.print_indent();
                let entry = self.len();
                self.space_before_ident();
                self.s("throw ");
                self.ex(x, Prec::Lowest);
                self.s(";\n");
                self.close(*k, entry);
            }
            St::If(c, a, b) => {
                self.print_indent();
                self.space_before_ident();
                self.s("if (");
                self.ex(c, Prec::Lowest);
                self.s(") ");
                self.block(a);
                self.s(" else ");
                self.block(b);
                self.b(b'\n');
            }
            St::ForOf(n, x, body) => {
                self.print_indent();
                self.space_before_ident();
                self.s("for (const ");
                self.leaf(n);
                self.s(" of ");
                self.ex(x, Prec::Comma);
                self.s(") ");
                self.block(body);
                self.b(b'\n');
            }
            St::Try(body, h, f) => {
                self.print_indent();
                self.space_before_ident();
                self.s("try ");
                self.block(body);
                if let Some((n, h)) = h {
                    self.s(" catch (");
                    self.leaf(n);
                    self.s(") ");
                    self.block(h);
                }
                if let Some(f) = f {
                    self.s(" finally ");
                    self.block(f);
                }
                self.b(b'\n');
            }
            St::Block(ss) => {
                self.print_indent();
                self.block(ss);
                self.b(b'\n');
            }
            St::Import(k, is_type, specs, from) => self.import(*k, *is_type, specs, from),
            St::ExportFrom(specs, from) => {
                self.print_indent();
                self.s("export {");
                if !specs.is_empty() {
                    self.b(b' ');
                    for (i, (l, e)) in specs.iter().enumerate() {
                        if i > 0 {
                            self.s(", ");
                        }
                        self.leaf(l);
                        if l.text != e.text {
                            self.b(b' ');
                            self.space_before_ident();
                            self.s("as ");
                            self.leaf(e);
                        }
                    }
                    self.b(b' ');
                }
                self.s("} from ");
                self.string(from);
                self.s(";\n");
            }
            St::ExportDefault(x) => {
                self.print_indent();
                self.s("export default ");
                self.ex(x, Prec::Comma);
                self.s(";\n");
            }
            St::Export(k, d) => {
                self.print_indent();
                let entry = self.len();
                self.s("export ");
                self.decl(d);
                self.after_decl(d);
                self.close(*k, entry);
            }
            St::Raw(n) => {
                self.print_indent();
                self.start_of_stmt = self.len();
                self.leaf(n);
                self.s(";\n");
            }
        }
    }
    /// What ends a declaration as a statement of its own.
    fn after_decl(&mut self, d: &Decl) {
        match d {
            Decl::Var(v) => {
                let entry = self.len();
                self.s(";\n");
                self.extend(v.k, entry);
            }
            Decl::Type(k, ..) => {
                let entry = self.len();
                self.s(";\n");
                self.extend(*k, entry);
            }
            Decl::Fn(_) => self.b(b'\n'),
        }
    }
    /// Node `k` ends past the `;` written after it.
    fn extend(&mut self, k: K, _entry: usize) {
        let i = self.slot_of[k as usize];
        if i != NONE && self.slots[i as usize].printed {
            self.slots[i as usize].end = (self.len() - 1) as u32;
        }
    }
    fn decl(&mut self, d: &Decl) {
        match d {
            Decl::Var(v) => {
                let entry = self.len();
                self.space_before_ident();
                if v.declare {
                    self.s("declare ");
                }
                self.s(if v.kind == VarKind::Const { "const " } else { "let " });
                self.leaf(&v.name);
                if let Some(t) = &v.ty {
                    self.s(": ");
                    self.ty(t);
                }
                if let Some(x) = &v.init {
                    self.s(" = ");
                    self.ex(x, Prec::Comma);
                }
                self.close(v.k, entry);
            }
            Decl::Fn(f) => self.func(f),
            Decl::Type(k, n, t) => {
                let entry = self.len();
                self.s("type");
                self.space_before_ident();
                self.leaf(n);
                self.s(" = ");
                self.ty(t);
                self.close(*k, entry);
            }
        }
    }
    fn func(&mut self, f: &Func) {
        let entry = self.len();
        self.space_before_ident();
        if f.is_async {
            self.s("async ");
        }
        self.s("function");
        self.space_before_ident();
        self.leaf(&f.name);
        if let Some(t) = &f.tparams {
            self.tparams(t);
        }
        self.b(b'(');
        self.params(&f.params);
        self.b(b')');
        if let Some(t) = &f.ret {
            self.s(": ");
            self.ty(t);
        }
        self.b(b' ');
        self.block(&f.body);
        self.close(f.k, entry);
    }
    fn block(&mut self, ss: &[St]) {
        if ss.is_empty() {
            self.s("{}");
            return;
        }
        self.s("{\n");
        self.indent += 1;
        for s in ss {
            self.stmt(s);
        }
        self.indent -= 1;
        self.print_indent();
        self.b(b'}');
    }
    fn import(&mut self, k: K, is_type: bool, specs: &[Spec], from: &Name) {
        self.print_indent();
        let entry = self.len();
        self.space_before_ident();
        self.s("import");
        if is_type {
            self.s(" type");
        }
        if specs.is_empty() {
            self.s(" {} from ");
            let at = self.len();
            self.b(b'"');
            self.s(&from.text);
            self.b(b'"');
            self.close(from.k, at);
            self.s(";\n");
            self.close(k, entry);
            return;
        }
        let mut in_block = false;
        for (i, sp) in specs.iter().enumerate() {
            match sp {
                Spec::Default(l) => {
                    if in_block {
                        self.s(" },");
                        in_block = false;
                    } else if i == 0 {
                        self.b(b' ');
                    } else {
                        self.s(", ");
                    }
                    self.leaf(l);
                    if i == specs.len() - 1 {
                        self.b(b' ');
                    }
                }
                Spec::Ns(l) => {
                    if in_block {
                        self.s(" },");
                        in_block = false;
                    } else if i == 0 {
                        self.b(b' ');
                    } else {
                        self.s(", ");
                    }
                    self.s("* as ");
                    self.leaf(l);
                    self.b(b' ');
                }
                Spec::Named(imported, local) => {
                    if in_block {
                        self.s(", ");
                    } else {
                        if i != 0 {
                            self.b(b',');
                        }
                        in_block = true;
                        self.s(" { ");
                    }
                    self.leaf(imported);
                    if imported.text != local.text {
                        self.b(b' ');
                        self.space_before_ident();
                        self.s("as ");
                        self.leaf(local);
                    }
                }
            }
        }
        if in_block {
            self.s(" } ");
        }
        self.s("from ");
        self.string(from);
        self.s(";\n");
        self.close(k, entry);
    }
    fn params(&mut self, ps: &[Param]) {
        for (i, p) in ps.iter().enumerate() {
            if i > 0 {
                self.s(", ");
            }
            self.leaf(&p.name);
            if p.optional {
                self.b(b'?');
            }
            if let Some(t) = &p.ty {
                self.s(": ");
                self.ty(t);
            }
        }
    }
    fn ty(&mut self, t: &Ty) {
        match t {
            Ty::Raw(n) => self.leaf(n),
            Ty::Query(n) => {
                self.s("typeof ");
                self.leaf(n);
            }
        }
    }
    /// `<T,>`: one type parameter in TSX keeps its comma (else it is an element).
    fn tparams(&mut self, n: &Name) {
        self.b(b'<');
        self.leaf(n);
        self.s(",>");
    }
    fn targs(&mut self, ts: &[Ty]) {
        self.b(b'<');
        for (i, t) in ts.iter().enumerate() {
            if i > 0 {
                self.s(", ");
            }
            self.ty(t);
        }
        self.b(b'>');
    }

    // ---- expressions ----
    /// `x` where it binds with `prec`, in the parentheses that takes.
    fn ex(&mut self, x: &Ex, prec: Prec) {
        let wrap = match x {
            Ex::Call(..) | Ex::New(..) => prec >= Prec::New,
            Ex::Arrow(..) | Ex::Assign(..) => prec >= Prec::Assign,
            Ex::Object(..) => self.start_of_stmt == self.len() || self.start_of_arrow == self.len(),
            Ex::Unary(..) | Ex::Await(..) => prec >= Prec::Prefix,
            Ex::Cond(..) => prec >= Prec::Conditional,
            Ex::Seq(..) => prec >= Prec::Comma,
            Ex::As(..) => prec >= Prec::Compare,
            Ex::Chain(..) => prec >= Prec::Postfix,
            Ex::Bin(_, op, ..) => Self::bin_wraps(*op, prec, *op),
            _ => false,
        };
        let open = self.len();
        let is_statement = self.start_of_stmt == open;
        if wrap {
            self.b(b'(');
        }
        let entry = self.len();
        let inner = if wrap { Prec::Lowest } else { prec };
        match x {
            Ex::Id(n) => {
                self.leaf(n);
                return;
            }
            Ex::Null(_) => {
                self.space_before_ident();
                self.s("null");
            }
            Ex::Bool(_, v) => {
                self.space_before_ident();
                self.s(if *v { "true" } else { "false" });
            }
            Ex::Member(_, o, p, opt) => {
                self.ex(o, Prec::Postfix);
                self.s(if *opt { "?." } else { "." });
                self.leaf(p);
            }
            Ex::Computed(_, o, i, opt) => {
                let let_ = matches!(&**o, Ex::Id(n) if &*n.text == "let");
                if let_ {
                    self.b(b'(');
                }
                self.ex(o, Prec::Postfix);
                if let_ {
                    self.b(b')');
                }
                if *opt {
                    self.s("?.");
                }
                self.b(b'[');
                self.ex(i, Prec::Lowest);
                self.b(b']');
            }
            Ex::Assign(_, l, r) => {
                if is_statement {
                    self.start_of_stmt = self.len();
                }
                self.ex(l, Prec::Postfix);
                self.s(" = ");
                self.ex(r, Prec::Assign);
            }
            Ex::New(_, f, args) => {
                if is_statement {
                    self.start_of_stmt = self.len();
                }
                self.space_before_ident();
                self.s("new ");
                self.ex(f, Prec::New);
                self.b(b'(');
                self.args(args);
                self.b(b')');
            }
            Ex::Call(_, f, ta, args) => {
                if is_statement {
                    self.start_of_stmt = self.len();
                }
                self.ex(f, Prec::Postfix);
                if let Some(ta) = ta {
                    self.targs(ta);
                }
                self.b(b'(');
                self.args(args);
                self.b(b')');
            }
            Ex::Arrow(_, a) => {
                if a.is_async {
                    self.space_before_ident();
                    self.s("async ");
                }
                self.b(b'(');
                self.params(&a.params);
                self.b(b')');
                if let Some(t) = &a.ret {
                    self.s(": ");
                    self.ty(t);
                }
                self.s(" => ");
                match &a.body {
                    Body::Block(ss) => self.block(ss),
                    Body::Ex(x) => {
                        self.start_of_arrow = self.len();
                        self.ex(x, Prec::Comma);
                    }
                }
            }
            Ex::Array(_, xs) => {
                let multi = xs.len() > 2;
                self.b(b'[');
                if multi {
                    self.indent += 1;
                }
                for (i, x) in xs.iter().enumerate() {
                    if i != 0 {
                        self.b(b',');
                    }
                    if multi {
                        self.b(b'\n');
                        self.print_indent();
                    } else if i != 0 {
                        self.b(b' ');
                    }
                    self.arg(x);
                }
                if multi {
                    self.b(b'\n');
                    self.indent -= 1;
                    self.print_indent();
                }
                self.b(b']');
            }
            Ex::Object(_, ps) => {
                let multi = ps.len() > 1;
                self.b(b'{');
                if multi {
                    self.indent += 1;
                }
                for (i, p) in ps.iter().enumerate() {
                    if i != 0 {
                        self.b(b',');
                    }
                    if multi {
                        self.b(b'\n');
                        self.print_indent();
                    } else {
                        self.b(b' ');
                    }
                    match p {
                        Prop::Kv(key, v) => {
                            self.string(key);
                            self.s(": ");
                            self.ex(v, Prec::Comma);
                        }
                        Prop::Spread(v) => {
                            self.s("...");
                            self.ex(v, Prec::Comma);
                        }
                    }
                }
                if multi {
                    self.b(b'\n');
                    self.indent -= 1;
                    self.print_indent();
                } else if !ps.is_empty() {
                    self.b(b' ');
                }
                self.b(b'}');
            }
            Ex::Unary(_, op, a) => {
                if op.is_keyword() {
                    self.space_before_ident();
                    self.s(op.text());
                    self.b(b' ');
                } else {
                    let next = match op {
                        Un::Plus => LastOp::Plus,
                        Un::Neg => LastOp::Neg,
                        Un::Not => LastOp::Not,
                        _ => LastOp::Other,
                    };
                    self.space_before_operator(next);
                    self.s(op.text());
                    self.prev_op = Some(next);
                    self.prev_op_end = self.len();
                }
                self.ex(a, Prec::Exponent);
            }
            Ex::Bin(_, op, l, r) => self.bin(*op, l, r),
            Ex::Cond(_, c, a, b) => {
                let test = if matches!(&**c, Ex::As(..)) { Prec::Compare } else { Prec::Conditional };
                self.ex(c, test);
                self.s(" ? ");
                self.ex(a, Prec::Yield);
                self.s(" : ");
                self.ex(b, Prec::Yield);
            }
            Ex::Seq(_, xs) => {
                for (i, x) in xs.iter().enumerate() {
                    if i > 0 {
                        self.s(", ");
                    }
                    self.ex(x, Prec::Lowest);
                }
            }
            Ex::Await(_, a) => {
                self.space_before_ident();
                self.s("await ");
                self.ex(a, Prec::Exponent);
            }
            Ex::As(_, a, t) => {
                self.ex(a, Prec::Exponent);
                self.b(b' ');
                self.space_before_ident();
                self.s("as ");
                self.ty(t);
            }
            Ex::NonNull(_, a) => {
                self.ex(a, Prec::Postfix);
                self.b(b'!');
                self.prev_op = Some(LastOp::Not);
                self.prev_op_end = self.len();
            }
            Ex::Chain(_, a) => self.ex(a, inner),
            Ex::Tpl(_, qs, xs) => {
                self.b(b'`');
                script_close_escaped(&mut self.out, &qs[0]);
                for (x, q) in xs.iter().zip(&qs[1..]) {
                    self.s("${");
                    self.ex(x, Prec::Lowest);
                    self.b(b'}');
                    script_close_escaped(&mut self.out, q);
                }
                self.b(b'`');
            }
            Ex::El(e) => {
                self.element(e);
                return;
            }
            Ex::Frag(_, kids) => self.fragment(kids),
        }
        let k = x.key();
        self.close(k, entry);
        if wrap {
            self.b(b')');
            self.wrapped(k, open);
        }
    }
    /// oxc's `- -x` rule: an operator written right after another that would read as one with it.
    fn space_before_operator(&mut self, next: LastOp) {
        if self.prev_op_end != self.len() {
            return;
        }
        let Some(prev) = self.prev_op else { return };
        let plus = matches!(prev, LastOp::Add | LastOp::Plus) && matches!(next, LastOp::Add | LastOp::Plus);
        let minus = matches!(prev, LastOp::Sub | LastOp::Neg) && matches!(next, LastOp::Sub | LastOp::Neg);
        if plus || minus {
            self.b(b' ');
        }
    }
    fn args(&mut self, args: &[Arg]) {
        for (i, a) in args.iter().enumerate() {
            if i > 0 {
                self.s(", ");
            }
            self.arg(a);
        }
    }
    fn arg(&mut self, a: &Arg) {
        match a {
            Arg::Ex(x) => self.ex(x, Prec::Comma),
            Arg::Spread(k, x) => {
                let entry = self.len();
                self.s("...");
                self.ex(x, Prec::Comma);
                self.close(*k, entry);
            }
        }
    }
    /// Whether a binary or logical expression is wrapped where it is printed: `outer` is the operator whose operand it is
    /// (its own, at the top of a chain of them and on a right-hand side).
    fn bin_wraps(op: Op, prec: Prec, outer: Op) -> bool {
        prec >= op.prec() && (matches!(outer, Op::Bin(_)) || prec != outer.prec())
    }
    /// `l op r` (its own parentheses written by `ex`, or by the operator it is the left side of).
    fn bin(&mut self, op: Op, l: &Ex, r: &Ex) {
        let mut lp = op.lower();
        let mut rp = op.lower();
        if op.prec() == Prec::Exponent {
            lp = op.prec();
        } else {
            rp = op.prec();
        }
        let logical = |x: &Ex| matches!(x, Ex::Bin(_, Op::And | Op::Or, ..));
        if op == Op::Coalesce {
            if logical(l) {
                lp = Prec::Prefix;
            }
            if logical(r) {
                rp = Prec::Prefix;
            }
        }
        if op == Op::Bin("**") && matches!(l, Ex::Unary(..) | Ex::Await(..)) {
            lp = Prec::New;
        }
        // the left side: wrapped by this operator's rule
        match l {
            Ex::Bin(lk, lop, ll, lr) => {
                let wrap = Self::bin_wraps(*lop, lp, op);
                let open = self.len();
                if wrap {
                    self.b(b'(');
                }
                let entry = self.len();
                self.bin(*lop, ll, lr);
                self.close(*lk, entry);
                if wrap {
                    self.b(b')');
                    self.wrapped(*lk, open);
                }
            }
            l => self.ex(l, lp),
        }
        self.b(b' ');
        match op {
            Op::Bin(o) if o == "in" || o == "instanceof" => {
                self.space_before_ident();
                self.s(o);
            }
            Op::Bin(o) => {
                let next = match o {
                    "+" => LastOp::Add,
                    "-" => LastOp::Sub,
                    _ => LastOp::Other,
                };
                self.space_before_operator(next);
                self.s(o);
                self.prev_op = Some(next);
                self.prev_op_end = self.len();
            }
            op => self.s(op.text()),
        }
        self.b(b' ');
        self.ex(r, rp);
    }

    // ---- views ----
    fn element(&mut self, e: &El) {
        let entry = self.len();
        self.b(b'<');
        self.tag(&e.tag);
        for a in &e.attrs {
            self.b(b' ');
            match a {
                Attr::Attr(n, v) => {
                    match n {
                        AttrName::Id(n) => self.jsx_leaf(n),
                        AttrName::Ns(a, b) => {
                            self.jsx_leaf(a);
                            self.b(b':');
                            self.jsx_leaf(b);
                        }
                    }
                    if let Some(v) = v {
                        self.s("={");
                        self.ex(v, Prec::Lowest);
                        self.b(b'}');
                    }
                }
                Attr::Spread(x) => {
                    self.s("{...");
                    self.ex(x, Prec::Comma);
                    self.b(b'}');
                }
            }
        }
        match &e.kids {
            None => self.s(" />"),
            Some((kids, close)) => {
                self.b(b'>');
                for c in kids {
                    self.child(c);
                }
                self.s("</");
                self.tag(close);
                self.b(b'>');
            }
        }
        self.close(e.k, entry);
    }
    fn tag(&mut self, t: &Tag) {
        match t {
            Tag::Ident(n) => self.jsx_leaf(n),
            Tag::Ref(n) => self.leaf(n),
            Tag::Member(first, rest) => {
                self.leaf(first);
                for n in rest {
                    self.b(b'.');
                    self.jsx_leaf(n);
                }
            }
        }
    }
    fn fragment(&mut self, kids: &[Child]) {
        self.s("<>");
        for c in kids {
            self.child(c);
        }
        self.s("</>");
    }
    fn child(&mut self, c: &Child) {
        match c {
            Child::Text(k, t) => {
                let entry = self.len();
                self.s(t);
                self.close(*k, entry);
            }
            Child::Ex(k, x) => {
                let entry = self.len();
                self.b(b'{');
                self.ex(x, Prec::Lowest);
                self.b(b'}');
                self.close(*k, entry);
            }
            Child::El(e) => self.element(e),
            Child::Frag(k, kids) => {
                let entry = self.len();
                self.fragment(kids);
                self.close(*k, entry);
            }
        }
    }
}

/// `</script` (any case) as `<\/script`.
fn is_script_close(rest: &[u8]) -> bool {
    rest.len() >= 8 && rest[..2] == *b"</" && rest[2..8].iter().map(|b| b | 32).eq(*b"script")
}
/// A template literal's text as written, `</script` escaped (oxc's `print_str_escaping_script_close_tag`).
fn script_close_escaped(out: &mut String, s: &str) {
    let b = s.as_bytes();
    let mut from = 0;
    for i in 0..b.len() {
        if b[i] == b'<' && is_script_close(&b[i..]) {
            out.push_str(&s[from..=i]);
            out.push_str("\\/");
            from = i + 2;
        }
    }
    out.push_str(&s[from..]);
}
/// A string literal's body between double quotes, escaped as oxc's printer escapes it.
fn quote_into(out: &mut String, s: &str) {
    let b = s.as_bytes();
    let mut it = s.char_indices().peekable();
    while let Some((i, c)) = it.next() {
        match c {
            '\0' => out.push_str(if it.peek().is_some_and(|(_, n)| n.is_ascii_digit()) { "\\x00" } else { "\\0" }),
            '\x07' => out.push_str("\\x07"),
            '\x08' => out.push_str("\\b"),
            '\x0B' => out.push_str("\\v"),
            '\x0C' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\x1B' => out.push_str("\\x1B"),
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            '<' if is_script_close(&b[i..]) => {
                out.push_str("<\\/");
                it.next();
            }
            '\u{2028}' => out.push_str("\\u2028"),
            '\u{2029}' => out.push_str("\\u2029"),
            '\u{A0}' => out.push_str("\\xA0"),
            c => out.push(c),
        }
    }
}
