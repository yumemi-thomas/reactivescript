//! 06 AC-1b…AC-1e (`ref/src/infer.ts`): what the compiler reads off an imperative body. Which arrows are actions without
//! the keyword (AC-1b), and the checks every imperative run gets: a plain write an inferred action holds across an
//! `await` (HELD_WRITE, AC-1c), a read of a source the same change already wrote (STALE_OWN_READ, AC-1d), and a write
//! after an `await` computed from the same source as read before it (STALE_WRITE_BACK, AC-1e). Solid sees none of them:
//! a TypeScript body's promises and reads are not visible to it, which is why it asks for `action(function* …)` and lets
//! a stale read or a lost update through.

use crate::visit::{children, free_names, Node};
use crate::ast::{Expr, ExprKind, PathSeg, Span, Stmt, StmtKind};
pub use crate::locals::{lit_key, root_id, stmt_await};
use crate::taken::{add, covers, gives_item, keeps_items, runs, Env, Known, Path, Read, Take, Taker};
use indexmap::{IndexMap, IndexSet};
use std::collections::{HashMap, HashSet};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Trigger {
    Optimistic,
    Affects,
    WriteAwait,
}
pub fn trigger_text(t: Trigger) -> &'static str {
    match t {
        Trigger::WriteAwait => "it writes and awaits",
        Trigger::Optimistic => "it has `guess`",
        Trigger::Affects => "it has `affects`",
    }
}

/// Whether the first thing a body does that can fail is to wait: no `throw` and no call comes before its first `await`, in
/// the awaited call's arguments neither (an async function rejects, it does not throw).
fn waits_first(ss: &[Stmt]) -> bool {
    fn fails(e: &Expr) -> bool {
        match &e.k {
            ExprKind::Throw(_) => true,
            ExprKind::Fn { .. } => false,
            ExprKind::Call { f, .. } if !matches!(&f.k, ExprKind::Id(n) if n == "onFlush" || n == "onSettled") => true,
            _ => children(Node::E(e), false).into_iter().any(|n| matches!(n, Node::E(x) if fails(x))),
        }
    }
    for s in ss {
        let (StmtKind::Let { e, .. } | StmtKind::Expr(e) | StmtKind::Write { e, .. } | StmtKind::Optimistic { e, .. }) = &s.k else { return false };
        if stmt_await(s) {
            let q = if let ExprKind::Catch { e, .. } = &e.k { e } else { e };
            let ExprKind::Await { e: q, .. } = &q.k else { return false };
            return !match &q.k { ExprKind::Call { f, args, .. } => fails(f) || args.iter().any(fails), _ => fails(q) };
        }
        if fails(e) { return false; }
    }
    false
}
type Closures<'a> = IndexMap<String, &'a Expr>;
fn fn_parts(e: &Expr) -> (&[String], &[Stmt]) {
    match &e.k {
        ExprKind::Fn { params, stmts: Some(ss), .. } => (params, ss),
        _ => unreachable!(),
    }
}
/// The local closures a body's own statements call by name: `let f = () => { … }`, statement-bodied, not an action of its own.
fn closure_of(s: &Stmt) -> Option<&Expr> {
    match &s.k {
        StmtKind::Let { e, .. } => match &e.k {
            ExprKind::Fn { stmts: Some(ss), .. } if inferred_action(ss).is_none() => Some(e),
            _ => None,
        },
        _ => None,
    }
}
fn called_closure<'a>(e: &Expr, cl: &Closures<'a>) -> Option<&'a Expr> {
    match &e.k {
        ExprKind::Call { f, .. } => match &f.k {
            ExprKind::Id(n) => cl.get(n).copied(),
            _ => None,
        },
        _ => None,
    }
}

/// AC-1b: why an arrow's body is an action — it guesses, declares `affects`, or both writes a source and awaits — or None for
/// a plain run. Its own statements only: not the bodies of closures in it (each is inferred on its own), not an inline
/// `action { … }` (its own run), but through the local closures it calls (a call runs the closure's writes in this run).
pub fn inferred_action(stmts: &[Stmt]) -> Option<Trigger> {
    struct S<'a> {
        guess: Option<Trigger>,
        write: bool,
        wait: bool,
        seen: HashSet<*const Expr>,
        _p: std::marker::PhantomData<&'a ()>,
    }
    fn go<'a>(ss: &'a [Stmt], cl: &Closures<'a>, st: &mut S<'a>) {
        let mut local = cl.clone();
        for s in ss {
            if let Some(c) = closure_of(s) {
                if let StmtKind::Let { name, .. } = &s.k {
                    local.insert(name.clone(), c);
                }
            } else if let StmtKind::Let { name, .. } = &s.k {
                local.shift_remove(name);
            }
            let called = match &s.k {
                StmtKind::Expr(e) | StmtKind::Let { e, .. } => called_closure(e, &local),
                _ => None,
            };
            if let Some(c) = called {
                if st.seen.insert(c as *const Expr) {
                    go(fn_parts(c).1, &local, st);
                }
            }
            match &s.k {
                StmtKind::Optimistic { .. } => {
                    if st.guess.is_none() {
                        st.guess = Some(Trigger::Optimistic);
                    }
                }
                StmtKind::Affects(_) => {
                    if st.guess.is_none() {
                        st.guess = Some(Trigger::Affects);
                    }
                }
                StmtKind::Write { .. } => st.write = true,
                StmtKind::Let { .. } | StmtKind::Expr(_) => {
                    if stmt_await(s) {
                        st.wait = true;
                    }
                }
                StmtKind::Action(_) => {}
                _ => s.blocks().into_iter().for_each(|b| go(b, &local, st)),
            }
        }
    }
    let mut st = S { guess: None, write: false, wait: false, seen: HashSet::new(), _p: std::marker::PhantomData };
    go(stmts, &IndexMap::new(), &mut st);
    st.guess.or(if st.write && st.wait { Some(Trigger::WriteAwait) } else { None })
}

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum Code {
    HeldWrite,
    StaleOwnRead,
    StaleWriteBack,
    StaleCapture,
    /// CP-9b: loops nested past what is followed (`WALKS`, `FACTS`, `TURNS`)
    TooDeep,
}
pub struct Finding {
    pub code: Code,
    pub name: String,
    /// AC-1g: the local or parameter the write takes
    pub via: Option<String>,
}

