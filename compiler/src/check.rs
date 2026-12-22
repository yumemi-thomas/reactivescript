//! The checker: spec/08-constraints.md, ported from `ref/src/check.ts`. Every diagnostic is an error (CN-1a); codes keep
//! Solid's names where one exists (CN-1b); `rule` is the spec rule enforced. Names resolve lexically (RG-7a); provisions
//! resolve through the static application tree (RG-7b). The walk also records the resolved model (CP-6, `model.rs`).
//!
//! The port keeps the reference's structure — a walk that records readers, applications, actions and provisions, lazy row
//! and failure thunks over symbols, and a resolution over the application tree after the walk — so that its verdicts,
//! messages and their order are the reference's (`ref/crate.ts` diffs them on every scenario program).

use crate::contract::*;
use crate::diag::Diagnostic;
use crate::promise::*;
use std::rc::Rc;
use rustc_hash::{FxHashMap, FxHashSet};
use crate::reads::*;
use crate::show::{js_string, show};
use crate::ast::*;
use crate::value::{Argument, At, Effect, Keeper, List, Mode, Relay, DeferredRuns, Setup, Value};
use crate::content::{misnested, misnested_inside, Shape, P_CLOSERS, P_SCOPE};
use crate::infer::{first_await, inferred_action, overlaps_path, run_findings, scalar_type, trigger_text, Code, RunFacts, RunOpts, RunWrite};
use crate::model::{ModelBuilder, ModelSymbol};
use crate::modules::ModuleSet;
use crate::text::{closes_at, js_trim, split_top};
use crate::declare::JsDecl;
use crate::ty::{Part, Shape as FShape};
pub use crate::ty::{ty_fields, ty_step, TStep};
use crate::ty::{ROW_WORDS, field_rows, ty_admits_nothing, ty_callable, ty_clean, ty_field_opt, ty_key};
pub(crate) use crate::ty::ty_members;
use crate::signature::{Catch, CompSig, ExportSig, ListUse, ModSig, Own, PropSig, RenderProp, SigParam, TypeViews, FIRST, HOLD};
use indexmap::{IndexMap, IndexSet};
use regex::Regex;
use crate::visit::{bound_used_after, children, free_names, free_names_stmts, under, Node, Sub};
use std::cell::{Cell, RefCell};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::sync::LazyLock;

mod blocks;
mod callbacks;
mod called;
mod calls;
mod clicked;
mod transient;
mod closures;
mod confine;
mod crossing;
mod depth;
mod editor;
mod effects;
mod expr;
mod failures;
use failures::When;
mod given;
mod handed;
mod held;
mod imports;
mod larger;
mod mutations;
mod records;
mod names;
mod peeks;
mod report;
mod rows;
mod releases;
mod runs;
mod scope;
mod seeds;
mod segments;
mod shapes;
mod sharing;
mod snapshots;
mod stands;
mod stmts;
mod stores;
mod summary;
mod template;
mod tree;
mod type_views;
mod types;
mod unasked;
mod views;
mod waits;
mod walk;
use depth::Depth;
use sharing::Sharing;
use calls::*;
use closures::Closures;
use confine::Confined;
use imports::Contracts;
use mutations::Frames;
use peeks::*;
use report::Report;
use releases::Releases;
use snapshots::{Snapshot, Snapshots};
use runs::{RunBody, Runs};
use scope::{Names, Regions};
use segments::*;
use stands::Drops;
use stores::Kept;
use template::Views;
use tree::*;
use type_views::{reexport_views, type_views};
use walk::Walk;
pub(crate) use type_views::type_signatures;

/// W-1a: an Array's methods that change it in place — uses.rs holds the list.
fn array_mutator(p: &str) -> bool { uses::changes(p) }
fn is_handler(attr: &str) -> bool {
    crate::awaits::is_handler(attr)
}
fn is_upper_tag(tag: &str) -> bool {
    tag.as_bytes().first().is_some_and(|c| c.is_ascii_uppercase())
}
static DOLLAR_PARAM: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^\$\d+$").unwrap());
static AT_SUFFIX: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"@\d+$").unwrap());

/// `s.split(/\s+(?![^(]*\))/)`: whitespace runs, except those inside a parenthesis.
fn split_rows(s: &str) -> Vec<String> {
    let mut out = vec![];
    let mut cur = String::new();
    let chars: Vec<(usize, char)> = s.char_indices().collect();
    let mut k = 0;
    while k < chars.len() {
        let (_, c) = chars[k];
        if c.is_whitespace() {
            let mut j = k;
            while j < chars.len() && chars[j].1.is_whitespace() {
                j += 1;
            }
            let after = if j < chars.len() { &s[chars[j].0..] } else { "" };
            let inside = match after.find(['(', ')']) {
                Some(i) => after.as_bytes()[i] == b')',
                None => false,
            };
            if inside {
                for (_, c) in &chars[k..j] {
                    cur.push(*c);
                }
            } else {
                out.push(std::mem::take(&mut cur));
            }
            k = j;
        } else {
            cur.push(c);
            k += 1;
        }
    }
    out.push(cur);
    out
}

/// A context key (`file#name`, `@n` for one declared in a block) → its name.
pub fn key_name(k: &str) -> String {
    let last = k.split('#').last().unwrap_or("");
    AT_SUFFIX.replace(last, "").to_string()
}

type RId = usize;
type SId = usize;
type EId = usize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum SymKind {
    Source,
    Eq,
    Props,
    Value,
    Fn,
    Action,
    Comp,
    Import,
    ErrClass,
    Context,
    Server,
}
impl SymKind {
    pub fn as_str(self) -> &'static str {
        match self {
            SymKind::Source => "source",
            SymKind::Eq => "eq",
            SymKind::Props => "props",
            SymKind::Value => "value",
            SymKind::Fn => "fn",
            SymKind::Action => "action",
            SymKind::Comp => "comp",
            SymKind::Import => "import",
            SymKind::ErrClass => "errclass",
            SymKind::Context => "context",
            SymKind::Server => "server",
        }
    }
    fn reactive(self) -> bool {
        matches!(self, SymKind::Source | SymKind::Eq | SymKind::Props)
    }
}

struct Region {
    id: usize,
    depth: i64,
    parent: Option<RId>,
    component: Option<RId>,
    is_component_root: bool,
    provides: IndexSet<String>,
    catches: Option<Catch>,
    /// children passed to a component: (the component's root, the site)
    kids: Option<(RId, RId)>,
    /// MO-11o: for what a prop carries, the prop: it is rendered where the component renders that prop (else: its children)
    kids_field: Option<String>,
    /// MO-11a: a declared JS component's root
    js: bool,
    /// MO-8l: a JS component's root declared by a generated draft: its package's specifier
    draft: Option<String>,
    sig: Option<CompSig>,
    /// E-5a: a component root's identity across modules (`file#name`), for what its props are given
    key: Option<String>,
}

#[derive(Clone)]
struct PropRef {
    excluded: Vec<String>,
    comp: RId,
    field: String,
    pre: Vec<Catch>,
    /// R-f-6 (2026-12-22): read by a click, before the action waits
    clicked: bool,
}
#[derive(Clone, Default)]
struct Fails {
    cls: IndexSet<String>,
    props: Vec<PropRef>,
}
impl Fails {
    fn add(&mut self, b: Fails) {
        for x in b.cls {
            self.cls.insert(x);
        }
        self.props.extend(b.props);
    }
    /// R-f-6 (2026-12-22): what a clicked read finds in a prop is the caller's to show, at each application. All the props
    /// (`*`) are not: the object is kept, and its fields are read when they are asked for.
    fn clicked(mut self) -> Fails {
        for p in &mut self.props { p.clicked |= p.field != "*" && !p.field.ends_with(crate::places::CALLED); }
        self
    }
}

enum RowsT<'a> {
    /// `also`: a second expression whose rows are this value's too (RG-2d: a row list's list)
    Expr { e: &'a Expr, env: EId, cache: Option<IndexSet<String>>, busy: bool, also: Option<(&'a Expr, EId)> },
    Fixed(IndexSet<String>),
}
enum FailsT<'a> {
    Expr { e: &'a Expr, env: EId, cache: Option<Fails>, kept: Option<Fails>, busy: bool, also: Option<(&'a Expr, EId)> },
    Fixed(IndexSet<String>),
}
enum ServerRejects<'a> {
    Body { body: &'a [Stmt], env: EId, cache: Option<IndexSet<String>> },
    Fixed(IndexSet<String>),
}

#[derive(Clone)]
struct CtxInfo {
    key: String,
    source: bool,
    dflt: bool,
    contract: Option<(IndexSet<String>, IndexSet<String>)>,
}

/// MO-10k: the three kinds of value the checker confines by mention (`Checker::tainted`)
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
enum Taint {
    /// MO-11l: a value `renders` checked where it is bound
    Renders,
    /// E-10, E-5a: the instance a declared primitive made
    Instance,
}
/// MO-11l: operations performed by a child, or forwarded to another component.
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
enum Consumer {
    Component(RId),
    Helper(SId),
}
enum PropUse {
    Steps(Vec<String>),
    Forward(Consumer, String),
}

