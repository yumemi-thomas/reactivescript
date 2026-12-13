//! `pure` read a second way (DESIGN.md, *Summaries: who owns what is written*): where the reading of the call (eval.rs)
//! stops, every function of the graph is summarised by what its own code is — what it calls, what it writes and who owns
//! that, what it reads of a module's state, what it names of the world — and the summaries are composed from the export
//! down. A call is **quiet** when it writes nothing that was there before it and names no capability; it is
//! **determined** when what it reads besides its arguments is written by nothing after the modules have loaded. `pure` is
//! both, of the call and of every function the call answers (MO-10b reads those as reads, called anywhere). Whatever is not
//! listed here refuses, and the refusal says what and where.
use super::constant::{reserved, static_key, unwrap};
use super::eval::{Ty, Types};
use super::graph::{each_binding, Modules, Origin};
use super::resolve::Host;
use oxc_ast::{ast::*, AstKind};
use oxc_semantic::NodeId;
use oxc_span::GetSpan;
use oxc_syntax::symbol::SymbolId;
use std::cell::RefCell;
use std::collections::{BTreeSet, HashMap, HashSet};

/// Why there is no proof: what, and where (a module of the graph, an offset in it).
#[derive(Clone, Debug)]
pub struct No { pub why: String, pub module: usize, pub at: u32 }
fn no(module: usize, at: u32, why: impl Into<String>) -> No { No { why: why.into(), module, at } }
/// What a proof rests on: how many functions the call runs, how many it answers, which rules it used.
#[derive(Clone, Debug, Default)]
pub struct Shown { pub called: usize, pub answered: usize, pub rules: BTreeSet<&'static str> }

type Fid = usize;
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug, PartialOrd, Ord)]
enum Recv { Param(usize), This }

/// A function of the graph, or a module's own code (`node: None`).
struct Fun {
    module: usize,
    node: Option<NodeId>,
    /// A class's constructor: its `this` is what `new` made.
    ctor: bool,
    arrow: bool,
    parent: Option<Fid>,
    params: Vec<Vec<SymbolId>>,
    calls: Vec<NodeId>,
    news: Vec<NodeId>,
    members: Vec<NodeId>,
    idents: Vec<NodeId>,
    thises: Vec<NodeId>,
    converts: bool,
    iterates: bool,
    /// An object literal's properties and spreads.
    literals: Vec<NodeId>,
    nested: Vec<Fid>,
    unread: Option<(String, u32)>,
}

/// One check: the function asked about, what the row says its parameters are (the export's alone), and the calls around it.
struct Ctx<'t> { #[allow(dead_code)] tys: Option<&'t Types>, /** the export asked about, and what its row types its parameters */ root: Fid, root_types: Vec<u32>, entry: Fid, #[allow(dead_code)] types: Vec<u32>, /** what the call runs */ called: HashSet<Fid>, /** the calls that made the function asked about */ outer: HashSet<Fid>, names: RefCell<Option<(bool, HashSet<String>)>>, fresh_memo: RefCell<HashMap<(Fid, SymbolId), bool>>, ret_memo: RefCell<HashMap<Fid, bool>> }


pub struct Own<'m, 'a, 'r> {
    mods: &'m Modules<'a, 'r>,
    h: Host,
    hi: usize,
    funs: Vec<Fun>,
    by_node: HashMap<(usize, NodeId), Fid>,
    init: HashMap<usize, Fid>,
    /// Functions stored under a property's name (`*`: a computed one; `@@iterator`, `@@toPrimitive`: a symbol's).
    by_prop: HashMap<String, Vec<Fid>>,
    getters: HashMap<String, Vec<Fid>>,
    setters: HashMap<String, Vec<Fid>>,
    /// Functions taken as values: what a call of something not known may run.
    values: Vec<Fid>,
    value_set: HashSet<Fid>,
    /// A class by its node: its constructor, and why `new` of it is not read.
    classes: HashMap<(usize, NodeId), (Option<Fid>, Option<String>, Vec<Fid>)>,
    /// What the modules' own code runs as they load.
    at_load: HashSet<Fid>,
    /// Names a prototype holds data under (`C.prototype.k = v`): no instance's field of that name is the call's own.
    proto_data: HashSet<String>,
    /// …and those of them a function writes, after the modules load.
    proto_live: HashSet<String>,
    /// The symbols an entry of the package hands out: whoever imports them may change them.
    public: HashSet<(usize, SymbolId)>,
    this_writes: RefCell<Option<HashSet<Fid>>>,
    frozen_memo: RefCell<HashMap<(usize, SymbolId), Result<&'static str, No>>>,
    answered_memo: RefCell<HashMap<Fid, Option<Result<(), No>>>>,
    rules: RefCell<BTreeSet<&'static str>>,
    /// The call converts what a list it made holds: every value it puts in a list is converted.
    items: std::cell::Cell<bool>,
    /// MO-15f: the call asked about is read for **quiet** alone (`reads`): what it reads of the world (the clock, the host's
    /// locale and zone, a stored value, chance) and state written after the modules load are allowed — what it writes is
    /// not. Set while the export's own call is read; what the call answers is read for `pure` (it may be called anywhere).
    quiet: std::cell::Cell<bool>,
}