/// AC-1h: one plain write of a run (`RunWrite` in `ref/src/infer.ts`): the source's key, the path written, and the statement.
#[derive(Clone, Debug)]
pub struct RunWrite {
    pub name: String,
    pub path: Vec<String>,
    pub line: u32,
    pub span: Span,
    pub stmt: *const Stmt,
    /// what is written, and how many `await`s came before it
    pub value: *const Expr,
    pub epoch: u32,
    /// for each step of `path`, the run's parameters its key is computed from, and whether it is one of them as it is
    pub keys: Vec<(Vec<usize>, bool)>,
}
/// AC-1h: a call a run's own statements make (`RunCall` in `ref/src/infer.ts`): the callee, the arguments, the sources each
/// argument reads as this change reads them, and the run's parameters each names.
#[derive(Clone, Debug)]
pub struct RunCall {
    pub f: *const Expr,
    pub args: Vec<*const Expr>,
    pub reads: Vec<Vec<(String, Path)>>,
    pub params: Vec<Vec<usize>>,
    pub epoch: u32,
    pub line: u32,
    pub span: Span,
    /// Identity only. A statement, or the body of an expression handler.
    pub site: *const (),
    /// AC-1d: the writes reaching a named call on this path, including guesses.
    pub before: IndexMap<String, IndexSet<Path>>,
    pub prior: Vec<usize>,
    /// what each argument was computed from (`Uses`), and whether the statement awaits what the call answers
    pub from: Vec<Uses>,
    pub awaited: bool,
    /// the call is its whole statement: what it answers is dropped
    pub alone: bool,
    /// the arms of the run's `if`s it stands in, the outermost first
    pub arms: Vec<usize>,
    /// the arguments that name the item of a loop it stands in, or a local computed from it: another value on each turn
    pub turns: Vec<usize>,
}
/// AC-1h (2026-12-16): the plain reads a value was computed from, through locals, `peek` and the closures called for it:
/// a name ("()" before one that is called), the path read, and how many `await`s came before. `latest x` is none.
pub type Uses = Vec<(String, Vec<String>, u32)>;
/// AC-1e (2026-12-21): a write after an `await` that takes what another name held before it: each such name and the path read
/// of it, and where in the source its value is put. The module knows whether that name is an equation or a `fn` over the source.
#[derive(Clone, Debug)]
pub struct RunBehind {
    pub name: String,
    pub line: u32,
    pub span: Span,
    pub stmt: *const Stmt,
    pub reads: IndexSet<(String, Path, Path)>,
}
/// AC-1h: a plain write whose value names the run's parameter `ix` (`RunPass`).
#[derive(Clone, Debug)]
pub struct RunPass {
    pub ix: usize,
    pub name: String,
    pub path: Vec<String>,
    pub line: u32,
}
/// 2026-12-16: a plain write (with what its value was computed from) or a call (its index in `calls`), in the order the run
/// meets them (`RunEvent`). `held`: an `await` of this action follows it, so the action's change still holds it there. `later`:
/// of a call or an inline action, one other than its own; `epoch`: how many `await`s came before it.
#[derive(Clone, Debug)]
pub struct RunEvent {
    pub w: Option<RunWrite>,
    pub from: Uses,
    pub c: Option<usize>,
    /// an inline `action { … }` that awaits: neither a write nor a call
    pub inline: bool,
    pub held: bool,
    pub later: bool,
    pub epoch: u32,
    /// an inline action's
    pub line: u32,
    node: usize,
}
impl RunEvent {
    /// Where the statements of an inline action are: its run has the same.
    pub fn inline_body(&self) -> Option<*const Stmt> {
        if !self.inline { return None; }
        // SAFETY: an inline action's node is its statement, of the program being checked
        match &unsafe { &*(self.node as *const Stmt) }.k { StmtKind::Action(body) => Some(body.as_ptr()), _ => None }
    }
}
/// AC-1h: what a run tells the module-wide lost-update check (`RunFacts` in `ref/src/infer.ts`). `awaits`: it suspends;
/// `inline`: it launches an inline action that suspends; `calls`: the calls its own statements make; `writes`: its plain
/// writes; `held`: in an action, the plain writes a later `await` holds (AC-1); `rmw`: plain writes whose value reads the
/// written source as this change reads it (not across an `await`, which is AC-1e); `kept`: what each write and each inline
/// action was computed from, with its statement; `passes`: plain writes whose value names a parameter of the run.
#[derive(Default, Debug)]
pub struct RunFacts {
    pub awaits: bool,
    /// the most `await`s a path passes (a call at a lower `epoch` comes before an `await` of the run)
    pub epochs: u32,
    pub inline: bool,
    /// AC-1d: external reads made by an action in this change (name, path, latest).
    /// The last: the read is of what a call calls, `rows.includes` of `rows.includes(x)`.
    pub reads: IndexSet<(String, Path, bool, bool)>,
    pub after_calls: Vec<AfterCall>,
    pub calls: Vec<RunCall>,
    pub writes: Vec<RunWrite>,
    pub held: Vec<RunWrite>,
    pub rmw: Vec<RunWrite>,
    pub kept: Vec<(*const Stmt, Uses)>,
    pub passes: Vec<RunPass>,
    pub behind: Vec<RunBehind>,
    pub events: Vec<RunEvent>,
    /// pairs of events (indices, in order) that one path runs with no `await` between them, so in one change: the two
    /// arms of an `if`, what follows a `return`, and a `try` body beside its `catch` are not together
    pub together: Vec<(usize, usize)>,
    paired: HashSet<(usize, usize)>,
    /// the calls that each turn of a loop makes again, with no `await` since its last turn: in one change with themselves. One
    /// in an `if` of the loop is none: it may run on one turn only
    pub repeated: IndexSet<usize>,
    /// the pairs of `together` a later `await` of the same path holds
    pub waited: HashSet<(usize, usize)>,
    /// the guesses the run makes (AC-3), which show at once
    pub guessed: Vec<RunWrite>,
    /// an action by AC-1b
    pub inferred: bool,
}
/// Reading it calls nothing and throws nothing.
fn calm(e: &Expr) -> bool {
    match &e.k {
        ExprKind::Call { .. } | ExprKind::Throw(_) => false,
        ExprKind::Fn { .. } => true,
        _ => { let mut all = true; e.exprs(&mut |x| all &= calm(x)); all }
    }
}
/// AC-1d: a name read after a call or a write of this change.
#[derive(Debug)]
pub struct AfterCall {
    pub name: String,
    pub path: Path,
    pub latest: bool,
    pub called: bool,
    /// the statement
    pub site: *const (),
    pub line: u32,
    pub span: Span,
    pub prior: Vec<usize>,
    pub before: IndexMap<String, IndexSet<Path>>,
}
/// A list written with at most one item, or a copy made of one: what goes through it has one turn.
fn one_item(e: &Expr) -> bool {
    match &e.k {
        ExprKind::Arr(items) => items.len() < 2 && items.iter().all(|i| if let ExprKind::Spread(x) = &i.k { one_item(x) } else { true }),
        ExprKind::Call { f, .. } => matches!(&f.k, ExprKind::Member { o, p, .. } if matches!(p.as_str(), "map" | "filter" | "slice" | "toSorted" | "toReversed") && one_item(o)),
        _ => false,
    }
}
fn add_w(ws: &mut Vec<RunWrite>, w: RunWrite) {
    if !ws.iter().any(|x| x.stmt == w.stmt) {
        ws.push(w);
    }
}
/// The first statement-level `await` among a body's own statements, in source order (`firstAwait`).
pub fn first_await(ss: &[Stmt]) -> Option<&Stmt> {
    for s in ss {
        if stmt_await(s) {
            return Some(s);
        }
        let inner: Vec<&[Stmt]> = match &s.k {
            StmtKind::Sif { t, f, .. } => vec![t, f],
            StmtKind::For { body, .. } => vec![body],
            StmtKind::Try { body, handler, fin, .. } => vec![body, handler.as_deref().unwrap_or(&[]), fin.as_deref().unwrap_or(&[])],
            _ => vec![],
        };
        for b in inner {
            if let Some(w) = first_await(b) {
                return Some(w);
            }
        }
    }
    None
}
pub fn overlaps_path(a: &[String], b: &[String]) -> bool {
    a.iter().zip(b.iter()).all(|(x, y)| x == y || x == "*" || y == "*")
}

/// AC-1g: a parameter type that names a plain value (an id, a title, a position), not a row: `number`, `string`,
/// `boolean`, literals, `null` (`scalarType` in `ref/src/infer.ts`).
pub fn scalar_type(t: &str) -> bool {
    t.split('|').all(|m| {
        let m = m.trim();
        let quoted = m.len() >= 2 && ((m.starts_with('"') && m.ends_with('"') && !m[1..m.len() - 1].contains('"')) || (m.starts_with('\'') && m.ends_with('\'') && !m[1..m.len() - 1].contains('\'')));
        let num = {
            let d = m.strip_prefix('-').unwrap_or(m);
            let mut parts = d.splitn(2, '.');
            let a = parts.next().unwrap_or("");
            let b = parts.next();
            !a.is_empty() && a.chars().all(|c| c.is_ascii_digit()) && b.map_or(true, |b| !b.is_empty() && b.chars().all(|c| c.is_ascii_digit()))
        };
        matches!(m, "number" | "string" | "boolean" | "null" | "undefined") || quoted || num
    })
}
/// AC-1g's inputs: a declared action's parameter types, and which names are sources with a question (answers).
#[derive(Default)]
pub struct RunOpts<'o> {
    pub ptypes: Vec<Option<String>>,
    pub source: Option<&'o dyn Fn(&str) -> bool>,
    /// an action that cannot fail
    pub sure: Option<&'o dyn Fn(&str) -> bool>,
    pub answered: Option<&'o dyn Fn(&str) -> bool>,
    /// names of sources and equations in scope
    pub stateful: Option<&'o dyn Fn(&str) -> bool>,
    /// `WALKS` and `FACTS`; a test sets less
    pub most: Option<(usize, usize)>,
}