// A body is visited for its answer and its immediate effects. Cache each
// expression at its lexical depth for the duration of one inference.
/// (2026-12-18, CP-9b) the most inferences open one inside another: past it the program is refused (`Depth`). Real
/// modules stay under a fifth of it (eval/results/callback-followups-2026-12-18). The reference's.
pub(crate) const INFER_LIMIT: usize = 256;
#[derive(Default)]
struct Inference {
    busy: FxHashSet<SId>,
    /// Resolve lexical inputs as they stand at a one-time read (E-4, E-10).
    snapshot: bool,
    cache: FxHashMap<(*const Expr, usize), (Rc<Value>, DeferredRuns, usize, Option<EId>)>,
    overwritten: bool,
    // Named functions have a fixed lexical scope and start at depth zero.
    // A summary cut short by a recursive reference is caller-dependent.
    functions: FxHashMap<SId, (Value, usize)>,
    cycles: usize,
    /// C-3 (2026-12-18, follow-ups 2): reading what a source holds (`held_value`): a parameter of `params`, the callable
    /// a part is written in, is a place (`args`), whatever its kind; one of another callable is what it may be given
    /// (`held_param`). A fn's summary read on the way is read as anywhere else.
    held: bool,
    params: Option<SId>,
    // Shared by child inferences while solving the source graph.
    held_memo: Option<held::HeldMemo>,
}

struct Sink<'a> {
    target: Option<(RId, &'a str)>,
    /// the value leaving: an expression, or (an exported fn or action) the names its result mentions
    e: Option<&'a Expr>,
    names: Vec<String>,
    env: EId,
    line: i64,
    why: String,
}