/// The global names that are the language's own (what of each does something is said where it is called).
const SAFE: &[&str] = &["undefined", "NaN", "Infinity", "Object", "Array", "String", "Number", "Boolean", "BigInt", "Symbol", "Math", "JSON", "Map", "Set", "WeakMap", "WeakSet", "RegExp", "Error", "TypeError", "RangeError", "SyntaxError", "ReferenceError", "EvalError", "URIError", "AggregateError", "parseInt", "parseFloat", "isNaN", "isFinite", "encodeURIComponent", "decodeURIComponent", "encodeURI", "decodeURI", "Uint8Array", "Uint16Array", "Uint32Array", "Int8Array", "Int16Array", "Int32Array", "Float32Array", "Float64Array", "Uint8ClampedArray", "BigInt64Array", "BigUint64Array", "ArrayBuffer", "DataView", "TextEncoder", "TextDecoder", "structuredClone", "atob", "btoa"];
/// What a global that is not the language's is: named in a refusal.
fn capability(n: &str) -> &'static str {
    match n {
        "Date" | "performance" => "the clock",
        "crypto" => "chance",
        "setTimeout" | "setInterval" | "clearTimeout" | "clearInterval" | "requestAnimationFrame" | "cancelAnimationFrame" | "queueMicrotask" | "requestIdleCallback" | "cancelIdleCallback" | "setImmediate" | "MessageChannel" | "Promise" => "a later turn",
        "console" => "the console",
        "Intl" | "navigator" => "where it runs: the host's locale, zone or browser",
        "globalThis" | "window" | "self" | "global" => "the global object",
        "localStorage" | "sessionStorage" | "indexedDB" | "caches" | "cookieStore" => "storage",
        "fetch" | "XMLHttpRequest" | "WebSocket" | "EventSource" | "Request" | "Response" | "Headers" | "URL" | "URLSearchParams" => "the network",
        "eval" | "Function" => "code made of text",
        "process" | "require" | "module" | "exports" | "define" | "Deno" | "Bun" | "Buffer" | "location" | "history" => "the environment",
        "Proxy" | "Reflect" => "a proxy",
        "WeakRef" | "FinalizationRegistry" => "the garbage collector",
        "Atomics" | "SharedArrayBuffer" => "shared memory",
        "document" | "Element" | "HTMLElement" | "Node" | "DOMParser" | "MutationObserver" | "ResizeObserver" | "IntersectionObserver" | "getComputedStyle" | "matchMedia" => "the page",
        _ => "a name the language does not define",
    }
}
/// MO-15f: the world's names a quiet call may read, and how — each answers what nothing of the program's wrote, and writes
/// nothing: the clock (`Date`, `performance.now()`), the host's locale and zone (`Intl`'s formatters, `navigator.language`),
/// a stored value (`localStorage.getItem(…)`), chance (`Math.random()`). Any other use of the name refuses as before.
fn world_read(n: &str, member: Option<&str>, called: bool, written: bool) -> bool {
    if written { return false; }
    match (n, member) {
        ("Date", _) => true,
        ("Intl", Some(_)) => true,
        ("performance", Some("now")) => called,
        ("navigator", Some("language" | "languages")) => !called,
        ("localStorage" | "sessionStorage", Some("getItem" | "key")) => called,
        _ => false,
    }
}
/// …the methods of what those make (a Date, an Intl formatter) that only answer: read as the language's in a quiet call.
const QUIET_PRIM: &[&str] = &["getTime", "getDate", "getDay", "getFullYear", "getHours", "getMilliseconds", "getMinutes", "getMonth", "getSeconds", "getTimezoneOffset", "getUTCDate", "getUTCDay", "getUTCFullYear", "getUTCHours", "getUTCMilliseconds", "getUTCMinutes", "getUTCMonth", "getUTCSeconds", "getYear", "toISOString", "toJSON", "toDateString", "toTimeString", "toLocaleString", "toLocaleDateString", "toLocaleTimeString", "toUTCString", "toGMTString", "localeCompare", "format", "formatRange", "compare", "select", "selectRange"];
/// …the statics of those names that only answer.
fn quiet_static(ns: &str, n: &str) -> Option<Ans> {
    Some(match (ns, n) {
        ("Date", "now" | "parse" | "UTC") | ("performance", "now") | ("localStorage" | "sessionStorage", "getItem" | "key") | ("Math", "random") => Ans::Prim,
        ("Intl", "getCanonicalLocales" | "supportedValuesOf") => Ans::Fresh,
        _ => return None,
    })
}
/// The built-ins' methods that write what they are called on.
const MUTATES: &[&str] = &["push", "pop", "shift", "unshift", "splice", "sort", "reverse", "fill", "copyWithin", "set", "add", "delete", "clear", "setDate", "setFullYear", "setHours", "setMilliseconds", "setMinutes", "setMonth", "setSeconds", "setTime", "setUTCDate", "setUTCFullYear", "setUTCHours", "setUTCMilliseconds", "setUTCMinutes", "setUTCMonth", "setUTCSeconds", "setYear", "compile"];
/// …that call the function they are given, before they answer.
const CALLS_BACK: &[&str] = &["map", "forEach", "filter", "find", "findIndex", "findLast", "findLastIndex", "some", "every", "reduce", "reduceRight", "flatMap", "sort", "toSorted", "replace", "replaceAll"];
/// …that answer a new list or string.
const FRESH: &[&str] = &["slice", "map", "filter", "concat", "flat", "flatMap", "toSorted", "toReversed", "toSpliced", "with", "split", "match", "matchAll", "exec", "keys", "values", "entries"];
/// …that answer a primitive and write nothing.
const PRIM: &[&str] = &["includes", "indexOf", "lastIndexOf", "join", "findIndex", "findLastIndex", "some", "every", "charAt", "charCodeAt", "codePointAt", "endsWith", "startsWith", "normalize", "padEnd", "padStart", "repeat", "substring", "substr", "toLowerCase", "toUpperCase", "trim", "trimStart", "trimEnd", "trimLeft", "trimRight", "replace", "replaceAll", "search", "toFixed", "toPrecision", "toExponential", "has", "test", "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable", "toString", "isWellFormed", "toWellFormed"];
/// …that answer what the receiver holds.
const ITEM: &[&str] = &["at", "find", "findLast", "reduce", "reduceRight", "get", "next", "valueOf"];
fn builtin_method(n: &str) -> bool { MUTATES.contains(&n) || CALLS_BACK.contains(&n) || FRESH.contains(&n) || PRIM.contains(&n) || ITEM.contains(&n) || n == "forEach" }
/// A method whose answer is the host's: its zone, its locale.
fn host_method(n: &str) -> bool { n.starts_with("toLocale") || matches!(n, "localeCompare" | "getTimezoneOffset" | "getDate" | "getDay" | "getFullYear" | "getHours" | "getMinutes" | "getMonth" | "getSeconds" | "getMilliseconds" | "getYear" | "toDateString" | "toTimeString") }
#[derive(Clone, Copy, PartialEq)]
enum Ans { Prim, Fresh, Other }
/// The statics of the language's namespaces that only compute, and what they answer.
fn builtin_static(ns: &str, n: &str) -> Option<Ans> {
    Some(match (ns, n) {
        ("Math", "random") => return None,
        ("Math", _) => Ans::Prim,
        ("JSON", "stringify") => Ans::Prim,
        ("JSON", "parse") => Ans::Fresh,
        ("Object", "keys" | "values" | "entries" | "fromEntries" | "getOwnPropertyNames" | "getOwnPropertySymbols") => Ans::Fresh,
        ("Object", "is" | "hasOwn" | "isFrozen" | "isSealed" | "isExtensible") => Ans::Prim,
        ("Object", "getPrototypeOf" | "getOwnPropertyDescriptor" | "getOwnPropertyDescriptors") => Ans::Other,
        ("Array", "isArray") => Ans::Prim,
        ("Array", "from" | "of") => Ans::Fresh,
        ("Number", "isFinite" | "isInteger" | "isNaN" | "isSafeInteger" | "parseFloat" | "parseInt") => Ans::Prim,
        ("String", "fromCharCode" | "fromCodePoint" | "raw") => Ans::Prim,
        ("Symbol", "for" | "keyFor") => Ans::Prim,
        ("ArrayBuffer", "isView") => Ans::Prim,
        _ => return None,
    })
}
/// `Object`'s statics that write their first argument.
fn object_writes(n: &str) -> bool { matches!(n, "assign" | "defineProperty" | "defineProperties" | "freeze" | "seal" | "preventExtensions" | "setPrototypeOf") }
fn builtin_ctor(n: &str) -> bool { matches!(n, "Object" | "Array" | "Map" | "Set" | "WeakMap" | "WeakSet" | "RegExp" | "Error" | "TypeError" | "RangeError" | "SyntaxError" | "ReferenceError" | "EvalError" | "URIError" | "AggregateError" | "Uint8Array" | "Uint16Array" | "Uint32Array" | "Int8Array" | "Int16Array" | "Int32Array" | "Float32Array" | "Float64Array" | "Uint8ClampedArray" | "BigInt64Array" | "BigUint64Array" | "ArrayBuffer" | "DataView" | "TextEncoder" | "TextDecoder") }
/// The language's functions a call of answers a primitive, or a new object (`Ans`).
fn builtin_call(n: &str) -> Option<Ans> {
    Some(match n {
        "String" | "Number" | "Boolean" | "BigInt" | "parseInt" | "parseFloat" | "isNaN" | "isFinite" | "encodeURIComponent" | "decodeURIComponent" | "encodeURI" | "decodeURI" | "atob" | "btoa" => Ans::Prim,
        "Array" | "structuredClone" | "Error" | "TypeError" | "RangeError" | "SyntaxError" | "ReferenceError" | "RegExp" => Ans::Fresh,
        "Object" => Ans::Other,
        _ => return None,
    })
}
fn key_name(k: &PropertyKey<'_>, computed: bool) -> String {
    if let Some(s) = static_key(k, computed) { return s; }
    if let PropertyKey::PrivateIdentifier(p) = k { return format!("#{}", p.name); }
    if let Some(Expression::StaticMemberExpression(m)) = k.as_expression().map(unwrap) {
        if matches!(&m.object, Expression::Identifier(i) if i.name == "Symbol") { return format!("@@{}", m.property.name); }
    }
    "*".into()
}
fn member_name(m: &MemberExpression) -> Option<String> {
    match m {
        MemberExpression::StaticMemberExpression(s) => Some(s.property.name.to_string()),
        MemberExpression::ComputedMemberExpression(c) => match unwrap(&c.expression) { Expression::StringLiteral(s) => Some(s.value.to_string()), _ => None },
        MemberExpression::PrivateFieldExpression(p) => Some(format!("#{}", p.field.name)),
    }
}
/// A chain of members down to what it starts from, and the names on the way (`None`: one is computed).
fn peel<'b, 'a>(e: &'b Expression<'a>) -> (&'b Expression<'a>, Vec<Option<String>>) {
    let mut path = vec![];
    let mut e = unwrap(e);
    loop {
        match e {
            Expression::ChainExpression(c) => match c.expression.as_member_expression() { Some(m) => { path.push(member_name(m)); e = unwrap(m.object()); } None => break },
            _ => match e.as_member_expression() { Some(m) => { path.push(member_name(m)); e = unwrap(m.object()); } None => break },
        }
    }
    path.reverse();
    (e, path)
}
enum Targets { Fns(Vec<Fid>), Wild, None }
#[derive(Clone)]
enum Callee { Fn(Fid), Class(usize, NodeId), Solid(String), Ns(usize), #[allow(dead_code)] Param(Fid, usize), Value, Unknown }

impl<'m, 'a, 'r> Own<'m, 'a, 'r> {
    /// Every function of every file a host loads, each read once.
    pub fn new(mods: &'m Modules<'a, 'r>, h: Host, hi: usize, entry: usize, files: &BTreeSet<usize>) -> Self {
        let mut o = Own { mods, h, hi, funs: vec![], by_node: HashMap::new(), init: HashMap::new(), by_prop: HashMap::new(), getters: HashMap::new(), setters: HashMap::new(), values: vec![], value_set: HashSet::new(), classes: HashMap::new(), at_load: HashSet::new(), proto_data: HashSet::new(), proto_live: HashSet::new(), public: HashSet::new(), this_writes: RefCell::new(None), frozen_memo: RefCell::new(HashMap::new()), answered_memo: RefCell::new(HashMap::new()), rules: RefCell::new(BTreeSet::new()), items: std::cell::Cell::new(false), quiet: std::cell::Cell::new(false) };
        for &mi in files { o.index(mi); }
        o.value_set = o.values.iter().copied().collect();
        let inits: Vec<Fid> = o.init.values().copied().collect();
        let mut load = HashSet::new();
        for i in inits { if let Ok(c) = o.reach_(i, false) { load.extend(c); } }
        o.at_load = load;
        // what the package's entries export, under any name: an importer may change it
        let entries = mods.package(h, hi, entry).unwrap_or_else(|_| vec![entry]);
        for e in entries { for n in mods.every_name(h, hi, e).unwrap_or_default() { if let Origin::Symbol(mj, sj) = mods.exported(h, hi, e, &n, &mut vec![]) { o.public.insert((mj, sj)); } } }
        o
    }
    fn blank(module: usize, node: Option<NodeId>, parent: Option<Fid>) -> Fun {
        Fun { module, node, ctor: false, arrow: false, parent, params: vec![], calls: vec![], news: vec![], members: vec![], idents: vec![], thises: vec![], converts: false, iterates: false, literals: vec![], nested: vec![], unread: None }
    }
    fn index(&mut self, mi: usize) {
        let m = self.mods.get(mi);
        let init = self.funs.len();
        self.funs.push(Self::blank(mi, None, None));
        self.init.insert(mi, init);
        if let Some(w) = m.banned { self.funs[init].unread = Some((w.to_string(), 0)); }
        for n in m.nodes.iter() {
            let id = n.id();
            let (params, arrow, generator, is_async) = match n.kind() {
                AstKind::Function(f) => (&f.params, false, f.generator, f.r#async),
                AstKind::ArrowFunctionExpression(f) => (&f.params, true, false, f.r#async),
                _ => continue,
            };
            let parent = m.function_of(id).map(|p| self.by_node[&(mi, p)]).unwrap_or(init);
            let fid = self.funs.len();
            let mut f = Self::blank(mi, Some(id), Some(parent));
            f.arrow = arrow;
            for p in &params.items { let mut v = vec![]; each_binding(&p.pattern, &mut |b| if let Some(s) = b.symbol_id.get() { v.push(s) }); f.params.push(v); }
            if let Some(r) = &params.rest { let mut v = vec![]; each_binding(&r.rest.argument, &mut |b| if let Some(s) = b.symbol_id.get() { v.push(s) }); f.params.push(v); }
            if generator { f.unread = Some(("it is a generator".into(), n.span().start)); }
            if is_async { f.unread = Some(("it is async: what it does after it waits is done later".into(), n.span().start)); }
            if let AstKind::MethodDefinition(d) = m.nodes.parent_kind(id) { if d.kind == MethodDefinitionKind::Constructor { f.ctor = true; } }
            self.funs.push(f);
            self.by_node.insert((mi, id), fid);
            self.funs[parent].nested.push(fid);
        }
        for n in m.nodes.iter() {
            let id = n.id();
            let owner = match m.function_of(id) { Some(p) => self.by_node[&(mi, p)], None => init };
            let at = n.span().start;
            let f = &mut self.funs[owner];
            let mut unread = |w: &str| { if f.unread.is_none() { f.unread = Some((w.to_string(), at)); } };
            match n.kind() {
                AstKind::CallExpression(c) => { f.calls.push(id); let root = match unwrap(&c.callee) { Expression::Identifier(i) => Some(i), e => e.as_member_expression().and_then(|me| if let Expression::Identifier(i) = unwrap(me.object()) { Some(i) } else { None }) }; if root.is_some_and(|i| m.symbol(i).is_none()) { f.converts = true; } }
                AstKind::TaggedTemplateExpression(_) => f.calls.push(id),
                AstKind::NewExpression(_) => f.news.push(id),
                AstKind::StaticMemberExpression(_) | AstKind::PrivateFieldExpression(_) => f.members.push(id),
                AstKind::ComputedMemberExpression(c) => { f.members.push(id); if !matches!(unwrap(&c.expression), Expression::NumericLiteral(_) | Expression::StringLiteral(_)) { f.converts = true; } }
                AstKind::IdentifierReference(i) => { if i.name == "arguments" && m.symbol(i).is_none() { unread("it reads `arguments`"); } f.idents.push(id); }
                AstKind::ThisExpression(_) => f.thises.push(id),
                AstKind::Super(_) => unread("it reads `super`"),
                AstKind::AwaitExpression(_) | AstKind::YieldExpression(_) => unread("it waits"),
                AstKind::WithStatement(_) => unread("a `with`"),
                AstKind::ImportMeta(_) | AstKind::NewTarget(_) => unread("`import.meta` or `new.target`"),
                AstKind::ImportExpression(_) => unread("an `import()`"),
                AstKind::ForOfStatement(x) => { if x.r#await { unread("a `for await`"); } f.iterates = true; }
                AstKind::ArrayPattern(_) | AstKind::ArrayAssignmentTarget(_) => f.iterates = true,
                AstKind::SpreadElement(_) => { if matches!(m.nodes.parent_kind(id), AstKind::ObjectExpression(_)) { f.literals.push(id); } else { f.iterates = true; } }
                AstKind::TemplateLiteral(t) => if !t.expressions.is_empty() && !matches!(m.nodes.parent_kind(id), AstKind::TaggedTemplateExpression(_)) { f.converts = true; },
                AstKind::BinaryExpression(b) => if !matches!(b.operator, BinaryOperator::StrictEquality | BinaryOperator::StrictInequality | BinaryOperator::Instanceof | BinaryOperator::In) { f.converts = true; },
                AstKind::UnaryExpression(u) => if matches!(u.operator, UnaryOperator::UnaryPlus | UnaryOperator::UnaryNegation | UnaryOperator::BitwiseNot) { f.converts = true; },
                AstKind::AssignmentExpression(a) => if !matches!(a.operator, AssignmentOperator::Assign | AssignmentOperator::LogicalAnd | AssignmentOperator::LogicalOr | AssignmentOperator::LogicalNullish) { f.converts = true; },
                AstKind::UpdateExpression(_) => f.converts = true,
                AstKind::ObjectProperty(p) => { if p.computed { f.converts = true; } f.literals.push(id); }
                AstKind::PropertyDefinition(d) => {
                    // (a field's value is computed as an instance is made, by code that is no function here)
                    if d.value.as_ref().is_some_and(|v| !matches!(unwrap(v), Expression::NumericLiteral(_) | Expression::StringLiteral(_) | Expression::BooleanLiteral(_) | Expression::NullLiteral(_))) { unread("a class field whose value is code"); }
                }
                AstKind::StaticBlock(_) | AstKind::AccessorProperty(_) | AstKind::Decorator(_) => unread("a class's static block, accessor or decorator"),
                _ => {}
            }
        }
        for n in m.nodes.iter() {
            let id = n.id();
            match n.kind() {
                AstKind::ObjectProperty(p) => {
                    let k = key_name(&p.key, p.computed);
                    let Some(g) = self.fn_of_expr(mi, &p.value) else { continue };
                    match k.as_str() { "get" => self.getters.entry("*".into()).or_default().push(g), "set" => self.setters.entry("*".into()).or_default().push(g), "value" => self.by_prop.entry("*".into()).or_default().push(g), _ => {} }
                    match p.kind { PropertyKind::Get => self.getters.entry(k).or_default().push(g), PropertyKind::Set => self.setters.entry(k).or_default().push(g), PropertyKind::Init => self.by_prop.entry(k).or_default().push(g) }
                }
                AstKind::MethodDefinition(d) => {
                    let Some(&g) = self.by_node.get(&(mi, d.value.node_id.get())) else { continue };
                    let k = key_name(&d.key, d.computed);
                    match d.kind { MethodDefinitionKind::Get => self.getters.entry(k).or_default().push(g), MethodDefinitionKind::Set => self.setters.entry(k).or_default().push(g), MethodDefinitionKind::Method => self.by_prop.entry(k).or_default().push(g), MethodDefinitionKind::Constructor => {} }
                }
                AstKind::AssignmentExpression(a) => {
                    let Some(t) = a.left.as_member_expression() else { continue };
                    let k = member_name(t).unwrap_or_else(|| "*".into());
                    if let Some(g) = self.fn_of_expr(mi, &a.right) { self.by_prop.entry(k.clone()).or_default().push(g); }
                    else if let Expression::StaticMemberExpression(p) = unwrap(t.object()) { if p.property.name == "prototype" { if m.function_of(id).is_some() { self.proto_live.insert(k.clone()); } self.proto_data.insert(k); } }
                }
                AstKind::Class(c) => {
                    let ctor = c.body.body.iter().find_map(|e| match e { ClassElement::MethodDefinition(d) if d.kind == MethodDefinitionKind::Constructor => self.by_node.get(&(mi, d.value.node_id.get())).copied(), _ => None });
                    let methods: Vec<Fid> = c.body.body.iter().filter_map(|e| match e { ClassElement::MethodDefinition(d) if d.kind != MethodDefinitionKind::Constructor => self.by_node.get(&(mi, d.value.node_id.get())).copied(), _ => None }).collect();
                    let code = c.body.body.iter().any(|e| match e { ClassElement::PropertyDefinition(d) => d.computed || d.value.as_ref().is_some_and(|v| !matches!(unwrap(v), Expression::NumericLiteral(_) | Expression::StringLiteral(_) | Expression::BooleanLiteral(_) | Expression::NullLiteral(_))), ClassElement::StaticBlock(_) | ClassElement::AccessorProperty(_) => true, ClassElement::MethodDefinition(d) => !d.decorators.is_empty(), _ => false }) || !c.decorators.is_empty();
                    let bad = if c.heritage.is_some() { Some("a class with a base".to_string()) } else if code { Some("a class whose fields are computed by code as it is made".to_string()) } else { None };
                    self.classes.insert((mi, id), (ctor, bad, methods));
                }
                _ => {}
            }
        }
        for n in m.nodes.iter() {
            let id = n.id();
            if !matches!(n.kind(), AstKind::Function(_) | AstKind::ArrowFunctionExpression(_)) { continue; }
            let fid = self.by_node[&(mi, id)];
            if !self.only_called(mi, id) { self.values.push(fid); }
        }
    }
    /// The function an expression is written as, or names.
    fn fn_of_expr(&self, mi: usize, e: &Expression) -> Option<Fid> {
        match unwrap(e) {
            Expression::FunctionExpression(f) => self.by_node.get(&(mi, f.node_id.get())).copied(),
            Expression::ArrowFunctionExpression(f) => self.by_node.get(&(mi, f.node_id.get())).copied(),
            Expression::Identifier(i) => { let s = self.mods.get(mi).symbol(i)?; match self.callee_symbol(mi, s) { Callee::Fn(f) => Some(f), _ => None } }
            _ => None,
        }
    }
    /// Whether a function is only ever called: where it is written, or by a name no export hands out.
    fn only_called(&self, mi: usize, id: NodeId) -> bool {
        let m = self.mods.get(mi);
        if let AstKind::Function(f) = m.nodes.kind(id) { if f.id.is_some() && !matches!(m.nodes.parent_kind(id), AstKind::MethodDefinition(_) | AstKind::ObjectProperty(_)) && f.r#type == FunctionType::FunctionDeclaration { return self.name_only_called(mi, f.id.as_ref()); } }
        let at = m.outer(id);
        let span = m.nodes.kind(at).span();
        match m.nodes.kind(m.nodes.parent_id(at)) {
            AstKind::CallExpression(c) => c.callee.span() == span,
            AstKind::VariableDeclarator(d) if d.init.as_ref().is_some_and(|i| i.span() == span) => match &d.id { BindingPattern::BindingIdentifier(b) => self.name_only_called(mi, Some(b)), _ => false },
            _ => false,
        }
    }
    fn name_only_called(&self, mi: usize, b: Option<&BindingIdentifier>) -> bool {
        let m = self.mods.get(mi);
        let Some(s) = b.and_then(|b| b.symbol_id.get()) else { return false };
        if m.handed_out.contains(&s) || !m.known_symbol(s) { return false; }
        m.references(s).into_iter().all(|r| self.is_callee(mi, r))
    }
    fn is_callee(&self, mi: usize, r: NodeId) -> bool {
        let m = self.mods.get(mi);
        let at = m.outer(r);
        let span = m.nodes.kind(at).span();
        match m.nodes.parent_kind(at) { AstKind::CallExpression(c) => c.callee.span() == span, AstKind::NewExpression(c) => c.callee.span() == span, _ => false }
    }
    /// MO-15f: a reference to a global that is not the language's, read the way a quiet call may (`world_read`).
    fn world_ok(&self, mi: usize, r: NodeId, name: &str) -> bool {
        if !self.quiet.get() { return false; }
        let m = self.mods.get(mi);
        let at = m.outer(r);
        let span = m.nodes.kind(at).span();
        let (member, mid) = match m.nodes.parent_kind(at) { AstKind::StaticMemberExpression(x) if x.object.span() == span => (Some(x.property.name.to_string()), Some(m.nodes.parent_id(at))), AstKind::ComputedMemberExpression(x) if x.object.span() == span => (Some("*".to_string()), Some(m.nodes.parent_id(at))), _ => (None, None) };
        let (called, written) = match mid { Some(p) => (self.is_callee(mi, p), m.is_written(p)), None => (self.is_callee(mi, r), m.scoping_write(r)) };
        world_read(name, member.as_deref(), called, written)
    }
    /// MO-15f: `new x.constructor(…)` in a quiet call — what makes another of what `x` is (date-fns' `constructFrom`): the
    /// caller's class where `x` is the caller's (MO-8j), a class the call ran where it made `x`; else no proof (`needs`).
    fn ctor_of_value<'b, 'c>(&self, callee: &'b Expression<'c>) -> Option<&'b Expression<'c>> { if !self.quiet.get() { return None; } match unwrap(callee) { Expression::StaticMemberExpression(x) if x.property.name == "constructor" => Some(&x.object), _ => None } }
    /// …the free name's own kind, where a quiet call may read it.
    fn world_name(&self, n: &str) -> bool { self.quiet.get() && matches!(n, "Date" | "Intl" | "performance" | "navigator" | "localStorage" | "sessionStorage") }

    // ---- what a name is ----
    fn callee_symbol(&self, mi: usize, s: SymbolId) -> Callee {
        let m = self.mods.get(mi);
        if m.imports.contains_key(&s) {
            return match self.mods.symbol(self.h, self.hi, mi, s, &mut vec![]) {
                Origin::Symbol(mj, s2) if mj != mi || s2 != s => self.callee_symbol(mj, s2),
                Origin::Default(mj, d) => {
                    let e = match d { ExportDefaultDeclarationKind::FunctionDeclaration(f) => return self.by_node.get(&(mj, f.node_id.get())).map_or(Callee::Unknown, |f| Callee::Fn(*f)), ExportDefaultDeclarationKind::ClassDeclaration(c) => return Callee::Class(mj, c.node_id.get()), x => x.as_expression().map(unwrap) };
                    match e { Some(Expression::FunctionExpression(f)) => self.by_node.get(&(mj, f.node_id.get())).map_or(Callee::Unknown, |f| Callee::Fn(*f)), Some(Expression::ArrowFunctionExpression(f)) => self.by_node.get(&(mj, f.node_id.get())).map_or(Callee::Unknown, |f| Callee::Fn(*f)), Some(Expression::ClassExpression(c)) => Callee::Class(mj, c.node_id.get()), _ => Callee::Unknown }
                }
                Origin::Solid(n) => Callee::Solid(n.to_string()),
                Origin::Ns(mj) => Callee::Ns(mj),
                _ => Callee::Unknown,
            };
        }
        let d = m.scoping.symbol_declaration(s);
        if let Some(fid) = m.function_of(d).and_then(|f| self.by_node.get(&(mi, f))) { if let Some(i) = self.funs[*fid].params.iter().position(|p| p.contains(&s)) { return Callee::Param(*fid, i); } }
        if !m.known_symbol(s) { return Callee::Value; }
        match m.nodes.kind(d) {
            AstKind::Function(f) => self.by_node.get(&(mi, f.node_id.get())).map_or(Callee::Value, |f| Callee::Fn(*f)),
            AstKind::Class(c) => Callee::Class(mi, c.node_id.get()),
            AstKind::VariableDeclarator(v) => match (&v.id, v.init.as_ref().map(unwrap)) {
                (BindingPattern::BindingIdentifier(_), Some(Expression::FunctionExpression(f))) => self.by_node.get(&(mi, f.node_id.get())).map_or(Callee::Value, |f| Callee::Fn(*f)),
                (BindingPattern::BindingIdentifier(_), Some(Expression::ArrowFunctionExpression(f))) => self.by_node.get(&(mi, f.node_id.get())).map_or(Callee::Value, |f| Callee::Fn(*f)),
                (BindingPattern::BindingIdentifier(_), Some(Expression::ClassExpression(c))) => Callee::Class(mi, c.node_id.get()),
                _ => Callee::Value,
            },
            _ => Callee::Value,
        }
    }
    fn fid_of(&self, mi: usize, id: NodeId) -> Fid { match self.mods.get(mi).function_of(id) { Some(f) => self.by_node[&(mi, f)], None => self.init[&mi] } }
    /// Where `this` is bound for a function: the nearest that is no arrow.
    fn this_of(&self, mut f: Fid) -> Fid { while self.funs[f].arrow { match self.funs[f].parent { Some(p) => f = p, None => break } } f }
    /// The function a symbol is declared in (None: the module's own scope).
    fn decl_fn(&self, mi: usize, s: SymbolId) -> Fid { let m = self.mods.get(mi); self.fid_of(mi, m.scoping.symbol_declaration(s)) }

    // ---- what a call runs ----
    /// The functions a call of `entry` may run (the export's own parameters are what the row types: `types`).
    fn reach(&self, entry: Fid) -> Result<Vec<Fid>, No> { self.reach_(entry, true) }
    /// (`strict: false`: every function it may run, past what is not read — what the modules' loading runs, over-counted)
    fn reach_(&self, entry: Fid, strict: bool) -> Result<Vec<Fid>, No> {
        let (mut seen, mut todo, mut out) = (HashSet::new(), vec![entry], vec![]);
        let (mut wild, mut conv, mut iter, mut all_getters) = (false, false, false, false);
        while let Some(f) = todo.pop() {
            if !seen.insert(f) { continue; }
            out.push(f);
            let fun = &self.funs[f];
            let mi = fun.module;
            let m = self.mods.get(mi);
            if let Some((w, at)) = &fun.unread { if strict { return Err(no(mi, *at, w.clone())); } }
            for &c in &fun.calls {
                let t = match self.targets(mi, c, entry) { Ok(t) => t, Err(e) => if strict { return Err(e) } else { Targets::Wild } };
                match t { Targets::Fns(v) => todo.extend(v), Targets::Wild => wild = true, Targets::None => {} }
                // a function given to a call may be called by it, now
                let args: Vec<&Argument> = match m.nodes.kind(c) { AstKind::CallExpression(x) => x.arguments.iter().collect(), _ => vec![] };
                for a in args { if let Some(e) = a.as_expression() { if let Some(g) = self.fn_of_expr(mi, e) { todo.push(g); } } }
            }
            for &c in &fun.news {
                let AstKind::NewExpression(n) = m.nodes.kind(c) else { continue };
                for a in &n.arguments { if let Some(e) = a.as_expression() { if let Some(g) = self.fn_of_expr(mi, e) { todo.push(g); } } }
                // (MO-15f: the class of a value — the caller's, or one the call made, whose class it ran: `needs` tells which)
                if self.ctor_of_value(&n.callee).is_some() { continue; }
                match self.made_by(mi, &n.callee, n.span.start) { Ok(Some((ctor, _))) => todo.extend(ctor), Ok(None) => {} Err(e) => if strict { return Err(e) } else { wild = true } }
            }
            for &x in &fun.members {
                let written = m.is_written(x);
                let (k, recv) = match m.nodes.kind(x) { AstKind::StaticMemberExpression(s) => (Some(s.property.name.to_string()), &s.object), AstKind::ComputedMemberExpression(c) => (match unwrap(&c.expression) { Expression::StringLiteral(s) => Some(s.value.to_string()), _ => None }, &c.object), AstKind::PrivateFieldExpression(p) => (Some(format!("#{}", p.field.name)), &p.object), _ => continue };
                if self.is_namespace(mi, recv) { continue; }
                let table = if written { &self.setters } else { &self.getters };
                match k { Some(k) => for g in table.get(&k).into_iter().chain(table.get("*")).flatten() { todo.push(*g); }, None => if !table.is_empty() { all_getters = true; } }
            }
            conv |= fun.converts;
            iter |= fun.iterates;
            if fun.literals.iter().any(|l| matches!(m.nodes.kind(*l), AstKind::SpreadElement(_))) && !self.getters.is_empty() { all_getters = true; }
            if wild { todo.extend(self.values.iter().copied()); }
            if conv { for k in ["toString", "valueOf", "@@toPrimitive", "toJSON", "*"] { todo.extend(self.by_prop.get(k).into_iter().chain(self.getters.get(k)).flatten().copied()); } }
            if iter { for k in ["@@iterator", "next", "return", "*"] { todo.extend(self.by_prop.get(k).into_iter().chain(self.getters.get(k)).flatten().copied()); } }
            if all_getters { todo.extend(self.getters.values().flatten().copied()); }
        }
        Ok(out)
    }
    /// What `new X(…)` runs: the constructor (and the methods it makes callable on the instance).
    fn made_by(&self, mi: usize, callee: &Expression, at: u32) -> Result<Option<(Option<Fid>, Vec<Fid>)>, No> {
        let m = self.mods.get(mi);
        // (MO-15f: an Intl formatter, made by a quiet call — its methods only answer)
        if self.quiet.get() { if let Expression::StaticMemberExpression(x) = unwrap(callee) { if matches!(unwrap(&x.object), Expression::Identifier(o) if o.name == "Intl" && m.symbol(o).is_none()) { return Ok(None); } } }
        let Expression::Identifier(i) = unwrap(callee) else { return Err(no(mi, at, "it makes what an expression answers (`new`), which is not known")) };
        match m.symbol(i) {
            None => if builtin_ctor(&i.name) || (i.name == "Date" && self.quiet.get()) { Ok(None) } else if i.name == "Date" { Err(no(mi, at, "it makes a Date (the clock, or the host's zone)")) } else { Err(no(mi, at, format!("it makes a {} ({})", i.name, capability(&i.name)))) },
            Some(s) => match self.callee_symbol(mi, s) {
                Callee::Fn(g) => Ok(Some((Some(g), vec![]))),
                Callee::Class(cm, cn) => match self.classes.get(&(cm, cn)) {
                    Some((_, Some(b), _)) => Err(no(mi, at, format!("it makes {b}"))),
                    Some((ctor, None, methods)) => Ok(Some((*ctor, methods.clone()))),
                    None => Err(no(mi, at, "it makes a class that is not read")),
                },
                Callee::Solid(x) => Err(no(mi, at, format!("it makes Solid's {x}"))),
                _ => Err(no(mi, at, format!("it makes what {} holds, which is not known", i.name))),
            },
        }
    }
    fn is_namespace(&self, mi: usize, e: &Expression) -> bool {
        match unwrap(e) { Expression::Identifier(i) => { let m = self.mods.get(mi); match m.symbol(i) { None => SAFE.contains(&i.name.as_str()), Some(s) => matches!(self.callee_symbol(mi, s), Callee::Ns(_)) } } _ => false }
    }
    /// What a call may run. `Caller`: a function the caller gave (MO-8j): what it does is the caller's.
    fn targets(&self, mi: usize, c: NodeId, entry: Fid) -> Result<Targets, No> {
        let _ = entry;
        let m = self.mods.get(mi);
        let (callee, at) = match m.nodes.kind(c) { AstKind::CallExpression(x) => (&x.callee, x.span.start), AstKind::TaggedTemplateExpression(t) => (&t.tag, t.span.start), _ => return Ok(Targets::None) };
        match unwrap(callee) {
            Expression::Identifier(i) => match m.symbol(i) {
                None => {
                    if i.name == "Symbol" { return Err(no(mi, at, "it makes a symbol: a new one each call")); }
                    if i.name == "Date" { if self.quiet.get() { return Ok(Targets::None); } return Err(no(mi, at, "it calls Date (the clock)")); }
                    if builtin_call(&i.name).is_some() { Ok(Targets::None) } else { Err(no(mi, at, format!("it calls {} ({})", i.name, capability(&i.name)))) }
                }
                Some(s) => match self.callee_symbol(mi, s) {
                    Callee::Fn(g) => Ok(Targets::Fns(vec![g])),
                    Callee::Class(..) => Err(no(mi, at, "it calls a class")),
                    Callee::Solid(n) => Err(no(mi, at, format!("it calls Solid's {n}: what Solid does is not read here"))),
                    Callee::Param(..) | Callee::Value => Ok(Targets::Wild),
                    Callee::Ns(_) | Callee::Unknown => Err(no(mi, at, format!("it calls {}, which is not known", i.name))),
                },
            },
            Expression::FunctionExpression(f) => Ok(Targets::Fns(vec![self.by_node[&(mi, f.node_id.get())]])),
            Expression::ArrowFunctionExpression(f) => Ok(Targets::Fns(vec![self.by_node[&(mi, f.node_id.get())]])),
            Expression::Super(_) => Err(no(mi, at, "it calls `super`")),
            e => {
                let Some(me) = e.as_member_expression() else { return Ok(Targets::Wild) };
                let name = member_name(me);
                let obj = unwrap(me.object());
                if let Expression::Identifier(o) = obj {
                    if m.symbol(o).is_none() {
                        let n = name.unwrap_or_default();
                        if self.quiet.get() && quiet_static(&o.name, &n).is_some() { return Ok(Targets::None); }
                        if !SAFE.contains(&o.name.as_str()) { return Err(no(mi, at, format!("it calls {}.{n} ({})", o.name, capability(&o.name)))); }
                        if o.name == "Math" && n == "random" { return Err(no(mi, at, "it calls Math.random (chance)")); }
                        if builtin_static(&o.name, &n).is_some() || (o.name == "Object" && (object_writes(&n) || n == "create")) { return Ok(Targets::None); }
                        return Err(no(mi, at, format!("it calls {}.{n}, which is not read here", o.name)));
                    }
                    if let Some(s) = m.symbol(o) { if let Callee::Ns(mj) = self.callee_symbol(mi, s) {
                        let Some(n) = name else { return Err(no(mi, at, "it calls a namespace's member whose name is computed")) };
                        return match self.mods.exported(self.h, self.hi, mj, &n, &mut vec![]) {
                            Origin::Symbol(mk, s2) => match self.callee_symbol(mk, s2) { Callee::Fn(g) => Ok(Targets::Fns(vec![g])), Callee::Solid(x) => Err(no(mi, at, format!("it calls Solid's {x}"))), _ => Err(no(mi, at, format!("it calls {n}, which is not known"))) },
                            Origin::Solid(x) => Err(no(mi, at, format!("it calls Solid's {x}: what Solid does is not read here"))),
                            _ => Err(no(mi, at, format!("it calls {n}, which is not known"))),
                        };
                    } }
                }
                let Some(n) = name else { return Ok(Targets::Wild) };
                if matches!(n.as_str(), "call" | "apply") { return self.targets_of(mi, obj, at); }
                if n == "bind" { return Err(no(mi, at, "it binds a function (`.bind`)")); }
                if host_method(&n) && !self.quiet.get() { return Err(no(mi, at, format!("it calls .{n}(), whose answer is the host's (its zone, its locale)"))); }
                let mut v: Vec<Fid> = self.by_prop.get(&n).into_iter().chain(self.by_prop.get("*")).flatten().copied().collect();
                // (a method that is no function of the code's: what it is given has it, or nothing has: `needs` tells)
                if v.is_empty() && !builtin_method(&n) && !(self.quiet.get() && QUIET_PRIM.contains(&n.as_str())) { return Ok(Targets::Wild); }
                v.sort_unstable(); v.dedup();
                Ok(Targets::Fns(v))
            }
        }
    }
    /// `f.call(…)`, `f.apply(…)`: what `f` is.
    fn targets_of(&self, mi: usize, f: &Expression, at: u32) -> Result<Targets, No> {
        let m = self.mods.get(mi);
        match unwrap(f) {
            Expression::Identifier(i) => match m.symbol(i) { Some(s) => match self.callee_symbol(mi, s) { Callee::Fn(g) => Ok(Targets::Fns(vec![g])), Callee::Param(..) | Callee::Value => Ok(Targets::Wild), _ => Err(no(mi, at, "it calls what is not known")) }, None => Err(no(mi, at, "it calls a global's `call`")) },
            Expression::StaticMemberExpression(s) => {
                if let Expression::StaticMemberExpression(p) = unwrap(&s.object) { if p.property.name == "prototype" { if let Expression::Identifier(o) = unwrap(&p.object) { if m.symbol(o).is_none() && SAFE.contains(&o.name.as_str()) { let n = s.property.name.as_str(); return if PRIM.contains(&n) || FRESH.contains(&n) && !CALLS_BACK.contains(&n) { Ok(Targets::None) } else { Err(no(mi, at, format!("it calls {}.prototype.{n}", o.name))) }; } } } }
                let v: Vec<Fid> = self.by_prop.get(s.property.name.as_str()).into_iter().chain(self.by_prop.get("*")).flatten().copied().collect();
                if v.is_empty() { Err(no(mi, at, format!("it calls .{}.call(), which is not known", s.property.name))) } else { Ok(Targets::Fns(v)) }
            }
            _ => Ok(Targets::Wild),
        }
    }
    // ---- where a value comes from ----
    /// What an expression of `f`'s code answers, by where it comes from: made by the call (or a primitive), the package's code,
    /// the package's state, what a function of the call was given (the caller's, at a path), or not known.
    fn src(&self, cx: &Ctx<'_>, f: Fid, e: &Expression, d: u8) -> Src {
        if d > 16 { return Src::Unknown; }
        let mi = self.funs[f].module;
        let m = self.mods.get(mi);
        match unwrap(e) {
            Expression::ObjectExpression(_) | Expression::ArrayExpression(_) | Expression::FunctionExpression(_) | Expression::ArrowFunctionExpression(_) | Expression::ClassExpression(_) | Expression::RegExpLiteral(_)
            | Expression::NumericLiteral(_) | Expression::StringLiteral(_) | Expression::BooleanLiteral(_) | Expression::NullLiteral(_) | Expression::BigIntLiteral(_) | Expression::TemplateLiteral(_)
            | Expression::BinaryExpression(_) | Expression::UnaryExpression(_) | Expression::UpdateExpression(_) => Src::Own,
            Expression::NewExpression(n) if self.ctor_of_value(&n.callee).is_some() => Src::Own,
            Expression::NewExpression(n) => match self.made_by(mi, &n.callee, n.span.start) { Ok(Some((Some(g), _))) if !self.funs[g].ctor && !self.returns_nothing_or_prim(g) => if self.returns_fresh(cx, g, d + 1) { Src::Own } else { Src::Unknown }, Ok(_) => Src::Own, Err(_) => Src::Unknown },
            Expression::ConditionalExpression(c) => merge(self.src(cx, f, &c.consequent, d + 1), self.src(cx, f, &c.alternate, d + 1)),
            Expression::LogicalExpression(l) => if l.operator == LogicalOperator::And { merge(Src::Own, self.src(cx, f, &l.right, d + 1)) } else { merge(self.src(cx, f, &l.left, d + 1), self.src(cx, f, &l.right, d + 1)) },
            Expression::SequenceExpression(s) => s.expressions.last().map_or(Src::Unknown, |x| self.src(cx, f, x, d + 1)),
            Expression::AssignmentExpression(a) => match a.operator { AssignmentOperator::Assign => self.src(cx, f, &a.right, d + 1), AssignmentOperator::LogicalAnd | AssignmentOperator::LogicalOr | AssignmentOperator::LogicalNullish => Src::Unknown, _ => Src::Own },
            Expression::Identifier(i) => match m.symbol(i) {
                None => if matches!(i.name.as_str(), "undefined" | "NaN" | "Infinity") { Src::Own } else if SAFE.contains(&i.name.as_str()) || self.world_name(&i.name) { Src::Code } else { Src::Unknown },
                Some(s) => self.ident_src(cx, f, mi, s, d + 1),
            },
            Expression::ThisExpression(_) => { let t = self.this_of(f); if self.funs[t].ctor { Src::Own } else if cx.called.contains(&t) { Src::Caller(t, Recv::This, vec![]) } else { Src::Unknown } }
            Expression::CallExpression(c) => self.call_src(cx, f, c, d + 1),
            x => match x.as_member_expression().or_else(|| if let Expression::ChainExpression(c) = x { c.expression.as_member_expression() } else { None }) {
                Some(me) => { let step = member_name(me).map_or(Step::Any, Step::F); let base = self.src(cx, f, me.object(), d + 1); self.step(cx, mi, me.object(), base, step) }
                None => Src::Unknown,
            },
        }
    }
    /// A step down from a value: a field, an item.
    fn step(&self, cx: &Ctx<'_>, mi: usize, obj: &Expression, base: Src, step: Step) -> Src {
        match base {
            Src::Own => match &step { Step::F(k) if self.owned_name(cx, k) => Src::Own, _ => Src::Unknown },
            Src::Code => {
                // a member of one of the language's namespaces, or of a module's namespace
                if let Expression::Identifier(o) = unwrap(obj) {
                    let m = self.mods.get(mi);
                    if m.symbol(o).is_none() { return Src::Code; }
                    if let Some(s) = m.symbol(o) { if let Callee::Ns(mj) = self.callee_symbol(mi, s) { if let Step::F(k) = &step { return match self.mods.exported(self.h, self.hi, mj, k, &mut vec![]) { Origin::Symbol(mk, sk) => match self.callee_symbol(mk, sk) { Callee::Fn(_) | Callee::Class(..) => Src::Code, _ => Src::State }, _ => Src::Unknown }; } return Src::Unknown; } }
                }
                Src::State
            }
            Src::State => Src::State,
            Src::Caller(g, r, mut p) => { p.push(step); Src::Caller(g, r, p) }
            Src::Unknown => Src::Unknown,
        }
    }
    fn call_src(&self, cx: &Ctx<'_>, f: Fid, c: &CallExpression, d: u8) -> Src {
        let mi = self.funs[f].module;
        let m = self.mods.get(mi);
        match unwrap(&c.callee) {
            Expression::Identifier(i) => match m.symbol(i) {
                None => if matches!(builtin_call(&i.name), Some(Ans::Prim | Ans::Fresh)) || (i.name == "Date" && self.quiet.get()) { Src::Own } else { Src::Unknown },
                Some(s) => match self.callee_symbol(mi, s) {
                    Callee::Fn(g) => if self.returns_fresh(cx, g, d) { Src::Own } else { Src::Unknown },
                    // (what a callback of the caller's answers: what the row says it answers)
                    _ => match self.ident_src(cx, f, mi, s, d) { Src::Caller(h, r, mut p) => { p.push(Step::Ret); Src::Caller(h, r, p) } _ => Src::Unknown },
                },
            },
            e => {
                let Some(me) = e.as_member_expression() else { return Src::Unknown };
                let Some(n) = member_name(me) else { return Src::Unknown };
                if let Expression::Identifier(o) = unwrap(me.object()) { if m.symbol(o).is_none() { return if matches!(builtin_static(&o.name, &n), Some(Ans::Prim | Ans::Fresh)) || (self.quiet.get() && quiet_static(&o.name, &n).is_some()) { Src::Own } else { Src::Unknown }; } }
                let pkg: Vec<Fid> = self.by_prop.get(&n).into_iter().chain(self.by_prop.get("*")).flatten().copied().collect();
                // (a method that answers the object it is called on: `b.add(x).add(y)`)
                if !pkg.is_empty() && (!builtin_method(&n) || matches!(n.as_str(), "add" | "set" | "sort" | "reverse" | "fill" | "copyWithin")) && pkg.iter().all(|g| self.returns_this(*g)) { return self.src(cx, f, me.object(), d); }
                if !pkg.iter().all(|g| self.returns_fresh(cx, *g, d)) { return Src::Unknown; }
                if PRIM.contains(&n.as_str()) { return Src::Own; }
                if self.quiet.get() && QUIET_PRIM.contains(&n.as_str()) && pkg.is_empty() { return Src::Own; }
                // (a list's copy holds what the list held)
                if FRESH.contains(&n.as_str()) || ITEM.contains(&n.as_str()) { let base = self.src(cx, f, me.object(), d); return match base { Src::Own => Src::Unknown, Src::Caller(g, r, mut p) => { p.push(Step::Item); Src::Caller(g, r, p) } Src::State => Src::State, _ => Src::Unknown }; }
                if !pkg.is_empty() { Src::Own } else { Src::Unknown }
            }
        }
    }
    /// Where a name's value comes from.
    fn ident_src(&self, cx: &Ctx<'_>, _f: Fid, mi: usize, s: SymbolId, d: u8) -> Src {
        let m = self.mods.get(mi);
        if m.imports.contains_key(&s) || m.at_top(s) { return match self.callee_symbol(mi, s) { Callee::Fn(_) | Callee::Class(..) | Callee::Ns(_) => Src::Code, Callee::Solid(_) | Callee::Unknown => Src::Unknown, _ => Src::State }; }
        let g = self.decl_fn(mi, s);
        let live = cx.called.contains(&g);
        let decl = m.scoping.symbol_declaration(s);
        if let Some(i) = self.funs[g].params.iter().position(|p| p.contains(&s)) {
            let path = self.param_path(g, i, s).unwrap_or_else(|| vec![Step::Any]);
            if let Some(base) = self.callback_param(cx, g, i, d) { return path.into_iter().fold(base, |b, st| match b { Src::Caller(h, r, mut p) => { p.push(st); Src::Caller(h, r, p) } Src::Own => Src::Unknown, x => x }); }
            return if live || g == cx.root { Src::Caller(g, Recv::Param(i), path) } else { Src::Unknown };
        }
        let r = match m.nodes.kind(decl) {
            AstKind::Function(_) | AstKind::Class(_) => Src::Code,
            AstKind::VariableDeclarator(v) if m.known_symbol(s) => {
                let gp = m.nodes.parent_kind(m.nodes.parent_id(decl));
                let path = binding_path(&v.id, s);
                match (gp, v.init.as_ref(), path) {
                    (AstKind::ForOfStatement(x), _, Some(p)) => { let mut b = self.src(cx, g, &x.right, d); if let Src::Caller(_, _, q) = &mut b { q.push(Step::Item); q.extend(p); } else if b == Src::Own { b = Src::Unknown; } b }
                    (AstKind::ForInStatement(_), _, _) => Src::Own,
                    (_, Some(init), Some(p)) => { let b = self.src(cx, g, init, d); if p.is_empty() { b } else { match b { Src::Caller(h, r, mut q) => { q.extend(p); Src::Caller(h, r, q) } Src::Own => if p.iter().all(|x| matches!(x, Step::F(k) if self.owned_name(cx, k))) { Src::Own } else { Src::Unknown }, Src::State => Src::State, _ => Src::Unknown } } }
                    (_, None, Some(_)) => Src::Own,
                    _ => Src::Unknown,
                }
            }
            _ => if self.fresh_local(cx, g, mi, s, d) { Src::Own } else { Src::Unknown },
        };
        match r {
            // (what an earlier call made, or was given, is not this call's own)
            Src::Own if !live => Src::State,
            Src::Caller(h, ..) if !cx.called.contains(&h) && h != cx.root => Src::Unknown,
            x => x,
        }
    }
    /// A parameter of a function written as the callback of one of the language's methods: what the method gives it.
    fn callback_param(&self, cx: &Ctx<'_>, g: Fid, i: usize, d: u8) -> Option<Src> {
        let fun = &self.funs[g];
        let mi = fun.module;
        let m = self.mods.get(mi);
        let node = fun.node?;
        let at = m.outer(node);
        let span = m.nodes.kind(at).span();
        let AstKind::CallExpression(c) = m.nodes.parent_kind(at) else { return None };
        let k = c.arguments.iter().position(|a| a.span() == span)?;
        let outer = self.fid_of(mi, m.nodes.parent_id(at));
        let me = unwrap(&c.callee).as_member_expression()?;
        let n = member_name(me)?;
        if let Expression::Identifier(o) = unwrap(me.object()) { if o.name == "Array" && m.symbol(o).is_none() && n == "from" && k == 1 { let x = c.arguments.first()?.as_expression()?; let b = self.src(cx, outer, x, d); return Some(if i == 0 { item(b) } else { Src::Own }); } }
        if !CALLS_BACK.contains(&n.as_str()) || self.by_prop.contains_key(&n) || self.by_prop.contains_key("*") { return None; }
        if matches!(n.as_str(), "replace" | "replaceAll") { return Some(Src::Own); }
        let recv = self.src(cx, outer, me.object(), d);
        Some(match (n.as_str(), i) {
            ("reduce" | "reduceRight", 0) => Src::Unknown,
            ("reduce" | "reduceRight", 1) | ("sort" | "toSorted", _) | (_, 0) => item(recv),
            ("reduce" | "reduceRight", 3) | (_, 2) => recv,
            _ => Src::Own,
        })
    }
    /// The path a parameter's pattern binds a name at (`{ a: { b } }`: `a.b`).
    fn param_path(&self, g: Fid, i: usize, s: SymbolId) -> Option<Vec<Step>> {
        let fun = &self.funs[g];
        let m = self.mods.get(fun.module);
        let params = match m.nodes.kind(fun.node?) { AstKind::Function(x) => &x.params, AstKind::ArrowFunctionExpression(x) => &x.params, _ => return None };
        match params.items.get(i) { Some(p) => binding_path(&p.pattern, s), None => params.rest.as_ref().and_then(|r| binding_path(&r.rest.argument, s)).map(|mut p| { p.insert(0, Step::Item); p }) }
    }
    /// Whether every return of a function answers a primitive or what that call made.
    fn returns_fresh(&self, cx: &Ctx<'_>, g: Fid, d: u8) -> bool {
        if let Some(r) = cx.ret_memo.borrow().get(&g) { return *r; }
        cx.ret_memo.borrow_mut().insert(g, true);
        let fun = &self.funs[g];
        let m = self.mods.get(fun.module);
        let Some(node) = fun.node else { return false };
        let r = match m.nodes.kind(node) {
            AstKind::ArrowFunctionExpression(a) if !matches!(a.body, ArrowFunctionBody::FunctionBody(_)) => self.src(cx, g, a.body.to_expression(), d) == Src::Own,
            _ => m.returns_of(node).iter().all(|r| match m.nodes.kind(*r) { AstKind::ReturnStatement(s) => s.argument.as_ref().is_none_or(|a| self.src(cx, g, a, d) == Src::Own), _ => false }),
        };
        cx.ret_memo.borrow_mut().insert(g, r);
        r
    }
    /// What a function's returns answer (an arrow's body, where it is one).
    fn returned(&self, g: Fid) -> Vec<&'m Expression<'a>> {
        let fun = &self.funs[g];
        let m = self.mods.get(fun.module);
        let Some(node) = fun.node else { return vec![] };
        if let AstKind::ArrowFunctionExpression(a) = m.nodes.kind(node) { if !matches!(a.body, ArrowFunctionBody::FunctionBody(_)) { return vec![a.body.to_expression()]; } }
        m.returns_of(node).iter().filter_map(|r| match m.nodes.kind(*r) { AstKind::ReturnStatement(s) => s.argument.as_ref(), _ => None }).collect()
    }
    /// Whether a method answers `this` wherever it answers.
    fn returns_this(&self, g: Fid) -> bool {
        if self.funs[g].arrow { return false; }
        let r = self.returned(g);
        let m = self.mods.get(self.funs[g].module);
        !r.is_empty() && r.len() == self.funs[g].node.map_or(0, |n| m.returns_of(n).len()) && r.iter().all(|e| matches!(unwrap(e), Expression::ThisExpression(_)))
    }
    fn returns_nothing_or_prim(&self, g: Fid) -> bool {
        let fun = &self.funs[g];
        let m = self.mods.get(fun.module);
        let Some(node) = fun.node else { return false };
        m.returns_of(node).iter().all(|r| matches!(m.nodes.kind(*r), AstKind::ReturnStatement(s) if s.argument.is_none()))
    }
    /// Whether every value a local is given, where it is declared and wherever it is written, is the call's own.
    fn fresh_local(&self, cx: &Ctx<'_>, g: Fid, mi: usize, s: SymbolId, d: u8) -> bool {
        if let Some(r) = cx.fresh_memo.borrow().get(&(g, s)) { return *r; }
        cx.fresh_memo.borrow_mut().insert((g, s), true);
        let m = self.mods.get(mi);
        let decl = m.scoping.symbol_declaration(s);
        let mut ok = match m.nodes.kind(decl) {
            AstKind::VariableDeclarator(v) => {
                let in_loop = matches!(m.nodes.parent_kind(m.nodes.parent_id(decl)), AstKind::ForOfStatement(_) | AstKind::ForInStatement(_));
                match &v.id { BindingPattern::BindingIdentifier(_) if !in_loop => v.init.as_ref().is_none_or(|i| self.src(cx, g, i, d) == Src::Own), _ => false }
            }
            AstKind::Function(_) | AstKind::Class(_) => true,
            _ => false,
        };
        if ok {
            for r in m.references(s) {
                if !m.scoping_write(r) { continue; }
                let at = m.outer(r);
                let span = m.nodes.kind(at).span();
                ok &= match m.nodes.parent_kind(at) {
                    AstKind::AssignmentExpression(a) if a.left.span() == span => match a.operator { AssignmentOperator::Assign | AssignmentOperator::LogicalAnd | AssignmentOperator::LogicalOr | AssignmentOperator::LogicalNullish => self.src(cx, self.fid_of(mi, r), &a.right, d) == Src::Own, _ => true },
                    AstKind::UpdateExpression(_) => true,
                    _ => false,
                };
                if !ok { break; }
            }
        }
        cx.fresh_memo.borrow_mut().insert((g, s), ok);
        ok
    }
    /// A property's name under which every object the call makes holds only what the call made, or a primitive.
    fn owned_name(&self, cx: &Ctx<'_>, k: &str) -> bool {
        if reserved(k) || k.starts_with("@@") || self.proto_data.contains(k) { return false; }
        let (all, bad) = self.names(cx);
        !all && !bad.contains(k)
    }
    /// The names something that is not the call's own may be put under, by the code the call runs (`true`: any name).
    fn names(&self, cx: &Ctx<'_>) -> (bool, HashSet<String>) {
        if let Some(r) = cx.names.borrow().clone() { return r; }
        // the greatest set of names that hold only what the call made: assumed of every name, then of fewer, until what
        // the call puts under each is the call's own by the assumption itself
        let mut cur: (bool, HashSet<String>) = (false, HashSet::new());
        loop {
            *cx.names.borrow_mut() = Some(cur.clone());
            cx.fresh_memo.borrow_mut().clear();
            cx.ret_memo.borrow_mut().clear();
            let next = self.names_once(cx);
            let next = (next.0 || cur.0, next.1.union(&cur.1).cloned().collect::<HashSet<String>>());
            if next == cur { break; }
            cur = next;
        }
        cx.fresh_memo.borrow_mut().clear();
        cx.ret_memo.borrow_mut().clear();
        *cx.names.borrow_mut() = Some(cur.clone());
        cur
    }
    fn names_once(&self, cx: &Ctx<'_>) -> (bool, HashSet<String>) {
        let (mut all, mut bad) = (false, HashSet::new());
        for &f in &cx.called {
            let fun = &self.funs[f];
            let mi = fun.module;
            let m = self.mods.get(mi);
            for &l in &fun.literals {
                match m.nodes.kind(l) {
                    AstKind::ObjectProperty(p) => {
                        let k = key_name(&p.key, p.computed);
                        if k == "*" || reserved(&k) { all = true; continue; }
                        if p.kind != PropertyKind::Init || self.src(cx, f, &p.value, 0) != Src::Own { bad.insert(k); }
                    }
                    AstKind::SpreadElement(s) => if !matches!(unwrap(&s.argument), Expression::ObjectExpression(_)) { all = true; },
                    _ => {}
                }
            }
            for &x in &fun.members {
                if !m.is_written(x) { continue; }
                let k = match m.nodes.kind(x) { AstKind::StaticMemberExpression(s) => Some(s.property.name.to_string()), AstKind::ComputedMemberExpression(c) => match unwrap(&c.expression) { Expression::StringLiteral(s) => Some(s.value.to_string()), _ => None }, AstKind::PrivateFieldExpression(p) => Some(format!("#{}", p.field.name)), _ => None };
                let at = m.outer(x);
                let span = m.nodes.kind(at).span();
                let ok = match m.nodes.parent_kind(at) {
                    AstKind::AssignmentExpression(a) if a.left.span() == span => match a.operator { AssignmentOperator::Assign | AssignmentOperator::LogicalAnd | AssignmentOperator::LogicalOr | AssignmentOperator::LogicalNullish => self.src(cx, f, &a.right, 0) == Src::Own, _ => true },
                    AstKind::UpdateExpression(_) | AstKind::UnaryExpression(_) => true,
                    _ => false,
                };
                if !ok { match k { Some(k) => { bad.insert(k); } None => all = true } }
            }
            for &c in &fun.calls {
                let AstKind::CallExpression(call) = m.nodes.kind(c) else { continue };
                let Some(me) = unwrap(&call.callee).as_member_expression() else { continue };
                let Expression::Identifier(o) = unwrap(me.object()) else { continue };
                if m.symbol(o).is_some() || !matches!(o.name.as_str(), "Object" | "Reflect") { continue; }
                match member_name(me).as_deref() {
                    Some("assign") => if call.arguments.iter().skip(1).any(|a| !matches!(a.as_expression().map(unwrap), Some(Expression::ObjectExpression(_)))) { all = true; },
                    Some("defineProperty" | "defineProperties" | "setPrototypeOf" | "create") => all = true,
                    _ => {}
                }
            }
        }
        (all, bad)
    }

    // ---- what the call needs of what it was given ----
    /// Every operation of `f`'s code that writes a value, converts it, iterates it, lists its names, calls it or a method of
    /// it, or hands it to a function the caller gave: the value, what is done, where.
    fn needs(&self, cx: &Ctx<'_>, f: Fid) -> Result<Vec<(Src, Need, u32)>, No> {
        let fun = &self.funs[f];
        let mi = fun.module;
        let m = self.mods.get(mi);
        let mut out = vec![];
        let s = |e: &Expression| self.src(cx, f, e, 0);
        for &x in &fun.members {
            let (obj, key) = match m.nodes.kind(x) { AstKind::StaticMemberExpression(s) => (&s.object, None), AstKind::ComputedMemberExpression(c) => (&c.object, Some(&c.expression)), AstKind::PrivateFieldExpression(p) => (&p.object, None), _ => continue };
            if !m.is_written(x) && !self.is_callee(mi, x) && !self.is_namespace(mi, obj) { let o = s(obj); if matches!(o, Src::Caller(..) | Src::Unknown) { out.push((o, Need::Read, m.nodes.kind(x).span().start)); } }
            if m.is_written(x) {
                out.push((s(obj), Need::Write, m.nodes.kind(x).span().start));
                // (a list's length set: what it is set to is converted)
                if let AstKind::StaticMemberExpression(sm) = m.nodes.kind(x) { if sm.property.name == "length" { if let AstKind::AssignmentExpression(a) = m.nodes.parent_kind(m.outer(x)) { out.push((s(&a.right), Need::Prim, a.span.start)); } } }
            }
            if let Some(k) = key { if !matches!(unwrap(k), Expression::NumericLiteral(_) | Expression::StringLiteral(_)) { out.push((s(k), Need::Prim, k.span().start)); } }
        }
        for &c in &fun.calls {
            let (callee, args, at): (&Expression, Vec<&Argument>, u32) = match m.nodes.kind(c) { AstKind::CallExpression(x) => (&x.callee, x.arguments.iter().collect(), x.span.start), AstKind::TaggedTemplateExpression(t) => (&t.tag, vec![], t.span.start), _ => continue };
            // (a tag is called with the template's strings and what is put in it: only the language's `String.raw` is read)
            if let AstKind::TaggedTemplateExpression(t) = m.nodes.kind(c) { if !matches!(unwrap(&t.tag), Expression::StaticMemberExpression(x) if matches!(&x.object, Expression::Identifier(o) if o.name == "String" && m.symbol(o).is_none()) && x.property.name == "raw") { return Err(no(mi, at, "it calls a tag: what is put in the template is given to it")); } }
            let arg = |i: usize| args.get(i).and_then(|a| a.as_expression());
            let every = |need: Need, out: &mut Vec<(Src, Need, u32)>| for a in &args { match a.as_expression() { Some(e) if need == Need::Lend && prim_expr(e) => {} Some(e) => out.push((s(e), need.clone(), at)), None => out.push((Src::Unknown, Need::Iter, at)) } };
            match unwrap(callee) {
                Expression::Identifier(i) if m.symbol(i).is_none() => match i.name.as_str() {
                    "Boolean" | "Array" => {}
                    "structuredClone" => { if args.len() > 1 { return Err(no(mi, at, "structuredClone with a transfer list: what it moves is taken from the one it had")); } every(Need::Data, &mut out); }
                    _ => every(Need::Prim, &mut out),
                },
                e => match e.as_member_expression() {
                    Some(me) => {
                        let n = member_name(me);
                        let obj = unwrap(me.object());
                        if let (Expression::Identifier(o), Some(n)) = (obj, n.as_deref()) { if m.symbol(o).is_none() {
                            match (o.name.as_str(), n) {
                                ("Object", "keys" | "values" | "entries" | "getOwnPropertyNames" | "getOwnPropertySymbols" | "getOwnPropertyDescriptors" | "getOwnPropertyDescriptor" | "hasOwn") => if let Some(x) = arg(0) { out.push((s(x), Need::Keys, at)); },
                                ("Object", "fromEntries") | ("Array", "from") => { if let Some(x) = arg(0) { out.push((s(x), Need::Iter, at)); if n == "fromEntries" { out.push((s(x), Need::Items, at)); } } if let Some(cb) = arg(1) { out.push((s(cb), Need::Call, at)); } }
                                ("Object", w) if object_writes(w) => { if let Some(x) = arg(0) { out.push((s(x), Need::Write, at)); } for a in args.iter().skip(1) { if let Some(x) = a.as_expression() { out.push((s(x), Need::Keys, at)); } } }
                                ("Object", "is" | "getPrototypeOf" | "isFrozen" | "isSealed" | "isExtensible") | ("Array", "isArray") | ("ArrayBuffer", "isView") => {}
                                ("JSON", "stringify") => { if let Some(x) = arg(0) { out.push((s(x), Need::Data, at)); } for a in args.iter().skip(1) { if let Some(x) = a.as_expression() { out.push((s(x), Need::Data, at)); } } }
                                ("JSON", "parse") => { if let Some(x) = arg(0) { out.push((s(x), Need::Prim, at)); } if let Some(x) = arg(1) { out.push((s(x), Need::Call, at)); } }
                                _ => every(Need::Prim, &mut out),
                            }
                            continue;
                        } }
                        let recv = s(obj);
                        // MO-15f: what changes as it is used — an iterator stepped, a regular expression's `lastIndex` — is
                        // written by a read of it. `pure` refuses such state where it is read (`frozen`), `reads` does not ask
                        // what it reads: in a quiet call, stepping or testing what the package holds is a write of it
                        if self.quiet.get() {
                            let plain_re = |e: &Expression| -> bool { let Expression::Identifier(i) = unwrap(e) else { return false }; let Some(sy) = m.symbol(i) else { return false }; let d = m.scoping.symbol_declaration(sy); match m.nodes.kind(d) { AstKind::VariableDeclarator(v) => match v.init.as_ref().map(unwrap) { Some(Expression::RegExpLiteral(r)) => !r.regex.flags.contains(RegExpFlags::G) && !r.regex.flags.contains(RegExpFlags::Y), Some(Expression::StringLiteral(_) | Expression::NumericLiteral(_) | Expression::TemplateLiteral(_)) => true, _ => false }, _ => false } };
                            if let Some(k) = n.as_deref() {
                                if matches!(recv, Src::State | Src::Code) && (matches!(k, "next" | "return" | "throw") || (matches!(k, "test" | "exec") && !plain_re(obj))) { out.push((recv.clone(), Need::Write, at)); }
                                // (…and a pattern the caller gave may be one: a /g regular expression's `lastIndex` is the caller's)
                                if matches!(k, "match" | "matchAll" | "replace" | "replaceAll" | "search" | "split") { for (j, a) in args.iter().enumerate() { if let Some(x) = a.as_expression() { if !plain_re(x) { let sx = s(x); if matches!(sx, Src::State) || (j == 0 && matches!(sx, Src::Caller(..) | Src::Unknown)) { out.push((sx, Need::Write, at)); } } } } }
                            }
                        }
                        let Some(n) = n else { if !matches!(recv, Src::Own | Src::State) { out.push((recv, Need::Method("*".into()), at)); } every(Need::Lend, &mut out); continue };
                        if matches!(n.as_str(), "call" | "apply") {
                            // (`Object.prototype.hasOwnProperty.call(x, k)`: the language's method, called on x)
                            if let Expression::StaticMemberExpression(pm) = obj { if let Expression::StaticMemberExpression(pp) = unwrap(&pm.object) { if pp.property.name == "prototype" && matches!(unwrap(&pp.object), Expression::Identifier(o) if m.symbol(o).is_none()) {
                                if n == "apply" { return Err(no(mi, at, "it applies a built-in's method to a list of arguments")); }
                                if let Some(x) = arg(0) { let r = s(x); if matches!(r, Src::Caller(..) | Src::Unknown) { out.push((r, Need::Method(pm.property.name.to_string()), at)); } }
                                for a in args.iter().skip(1) { match a.as_expression() { Some(x) => out.push((s(x), Need::Prim, at)), None => out.push((Src::Unknown, Need::Iter, at)) } }
                                continue;
                            } } }
                            out.push((recv.clone(), Need::Call, at)); if n == "apply" { if let Some(x) = arg(1) { out.push((s(x), Need::Iter, at)); } } continue;
                        }
                        let pkg = self.by_prop.contains_key(&n) || self.by_prop.contains_key("*");
                        match &recv {
                            Src::Caller(..) | Src::Unknown => { out.push((recv.clone(), Need::Method(n.clone()), at)); if !builtin_method(&n) { every(Need::Lend, &mut out); } }
                            _ => if !pkg && !builtin_method(&n) && !(self.quiet.get() && QUIET_PRIM.contains(&n.as_str())) { return Err(no(mi, at, format!("it calls .{n}(), which is no function of the code and no built-in's method"))); },
                        }
                        if MUTATES.contains(&n.as_str()) { out.push((recv.clone(), Need::Write, at)); }
                        let cmp = args.first().and_then(|a| a.as_expression()).and_then(|x| self.fn_of_expr(mi, x));
                        if matches!(n.as_str(), "join" | "toString" | "toLocaleString") || matches!(n.as_str(), "sort" | "toSorted") && cmp.is_none() { out.push((recv.clone(), Need::Items, at)); }
                        // (what a callback answers that the method converts: a comparator's, a replacer's)
                        let conv_cb = match n.as_str() { "sort" | "toSorted" => cmp, "replace" | "replaceAll" => args.get(1).and_then(|a| a.as_expression()).and_then(|x| self.fn_of_expr(mi, x)), _ => None };
                        if let Some(g) = conv_cb { for e in self.returned(g) { out.push((self.src(cx, g, e, 0), Need::Prim, at)); } }
                        if builtin_method(&n) {
                            // (what the language's methods are given: converted, but for what a list holds or a callback)
                            for (k, a) in args.iter().enumerate() {
                                let Some(x) = a.as_expression() else { out.push((Src::Unknown, Need::Iter, at)); continue };
                                let holds = matches!(n.as_str(), "push" | "unshift" | "concat" | "includes" | "indexOf" | "lastIndexOf" | "set" | "add" | "has" | "get" | "delete" | "fill" | "with") && (k == 0 || matches!(n.as_str(), "push" | "unshift" | "concat" | "set"));
                                if CALLS_BACK.contains(&n.as_str()) && self.fn_of_expr(mi, x).is_some() { continue; }
                                if CALLS_BACK.contains(&n.as_str()) && k == 0 && !matches!(n.as_str(), "replace" | "replaceAll") { out.push((s(x), Need::Call, at)); continue; }
                                let holds = holds && !(n == "with" && k == 0);
                                if !holds { out.push((s(x), Need::Prim, at)); } else { out.push((s(x), Need::Put, at)); }
                            }
                        }
                    }
                    None => {
                        let c = s(e);
                        if !matches!(c, Src::Own | Src::Code) { out.push((c, Need::Call, at)); every(Need::Lend, &mut out); }
                    }
                },
            }
        }
        for &c in &fun.news {
            let AstKind::NewExpression(n) = m.nodes.kind(c) else { continue };
            if let Some(o) = self.ctor_of_value(&n.callee) { match s(o) { x @ Src::Caller(..) => out.push((x, Need::Read, n.span.start)), Src::Own => {} _ => return Err(no(mi, n.span.start, "it makes another of what it does not know with its constructor (`new x.constructor(…)`)")) } for a in &n.arguments { match a.as_expression() { Some(x) if prim_expr(x) => {} Some(x) => out.push((s(x), Need::Lend, n.span.start)), None => out.push((Src::Unknown, Need::Iter, n.span.start)) } } continue; }
            // (MO-15f: what an Intl formatter is given, a locale and options, is read: data)
            if let Expression::StaticMemberExpression(x) = unwrap(&n.callee) { if matches!(unwrap(&x.object), Expression::Identifier(o) if o.name == "Intl" && m.symbol(o).is_none()) { for a in &n.arguments { match a.as_expression() { Some(x) => out.push((s(x), Need::Keys, n.span.start)), None => out.push((Src::Unknown, Need::Iter, n.span.start)) } } continue; } }
            if let Expression::Identifier(i) = unwrap(&n.callee) { if m.symbol(i).is_none() {
                let need = match i.name.as_str() { "Map" | "Set" | "WeakMap" | "WeakSet" | "Uint8Array" | "Uint16Array" | "Uint32Array" | "Int8Array" | "Int16Array" | "Int32Array" | "Float32Array" | "Float64Array" | "Uint8ClampedArray" | "BigInt64Array" | "BigUint64Array" => Need::Iter, "Object" => Need::Lend, _ => Need::Prim };
                for a in &n.arguments { match a.as_expression() { Some(x) => out.push((s(x), need.clone(), n.span.start)), None => out.push((Src::Unknown, Need::Iter, n.span.start)) } }
            } }
        }
        for n in m.nodes.iter() { if let AstKind::ArrayExpression(a) = n.kind() { if self.fid_of(mi, n.id()) == f { for x in a.elements.iter().filter_map(|x| x.as_expression()) { out.push((s(x), Need::Put, a.span.start)); } } } }
        for &x in &fun.members { if let AstKind::ComputedMemberExpression(c) = m.nodes.kind(x) { if m.is_written(x) { if let AstKind::AssignmentExpression(a) = m.nodes.parent_kind(m.outer(x)) { out.push((s(&a.right), Need::Put, c.span.start)); } } } }
        for &l in &fun.literals { if let AstKind::ObjectProperty(p) = m.nodes.kind(l) { if p.computed { if let Some(k) = p.key.as_expression() { if !matches!(unwrap(k), Expression::NumericLiteral(_) | Expression::StringLiteral(_)) { out.push((s(k), Need::Prim, p.span.start)); } } } } }
        // a name written: the call's own, a scratch name of the module's, or nothing that was there before the call
        for &r in &fun.idents {
            if !m.scoping_write(r) { continue; }
            let AstKind::IdentifierReference(i) = m.nodes.kind(r) else { continue };
            let at = i.span.start;
            let Some(sy) = m.symbol(i) else { return Err(no(mi, at, format!("it sets the global {}", i.name))) };
            if m.imports.contains_key(&sy) { return Err(no(mi, at, format!("it sets {}, another module's", i.name))); }
            if m.at_top(sy) { match self.scratch(mi, sy) { Ok(w) => { self.rules.borrow_mut().insert(w); continue; } Err(_) => return Err(no(mi, at, format!("it sets {}, the module's state", i.name))) } }
            let g = self.decl_fn(mi, sy);
            if g == f { continue; }
            if !(cx.called.contains(&g) && !self.at_load.contains(&g) && self.funs[g].node.is_some()) { return Err(no(mi, at, format!("it sets {}, which {} keeps from before the call", i.name, if self.funs[g].node.is_none() || self.at_load.contains(&g) { "the module" } else { "a function an earlier call made" }))); }
        }
        // what of the language's changes as it is used — a regular expression with g or y, an iterator — may go only where it
        // is used up now (a method of it called, a loop over it): answered, a later read of it would change it
        for n in m.nodes.iter() {
            if self.fid_of(mi, n.id()) != f || fun.node == Some(n.id()) { continue; }
            let stateful = match n.kind() {
                AstKind::RegExpLiteral(r) => r.regex.flags.contains(RegExpFlags::G) || r.regex.flags.contains(RegExpFlags::Y),
                AstKind::CallExpression(c) => unwrap(&c.callee).as_member_expression().and_then(member_name).is_some_and(|k| matches!(k.as_str(), "keys" | "values" | "entries" | "matchAll") && !self.by_prop.contains_key(&k)) && !matches!(unwrap(&c.callee).as_member_expression().map(|me| unwrap(me.object())), Some(Expression::Identifier(o)) if m.symbol(o).is_none()),
                _ => false,
            };
            if stateful && !self.used_up(mi, n.id(), 0) { return Err(no(mi, n.span().start, "it makes what changes as it is used (a regular expression with g or y, an iterator), and lets it go")); }
        }
        // what is converted, iterated, listed
        let mi_nodes = m.nodes.iter().filter(|n| fun.node != Some(n.id()) && self.fid_of(mi, n.id()) == f);
        for n in mi_nodes {
            let at = n.span().start;
            match n.kind() {
                AstKind::BinaryExpression(b) => match b.operator {
                    BinaryOperator::StrictEquality | BinaryOperator::StrictInequality => {}
                    BinaryOperator::Equality | BinaryOperator::Inequality if matches!(unwrap(&b.left), Expression::NullLiteral(_)) || matches!(unwrap(&b.right), Expression::NullLiteral(_)) || matches!(unwrap(&b.right), Expression::Identifier(i) if i.name == "undefined") => {}
                    BinaryOperator::Instanceof => { if !matches!(unwrap(&b.right), Expression::Identifier(i) if m.symbol(i).is_none() && builtin_ctor(&i.name)) { return Err(no(mi, at, "it asks `instanceof` of what is not the language's: a class may answer it with code")); } }
                    BinaryOperator::In => { out.push((s(&b.right), Need::Keys, at)); out.push((s(&b.left), Need::Prim, at)); }
                    _ => { out.push((s(&b.left), Need::Prim, at)); out.push((s(&b.right), Need::Prim, at)); }
                },
                AstKind::UnaryExpression(u) => if matches!(u.operator, UnaryOperator::UnaryPlus | UnaryOperator::UnaryNegation | UnaryOperator::BitwiseNot) { out.push((s(&u.argument), Need::Prim, at)); },
                AstKind::TemplateLiteral(t) => if !matches!(m.nodes.parent_kind(n.id()), AstKind::TaggedTemplateExpression(_)) { for e in &t.expressions { out.push((s(e), Need::Prim, at)); } },
                AstKind::UpdateExpression(u) => if let SimpleAssignmentTarget::AssignmentTargetIdentifier(i) = &u.argument { if let Some(sy) = m.symbol(i) { out.push((self.ident_src(cx, f, mi, sy, 0), Need::Prim, at)); } },
                AstKind::AssignmentExpression(a) => {
                    if !matches!(a.operator, AssignmentOperator::Assign | AssignmentOperator::LogicalAnd | AssignmentOperator::LogicalOr | AssignmentOperator::LogicalNullish) { out.push((s(&a.right), Need::Prim, at)); if let AssignmentTarget::AssignmentTargetIdentifier(i) = &a.left { if let Some(sy) = m.symbol(i) { out.push((self.ident_src(cx, f, mi, sy, 0), Need::Prim, at)); } } }
                    match &a.left { AssignmentTarget::ArrayAssignmentTarget(_) => out.push((s(&a.right), Need::Iter, at)), AssignmentTarget::ObjectAssignmentTarget(o) => if o.rest.is_some() { out.push((s(&a.right), Need::Keys, at)); }, _ => {} }
                }
                AstKind::ForOfStatement(x) => {
                    let r = s(&x.right);
                    out.push((r.clone(), Need::Iter, at));
                    if let ForStatementLeft::VariableDeclaration(v) = &x.left { for d in &v.declarations { pattern_needs(&d.id, vec![], &mut |path, need| out.push((extend(cx, self, item(r.clone()), &path), need, at))); } }
                }
                AstKind::ForInStatement(x) => out.push((s(&x.right), Need::Keys, at)),
                AstKind::SpreadElement(x) => out.push((s(&x.argument), if matches!(m.nodes.parent_kind(n.id()), AstKind::ObjectExpression(_)) { Need::Keys } else { Need::Iter }, at)),
                AstKind::VariableDeclarator(v) => if let (Some(init), true) = (&v.init, pattern_has(&v.id)) { let b = s(init); pattern_needs(&v.id, vec![], &mut |path, need| out.push((extend(cx, self, b.clone(), &path), need, at))); },
                _ => {}
            }
        }
        Ok(out)
    }
    /// What `f`'s parameters' patterns do with what they are given: an array pattern iterates it, a rest lists its names.
    fn param_needs(&self, f: Fid) -> Vec<(Src, Need, u32)> {
        let fun = &self.funs[f];
        let Some(node) = fun.node else { return vec![] };
        let m = self.mods.get(fun.module);
        let params = match m.nodes.kind(node) { AstKind::Function(x) => &x.params, AstKind::ArrowFunctionExpression(x) => &x.params, _ => return vec![] };
        let mut out = vec![];
        for (i, p) in params.items.iter().enumerate() { pattern_needs(&p.pattern, vec![], &mut |path, need| out.push((Src::Caller(f, Recv::Param(i), path), need, p.span.start))); }
        out
    }
    /// What each function of the call needs of what its caller gives it (`Param`) and of the object it is a method of (`This`),
    /// at a path: every need of the call's code is met where it is made, or handed to the caller — or the first that cannot be.
    fn summaries(&self, cx: &Ctx<'_>) -> Result<HashMap<Fid, BTreeSet<(Recv, Vec<Step>, Need)>>, No> {
        let mut sm: HashMap<Fid, BTreeSet<(Recv, Vec<Step>, Need)>> = HashMap::new();
        let mut fs: Vec<Fid> = cx.called.iter().copied().collect();
        fs.sort_unstable();
        let mut own: Vec<(Fid, Vec<(Src, Need, u32)>)> = vec![];
        for &f in &fs { let mut v = self.needs(cx, f)?; v.extend(self.param_needs(f)); own.push((f, v)); }
        let values: Vec<Fid> = self.values.iter().copied().filter(|v| cx.called.contains(v)).collect();
        let conv: Vec<Fid> = ["toString", "valueOf", "@@toPrimitive", "toJSON"].iter().flat_map(|k| self.by_prop.get(*k).into_iter().flatten().copied()).filter(|g| cx.called.contains(g)).collect();
        let iter: Vec<Fid> = ["@@iterator", "next", "return"].iter().flat_map(|k| self.by_prop.get(*k).into_iter().flatten().copied()).filter(|g| cx.called.contains(g)).collect();
        let mut changed = true;
        while changed {
            changed = false;
            for (f, v) in &own {
                for (s, need, at) in v {
                    if *need == Need::Put && self.items.get() { changed |= self.apply(*f, s.clone(), Need::Prim, *at, &mut sm)?; }
                    changed |= self.apply(*f, s.clone(), need.clone(), *at, &mut sm)?;
                    // (what a conversion or an iteration of a value runs is a method of it)
                    let by: &[Fid] = match need { Need::Prim => &conv, Need::Iter => &iter, _ => &[] };
                    for g in by { for (r, q, n2) in sm.get(g).cloned().into_iter().flatten() { if r == Recv::This { changed |= self.apply(*f, extend(cx, self, s.clone(), &q), n2, *at, &mut sm)?; } } }
                }
            }
            for &f in &fs {
                let fun = &self.funs[f];
                let mi = fun.module;
                let m = self.mods.get(mi);
                // a property read or written that may run a getter or a setter: `this` is what it is read off
                for &x in &fun.members {
                    let (obj, k) = match m.nodes.kind(x) { AstKind::StaticMemberExpression(s) => (&s.object, Some(s.property.name.to_string())), AstKind::ComputedMemberExpression(c) => (&c.object, None), AstKind::PrivateFieldExpression(p) => (&p.object, Some(format!("#{}", p.field.name))), _ => continue };
                    let table = if m.is_written(x) { &self.setters } else { &self.getters };
                    let gs: Vec<Fid> = match &k { Some(k) => table.get(k).into_iter().chain(table.get("*")).flatten().copied().collect(), None => table.values().flatten().copied().collect() };
                    if gs.is_empty() { continue; }
                    let at = m.nodes.kind(x).span().start;
                    for g in gs { for (r, q, n2) in sm.get(&g).cloned().into_iter().flatten() { if r == Recv::This { let s = self.src(cx, f, obj, 0); changed |= self.apply(f, extend(cx, self, s, &q), n2, at, &mut sm)?; } } }
                }
                for &c in fun.calls.iter().chain(&fun.news) {
                    let (args, recv, at, new, shifted): (Vec<&Argument>, Option<&Expression>, u32, bool, bool) = match m.nodes.kind(c) {
                        AstKind::CallExpression(x) => { let me = unwrap(&x.callee).as_member_expression(); let sh = me.and_then(member_name).is_some_and(|n| n == "call" || n == "apply"); (x.arguments.iter().collect(), me.map(|me| me.object()), x.span.start, false, sh) }
                        AstKind::NewExpression(x) => (x.arguments.iter().collect(), None, x.span.start, true, false),
                        _ => continue,
                    };
                    let tg = if new { match m.nodes.kind(c) { AstKind::NewExpression(n) => match self.made_by(mi, &n.callee, at) { Ok(Some((Some(g), _))) => Targets::Fns(vec![g]), _ => Targets::None }, _ => Targets::None } } else { self.targets(mi, c, cx.entry)? };
                    // (a function the export was given is the caller's, MO-8j: what it runs is not the package's to read)
                    let given = !new && matches!(m.nodes.kind(c), AstKind::CallExpression(x) if matches!(self.src(cx, f, &x.callee, 0), Src::Caller(h, Recv::Param(_), _) if h == cx.root));
                    let callees: Vec<Fid> = match tg { Targets::Fns(v) => v, Targets::Wild if given => vec![], Targets::Wild => values.clone(), Targets::None => vec![] };
                    let apply = shifted && matches!(m.nodes.kind(c), AstKind::CallExpression(x) if unwrap(&x.callee).as_member_expression().and_then(member_name).as_deref() == Some("apply"));
                    for g in &callees {
                        for (r, q, need) in sm.get(g).cloned().into_iter().flatten() {
                            let e: Option<&Expression> = match r {
                                Recv::Param(i) => {
                                    let j = if shifted { i + 1 } else { i };
                                    if apply || args.iter().take(j + 1).any(|a| matches!(a, Argument::SpreadElement(_))) { if need == Need::Lend { continue; } return Err(no(mi, at, format!("it spreads arguments into a function that {} one ({})", need.verb(), self.name_of(*g)))); }
                                    match args.get(j).and_then(|a| a.as_expression()) { Some(e) => Some(e), None => continue }
                                }
                                Recv::This => if new { continue } else if shifted { match args.first().and_then(|a| a.as_expression()) { Some(e) => Some(e), None => continue } } else { match recv { Some(e) => Some(e), None => continue } },
                            };
                            let Some(e) = e else { continue };
                            let s = extend(cx, self, self.src(cx, f, e, 0), &q);
                            changed |= self.apply(f, s, need, at, &mut sm)?;
                        }
                    }
                }
            }
        }
        Ok(sm)
    }
    /// One need, of a value: met (what the call made, the package's code or state, for what does not change it), handed to
    /// the function whose parameter the value is, or not met.
    fn apply(&self, f: Fid, s: Src, need: Need, at: u32, sm: &mut HashMap<Fid, BTreeSet<(Recv, Vec<Step>, Need)>>) -> Result<bool, No> {
        let mi = self.funs[f].module;
        match s {
            Src::Own => match need { Need::Items => { let was = self.items.replace(true); Ok(!was) } Need::Lend => Err(no(mi, at, "it gives a function it does not know an object the call made: that function may keep it, and change it later")), Need::Data => Err(no(mi, at, "it copies what the call made, whose parts may be anything")), _ => Ok(false) },
            _ if need == Need::Put => Ok(false),
            Src::Code => if need == Need::Write { Err(no(mi, at, "it writes a function or a class of the package's")) } else { Ok(false) },
            Src::State => match need {
                Need::Write => Err(no(mi, at, "it writes the package's state (what its modules made as they loaded, or an earlier call made)")),
                Need::Lend => Err(no(mi, at, "it gives the package's state to a function it does not know")),
                _ => Ok(false),
            },
            Src::Caller(g, r, mut p) => { if p.len() > 6 { p.truncate(6); p.push(Step::Any); } Ok(sm.entry(g).or_default().insert((r, p, need))) }
            Src::Unknown => Err(no(mi, at, format!("it {} what may be anything (a value the reading cannot tell the source of)", need.verb()))),
        }
    }
}
/// A need of a value, by what is done with it.
#[derive(Clone, PartialEq, Eq, Hash, Debug, PartialOrd, Ord)]
enum Need { Write, /** a property read off it: a getter of what is no data may answer what nothing tracks */ Read, Prim, Iter, Keys, Data, Call, Lend, Method(String), /** what a list holds is converted */ Items, /** a value put in a list */ Put }
impl Need {
    fn verb(&self) -> String {
        match self { Need::Write => "changes".into(), Need::Read => "reads a property of".into(), Need::Prim => "converts".into(), Need::Iter => "iterates".into(), Need::Keys => "lists the names of".into(), Need::Data => "copies".into(), Need::Call => "calls".into(), Need::Lend => "gives a function it does not know".into(), Need::Method(k) => format!("calls .{k}() of"), Need::Items => "converts what is held by".into(), Need::Put => "keeps".into() }
    }
    fn kind(&self) -> String {
        match self { Need::Write => "its own".into(), Need::Read => "data".into(), Need::Prim => "a primitive".into(), Need::Iter => "a list".into(), Need::Keys | Need::Data => "data".into(), Need::Call => "a function".into(), Need::Lend | Need::Put => "".into(), Need::Method(k) => format!("a value whose .{k}() is the language's, or a function the row shows"), Need::Items => "a list of primitives".into() }
    }
}
#[derive(Clone, PartialEq, Eq, Hash, Debug, PartialOrd, Ord)]
enum Step { F(String), Item, /** what a function answers */ Ret, Any }
#[derive(Clone, PartialEq, Debug)]
enum Src { Own, Code, State, Caller(Fid, Recv, Vec<Step>), Unknown }
fn merge(a: Src, b: Src) -> Src { if a == b { a } else if a == Src::Own { b } else if b == Src::Own { a } else if matches!((&a, &b), (Src::Code, Src::State) | (Src::State, Src::Code)) { Src::State } else { Src::Unknown } }
fn item(s: Src) -> Src { match s { Src::Caller(g, r, mut p) => { p.push(Step::Item); Src::Caller(g, r, p) } Src::State => Src::State, _ => Src::Unknown } }
fn extend(cx: &Ctx<'_>, o: &Own<'_, '_, '_>, s: Src, q: &[Step]) -> Src {
    if q.is_empty() { return s; }
    match s {
        Src::Own => if q.iter().all(|x| matches!(x, Step::F(k) if o.owned_name(cx, k))) { Src::Own } else { Src::Unknown },
        Src::Code | Src::State => Src::State,
        Src::Caller(g, r, mut p) => { p.extend(q.iter().cloned()); Src::Caller(g, r, p) }
        Src::Unknown => Src::Unknown,
    }
}
/// The path at which a pattern binds a name.
fn binding_path(p: &BindingPattern, s: SymbolId) -> Option<Vec<Step>> {
    match p {
        BindingPattern::BindingIdentifier(b) => (b.symbol_id.get() == Some(s)).then(Vec::new),
        BindingPattern::AssignmentPattern(a) => binding_path(&a.left, s),
        BindingPattern::ObjectPattern(o) => {
            for x in &o.properties { if let Some(mut r) = binding_path(&x.value, s) { r.insert(0, static_key(&x.key, x.computed).map_or(Step::Any, Step::F)); return Some(r); } }
            o.rest.as_ref().and_then(|r| binding_path(&r.argument, s)).map(|mut r| { r.insert(0, Step::Any); r })
        }
        BindingPattern::ArrayPattern(a) => {
            for x in a.elements.iter().flatten() { if let Some(mut r) = binding_path(x, s) { r.insert(0, Step::Item); return Some(r); } }
            a.rest.as_ref().and_then(|r| binding_path(&r.argument, s)).map(|mut r| { r.insert(0, Step::Item); r })
        }
    }
}
/// What destructuring does with what it is given: an array pattern iterates it, an object's rest lists its names.
fn pattern_needs(p: &BindingPattern, path: Vec<Step>, out: &mut dyn FnMut(Vec<Step>, Need)) {
    match p {
        BindingPattern::BindingIdentifier(_) => {}
        BindingPattern::AssignmentPattern(a) => pattern_needs(&a.left, path, out),
        BindingPattern::ObjectPattern(o) => {
            if !o.properties.is_empty() { out(path.clone(), Need::Read); }
            for x in &o.properties { let mut q = path.clone(); q.push(static_key(&x.key, x.computed).map_or(Step::Any, Step::F)); pattern_needs(&x.value, q, out); }
            if o.rest.is_some() { out(path, Need::Keys); }
        }
        BindingPattern::ArrayPattern(a) => {
            out(path.clone(), Need::Iter);
            for x in a.elements.iter().flatten() { let mut q = path.clone(); q.push(Step::Item); pattern_needs(x, q, out); }
        }
    }
}
/// An expression whose value is a primitive whatever it is given: a literal, an operator's answer.
fn prim_expr(e: &Expression) -> bool { matches!(unwrap(e), Expression::NumericLiteral(_) | Expression::StringLiteral(_) | Expression::BooleanLiteral(_) | Expression::NullLiteral(_) | Expression::BigIntLiteral(_) | Expression::TemplateLiteral(_) | Expression::BinaryExpression(_) | Expression::UnaryExpression(_) | Expression::UpdateExpression(_)) || matches!(unwrap(e), Expression::Identifier(i) if i.name == "undefined") }
fn pattern_has(p: &BindingPattern) -> bool { !matches!(p, BindingPattern::BindingIdentifier(_)) }
const ARRAY_OK: &[&str] = &["includes", "indexOf", "lastIndexOf", "join", "at", "slice", "concat", "flat", "flatMap", "map", "filter", "forEach", "find", "findIndex", "findLast", "findLastIndex", "some", "every", "reduce", "reduceRight", "toSorted", "toReversed", "toSpliced", "with", "keys", "values", "entries"];
const STRING_OK: &[&str] = &["charAt", "charCodeAt", "codePointAt", "at", "endsWith", "startsWith", "includes", "indexOf", "lastIndexOf", "normalize", "padEnd", "padStart", "repeat", "slice", "substring", "substr", "toLowerCase", "toUpperCase", "trim", "trimStart", "trimEnd", "split", "concat", "toFixed", "toPrecision", "toExponential", "toString", "valueOf", "isWellFormed", "toWellFormed", "replace", "replaceAll", "match", "search", "localeCompare"];
/// Whether a type is data with no function anywhere in it.
fn no_fn(tys: &Types, t: u32, d: u8) -> bool {
    if d > 6 { return false; }
    match &tys.0[t as usize] {
        Ty::Num | Ty::Prim => true,
        Ty::Arr(e) | Ty::Rest(e) | Ty::Set(e) => no_fn(tys, *e, d + 1),
        Ty::Map(k, v) => no_fn(tys, *k, d + 1) && no_fn(tys, *v, d + 1),
        Ty::Tuple(xs) | Ty::Union(xs) => xs.iter().all(|x| no_fn(tys, *x, d + 1)),
        Ty::Rec(f) => f.values().all(|x| no_fn(tys, *x, d + 1)),
        _ => false,
    }
}
/// Whether what the row types a parameter (at a path below it) meets a need.
fn satisfies(tys: &Types, t: u32, path: &[Step], need: &Need) -> bool {
    let ty = &tys.0[t as usize];
    if let Ty::Union(ms) = ty { return !ms.is_empty() && ms.iter().all(|x| satisfies(tys, *x, path, need)); }
    if let Some((first, rest)) = path.split_first() {
        return match (ty, first) {
            (Ty::Rec(f), Step::F(k)) => f.get(k).is_some_and(|n| satisfies(tys, *n, rest, need)),
            (Ty::Arr(e) | Ty::Rest(e) | Ty::Set(e), Step::Item) => satisfies(tys, *e, rest, need),
            (Ty::Fn { answers: true, ret, .. }, Step::Ret) => satisfies(tys, *ret, rest, need),
            (Ty::Tuple(items), Step::Item) => items.iter().all(|x| satisfies(tys, *x, rest, need)),
            (Ty::Tuple(items), Step::F(k)) => k.parse::<usize>().ok().and_then(|i| items.get(i)).is_some_and(|x| satisfies(tys, *x, rest, need)) || k == "length" && rest.is_empty() && matches!(need, Need::Prim | Need::Lend),
            (Ty::Arr(_) | Ty::Rest(_), Step::F(k)) => k == "length" && rest.is_empty() && matches!(need, Need::Prim | Need::Lend),
            (Ty::Num | Ty::Prim, Step::F(k)) => k == "length" && rest.is_empty() && matches!(need, Need::Prim | Need::Lend),
            _ => false,
        };
    }
    match (ty, need) {
        // (a callback of the caller's is given primitives and the caller's own data, never a function: MO-8j)
        (_, Need::Lend) => no_fn(tys, t, 0),
        (_, Need::Write) => false,
        (_, Need::Put) => true,
        (Ty::Num | Ty::Prim | Ty::Rec(_) | Ty::Arr(_) | Ty::Tuple(_) | Ty::Rest(_) | Ty::Map(..) | Ty::Set(_), Need::Read) => true,
        (Ty::Num | Ty::Prim, Need::Prim | Need::Keys | Need::Data) => true,
        (Ty::Arr(e) | Ty::Rest(e) | Ty::Set(e), Need::Items) => satisfies(tys, *e, &[], &Need::Prim),
        (Ty::Tuple(items), Need::Items) => items.iter().all(|x| satisfies(tys, *x, &[], &Need::Prim)),
        (Ty::Arr(_) | Ty::Tuple(_) | Ty::Rest(_) | Ty::Set(_) | Ty::Map(..) | Ty::Prim, Need::Iter) => true,
        // (a record's type does not say it has no more: what more it has may be a getter, a `toJSON`)
        (Ty::Arr(_) | Ty::Tuple(_) | Ty::Rest(_), Need::Keys) => true,
        // (MO-8j: a callback is the caller's where the row shows one that answers something)
        (Ty::Fn { answers, .. }, Need::Call) => *answers,
        // (what converts the items: they are primitives)
        (Ty::Arr(e) | Ty::Rest(e), Need::Method(k)) if matches!(k.as_str(), "join" | "toSorted" | "toString" | "toLocaleString") => satisfies(tys, *e, &[], &Need::Prim),
        (Ty::Tuple(items), Need::Method(k)) if matches!(k.as_str(), "join" | "toSorted" | "toString" | "toLocaleString") => items.iter().all(|x| satisfies(tys, *x, &[], &Need::Prim)),
        (Ty::Arr(_) | Ty::Tuple(_) | Ty::Rest(_), Need::Method(k)) => ARRAY_OK.contains(&k.as_str()),
        (Ty::Num | Ty::Prim, Need::Method(k)) => STRING_OK.contains(&k.as_str()),
        (Ty::Map(..) | Ty::Set(_), Need::Method(k)) => matches!(k.as_str(), "get" | "has" | "forEach" | "keys" | "values" | "entries"),
        (Ty::Rec(f), Need::Method(k)) => f.get(k).is_some_and(|x| matches!(tys.0[*x as usize], Ty::Fn { answers: true, .. })),
        _ => false,
    }
}
impl<'m, 'a, 'r> Own<'m, 'a, 'r> {
    fn name_of(&self, g: Fid) -> String {
        let fun = &self.funs[g];
        let m = self.mods.get(fun.module);
        let Some(node) = fun.node else { return "the module's code".into() };
        let n = match m.nodes.kind(node) { AstKind::Function(f) => f.id.as_ref().map(|i| i.name.to_string()), _ => None }
            .or_else(|| match m.nodes.parent_kind(m.outer(node)) { AstKind::VariableDeclarator(d) => match &d.id { BindingPattern::BindingIdentifier(b) => Some(b.name.to_string()), _ => None }, AstKind::ObjectProperty(p) => static_key(&p.key, p.computed), AstKind::MethodDefinition(p) => static_key(&p.key, p.computed), _ => None })
            .unwrap_or_else(|| "a function".into());
        format!("{n}, {}:{}", short(&m.path), m.line(m.nodes.kind(node).span().start))
    }

    // ---- what the call reads ----
    /// Every name the call reads besides what it was given: its state is written by nothing after the modules load.
    /// **The capability scan**: a name of the world the call's code names (a clock, storage, the network, the page, the
    /// console, a timer, the global object): code that names none cannot use one.
    fn caps(&self, cx: &Ctx<'_>) -> Result<(), No> {
        let mut fs: Vec<Fid> = cx.called.iter().copied().collect();
        fs.sort_unstable();
        for &f in &fs {
            let fun = &self.funs[f];
            let m = self.mods.get(fun.module);
            for &r in &fun.idents {
                let AstKind::IdentifierReference(i) = m.nodes.kind(r) else { continue };
                if m.symbol(i).is_none() && !SAFE.contains(&i.name.as_str()) { if self.world_ok(fun.module, r, &i.name) { continue; } return Err(no(fun.module, i.span.start, format!("it names {} ({})", i.name, capability(&i.name)))); }
            }
        }
        Ok(())
    }
    fn reads(&self, cx: &Ctx<'_>) -> Result<(), No> {
        let mut fs: Vec<Fid> = cx.called.iter().copied().collect();
        fs.sort_unstable();
        for &f in &fs {
            let fun = &self.funs[f];
            let mi = fun.module;
            let m = self.mods.get(mi);
            for &r in &fun.idents {
                let AstKind::IdentifierReference(i) = m.nodes.kind(r) else { continue };
                let Some(s) = m.symbol(i) else {
                    if !SAFE.contains(&i.name.as_str()) && !self.world_ok(mi, r, &i.name) { return Err(no(mi, m.nodes.kind(r).span().start, format!("it reads {} ({})", i.name, capability(&i.name)))); }
                    continue;
                };
                if i.reference_id.get().is_some_and(|x| !m.scoping.get_reference(x).is_read()) { continue; }
                self.read_of(cx, f, mi, s, r)?;
            }
            for &r in &fun.idents {
                let AstKind::IdentifierReference(i) = m.nodes.kind(r) else { continue };
                if m.symbol(i).is_some() || !SAFE.contains(&i.name.as_str()) { continue; }
                // (MO-15f: chance taken as a value is what a quiet call may read)
                if self.quiet.get() && i.name == "Math" { continue; }
                let at = m.outer(r);
                let span = m.nodes.kind(at).span();
                let p = m.nodes.parent_kind(at);
                let callee = matches!(p, AstKind::CallExpression(c) if c.callee.span() == span) || matches!(p, AstKind::NewExpression(c) if c.callee.span() == span);
                let member = match p { AstKind::StaticMemberExpression(x) if x.object.span() == span => Some(x.property.name.as_str()), AstKind::ComputedMemberExpression(x) if x.object.span() == span => Some("*"), _ => None };
                let ok = match (i.name.as_str(), member) {
                    (_, None) => callee || !matches!(i.name.as_str(), "Math" | "JSON" | "Symbol"),
                    (_, Some("*")) => false,
                    (_, Some("prototype")) => true,
                    ("Math", Some(k)) => k != "random",
                    ("Number" | "String" | "Object" | "Array" | "JSON" | "ArrayBuffer", Some(_)) => true,
                    ("Symbol", Some(k)) => k != "for" || self.is_callee(mi, m.nodes.parent_id(at)),
                    _ => false,
                };
                if !ok { return Err(no(mi, span.start, format!("it takes {}{} as a value", i.name, member.map_or(String::new(), |k| format!(".{k}"))))); }
            }
            for &x in &fun.members {
                let (k, obj) = match m.nodes.kind(x) { AstKind::StaticMemberExpression(s) => (s.property.name.as_str(), &s.object), _ => continue };
                if k == "stack" && !self.quiet.get() { return Err(no(mi, m.nodes.kind(x).span().start, "it reads an error's `stack`: where it was made")); }
                if self.proto_live.contains(k) && !self.is_namespace(mi, obj) { return Err(no(mi, m.nodes.kind(x).span().start, format!("it reads .{k}, which a prototype holds and a function writes after the modules load"))); }
            }
        }
        Ok(())
    }
}
fn short(p: &str) -> String { match p.rfind("/node_modules/") { Some(i) => p[i + 14..].to_string(), None => p.rsplit('/').take(2).collect::<Vec<_>>().into_iter().rev().collect::<Vec<_>>().join("/") } }

impl<'m, 'a, 'r> Own<'m, 'a, 'r> {
    /// A name the call reads that is not its own: a function or a class it calls or makes by the name is code; a name a
    /// closure keeps from an earlier call, or the module's state, is written by nothing after the modules load.
    fn read_of(&self, cx: &Ctx<'_>, f: Fid, mi: usize, s: SymbolId, r: NodeId) -> Result<(), No> {
        let m = self.mods.get(mi);
        let at = m.nodes.kind(r).span().start;
        if m.imports.contains_key(&s) {
            return match self.mods.symbol(self.h, self.hi, mi, s, &mut vec![]) {
                Origin::Symbol(mj, sj) => self.state(cx, mi, r, mj, sj),
                Origin::Ns(mj) => self.ns_read(cx, mi, r, mj),
                Origin::Default(mj, d) => match d {
                    ExportDefaultDeclarationKind::FunctionDeclaration(_) | ExportDefaultDeclarationKind::ClassDeclaration(_) => Ok(()),
                    x => match x.as_expression().map(unwrap) { Some(Expression::FunctionExpression(_) | Expression::ArrowFunctionExpression(_) | Expression::ClassExpression(_)) if !self.member_object(mi, r) => Ok(()), _ => self.quiet_read(mi, r, no(mj, 0, "it reads a module's default export, which is a value made as it loads")) },
                },
                Origin::Solid(n) => Err(no(mi, at, format!("it reads Solid's {n}: what Solid does is not read here"))),
                _ => Err(no(mi, at, "it reads an import that is not known")),
            };
        }
        if !m.at_top(s) {
            let g = self.decl_fn(mi, s);
            if g == f || (self.funs[g].node.is_some() && !self.at_load.contains(&g) && (cx.called.contains(&g) || cx.outer.contains(&g))) { return Ok(()); }
            let w = match self.frozen(mi, s, Some(g)) { Ok(w) => w, Err(e) => return self.quiet_read(mi, r, e) };
            self.rules.borrow_mut().insert(w);
            return Ok(());
        }
        self.state(cx, mi, r, mi, s)
    }
    fn state(&self, _cx: &Ctx<'_>, mi: usize, r: NodeId, mj: usize, sj: SymbolId) -> Result<(), No> {
        if matches!(self.callee_symbol(mj, sj), Callee::Fn(_) | Callee::Class(..)) && !self.member_object(mi, r) { return Ok(()); }
        let w = match self.frozen(mj, sj, None) { Ok(w) => w, Err(e) => return self.quiet_read(mi, r, e) };
        self.rules.borrow_mut().insert(w);
        Ok(())
    }
    /// MO-15f: in a quiet call, state that may change after the modules load is read as it is — where the reference lets
    /// nothing go (`noescape`: only read, compared, converted, given to the language's method that looks for it), or hands
    /// it back whole (`return o.n`, `() => s`). What is let go may be written through another name — put in a list, given as
    /// `this` or as a default, called — and the summaries follow the state only by its name: that refuses, as for `pure`.
    fn quiet_read(&self, mi: usize, r: NodeId, e: No) -> Result<(), No> {
        if !self.quiet.get() { return Err(e); }
        if self.noescape(mi, r, 0) || self.handed_back(mi, r) { self.rules.borrow_mut().insert("state read as it is (reads)"); return Ok(()); }
        Err(e)
    }
    /// Whether a reference, through property reads alone, is what a function answers: its `return`, an arrow's body.
    fn handed_back(&self, mi: usize, r: NodeId) -> bool {
        let m = self.mods.get(mi);
        let mut cur = m.outer(r);
        loop {
            let p = m.nodes.parent_id(cur);
            let span = m.nodes.kind(cur).span();
            match m.nodes.kind(p) {
                AstKind::StaticMemberExpression(x) if x.object.span() == span && !m.is_written(p) && !self.is_callee(mi, p) => cur = m.outer(p),
                AstKind::ComputedMemberExpression(x) if x.object.span() == span && !m.is_written(p) && !self.is_callee(mi, p) => cur = m.outer(p),
                AstKind::ParenthesizedExpression(_) | AstKind::LogicalExpression(_) => cur = p,
                AstKind::ConditionalExpression(c) if c.test.span() != span => cur = p,
                AstKind::ReturnStatement(_) => return true,
                AstKind::ArrowFunctionExpression(x) => return !matches!(x.body, ArrowFunctionBody::FunctionBody(_)) && x.body.span() == span,
                _ => return false,
            }
        }
    }
    /// `ns.x` of an `import * as ns`: the export it names.
    fn ns_read(&self, cx: &Ctx<'_>, mi: usize, r: NodeId, mj: usize) -> Result<(), No> {
        let m = self.mods.get(mi);
        let at = m.outer(r);
        let span = m.nodes.kind(at).span();
        let AstKind::StaticMemberExpression(x) = m.nodes.parent_kind(at) else { return Err(no(mi, span.start, "it lets a namespace go")) };
        if x.object.span() != span { return Err(no(mi, span.start, "it lets a namespace go")); }
        match self.mods.exported(self.h, self.hi, mj, x.property.name.as_str(), &mut vec![]) {
            Origin::Symbol(mk, sk) => self.state(cx, mi, m.nodes.parent_id(at), mk, sk),
            Origin::Solid(n) => Err(no(mi, span.start, format!("it reads Solid's {n}"))),
            _ => Err(no(mi, span.start, format!("it reads {}, which is not known", x.property.name))),
        }
    }
    /// Whether a reference is what a member is read off (a property of a function, of a class).
    fn member_object(&self, mi: usize, r: NodeId) -> bool {
        let m = self.mods.get(mi);
        let at = m.outer(r);
        let span = m.nodes.kind(at).span();
        let is_obj = match m.nodes.parent_kind(at) { AstKind::StaticMemberExpression(x) => x.object.span() == span, AstKind::ComputedMemberExpression(x) => x.object.span() == span, _ => false };
        // (a static method called by name is code: `C.of(…)` reaches it by its name)
        is_obj && !self.is_callee(mi, m.nodes.parent_id(at))
    }
    /// Every reference to a symbol, with those of the names other modules of the graph import it by, and every `ns.x` of a
    /// namespace that holds it (each a node that stands for the value).
    fn refs_all(&self, mi: usize, s: SymbolId) -> Vec<(usize, NodeId)> {
        let mut out: Vec<(usize, NodeId)> = self.mods.get(mi).references(s).into_iter().map(|r| (mi, r)).collect();
        if !self.mods.get(mi).handed_out.contains(&s) { return out; }
        for (&mk, _) in &self.init {
            let mo = self.mods.get(mk);
            for (&local, _) in &mo.imports {
                match self.mods.symbol(self.h, self.hi, mk, local, &mut vec![]) {
                    Origin::Symbol(a, b) if a == mi && b == s && (mk, local) != (mi, s) => out.extend(mo.references(local).into_iter().map(|r| (mk, r))),
                    Origin::Ns(nm) => for r in mo.references(local) {
                        let at = mo.outer(r);
                        let span = mo.nodes.kind(at).span();
                        match mo.nodes.parent_kind(at) {
                            AstKind::StaticMemberExpression(x) if x.object.span() == span => { if matches!(self.mods.exported(self.h, self.hi, nm, x.property.name.as_str(), &mut vec![]), Origin::Symbol(a, b) if a == mi && b == s) { out.push((mk, mo.nodes.parent_id(at))); } }
                            // (a namespace that goes where it is not read: anything it holds may be changed)
                            _ => out.push((mk, r)),
                        }
                    },
                    _ => {}
                }
            }
        }
        out
    }
    /// **State written only at load** (or kept by a closure, written only by the call that made it): every write of the name
    /// is in the code that made it — the module's own code, as it loads (`owner: None`), or the closure's maker (`Some(g)`) —
    /// and gives it what is written out there (a literal, a function, a class, a constant, a primitive: nothing the place it
    /// runs in could change); every other reference only reads, and lets nothing it reads go; no entry of the package hands
    /// it out. *Assumed:* what the package never hands out is reached by no module outside it — not through a prototype, a
    /// built-in or the global object one changes (the built-ins' assumption, patch.rs, made of the app as of the package).
    fn frozen(&self, mi: usize, s: SymbolId, owner: Option<Fid>) -> Result<&'static str, No> {
        if let Some(r) = self.frozen_memo.borrow().get(&(mi, s)) { return r.clone(); }
        self.frozen_memo.borrow_mut().insert((mi, s), Err(no(mi, 0, "state read while it is read")));
        let r = self.frozen_(mi, s, owner);
        self.frozen_memo.borrow_mut().insert((mi, s), r.clone());
        r
    }
    fn frozen_(&self, mi: usize, s: SymbolId, owner: Option<Fid>) -> Result<&'static str, No> {
        let m = self.mods.get(mi);
        let name = m.scoping.symbol_name(s).to_string();
        let decl = m.scoping.symbol_declaration(s);
        let dat = m.nodes.kind(decl).span().start;
        let own_code = |mk: usize, r: NodeId| -> bool { let f = self.fid_of(mk, r); match owner { Some(g) => f == g, None => mk == mi && self.funs[f].node.is_none() } };
        if let Some(g) = owner { if self.funs[g].params.iter().any(|p| p.contains(&s)) { return Err(no(mi, dat, format!("it reads {name}, which a function made by an earlier call was given"))); } }
        let init = match m.nodes.kind(decl) { AstKind::VariableDeclarator(v) => match &v.id { BindingPattern::BindingIdentifier(_) => v.init.as_ref(), _ => return Err(no(mi, dat, format!("it reads {name}, which a pattern takes apart"))) }, AstKind::Function(_) | AstKind::Class(_) => None, _ => return Err(no(mi, dat, format!("it reads {name}, whose value is not written where it is declared"))) };
        let prim = init.is_some_and(|i| matches!(unwrap(i), Expression::NumericLiteral(_) | Expression::StringLiteral(_) | Expression::BooleanLiteral(_) | Expression::NullLiteral(_) | Expression::BigIntLiteral(_)));
        if !prim && owner.is_none() && self.public.contains(&(mi, s)) { return Err(no(mi, dat, format!("it reads {name}, which the package exports: whoever imports it may change it"))); }
        if let Some(i) = init { if let Expression::RegExpLiteral(r) = unwrap(i) { if r.regex.flags.contains(RegExpFlags::G) || r.regex.flags.contains(RegExpFlags::Y) { return Err(no(mi, dat, format!("it reads {name}, a regular expression with the g or y flag: it keeps where it stopped"))); } } }
        if let Some(i) = init { if !self.static_value(mi, i, 0) { return Err(no(mi, dat, format!("it reads {name}, whose value is computed as the module loads (what it computes from may be where it runs)"))); } }
        let refs = self.refs_all(mi, s);
        let mut wrote = false;
        let lit = |e: &Expression| matches!(unwrap(e), Expression::NumericLiteral(_) | Expression::StringLiteral(_) | Expression::BooleanLiteral(_) | Expression::NullLiteral(_));
        let flat = init.is_some_and(|i| match unwrap(i) { Expression::ObjectExpression(o) => o.properties.iter().all(|p| matches!(p, ObjectPropertyKind::ObjectProperty(p) if lit(&p.value))), Expression::ArrayExpression(a) => a.elements.iter().all(|x| x.as_expression().is_some_and(lit)), _ => false })
            && refs.iter().all(|&(mk, r)| { let mo = self.mods.get(mk); if !own_code(mk, r) { return true; } let at = mo.outer(r); match mo.nodes.parent_kind(at) { AstKind::StaticMemberExpression(_) | AstKind::ComputedMemberExpression(_) => { let p = mo.nodes.parent_id(at); !mo.is_written(p) || matches!(mo.nodes.parent_kind(mo.outer(p)), AstKind::AssignmentExpression(a) if a.operator == AssignmentOperator::Assign && lit(&a.right)) } _ => false } });
        for &(mk, r) in &refs {
            let mo = self.mods.get(mk);
            if !matches!(mo.nodes.kind(r), AstKind::IdentifierReference(_)) || !mo.scoping_write(r) { continue; }
            if own_code(mk, r) && self.assigned_static(mk, r) { wrote = true; continue; }
            if owner.is_none() { if let Ok(w) = self.scratch(mi, s) { return Ok(w); } }
            let w = self.fid_of(mk, r);
            return Err(no(mk, mo.nodes.kind(r).span().start, format!("it reads {name}, which {} sets{}: state that changes", self.name_of(w), if own_code(mk, r) { " to what is computed as it runs" } else { " after the modules load" })));
        }
        if !wrote && prim && m.known_symbol(s) { return Ok("a constant"); }
        for &(mk, r) in &refs {
            let mo = self.mods.get(mk);
            if let AstKind::IdentifierReference(i) = mo.nodes.kind(r) { if i.reference_id.get().is_some_and(|x| !mo.scoping.get_reference(x).is_read()) { continue; } }
            let at = mo.nodes.kind(r).span().start;
            if own_code(mk, r) {
                if self.writes_at_load(mk, r) { wrote = true; continue; }
                if self.noescape(mk, r, 0) { continue; }
                return Err(no(mk, at, format!("it reads {name}, which is let go where it is made")));
            }
            if !self.noescape_(mk, r, 0, flat) { let w = self.fid_of(mk, r); return Err(no(mk, at, format!("it reads {name}, which {} may change or let go", self.name_of(w)))); }
        }
        Ok(match (owner, wrote) { (Some(_), _) => "kept by a closure, written only by the call that made it", (None, true) => "state written only at load", (None, false) => "a constant" })
    }
    /// What a name is set to where it is filled: what is written out there.
    fn assigned_static(&self, mi: usize, r: NodeId) -> bool {
        let m = self.mods.get(mi);
        let at = m.outer(r);
        let span = m.nodes.kind(at).span();
        match m.nodes.parent_kind(at) { AstKind::AssignmentExpression(a) if a.left.span() == span && a.operator == AssignmentOperator::Assign => self.static_value(mi, &a.right, 0), _ => false }
    }
    /// A value written out: a primitive, a literal of such values, a function, a class, a regular expression without g or y,
    /// a Map or a Set of such, a constant of the module, or a member of one of the language's namespaces.
    fn static_value(&self, mi: usize, e: &Expression, d: u8) -> bool {
        if d > 8 { return false; }
        let m = self.mods.get(mi);
        match unwrap(e) {
            Expression::NumericLiteral(_) | Expression::StringLiteral(_) | Expression::BooleanLiteral(_) | Expression::NullLiteral(_) | Expression::BigIntLiteral(_) | Expression::FunctionExpression(_) | Expression::ArrowFunctionExpression(_) => true,
            Expression::TemplateLiteral(t) => t.expressions.iter().all(|x| self.static_value(mi, x, d + 1)),
            Expression::RegExpLiteral(r) => !r.regex.flags.contains(RegExpFlags::G) && !r.regex.flags.contains(RegExpFlags::Y),
            Expression::ClassExpression(_) => true,
            Expression::UnaryExpression(u) => u.operator != UnaryOperator::Typeof && u.operator != UnaryOperator::Delete && self.static_value(mi, &u.argument, d + 1),
            Expression::BinaryExpression(b) => self.static_value(mi, &b.left, d + 1) && self.static_value(mi, &b.right, d + 1),
            Expression::LogicalExpression(b) => self.static_value(mi, &b.left, d + 1) && self.static_value(mi, &b.right, d + 1),
            Expression::ConditionalExpression(c) => self.static_value(mi, &c.test, d + 1) && self.static_value(mi, &c.consequent, d + 1) && self.static_value(mi, &c.alternate, d + 1),
            Expression::ArrayExpression(a) => a.elements.iter().all(|x| x.as_expression().is_some_and(|x| self.static_value(mi, x, d + 1)) || matches!(x, ArrayExpressionElement::Elision(_))),
            Expression::ObjectExpression(o) => o.properties.iter().all(|p| match p { ObjectPropertyKind::ObjectProperty(p) => p.kind == PropertyKind::Init && static_key(&p.key, p.computed).is_some_and(|k| !reserved(&k)) && self.static_value(mi, &p.value, d + 1), _ => false }),
            Expression::NewExpression(n) => matches!(unwrap(&n.callee), Expression::Identifier(i) if m.symbol(i).is_none() && matches!(i.name.as_str(), "Map" | "Set" | "WeakMap" | "WeakSet")) && n.arguments.iter().all(|a| a.as_expression().is_some_and(|x| self.static_value(mi, x, d + 1))),
            Expression::CallExpression(c) => matches!(unwrap(&c.callee), Expression::StaticMemberExpression(me) if matches!(&me.object, Expression::Identifier(o) if o.name == "Object" && m.symbol(o).is_none()) && me.property.name == "freeze") && c.arguments.len() == 1 && c.arguments[0].as_expression().is_some_and(|x| self.static_value(mi, x, d + 1)),
            Expression::StaticMemberExpression(me) => match unwrap(&me.object) { Expression::Identifier(o) if m.symbol(o).is_none() => matches!(o.name.as_str(), "Math" | "Number" | "Symbol") && me.property.name != "random", o => self.static_value(mi, o, d + 1) },
            Expression::Identifier(i) => match m.symbol(i) {
                None => matches!(i.name.as_str(), "undefined" | "NaN" | "Infinity"),
                Some(s) => match self.callee_symbol(mi, s) { Callee::Fn(_) | Callee::Class(..) => true, Callee::Value => m.at_top(s) && self.frozen(mi, s, None).is_ok(), _ => false },
            },
            _ => false,
        }
    }
    /// Whether a reference in the code that makes the state is where it is filled: a write through it, a method of the
    /// language's that writes it, `Object.assign` or `Object.freeze` of it.
    fn writes_at_load(&self, mi: usize, r: NodeId) -> bool {
        let m = self.mods.get(mi);
        let st = |e: &Expression| self.static_value(mi, e, 0);
        // (what it is filled with is written out there too: nothing the place it loads in could change)
        let written = |p: NodeId| -> bool {
            let at = m.outer(p);
            let span = m.nodes.kind(at).span();
            match m.nodes.parent_kind(at) {
                AstKind::AssignmentExpression(a) if a.left.span() == span => a.operator != AssignmentOperator::Assign || st(&a.right),
                AstKind::UpdateExpression(_) | AstKind::UnaryExpression(_) => true,
                _ => false,
            }
        };
        let mut cur = m.outer(r);
        loop {
            let p = m.nodes.parent_id(cur);
            let span = m.nodes.kind(cur).span();
            match m.nodes.kind(p) {
                AstKind::StaticMemberExpression(x) if x.object.span() == span => {
                    if m.is_written(p) { return written(p); }
                    if let AstKind::CallExpression(c) = m.nodes.parent_kind(m.outer(p)) { if c.callee.span() == m.nodes.kind(m.outer(p)).span() { return MUTATES.contains(&x.property.name.as_str()) && c.arguments.iter().all(|a| a.as_expression().is_some_and(st)); } }
                    cur = m.outer(p);
                }
                AstKind::ComputedMemberExpression(x) if x.object.span() == span => { if m.is_written(p) { return st(&x.expression) && written(p); } cur = m.outer(p); }
                AstKind::CallExpression(c) => { let Some(me) = unwrap(&c.callee).as_member_expression() else { return false }; return matches!(unwrap(me.object()), Expression::Identifier(o) if o.name == "Object" && m.symbol(o).is_none()) && matches!(member_name(me).as_deref(), Some("assign" | "freeze")) && c.arguments.first().is_some_and(|a| a.span() == span) && c.arguments.iter().skip(1).all(|a| a.as_expression().is_some_and(st)); }
                _ => return false,
            }
        }
    }
    /// Whether what a node makes is used up where it is made: a method of it called, a loop or a spread over it, a string
    /// method given it — or it is a local's that only that is done with.
    fn used_up(&self, mi: usize, id: NodeId, d: u8) -> bool {
        if d > 3 { return false; }
        let m = self.mods.get(mi);
        let at = m.outer(id);
        let span = m.nodes.kind(at).span();
        match m.nodes.parent_kind(at) {
            AstKind::StaticMemberExpression(x) if x.object.span() == span => self.is_callee(mi, m.nodes.parent_id(at)) || x.property.name == "lastIndex" && !m.is_written(m.nodes.parent_id(at)),
            AstKind::ForOfStatement(x) => x.right.span() == span,
            AstKind::SpreadElement(_) => !matches!(m.nodes.parent_kind(m.nodes.parent_id(at)), AstKind::ObjectExpression(_)),
            AstKind::CallExpression(c) => c.callee.span() != span && unwrap(&c.callee).as_member_expression().and_then(member_name).is_some_and(|k| matches!(k.as_str(), "replace" | "replaceAll" | "split" | "match" | "matchAll" | "search" | "from")),
            AstKind::VariableDeclarator(v) => match &v.id { BindingPattern::BindingIdentifier(b) => b.symbol_id.get().is_some_and(|s| m.known_symbol(s) && m.references(s).into_iter().all(|r| self.used_up(mi, r, d + 1))), _ => false },
            _ => false,
        }
    }
    /// A read of state that lets nothing of it go: what is read off it is compared, converted, tested, read further, or
    /// given to one of the language's functions that only reads; a method of it that is called writes nothing of it.
    fn noescape(&self, mi: usize, r: NodeId, d: u8) -> bool { self.noescape_(mi, r, d, false) }
    /// (`flat`: what it holds is primitives alone: a value read off it may go anywhere)
    fn noescape_(&self, mi: usize, r: NodeId, d: u8, flat: bool) -> bool {
        if d > 4 { return false; }
        let m = self.mods.get(mi);
        let mut cur = m.outer(r);
        loop {
            let p = m.nodes.parent_id(cur);
            let span = m.nodes.kind(cur).span();
            match m.nodes.kind(p) {
                AstKind::StaticMemberExpression(_) | AstKind::ComputedMemberExpression(_) | AstKind::PrivateFieldExpression(_) => {
                    let (obj, k) = match m.nodes.kind(p) { AstKind::StaticMemberExpression(x) => (x.object.span(), Some(x.property.name.to_string())), AstKind::ComputedMemberExpression(x) => (x.object.span(), match unwrap(&x.expression) { Expression::StringLiteral(s) => Some(s.value.to_string()), _ => None }), AstKind::PrivateFieldExpression(x) => (x.object.span(), Some(format!("#{}", x.field.name))), _ => unreachable!() };
                    // (the key of a member: converted, not kept)
                    if obj != span { return true; }
                    if m.is_written(p) { return false; }
                    let tw = self.this_writes();
                    let outer = m.outer(p);
                    if let AstKind::CallExpression(c) = m.nodes.parent_kind(outer) { if c.callee.span() == m.nodes.kind(outer).span() {
                        let Some(k) = k else { return false };
                        if MUTATES.contains(&k.as_str()) || CALLS_BACK.contains(&k.as_str()) { return false; }
                        let fns: Vec<Fid> = self.by_prop.get(&k).into_iter().chain(self.by_prop.get("*")).flatten().copied().collect();
                        if fns.iter().any(|g| tw.contains(g) || self.funs[*g].node.is_some_and(|n| self.mods.get(self.funs[*g].module).with_this.contains(&n))) { return false; }
                        if fns.is_empty() && !builtin_method(&k) { return false; }
                        if PRIM.contains(&k.as_str()) && fns.is_empty() { return true; }
                        cur = m.nodes.parent_id(outer);
                        continue;
                    } }
                    match &k { Some(k) => if self.getters.get(k).into_iter().chain(self.getters.get("*")).flatten().any(|g| tw.contains(g)) { return false; }, None => if self.getters.values().flatten().any(|g| tw.contains(g)) { return false; } }
                    if flat && !m.is_written(p) && k.as_deref().is_none_or(|k| !reserved(k)) { return true; }
                    cur = outer;
                }
                AstKind::ChainExpression(_) | AstKind::ParenthesizedExpression(_) => cur = p,
                AstKind::TemplateLiteral(_) => return !matches!(m.nodes.parent_kind(p), AstKind::TaggedTemplateExpression(_)),
                AstKind::BinaryExpression(_) | AstKind::IfStatement(_) | AstKind::WhileStatement(_) | AstKind::DoWhileStatement(_) | AstKind::SwitchStatement(_) | AstKind::SwitchCase(_) | AstKind::ExpressionStatement(_) | AstKind::ForInStatement(_) => return true,
                AstKind::ForStatement(x) => return x.test.as_ref().is_some_and(|t| t.span() == span),
                AstKind::UnaryExpression(u) => return u.operator != UnaryOperator::Delete,
                AstKind::LogicalExpression(_) => cur = p,
                AstKind::ConditionalExpression(c) => { if c.test.span() == span { return true; } cur = p; }
                AstKind::VariableDeclarator(v) => {
                    let BindingPattern::BindingIdentifier(b) = &v.id else { return false };
                    let Some(s) = b.symbol_id.get() else { return false };
                    return m.known_symbol(s) && m.references(s).into_iter().all(|x| self.noescape(mi, x, d + 1));
                }
                AstKind::ForOfStatement(x) => {
                    if x.right.span() != span { return false; }
                    let ForStatementLeft::VariableDeclaration(v) = &x.left else { return false };
                    let [one] = &v.declarations[..] else { return false };
                    let BindingPattern::BindingIdentifier(b) = &one.id else { return false };
                    let Some(s) = b.symbol_id.get() else { return false };
                    return m.references(s).into_iter().all(|x| self.noescape(mi, x, d + 1));
                }
                AstKind::CallExpression(c) => {
                    if c.callee.span() == span { return false; }
                    let Some(me) = unwrap(&c.callee).as_member_expression() else {
                        if let Expression::Identifier(i) = unwrap(&c.callee) { if m.symbol(i).is_none() { return matches!(builtin_call(&i.name), Some(Ans::Prim)); } }
                        return false;
                    };
                    let n = member_name(me).unwrap_or_default();
                    if let Expression::Identifier(o) = unwrap(me.object()) { if m.symbol(o).is_none() {
                        return match (o.name.as_str(), n.as_str()) { ("Object", "keys" | "hasOwn" | "is" | "isFrozen") | ("Array", "isArray") | ("JSON", "stringify") | ("Number" | "Math", _) | ("String", _) => true, ("Object", "values" | "entries") => { cur = p; continue; } _ => false };
                    } }
                    // (given to a method of something else as what it looks for)
                    return self.by_prop.get(&n).is_none() && matches!(n.as_str(), "includes" | "indexOf" | "lastIndexOf" | "has" | "get" | "startsWith" | "endsWith" | "test" | "localeCompare" | "search" | "split" | "join" | "padStart" | "padEnd" | "repeat" | "charAt" | "at");
                }
                _ => return false,
            }
        }
    }
    /// The functions that may write the object they are a method of (`this`), wherever they are.
    fn this_writes(&self) -> std::cell::Ref<'_, HashSet<Fid>> {
        if self.this_writes.borrow().is_none() {
            let mut tw: HashSet<Fid> = HashSet::new();
            let this_root = |m: &super::graph::Module, e: &Expression| -> bool { let _ = m; matches!(peel(e).0, Expression::ThisExpression(_)) };
            for (f, fun) in self.funs.iter().enumerate() {
                let m = self.mods.get(fun.module);
                let t = self.this_of(f);
                if self.funs[t].ctor { continue; }
                let mut hit = false;
                for &x in &fun.members { if !m.is_written(x) { continue; } let obj = match m.nodes.kind(x) { AstKind::StaticMemberExpression(s) => &s.object, AstKind::ComputedMemberExpression(c) => &c.object, AstKind::PrivateFieldExpression(p) => &p.object, _ => continue }; if this_root(m, obj) { hit = true; } }
                for &c in &fun.calls { let AstKind::CallExpression(call) = m.nodes.kind(c) else { continue }; if call.arguments.iter().any(|a| a.as_expression().is_some_and(|e| matches!(unwrap(e), Expression::ThisExpression(_)))) { hit = true; } if let Some(me) = unwrap(&call.callee).as_member_expression() { if member_name(me).is_some_and(|n| MUTATES.contains(&n.as_str())) && this_root(m, me.object()) { hit = true; } } }
                for &x in &fun.thises { let at = m.outer(x); if matches!(m.nodes.parent_kind(at), AstKind::ReturnStatement(_) | AstKind::VariableDeclarator(_) | AstKind::AssignmentExpression(_) | AstKind::ArrayExpression(_) | AstKind::ObjectProperty(_)) { hit = true; } }
                if hit { tw.insert(t); }
            }
            let mut changed = true;
            while changed {
                changed = false;
                for (f, fun) in self.funs.iter().enumerate() {
                    let t = self.this_of(f);
                    if tw.contains(&t) || self.funs[t].ctor { continue; }
                    let m = self.mods.get(fun.module);
                    for &c in &fun.calls {
                        let AstKind::CallExpression(call) = m.nodes.kind(c) else { continue };
                        let Some(me) = unwrap(&call.callee).as_member_expression() else { continue };
                        if !matches!(peel(me.object()).0, Expression::ThisExpression(_)) { continue; }
                        let k = member_name(me).unwrap_or_else(|| "*".into());
                        if self.by_prop.get(&k).into_iter().chain(self.by_prop.get("*")).flatten().any(|g| tw.contains(g)) || k == "*" { tw.insert(t); changed = true; break; }
                    }
                }
            }
            *self.this_writes.borrow_mut() = Some(tw);
        }
        std::cell::Ref::map(self.this_writes.borrow(), |x| x.as_ref().unwrap())
    }
    /// **A scratch name**: one function sets it before anything reads it, and only functions that one reaches by name touch it
    /// — so what it held when a call began is never read.
    fn scratch(&self, mi: usize, s: SymbolId) -> Result<&'static str, No> {
        let m = self.mods.get(mi);
        let name = m.scoping.symbol_name(s).to_string();
        if m.handed_out.contains(&s) || m.imports.contains_key(&s) { return Err(no(mi, 0, format!("{name} is exported"))); }
        let refs = m.references(s);
        if !refs.iter().any(|r| match m.nodes.kind(*r) { AstKind::IdentifierReference(i) => i.reference_id.get().is_some_and(|x| m.scoping.get_reference(x).is_read()), _ => false }) { return Err(no(mi, 0, format!("{name} is set and never read: what it keeps is kept"))); }
        let mut touching: Vec<Fid> = refs.iter().map(|r| self.fid_of(mi, *r)).collect();
        touching.sort_unstable(); touching.dedup();
        if touching.iter().any(|f| self.funs[*f].node.is_none()) { return Err(no(mi, 0, format!("{name} is read as the module loads"))); }
        let binding = |f: Fid| -> Option<SymbolId> { let fun = &self.funs[f]; let node = fun.node?; match m.nodes.kind(node) { AstKind::Function(x) => x.id.as_ref().and_then(|b| b.symbol_id.get()), _ => match m.nodes.parent_kind(m.outer(node)) { AstKind::VariableDeclarator(d) => match &d.id { BindingPattern::BindingIdentifier(b) => b.symbol_id.get(), _ => None }, _ => None } } };
        let names: Vec<SymbolId> = touching.iter().filter_map(|f| binding(*f)).collect();
        let mentions = |span: oxc_span::Span| -> bool { refs.iter().any(|r| { let x = m.nodes.kind(*r).span(); x.start >= span.start && x.end <= span.end }) || names.iter().any(|b| m.references(*b).into_iter().any(|r| { let x = m.nodes.kind(r).span(); x.start >= span.start && x.end <= span.end })) };
        let mut heads = vec![];
        for &t in &touching {
            let node = self.funs[t].node.unwrap();
            let body = match m.nodes.kind(node) { AstKind::Function(x) => x.body.as_ref().map(|b| &b.statements), AstKind::ArrowFunctionExpression(x) => match &x.body { ArrowFunctionBody::FunctionBody(b) => Some(&b.statements), _ => None }, _ => None };
            let Some(body) = body else { continue };
            for st in body.iter() {
                if !mentions(st.span()) { continue; }
                if let Statement::ExpressionStatement(e) = st { if let Expression::AssignmentExpression(a) = unwrap(&e.expression) { if a.operator == AssignmentOperator::Assign { if let AssignmentTarget::AssignmentTargetIdentifier(i) = &a.left { if m.symbol(i) == Some(s) && !mentions(a.right.span()) { heads.push(t); } } } } }
                break;
            }
        }
        let [head] = heads[..] else { return Err(no(mi, 0, format!("{name}: {} functions set it before they read it", heads.len()))) };
        for &t in &touching {
            if t == head { continue; }
            let Some(b) = binding(t) else { return Err(no(mi, 0, format!("{name} is touched by a function that is no name's"))) };
            if m.handed_out.contains(&b) || !m.known_symbol(b) || self.value_set.contains(&t) { return Err(no(mi, 0, format!("{name} is touched by a function that is a value"))); }
            if !m.references(b).into_iter().all(|r| self.is_callee(mi, r) && touching.contains(&self.fid_of(mi, r))) { return Err(no(mi, 0, format!("{name} is touched by a function called from elsewhere"))); }
        }
        Ok("a scratch name, set before it is read")
    }