/// what a value was computed from: a source's key, the path read, and the `await`s passed (`Uses`)
type Dep = (String, Path, u32);
#[derive(Clone, Default)]
struct State {
    written: IndexMap<String, IndexSet<Path>>,
    held: IndexSet<String>,
    dead: bool,
    /// AC-1e: the source reads each local's value was computed from
    taint: IndexMap<String, Vec<Read>>,
    /// AC-1e: the `await`s passed so far on this path (the most of any path into a merge)
    epoch: u32,
    /// AC-1h: plain writes since the last `await`
    pend: Vec<RunWrite>,
    /// AC-1h: what each local was computed from, and what calling each local closure reads (`Uses`)
    from: IndexMap<String, Uses>,
    calls: IndexMap<String, Uses>,
    /// the events since the last `await`
    seen: Vec<usize>,
    /// the calls whose own `await` this path has passed
    past: Vec<usize>,
    prior: Vec<usize>, // AC-1d: calls on a reaching path, retained across an action await
}
/// What a name held where another took it over (a loop item, a `let` of a block, a `catch`'s failure): it stands again after.
#[derive(Clone)]
struct Hidden { name: String, taint: Vec<Read>, from: Uses, calls: Option<Uses> }
impl State {
    fn hide(&mut self, n: &str) -> Hidden {
        Hidden { name: n.into(), taint: self.taint.shift_remove(n).unwrap_or_default(), from: self.from.shift_remove(n).unwrap_or_default(), calls: self.calls.shift_remove(n) }
    }
    fn show(&mut self, h: Hidden) {
        self.taint.insert(h.name.clone(), h.taint);
        self.from.insert(h.name.clone(), h.from);
        self.calls.shift_remove(&h.name);
        if let Some(c) = h.calls { self.calls.insert(h.name, c); }
    }
    /// What `b` says of the locals, where this state goes on. What `b` read before an `await` stays older than now.
    fn take_locals(&mut self, b: &State) {
        self.epoch = self.epoch.max(b.epoch);
        self.taint = b.taint.iter().map(|(k, v)| (k.clone(), v.iter().map(|r| at_epoch(r, b.epoch, self.epoch)).collect())).collect();
        self.from = b.from.clone();
        self.calls = b.calls.clone();
    }
    /// Whether the locals hold all that they do in `b`, an old read apart from one of now.
    fn holds(&self, b: &State) -> bool {
        let aged = |r: &Read, now: u32| Read { epoch: u32::from(r.epoch == now && !r.param()), ..r.clone() };
        b.taint.iter().all(|(n, rs)| {
            let had: Vec<Read> = self.taint.get(n).into_iter().flatten().map(|r| aged(r, self.epoch)).collect();
            rs.iter().map(|r| aged(r, b.epoch)).all(|r| had.iter().any(|h| covers(h, &r)))
        })
    }
    /// A read that comes round again in a loop, one more `await` old each turn, is the one it was, and so is one met on several ways
    /// out of a block. Only whether it is older than now is asked of a taint, so every old one stands at 0 here: that is no moment
    /// it was made at (`moments`).
    fn age(&mut self) {
        let now = self.epoch;
        for rs in self.taint.values_mut() {
            let mut out = Vec::with_capacity(rs.len());
            add(&mut out, std::mem::take(rs).into_iter().map(|r| if r.epoch < now { Read { epoch: 0, ..r } } else { r }));
            *rs = out;
        }
    }
    /// The `await`s passed where a read of a taint was made: `from` keeps them, a taint only that it is old (`age`). All that a local
    /// was computed from at that place, or as the read says where none was.
    fn moments(&self, r: &Read) -> Vec<u32> {
        if r.epoch >= self.epoch { return vec![r.epoch]; }
        let mut out: Vec<u32> = vec![];
        for (k, path, at) in self.from.values().flatten() {
            if *k == r.k && *at < self.epoch && overlaps(path, &r.path) && !out.contains(at) { out.push(*at); }
        }
        if out.is_empty() || out.contains(&r.epoch) { vec![r.epoch] } else { out }
    }
}
/// `age`, for what the module asks the exact `await` of too: of those that come round, the first is kept (what compares them
/// looks at a write's first turn).
fn come_round(mut s: State) -> State {
    let now = s.epoch;
    s.age();
    for ds in s.from.values_mut().chain(s.calls.values_mut()) {
        let mut out: Uses = Vec::with_capacity(ds.len());
        let old = |e: u32| e != now && e != CALLED;
        for d in std::mem::take(ds) { if !old(d.2) || !out.iter().any(|o| old(o.2) && o.0 == d.0 && o.1 == d.1) { out.push(d); } }
        *ds = out;
    }
    s
}
/// A read of now, on a path that passed `from` `await`s, is one of now where it joins a path that passed `to`.
fn at_epoch(r: &Read, from: u32, to: u32) -> Read { Read { epoch: if r.epoch == from && !r.param() { to } else { r.epoch }, ..r.clone() } }
fn merge(ss: &[&State]) -> State {
    let live: Vec<&&State> = ss.iter().filter(|s| !s.dead).collect();
    if live.is_empty() {
        let mut s = ss[0].clone();
        s.dead = true;
        return s;
    }
    let mut out = State { epoch: live.iter().map(|s| s.epoch).max().unwrap_or(0), ..State::default() };
    for s in live {
        for (to, ms) in [(&mut out.from, &s.from), (&mut out.calls, &s.calls)] {
            for (k, v) in ms { let t = to.entry(k.clone()).or_default(); for d in v { if !t.contains(d) { t.push(d.clone()); } } }
        }
        for x in &s.prior { if !out.prior.contains(x) { out.prior.push(*x); } }
        for x in &s.seen { if !out.seen.contains(x) { out.seen.push(*x); } }
        for x in &s.past { if !out.past.contains(x) { out.past.push(*x); } }
        for w in &s.pend {
            add_w(&mut out.pend, w.clone());
        }
        for (k, v) in &s.taint { add(out.taint.entry(k.clone()).or_default(), v.iter().map(|r| at_epoch(r, s.epoch, out.epoch))); }
        for (k, v) in &s.written {
            // each place once: every `if` joins two states, and doubled what was written before it (2026-12-21)
            out.written.entry(k.clone()).or_default().extend(v.iter().cloned());
        }
        for h in &s.held {
            out.held.insert(h.clone());
        }
    }
    out
}
fn alive(s: &State) -> State {
    let mut c = s.clone();
    c.dead = false;
    c
}
fn overlaps(a: &Path, b: &Path) -> bool {
    a.iter().zip(b.iter()).all(|(x, y)| x == y || x == "*" || y == "*")
}
fn key(name: &str, ctx: bool) -> String {
    if ctx { format!("use {}", name) } else { name.to_string() }
}
/// The states a block may be left from other than at its end: where it can fail, or where it returns.
struct Ways {
    /// how many names were hidden where it starts
    hidden: usize,
    st: Option<State>,
    /// `Walker.version` when a state was last added
    at: u64,
}
/// How often a loop's body is walked at most. Each turn past the second needs a local to hold something new: what another local
/// held (a body assigns 24 times at most, 07 §5a), or a place one key deeper (`taken::LONGEST`). Not a proof that 64 are enough: a
/// loop that still finds something then is refused, as past `WALKS`.
const TURNS: usize = 64;
/// How much a run may record of calls and writes it has recorded before (on another turn of a loop, or another call of a
/// closure): each is told apart by the moment it is made at, and the module compares them. Past it, as past `WALKS`.
const FACTS: usize = 50_000;
/// How many blocks one run walks at most, each turn of a loop apart: a loop in a loop is walked again on each turn of the outer
/// one, so the work grows about three times with each level. Past it nothing is known, and the module is refused (CP-9b).
pub const WALKS: usize = 20_000;

