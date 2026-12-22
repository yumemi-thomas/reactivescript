//! C-3, O-4b (2026-12-19): whether a value of a declared type may be, or hold, a function that TypeScript lets in without an
//! error. One reading of the type's grammar, which says yes only for what it knows to be data: literals and primitives,
//! records, lists, tuples, choices, mapped and conditional types and the standard containers of such, the types this
//! module, its imports and a relative TypeScript file declare, and the platform's objects. Any other type is not known to
//! be data. It replaced a scan of the type's words.

use super::*;
use crate::ty::{tokens, type_param_list, Tok};

/// What a value of a type is.
#[derive(Clone, Debug, PartialEq)]
pub(super) enum Shape {
    /// it may be, or hold, a function; or nothing here says
    Open,
    /// string and number literals, or a record's keys (`true`: one that may be left out); `*`: any string, number or symbol
    Keys(Vec<(String, bool)>),
    /// another primitive
    Prim,
    /// it holds no function, and is none
    Data,
    Rec(Vec<Field>),
}
#[derive(Clone, Debug, PartialEq)]
pub(super) struct Field { name: String, optional: bool, data: bool }

/// What every function has of its own: a record of these alone is one TypeScript lets a function be (`{ name: string }`).
const FUNCTION_MEMBERS: [&str; 15] = ["name", "length", "prototype", "arguments", "caller", "apply", "call", "bind", "toString", "toLocaleString", "constructor",
    "valueOf", "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable"];
/// The platform's objects, whose methods are the host's: only where nothing here names the type otherwise. Those of
/// elements are known by their names' form (`HTMLInputElement`).
const PLATFORM: [&str; 79] = ["Date", "RegExp", "URL", "URLSearchParams", "Blob", "File", "FormData", "Headers", "Node", "Document", "Element", "Window", "EventTarget",
    "AbortSignal", "ArrayBuffer", "DataView", "DOMRect", "Int8Array", "Uint8Array", "Uint8ClampedArray", "Int16Array", "Uint16Array", "Int32Array", "Uint32Array",
    "Float32Array", "Float64Array", "BigInt64Array", "BigUint64Array", "Error", "TypeError", "RangeError", "SyntaxError", "ReferenceError", "EvalError", "URIError",
    "AggregateError", "DOMException", "Event", "UIEvent", "MouseEvent", "PointerEvent", "KeyboardEvent", "TouchEvent", "WheelEvent", "InputEvent", "FocusEvent",
    "SubmitEvent", "DragEvent", "ClipboardEvent", "CompositionEvent", "CustomEvent", "AnimationEvent", "TransitionEvent", "MessageEvent", "ErrorEvent", "ProgressEvent",
    "StorageEvent", "PopStateEvent", "HashChangeEvent", "PageTransitionEvent", "PromiseRejectionEvent", "CloseEvent", "BeforeUnloadEvent", "FormDataEvent", "ToggleEvent",
    "MediaQueryListEvent", "TrackEvent", "SecurityPolicyViolationEvent", "GamepadEvent", "DeviceMotionEvent", "DeviceOrientationEvent", "FileList", "DOMRectReadOnly",
    "ImageData", "Response", "Request", "Touch", "NodeList", "HTMLCollection"];
/// How many tokens one question reads, through every declaration it reaches: past it the type is not known.
const FUEL: usize = 20_000;