    // ---- what the call answers ----
    /// The functions the call makes or names that may outlive it: what it answers may hold any of them.
    fn answered(&self, cx: &Ctx<'_>) -> Vec<Fid> {
        let mut out = BTreeSet::new();
        for &f in &cx.called {
            let fun = &self.funs[f];
            let m = self.mods.get(fun.module);
            for &g in &fun.nested { if self.value_set.contains(&g) && !self.sync_callback(fun.module, g) { out.insert(g); } }
            for &r in &fun.idents {
                let AstKind::IdentifierReference(i) = m.nodes.kind(r) else { continue };
                let Some(s) = m.symbol(i) else { continue };
                if self.is_callee(fun.module, r) { continue; }
                if let Callee::Fn(g) = self.callee_symbol(fun.module, s) { if !self.sync_arg(fun.module, r) { out.insert(g); } }
            }
            for &c in &fun.news { if let AstKind::NewExpression(n) = m.nodes.kind(c) { if let Ok(Some((_, methods))) = self.made_by(fun.module, &n.callee, n.span.start) { if !self.instance_kept(fun.module, c) { out.extend(methods); } } } }
        }
        out.into_iter().collect()
    }
    /// Whether what `new` made stays in the call: it is a local's, only read through (`g.x`, `g.m()`, and on along what a
    /// method answers where it answers `this`) — so none of its methods outlives the call.
    fn instance_kept(&self, mi: usize, new: NodeId) -> bool {
        let m = self.mods.get(mi);
        let at = m.outer(new);
        let AstKind::VariableDeclarator(d) = m.nodes.parent_kind(at) else { return false };
        let BindingPattern::BindingIdentifier(b) = &d.id else { return false };
        let Some(s) = b.symbol_id.get() else { return false };
        if !m.known_symbol(s) { return false; }
        let through = |mut cur: NodeId| -> bool {
            loop {
                let o = m.outer(cur);
                let span = m.nodes.kind(o).span();
                let p = m.nodes.parent_id(o);
                let name = match m.nodes.kind(p) { AstKind::StaticMemberExpression(x) if x.object.span() == span => x.property.name.to_string(), AstKind::PrivateFieldExpression(x) if x.object.span() == span => format!("#{}", x.field.name), AstKind::ExpressionStatement(_) => return matches!(m.nodes.kind(cur), AstKind::CallExpression(_)), _ => return false };
                if m.is_written(p) { return true; }
                let po = m.outer(p);
                match m.nodes.parent_kind(po) {
                    AstKind::CallExpression(c) if c.callee.span() == m.nodes.kind(po).span() => {
                        let fs: Vec<Fid> = self.by_prop.get(&name).into_iter().flatten().copied().collect();
                        if !fs.is_empty() && fs.iter().all(|g| self.returns_this(*g)) { cur = m.nodes.parent_id(po); continue; }
                        return !fs.iter().any(|g| self.returns_this(*g) || self.returned(*g).iter().any(|e| matches!(unwrap(e), Expression::ThisExpression(_))));
                    }
                    _ => return true,
                }
            }
        };
        m.references(s).into_iter().all(through)
    }
    /// A function written as an argument that is called before the call it is given to answers, and kept by nothing.
    fn sync_callback(&self, mi: usize, g: Fid) -> bool { let Some(node) = self.funs[g].node else { return false }; self.sync_arg(mi, node) }
    fn sync_arg(&self, mi: usize, node: NodeId) -> bool {
        let m = self.mods.get(mi);
        let at = m.outer(node);
        let span = m.nodes.kind(at).span();
        let AstKind::CallExpression(c) = m.nodes.parent_kind(at) else { return false };
        let Some(i) = c.arguments.iter().position(|a| a.span() == span) else { return false };
        match unwrap(&c.callee) {
            Expression::Identifier(x) => match m.symbol(x) {
                Some(s) => match self.callee_symbol(mi, s) {
                    Callee::Fn(g) => { let gm = self.mods.get(self.funs[g].module); self.funs[g].params.get(i).is_some_and(|p| p.len() == 1 && gm.known_symbol(p[0]) && gm.references(p[0]).into_iter().all(|r| self.is_callee(self.funs[g].module, r))) }
                    _ => false,
                },
                None => false,
            },
            e => match e.as_member_expression() {
                Some(me) => {
                    if let Expression::Identifier(o) = unwrap(me.object()) { if o.name == "Array" && m.symbol(o).is_none() { return member_name(me).as_deref() == Some("from"); } }
                    member_name(me).is_some_and(|n| CALLS_BACK.contains(&n.as_str()) && !self.by_prop.contains_key(&n) && !self.by_prop.contains_key("*"))
                }
                None => false,
            },
        }
    }
    /// The whole proof of one function: what its call runs writes only what the call owns, needs nothing of what it is given
    /// that the row's types do not show, reads only state written at load, and every function it answers is shown the same,
    /// with what it is given as the caller's (typed where it is the whole result and the row types it).
    fn check(&self, tys: Option<&Types>, root: (Fid, &[u32]), entry: Fid, types: &[u32], ret: Option<u32>, outer: HashSet<Fid>, answered: bool) -> Result<(usize, usize), No> {
        let called: HashSet<Fid> = self.reach(entry)?.into_iter().collect();
        let cx = Ctx { tys, root: root.0, root_types: root.1.to_vec(), entry, types: types.to_vec(), called, outer, names: RefCell::new(None), fresh_memo: RefCell::new(HashMap::new()), ret_memo: RefCell::new(HashMap::new()) };
        self.caps(&cx)?;
        let sm = self.summaries(&cx)?;
        let fun = &self.funs[entry];
        let m = self.mods.get(fun.module);
        let at = fun.node.map_or(0, |n| m.nodes.kind(n).span().start);
        let who = if answered { "a function it answers" } else { "it" };
        let mut asked: Vec<(Fid, &(Recv, Vec<Step>, Need))> = sm.get(&entry).into_iter().flatten().map(|x| (entry, x)).collect();
        if cx.root != entry { asked.extend(sm.get(&cx.root).into_iter().flatten().map(|x| (cx.root, x))); }
        for (g, (r, p, need)) in asked {
            let types: &[u32] = if g == entry { types } else { &cx.root_types };
            let tys = if g == entry { tys } else { cx.tys.or(tys) };
            let path: String = p.iter().map(|x| match x { Step::F(k) => format!(".{k}"), Step::Item => "[…]".into(), Step::Ret => "(…)".into(), Step::Any => "[…]".into() }).collect();
            // (MO-8j: the caller's callback is a parameter, a field of a record parameter, a rest parameter's item)
            let shallow = match need { Need::Call => p.len() <= 1 && (p.first().is_none_or(|x| matches!(x, Step::F(_))) || matches!(r, Recv::Param(i) if tys.zip(types.get(*i)).is_some_and(|(t, ty)| matches!(t.0[*ty as usize], Ty::Rest(_))))), Need::Method(_) => p.is_empty(), _ => true };
            let ok = shallow && match r { Recv::Param(i) => *need != Need::Write && tys.zip(types.get(*i)).is_some_and(|(t, ty)| satisfies(t, *ty, p, need)), Recv::This => false };
            // (MO-15f: in a quiet call, what is converted, read or listed of the caller's value runs at most the caller's own
            // conversion or getter, MO-8j — what it answers may change, which a quiet call does not ask; it is no write)
            let ok = ok || (self.quiet.get() && !answered && matches!(r, Recv::Param(_)) && matches!(need, Need::Prim | Need::Read | Need::Keys));
            if ok { continue; }
            let what = match r { Recv::Param(i) => format!("its {} argument{path}", ordinal(*i)), Recv::This => format!("the object it is a method of{path}") };
            return Err(no(fun.module, at, if *need == Need::Write { format!("{who} changes what it is given ({what})") } else { format!("{who} {} {what}, which the row does not show is {}", need.verb(), need.kind()) }));
        }
        self.reads(&cx)?;
        let mut n = 0;
        let mut outer = cx.outer.clone();
        outer.extend(cx.called.iter().copied());
        for a in self.answered(&cx) {
            if self.answered_memo.borrow().get(&a).is_some() { continue; }
            self.answered_memo.borrow_mut().insert(a, None);
            n += 1;
            // (the whole result, a function the row types: what it is given is what the row says)
            let whole = !answered && self.whole_result(entry, a);
            let (at_types, at_ret): (Vec<u32>, Option<u32>) = match (whole, tys, ret) { (true, Some(t), Some(r)) => match &t.0[r as usize] { Ty::Fn { params, ret, .. } => (params.clone(), Some(*ret)), _ => (vec![], None) }, _ => (vec![], None) };
            // (MO-15f: a function the call answers may be called anywhere: read for `pure`, quiet or not)
            let q = self.quiet.replace(false);
            let r = self.check(if at_types.is_empty() { tys.filter(|_| !cx.root_types.is_empty()) } else { tys }, (cx.root, &cx.root_types), a, &at_types, at_ret, outer.clone(), true);
            self.quiet.set(q);
            if let Err(e) = r { let mut e = e; if !e.why.starts_with("a function it answers") { e.why = format!("a function it answers ({}) {}", self.name_of(a), e.why.trim_start_matches("it ")); } return Err(e); }
            self.answered_memo.borrow_mut().insert(a, Some(Ok(())));
        }
        Ok((cx.called.len(), n))
    }
    /// Whether a function is what another answers whole: what a return of it is, or its body.
    fn whole_result(&self, f: Fid, a: Fid) -> bool {
        let (fun, g) = (&self.funs[f], &self.funs[a]);
        let (Some(fnode), Some(anode)) = (fun.node, g.node) else { return false };
        if fun.module != g.module { return false; }
        let m = self.mods.get(fun.module);
        let at = m.outer(anode);
        let span = m.nodes.kind(at).span();
        match m.nodes.parent_kind(at) {
            AstKind::ReturnStatement(_) => m.function_of(m.nodes.parent_id(at)) == Some(fnode),
            AstKind::ArrowFunctionExpression(x) => x.node_id.get() == fnode && !matches!(x.body, ArrowFunctionBody::FunctionBody(_)) && x.body.span() == span,
            _ => false,
        }
    }
    /// `pure`, proven for an export's function: quiet and determined, of the call and of what it answers.
    pub fn prove(&self, tys: &Types, module: usize, node: NodeId, params: &[u32], ret: u32) -> Result<Shown, No> {
        let Some(&entry) = self.by_node.get(&(module, node)) else { return Err(no(module, 0, "it is no function this reading has")) };
        self.rules.borrow_mut().clear();
        self.items.set(false);
        self.answered_memo.borrow_mut().clear();
        self.answered_memo.borrow_mut().insert(entry, None);
        let (called, answered) = self.check(Some(tys), (entry, params), entry, params, Some(ret), HashSet::new(), false)?;
        Ok(Shown { called, answered, rules: self.rules.borrow().clone() })
    }
    /// MO-15f, `reads`: the export's call is quiet — it writes only what it makes, and what it reads besides its arguments (the
    /// world's clock, locale, storage, chance, or state written after the modules load) is not asked; every function it
    /// answers is `pure`.
    pub fn prove_quiet(&self, tys: &Types, module: usize, node: NodeId, params: &[u32], ret: u32) -> Result<Shown, No> {
        self.quiet.set(true);
        let r = self.prove(tys, module, node, params, ret);
        self.quiet.set(false);
        r
    }
}
fn ordinal(i: usize) -> &'static str { ["first", "second", "third", "fourth", "fifth", "sixth"].get(i).copied().unwrap_or("nth") }