struct Walker<'o> {
    out: Vec<Finding>,
    said: HashSet<(Code, String)>,
    action: bool,
    inferred: bool,
    answered: Option<&'o dyn Fn(&str) -> bool>,
    stateful: Option<&'o dyn Fn(&str) -> bool>,
    source: Option<&'o dyn Fn(&str) -> bool>,
    sure: Option<&'o dyn Fn(&str) -> bool>,
    facts: RunFacts,
    bound: Vec<String>,
    /// the items of the loops being walked, and the locals computed from them
    items: Vec<String>,
    /// the run's parameters each local's value names (`named`)
    locals: HashMap<String, Vec<usize>>,
    cur: Option<(*const (), u32, Span)>,
    /// the expression that is the whole statement
    whole: Option<*const Expr>,
    /// the arms it is in, and how many there were where the loop it is in starts
    arms: Vec<usize>,
    turn: usize,
    awaiting: bool,
    /// AC-1d: the statement whose start is the last state a `catch` may go on from, and that state
    last: Option<(*const Stmt, Option<State>)>,
    /// AC-1e: the names taken over in the blocks around, the innermost last, and the local closures in scope
    hidden: Vec<Hidden>,
    fns: Vec<(String, Option<Known>)>,
    /// AC-1e: where the `try` around may fail (its `catch` or `finally` goes on from there), and where the body it is in returns
    fails: Option<Ways>,
    returns: Option<Ways>,
    /// changes with every change of what a local holds, and with every way taken
    version: u64,
    /// the blocks walked so far (`WALKS`)
    walks: usize,
    /// what was recorded, and how much of it again (`FACTS`)
    told: HashSet<(u8, usize)>,
    again: usize,
    /// `WALKS` and `FACTS`; a test sets less
    most: (usize, usize),
    first_call: std::collections::HashMap<usize, usize>,
}
impl<'o> Walker<'o> {
    fn report(&mut self, code: Code, name: String) {
        self.report_via(code, name, None);
    }
    fn report_via(&mut self, code: Code, name: String, via: Option<String>) {
        if self.said.insert((code, name.clone())) {
            self.out.push(Finding { code, name, via });
        }
    }
    fn deep(&self) -> bool { self.walks > self.most.0 || self.again > self.most.1 }
    /// Something is recorded of this node (`kind`: a call, a read after calls, a value kept), of this size.
    fn tell(&mut self, kind: u8, node: usize, size: usize) { if !self.told.insert((kind, node)) { self.again += size; } }
    /// The run meets a write or a call: it is in one change with everything since the last `await` on this path.
    fn meet(&mut self, node: usize, w: Option<RunWrite>, from: Uses, c: Option<usize>, line: u32, st: &mut State) {
        let f = &mut self.facts;
        let ix = match f.events.iter().position(|e| e.node == node) {
            // a loop's second turn
            Some(ix) => { for d in from { if !f.events[ix].from.contains(&d) { f.events[ix].from.push(d); self.again += 1; } } ix }
            None => { f.events.push(RunEvent { inline: w.is_none() && c.is_none(), w, from, c, held: false, later: false, epoch: st.epoch, line, node }); f.events.len() - 1 }
        };
        for &x in &st.seen {
            let (a, b) = (&f.events[x], &f.events[ix]);
            // two writes of constants say nothing together
            if x == ix || (a.w.is_some() && b.w.is_some() && a.from.is_empty() && b.from.is_empty()) { continue; }
            if f.paired.insert((x, ix)) { f.together.push((x, ix)); }
        }
        if !st.seen.contains(&ix) { st.seen.push(ix); }
        else if f.events[ix].c.is_some_and(|c| f.calls[c].arms == self.arms) && self.arms.len() <= self.turn { f.repeated.insert(ix); }
    }
    fn read<'a>(&mut self, e: &'a Expr, st: &mut State, sh: &IndexSet<String>, local: &Closures<'a>, depth: &[*const Expr]) {
        self.read_as(e, false, st, sh, local, depth);
    }
    fn read_as<'a>(&mut self, e: &'a Expr, called: bool, st: &mut State, sh: &IndexSet<String>, local: &Closures<'a>, depth: &[*const Expr]) {
        let (x, path) = rooted(e, &mut |i| self.read(i, st, sh, local, depth));
        // A latest probe skips held-read taint, but still misses this run's writes.
        let latest = matches!(x.k, ExprKind::Latest(_));
        let (x, path) = if let ExprKind::Latest(y) = &x.k {
            let (root, mut inner) = rooted(y, &mut |i| self.read(i, st, sh, local, depth));
            inner.extend(path);
            (root, inner)
        } else { (x, path) };
        let root = match &x.k {
            ExprKind::Id(n) if !sh.contains(n) => Some(key(n, false)),
            ExprKind::Use(n) => Some(key(n, true)),
            _ => None,
        };
        if let Some(k) = root {
            if st.written.get(&k).is_some_and(|ws| ws.iter().any(|w| overlaps(w, &path))) {
                self.report_via(Code::StaleOwnRead, k.clone(), latest.then(|| "latest".into()));
            }
            // what the module asks of a name read after a call or a write of this change: an equation keeps its value until the
            // change ends too
            if !st.prior.is_empty() || !st.written.is_empty() {
                self.tell(1, std::ptr::from_ref(e) as usize, 1 + st.prior.len());
                if let Some((site, line, span)) = self.cur { self.facts.after_calls.push(AfterCall { site, name: k.clone(), path: path.clone(), latest, called, line, span, prior: st.prior.clone(), before: st.written.clone() }); }
            }
            self.facts.reads.insert((k, path, latest, called));
            return;
        }
        if latest { return; }
        match &x.k {
            _ if later(x) => {}
            ExprKind::Call { f, args, .. } => {
                let c = called_closure(x, local);
                for a in args {
                    self.read(a, st, sh, local, depth);
                }
                if let Some(c) = c {
                    if !depth.contains(&(c as *const Expr)) {
                        let (params, body) = fn_parts(c);
                        let (mark, fns) = (self.hidden.len(), self.fns.len());
                        let given: Vec<Vec<Read>> = params.iter().enumerate().map(|(i, _)| {
                            let mut d = vec![];
                            if let Some(a) = args.get(i) { self.deps(a, st, sh, true, &mut d); }
                            d
                        }).collect();
                        let mut start = alive(st);
                        let mut inner = sh.clone();
                        for (p, d) in params.iter().zip(given) {
                            self.hide(p, &mut start, sh);
                            inner.insert(p.clone());
                            start.taint.insert(p.clone(), unique_reads(d));
                        }
                        let mut d = depth.to_vec();
                        d.push(c as *const Expr);
                        self.in_place(body, start, st, &inner, local, &d, (mark, fns));
                    }
                    return;
                }
                if let Some((site, line, span)) = self.cur {
                    let before = st.written.clone();
                    let reads: Vec<Vec<(String, Path)>> = args.iter().map(|a| {
                        let mut d = vec![];
                        self.deps(a, st, sh, false, &mut d);
                        d.into_iter().filter(|r| r.epoch == st.epoch && !r.param()).map(|r| (r.k, r.path)).collect()
                    }).collect();
                    let params = args.iter().map(|a| self.parameters(a, st, sh)).collect();
                    let from: Vec<Uses> = args.iter().map(|a| { let mut d = vec![]; uses_in(a, st, sh, &mut d); unique_deps(d) }).collect();
                    let size = 1 + st.prior.len() + before.values().map(IndexSet::len).sum::<usize>() + reads.iter().map(Vec::len).sum::<usize>() + from.iter().map(Vec::len).sum::<usize>();
                    self.tell(0, std::ptr::from_ref(x) as usize, size);
                    self.facts.calls.push(RunCall { f: &**f as *const Expr, args: args.iter().map(|a| a as *const Expr).collect(), reads, params, epoch: st.epoch, line, span, site, before, prior: st.prior.clone(), from, awaited: self.awaiting, alone: self.whole == Some(std::ptr::from_ref(x)), arms: self.arms.clone(), turns: (0..args.len()).filter(|&i| self.of_turn(&args[i])).collect() });
                    // One entry per call written in the body, however often a loop is walked: what it writes is the same.
                    let n = self.facts.calls.len() - 1;
                    let first = *self.first_call.entry(std::ptr::from_ref(x) as usize).or_insert(n);
                    if !st.prior.contains(&first) { st.prior.push(first); }
                    self.meet(x as *const Expr as usize, None, vec![], Some(self.facts.calls.len() - 1), 0, st);
                }
                self.may_fail(st);
                self.read_as(f, true, st, sh, local, depth);
                self.each_item(f, args, st, sh, local, depth);
            }
            ExprKind::Await { e, init, .. } => {
                let outer = std::mem::replace(&mut self.awaiting, true);
                self.read(e, st, sh, local, depth);
                self.awaiting = outer;
                init.iter().for_each(|i| self.read(i, st, sh, local, depth));
            }
            _ => {
                x.exprs(&mut |x| self.read(x, st, sh, local, depth));
                // `[...rows[0].tags]` of nothing
                if matches!(&x.k, ExprKind::Arr(items) if items.iter().any(|i| matches!(i.k, ExprKind::Spread(_)))) { self.may_fail(st); }
            }
        }
    }
    /// AC-1e: the source reads a value is computed from now — read directly (at this epoch) or through a local's taint.
    /// A closure's body runs later; an awaited answer is the server's, not a snapshot of a source. `at`: the value is
    /// itself what stands where it was read (`rows[0]`, `rows.find(…)`, `[...rows]`), so a part of it is a part of that.
    fn deps(&self, e: &Expr, st: &State, sh: &IndexSet<String>, at: bool, out: &mut Vec<Read>) {
        let (x, path) = rooted(e, &mut |i| self.deps(i, st, sh, false, out));
        match &x.k {
            ExprKind::Id(n) if sh.contains(n) => out.extend(st.taint.get(n).into_iter().flatten().map(|r| r.part(&path, at))),
            ExprKind::Id(n) => out.push(Read { k: key(n, false), path, epoch: st.epoch, at }),
            ExprKind::Use(n) => out.push(Read { k: key(n, true), path, epoch: st.epoch, at }),
            ExprKind::Await { .. } => {}
            _ if later(x) => {}
            _ => {
                let mut mine = vec![];
                match &x.k {
                    ExprKind::Call { f, args, .. } if matches!(&f.k, ExprKind::Member { p, .. } if keeps_items(p) || gives_item(p)) => {
                        let ExprKind::Member { o, p, .. } = &f.k else { unreachable!() };
                        self.deps(o, st, sh, true, &mut mine);
                        if gives_item(p) { mine = mine.iter().map(|r| r.part(&["*".into()], true)).collect(); }
                        for a in args { self.deps(a, st, sh, false, out); }
                    }
                    ExprKind::Bin { op, l, r } if op == "??" || op == "||" => { self.deps(l, st, sh, true, &mut mine); self.deps(r, st, sh, true, &mut mine); }
                    ExprKind::If { c, t, f } => { self.deps(c, st, sh, false, out); self.deps(t, st, sh, true, &mut mine); self.deps(f, st, sh, true, &mut mine); }
                    ExprKind::Arr(items) if matches!(&items[..], [Expr { k: ExprKind::Spread(_), .. }]) => {
                        if let ExprKind::Spread(e) = &items[0].k { self.deps(e, st, sh, true, &mut mine); }
                    }
                    _ => { x.exprs(&mut |x| self.deps(x, st, sh, false, out)); return; }
                }
                out.extend(mine.iter().map(|r| r.part(&path, at)));
            }
        }
    }
    /// A name is taken over in a block: what it held stands again after (`show`).
    fn hide(&mut self, n: &str, st: &mut State, sh: &IndexSet<String>) {
        if sh.contains(n) { self.hidden.push(st.hide(n)); }
        self.fns.push((n.into(), None));
    }
    fn show(&mut self, mark: usize, st: &mut State) {
        while self.hidden.len() > mark { let h = self.hidden.pop().expect("longer than the mark"); st.show(h); }
        self.version += 1;
    }
    /// `st` as the block that starts at `mark` leaves it.
    fn left(&self, st: &State, mark: usize) -> State {
        let mut st = alive(st);
        for h in self.hidden[mark..].iter().rev() { st.show(h.clone()); }
        st
    }
    fn way(&self, ways: &mut Option<Ways>, st: &State) {
        let Some(w) = ways else { return };
        if w.st.is_some() && w.at == self.version { return; }
        let here = self.left(st, w.hidden);
        let mut st = match &w.st { Some(s) => merge(&[s, &here]), None => here };
        // each turn of a loop reads at a moment of its own: told apart, they would add up for as long as the loops are walked
        st.age();
        w.st = Some(st);
        w.at = self.version;
    }
    /// AC-1e: what stands here may fail (a call, an `await`, a `throw`, a loop over nothing or a spread of it, a write that
    /// applies a function or goes into a part): the `catch` or `finally` around goes on with what the locals hold now.
    fn may_fail(&mut self, st: &State) {
        let mut ways = self.fails.take();
        self.way(&mut ways, st);
        self.fails = ways;
    }
    fn known(&self, n: &str) -> Option<Known> { self.fns.iter().rev().find(|(m, _)| m == n).and_then(|(_, k)| *k) }
    /// AC-1e: what `e` takes through the closures that run while it is computed, and what those change (`taken.rs`).
    fn taken(&mut self, e: &Expr, key: Option<&str>, to: &[String], updater: bool, st: &State, sh: &IndexSet<String>) -> (Vec<Take>, Vec<(String, Vec<Read>)>) {
        let known = |n: &str| self.known(n).map(|k| (k.f, Env::of(&st.taint, sh, k.names, self.hidden[k.hidden..].iter().rev().map(|h| (h.name.clone(), h.taint.clone())))));
        let mut taker = Taker { key, epoch: st.epoch, known: &known, grown: vec![], stack: vec![], memo: vec![], walks: 0, most: self.most.0.saturating_sub(self.walks) };
        let mut env = Env::new(&st.taint, sh);
        let mut out = vec![];
        if updater { out = taker.updater(e, to, &mut env); } else { taker.value(e, to, true, &mut env, &mut out); }
        let mut grown = env.grown;
        grown.extend(taker.grown);
        let walks = taker.walks;
        self.walks += walks;
        (out, grown)
    }
    /// What evaluating `e` changes of the locals, a list one is given to included; the answer: what the value takes.
    fn settle(&mut self, e: &Expr, st: &mut State, sh: &IndexSet<String>) -> Vec<Read> {
        if !runs(e, &|n| self.known(n).is_some()) { return vec![]; }
        let (takes, grown) = self.taken(e, None, &[], false, st, sh);
        for (n, reads) in grown {
            if !sh.contains(&n) { continue; }
            self.version += 1;
            let made: Uses = reads.iter().filter(|r| !r.param()).flat_map(|r| st.moments(r).into_iter().map(move |at| (r.k.clone(), r.path.clone(), at))).collect();
            let from = st.from.entry(n.clone()).or_default();
            for d in made { if !from.contains(&d) { from.push(d); } }
            add(st.taint.entry(n).or_default(), reads);
        }
        takes.into_iter().map(|t| t.read).collect()
    }
    // AC-1h: a parameter can reach a write (or another action) via a local.
    // Preserve free-name captures as well as ordinary value dependencies.
    fn parameters(&self, e: &Expr, st: &State, sh: &IndexSet<String>) -> Vec<usize> {
        let mut ns = IndexSet::new();
        free_names(e, &HashSet::new(), &mut ns);
        let mut d = vec![];
        self.deps(e, st, sh, false, &mut d);
        for Read { k, .. } in d {
            if let Some(p) = k.strip_prefix("param ").or_else(|| k.strip_prefix("scalar ")) { ns.insert(p.to_string()); }
        }
        self.bound.iter().enumerate().filter(|(_, b)| ns.contains(*b)).map(|(i, _)| i).collect()
    }
    /// The run's parameters `e` names, by itself or through locals, a test in it included.
    fn named(&self, e: &Expr) -> Vec<usize> {
        let mut ns = IndexSet::new();
        free_names(e, &HashSet::new(), &mut ns);
        let mut out: Vec<usize> = ns.iter().flat_map(|n| self.locals.get(n).cloned().unwrap_or_else(|| self.bound.iter().position(|b| b == n).into_iter().collect())).collect();
        out.sort_unstable();
        out.dedup();
        out
    }
    /// Whether `e` names the item of a loop being walked, or a local computed from it.
    fn of_turn(&self, e: &Expr) -> bool {
        if self.items.is_empty() { return false; }
        let mut ns = IndexSet::new();
        free_names(e, &HashSet::new(), &mut ns);
        self.items.iter().any(|n| ns.contains(n))
    }
    /// A block that runs here and whose `return` ends only it: a local closure's body where it is called, an inline action's.
    #[allow(clippy::too_many_arguments)]
    fn in_place<'a>(&mut self, body: &'a [Stmt], start: State, st: &mut State, inner: &IndexSet<String>, local: &Closures<'a>, depth: &[*const Expr], (mark, fns): (usize, usize)) {
        let outer = std::mem::replace(&mut self.returns, Some(Ways { hidden: mark, st: None, at: 0 }));
        let mut after = self.walk(body, start, inner, local, depth);
        self.show(mark, &mut after);
        self.fns.truncate(fns);
        // what it changed on each way out of it (`keep.push(r)`)
        if let Some(back) = std::mem::replace(&mut self.returns, outer).and_then(|w| w.st) {
            let ways = if after.dead { back } else { merge(&[&after, &back]) };
            after.take_locals(&ways);
        }
        self.version += 1;
        *st = State { dead: st.dead, ..after };
    }
    /// `go` is walked turn after turn, each going on from all that the ones before may leave, until it leaves nothing they did
    /// not: then no later one does. What a local may hold is bounded (`taken::MANY`), so there is an end; `TURNS` bounds it.
    /// A list of one item has one turn (`one_item`).
    fn turns(&mut self, list: &Expr, start: State, go: &mut dyn FnMut(&mut Self, State) -> State) -> State {
        let mut all = go(self, start);
        let once = all.dead;
        if one_item(list) { return all; }
        all.age();
        let (turned, turn) = (self.facts.repeated.len(), std::mem::replace(&mut self.turn, self.arms.len()));
        let mut settled = false;
        for _ in 1..TURNS {
            let next = come_round(go(self, alive(&all)));
            let more = come_round(merge(&[&all, &next]));
            settled = once || all.holds(&more);
            all = more;
            if settled { break; }
        }
        if !settled { self.report(Code::TooDeep, String::new()); }
        self.turn = turn;
        if once { self.facts.repeated.truncate(turned); }
        all
    }
    /// 07 §5 (2026-12-22): a list method runs the closure it is given for one item after another before it answers, so that
    /// body is a loop's: it reads what this run wrote before it and on its last turn, and what follows reads what it wrote.
    fn each_item<'a>(&mut self, f: &'a Expr, args: &'a [Expr], st: &mut State, sh: &IndexSet<String>, local: &Closures<'a>, depth: &[*const Expr]) {
        let ExprKind::Member { o, p: method, .. } = &f.k else { return };
        if !crate::locals::RUNS.contains(&method.as_str()) { return; }
        let c: &'a Expr = match args.first() {
            Some(a) if matches!(a.k, ExprKind::Fn { .. }) => a,
            // SAFETY: a closure of this run's body, alive here
            Some(Expr { k: ExprKind::Id(n), .. }) => match self.known(n) { Some(k) => unsafe { &*k.f }, None => return },
            _ => return,
        };
        let ExprKind::Fn { params, body, stmts, .. } = &c.k else { return };
        if depth.contains(&std::ptr::from_ref(c)) || stmts.as_ref().is_some_and(|ss| inferred_action(ss).is_some()) { return; }
        let mut list = vec![];
        self.deps(o, st, sh, true, &mut list);
        let mut from = vec![];
        uses_in(o, st, sh, &mut from);
        let (mark, fns, outer) = (self.hidden.len(), self.fns.len(), self.items.len());
        let (mut start, mut inner) = (alive(st), sh.clone());
        // which of its parameters are items of the list, and which is the list
        let (item_at, list_at): (&[usize], Option<usize>) = match method.as_str() { "reduce" | "reduceRight" => (&[1], Some(3)), "sort" | "toSorted" => (&[0, 1], None), _ => (&[0], Some(2)) };
        for (i, p) in params.iter().enumerate() {
            self.hide(p, &mut start, sh);
            inner.insert(p.clone());
            let item = item_at.contains(&i);
            let of = if item { list.iter().map(|r| r.part(&["*".into()], true)).collect() } else if list_at == Some(i) { list.clone() } else { vec![] };
            start.taint.insert(p.clone(), unique_reads(of));
            start.from.insert(p.clone(), if item || list_at == Some(i) { unique_deps(from.clone()) } else { vec![] });
            if item { self.items.push(p.clone()); }
        }
        let mut depth = depth.to_vec();
        depth.push(std::ptr::from_ref(c));
        let mut all = self.turns(o, start, &mut |w, mut st| {
            // a `return` ends the turn, not the loop
            let outer = std::mem::replace(&mut w.returns, Some(Ways { hidden: mark, st: None, at: 0 }));
            let after = if let Some(ss) = stmts { w.walk(ss, st, &inner, local, &depth) } else {
                w.walks += 1;
                w.version += 1;
                if w.deep() { w.report(Code::TooDeep, String::new()); } else {
                    w.read(body, &mut st, &inner, local, &depth);
                    w.settle(body, &mut st, &inner);
                    w.version += 1;
                }
                st
            };
            let Some(back) = std::mem::replace(&mut w.returns, outer).and_then(|w| w.st) else { return after };
            w.version += 1;
            if after.dead { back } else { merge(&[&after, &back]) }
        });
        self.items.truncate(outer);
        self.show(mark, &mut all);
        self.fns.truncate(fns);
        *st = merge(&[st, &all]);
    }
    fn walk<'a>(&mut self, ss: &'a [Stmt], mut st: State, shadow: &IndexSet<String>, cl: &Closures<'a>, depth: &[*const Expr]) -> State {
        self.walks += 1;
        if self.deep() { self.report(Code::TooDeep, String::new()); return st; }
        let mut sh = shadow.clone();
        let mut local = cl.clone();
        let outer = (self.cur, self.whole);
        let (mark, known) = (self.hidden.len(), self.fns.len());
        let mut previous_locals = Vec::new();
        self.version += 1;
        for s in ss {
            if st.dead {
                break;
            }
            self.cur = Some((std::ptr::from_ref(s).cast(), s.line, s.span));
            if self.last.as_ref().is_some_and(|(at, _)| std::ptr::eq(*at, s)) { let here = self.left(&st, mark); if let Some((_, kept)) = &mut self.last { *kept = Some(here); } }
            match &s.k {
                StmtKind::Let { e, .. } | StmtKind::Expr(e) => {
                    // (2026-12-21) a local that changes: what it starts with, here; each later value where it is assigned
                    let e = crate::locals::first(e);
                    self.whole = (matches!(s.k, StmtKind::Expr(_)) && s.to.is_none()).then_some(std::ptr::from_ref(e));
                    self.read(e, &mut st, &sh, &local, depth);
                    let taken = self.settle(e, &mut st, &sh);
                    let mut d = vec![];
                    let mut from = vec![];
                    if !stmt_await(s) {
                        self.deps(e, &st, &sh, true, &mut d);
                        d.extend(taken);
                        uses_in(e, &st, &sh, &mut from);
                    }
                    if stmt_await(s) {
                        st.epoch += 1;
                        self.facts.awaits = true;
                        self.facts.epochs = self.facts.epochs.max(st.epoch);
                        let seen = std::mem::take(&mut st.seen);
                        if self.action {
                            for &x in &st.past { self.facts.events[x].later = true; }
                            for &x in &seen {
                                let own = self.facts.events[x].c.is_some_and(|c| self.facts.calls[c].awaited);
                                if !own { self.facts.events[x].later = true; } else if !st.past.contains(&x) { st.past.push(x); }
                            }
                            for &x in &seen {
                                self.facts.events[x].held = true;
                                for &y in &seen { if self.facts.paired.contains(&(x, y)) { self.facts.waited.insert((x, y)); } }
                            }
                        }
                        for w in std::mem::take(&mut st.pend) {
                            if self.action {
                                add_w(&mut self.facts.held, w);
                            }
                        }
                        if self.action {
                            for h in std::mem::take(&mut st.held) {
                                self.report(Code::HeldWrite, h);
                            }
                        } else {
                            st.written.clear();
                            st.prior.clear();
                        }
                        self.version += 1;
                        self.may_fail(&st);
                    }
                    // (2026-12-21) `x = e`: from here the local holds what `e` read, and nothing it held before. The ways
                    // through a branch or a loop are joined where they meet (`merge`).
                    if let Some(to) = s.to.as_deref().filter(|to| sh.contains(*to)) {
                        self.version += 1;
                        st.taint.insert(to.to_string(), unique_reads(d.clone()));
                        st.from.insert(to.to_string(), unique_deps(from.clone()));
                    }
                    if let StmtKind::Let { name, .. } = &s.k {
                        if !self.items.contains(name) && self.of_turn(e) { self.items.push(name.clone()); }
                        let of = self.named(e);
                        previous_locals.push((name, self.locals.insert(name.clone(), of)));
                        self.hide(name, &mut st, &sh);
                        sh.insert(name.clone());
                        // (2026-12-15) each read once: a local that names the one before twice (`let a1 = on ? { ...a0 } :
                        // a0`) doubled the list at each step, 2^n for a chain of n
                        st.taint.insert(name.clone(), unique_reads(d));
                        st.from.insert(name.clone(), unique_deps(from));
                        st.calls.shift_remove(name);
                        if let ExprKind::Fn { stmts, .. } = &e.k {
                            if stmts.as_ref().is_none_or(|ss| inferred_action(ss).is_none()) {
                                self.fns.push((name.clone(), Some(Known { f: e, names: sh.len(), hidden: self.hidden.len() })));
                                let mut d = vec![];
                                // a source it reads is read when it is called
                                uses_of_call(e, &State { epoch: CALLED, ..st.clone() }, &sh, &mut d);
                                st.calls.insert(name.clone(), unique_deps(d));
                            }
                        }
                        match closure_of(s) {
                            Some(c) => {
                                local.insert(name.clone(), c);
                            }
                            None => {
                                local.shift_remove(name);
                            }
                        }
                    }
                }
                StmtKind::Write { target, e } | StmtKind::Optimistic { target, e } => {
                    for p in &target.path {
                        if let PathSeg::Expr(p) = p {
                            self.read(p, &mut st, &sh, &local, depth);
                        }
                    }
                    if !matches!(e.k, ExprKind::Fn { .. }) {
                        self.read(e, &mut st, &sh, &local, depth);
                        self.settle(e, &mut st, &sh);
                    }
                    if matches!(e.k, ExprKind::Fn { .. }) || target.path.len() > 1 { self.may_fail(&st); }
                    let k = key(&target.name, target.is_ctx());
                    let path: Path = target.path.iter().map(|p| match p { PathSeg::Name(n) => n.clone(), PathSeg::Expr(e) => lit_key(e) }).collect();
                    let mut back = false;
                    let mut behind: IndexSet<(String, Path, Path)> = IndexSet::new();
                    let other = |r: &Read| r.epoch < st.epoch && !r.param() && r.k != k && !self.source.is_some_and(|is| is(&r.k));
                    if matches!(s.k, StmtKind::Write { .. }) && !matches!(e.k, ExprKind::Fn { .. }) {
                        let mut d = vec![];
                        self.deps(e, &st, &sh, false, &mut d);
                        if d.iter().any(|r| r.k == k && r.epoch < st.epoch && overlaps(&r.path, &path)) {
                            back = true;
                        }
                        behind.extend(d.iter().filter(|r| other(r)).map(|r| (r.k.clone(), r.path.clone(), path.clone())));
                        // AC-1h: a value computed from the written source as this change reads it (the module decides
                        // whether a held write overlaps)
                        if !back && !target.is_ctx() && d.iter().any(|r| r.k == k && r.epoch == st.epoch && overlaps(&r.path, &path)) {
                            add_w(&mut self.facts.rmw, RunWrite { name: k.clone(), path: path.clone(), line: s.line, span: s.span, stmt: s as *const Stmt, value: e as *const Expr, epoch: st.epoch, keys: vec![] });
                        }
                        if back {
                            self.report(Code::StaleWriteBack, k.clone());
                        }
                    }
                    // what the write stores, a function applied to the value there included
                    let mut d = vec![];
                    match closure_expr(e) { Some(c) => uses_of_call(c, &st, &sh, &mut d), None => uses_in(e, &st, &sh, &mut d) }
                    let from = unique_deps(d);
                    self.tell(2, std::ptr::from_ref(s) as usize, 1 + from.len());
                    self.facts.kept.push((s as *const Stmt, from.clone()));
                    // AC-1g: the answer takes the server's answer, plain arguments and its own value at the write (the closure's
                    // argument): a row parameter, a local read from any source (before the `await` or after it), or a source
                    // read here, closures included, is not the server's
                    if !back && matches!(s.k, StmtKind::Write { .. }) && st.epoch > 0 && !target.is_ctx() && self.answered.map_or(false, |a| a(&target.name)) {
                        let mut ns = IndexSet::new();
                        free_names(e, &HashSet::new(), &mut ns);
                        let local = ns.iter().find(|n| sh.contains(*n) && st.taint.get(*n).is_some_and(|t| t.iter().any(|r| !r.k.starts_with("scalar "))));
                        let hit = local.or_else(|| ns.iter().find(|n| !sh.contains(*n) && self.stateful.map_or(false, |f| f(n))));
                        if let Some(n) = hit {
                            self.report_via(Code::StaleCapture, k.clone(), Some(n.clone()));
                            back = true;
                        }
                    }
                    // (2026-12-21) the same through a closure that runs at the write: the one a functional write applies, a
                    // list method's callback, a local closure called
                    let mut said = back;
                    if !back && st.epoch > 0 && matches!(s.k, StmtKind::Write { .. }) {
                        let known = |n: &str| self.known(n).is_some();
                        let updater = matches!(&e.k, ExprKind::Fn { .. }) || matches!(&e.k, ExprKind::Id(n) if known(n));
                        if updater || runs(e, &known) {
                            let old = |r: &Read| r.k == k && r.epoch < st.epoch;
                            let (takes, _) = self.taken(e, Some(&k), &path, updater, &st, &sh);
                            let other = |r: &Read| r.epoch < st.epoch && !r.param() && r.k != k && !self.source.is_some_and(|is| is(&r.k));
                            behind = takes.iter().filter(|t| other(&t.read)).map(|t| (t.read.k.clone(), t.read.path.clone(), t.to.clone())).collect();
                            if takes.iter().any(|t| old(&t.read) && overlaps(&t.read.path, &t.to)) {
                                let mut ns = IndexSet::new();
                                free_names(e, &HashSet::new(), &mut ns);
                                let via = ns.into_iter().find(|n| sh.contains(n) && st.taint.get(n).is_some_and(|t| t.iter().any(old)));
                                self.report_via(Code::StaleWriteBack, k.clone(), Some(via.unwrap_or_default()));
                                said = true;
                            }
                        }
                    }
                    if !said && !behind.is_empty() && !target.is_ctx() {
                        match self.facts.behind.iter_mut().find(|b| std::ptr::eq(b.stmt, s)) {
                            Some(b) => b.reads.extend(behind),
                            None => self.facts.behind.push(RunBehind { name: k.clone(), line: s.line, span: s.span, stmt: s, reads: behind }),
                        }
                    }
                    let keys = target.path.iter().map(|p| match p {
                        PathSeg::Expr(e) if !matches!(e.k, ExprKind::Lit(_)) => (self.named(e), matches!(&e.k, ExprKind::Id(n) if self.bound.contains(n) && !self.locals.contains_key(n))),
                        _ => (vec![], false),
                    }).collect();
                    let w = RunWrite { name: k.clone(), path: path.clone(), line: s.line, span: s.span, stmt: s as *const Stmt, value: e as *const Expr, epoch: st.epoch, keys };
                    if matches!(s.k, StmtKind::Optimistic { .. }) { add_w(&mut self.facts.guessed, w); }
                    else if !target.is_ctx() {
                        if !st.pend.iter().any(|x| x.stmt == w.stmt) {
                            st.pend.push(w.clone());
                        }
                        add_w(&mut self.facts.writes, w.clone());
                        self.meet(s as *const Stmt as usize, Some(w), from, None, 0, &mut st);
                    }
                    // AC-1h: a plain write of what a parameter carries — the caller's argument is this write's value
                    if matches!(s.k, StmtKind::Write { .. }) && !matches!(e.k, ExprKind::Fn { .. }) && !target.is_ctx() {
                        for ix in self.parameters(e, &st, &sh) {
                            if !self.facts.passes.iter().any(|p| p.ix == ix && p.name == k && p.line == s.line && p.path == path) {
                                self.facts.passes.push(RunPass { ix, name: k.clone(), path: path.clone(), line: s.line });
                            }
                        }
                    }
                    st.written.entry(k.clone()).or_default().insert(path);
                    if matches!(s.k, StmtKind::Write { .. }) && self.inferred {
                        st.held.insert(k);
                    }
                }
                StmtKind::Return(e) => {
                    if let Some(e) = e {
                        self.read(e, &mut st, &sh, &local, depth);
                        self.settle(e, &mut st, &sh);
                    }
                    let mut ways = self.returns.take();
                    self.way(&mut ways, &st);
                    self.returns = ways;
                    st.dead = true;
                }
                StmtKind::Throw(e) => {
                    self.read(e, &mut st, &sh, &local, depth);
                    self.settle(e, &mut st, &sh);
                    self.may_fail(&st);
                    st.dead = true;
                }
                StmtKind::Sif { c, t, f } => {
                    self.read(c, &mut st, &sh, &local, depth);
                    self.settle(c, &mut st, &sh);
                    let mut arm = |ss: &'a [Stmt]| { self.arms.push(ss.as_ptr() as usize); let s = self.walk(ss, st.clone(), &sh, &local, depth); self.arms.pop(); s };
                    let (a, b) = (arm(t), arm(f));
                    st = merge(&[&a, &b]);
                }
                // 07 §5: a loop's body may not run, run once, or run again over what its last turn wrote
                StmtKind::For { name, e, body } => {
                    self.read(e, &mut st, &sh, &local, depth);
                    // (2026-12-21) an item is read from the list, as `let r = list[0]` is
                    let mut d = self.settle(e, &mut st, &sh);
                    self.deps(e, &st, &sh, true, &mut d);
                    let mut from = vec![];
                    uses_in(e, &st, &sh, &mut from);
                    self.may_fail(&st);
                    let (hidden, fns) = (self.hidden.len(), self.fns.len());
                    let mut start = st.clone();
                    self.hide(name, &mut start, &sh);
                    let mut bs = sh.clone();
                    bs.insert(name.clone());
                    start.taint.insert(name.clone(), unique_reads(d.iter().map(|r| r.part(&["*".into()], true)).collect()));
                    start.from.insert(name.clone(), unique_deps(from));
                    let outer = self.items.len();
                    self.items.push(name.clone());
                    let mut all = self.turns(e, start, &mut |w, st| w.walk(body, st, &bs, &local, depth));
                    self.items.truncate(outer);
                    self.show(hidden, &mut all);
                    self.fns.truncate(fns);
                    st = merge(&[&st, &all]);
                }
                StmtKind::Try { body, catch_name, catch_classes, handler, fin } => {
                    let before = st.clone();
                    // AC-1d (2026-12-21): a `try` that ends by writing constants and its own values is past failing there: its
                    // `catch` never follows those writes. Nor (2026-12-23) a last call of an action that cannot fail, given what
                    // is there to read
                    let settled = |s: &Stmt| matches!(&s.k, StmtKind::Expr(Expr { k: ExprKind::Call { f, args, .. }, .. })
                        if matches!(&f.k, ExprKind::Id(n) if !sh.contains(n) && self.sure.is_some_and(|sure| sure(n))) && args.iter().all(calm)) || matches!(&s.k, StmtKind::Write { target, e } if target.path.is_empty() && !target.is_ctx() && match &e.k {
                        ExprKind::Lit(_) => true,
                        ExprKind::Id(n) => sh.contains(n) || self.bound.contains(n) || body.iter().any(|s| matches!(&s.k, StmtKind::Let { name, .. } if name == n)),
                        _ => false,
                    });
                    let end = body.len() - body.iter().rev().take_while(|s| settled(s)).count();
                    let outer = std::mem::replace(&mut self.last, body.get(end).map(|s| (std::ptr::from_ref(s), None)));
                    // AC-1e (2026-12-21): what a local holds at each place that may fail is what a `catch` or a `finally` may
                    // find in it, whatever the `try` puts there afterwards; a `finally` follows a `return` too
                    let mark = self.hidden.len();
                    let ways = || Some(Ways { hidden: mark, st: None, at: 0 });
                    let mut fails = std::mem::replace(&mut self.fails, ways());
                    let returns = fin.as_ref().map(|_| std::mem::replace(&mut self.returns, ways()));
                    let b = self.walk(body, st.clone(), &sh, &local, depth);
                    let failed = std::mem::replace(&mut self.last, outer).and_then(|l| l.1).unwrap_or_else(|| b.clone());
                    let mut broke = std::mem::replace(&mut self.fails, if fin.is_some() { ways() } else { fails.take() }).and_then(|w| w.st);
                    // what failed is the first `await`, unless something before it can: what came before the `try` is then
                    // held, not in the change the `catch` goes on with
                    let same = if waits_first(body) { vec![] } else { before.seen.clone() };
                    let caught = handler.as_ref().map(|h| {
                        let mut hs = sh.clone();
                        let mut start = State { seen: same.clone(), ..merge(&[&before, &alive(&failed)]) };
                        if let Some(b) = &broke { start.take_locals(b); }
                        let fns = self.fns.len();
                        if let Some(n) = catch_name {
                            self.hide(n, &mut start, &sh);
                            hs.insert(n.clone());
                        }
                        let mut c = self.walk(h, start, &hs, &local, depth);
                        self.show(mark, &mut c);
                        self.fns.truncate(fns);
                        c
                    });
                    // a `catch` of some classes lets the other failures by
                    if caught.is_some() {
                        let by = broke.take().filter(|_| catch_classes.is_some());
                        if fin.is_some() { broke = by; } else if let Some(b) = by { self.version += 1; self.may_fail(&b); }
                    }
                    let end = match &caught {
                        Some(c) => merge(&[&b, c]),
                        None => b,
                    };
                    st = match fin {
                        Some(f) => {
                            let again = std::mem::replace(&mut self.fails, fails).and_then(|w| w.st);
                            let returned = returns.and_then(|r| std::mem::replace(&mut self.returns, r)).and_then(|w| w.st);
                            let left = returned.is_some();
                            let odd: Vec<State> = [broke, again, returned].into_iter().flatten().collect();
                            let mut passed = None;
                            let mut start = merge(&[&State { seen: same, ..before }, &alive(&end)]);
                            if !end.dead { start.take_locals(&end); }
                            if !odd.is_empty() {
                                let mut all = start.clone();
                                all.take_locals(&merge(&odd.iter().collect::<Vec<_>>()));
                                // what follows the `finally` came to the end of the `try`: the other ways only pass through it
                                if end.dead { start = all; } else if !start.holds(&all) { passed = Some(self.walk(f, all, &sh, &local, depth)); }
                            }
                            let mut r = self.walk(f, start, &sh, &local, depth);
                            // and they leave with what they brought to it, not with what the end of the `try` did
                            let through = passed.as_ref().unwrap_or(&r);
                            self.version += 1;
                            if !odd.is_empty() { self.may_fail(through); }
                            if left { let mut ways = self.returns.take(); self.way(&mut ways, through); self.returns = ways; }
                            r.dead = r.dead || end.dead;
                            r
                        }
                        None => end,
                    };
                    // What a typed `catch` or the `finally` let by was recorded as of now, and is not what goes on from here: the
                    // next place that may fail adds its own.
                    self.version += 1;
                }
                // an inline action that does not suspend is part of this run's change
                StmtKind::Action(body) if first_await(body).is_none() => {
                    let at = (self.hidden.len(), self.fns.len());
                    let start = alive(&st);
                    self.in_place(body, start, &mut st, &sh, &local, depth, at);
                }
                // one that does is its own run, checked on its own, and holds this run's writes (AC-1h)
                StmtKind::Action(body) => {
                    self.facts.inline = true;
                    self.meet(s as *const Stmt as usize, None, vec![], None, s.line as u32, &mut st);
                    let mut d = vec![];
                    uses_in_body(body, &st, &sh, &mut d);
                    let d = unique_deps(d);
                    self.tell(2, std::ptr::from_ref(s) as usize, 1 + d.len());
                    self.facts.kept.push((s as *const Stmt, d));
                }
                StmtKind::Refresh(_) | StmtKind::Affects(_) => {}
            }
        }
        (self.cur, self.whole) = outer;
        self.show(mark, &mut st);
        // A block-local name hides a parameter or outer alias only until the block ends.
        for (name, prior) in previous_locals.into_iter().rev() {
            if let Some(of) = prior { self.locals.insert(name.clone(), of); }
            else { self.locals.remove(name); }
        }
        self.fns.truncate(known);
        st
    }
}