impl Shape {
    /// Whether no function may be given for it (TypeScript's assignability), nor be a part of it.
    pub(super) fn data(&self) -> bool {
        match self {
            Shape::Open => false,
            Shape::Keys(_) | Shape::Prim | Shape::Data => true,
            Shape::Rec(fs) => {
                let own = |f: &Field| !FUNCTION_MEMBERS.contains(&f.name.as_str());
                // all optional: TypeScript asks for one of them in common (a weak type)
                fs.iter().all(|f| f.data) && if fs.iter().all(|f| f.optional) { !fs.is_empty() && fs.iter().all(own) } else { fs.iter().any(|f| !f.optional && own(f)) }
            }
        }
    }
    fn fields(&self) -> Option<&[Field]> { if let Shape::Rec(fs) = self { Some(fs) } else { None } }
    /// As a signature carries it (`TypeViews::data`): a record's fields (`id`, `due?`), literals (`=a`), nothing to list.
    pub(super) fn print(&self) -> Option<Vec<String>> {
        match self {
            Shape::Open => None,
            Shape::Prim | Shape::Data => Some(vec![]),
            Shape::Keys(ks) if ks.len() <= 32 => Some(ks.iter().map(|k| format!("={}", k.0)).collect()),
            Shape::Keys(_) => Some(vec![]),
            Shape::Rec(fs) if fs.iter().all(|f| f.data) && fs.len() <= 32 && !fs.is_empty() => Some(fs.iter().map(|f| format!("{}{}", f.name, if f.optional { "?" } else { "" })).collect()),
            Shape::Rec(_) => self.data().then(Vec::new),
        }
    }
    pub(super) fn read(text: Option<&Vec<String>>) -> Shape {
        let Some(xs) = text else { return Shape::Open };
        if xs.is_empty() { return Shape::Data; }
        if xs[0].starts_with('=') { return Shape::Keys(xs.iter().map(|x| (x.trim_start_matches('=').to_string(), false)).collect()); }
        Shape::Rec(xs.iter().map(|x| Field { name: x.trim_end_matches('?').to_string(), optional: x.ends_with('?'), data: true }).collect())
    }
    fn when(data: bool) -> Shape { if data { Shape::Data } else { Shape::Open } }
    /// `A | B`
    fn either(mut xs: Vec<Shape>) -> Shape {
        if xs.len() == 1 { return xs.remove(0); }
        if !xs.iter().all(Shape::data) { return Shape::Open; }
        if xs.iter().all(|x| matches!(x, Shape::Keys(_))) { return Shape::Keys(xs.into_iter().flat_map(|x| if let Shape::Keys(ks) = x { ks } else { vec![] }).collect()); }
        if xs.iter().all(|x| matches!(x, Shape::Keys(_) | Shape::Prim)) { Shape::Prim } else { Shape::Data }
    }
    /// `A & B`
    fn both(self, other: Shape) -> Shape {
        let parts = |x: &Shape| x.data() || x.fields().is_some_and(|fs| fs.iter().all(|f| f.data));
        match (self, other) {
            (Shape::Rec(mut a), Shape::Rec(b)) => {
                for f in b {
                    if let Some(x) = a.iter_mut().find(|x| x.name == f.name) { x.optional &= f.optional; x.data &= f.data; } else { a.push(f); }
                }
                Shape::Rec(a)
            }
            (Shape::Open, _) | (_, Shape::Open) => Shape::Open,
            (Shape::Keys(a), Shape::Keys(b)) => Shape::Keys(if a.iter().any(|k| k.0 == "*") { b } else if b.iter().any(|k| k.0 == "*") { a } else { a.into_iter().filter(|k| b.iter().any(|x| x.0 == k.0)).collect() }),
            // a primitive with a brand, `string & { __brand: "id" }`
            (p @ (Shape::Keys(_) | Shape::Prim), x) | (x, p @ (Shape::Keys(_) | Shape::Prim)) => if parts(&x) { p } else { Shape::Open },
            (a, b) => Shape::when(parts(&a) && parts(&b)),
        }
    }
    /// `keyof A`
    fn keys(self) -> Shape {
        match self {
            Shape::Rec(fs) => Shape::Keys(fs.into_iter().map(|f| (f.name, f.optional)).collect()),
            _ => Shape::Prim,
        }
    }
    /// `{ [K in keys]: value }`
    fn mapped(self, data: bool, optional: Option<bool>) -> Shape {
        let Shape::Keys(ks) = self else { return Shape::Open };
        Shape::Rec(ks.into_iter().map(|(name, opt)| { let optional = name != "*" && optional.unwrap_or(opt); Field { name, optional, data } }).collect())
    }
    /// `A[K]`
    fn at(self, key: &Shape, number: bool) -> Shape {
        match (self, key) {
            // a list's item (`["map"]` is a method)
            (a @ Shape::Data, _) if number => a,
            (Shape::Rec(fs), Shape::Keys(ks)) => Shape::when(ks.iter().all(|k| fs.iter().any(|f| f.name == k.0 && f.data))),
            _ => Shape::Open,
        }
    }
    /// The record's fields named (`Pick`), or the others (`Omit`).
    fn part(self, key: &Shape, named: bool) -> Shape {
        let (Shape::Rec(fs), Shape::Keys(ks)) = (self, key) else { return Shape::Open };
        if ks.iter().any(|k| k.0 == "*") || fs.iter().any(|f| f.name == "*") { return Shape::Open; }
        Shape::Rec(fs.into_iter().filter(|f| ks.iter().any(|k| k.0 == f.name) == named).collect())
    }
    /// The literals another type has (`Extract`), or the others (`Exclude`).
    fn choose(self, other: &Shape, named: bool) -> Shape {
        match (self, other) {
            (Shape::Keys(a), Shape::Keys(b)) if !a.iter().chain(b).any(|k| k.0 == "*") => Shape::Keys(a.into_iter().filter(|k| b.iter().any(|x| x.0 == k.0) == named).collect()),
            (a, _) => if a.data() { a } else { Shape::Open },
        }
    }
    fn optional(self, to: bool) -> Shape {
        match self {
            Shape::Rec(fs) => Shape::Rec(fs.into_iter().map(|f| Field { optional: to && f.name != "*", ..f }).collect()),
            // which of its fields a function has is not known
            Shape::Data if to => Shape::Open,
            a => a,
        }
    }
}

/// Where an imported type is declared.
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
enum From<'s> { Rx(&'s str), Js(&'s str), Unknown }
// One export lookup, with fixed typed mode and active type assumptions.
// Only stars branch. Entering a type body starts a fresh lookup, so no
// substitution or change of active declarations crosses this cache.
#[derive(Default)]
struct Forwarding<'s> {
    path: Vec<(From<'s>, String)>,
    cuts: usize,
    memo: Option<FxHashMap<(From<'s>, String), (Option<Vec<String>>, usize)>>,
}

/// A type declaration: its parameters, each with its default, and its text; whether it is an interface.
struct Def<'s> { params: Vec<(String, Option<String>)>, body: &'s str, interface: bool }
/// The names a file's types may use, and what each is.
#[derive(Default)]
struct Names<'s> {
    file: String,
    types: HashMap<&'s str, Vec<Def<'s>>>,
    imports: HashMap<&'s str, (&'s str, From<'s>)>,
    /// Only public types cross a native module boundary. A named value
    /// can forward a type where no explicit type export supplies it.
    exports: HashMap<&'s str, (&'s str, Option<From<'s>>)>,
    stars: Vec<From<'s>>,
    /// a class declared here, whose values hold what its constructor is given
    classes: HashSet<&'s str>,
    /// a type parameter of a fn or a component: its constraint, per declaration (`None`: none written)
    tparams: HashMap<String, Vec<Option<String>>>,
}