struct Sym<'a> {
    kind: SymKind,
    name: String,
    region: RId,
    line: i64,
    question: bool,
    value: Option<Box<Value>>,
    call_read: Option<Box<Value>>,
    io: bool,
    /// a fn's parameter: never a write target (O-4)
    param: bool,
    instantiating: bool,
    params: Option<Vec<SigParam>>,
    captures: Vec<SId>,
    /// what calling that value can return holding (O-3); None: as `captures`
    ret_captures: Option<Vec<SId>>,
    /// O-3: not a name but a prop's argument, stored — its captures are the caller's ("*": all of props)
    prop_of: Option<(RId, String)>,
    maps_records: bool,
    /// a declared equation, and whether it is deferred: a guess may sit over one that is not (AC-3, ST-5c)
    eq_decl: Option<bool>,
    /// RG-4e: an equation of its own module only: it may name a component
    local_eq: bool,
    rows: Option<RowsT<'a>>,
    comp: Option<&'a Decl>,
    expr: Option<(&'a Expr, EId)>,
    comp_region: Option<RId>,
    comp_env: Option<EId>,
    fails_t: Option<FailsT<'a>>,
    fn_tail: Option<(&'a Expr, EId)>,
    returns_promise: bool,
    /// R-io-5b: the arguments a declared JS function takes as a list of promises (`Promise<T>[]`): it waits for them
    waits: Vec<usize>,
    rejects: Option<IndexSet<String>>,
    imported: Option<String>,
    /// MO-11o: an equation or source imported from this `.rx` module
    from_module: Option<String>,
    ctx: Option<CtxInfo>,
    side: Option<Side>,
    io_via: Option<String>,
    server_rejects: Option<ServerRejects<'a>>,
    borrows: Option<Vec<Vec<String>>>,
    fn_decl: Option<&'a Decl>,
    /// RG-2d: a row list (`x = for y in xs { … }`)
    row_list: bool,
    /// MO-8g: a declared JS value — reading it is not io, calling it is (R-io-4)
    call_io: bool,
    decl_env: Option<EId>,
    /// MO-10: a declared JS primitive (a fn) or an instance of one, or a part of it (an equation): what its result is
    foreign: Option<FShape>,
    /// RFC 14: bound from a field of an instance (`w = size.width`), which tracks (MO-10b)
    via_field: bool,
    /// E-5a: a `for` row's binding — the list it is a row of
    row_of: Option<(&'a Expr, EId)>,
    /// W-1a: the original value behind a callback parameter.
    borrowed: Option<String>,
    /// MO-10f: a JS fn's result fields that may hold or fail (field, holds, classes); on a binding of its result too
    held: Vec<(String, bool, Vec<String>)>,
    /// MO-10g: where a declared JS fn takes callbacks, by parameter
    cbs: Vec<Option<(bool, Vec<String>)>>,
    /// MO-10l: a declared JS fn's arguments that identify cached work (`key T`), and the work cached under them (`keyed`)
    keys: Vec<Option<(bool, Vec<String>)>>,
    keyed: Vec<Option<(bool, Vec<String>)>>,
    /// MO-12b: the JS contexts a declared hook reads (keys) — a use at each call
    needs: Vec<String>,
    /// MO-12c: the JS contexts a declared factory's component provides to what it renders
    gives: Vec<String>,
    /// MO-11i: how a declared factory (and the component it made) nests what it is given: (kids field, component field)
    nests: Option<(String, String)>,
    /// MO-11l: a declared JS fn that renders the components in its arguments where its result is bound; on the bound
    /// name, that its factory record's values are applied there
    renders: bool,
    /// MO-11n: `renders(root)`, applied under a root of the library's own
    renders_root: bool,
    /// MO-11l (revised 2026-11-21): a value whose components `renders` checked where it was bound — bound from a bare
    /// `renders` call, or an alias of one; it may not travel to where something else would render it
    local_renders: bool,
    /// E-10 (RFC 14, bounded): a primitive's declared `methods(…)`, and on an instance it made, its own
    methods: Vec<String>,
    /// MO-10i (2026-11-22): a closure bound to this name that is used only as the callback of a function that hands it a
    /// draft: the parameter positions that are drafts
    updater: Option<Vec<usize>>,
    /// An io host setup with a cleanup result, usable by a transparent native wrapper.
    manual_host: bool,
    /// An imported constant whose declared type excludes a callback.
    noncallable: bool,
    /// MO-10k: a declared JS fn's result type as written (rows and `ref` taken out), and on a binding of its result or
    /// of a part of it, that part's: the closed set of what the value answers (`ty_step`)
    ret_ty: Option<String>,
    /// MO-12e: a declared JS fn whose result type admits nothing (`Client | undefined`): what a call answers gives no value
    ret_nothing: bool,
    /// MO-11n: the JS contexts (keys) it carries into that root
    carries: Vec<String>,
    /// MO-8k: a JS import with no declaration in any of the four places: its specifier
    undeclared: Option<String>,
    /// MO-11g: a declared JS fn that, inside a factory's arguments, hands the components it is given on to the factory
    forwards: bool,
    /// MO-8l: a JS fn declared by a generated draft (node_modules/.rx-types): its package's specifier
    generated: Option<String>,
    /// The original export name for an undecided JavaScript import.
    /// Only for explaining the decision at an actual call site.
    read_binding: Option<&'a String>,
    /// E-5a (2026-12-14): an .rx import whose signature says it never changes (`fixed`)
    export_fixed: bool,
    /// R-f-6 (2026-12-14): a JS fn whose row declares `rejects(…)` itself (not the default `Error` of any JS promise): a
    /// call that drops its promise drops a failure the row says happens (REJECTION_DROPPED), as for an action
    rejects_declared: bool,
    /// AC-4b: a declared JS function, by its file and name: one, however many modules import it; and the rows whose answers a
    /// call of it may put out of date.
    row: Option<String>,
    updates: Vec<String>,
    /// SF-3: an imported fn: what of its module's page a call of it reaches that `state` does not say.
    page: Vec<String>,
    /// AC-4b: an imported fn or server fn: the rows a call of it asks, `*` for what its module does not read.
    asks: Option<Vec<String>>,
    /// (2026-12-15) a JS row's `export fn`: surely a function, there
    /// W-1b: what a declared JS fn answers, as written
    answer_ty: Option<String>,
    iter_of: Option<(&'a Expr, EId)>,
    open_result: bool,
    declared_fn: bool,
    /// MO-11o: a declared fn whose result carries the components in its arguments
    carrier: bool,
    /// MO-11o: on an equation bound to such a call, those arguments and their scope
    carried: Option<(&'a [Expr], EId)>,
    /// MO-11p: on such an equation, where it renders (`under(parent in inside)` on the carrying fn)
    carried_under: Option<(String, String)>,
    /// MO-11p: a carrying fn whose result renders at its parent's outlet
    under: Option<(String, String)>,
    /// MO-11p: a JS component that renders, where it is written, what nests under its component
    outlet: bool,
    /// MO-10i: a JS fn's callbacks whose parameters are its drafts (argument index, parameter positions)
    drafts: Vec<(usize, Vec<usize>)>,
    /// MO-10i (2026-11-22): a declared JS fn's parameters marked `draft`: changed in place by the call
    draft_args: Vec<usize>,
    /// W-1a (2026-12-15): an imported .rx fn's parameters its body changes in place (its signature's `mutates`)
    sig_mutates: Vec<At>,
    /// W-1b: a new outer list, and the list arguments one can lend it.
    lists: Vec<ListUse>,
    /// W-1a: proven record paths on an imported value.
    records: Vec<Vec<String>>,
    /// R-f-6a: an imported fn's or action's parameters that may be given a function that rejects
    sig_accepts: Vec<(usize, Vec<String>)>,
    sig_answers: Vec<(usize, Vec<String>)>,
    /// R-f-6a: an action's declaration, whose parameters its body uses
    act_decl: Option<&'a Decl>,
    /// ST-4: `xs key id`, the field its rows are keyed by
    row_key: Option<String>,
    /// MO-10i: the same, for its result's function parts (tuple index or field)
    part_drafts: Vec<(String, Vec<(usize, Vec<usize>)>)>,
    /// MO-10i: a callback's parameter the library declares a draft: its paths are written
    js_draft: bool,
    /// MO-10i: the closure whose parameter the draft is (its `fn_stack` id)
    draft_fn: Option<usize>,
    /// MO-11o: every equation's expression, looked through for what it carries
    carried_expr: Option<(&'a Expr, EId)>,
    /// MO-10k: the expression a name is bound to — an equation's, a local's
    val: Option<(&'a Expr, EId)>,
    /// MO-10k: what else a name's value may come from — for a closure's parameter, the call's other arguments and its
    /// receiver; for a loop's variable, what it loops over; for an effect's `$n`, its input
    srcs: Vec<(&'a Expr, EId)>,
    /// (2026-12-18, follow-ups 3) the first parameter of a list method's callback: the list it is called on (MO-10k)
    item_of: Option<(&'a Expr, EId)>,
    /// G7: a source's writes (`h := { click: save }`, `h := o => …`, `h.click := …`): what it may hold after its first value;
    /// the path written (`None` a key the checker cannot read), empty for a whole write
    writes: Vec<(&'a Expr, EId, Vec<Option<String>>)>,
    /// MO-10k: a parameter of a closure bound to a name, an `.rx` fn or an action of this module: that name, whose calls'
    /// arguments it may be (`call_args`)
    param_of: Option<SId>,
    /// MO-10k: a closure literal's parameter: that closure (the name it is bound to, if any, is `fn_owner`'s)
    of_fn: Option<*const Expr>,
    /// MO-10k: on such a name, every argument its calls in this module pass
    call_args: Vec<(&'a Expr, EId, usize)>,
    /// O-4a: a parameter's position in its fn, action or closure
    param_ix: Option<usize>,
    /// O-4a: not a name but a parameter, stored — what its callers pass is kept there
    keep_of: Option<(Keeper, At)>,
    /// O-4a: an imported fn or action: the argument positions its signature says it keeps beyond the call
    sig_keeps: Vec<At>,
    /// O-4b: an imported fn or action: `[r, p, a]`, it calls its parameter `r` with its parameter `a` at position `p`
    sig_writes: Vec<String>,
    /// IO-2 (2026-12-21): an imported action's, where it stores its arguments (`stores(…)`)
    sig_stores: Vec<(At, Vec<String>)>,
    sig_relays: Vec<Relay>,
    /// C-3 (2026-12-17): an fn's or action's parameter positions it calls before its call ends (its own body's, computed
    /// by `invoked_params`, or an import's signature, `invokes(…)`)
    sig_invokes: Vec<At>,
    /// C-3, O-4b (2026-12-18, follow-ups 3): an imported fn's or action's parameter positions declared as data (`data(…)`)
    sig_data: Option<Vec<usize>>,
    /// (2026-12-21) an imported fn declared, in its own module, to answer data (`ExportSig::Fn::answers_data`)
    answers_data: bool,
    /// AC-1h: an action whose launch holds its caller's writes until its work ends (it awaits, or launches one that does)
    awaits: bool,
    /// AC-1h (2026-12-22): the sources an action that does not await writes or guesses, in its caller's change
    joins: Vec<String>,
    strays: bool,
    /// AC-1h: an action's parameters it calls where its writes may be held: an argument there may not be an action that awaits
    nowait: Vec<usize>,
    /// MO-10k: what an `.rx` fn or an action of this module may give back: the names its result mentions, in its scope
    ret_flows: Option<(IndexSet<String>, EId)>,
    /// MO-11l: an `.rx` fn of another module whose signature says it can fail (a failure carries what it was thrown with)
    can_fail: bool,
    /// MO-11j: an exported factory's component — the wrapper whose summary an importer sees
    exported_as: Option<SId>,
    /// MO-11j: on that wrapper, the made component its view applies (`<Router />`)
    wraps: Option<SId>,
    /// MO-11f: a component a JS factory made — the call's arguments and the scope they name from
    factory: Option<(&'a [Expr], EId)>,
    /// MO-10d: bound from a foreign accessor — it may hold, as a question's reader does
    reader: bool,
    /// E-5a: an .rx import's `file#name`, whose changing the whole-program pass knows
    origin: String,
    error_key: Option<String>,
    export_key: Option<String>,
    /// AC-1d (2026-12-23): of an import, where it stands in its module's state and what a call writes and reads there
    state: Option<crate::places::State>,
    /// an action declared here: how many arguments a call passes (AC-1f)
    arity: Option<(usize, usize)>,
    /// RG-4b: the props of `component C()`, which declares none — C's name: reading them is UNBOUND
    no_props: Option<String>,
}
fn parameter(params: &[SigParam], i: usize) -> Option<&SigParam> {
    params.get(i).or_else(|| params.last().filter(|p| p.rest))
}

impl<'a> Sym<'a> {
    fn new(kind: SymKind, name: &str, region: RId, line: i64) -> Self {
        Sym {
            kind,
            name: name.to_string(),
            region,
            line,
            question: false,
            value: None,
            call_read: None,
            io: false,
            param: false,
            instantiating: false,
            params: None,
            captures: vec![],
            ret_captures: None,
            prop_of: None,
            maps_records: false,
            eq_decl: None,
            local_eq: false,
            rows: None,
            comp: None,
            expr: None,
            comp_region: None,
            comp_env: None,
            fails_t: None,
            fn_tail: None,
            returns_promise: false,
            waits: vec![],
            rejects: None,
            imported: None,
            from_module: None,
            ctx: None,
            side: None,
            io_via: None,
            server_rejects: None,
            borrows: None,
            fn_decl: None,
            row_list: false,
            call_io: false,
            decl_env: None,
            foreign: None,
            via_field: false,
            row_of: None,
            borrowed: None,
            held: vec![],
            cbs: vec![],
            keys: vec![],
            keyed: vec![],
            needs: vec![],
            gives: vec![],
            nests: None,
            renders: false,
            renders_root: false,
            local_renders: false,
            methods: vec![],
            updater: None,
            manual_host: false,
            noncallable: false,
            ret_ty: None,
            ret_nothing: false,
            carries: vec![],
            undeclared: None,
            forwards: false,
            generated: None,
            read_binding: None,
            rejects_declared: false,
            row: None,
            updates: vec![],
            page: vec![],
            asks: None,
            answer_ty: None,
            iter_of: None,
            open_result: false,
            declared_fn: false,
            export_fixed: false,
            carrier: false,
            carried: None,
            carried_under: None,
            under: None,
            outlet: false,
            drafts: vec![],
            draft_args: vec![],
            sig_mutates: vec![],
            lists: vec![],
            records: vec![],
            sig_accepts: vec![],
            sig_answers: vec![],
            act_decl: None,
            row_key: None,
            part_drafts: vec![],
            js_draft: false,
            draft_fn: None,
            carried_expr: None,
            val: None,
            srcs: vec![],
            item_of: None,
            writes: vec![],
            param_of: None,
            of_fn: None,
            call_args: vec![],
            param_ix: None,
            keep_of: None,
            sig_keeps: vec![],
            sig_writes: vec![],
            sig_stores: vec![],
            sig_relays: vec![],
            sig_invokes: vec![],
            sig_data: None,
            answers_data: false,
            awaits: false,
            joins: vec![],
            strays: false,
            nowait: vec![],
            ret_flows: None,
            can_fail: false,
            exported_as: None,
            wraps: None,
            factory: None,
            reader: false,
            origin: String::new(),
            error_key: None,
            export_key: None,
            state: None,
            arity: None,
            no_props: None,
        }
    }
}

struct Env {
    vars: IndexMap<String, SId>,
    parent: Option<EId>,
    region: RId,
}

#[derive(Clone, Copy, Default)]
struct Ctx {
    imperative: bool,
    in_fn: bool,
    /// in the body of a fn or a closure: a command it calls is its caller's to place (IO-2). Not in an equation of an
    /// instantiating fn, which computes as its caller's own equations do
    carried: bool,
    in_action: bool,
    /// in an effect's apply block, at any depth
    apply: bool,
    /// in a closure of it that may run after the effect's run
    later: bool,
    server: bool,
}
impl Ctx {
    fn reactive() -> Ctx {
        Ctx::default()
    }
    fn imperative() -> Ctx {
        Ctx { imperative: true, ..Ctx::default() }
    }
}

/// R-8: the names a handler reads as snapshots (not under `pending?` or `peek`), each with whether a `try` or a `catch`
/// expression around it takes its failure; `locals`: the names the handler binds itself (parameters, `let`s).
fn snapshot_reads<'a>(n: Node<'a>, caught: bool, locals: &mut HashSet<String>, out: &mut Vec<(String, bool, Option<String>)>) {
    match n {
        Node::E(e) => match &e.k {
            ExprKind::Id(name) => {
                out.push((name.clone(), caught, None));
                return;
            }
            ExprKind::Member { o, p, .. } if matches!(o.k, ExprKind::Id(_)) => {
                if let ExprKind::Id(root) = &o.k { out.push((root.clone(), caught, Some(p.clone()))); }
                return;
            }
            ExprKind::Pending(_) | ExprKind::Peek(_) => return,
            ExprKind::Fn { params, .. } => locals.extend(params.iter().cloned()),
            ExprKind::Catch { e: inner, alt, .. } => {
                snapshot_reads(Node::E(inner), true, locals, out);
                snapshot_reads(Node::E(alt), caught, locals, out);
                return;
            }
            _ => {}
        },
        Node::S(st) => match &st.k {
            StmtKind::Let { name, .. } | StmtKind::For { name, .. } => {
                locals.insert(name.clone());
            }
            StmtKind::Try { body, handler, fin, catch_name, .. } => {
                for x in body {
                    snapshot_reads(Node::S(x), caught || handler.is_some(), locals, out);
                }
                if let Some(n) = catch_name {
                    locals.insert(n.clone());
                }
                for x in handler.iter().chain(fin.iter()).flatten() {
                    snapshot_reads(Node::S(x), caught, locals, out);
                }
                return;
            }
            _ => {}
        },
        _ => {}
    }
    for c in children(n, false) {
        snapshot_reads(c, caught, locals, out);
    }
}
/// Whose value a search found: a component's props', or a parameter's of a function.
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
enum Binder { Prop(RId), Param((bool, usize), usize) }
/// What the function a search has entered was given: a call's arguments, or a list's items.
enum Entered<'a> { Args(&'a [Expr], EId), Turns(uses::Turns<'a>, EId) }
/// A path of a binder's value that a position may leave unhandled, and why. but: the function whose own answer it is.
type Lost = (Vec<String>, String, Option<(bool, usize)>);
type Found = (Option<String>, Vec<(Binder, String, i64)>);
/// G7: a parameter of a closure the search enters: it shadows what the closure's surroundings name, and answers nothing known.
pub(crate) static OPAQUE: Expr = Expr { k: ExprKind::Id(String::new()), span: Span::NONE };
/// R-f-6a: the paths under which a value holds a function that can reject, itself apart, the first 32. The reference's
/// `heldRejections`.
fn held_rejections(v: &Value, at: &[String], out: &mut Vec<Vec<String>>) {
    if at.len() >= 8 { return; }
    for (k, f) in v.members() {
        if out.len() >= 32 { break; }
        let here: Vec<String> = at.iter().cloned().chain([k.into()]).collect();
        if value_rejects(f, &[]) { out.push(here.clone()); }
        held_rejections(f, &here, out);
    }
}
/// G7: whether a value summary at `path` (steps as in `seg_matches`) is an action that declares `rejects(…)`.
fn value_rejects(v: &Value, path: &[String]) -> bool {
    if path.first().is_some_and(|s| s == ALL) { let mut held = vec![]; held_rejections(v, &[], &mut held); return !held.is_empty() || value_rejects(v, &[]); }
    let Some((seg, rest)) = path.split_first() else { return v.effect == Some(Effect::Action) && !v.rejects.is_empty() || v.rejecting || v.result.as_ref().is_some_and(|r| r.rejected) };
    if !seg.contains('*') { return value_rejects(&v.select(seg), rest); }
    v.members().any(|(k, f)| (k == "*" || seg_matches(seg, k)) && value_rejects(f, rest))
}

/// an argument as a message shows it: `x={…}`, or `{...…}` for a spread
fn arg_show(field: &str) -> String {
    if field == "*" { "{...…}".into() } else { format!("{field}={{…}}") }
}

/// Every element of a view, with its attributes.
fn elements(ms: &[Markup]) -> Vec<(&str, &[Attr])> {
    let mut out = vec![];
    Sub::M(ms).visit(&mut |n| { if let Node::M(Markup { kind: MarkupKind::El { tag, attrs, .. }, .. }) = n { out.push((tag.as_str(), attrs.as_slice())); } matches!(n, Node::M(_)) });
    out
}
fn submit_buttons<'a>(ms: &'a [Markup], out: &mut Vec<&'a [Attr]>) {
    for m in ms {
        match &m.kind {
            MarkupKind::El { tag, attrs, .. } if tag == "button" && !attrs.iter().any(|a| a.name == "type" && !matches!(&a.e.k, ExprKind::Lit(Lit::Str(v)) if v == "submit")) => out.push(attrs),
            // not in their fallbacks
            MarkupKind::Loading { body, .. } | MarkupKind::Errored { body, .. } => { submit_buttons(body, out); continue; }
            _ => {}
        }
        m.parts(&mut |p, _| if let Sub::M(ms) = p { submit_buttons(ms, out) });
    }
}
/// EF-1b: the text of a type a module declares, `type T = …` or `interface T { … }`.
fn alias_text(text: &str) -> Option<&str> {
    let word = |s: &str| s.bytes().take_while(|c| c.is_ascii_alphanumeric() || *c == b'_').count();
    for kw in ["type", "interface"] {
        let Some(r) = text.strip_prefix(kw) else { continue };
        let r2 = r.trim_start();
        if r2.len() == r.len() {
            continue;
        }
        let n = word(r2);
        if n == 0 {
            continue;
        }
        let r3 = r2[n..].trim_start();
        if kw == "type" {
            if let Some(r4) = r3.strip_prefix('=') {
                return Some(js_trim(r4));
            }
        } else if r3.starts_with('{') {
            return Some(js_trim(r3));
        }
    }
    None
}
/// `$0`, `$1`, …: an apply block's name for the value of its effect's n-th input (07 §5).
fn is_effect_param(n: &str) -> bool {
    n.len() > 1 && n.starts_with('$') && n[1..].bytes().all(|b| b.is_ascii_digit())
}
fn names_of(e: &Expr) -> IndexSet<String> {
    let mut out = IndexSet::new();
    free_names(e, &HashSet::new(), &mut out);
    out
}
// ---------------------------------------------------------------- the checker

/// MO-11i: a component value and the values nested in it (applied among its children).
#[derive(Clone)]
struct VTree {
    tag: String,
    kids: Vec<VTree>,
}
#[derive(Clone, Copy)]
enum ContextTarget<'a> {
    Named(SId),
    Factory(&'a Expr, EId),
}
/// MO-12e: what a call gives at a parameter a conditional need (`uses(ctx unless p)`) names
#[derive(Clone, PartialEq)]
enum Given {
    /// left out, or a value that may be `undefined` (`undefined`, `null`, `a?.b`, `c ? x : undefined`, a props field): the need stands
    Maybe,
    /// the calling fn's own optional parameter, passed on: the need is the caller's, under the same condition
    Param(SId, String),
    /// a value: the callee does not read the context
    Value,
}
struct UseRec {
    region: RId,
    name: String,
    line: i64,
    display: String,
}
struct ReaderRec<'a> {
    region: RId,
    e: &'a Expr,
    env: EId,
    line: i64,
}
/// R-8: an event handler on an element, with the element's attributes (its `disabled` covers the handler).
struct HandlerRec<'a> {
    attrs: &'a [Attr],
    /// the element's children: a `<form>`'s submit buttons cover its `onSubmit` (AC-3a)
    kids: &'a [Markup],
    h: &'a Expr,
    env: EId,
    region: RId,
    line: i64,
    what: String,
}
/// O-4b: what a relay hands its receiver: one of its own parameters, a name of its region, another keeper's
/// parameter, or a prop of a component.
#[derive(Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
enum Src {
    Param(At),
    Name(SId),
    Keep(Keeper, At),
    Prop(RId, String),
}
/// O-4a: who a call reaches, for what it keeps.
enum Callee {
    Opaque,
    Keeper(Keeper),
    Fixed(Vec<At>),
    /// a function value: positions kept within its maker, beyond it, and how long its maker lives
    Made(List<At>, List<At>, i64),
    Prop(RId, String),
    None,
}
/// AC-1h: one run's facts, its scope, whether it is an action's, the action it is the body of and the arrow it is.
type LostRun = (RunFacts, EId, bool, Option<SId>, Option<*const Expr>);
/// An action that does not await, called in a change that is held, writes in that change: its writes (and those of the
/// actions it calls) are held with it.
fn all_writes<'r>(c: &Names, runs: &'r [LostRun], action_run: &IndexMap<SId, usize>, a: SId, seen: &mut HashSet<SId>, out: &mut Vec<(SId, &'r RunWrite)>) {
    let Some(&i) = action_run.get(&a) else { return };
    if !seen.insert(a) { return; }
    let (f, env, ..) = &runs[i];
    for w in &f.writes {
        if let Some(t) = c.lookup(*env, &w.name).filter(|t| c[*t].kind == SymKind::Source) { out.push((t, w)); }
    }
    for call in &f.calls {
        if let Some(b) = c.callee_action(call.f, *env) {
            if !c[b].awaits { all_writes(c, runs, action_run, b, seen, out); }
        }
    }
}
/// O-4a: a call whose arguments a callee may keep.
struct CallSite<'a> {
    e: &'a Expr,
    f: &'a Expr,
    args: &'a [Expr],
    env: EId,
    line: i64,
}
struct AppRec<'a> {
    comp: RId,
    site: RId,
    line: i64,
    tag: String,
    args: Vec<(String, &'a Expr, EId)>,
    /// every attribute, handlers too (O-3)
    passed: Vec<(String, &'a Expr, EId)>,
}
struct ActionRec<'a> {
    name: String,
    body: &'a [Stmt],
    env: EId,
    line: i64,
    /// G7: what `rejects(…)` hands to the caller's promise (R-f-6), none for an action that catches everything
    rejects: Option<Catch>,
}
/// AC-1h: the state of one obligation pass (`lost_updates`): the runs, each action's run, the parameters found so far, and
/// the arrows already followed.
struct ObligeCx<'r> {
    runs: &'r [(RunFacts, EId, bool, Option<SId>, Option<*const Expr>)],
    action_run: &'r IndexMap<SId, usize>,
    nowait_at: IndexMap<SId, IndexSet<usize>>,
    seen: HashSet<*const Expr>,
    seen_actions: HashSet<SId>,
    /// a provision's members, for its component's signature: whether it awaits, and what it needs
    capture: Option<(bool, Vec<(RId, Vec<String>)>)>,
}
struct Provision<'a> {
    /// the context it is of; none for a default
    of: Option<SId>,
    dflt: bool,
    line: i64,
    key: String,
    e: &'a Expr,
    env: EId,
}
enum Later<'a> {
    FactoryRead { e: &'a Expr, env: EId, line: i64 },
    Handler { e: &'a Expr, env: EId, attr: &'a str, line: i64 },
    Callee { e: &'a Expr, env: EId, ctx: Ctx, line: i64 },
    /// W-1a (2026-12-15): an in-place change, checked once every closure in the receiver is summarized
    Mutation { e: &'a Expr, env: EId, imperative: bool, line: i64 },
    Content { ms: &'a [Markup], env: EId, anc: Vec<String> },
    Provide { name: String, e: &'a Expr, env: EId, line: i64, contract: (IndexSet<String>, IndexSet<String>) },
    RowFails { name: String, env: EId, fw: Option<String>, written: String, line: i64 },
    Escape { target: &'a Target, e: &'a Expr, tsym: Option<SId>, env: EId, line: i64 },
}

/// MO-11a, MO-8k: what UNKNOWN_COMPONENT says for a JS import — where its declaration goes, and for a package how to draft one.
pub fn unknown_js_component(tag: &str, from: Option<&str>) -> String {
    match from {
        Some(f) if !f.starts_with('.') && !f.starts_with('/') => format!("<{tag}> is imported from {f}, which has no declaration: write rx-types/{f}.d.rx with `export component {tag}(props: {{ … }})`, or draft it from the package's types: `npx rx-declare {f} --out rx-types/{f}.d.rx` (MO-8k, MO-11a)"),
        _ => format!("<{tag}> is imported from JS, which declares no component {tag}: declare it beside the module, `export component {tag}(props: {{ … }})` (MO-11a)"),
    }
}

#[derive(Clone)]
pub struct Opts<'a> {
    pub sigs: &'a IndexMap<String, ModSig>,
    pub file: Option<String>,
    pub declarations: &'a IndexMap<String, Vec<JsDecl>>,
    /// MO-8l: the declarations that are generated drafts (ModuleSet::generated)
    pub generated: Option<&'a std::collections::HashSet<String>>,
    /// MO-8l (ModuleSet::drafts_advice): where a refusal resting only on a draft's undecided default is accepted as
    /// advice; `None` refuses it
    pub drafts_advice: Option<&'a str>,
    /// CN-3d: a client-only build (no SSR): a first load nothing holds shows nothing, so every reader that can have
    /// no value yet needs a `loading` region above it, as a client question's reader does (SV-7b).
    pub spa: bool,
    /// E-5a: the modules checked are the whole program
    pub whole: bool,
}

fn matches_action_path(path: &[String], pick: &[String]) -> bool {
    let deep = pick.last().is_some_and(|k| k == "**");
    let n = pick.len() - usize::from(deep);
    (if deep { path.len() >= n } else { path.len() == n }) && path.iter().zip(&pick[..n]).all(|(a, b)| a == b || a == "*" || b == "*")
}

use crate::uses::{self, uses_of, Use, Uses};
/// W-1a (2026-12-15): a function whose body is walked: a fn declaration, or a closure.
#[derive(Clone, Copy)]
enum Frame<'a> { Fn(SId), Arrow(&'a Expr) }
impl Frame<'_> {
    fn key(self) -> (usize, usize) { match self { Frame::Fn(s) => (0, s), Frame::Arrow(e) => (1, e as *const Expr as usize) } }
}
/// A call in a function's body: its parameters are at `depth` once the closures between it and the call are entered.
struct FrameSite<'a> { e: &'a Expr, env: EId, arrows: Vec<&'a Expr>, depth: usize }

pub struct Checker<'a> {
    sites: Option<editor::Sites<'a>>,
    /// AC-1g: local type aliases of a plain value
    scalar_aliases: HashSet<String>,
    /// MO-10d: CN-3e asks what may hold, where a foreign reader counts (R-8 asks what may be absent, where it does not)
    holds_mode: Cell<bool>,
    report: Report<'a>,
    pub model: ModelBuilder,
    opts: Opts<'a>,
    line: i64,
    /// E-4/10: finish once every called function's body and reads are known.
    snapshots: Snapshots<'a>,
    resolving_context_failures: HashSet<String>,
    clicked: clicked::Clicked,
    transient: transient::Transient<'a>,
    later: Vec<Later<'a>>,
    /// (2026-12-15) consecutive RG-6d read checks (`Later::FactoryRead`) share one inference: they only read, and nothing
    /// changes between them. Start fresh across scopes (a component reading an outer chain must pay for its full
    /// depth), after any other job, or after a summary cut by a recursive reference. A chain of n
    /// equations each read by the next was n inferences of the whole chain (n²). The reference's `factoryInf`.
    factory_inf: Option<(EId, Inference)>,
    /// (2026-12-18) what inferences share: a closure's text, and while nothing can change, values and summaries
    questions: unasked::Questions,
    sides: unasked::Sides,
    sharing: Sharing,
    /// (2026-12-18, CP-9b) how deep inferences are open, and where the reading was cut
    depth: Depth,
    rows_busy: HashSet<String>,
    /// RG-2d: a row list's row environment (its element bound), by its equation
    row_envs: HashMap<*const Decl, EId>,
    /// what the walk wrote down, for the rules that run after it
    walk: Walk<'a>,
    /// what each call in the text is, and the contexts and inputs it needs
    calls: Calls<'a>,
    /// what is known of a closure literal from where it is written
    closures: Closures<'a>,
    /// what a component's declaration says of its props
    contracts: Contracts,
    /// what components render of what they are given
    views: Views<'a>,
    /// values that may not travel (MO-10f, MO-10i, MO-10k, MO-11l)
    confined: Confined<'a>,
    /// W-1a: what a function changes of its parameters
    frames: Frames<'a>,
    /// O-3, O-4: what outlives the call it was given to
    kept: Kept<'a>,
    /// AC-1: the imperative runs, and what they keep, write and wait for
    runs: Runs<'a>,
    /// RG-2e: each component applied without a key: what it is given, where
    /// EF-5a: the answers hosts drop, and the closures that run where they are written
    releases: Releases<'a>,
    /// R-f-6, G7: promises and failures that a position drops
    drops: Drops<'a>,
    /// E-5a: peeks that are kept
    peeks: Peeks<'a>,
    /// RG-7b: the application tree, what its readers need and can fail with
    tree: Tree<'a>,
    regions: Regions,
    syms: Names<'a>,
    /// C-3, O-4b (2026-12-18): what sources and `$n` may hold
    held: held::Held<'a>,
}

/// EF-7b/7c (2026-12-14): arguments handed where the host discards the callback's answer (`callback_positions`): an
/// expression closure (`closures`, given a block body) and any other function value (`args`, given as its void twin).
#[derive(Default)]
pub struct Voids {
    /// EF-5a: the calls that answer a declared cleanup, and whether each is in an effect's apply block: the run it happens
    /// in, if any, takes it (cleanup.ts).
    pub(crate) cleanup: HashMap<*const Expr, bool>,
    pub(crate) closures: HashSet<*const Expr>,
    pub(crate) args: HashSet<*const Expr>,
}
pub struct CheckResult {
    pub(crate) calculations: HashSet<*const Expr>,
    pub(crate) setups: HashMap<*const Expr, Setup>,
    pub(crate) later: HashSet<*const Expr>,
    pub(crate) voids: Voids,
    pub diags: Vec<Diagnostic>,
    /// 99, the advisory rows: advice about a correct program, never an error
    pub advice: Vec<Diagnostic>,
    pub sig: ModSig,
    pub model: serde_json::Value,
    pub peeks: PeekFacts,
}

pub fn check_with_signature(p: &Program, opts: Opts) -> CheckResult {
    let file = opts.file.clone().unwrap_or_else(|| "main.rx".into());
    let mut c = Checker::new(opts);
    let (sig, model, peeks) = c.checked(p, |c| (c.signature(p), c.build_model(&file), c.peek_facts(p)));
    c.refuse_deep();
    let sig = ModSig { cut: c.is_cut(), ..sig };
    let ((diags, advice), (calculations, setups, voids)) = (c.report.finish(), c.calls.finish());
    CheckResult { calculations, setups, later: c.runs.into_later(), voids, diags, advice, sig, model, peeks }
}

pub struct Checked {
    pub(crate) calculations: HashSet<*const Expr>,
    pub(crate) setups: HashMap<*const Expr, Setup>,
    /// 07 §3: the calls that answer later, lifted as awaits are (awaits.rs)
    pub(crate) later: HashSet<*const Expr>,
    /// EF-7b/7c: the void callback positions of every module
    pub(crate) voids: Voids,
    pub diags: Vec<Diagnostic>,
    /// 99, the advisory rows: advice about a correct program — it never fails a build
    pub advice: Vec<Diagnostic>,
    pub sigs: IndexMap<String, ModSig>,
    pub models: IndexMap<String, serde_json::Value>,
}
/// CN-4b / MO-3: check every module of a program, dependencies first, each against its imports' signatures only.
pub fn check_modules(set: &ModuleSet, spa: bool) -> Checked {
    check_modules_with(set, spa, false)
}
/// The same; `whole` (E-5a): the modules are the whole program, so a kept peek of a prop or a provision is decided by every
/// application and provision in them.
pub fn check_modules_with(set: &ModuleSet, spa: bool, whole: bool) -> Checked {
    check_modules_hosts(set, spa, whole, &[])
}
/// E-5a, whole program: as `check_modules_with`, with `hosts` the modules a JS host imports with `?rx-lib` (CP-4d).
pub fn check_modules_hosts(set: &ModuleSet, spa: bool, whole: bool, hosts: &[String]) -> Checked {
    let mut calculations = HashSet::new();
    let mut setups = HashMap::new();
    let mut later = HashSet::new();
    let mut voids = Voids::default();
    let mut sigs = type_signatures(set);
    let mut diags = set.diags.clone();
    let mut models = IndexMap::new();
    let mut facts = vec![];
    let mut advice = vec![];
    for path in &set.order {
        let r = check_with_signature(&set.programs[path], Opts { sigs: &sigs, file: Some(path.clone()), declarations: &set.declarations, generated: Some(&set.generated), drafts_advice: set.drafts_advice.as_deref(), spa, whole });
        calculations.extend(r.calculations);
        setups.extend(r.setups);
        later.extend(r.later);
        voids.closures.extend(r.voids.closures);
        voids.args.extend(r.voids.args);
        voids.cleanup.extend(r.voids.cleanup);
        diags.extend(r.diags);
        advice.extend(r.advice);
        sigs.insert(path.clone(), r.sig);
        models.insert(path.clone(), r.model);
        facts.push((path.clone(), r.peeks));
    }
    if whole {
        diags.extend(resolve_peeks(&facts, set, hosts));
        diags.extend(host_exports(&sigs, hosts, spa));
    }
    Checked { diags, advice, sigs, models, calculations, setups, later, voids }
}

/// 11 CP-4d: a component a JS host renders (`pages.rx?rx-lib`) is applied where the checker cannot see, so nothing
/// above it is credited to it — the cautious placement (09 MO-11s), a root of its own. What its summary lets out of its
/// root is therefore unhandled: a failure no boundary of its own discharges, a context nothing in it provides, a first
/// load nothing in it holds.
fn host_exports(sigs: &IndexMap<String, ModSig>, hosts: &[String], spa: bool) -> Vec<Diagnostic> {
    let mut out = vec![];
    for h in hosts {
        let Some(sig) = sigs.get(h) else { continue };
        for (name, x) in &sig.exports {
            let ExportSig::Comp { sig: c } = x else { continue };
            let why = format!("{name} is exported from a module a JS host renders (`?rx-lib`): JS applies it where the checker cannot see, so no boundary or provision above it is credited (CP-4d)");
            for o in &c.own {
                let line = o.at.as_deref().and_then(|a| a.rsplit(':').next()).and_then(|n| n.parse::<i64>().ok()).unwrap_or(1);
                out.push(Diagnostic { span: Span::NONE, code: "UNHANDLED_FAILURE".into(), rule: "R-f-5".into(), line, msg: format!("a reader of {} (in <{name}>) can fail with {} and no catch or errored boundary inside {name} discharges it — {why}: show it where it is read, `errored fallback(e) {{ … }} {{ … }}` inside the component", o.what, o.cls), file: Some(h.clone()) });
            }
            for k in &c.requires {
                if k == FIRST && !spa { continue; }
                if k == HOLD || k == FIRST {
                    let code = if spa { "ASYNC_OUTSIDE_LOADING_BOUNDARY" } else { "CLIENT_QUESTION_UNHELD" };
                    out.push(Diagnostic { span: Span::NONE, code: code.into(), rule: if spa { "CN-3d" } else { "SV-7b" }.into(), line: 1, msg: format!("a reader in <{name}> can have no value yet, and no `loading` region inside {name} holds it — {why}: put the reader under `loading fallback {{ … }} {{ … }}` inside the component"), file: Some(h.clone()) });
                } else {
                    out.push(Diagnostic { span: Span::NONE, code: "CONTEXT_NOT_FOUND".into(), rule: "RG-7b".into(), line: 1, msg: format!("use {} (in <{name}>): no provision of it inside {name} — {why}: provide it inside the component, or take the value as a prop", key_name(k)), file: Some(h.clone()) });
                }
            }
        }
    }
    out
}

impl<'a> Checker<'a> {
    pub fn new(opts: Opts<'a>) -> Self {
        Checker {
            sites: None,
            holds_mode: Cell::new(false),
            report: Report::new(&opts),
            model: ModelBuilder::default(),
            opts,
            line: 1,
            snapshots: Default::default(),
            scalar_aliases: HashSet::new(),
            resolving_context_failures: HashSet::new(),
            clicked: Default::default(),
            transient: Default::default(),
            later: vec![],
            factory_inf: None,
            questions: Default::default(),
            sides: Default::default(),
            sharing: Default::default(),
            depth: Default::default(),
            rows_busy: HashSet::new(),
            row_envs: HashMap::new(),
            walk: Default::default(),
            calls: Default::default(),
            closures: Default::default(),
            contracts: Default::default(),
            views: Default::default(),
            confined: Default::default(),
            frames: Default::default(),
            kept: Default::default(),
            runs: Default::default(),
            releases: Default::default(),
            drops: Default::default(),
            peeks: Default::default(),
            tree: Default::default(),
            regions: Regions::default(),
            syms: Names::default(),
            held: Default::default(),
        }
    }

    /// 02 E-13: a computed key (`[K]: e`) is a JavaScript module's value, read once where the record is made — a name an
    /// import binds, or a path of one. A name of the program's own (a source, an equation, a parameter) could change.
    fn computed_key(&mut self, k: &Expr, env: EId) {
        let mut root = k;
        while let ExprKind::Member { o, .. } = &root.k {
            root = o;
        }
        let ExprKind::Id(name) = &root.k else { return };
        let Some(s) = self.lookup(env, name) else {
            self.err("UNBOUND", "SCOPE", format!("{name} is not declared here: a computed key `[{}]` names an import", show(k)));
            return;
        };
        let kind = self.syms[s].kind;
        if kind != SymKind::Import {
            let what = match kind {
                SymKind::Source => "a source".to_string(),
                SymKind::Eq => "an equation".to_string(),
                SymKind::Value => "a value of this program".to_string(),
                other => format!("a {}", other.as_str()),
            };
            self.err("COMPUTED_KEY_NOT_IMPORTED", "E-13", format!("`[{k}]: …` keys a field by {name}, which is {what}: a computed key is read once, where the record is made, so it is a JavaScript module's value — import it (`import {{ {name} }} from \"…\"`, declared `export const {name}: unique symbol` in its .d.rx), or write the field by name", k = show(k)));
        }
    }
    fn err(&mut self, code: &str, rule: &str, msg: String) {
        self.err_at(Span::NONE, code, rule, msg);
    }
    fn err_at(&mut self, span: Span, code: &str, rule: &str, msg: String) {
        self.report.err(span, self.line, code, rule, msg, false);
    }
    /// A diagnostic about one site of the source (a call): another site on the same line with the same message is
    /// another diagnostic, so an editor can pair each with its own fix (B2, 2026-12-12).
    fn err_site(&mut self, span: Span, code: &str, rule: &str, msg: String) {
        self.report.err(span, self.line, code, rule, msg, true);
    }
    fn region(&mut self, parent: Option<RId>, kind: &'static str, component: bool, name: Option<String>) -> RId {
        let r = self.regions.open(parent, component);
        self.model.region(self.regions[r].id, kind, parent.map(|p| self.regions[p].id), name);
        r
    }
    /// What every rule asks of the names.
    fn lookup(&self, env: EId, n: &str) -> Option<SId> {
        self.syms.lookup(env, n)
    }
    fn reg(&self, env: EId) -> RId {
        self.syms.reg(env)
    }
    /// CP-6: a symbol bound in `env`, recorded for the model.
    fn bind(&mut self, env: EId, name: &str, sym: Sym<'a>) -> SId {
        let kind = sym.kind;
        let s = self.syms.new_sym(sym);
        self.syms.put(env, name.to_string(), s);
        self.model.sym(s, kind.as_str());
        s
    }
    /// CP-6: a computation the walk enters.
    fn comp<F: FnOnce(&mut Self)>(&mut self, kind: &'static str, env: EId, name: Option<String>, at: Option<String>, f: F) {
        let region = self.regions[self.reg(env)].id;
        let saved = self.model.within(kind, region, self.line, name, at);
        f(self);
        self.model.leave(saved);
    }
    fn read(&mut self, s: SId, ctx: Ctx, pre: bool, field: Option<&str>) {
        let kind = self.syms[s].kind.as_str();
        self.model.read(s, kind, ctx.imperative, pre, field);
    }
    pub fn build_model(&self, file: &str) -> serde_json::Value {
        self.model.build(file, |i| {
            let s = &self.syms[i];
            ModelSymbol {
                name: s.name.clone(),
                kind: s.kind.as_str(),
                region: self.regions[s.region].id,
                line: s.line,
                question: if s.kind == SymKind::Source { Some(s.question) } else { None },
                io: s.io,
                from: s.imported.clone(),
            }
        })
    }

    /// CP-9b counts the open inferences in one pass. Only when the
    /// expanded depth can exceed that bound do we need to reproduce
    /// the reference's exact pass order and memoization boundaries.
    pub(crate) fn checked<T>(&mut self, p: &'a Program, finish: impl Fn(&mut Self) -> T) -> T {
        loop {
            self.run_inner(p);
            if !self.recheck() {
                let out = finish(self);
                if !self.recheck() { return out; }
            }
            #[cfg(test)]
            tests::RECHECKS.set(tests::RECHECKS.get() + 1);
            self.reset(true);
        }
    }
    fn recheck(&self) -> bool {
        !self.sharing.replaying() && self.depth.reaches_limit()
    }
    fn reset(&mut self, per_pass: bool) {
        let capture = self.sites.is_some();
        *self = Self::new(self.opts.clone());
        if per_pass { self.sharing = Sharing::replay(); }
        if capture { self.capture_sites(); }
    }
    pub fn run(&mut self, p: &'a Program) { self.checked(p, |_| ()); }
    fn run_inner(&mut self, p: &'a Program) {
        self.check_program(p, None);
        // A setup can itself be returned by a helper. Each retry removes
        // at least one candidate. Ordinary calculations need one walk.
        while !self.is_cut() && self.calls.calculation_count() > 0 {
            let kept = self.checked_calculations();
            if kept.len() == self.calls.calculation_count() || self.recheck() { break; }
            self.reset(self.sharing.replaying());
            self.check_program(p, Some(kept));
        }
    }
    fn check_program(&mut self, p: &'a Program, known: Option<HashSet<*const Expr>>) {
        let mut given = HashMap::new();
        let first = known.is_none();
        let mut calculations = known.unwrap_or_default();
        let (mut used, mut owners) = ((HashSet::new(), HashSet::new()), HashSet::new());
        p.visit(&mut |n| {
            runs::mentions(n, &mut used, &mut owners);
            if let (true, Node::D(d)) = (first, n) {
                if let Some(tail) = blocks::calculation(d) { calculations.insert(tail); }
            }
            arg_calls(n, &mut given)
        });
        self.runs.mention(used);
        self.calls.classify(calculations);
        self.closures = Closures::new(given);
        self.drops = Drops::new(uses_of(&p.decls, &p.view));
        let r = self.region(None, "program", false, None);
        let root = self.syms.env(None, r);
        if p.legacy_view == Some(true) {
            self.line = p.view.first().and_then(|m| m.line).unwrap_or(1) as i64;
            self.err("TOP_LEVEL_MARKUP", "MO-1c", "markup at a module's top level: a module is declarations; the app's view is a component — `export default component App() { … }`".into());
        }
        self.cut_imports(p);
        // C-3, O-4b (2026-12-18, follow-ups 3): the names its declared types may use, read from the start
        self.held.read_types(shapes::TypeScope::module(&p.decls, &self.opts));
        self.block(&p.decls, &p.view, root, Ctx::reactive());
        // CP-9b: a reading cut at the limit claims nothing: the passes after it are not run
        if self.depth.cut_at().is_none() { self.after_walk(p, root); }
        self.refuse_deep();
    }
    /// CP-9b (2026-12-18): a module refused at the limit exports nothing that can be trusted (its facts stop at the cut), so
    /// an import of it — a re-export too, not a type import — is refused where it is written, and this module is cut in
    /// turn: the editor, which reads each module apart, says so in the importer, not only in the module refused.
    fn cut_imports(&mut self, p: &Program) {
        for d in &p.decls {
            let Decl::Import { resolved: Some(dep), type_only: false, from, line, .. } = d else { continue };
            if !self.opts.sigs.get(dep).is_some_and(|s| s.cut) { continue; }
            self.depth.import_cut();
            self.line = *line as i64;
            self.err("ANALYSIS_TOO_DEEP", "CP-9b", format!("{from} was refused at the analysis limit (ANALYSIS_TOO_DEEP there), so what it exports is not known and what this module does with it is not checked — fix {from} first"));
        }
    }
    /// CP-9b: whether this module's signature claims nothing — cut here, or through an import (`cut_imports`)
    pub(crate) fn is_cut(&self) -> bool {
        self.depth.claims_nothing()
    }
    /// CP-9b: an inference cut at the limit is not a reading of the program: the program is refused, once — after `run`,
    /// and again after the passes that follow it (the signature, the peeks), which may be the first to reach the limit.
    pub(crate) fn refuse_deep(&mut self) {
        let Some(e) = self.depth.cut_at() else { return };
        if !self.depth.say() { return; }
        // SAFETY: an expression of the program this checker borrows
        let e = unsafe { &*e };
        self.line = self.walk.node(e).map_or(1, |&(_, _, l)| l);
        self.report.cut();
        if self.depth.held() {
            self.err_site(e.span, "ANALYSIS_TOO_DEEP", "CP-9b", "cyclic source writes keep growing the callbacks this source may hold — separate the callbacks from the cyclic data".into());
            return;
        }
        if self.depth.calls() {
            self.err_site(e.span, "ANALYSIS_TOO_DEEP", "CP-9b", "this expression expands into too many nested callback calls for the checker to follow — split the computation or call a concrete function directly".into());
            return;
        }
        self.err_site(e.span, "ANALYSIS_TOO_DEEP", "CP-9b", format!("what this reads goes through more than {INFER_LIMIT} values, one inside another (calls, names and closures counted together), more than the checker follows — move part of the chain (names or functions, each reading the next) into a module of its own, which is read once, through its exports"));
    }
    fn publish_call_read(&mut self, id: SId, pending: bool, fails: List<String>) {
        if !pending && fails.is_empty() { return; }
        self.syms.edit(id).call_read = Some(Box::new(Value { pending, fails, ..Value::default() }));
        self.sharing.changed();
    }

    /// What `run` checks once the walk has bound every name, pass by pass.
    fn after_walk(&mut self, p: &'a Program, root: EId) {
        self.server_imports(p, root);
        // C-3, O-4b (2026-12-18): every write is known now: what each source may hold
        self.collect_held(p, root);
        // RG-6d: read the rows of a live record at each field, not at
        // instantiation. Preserve any prop requirements on the call.
        for id in 0..self.syms.len() {
            let Some((tail, env)) = self.syms[id].fn_tail else { continue };
            if !self.syms[id].instantiating { continue; }
            let Some(fields) = tail.factory_fields() else { continue };
            let mut rows = IndexSet::new();
            let mut failures = Fails::default();
            let mut value = Value { owned: true, ..Value::default() };
            for (key, expr) in fields {
                let mut reads = self.rows_of(expr, env);
                let pending = reads.shift_remove("pending");
                rows.extend(reads);
                let fails = self.fails_of(expr, env, When::Shown, &HashMap::new());
                failures.props.extend(fails.props);
                value.add(key.to_string(), Value { pending, fails: fails.cls.into_iter().collect(), ..Value::default() });
            }
            let sym = &mut self.syms.edit(id);
            sym.value = Some(Box::new(value));
            sym.rows = Some(RowsT::Fixed(rows));
            sym.fails_t = Some(FailsT::Expr { e: tail, env, cache: Some(failures), kept: None, busy: false, also: None });
        }
        // RG-6d: a snapshot of a live instance retains the owner's restrictions.
        for (sym, init, env) in self.confined.take_seeds() {
            let value = self.value(init, env);
            if value.has_owned() { self.syms.edit(sym).value = Some(Box::new(value)); }
        }
        self.renders_sinks(); // MO-11l: every call's arguments are known now
        // MO-11o: a prop taken (by syntax) for one its component gives on to a prop that renders it, which the walk did not find
        let (forwards, carried) = self.views.unconfirmed();
        for (_, field, name, line) in forwards {
            self.line = line as i64;
            self.err("RENDERS_ESCAPES", "MO-11o", format!("component {name} was read as rendering what its prop {field} carries (`props.{field}` given to a prop that renders it), but where it does is not one the checker can see: give it on as `props.{field}`, at the top of the component's own view"));
        }
        // MO-11o: a component a value carries is checked where a prop renders it; one nothing renders is not checked anywhere
        for (_, name, line, by) in carried {
            self.line = line;
            self.err("COMPONENT_AS_VALUE", "RG-4a", format!("component {} is carried by {}(…), but nothing renders it: pass what carries it to a JS component's prop declared `renders` (MO-11o)", name, by));
        }
        // A provisional cycle can already have committed us to a fresh
        // check. No facts from this pass survive that restart.
        if self.recheck() { return; }
        self.frame_fixpoint();
        if self.recheck() { return; }
        self.sharing.boundary(false);
        self.bind_keys();
        self.sharing.later(true);
        self.later.push(Later::Content { ms: &p.view, env: root, anc: vec![] });
        let mut i = 0;
        while i < self.later.len() {
            let job = std::mem::replace(&mut self.later[i], Later::Content { ms: &[], env: root, anc: vec![] });
            if self.sharing.replaying() {
                let callee = matches!(job, Later::Callee { .. } | Later::Mutation { .. } | Later::Handler { .. });
                if callee != self.sharing.frozen() { self.sharing.freeze(callee); }
            }
            self.run_later(job);
            i += 1;
        }
        self.sharing.freeze(false);
        self.sharing.later(false);
        if self.depth.cut_at().is_some() { return; }
        self.lost_updates();
        self.isolated(|c| c.check_snapshots());
        if self.depth.cut_at().is_some() { return; }
        // AC-1h distinguishes starting work from reading an already pending
        // equation. Only publish read rows after that pass.
        // Publishing an empty row changes no input to inference. Reuse
        // answers until a callable actually gains a failure or wait.
        for id in 0..self.syms.len() {
            if self.syms[id].fn_tail.is_some() {
                let pending = self.sym_rows(id).contains("pending");
                let fails: List<_> = self.sym_fails(id).cls.into_iter().collect();
                self.publish_call_read(id, pending, fails);
            }
        }
        self.resolve_fn_contexts();
        self.resolve_calls();
        self.sharing.boundary(true);
        self.resolve_drops();
        self.sharing.boundary(false);
        self.retained();
        self.handed();
        self.resolve_tree();
        self.loading_on_outside();
        self.snapshot_guards();
        self.sharing.boundary(true);
        self.releases_dropped();
        self.sharing.boundary(false);
        self.guess_while_loading();
        self.idle_refreshes();
        self.refreshed_loaders();
        self.kept_peek_check();
        self.controlled_check();
    }
    fn run_later(&mut self, job: Later<'a>) {
        let shared = if matches!(job, Later::FactoryRead { .. }) { self.factory_inf.take() } else { self.factory_inf = None; None };
        match job {
            Later::FactoryRead { e, env, line } => {
                let mut inf = shared.filter(|(scope, _)| *scope == env).map(|(_, inf)| inf).unwrap_or_default();
                let cycles = inf.cycles;
                let v = self.infer_value(e, env, &mut inf, &[]);
                if inf.cycles == cycles { self.factory_inf = Some((env, inf)); }
                if v.owned {
                    if let Some((field, _)) = v.members().find(|(_, read)| read.pending || !read.fails.is_empty()) {
                        self.line = line;
                        let name = show(e);
                        self.err("RESULT_AS_VALUE", "RG-6d", format!("{name} has a field that can hold or fail: read {name}.{field} under its boundary and pass the field instead"));
                    }
                }
            }
            Later::Handler { e, env, attr, line } => { self.line = line; self.handler_called(e, env, attr); }
            Later::Callee { e, env, ctx, line } => { self.line = line; self.check_callee(e, env, ctx); }
            Later::Mutation { e, env, imperative, line } => { self.line = line; self.mutation_check(e, env, imperative); }
            Later::Content { ms, env, anc } => self.content_check(ms, env, &anc),
            Later::Escape { target, e, tsym, env, line } => {
                self.line = line;
                self.escape(target, e, tsym, env);
            }
            Later::Provide { name, e, env, line, contract } => {
                let rows = self.rows_of(e, env);
                let f = self.fails_of(e, env, When::Shown, &HashMap::new());
                self.line = line;
                for r in rows {
                    if !contract.0.contains(&r) {
                        self.err("ROW_NARROWER_THAN_INFERRED", "RG-7e", format!("context {} is declared without `{}`, but this provision is {}", name, r, r));
                    }
                }
                for x in f.cls {
                    if !contract.1.contains("Error") && !contract.1.contains(&x) {
                        self.err("ROW_NARROWER_THAN_INFERRED", "RG-7e", format!("context {} is declared without fails({}), but this provision can fail with {}", name, x, x));
                    }
                }
            }
            Later::RowFails { name, env, fw, written, line } => {
                let Some(s) = self.syms.here(env, &name) else { return };
                if self.syms[s].fails_t.is_none() {
                    return;
                }
                let f = self.sym_fails(s);
                let allowed: IndexSet<_> = fw.iter().flat_map(|w| w[6..w.len() - 1].split('|'))
                    .map(js_trim).filter(|x| !x.is_empty()).map(|n| self.syms.error_key(n, env)).collect();
                for c in f.cls {
                    if !allowed.contains("Error") && !allowed.contains(&c) {
                        self.line = line;
                        self.err("ROW_NARROWER_THAN_INFERRED", "CN-4a", format!("{} is declared `{}` but its value also fails with {}", name, written, c));
                    }
                }
            }
        }
    }

    /// MO-1f: a local name an import binds is bound once in its module — by one import binding (a value or a
    /// type-only import, whichever module it comes from) and by no declaration of the same block (a value, a
    /// context, an error class or a type). JavaScript has one binding per name in a module scope: a second one is a
    /// SyntaxError at load (or, for types, two meanings the TypeScript projection refuses). Re-exports bind nothing.
    fn import_names_once(&mut self, decls: &'a [Decl]) {
        let mut bound: HashMap<&str, usize> = HashMap::new();
        for d in decls {
            if let Decl::Import { names, reexport: false, line, .. } = d {
                for n in names {
                    if let Some(&first) = bound.get(n.alias.as_str()) {
                        self.line = *line as i64;
                        self.err("DUPLICATE_DECLARATION", "MO-1f", format!("{} is imported twice (line {} and here): a name binds one thing in a module — rename one (`import {{ {} as … }}`)", n.alias, first, n.name));
                    } else {
                        bound.insert(&n.alias, *line);
                    }
                }
            }
        }
        for d in decls {
            if matches!(d, Decl::Provide { .. }) {
                continue;
            }
            if let Some(&first) = d.name().and_then(|n| bound.get(n)) {
                let name = d.name().unwrap();
                self.line = d.line() as i64;
                self.err("DUPLICATE_DECLARATION", "MO-1f", format!("{} is imported (line {}) and declared here: a name binds one thing in a module — rename the declaration or the import (`import {{ … as … }}`)", name, first));
            }
        }
    }
}
impl<'a> Names<'a> {
    /// MO-8l: the generated draft an equation's value is a call of (`x = drafted(…)`), whose words are undecided
    fn drafted_value(&self, s: SId) -> Option<String> {
        if self[s].kind != SymKind::Eq { return None; }
        let (e, env) = self[s].val?;
        let ExprKind::Call { f, .. } = &e.k else { return None };
        let ExprKind::Id(n) = &f.k else { return None };
        self.lookup(env, n).and_then(|t| self[t].generated.clone())
    }
}

/// the declared rows of every held field a path can name: a dynamic segment matches any field there
fn held_match(held: &[(String, bool, Vec<String>)], path: &[Option<String>]) -> Option<(bool, Vec<String>)> {
    if path.iter().all(|s| s.is_some()) {
        let p = path.iter().map(|s| s.as_deref().unwrap()).collect::<Vec<_>>().join(".");
        return held.iter().find(|h| h.0 == p).map(|h| (h.1, h.2.clone()));
    }
    let mut out: Option<(bool, Vec<String>)> = None;
    for h in held {
        let segs: Vec<&str> = h.0.split('.').collect();
        if segs.len() != path.len() || !segs.iter().zip(path).all(|(a, b)| b.as_deref().is_none_or(|b| b == *a)) {
            continue;
        }
        let o = out.get_or_insert_with(|| (false, vec![]));
        o.0 |= h.1;
        for c in &h.2 {
            if !o.1.contains(c) {
                o.1.push(c.clone());
            }
        }
    }
    out
}

// ---- MO-10k: a declared result's type, read as the closed set of what its value answers ----
fn moved_failures(current: &mut Value, answer: &Value) -> bool {
    let mut changed = false;
    if answer.effect == Some(Effect::Action) {
        for key in &answer.rejects {
            if !current.rejects.contains(key) {
                current.rejects.push(key.clone());
                current.effect = Some(Effect::Action);
                current.awaits |= answer.awaits;
                changed = true;
            }
        }
    }
    for (key, child) in &answer.fields {
        if let Some((_, old)) = current.fields.iter_mut().find(|(k, _)| k == key) {
            changed |= moved_failures(old, child);
        }
    }
    changed
}

/// R-f-6 (2026-12-14): a write's value joined into an exported source's summary at the path written (`*` every field).
fn join_written(v: &mut Value, path: &[String], w: Value) {
    let Some((k, rest)) = path.split_first() else { v.join_with(w, true); return };
    if k == "*" {
        for (_, f) in v.fields.iter_mut() { join_written(f, rest, w.clone()); }
        return;
    }
    match v.fields.iter_mut().find(|(n, _)| n == k) {
        Some((_, f)) => join_written(f, rest, w),
        None => { let mut f = Value::default(); join_written(&mut f, rest, w); v.fields.push((k.clone(), f)); }
    }
}

/// MO-8l: where a generated draft's decision is written: a package's in the project's `rx-types/`, the app's own JS's in
/// the declaration beside it, once its `//@ generated` line is removed
/// MO-8l: the decision a draft's io leaves open
const DRAFT_IO_Q: &str = "Call commands in a handler or action. Declare repeatable reads as `pure fn`, setup as `instantiates` and callbacks called later as `handler`";
/// MO-8l: the decision a draft leaves open for a callback it is given, and for a component's function prop
const DRAFT_HANDLER_Q: &str = "is it called later, outside any computation? mark its parameter `handler (…) => …`";
const DRAFT_PROP_Q: &str = "is the prop called later, outside any computation? mark it `handler (…) => …`";
/// MO-8l: what a refusal resting on a draft's undecided default adds to its message
#[cfg(test)]
mod tests;