/// AC-1c…AC-1e and AC-1g over one imperative run (`runFindings` in `ref/src/infer.ts`). `action`: the body is one change across
/// its awaits (AC-1); a plain run's change ends at each `await`. `inferred`: an action by AC-1b, the only kind HELD_WRITE
/// applies to. `bound`: the run's parameters. Each finding once per name, in source order.
pub fn run_findings(stmts: &[Stmt], expression: Option<(&Expr, u32)>, action: bool, bound: &[String], inferred: bool, opts: &RunOpts) -> (Vec<Finding>, RunFacts) {
    let mut w = Walker { out: vec![], said: HashSet::new(), action, inferred, source: opts.source, sure: opts.sure, answered: opts.answered, stateful: opts.stateful, facts: RunFacts { inferred, ..RunFacts::default() }, bound: bound.to_vec(), cur: None, whole: None, arms: vec![], items: vec![], locals: HashMap::new(), turn: 0, awaiting: false, last: None, hidden: vec![], fns: vec![], fails: None, returns: None, version: 1, walks: 0, told: HashSet::new(), again: 0, most: opts.most.unwrap_or((WALKS, FACTS)), first_call: std::collections::HashMap::new() };
    let sh: IndexSet<String> = bound.iter().cloned().collect();
    let mut taint: IndexMap<String, Vec<Read>> = IndexMap::new();
    for (i, p) in bound.iter().enumerate() {
        // Scalar arguments participate in AC-1h but never taint AC-1g.
        let kind = if opts.ptypes.get(i).and_then(Option::as_deref).is_some_and(|t| !scalar_type(t)) { "param" } else { "scalar" };
        taint.insert(p.clone(), vec![Read { k: format!("{kind} {p}"), path: vec![], epoch: 0, at: false }]);
    }
    let mut initial = State { taint, ..State::default() };
    if let Some((body, line)) = expression {
        w.cur = Some((std::ptr::from_ref(body).cast(), line, body.span));
        w.whole = Some(body);
        w.read(body, &mut initial, &sh, &IndexMap::new(), &[]);
    } else {
        w.walk(stmts, initial, &sh, &IndexMap::new(), &[]);
    }
    // what went past a limit in the last statement has no block after it that would say so
    if w.deep() { w.report(Code::TooDeep, String::new()); }
    (w.out, w.facts)
}