/// The names this module's declared types may use: its type declarations (at any depth), its imports and the type
/// parameters of its fns and components.
pub(crate) struct TypeScope<'s> {
    sigs: &'s IndexMap<String, ModSig>,
    declarations: &'s IndexMap<String, Vec<JsDecl>>,
    /// the modules read together (`type_signatures`): a type that reaches itself through two modules is then seen whole
    programs: Option<&'s HashMap<String, Program>>,
    own: std::rc::Rc<Names<'s>>,
    files: RefCell<HashMap<String, std::rc::Rc<Names<'s>>>>,
    memo: [RefCell<HashMap<String, Shape>>; 2],
    /// (`typed`) a function, a class's value and a type parameter are read as data: what is left open is `any`, or not known
    typed: std::cell::Cell<bool>,
    fuel: std::cell::Cell<usize>,
}

/// A declared type where it is written (2026-12-21): its text, and the names it may use.
#[derive(Clone)]
pub(crate) struct TypeAt<'s> { text: String, names: std::rc::Rc<Names<'s>> }

fn type_def<'t>(text: &'t str, name: &str) -> Option<Def<'t>> {
    let mut text = text.trim_start();
    for w in ["export", "declare"] { text = text.strip_prefix(w).map_or(text, str::trim_start); }
    let (interface, rest) = if let Some(r) = text.strip_prefix("type") { (false, r) } else { (true, text.strip_prefix("interface")?) };
    let mut body = rest.trim_start().strip_prefix(name)?.trim_start();
    let mut params = vec![];
    if body.starts_with('<') {
        let end = closes_at(body, 0)?;
        params = type_param_list(&body[..=end]).into_iter().map(|(n, _, d)| (n, d)).collect();
        body = body[end + 1..].trim_start();
    }
    let body = if interface { body.strip_prefix("extends").unwrap_or(body) } else { body.strip_prefix('=')? };
    Some(Def { params, body: body.trim(), interface })
}
fn module_names<'s>(file: &str, decls: &'s [Decl]) -> Names<'s> {
    fn walk<'s>(s: &mut Names<'s>, decls: &'s [Decl]) {
        for d in decls {
            match d {
                Decl::TypeDecl { name, text, exported, .. } => {
                    if let Some(def) = type_def(text, name) { s.types.entry(name).or_default().push(def); }
                    if *exported { s.exports.insert(name, (name, None)); }
                }
                Decl::Error { name, .. } => { s.classes.insert(name); }
                Decl::Import { names, resolved, declared, reexport, type_only, .. } => for n in names {
                    let from = match (resolved, declared) { (Some(p), _) => From::Rx(p), (_, Some(p)) => From::Js(p), _ => From::Unknown };
                    if !reexport { s.imports.insert(&n.alias, (&n.name, from)); }
                    else if *type_only { s.exports.insert(&n.alias, (&n.name, Some(from))); }
                    else { s.exports.entry(&n.alias).or_insert((&n.name, Some(from))); }
                },
                Decl::Fn { tparams, decls, .. } | Decl::Component { tparams, decls, .. } => {
                    for (n, c, _) in tparams.as_deref().map(type_param_list).unwrap_or_default() { s.tparams.entry(n).or_default().push(c); }
                    walk(s, decls);
                }
                _ => {}
            }
        }
    }
    let mut s = Names { file: file.to_string(), ..Names::default() };
    walk(&mut s, decls);
    s
}
fn js_names<'s>(file: &str, decls: &'s [JsDecl]) -> Names<'s> {
    let mut s = Names { file: file.to_string(), ..Names::default() };
    for d in decls {
        match d {
            JsDecl::Type { name, text, .. } => if let Some(def) = type_def(text, name) { s.types.entry(name).or_default().push(def); },
            JsDecl::Error { name, .. } => { s.classes.insert(name); }
            JsDecl::From { alias, name, path, exported, .. } => {
                let from = path.as_deref().map_or(From::Unknown, From::Js);
                if !exported { s.imports.insert(alias, (name, from)); }
                else if alias == "*" { s.stars.push(from); }
                else { s.exports.entry(alias).or_insert((name, path.is_some().then_some(from))); }
            }
            _ => {}
        }
    }
    for &name in s.types.keys() { s.exports.entry(name).or_insert((name, None)); }
    s
}

impl<'s> TypeScope<'s> {
    fn new(own: Names<'s>, opts: &Opts<'s>, programs: Option<&'s HashMap<String, Program>>) -> Self {
        TypeScope { sigs: opts.sigs, declarations: opts.declarations, programs, own: own.into(), files: RefCell::default(), memo: Default::default(), typed: std::cell::Cell::new(false), fuel: std::cell::Cell::new(FUEL) }
    }
    pub(crate) fn module(decls: &'s [Decl], opts: &Opts<'s>) -> Self { Self::new(module_names(opts.file.as_deref().unwrap_or_default(), decls), opts, None) }
    pub(crate) fn among(programs: &'s HashMap<String, Program>, opts: &Opts<'s>) -> Self { Self::new(Names::default(), opts, Some(programs)) }