/// In `State.calls`: a read that happens when the closure is called.
const CALLED: u32 = u32::MAX;
/// A closure written where a value is: what a write applies.
fn closure_expr(e: &Expr) -> Option<&Expr> { matches!(e.k, ExprKind::Fn { .. }).then_some(e) }
/// `Uses` of calling a closure now, its parameters apart.
fn uses_of_call(c: &Expr, st: &State, sh: &IndexSet<String>, out: &mut Uses) {
    let ExprKind::Fn { params, body, stmts, .. } = &c.k else { return };
    let (mut st, mut sh) = (st.clone(), sh.clone());
    for p in params { sh.insert(p.clone()); st.from.shift_remove(p); st.calls.shift_remove(p); }
    match stmts { Some(ss) => uses_in_body(ss, &st, &sh, out), None => uses_in(body, &st, &sh, out) }
}
fn uses_in_body(ss: &[Stmt], st: &State, sh: &IndexSet<String>, out: &mut Uses) {
    let (mut st, mut sh) = (st.clone(), sh.clone());
    for s in ss {
        match &s.k {
            StmtKind::Let { name, e, .. } => {
                let mut d = vec![];
                uses_in(e, &st, &sh, &mut d);
                // what it does is done, whatever becomes of its answer
                if stmt_await(s) { out.extend(d); d = vec![]; }
                let mut calls = vec![];
                uses_of_call(e, &State { epoch: CALLED, ..st.clone() }, &sh, &mut calls);
                // each once, as in `walk`: `const b = a + a` doubled the list at each step
                st.from.insert(name.clone(), unique_deps(d));
                st.calls.insert(name.clone(), unique_deps(calls));
                sh.insert(name.clone());
            }
            StmtKind::Expr(e) | StmtKind::Throw(e) | StmtKind::Return(Some(e)) => uses_in(e, &st, &sh, out),
            StmtKind::Write { e, .. } | StmtKind::Optimistic { e, .. } => match closure_expr(e) { Some(c) => uses_of_call(c, &st, &sh, out), None => uses_in(e, &st, &sh, out) },
            StmtKind::For { name, e, body } => {
                let mut d = vec![];
                uses_in(e, &st, &sh, &mut d);
                let (mut st, mut sh) = (st.clone(), sh.clone());
                st.from.insert(name.clone(), unique_deps(d));
                st.calls.shift_remove(name);
                sh.insert(name.clone());
                uses_in_body(body, &st, &sh, out);
            }
            _ => s.blocks().into_iter().for_each(|b| uses_in_body(b, &st, &sh, out)),
        }
    }
}
/// What an expression's value is computed from (`Uses`): not what a closure in it reads when it runs, and not what an
/// `await` answers.
fn uses_in(e: &Expr, st: &State, sh: &IndexSet<String>, out: &mut Uses) {
    let mut path: Path = vec![];
    let mut x = e;
    loop {
        match &x.k {
            ExprKind::Member { o, p, .. } => { path.insert(0, p.clone()); x = o; }
            ExprKind::Index { o, i, .. } => { path.insert(0, lit_key(i)); uses_in(i, st, sh, out); x = o; }
            ExprKind::Peek(e) => x = e,
            _ => break,
        }
    }
    match &x.k {
        ExprKind::Id(n) if sh.contains(n) => out.extend(st.from.get(n).into_iter().flatten().cloned()),
        ExprKind::Id(n) => out.push((n.clone(), path, st.epoch)),
        ExprKind::Call { f, args, .. } => {
            match &f.k {
                ExprKind::Id(n) if sh.contains(n) => out.extend(st.calls.get(n).into_iter().flatten().map(|(k, p, ep)| (k.clone(), p.clone(), if *ep == CALLED { st.epoch } else { *ep }))),
                ExprKind::Id(n) => out.push((format!("(){n}"), vec![], st.epoch)),
                // `seq.toFixed()`: of what the method is read from
                ExprKind::Member { o, .. } | ExprKind::Index { o, .. } => uses_in(o, st, sh, out),
                ExprKind::Fn { .. } => uses_of_call(f, st, sh, out),
                _ => uses_in(f, st, sh, out),
            }
            for a in args { uses_in(a, st, sh, out); }
        }
        ExprKind::Await { .. } | ExprKind::Throw(_) => {}
        _ => if !later(x) { x.exprs(&mut |x| uses_in(x, st, sh, out)) },
    }
}
/// What is read when it runs, not here (a closure, a draft), or is no read of now (`pending?`, `latest`, `pre`, `peek`).
fn later(e: &Expr) -> bool {
    matches!(e.k, ExprKind::Fn { .. } | ExprKind::ServerFn { .. } | ExprKind::Draft { .. } | ExprKind::Pending(_) | ExprKind::Latest(_) | ExprKind::Pre { .. } | ExprKind::Peek(_))
}
/// The expression a field or index path starts at, with the path; `index`: takes each index's own expression.
fn rooted<'a>(e: &'a Expr, index: &mut dyn FnMut(&'a Expr)) -> (&'a Expr, Path) {
    let (mut path, mut x): (Path, _) = (vec![], e);
    loop {
        match &x.k {
            ExprKind::Member { o, p, .. } => { path.insert(0, p.clone()); x = o; }
            ExprKind::Index { o, i, .. } => { path.insert(0, lit_key(i)); index(i); x = o; }
            _ => return (x, path),
        }
    }
}
/// What a module's own equation or fn is computed from, as `Uses` of a run that reads it.
pub fn plain_uses(e: &Expr) -> Uses {
    let st = State::default();
    let mut out = vec![];
    uses_in(e, &st, &IndexSet::new(), &mut out);
    unique_deps(out)
}