    /// (2026-12-18, follow-ups 3) a bare type parameter (`T`), no type or import of this module's of that name: a value of
    /// it is checked by TypeScript against each type it is given to (`Value::checked`).
    pub(crate) fn type_param(&self, t: Option<&str>) -> bool {
        let Some(t) = t.map(str::trim) else { return false };
        self.own.tparams.contains_key(t) && !self.own.types.contains_key(&t) && !self.own.imports.contains_key(&t)
    }
    /// Whether a value of the declared type `t` holds no function (C-3, O-4b). None written is not data.
    pub(crate) fn data(&self, t: Option<&str>) -> bool {
        let Some(t) = t.map(str::trim).filter(|t| !t.is_empty()) else { return false };
        let memo = &self.memo[usize::from(self.typed.get())];
        if let Some(v) = memo.borrow().get(t) { return v.data() || self.typed.get() && v.fields().is_some_and(|fs| fs.iter().all(|f| f.data)); }
        self.fuel.set(FUEL);
        let v = self.read(t, &self.own, vec![], &mut vec![], false);
        memo.borrow_mut().insert(t.into(), v);
        self.data(Some(t))
    }
    /// Whether no part of the type is `any`, nor one that cannot be read. (A parameter of a function type is not asked.)
    pub(crate) fn typed(&self, t: &str) -> bool {
        self.typed.set(true);
        let out = self.data(Some(t));
        self.typed.set(false);
        out
    }
    /// Whether each type argument written at a call, `A, B`, is data.
    pub(crate) fn all_data(&self, args: &str) -> bool { split_top(args, ",").iter().all(|t| self.data(Some(t))) }
    /// Whether what this module imports as `name` from a declared JS or TypeScript file, or what calling it answers, is
    /// `typed`, and whether it is generic; none where it is not from one.
    pub(crate) fn imported(&self, name: &str) -> Option<(bool, bool)> {
        let Some(&(n, From::Js(p))) = self.own.imports.get(name) else { return None };
        let (mut typed, mut generic) = (None, false);
        for d in self.declarations.get(p).into_iter().flatten() {
            let (t, params) = match d {
                JsDecl::Fn { name, ret, tparams, .. } if name == n => (ret, tparams.as_deref().map(type_param_list).unwrap_or_default()),
                JsDecl::Value { name, ty, .. } if name == n => (ty, vec![]),
                _ => continue,
            };
            generic |= !params.is_empty();
            let names = self.file(p, || js_names(p, &self.declarations[p]));
            self.fuel.set(FUEL);
            self.typed.set(true);
            let known = t.as_deref().is_some_and(|t| self.read(t, &names, params.into_iter().map(|p| (p.0, Shape::Data)).collect(), &mut vec![], false).data());
            self.typed.set(false);
            typed = Some(typed.unwrap_or(true) && known);
        }
        Some((typed.unwrap_or(false), generic))
    }
    /// What the type this module exports as `name` is to its importers.
    pub(crate) fn exported(&self, name: &str) -> Option<Vec<String>> { self.fuel.set(FUEL); self.given(&self.own, name, &mut vec![], &mut Forwarding::default()).print() }
    /// What the module `path` exports as `name`.
    pub(crate) fn exported_by(&self, path: &'s str, name: &str) -> Option<Vec<String>> { self.fuel.set(FUEL); self.from(From::Rx(path), name, &mut vec![], &mut Forwarding::default()).print() }

    /// A type this module writes.
    pub(crate) fn written(&self, t: &str) -> TypeAt<'s> { TypeAt { text: t.to_string(), names: self.own.clone() } }
    /// The one type `t` is beside `null` and `undefined`, past the names of aliases (one with no parameters, of this module
    /// or a TypeScript file it imports from) and past a type parameter's constraint. `None`: not read here.
    fn resolved(&self, t: &TypeAt<'s>, depth: usize) -> Option<TypeAt<'s>> {
        if depth > 16 { return None; }
        let ty = crate::ty::parse(&t.text)?;
        let m = ty.present()?;
        let at = |text: &str, names: &std::rc::Rc<Names<'s>>| TypeAt { text: text.to_string(), names: names.clone() };
        let crate::ty::Kind::Name(n, args) = &m.k else { return Some(at(m.text, &t.names)) };
        if !args.is_empty() { return Some(at(m.text, &t.names)); }
        let (names, body) = self.defined(n, &t.names)?;
        if let Some(body) = body { return self.resolved(&at(&body?, &names), depth + 1); }
        Some(at(m.text, &names))
    }
    /// Where the type name `n` is declared, with what it stands for there: an alias's body or a type parameter's constraint
    /// (`Some(None)`: neither can be read here; `None`: it is no such name). `None` in all: an import not followed here.
    #[allow(clippy::type_complexity)]
    fn defined(&self, n: &str, names: &std::rc::Rc<Names<'s>>) -> Option<(std::rc::Rc<Names<'s>>, Option<Option<String>>)> {
        let (mut names, mut name) = (names.clone(), n);
        if let Some(&(there, from)) = names.imports.get(name) {
            let From::Js(p) = from else { return None };
            names = self.file(p, || js_names(p, self.declarations.get(p).map_or(&[][..], |d| d)));
            name = there;
        }
        let body = match (names.types.get(name).map(Vec::as_slice), names.tparams.get(name).map(Vec::as_slice)) {
            (Some([d]), _) if d.params.is_empty() => Some(Some(d.body.to_string())),
            (Some(_), _) => Some(None),
            (None, Some([Some(c)])) => Some(Some(c.clone())),
            (None, Some(_)) => Some(None),
            (None, None) => None,
        };
        Some((names, body))
    }
    /// Whether every value of the type `t` is a list or a primitive, whatever a list holds: a list method called on one is
    /// the built-in.
    pub(crate) fn listed(&self, t: &TypeAt<'s>) -> bool {
        use crate::ty::Kind;
        self.resolved(t, 0).is_some_and(|t| crate::ty::parse(&t.text).is_some_and(|ty| match &ty.bare().k {
            Kind::Array(_) | Kind::Tuple(_) => true,
            Kind::Name(n, args) => matches!(*n, "Array" | "ReadonlyArray") && !args.is_empty() || matches!(*n, "string" | "number" | "boolean"),
            _ => false,
        }))
    }
    /// Whether every value of the type `t` is a string, a number or a boolean (beside `null` and `undefined`): it holds
    /// nothing, whatever TypeScript was given. A record or a list may be a wider value.
    pub(crate) fn scalar(&self, t: &TypeAt<'s>) -> bool { self.scalar_at(&t.text, &t.names, 0) }
    fn scalar_at(&self, text: &str, names: &std::rc::Rc<Names<'s>>, depth: usize) -> bool {
        use crate::ty::Kind;
        let Some(ty) = crate::ty::parse(text).filter(|_| depth <= 16) else { return false };
        let ty = ty.bare();
        match &ty.k {
            Kind::Union(ts) => ts.iter().all(|m| self.scalar_at(m.text, names, depth + 1)),
            Kind::Name("string" | "number" | "boolean" | "null" | "undefined" | "true" | "false", args) if args.is_empty() => true,
            // another module's, as its signature prints it: strings and numbers (`"data":["=*"]`)
            Kind::Name(n, args) if args.is_empty() && matches!(names.imports.get(n), Some((_, From::Rx(_)))) => {
                let Some(&(there, From::Rx(p))) = names.imports.get(n) else { return false };
                self.exported_by(p, there).is_some_and(|d| !d.is_empty() && d.iter().all(|k| k.starts_with('=')))
            }
            Kind::Name(n, args) if args.is_empty() => matches!(self.defined(n, names), Some((at, Some(Some(body)))) if self.scalar_at(&body, &at, depth + 1)),
            // a literal's type
            Kind::Other => ty.text.starts_with(['"', '\'', '-']) || ty.text.starts_with(|c: char| c.is_ascii_digit()),
            _ => false,
        }
    }
    /// Whether two types say the same of a value's methods.
    pub(crate) fn alike(&self, a: &TypeAt<'s>, b: &TypeAt<'s>) -> bool {
        self.listed(a) && self.listed(b) || a.text == b.text && a.names.file == b.names.file
    }
    /// The type of a list's item (`*`), or of a record's field.
    pub(crate) fn part(&self, t: &TypeAt<'s>, key: &str) -> Option<TypeAt<'s>> {
        use crate::ty::Kind;
        let t = self.resolved(t, 0)?;
        let ty = crate::ty::parse(&t.text)?;
        let text = match &ty.bare().k {
            Kind::Array(x) if key == "*" => x.text.to_string(),
            Kind::Name("Array" | "ReadonlyArray", args) if key == "*" => args.first()?.text.to_string(),
            Kind::Rec(_) => ty.fields()?.into_iter().find(|f| f.0 == key)?.1,
            _ => return None,
        };
        Some(TypeAt { text, names: t.names })
    }

    fn file(&self, path: &str, names: impl FnOnce() -> Names<'s>) -> std::rc::Rc<Names<'s>> {
        self.files.borrow_mut().entry(path.to_string()).or_insert_with(|| names().into()).clone()
    }
    /// What a file exports as `name`. A generic type's parameters are data there: an importer asks it of each argument.
    fn from(&self, from: From<'s>, name: &str, active: &mut Vec<Active>, via: &mut Forwarding<'s>) -> Shape {
        let names = match from {
            From::Unknown => return Shape::Open,
            From::Rx(p) => match self.programs.and_then(|ps| ps.get(p)) {
                Some(m) => self.file(p, || module_names(p, &m.decls)),
                None => return Shape::read(self.sigs.get(p).and_then(|s| s.types.get(name).or(match s.exports.get(name) { Some(ExportSig::Type { views }) => Some(views), _ => None })).and_then(|v| v.data.as_ref())),
            },
            From::Js(p) => match self.declarations.get(p) { Some(ds) => self.file(p, || js_names(p, ds)), None => return Shape::Open },
        };
        // An alias loop declares no type (MO-5). Keep the path across
        // local re-exports too. Reading a declaration starts a fresh path
        // and checks for recursion in the type itself via `active`.
        let key = (from, name.to_string());
        if via.path.contains(&key) { via.cuts += 1; return Shape::Open; }
        let start = self.fuel.get();
        if let Some((printed, cost)) = via.memo.as_ref().and_then(|m| m.get(&key)) {
            if *cost <= start {
                self.fuel.set(start - cost);
                return Shape::read(printed.as_ref());
            }
        }
        let mark = via.cuts;
        via.path.push(key);
        let printed = self.given(&names, name, active, via).print();
        let key = via.path.pop().unwrap();
        // A partial read spends all remaining fuel. Its positive
        // cost cannot fit again, and zero-start reads stay at zero.
        let left = self.fuel.get();
        if mark == via.cuts {
            if let Some(m) = &mut via.memo { m.insert(key, (printed.clone(), start - left)); }
        }
        Shape::read(printed.as_ref())
    }
    fn given(&self, names: &std::rc::Rc<Names<'s>>, name: &str, active: &mut Vec<Active>, via: &mut Forwarding<'s>) -> Shape {
        #[cfg(test)]
        super::tests::EXPORTS.set(super::tests::EXPORTS.get() + 1);
        if let Some(&(n, from)) = names.exports.get(name) {
            return match from { Some(f) => self.from(f, n, active, via), None => self.named(names, n, None, active, via) };
        }
        if names.stars.len() > 1 { via.memo.get_or_insert_with(Default::default); }
        let stars: Vec<_> = names.stars.iter().map(|&f| self.from(f, name, active, via)).filter(|s| *s != Shape::Open).collect();
        if stars.is_empty() { Shape::Open } else { Shape::either(stars) }
    }
    /// The type `name` in a file, given its arguments (`None`: as it is exported).
    fn named(&self, names: &std::rc::Rc<Names<'s>>, name: &str, args: Option<&[Shape]>, active: &mut Vec<Active>, via: &mut Forwarding<'s>) -> Shape {
        let given = args.is_none_or(|a| a.iter().all(Shape::data));
        let mut out: Vec<Shape> = vec![];
        if let Some(defs) = names.types.get(name) { out.push(self.declared(names, name, defs, args, active)); }
        // an import's own parameters are data where it is read
        if let Some(&(n, from)) = names.imports.get(name) { out.push(if given { self.from(from, n, active, via) } else { Shape::Open }); }
        let typed = self.typed.get();
        if names.classes.contains(name) { out.push(Shape::when(typed)); }
        // a type parameter is what it is given, which may have more than its constraint says unless that is a primitive
        if let Some(cs) = names.tparams.get(name) {
            out.extend(cs.iter().map(|c| match c.as_deref().map(|c| self.read(c, names, vec![], active, false)) { Some(s @ (Shape::Keys(_) | Shape::Prim)) => s, _ => Shape::when(typed) }));
        }
        if !out.is_empty() { return Shape::either(out); }
        // TypeScript gives neither where another type is asked, as it does `any`
        if typed && matches!(name, "unknown" | "object") { return Shape::Data; }
        builtin(name, args.unwrap_or_default())
    }
    /// A type declared in a file. One that reaches itself is data if it is with itself taken as data.
    fn declared(&self, names: &std::rc::Rc<Names<'s>>, name: &str, defs: &[Def<'s>], args: Option<&[Shape]>, active: &mut Vec<Active>) -> Shape {
        let given = args.is_none_or(|a| a.iter().all(Shape::data));
        if let Some(a) = active.iter_mut().find(|a| a.name == name && a.file == names.file) {
            a.met = true;
            return Shape::when(a.data && given);
        }
        for data in [true, false] {
            active.push(Active { file: names.file.clone(), name: name.to_string(), data, met: false });
            let mut out: Option<Shape> = None;
            for d in defs {
                let mut bound = vec![];
                let mut known = true;
                for (i, (p, default)) in d.params.iter().enumerate() {
                    let preset = |active: &mut Vec<Active>| default.as_deref().map_or(Shape::Open, |t| self.read(t, names, bound.clone(), active, false));
                    let s = match args {
                        Some(a) => a.get(i).cloned().unwrap_or_else(|| preset(active)),
                        None => { known &= default.is_none() || preset(active).data(); Shape::Data }
                    };
                    bound.push((p.clone(), s));
                }
                let s = if known { self.read(d.body, names, bound, active, d.interface) } else { Shape::Open };
                out = Some(match out { Some(o) => o.both(s), None => s });
            }
            let (met, out) = (active.pop().is_some_and(|a| a.met), out.unwrap_or(Shape::Open));
            if !met || out.data() { return out; }
        }
        Shape::Open
    }
    fn read(&self, text: &str, names: &std::rc::Rc<Names<'s>>, bound: Vec<(String, Shape)>, active: &mut Vec<Active>, interface: bool) -> Shape {
        let toks = tokens(text);
        if active.len() > 64 || toks.len() > self.fuel.get() { self.fuel.set(0); return Shape::Open; }
        self.fuel.set(self.fuel.get() - toks.len());
        let mut r = Reader { scope: self, names, toks: &toks, i: 0, bound, active, infer: false, choosing: true, depth: 0 };
        let shape = if interface { r.interface() } else { r.ty() };
        shape.filter(|_| r.i == toks.len()).unwrap_or(Shape::Open)
    }
}
/// A type being read: whether it is taken as data where it reaches itself, and whether it did.
struct Active { file: String, name: String, data: bool, met: bool }

/// A type nothing here declares.
fn builtin(name: &str, args: &[Shape]) -> Shape {
    let arg = |i: usize| args.get(i).cloned().unwrap_or(Shape::Open);
    let all = args.iter().all(Shape::data);
    match name {
        "string" | "number" | "symbol" | "PropertyKey" => Shape::Keys(vec![("*".into(), false)]),
        "Uppercase" | "Lowercase" | "Capitalize" | "Uncapitalize" if all => Shape::Keys(vec![("*".into(), false)]),
        "boolean" | "bigint" | "null" | "undefined" | "void" | "true" | "false" => Shape::Prim,
        "never" => Shape::Keys(vec![]),
        "Array" | "ReadonlyArray" | "Set" | "ReadonlySet" | "Promise" | "PromiseLike" | "Map" | "ReadonlyMap" => Shape::when(!args.is_empty() && all),
        "Awaited" | "Readonly" | "NonNullable" => arg(0),
        "Record" => arg(0).mapped(arg(1).data(), None),
        "Partial" => arg(0).optional(true),
        "Required" => arg(0).optional(false),
        "Pick" => arg(0).part(&arg(1), true),
        "Omit" => arg(0).part(&arg(1), false),
        "Extract" => arg(0).choose(&arg(1), true),
        "Exclude" => arg(0).choose(&arg(1), false),
        _ => Shape::when(all && (PLATFORM.contains(&name) || name.ends_with("Element") && ["HTML", "SVG", "MathML"].iter().any(|p| name.starts_with(p)))),
    }
}

/// TypeScript's type grammar, read as the shape it says.
struct Reader<'r, 's> {
    scope: &'r TypeScope<'s>,
    names: &'r std::rc::Rc<Names<'s>>,
    toks: &'r [Tok<'r>],
    i: usize,
    bound: Vec<(String, Shape)>,
    active: &'r mut Vec<Active>,
    /// whether what `infer` names is a part of data
    infer: bool,
    /// whether `extends` here starts a conditional type
    choosing: bool,
    depth: usize,
}
impl<'r> Reader<'r, '_> {
    fn s(&self, k: usize) -> &'r str { self.toks.get(self.i + k).map_or("", |t| t.s) }
    fn eat(&mut self, s: &str) -> bool { let yes = self.s(0) == s; self.i += yes as usize; yes }
    fn need(&mut self, s: &str) -> Option<()> { self.eat(s).then_some(()) }
    fn word(&self, k: usize) -> bool { self.toks.get(self.i + k).is_some_and(Tok::word) }
    /// Past what the bracket here opens.
    fn skip(&mut self) -> Option<()> {
        let mut depth = 0;
        while self.i < self.toks.len() {
            depth += matches!(self.s(0), "(" | "[" | "{" | "<") as i32 - matches!(self.s(0), ")" | "]" | "}" | ">") as i32;
            self.i += 1;
            if depth == 0 { return Some(()); }
        }
        None
    }
    fn ty(&mut self) -> Option<Shape> {
        self.depth += 1;
        if self.depth > 100 { return None; }
        let out = self.ty_here();
        self.depth -= 1;
        out
    }
    fn ty_here(&mut self) -> Option<Shape> {
        if let Some(f) = self.function() { return Some(f); }
        let a = self.among("|")?;
        if !self.choosing || !self.eat("extends") { return Some(a); }
        let n = self.bound.len();
        let (infer, choosing) = (std::mem::replace(&mut self.infer, a.data()), std::mem::replace(&mut self.choosing, false));
        self.among("|")?;
        (self.infer, self.choosing) = (infer, choosing);
        self.need("?")?;
        let t = self.ty()?;
        self.bound.truncate(n);
        self.need(":")?;
        let f = self.ty()?;
        Some(if t == f { t } else { Shape::either(vec![t, f]) })
    }
    fn among(&mut self, op: &str) -> Option<Shape> {
        self.eat(op);
        let mut xs = vec![];
        loop {
            xs.push(if op == "|" { self.among("&")? } else { self.operator()? });
            if !self.eat(op) { break; }
        }
        Some(if op == "|" { Shape::either(xs) } else { xs.into_iter().reduce(Shape::both)? })
    }
    /// Past a function type here: `(…) => T`, `<T>(…) => T`, `new (…) => T`.
    fn function(&mut self) -> Option<Shape> {
        let start = self.i;
        self.eat("abstract");
        let ctor = self.eat("new");
        if self.s(0) == "<" { self.skip()?; }
        if self.s(0) == "(" {
            self.skip()?;
            if self.eat("=>") { return self.answer().map(|known| Shape::when(known)); }
        }
        if !ctor { self.i = start; }
        None
    }
    /// Past what a function answers: a type, or `x is T`, `asserts x is T`. Whether the function is `typed`: no data otherwise.
    fn answer(&mut self) -> Option<bool> {
        let typed = self.scope.typed.get();
        if self.s(0) == "asserts" && self.word(1) { self.i += 2; return if self.eat("is") { self.ty().map(|_| typed) } else { Some(typed) }; }
        if self.s(1) == "is" { self.i += 2; }
        self.ty().map(|t| typed && (t.data() || t.fields().is_some()))
    }
    fn operator(&mut self) -> Option<Shape> {
        if let Some(f) = self.function() { return Some(f); }
        if self.eat("readonly") { return self.operator(); }
        if self.eat("keyof") { return self.operator().map(Shape::keys); }
        if self.s(0) == "unique" && self.s(1) == "symbol" { self.i += 2; return Some(Shape::Prim); }
        if self.s(0) == "infer" && self.word(1) && self.s(1) != "extends" {
            let part = Shape::when(self.infer);
            self.bound.push((self.s(1).to_string(), part.clone()));
            self.i += 2;
            if self.eat("extends") { self.among("|")?; }
            return Some(part);
        }
        let mut a = self.primary()?;
        while self.s(0) == "[" && !self.toks[self.i].nl {
            self.i += 1;
            a = if self.eat("]") { Shape::when(a.data()) } else {
                let number = self.s(0) == "number" && self.s(1) == "]";
                let choosing = std::mem::replace(&mut self.choosing, true);
                let k = self.ty()?;
                self.choosing = choosing;
                self.need("]")?;
                a.at(&k, number)
            };
        }
        Some(a)
    }
    fn primary(&mut self) -> Option<Shape> {
        let choosing = std::mem::replace(&mut self.choosing, true);
        let out = self.primary_here();
        self.choosing = choosing;
        out
    }
    fn primary_here(&mut self) -> Option<Shape> {
        let t = *self.toks.get(self.i)?;
        self.i += 1;
        match t.s {
            "(" => { let x = self.ty()?; self.need(")")?; Some(x) }
            "[" => {
                let mut data = true;
                while !self.eat("]") {
                    self.eat("...");
                    if self.word(0) && (self.s(1) == ":" || self.s(1) == "?" && self.s(2) == ":") { self.i += 1; self.eat("?"); self.i += 1; }
                    data &= self.ty()?.data();
                    self.eat("?");
                    if !self.eat(",") { self.need("]")?; break; }
                }
                Some(Shape::when(data))
            }
            "{" => self.record(),
            "-" => { let n = self.toks.get(self.i)?.number(); self.i += 1; n.then_some(Shape::Prim) }
            _ if t.quoted() => {
                let inner = t.s.get(1..t.s.len() - 1)?;
                if t.s.starts_with('`') && inner.contains("${") { return Some(Shape::Keys(vec![("*".into(), false)])); }
                Some(if inner.contains(['\\', '?', '=', '*']) { Shape::Prim } else { Shape::Keys(vec![(inner.to_string(), false)]) })
            }
            _ if t.number() => Some(Shape::Keys(vec![(t.s.to_string(), false)])),
            _ if !t.word() || matches!(t.s, "extends" | "new" | "is" | "in" | "as") => None,
            _ => {
                // `typeof x`, `import("m").T`, `NS.T`: not read
                let mut known = !matches!(t.s, "typeof" | "import" | "this");
                if t.s == "typeof" { self.i += 1; }
                if self.s(0) == "(" && !known { self.skip()?; }
                while self.eat(".") { known = false; self.i += 1; }
                let mut args = vec![];
                if self.s(0) == "<" && !self.toks[self.i].nl {
                    self.i += 1;
                    while !self.eat(">") { args.push(self.ty()?); if !self.eat(",") { self.need(">")?; break; } }
                }
                if !known { return Some(Shape::Open); }
                if let Some((_, s)) = self.bound.iter().rev().find(|b| b.0 == t.s) { return Some(s.clone()); }
                Some(self.scope.named(self.names, t.s, Some(&args), self.active, &mut Forwarding::default()))
            }
        }
    }
    /// What an interface extends, and its record.
    fn interface(&mut self) -> Option<Shape> {
        let mut out: Option<Shape> = None;
        loop {
            let last = self.s(0) == "{";
            let s = self.primary()?;
            out = Some(match out { Some(o) => o.both(s), None => s });
            if last { return out; }
            self.eat(",");
        }
    }
    /// The members after `{`.
    fn record(&mut self) -> Option<Shape> {
        // a mapped type, `{ readonly [K in T as U]-?: V }`
        let start = self.i;
        if matches!(self.s(0), "+" | "-") { self.i += 1; }
        self.eat("readonly");
        if self.s(0) == "[" && self.word(1) && self.s(2) == "in" {
            let name = self.s(1).to_string();
            self.i += 3;
            let mut keys = self.ty()?;
            self.bound.push((name, keys.clone()));
            if self.eat("as") { self.ty()?; keys = Shape::Open; }
            self.need("]")?;
            let optional = if self.eat("-?") { Some(false) } else { (self.eat("?") || self.eat("+?")).then_some(true) };
            let value = if self.eat(":") { self.ty()? } else { Shape::Open };
            self.bound.pop();
            self.eat(";"); self.eat(",");
            self.need("}")?;
            return Some(keys.mapped(value.data(), optional));
        }
        self.i = start;
        let (mut fields, mut callable): (Vec<Field>, bool) = (vec![], false);
        while !self.eat("}") {
            if self.s(0) == "readonly" && !matches!(self.s(1), ":" | "?" | "(" | "," | ";" | "}" | "<") { self.i += 1; }
            if matches!(self.s(0), "get" | "set") && !matches!(self.s(1), ":" | "?" | "(" | "," | ";" | "}" | "<") { self.i += 1; }
            let call = matches!(self.s(0), "(" | "<") || self.s(0) == "new" && matches!(self.s(1), "(" | "<");
            let mut name = String::new();
            if call { callable = true; self.eat("new"); }
            else if self.s(0) == "[" {
                // an index signature, or a computed name
                let index = self.word(1) && self.s(2) == ":";
                name = if index { "*".into() } else { self.s(1).trim_matches(['"', '\'']).to_string() };
                self.skip()?;
            } else {
                let t = self.toks.get(self.i).filter(|t| t.word() || t.quoted() || t.number())?;
                name = t.s.trim_matches(['"', '\'']).to_string();
                self.i += 1;
            }
            let optional = self.eat("?");
            let data = if matches!(self.s(0), "(" | "<") {
                if self.s(0) == "<" { self.skip()?; }
                if self.s(0) != "(" { return None; }
                self.skip()?;
                self.eat(":") && self.answer()?
            } else if self.eat(":") { self.ty()?.data() } else { false };
            // a field written twice is both
            if !call { fields.push(Field { name, optional, data }); }
            if !(self.eat(",") || self.eat(";") || self.toks.get(self.i).is_some_and(|t| t.nl) || self.s(0) == "}") { return None; }
        }
        Some(if callable { Shape::when(self.scope.typed.get() && fields.iter().all(|f| f.data)) } else { Shape::Rec(fields) })
    }
}