/// AC-1d also applies to explicit latest reads in a called value function.
/// Keep them out of ordinary (committed) dependency and hold inference.
pub fn latest_uses(e: &Expr) -> Uses {
    fn visit(e: &Expr, out: &mut Uses) {
        if let ExprKind::Latest(value) = &e.k { out.extend(plain_uses(value)); }
        else if !later(e) { e.exprs(&mut |x| visit(x, out)); }
    }
    let mut out = vec![];
    visit(e, &mut out);
    out
}

fn unique_reads(d: Vec<Read>) -> Vec<Read> {
    let mut out = Vec::with_capacity(d.len());
    add(&mut out, d);
    out
}
/// The reads of a taint, each once, in the order first met (ref/src/infer.ts `uniqueDeps`).
fn unique_deps(d: Vec<Dep>) -> Vec<Dep> { d.into_iter().collect::<IndexSet<Dep>>().into_iter().collect() }

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ast::Decl;

    /// The facts of `action a() { <body> }` over sources `n`, `k` and `rows`, with limits of their own.
    fn run<T>(body: &str, most: (usize, usize), see: impl Fn(&[Finding], &RunFacts) -> T) -> T {
        let program = crate::parse::parse_program(&format!("export default component App() {{\n  action a() {{\n{body}\n  }}\n  <p />\n}}\n")).unwrap();
        let Some(Decl::Component { decls, .. }) = program.decls.first() else { unreachable!() };
        let Some(Decl::Action { params, body, .. }) = decls.iter().find(|d| matches!(d, Decl::Action { .. })) else { unreachable!() };
        let source = |n: &str| ["n", "k", "rows"].contains(&n);
        let (found, facts) = run_findings(body, None, true, params, false, &RunOpts { source: Some(&source), most: Some(most), ..RunOpts::default() });
        see(&found, &facts)
    }
    fn deep(found: &[Finding]) -> bool { found.iter().any(|f| f.code == Code::TooDeep) }

    /// 2026-12-21: an `if` joins two states and a loop its turns; what was written before them was listed again each time.
    /// (`ref/units.ts` holds the same cases.)
    #[test]
    fn a_path_written_is_held_once() {
        for body in ["n := 1\nif (c) { f(1) }\nif (c) { f(2) }\nif (c) { f(3) }\nf(4)", "for (const a of rows) { for (const b of rows) { n := v => v + 1\nf(b) } }", "for (const a of rows) { await f(a)\nn := v => v + 1\nf(a) }"] {
            run(body, (100, 100), |found, facts| {
                assert!(!deep(found), "{body}");
                assert!(!facts.calls.is_empty() && facts.calls.len() <= 12, "{body}: {} calls", facts.calls.len());
                assert!(facts.calls.iter().all(|c| c.before.values().map(IndexSet::len).sum::<usize>() <= 1), "{body}");
            });
        }
    }
    /// Past either limit the run is refused, not read in part.
    #[test]
    fn past_a_limit_a_run_is_refused() {
        let body = "for (const a of rows) { for (const b of rows) { f(b) } }";
        assert_eq!([(100, 100), (3, 100), (100, 1)].map(|most| run(body, most, |found, _| deep(found))), [false, true, true]);
        // closures that run inside a value count too
        let body = "let v = rows.map(a => rows.map(b => b))";
        assert_eq!([100, 1].map(|n| run(&format!("{body}\nif (c) {{ n := 1 }}"), (n, 100), |found, _| deep(found))), [false, true]);
        // and in the last statement, where no block follows
        assert_eq!([100, 1].map(|n| run(body, (n, 100), |found, _| deep(found))), [false, true]);
        assert_eq!([100, 0].map(|n| run("for (const a of rows) { f(a) }", (100, n), |found, _| deep(found))), [false, true]);
    }
    /// What a typed `catch` or a `finally` let by does not stand for what goes on after it.
    #[test]
    fn what_fails_after_a_try_is_told_from_what_it_let_by() {
        let stale = |last: &str, leave: &str, after: &str| run(&format!("const old = n; await wait(); let u = 0; let v = 0; try {{ try {{ u = old; {leave}note(1); u = 0; v = {last} }} {after}; note(2) }} catch (e) {{ n := v + 1 }}"), (1000, 1000), |found, _| found.iter().any(|f| f.code == Code::StaleWriteBack));
        for after in ["finally { k := 1 }", "catch (e: Lost) { k := 1 }", "catch (e: Lost) { k := 1 } finally { k := 2 }"] {
            for leave in ["", "if (c) { return }; "] {
                assert_eq!((stale("old", leave, after), stale("0", leave, after)), (true, false), "{leave}{after}");
            }
        }
    }
    /// A taint says only that a read is old; `from` says when it was made.
    #[test]
    fn an_old_read_keeps_the_moment_it_was_made_at() {
        let read = |path: &[&str], epoch| Read { k: "n".into(), path: path.iter().map(|p| p.to_string()).collect(), epoch, at: true };
        let s = State { epoch: 3, from: [("r".to_string(), vec![("n".to_string(), vec!["a".to_string()], 1), ("n".to_string(), vec!["b".to_string()], 2)])].into_iter().collect(), ..State::default() };
        assert_eq!([read(&["a", "x"], 0), read(&[], 0), read(&["c"], 0), read(&["a"], 3)].map(|r| s.moments(&r)), [vec![1], vec![1, 2], vec![0], vec![3]]);
    }
    #[test]
    fn joined_states_hold_what_each_did() {
        let read = |k: &str, path: &[&str], epoch| Read { k: k.into(), path: path.iter().map(|p| p.to_string()).collect(), epoch, at: true };
        let state = |epoch, reads: Vec<Read>| State { epoch, taint: [("v".to_string(), reads)].into_iter().collect(), written: [("n".to_string(), [vec![]].into_iter().collect())].into_iter().collect(), ..State::default() };
        let (a, b) = (state(1, vec![read("n", &[], 0)]), state(2, vec![read("k", &["x"], 2)]));
        let mut all = merge(&[&a, &b]);
        for _ in 0..3 { all = merge(&[&all, &a, &b]); }
        assert_eq!((all.written["n"].len(), all.taint["v"].len(), all.epoch), (1, 2, 2));
        assert!(all.holds(&a) && all.holds(&b) && !a.holds(&all) && !b.holds(&all));
        // an old read is not one of now
        assert!(!state(1, vec![read("n", &[], 0)]).holds(&state(1, vec![read("n", &[], 1)])));
        // and stays old where the state it is taken into passed fewer `await`s
        let mut c = state(0, vec![]);
        c.take_locals(&a);
        assert!(c.epoch == 1 && c.taint["v"][0].epoch < c.epoch);
    }
}
