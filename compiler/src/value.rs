//! MO-3. Sparse value semantics, mirrored by ref/src/value.ts. Field pairs preserve
//! source order, including integer keys. A missing entry adds no restrictions.
use serde::{Deserialize, Serialize};
use std::rc::Rc;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Effect {
    Action,
    Io,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Adapter { Call, Apply, Bind, Bound }

/// Native setup closures return accessors. A declared host factory returns
/// the raw result. A join of the two conventions cannot be bound safely.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Setup {
    Native,
    Host,
    Mixed,
}

/// A rest parameter denotes the tail of the actual argument list. Its
/// elements keep independent effects when selected by index in a helper.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged, deny_unknown_fields)]
pub enum Argument {
    One(usize),
    Tail { rest: usize },
    /// A setup helper's implicit input, resolved at its binding.
    Context { #[serde(deserialize_with = "context_key")] context: String },
}

/// An argument path, relative to the callable whose result contains it.
type Place = (usize, Argument, Vec<String>);
/// C-3: reading a field to compute a scalar needs the same substitution
/// as returning the field, without returning its value or its capabilities.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Read {
    Source(String),
    Part(Place),
    /// A value sampled inside an eager aggregate can change when another
    /// field subscribes to the same source and rebuilds the aggregate.
    Sampled { peek: String },
    /// An eager sibling watches this source. Only a sample of that
    /// same source depends on the watch when the sibling is discarded.
    Watch { watch: String },
    Answer(Box<Answer>),
}
type Answer = (Value, Actuals, Vec<String>, bool);

/// The arguments of an unresolved call. Passing the same answer twice
/// must not double its tree on every step. A number refers to a prior
/// value of this call, never to a parameter or another reference.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
enum Actual { Same(usize), Value(Box<Value>) }

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(try_from = "Vec<Actual>")]
pub struct Actuals(List<Actual>);

pub(crate) type Run = (Value, Actuals, Mode);

/// Forwarding the same ordered block of calls twice need not copy or
/// re-substitute it twice. Only fold complete, equal blocks, including
/// lexical places, origins, actuals and modes. The signature, equality,
/// traversal budgets and any positional edit still see the full sequence.
#[derive(Clone, Debug, Default)]
pub struct DeferredRuns(Option<Rc<RunBlock>>);
#[derive(Clone, Debug)]
struct RunBlock { calls: Vec<Run>, copies: usize }

impl DeferredRuns {
    pub fn period(&self) -> &[Run] { self.0.as_ref().map_or(&[], |b| &b.calls) }
    fn copies(&self) -> usize { self.0.as_ref().map_or(1, |b| b.copies) }
    pub fn len(&self) -> usize { self.period().len() * self.copies() }
    pub fn is_empty(&self) -> bool { self.0.is_none() }
    pub fn iter(&self) -> impl Iterator<Item = &Run> {
        std::iter::repeat_n(self.period(), self.copies()).flatten()
    }
    pub fn period_mut(&mut self) -> &mut [Run] {
        self.0.as_mut().map_or(&mut [], |b| &mut Rc::make_mut(b).calls)
    }
    fn repeat(&mut self, n: usize) {
        if let Some(b) = &mut self.0 { Rc::make_mut(b).copies *= n; }
    }
    fn expand(&mut self) {
        if self.copies() > 1 { *self = self.iter().cloned().collect(); }
    }
    pub fn edit(&mut self) -> &mut [Run] {
        self.expand();
        self.period_mut()
    }
    pub fn push(&mut self, call: Run) {
        self.expand();
        if let Some(b) = &mut self.0 { Rc::make_mut(b).calls.push(call); }
        else { *self = vec![call].into(); }
    }
    pub fn append_all(&mut self, other: Self) {
        if other.is_empty() { return; }
        if self.is_empty() { *self = other; return; }
        if self.period() == other.period() {
            Rc::make_mut(self.0.as_mut().unwrap()).copies += other.copies();
        } else {
            self.expand();
            Rc::make_mut(self.0.as_mut().unwrap()).calls.extend(other.into_vec());
        }
    }
    fn into_vec(mut self) -> Vec<Run> {
        self.expand();
        self.0.map(|b| Rc::unwrap_or_clone(b).calls).unwrap_or_default()
    }
    pub fn map(self, f: impl FnMut(Run) -> Run) -> Self {
        let Some(b) = self.0 else { return Self::default() };
        let b = Rc::unwrap_or_clone(b);
        Self(Some(Rc::new(RunBlock { calls: b.calls.into_iter().map(f).collect(), copies: b.copies })))
    }
}
impl From<Vec<Run>> for DeferredRuns {
    fn from(calls: Vec<Run>) -> Self {
        Self((!calls.is_empty()).then(|| Rc::new(RunBlock { calls, copies: 1 })))
    }
}
impl FromIterator<Run> for DeferredRuns {
    fn from_iter<I: IntoIterator<Item = Run>>(xs: I) -> Self { Vec::from_iter(xs).into() }
}
impl PartialEq for DeferredRuns {
    fn eq(&self, other: &Self) -> bool {
        if self.copies() == other.copies() {
            matches!((&self.0, &other.0), (Some(a), Some(b)) if Rc::ptr_eq(a, b)) || self.period() == other.period()
        } else { self.len() == other.len() && self.iter().eq(other.iter()) }
    }
}
impl Serialize for DeferredRuns {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> { s.collect_seq(self.iter()) }
}
impl<'de> Deserialize<'de> for DeferredRuns {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> { Vec::deserialize(d).map(Into::into) }
}

impl TryFrom<Vec<Actual>> for Actuals {
    type Error = &'static str;
    fn try_from(args: Vec<Actual>) -> Result<Self, Self::Error> {
        for (i, arg) in args.iter().enumerate() {
            if let Actual::Same(j) = arg {
                if !matches!(args[..i].get(*j), Some(Actual::Value(_))) { return Err("invalid repeated argument"); }
            }
        }
        Ok(Self(args.into()))
    }
}
impl From<Vec<Value>> for Actuals {
    fn from(values: Vec<Value>) -> Self {
        let mut args = Vec::with_capacity(values.len());
        for value in values {
            let same = if value.empty() { None } else { args.iter().position(|arg| matches!(arg, Actual::Value(v) if **v == value)) };
            args.push(match same { Some(j) => Actual::Same(j), None => Actual::Value(Box::new(value)) });
        }
        Self(args.into())
    }
}
impl Actuals {
    fn len(&self) -> usize { self.0.len() }
    fn unique(&self) -> impl Iterator<Item = &Value> {
        self.0.iter().filter_map(|a| match a { Actual::Value(v) => Some(&**v), _ => None })
    }
    pub fn iter(&self) -> impl Iterator<Item = &Value> {
        self.0.iter().map(|a| match a {
            Actual::Value(v) => &**v,
            Actual::Same(i) => match &self.0[*i] { Actual::Value(v) => &**v, _ => unreachable!() },
        })
    }
    fn unique_mut(&mut self) -> impl Iterator<Item = &mut Value> {
        self.0.iter_mut().filter_map(|a| match a { Actual::Value(v) => Some(&mut **v), _ => None })
    }
    pub fn map(mut self, mut f: impl FnMut(Value) -> Value) -> Self {
        for v in self.unique_mut() { *v = f(std::mem::take(v)); }
        self
    }
    fn stale(&self) -> bool {
        // Two previously different arguments can coincide after substitution.
        self.len() > 1 && self.0.iter().enumerate().any(|(i, a)| match a {
            Actual::Value(v) => !v.empty() && self.0[..i].iter().any(|b| matches!(b, Actual::Value(w) if v == w)),
            Actual::Same(j) => matches!(&self.0[*j], Actual::Value(v) if v.empty()),
        })
    }
    fn normalized(self) -> Self {
        if self.stale() { Self::from(self.expand()) } else { self }
    }
    pub fn expand(self) -> Vec<Value> {
        let mut values: Vec<Value> = Vec::with_capacity(self.0.len());
        for a in self.0 { values.push(match a { Actual::Value(v) => *v, Actual::Same(i) => values[i].clone() }); }
        values
    }
}

// A value projects a declared context, identified by its module and name (MO-9b).
fn context_key<'de, D: serde::Deserializer<'de>>(d: D) -> Result<String, D::Error> {
    let key = String::deserialize(d)?;
    if !key.contains('#') { return Err(serde::de::Error::custom("expected a context key")); }
    Ok(key)
}

/// What a value may give to call (`Value::callables`), the most last.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Callables { None, Given, Own }

/// How the enclosing body consumes a callback's answer.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Return,
    Sync,
    Await,
    Catch(Vec<String>),
    /// MO-10m: a JS host position typed `any`, `unknown`, a bare type parameter or another type that shows no
    /// function: the host may call what it is given, at a time its row does not say. Inert at every call (no effect,
    /// no restriction); only the `handler` proof of a native fn reads it.
    Opaque,
    /// (2026-12-21) a list method of a place whose declared type says it is the built-in (`rows.map(f)`, `rows: Row[]`):
    /// nothing of the module's runs, unless the value given there holds a function of that name. That is asked where the
    /// value is known (`Value::run_list`), as TypeScript does not check a value typed `any`. The place alone is kept:
    /// what the call is given is run by the built-in, so nested fns do not copy it at every level.
    List,
    /// (2026-12-21) what a JavaScript function answers may call the functions it was given (`compose(f, g)`,
    /// `debounce(save)`): calling the answer is then a command where one of those is, and nothing more is said of it: not
    /// when it runs, nor what becomes of its answer or its failure. So is a call an action hands its own parameters on to
    /// (`each(f, set)`), and one that stores them.
    May,
}
impl Mode {
    /// Whether no function named here is known to be called: a host's position, a list's built-in, what may be called.
    pub fn inert(&self) -> bool { matches!(self, Mode::Opaque | Mode::List | Mode::May) }
}

/// O-4a: what keeps a parameter: a named fn or action of this module, or a closure literal (by address).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum Keeper {
    S(usize),
    L(usize),
}

/// (2026-12-18) a parameter, at a field path: what of the argument given there a callable calls. `o.k()` is position 0 at
/// `["k"]`, `o()` is 0 at `[]` (all of it, and every function it holds), `o[key]()` is 0 at `["*"]` (any field). A
/// signature prints the whole parameter as its position alone, as before (`invokes([0])`), and a path as `[0,["k"]]`.
#[derive(Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct At(pub usize, pub Vec<String>);
/// The write key of a function the checker cannot follow (C-3): it may write any source.
pub const ANY_WRITE: &str = "*";
impl At {
    pub fn whole(i: usize) -> At { At(i, vec![]) }
    /// W-1a: a method name supplied by another argument to the same
    /// call. Through an adapter, move the index with the receiver. If
    /// the key was already bound or packed, keep every possible method.
    pub const KEY: &'static str = "\0key:";
    pub fn key_arg(m: &str) -> Option<usize> { m.strip_prefix(Self::KEY)?.parse().ok() }
    fn rekey(mut self, map: impl FnOnce(usize) -> Option<usize>) -> At {
        if let Some(k) = self.1.last_mut() {
            if let Some(i) = Self::key_arg(k) { *k = map(i).map_or_else(|| "*".into(), |j| format!("{}{j}", Self::KEY)); }
        }
        self
    }
    fn shifted(mut self) -> At {
        self.0 = self.0.saturating_add(1);
        self.rekey(|i| i.checked_add(1))
    }
    /// A changed argument reached through `apply` is an item of the second argument.
    fn packed(&self) -> At {
        let (i, rest, path) = self.picks();
        let at = At(1, vec![if rest { "*".into() } else { i.to_string() }]);
        if path.is_empty() { at.part(&[Self::ALL.into()]) } else { at.part(path).rekey(|_| None) }
    }
    fn after(&self, n: usize) -> Option<At> {
        (self.0 >= n || self.picks().1).then(|| At(self.0.saturating_sub(n), self.1.clone()).rekey(|i| i.checked_sub(n)))
    }
    /// The longest path kept (a path grows by one field per round where a recursive fn hands on a part of its parameter,
    /// `fn f(o) => f(o.next)`): a longer one is cut to its first steps and `ALL` (more is taken as called, never less).
    pub const DEEPEST: usize = 8;
    /// (2026-12-21) in a path: what stands there, given to a JavaScript function that answers it. Only what calling it does
    /// is known of the answer (`callable_part`): it may be a copy, so not where it is shared or what it was read from.
    pub const GIVEN: &'static str = "\0given";
    /// What calling a function answers, in a path (`o.get()()` calls 0 at `["get", "()"]`).
    pub const ANSWER: &'static str = "()";
    /// (2026-12-19) last in a path: all that is there, at any depth, and all that calling any of it answers. What a function
    /// not known here may do with what it is given (`o(f)` calls `f` at `["**"]`).
    pub const ALL: &'static str = "**";
    /// (2026-12-19) first in a path: not the argument at the position, but each one from it on (a rest parameter).
    pub const REST: &'static str = "...";
    /// Every argument, whole: what a function not known here may call of what it is given.
    pub fn every() -> At { At(0, vec![Self::REST.into(), Self::ALL.into()]) }
    /// A path read from the rest parameter at position `i`: `gs[1]` is the argument `i + 1`.
    pub fn of_rest(i: usize, path: &[String]) -> At {
        let on = |p: &[String]| At(i, std::iter::once(Self::REST.to_string()).chain(p.iter().cloned()).collect());
        match path.split_first() {
            None => on(&[]),
            Some((k, p)) => match k.parse::<usize>() {
                Ok(n) => At(i + n, p.to_vec()),
                Err(_) if k == "*" => on(p),
                Err(_) => on(&[Self::ALL.into()]),
            },
        }
    }
    /// The position, whether each argument from it on is meant, and the path into it.
    pub fn picks(&self) -> (usize, bool, &[String]) {
        match self.1.split_first() { Some((k, p)) if k == Self::REST => (self.0, true, p), _ => (self.0, false, &self.1) }
    }
    /// Whether the argument at `i` is meant.
    pub fn takes(&self, i: usize) -> bool {
        let (from, on, _) = self.picks();
        i == from || on && i > from
    }
    /// A part of what is meant here.
    pub fn part(&self, path: &[String]) -> At {
        At(self.0, self.1.iter().chain(path).cloned().collect()).bounded()
    }
    /// A path without its last `ALL`, and whether it had one.
    pub fn split_all(path: &[String]) -> (&[String], bool) {
        match path.split_last() { Some((k, p)) if k == Self::ALL => (p, true), _ => (path, false) }
    }
    /// The path cut to at most `n` steps, with `ALL` in place of what is cut; a step a summary's path takes that is not a
    /// field or an answer (a list method's copy, its items, a repeat) cuts it there too.
    pub fn within(mut self, n: usize) -> At {
        let cut = self.1.iter().position(|k| k.starts_with('\0') && !k.starts_with(Self::KEY) || k == Self::ALL).unwrap_or(self.1.len()).min(n);
        if cut < self.1.len() { self.1.truncate(cut); self.1.push(Self::ALL.into()); }
        self
    }
    pub fn bounded(self) -> At { self.within(Self::DEEPEST) }
    /// Whether what `self` calls includes all that `other` calls: the same parameter, and `self`'s path a prefix of
    /// `other`'s, field by field (`*` is any field), where the rest of `other`'s takes no answer (calling a function is
    /// not calling what it answers), or `self` takes all that is there.
    pub fn covers(&self, other: &At) -> bool {
        let ((a, all), (b, below)) = (Self::split_all(&self.1), Self::split_all(&other.1));
        self.0 == other.0 && a.len() <= b.len() && a.iter().zip(b).all(|(a, b)| a == b || a == "*" && b != Self::ANSWER && b != Self::REST)
            && (all || !below && !b[a.len()..].iter().any(|k| k == Self::ANSWER || k == Self::REST))
    }
    /// Adds `at` to a sorted set kept without an entry another covers; whether the set changed.
    pub fn join(set: &mut Vec<At>, at: At) -> bool {
        if set.iter().any(|x| x.covers(&at)) { return false; }
        set.retain(|x| !at.covers(x));
        set.push(at);
        set.sort_unstable();
        true
    }
}
impl Serialize for At {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        if self.1.is_empty() { self.0.serialize(s) } else { (self.0, &self.1).serialize(s) }
    }
}
impl<'de> Deserialize<'de> for At {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        #[derive(Deserialize)]
        #[serde(untagged)]
        enum Either { Whole(usize), Path(usize, Vec<String>) }
        Ok(match Either::deserialize(d)? { Either::Whole(i) => At(i, vec![]), Either::Path(i, p) => At(i, p) })
    }
}
/// O-4b: a relay, `[r, p, a]` — it calls its parameter `r` (at a field path, 2026-12-18: `[r, p, a, ["send"]]`) with its
/// parameter `a` at position `p`.
#[derive(Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct Relay { pub r: At, pub p: usize, pub a: At }
impl Serialize for Relay {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        if self.r.1.is_empty() { (self.r.0, self.p, &self.a).serialize(s) } else { (self.r.0, self.p, &self.a, &self.r.1).serialize(s) }
    }
}
impl<'de> Deserialize<'de> for Relay {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        #[derive(Deserialize)]
        #[serde(untagged)]
        enum Either { Whole(usize, usize, At), Path(usize, usize, At, Vec<String>) }
        Ok(match Either::deserialize(d)? {
            Either::Whole(r, p, a) => Relay { r: At::whole(r), p, a },
            Either::Path(r, p, a, at) => Relay { r: At(r, at), p, a },
        })
    }
}

/// A list a value holds: shared by every copy of the value until one of them changes it (2026-12-19). Values are copied
/// whole at every read of a name, and most copies are only read: copying what they held was 45% of a check's time.
#[derive(Clone, Debug)]
pub struct List<T>(Option<Rc<Vec<T>>>);
impl<T> Default for List<T> { fn default() -> Self { List(None) } }
impl<T: 'static> List<T> {
    const EMPTY: &'static Vec<T> = &Vec::new();
    pub fn is_empty(&self) -> bool { self.0.as_ref().is_none_or(|xs| xs.is_empty()) }
    fn shared(&self) -> Option<&Rc<Vec<T>>> { self.0.as_ref().filter(|v| Rc::strong_count(v) > 1) }
}
// Walking or clearing a sparse value must not materialize its absent
// lists. An ordinary DerefMut would allocate or copy every one of them.
impl<T: Clone + 'static> List<T> {
    pub fn iter_mut(&mut self) -> std::slice::IterMut<'_, T> {
        match &mut self.0 {
            Some(xs) => Rc::make_mut(xs).iter_mut(),
            None => [].iter_mut(),
        }
    }
    pub fn clear(&mut self) { self.0 = None; }
    // Most populated rows have a single fact.
    pub fn push(&mut self, item: T) {
        if let Some(xs) = &mut self.0 { Rc::make_mut(xs).push(item); }
        else { self.0 = Some(Rc::new(vec![item])); }
    }
    pub fn append_all(&mut self, other: Self) {
        if self.is_empty() { *self = other; }
        else if !other.is_empty() { self.extend(other); }
    }
}
impl<T: 'static> std::ops::Deref for List<T> {
    type Target = Vec<T>;
    fn deref(&self) -> &Vec<T> { self.0.as_deref().unwrap_or(Self::EMPTY) }
}
impl<T: Clone + 'static> std::ops::DerefMut for List<T> {
    fn deref_mut(&mut self) -> &mut Vec<T> { Rc::make_mut(self.0.get_or_insert_default()) }
}
impl<T: PartialEq + Clone + 'static> List<T> {
    /// Stable union. Keep an already distinct list when it can stand
    /// alone, and copy only the missing facts from a shared list.
    fn include(&mut self, other: Self) {
        if other.is_empty() || matches!((&self.0, &other.0), (Some(a), Some(b)) if Rc::ptr_eq(a, b)) { return; }
        if self.is_empty() && other.iter().enumerate().all(|(i, x)| !other[..i].contains(x)) {
            *self = other;
        } else if other.shared().is_some() {
            for x in &other { if !self.contains(x) { self.push(x.clone()); } }
        } else {
            for x in other { if !self.contains(&x) { self.push(x); } }
        }
    }
}
impl<T: PartialEq + 'static> PartialEq for List<T> {
    #[inline(always)]
    fn eq(&self, other: &Self) -> bool {
        match (&self.0, &other.0) {
            (None, None) => true,
            (Some(a), Some(b)) => Rc::ptr_eq(a, b) || a == b,
            (Some(xs), None) | (None, Some(xs)) => xs.is_empty(),
        }
    }
}
impl<T> From<Vec<T>> for List<T> { fn from(xs: Vec<T>) -> Self { List((!xs.is_empty()).then(|| Rc::new(xs))) } }
impl<T> FromIterator<T> for List<T> { fn from_iter<I: IntoIterator<Item = T>>(xs: I) -> Self { Vec::from_iter(xs).into() } }
impl<T: Clone> IntoIterator for List<T> {
    type Item = T;
    type IntoIter = std::vec::IntoIter<T>;
    fn into_iter(self) -> Self::IntoIter { self.0.map(Rc::unwrap_or_clone).unwrap_or_default().into_iter() }
}
impl<'a, T: 'static> IntoIterator for &'a List<T> {
    type Item = &'a T;
    type IntoIter = std::slice::Iter<'a, T>;
    fn into_iter(self) -> Self::IntoIter { self.iter() }
}
impl<'a, T: Clone + 'static> IntoIterator for &'a mut List<T> {
    type Item = &'a mut T;
    type IntoIter = std::slice::IterMut<'a, T>;
    fn into_iter(self) -> Self::IntoIter { self.iter_mut() }
}
impl<T: Serialize + 'static> Serialize for List<T> {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> { (**self).serialize(s) }
}
impl<'de, T: Deserialize<'de>> Deserialize<'de> for List<T> {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> { Vec::deserialize(d).map(Into::into) }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Value {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub effect: Option<Effect>,
    /// MO-8l (2026-12-22): with `effect` io: only this generated draft says so, for want of a decision.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub undecided: Option<Box<str>>,
    /// AC-1h: an action whose launch holds the caller's writes until its work ends
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub awaits: bool,
    /// Loss of callable precision at an analysis bound. A caller must
    /// assume this value can keep any of its arguments.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub opaque: bool,
    /// (2026-12-18, follow-ups 3) with `opaque`: every opaque part here is a value typed by a bare type parameter (`op: T`),
    /// which TypeScript checks against each type it is given to (rx-tsc); at a parameter declared as data it is therefore
    /// data (`data_part`). Opacity of any other kind (a parameter untyped or typed `any`, an analysis bound) clears it
    /// (`absorb_opaque`): such a value may be anything there.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub checked: bool,
    /// (2026-12-19) of an export only: TypeScript's type of it, or of what calling it answers, is or may hold `any`, which a
    /// type parameter inferred from it then is (`untyped`). No value made from it is so marked.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub any: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub pending: bool,
    #[serde(skip_serializing_if = "List::is_empty")]
    pub fails: List<String>,
    #[serde(skip_serializing_if = "List::is_empty")]
    pub rejects: List<String>,
    /// C-3: module sources written by this callable, by declaration identity.
    #[serde(skip_serializing_if = "List::is_empty")]
    pub writes: List<String>,
    /// Sources read to compute this value, including selected arguments.
    #[serde(skip_serializing_if = "List::is_empty")]
    pub reads: List<Read>,
    /// IO-2 (2026-12-21): the sources this value was read from, each its declaration identity and the path read, where a
    /// function there may be one given from elsewhere (an exported action's parameter, stored): calling it calls what is
    /// given there. Discharged, as `inputs` are, where it is called (`given.rs`).
    #[serde(skip_serializing_if = "List::is_empty", deserialize_with = "decode_cycles")]
    pub sources: List<Vec<String>>,
    /// IO-2 (2026-12-21): where calling this stores a part of an argument: the source and the path in it, or `CALLED` and
    /// its name where that is called while something is computed.
    /// Of a call's effects: what it stored that is a command, `At(0)` one that calls a command, `At(1)` an action.
    #[serde(skip_serializing_if = "List::is_empty", deserialize_with = "decode_stores")]
    pub stores: List<(At, Vec<String>)>,
    /// W-1a, MO-10i: a draft position, or a path ending in a possible array mutator.
    /// Preserve the receiver until the call: `add({ tags: rows })` changes rows, but
    /// `add({ tags: [...rows] })` changes a copy.
    #[serde(skip_serializing_if = "List::is_empty")]
    pub mutates: List<At>,
    /// O-4a: zero-based argument positions kept beyond the call, for as long as what made the function lives
    #[serde(skip_serializing_if = "List::is_empty")]
    pub keeps: List<At>,
    /// O-4b: receiver argument, receiver slot, forwarded argument.
    #[serde(skip_serializing_if = "List::is_empty")]
    pub relays: List<Relay>,
    /// C-3 (2026-12-17): zero-based argument positions it calls before the call ends (not a handler it hands on): what
    /// is given there runs, and writes, as part of the caller's run.
    #[serde(skip_serializing_if = "List::is_empty")]
    pub invokes: List<At>,
    /// Callback arguments whose dispatch-only currentTarget is read, and
    /// trigger arguments which may reach such a callback after dispatch.
    #[serde(skip_serializing_if = "List::is_empty")]
    pub transient: List<usize>,
    #[serde(skip_serializing_if = "List::is_empty")]
    pub delayed: List<usize>,
    /// O-4a: zero-based argument positions kept beyond what made the function (a module source, a provision)
    #[serde(skip_serializing_if = "List::is_empty")]
    pub escapes: List<At>,
    /// R-f-6 / EF-7b (2026-12-14): where calling this function hands the host a callback whose answer it discards (an
    /// argument position and a field path into it, `[]` for the whole argument): a rejecting action given there escapes.
    /// Read on a callee's `result`, as its own `runs` are; through aliases, an `.rx` hook's answer and a signature.
    #[serde(skip_serializing_if = "List::is_empty")]
    pub voids: List<(usize, Vec<String>)>,
    /// 2026-12-14 (review P1): where some callee this value may be reads the callback's answer — a union member, an
    /// intersection part, the other branch of a choice. `voids` stays the possible drop (rejection checking); the answer
    /// is erased only where no position here says it is read.
    #[serde(skip_serializing_if = "List::is_empty")]
    pub answered: List<(usize, Vec<String>)>,
    /// R-f-6a (2026-12-16): where its type says nothing of a function it may be given (`any`, `unknown`, a bare type
    /// parameter), in what a callback answers ("()") too. The reference's `loose`.
    #[serde(skip_serializing_if = "List::is_empty")]
    pub loose: List<(usize, Vec<String>)>,
    /// MO-10g (2026-12-14): where calling this function hands the host a callback it calls later, outside any computation
    /// (`handler`, on the type or the alias it names): a closure written there is a handler's, and may write.
    #[serde(skip_serializing_if = "List::is_empty")]
    pub handlers: List<(usize, Vec<String>)>,
    /// R-f-6 (2026-12-15): calling it answers a promise whose failure its row declares (`rejects(…)` on a JS row): dropping
    /// that promise drops a failure the row says happens, as for an action that declares `rejects(…)`. Kept through every
    /// shape the summary follows (an item, a field, a copy, a callback's answer), so `[save][0]`, `[save].slice()[0]` and
    /// `fns.map(x => x)[0]` are the command itself.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub rejecting: bool,
    /// R-f-6 (2026-12-16): this is the promise a function that rejects answered: what answers it rejects too. The
    /// reference's `rejected`.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub rejected: bool,
    /// EF-5a: this result undoes a subscription. A function's result carries
    /// the obligation across aliases, argument substitution and signatures.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub disposer: bool,
    /// A disposer supplied by an explicit host ownership contract.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub cleanup: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub owned: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub renders: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub instantiates: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub setup: Option<Setup>,
    /// Provider keys required at a returned factory's binding.
    #[serde(skip_serializing_if = "List::is_empty")]
    pub needs: List<String>,
    #[serde(skip_serializing_if = "List::is_empty")]
    pub args: List<Place>, // enclosing call depth, argument index, path
    #[serde(skip_serializing_if = "List::is_empty")]
    pub promise: List<String>, // rejection classes when this value is a promise
    #[serde(skip_serializing_if = "List::is_empty")]
    pub adapters: List<(Value, Vec<Value>, Adapter)>,
    #[serde(skip_serializing_if = "DeferredRuns::is_empty")]
    pub runs: DeferredRuns,
    #[serde(skip_serializing_if = "List::is_empty")]
    pub answers: List<Answer>,
    /// Lengths of the ordered rows in each source alternative. Empty for
    /// a single body. Only needed while solving, never an exported fact.
    #[serde(skip)]
    pub blocks: List<[usize; 3]>,
    /// Paths through fields, array items and method results that lead back to this node.
    #[serde(skip_serializing_if = "List::is_empty", deserialize_with = "decode_cycles")]
    pub cycles: List<Vec<String>>,
    #[serde(skip_serializing_if = "List::is_empty")]
    pub fields: List<(String, Value)>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result: Option<Box<Value>>,
    /// Local prop/context origins are discharged by the application pass.
    #[serde(skip)]
    pub inputs: List<(usize, Vec<String>)>,
    /// Local callable identities for write and capture analysis. Never serialized.
    #[serde(skip)]
    pub local: List<Keeper>,
    /// W-1a (2026-12-15): the shared values this value may be itself — the same object, not a copy — each the checker's
    /// symbol of the place (its text, as a message names it, is made only when a rule reports it), and whether it is a JS
    /// module's value (changed in place only while a computation runs is refused)
    /// rather than reactive state (never changed in place). Kept through aliases, fields and items (`[roles][0]`,
    /// `({ roles }).roles`), a function's answer (`pick(src)`) and a callback's (`xs.map(x => x)[0]`); a copy keeps them on
    /// its items only (`[...roles]`, `{ ...o }`, `roles.slice()`). Local, like `inputs`: never in a signature.
    #[serde(skip)]
    pub origins: List<(usize, bool)>,
    /// W-1a (2026-12-15): a copy's fields it does not know by name (`{ ...cfg }` for an opaque `cfg`): each is a field of the
    /// shared value — except the keys written after the copy (`{ ...cfg, list: [] }`, the third member), which override it.
    #[serde(skip)]
    pub rest_origins: List<(usize, bool, Vec<String>)>,
    /// W-1a (2026-12-15, review): `origins` as a signature carries them — whether each is a JS module's value, never which
    /// place it is — so an importer still knows that `getRoles()` (`export fn getRoles() => roles`) is a shared value.
    /// `public` makes them; the importer turns them back into `origins` of its own import (`localized`).
    #[serde(skip_serializing_if = "List::is_empty")]
    pub shares: List<bool>,
    /// `rest_origins` as a signature carries them (`export fn getCfg() => ({ ...cfg })`).
    #[serde(skip_serializing_if = "List::is_empty")]
    pub copies: List<(bool, Vec<String>)>,
    /// C-3, O-4b (2026-12-18, follow-ups 3): the argument positions this function declares as data (`TypeScope::data`):
    /// what is given there reaches its `result` as `data_part` gives it — a value of a type parameter (`checked`) is not
    /// opaque there, as TypeScript checks it against the declared type. Set only with a
    /// `result` (it binds that result's places); a join keeps a position only where every member with a result declares it.
    #[serde(skip_serializing_if = "List::is_empty")]
    pub data: List<usize>,
}

/// W-1a (2026-12-15, third review): one entry per shared value in `rest_origins`. A field `k` of the value is the shared
/// value's unless `k` is in the entry's `except`; two entries for one origin (the arms of a choice, `on ? { ...a, k: [] } :
/// a`) give it for `k` unless *both* except `k`, so they are one entry whose `except` is the intersection — exactly, not
/// an approximation (`select` asks only that, and `set_field` adds a key to every entry, which commutes with it). Kept as
/// a list per entry, the arms of a chain of `n` choices made 2^n entries (spec/14-analysis.md §5).
fn add_rest(rest: &mut Vec<(usize, bool, Vec<String>)>, (w, module, except): (usize, bool, Vec<String>)) {
    match rest.iter_mut().find(|(w2, m2, _)| *w2 == w && *m2 == module) {
        Some((_, _, kept)) => kept.retain(|k| except.contains(k)),
        None => rest.push((w, module, except)),
    }
}

/// Where `Value::reached` met a value: how many calls out from the first (a place `level` out is its own parameter's), whether
/// what calling it answers is called too, and whether a call runs it (or the first value holds it).
#[derive(Clone, Copy)]
pub struct Met { pub level: usize, pub all: bool, pub runs: bool }

/// The bound on a record's or a list's summary (2026-12-15, signature size): at most `MAX_NODES` nodes (fields, nested) in a
/// signature, `LOCAL_NODES` inside the module (2026-12-15, soundness round: the bound is the export's, not a module's own
/// reading — 256 there made a local record of 255 commands one `*`; 512, not more: the bound is paid each time the module
/// reads a record, `{ x: a, y: a }` 64 deep within bounds.ts's 200 ms; a wider record keeps its own keys whatever the
/// bound). A larger one keeps its fields to the deepest level that
/// fits, and each node there holds what is below it under a recursive `*` (a `*` cycle: any field read below it, at any
/// depth, is any of them — a may-fact kept at every depth, a path lost; a flat `*` lost the facts two levels down:
/// `nest().bad.run` of a record of 130 `{ run, id }`). Its own keys are always kept (the allowance is at least what the
/// record's keys and one node each below take): unrelated fields never merge a field with another. `{ x: a, y: a }` nested
/// n deep was 2^n nodes, in the checker and in a signature. Deterministic, and the reference's `bounded`, node for node.
pub const MAX_NODES: usize = 256;
pub const LOCAL_NODES: usize = 512;
// A deferred call can hold earlier calls in several arguments, even
// when the list/record tree is tiny. Bound this work independently.
pub const CALL_LIMIT: usize = 2048;

impl Value {
    pub fn calls_fit(&self) -> bool {
        fn fits(v: &Value, left: &mut usize) -> bool {
            let calls = v.runs.len() + v.answers.len() + v.adapters.len()
                + v.reads.iter().filter(|r| matches!(r, Read::Answer(_))).count();
            if calls > *left { return false; }
            *left -= calls;
            // Each closure in a record has a separate invocation. A wide
            // table of unrelated commands does not expand a single call.
            if v.fields.iter().any(|(_, f)| !fits(f, left)) || v.result.as_ref().is_some_and(|r| !r.calls_fit()) { return false; }
            if calls == 0 { return true; }
            {
                let before = *left;
                if !v.runs.period().iter().all(|(f, a, _)| fits(f, left) && a.unique().all(|x| fits(x, left))) { return false; }
                let extra = (before - *left) * (v.runs.copies() - 1);
                if extra > *left { return false; }
                *left -= extra;
            }
            let mut check = |f: &Value, a: &Actuals| fits(f, left) && a.unique().all(|x| fits(x, left));
            v.answers.iter().all(|(f, a, ..)| check(f, a))
                && v.reads.iter().all(|r| match r { Read::Answer(a) => check(&a.0, &a.1), _ => true })
                && v.adapters.iter().all(|(f, a, _)| fits(f, left) && a.iter().all(|x| fits(x, left)))
        }
        let mut left = CALL_LIMIT;
        fits(self, &mut left)
    }
    fn nodes(&self) -> usize { 1 + self.fields.iter().map(|(_, f)| f.nodes()).sum::<usize>() }
    pub(crate) fn height(&self) -> usize { self.fields.iter().map(|(_, f)| 1 + f.height()).max().unwrap_or(0) }
    pub(crate) fn nodes_cut(&self, k: usize) -> usize {
        if k == 0 { 1 + usize::from(!self.fields.is_empty()) } else { 1 + self.fields.iter().map(|(_, f)| f.nodes_cut(k - 1)).sum::<usize>() }
    }
    /// O-4b, C-3 (2026-12-18): what a value's fields and items hold, at any depth, joined: each function that calling a
    /// part of it may call. The tree is already bounded (`LOCAL_NODES`, `MAX_NODES`), so this reads it whole; it replaced
    /// four `select("*")` steps, past which a callback five levels down was not seen. `opaque` is kept, as `select` keeps it.
    pub fn held(&self) -> Value {
        let mut out = Self::below(self.fields.clone().to_vec(), false);
        out.absorb_opaque(self.opaque, self.checked);
        out
    }
    /// Whether a part of this value is opaque and `checked`.
    pub fn some_checked(&self) -> bool {
        self.checked || self.fields.iter().any(|(_, f)| f.some_checked()) || self.result.as_ref().is_some_and(|r| r.some_checked())
            || self.runs.period().iter().any(|(t, a, _)| t.some_checked() || a.unique().any(Self::some_checked)) || self.answers.iter().any(|(t, a, ..)| t.some_checked() || a.unique().any(Self::some_checked))
    }
    /// (2026-12-18, follow-ups 3) this value with no opacity `checked`, at any depth: what a call answers where a type
    /// argument written there is not data (`holder<any>()`), so that its type parameters are not checked.
    pub fn unchecked(mut self) -> Self {
        self.checked = false;
        self.fields = std::mem::take(&mut self.fields).into_iter().map(|(k, f)| (k, f.unchecked())).collect();
        self.result = self.result.take().map(|r| Box::new(r.unchecked()));
        self.runs = std::mem::take(&mut self.runs).map(|(t, a, m)| (t.unchecked(), a.map(Self::unchecked), m));
        self.answers = std::mem::take(&mut self.answers).into_iter().map(|(t, a, p, w)| (t.unchecked(), a.map(Self::unchecked), p, w)).collect();
        self.adapters = std::mem::take(&mut self.adapters).into_iter().map(|(t, a, k)| (t.unchecked(), a.into_iter().map(Self::unchecked).collect(), k)).collect();
        self
    }
    /// Another value's opacity, joined into this one's: opaque where either is, `checked` only where every opaque part is.
    pub fn absorb_opaque(&mut self, opaque: bool, checked: bool) {
        if !opaque { return; }
        self.checked = if self.opaque { self.checked && checked } else { checked };
        self.opaque = true;
    }
    /// `held`, one part at a time: each node below this one, its own facts without its fields, `opaque` where it or a
    /// node above it is (as `select` passes it down). A keeper's lifetime is then its own, never the shortest of
    /// unrelated parts beside it.
    pub fn each_held(&self, f: &mut dyn FnMut(Value)) {
        let mut stack: Vec<(Value, bool, bool)> = self.fields.iter().rev().map(|(_, c)| (c.clone(), self.opaque, self.checked)).collect();
        while let Some((mut node, above, checked)) = stack.pop() {
            let fields = std::mem::take(&mut node.fields);
            node.absorb_opaque(above, checked);
            let (opaque, checked) = (node.opaque, node.checked);
            if !node.empty() { f(node); }
            stack.extend(fields.into_iter().rev().map(|(_, c)| (c, opaque, checked)));
        }
    }
    /// C-3: each value that calling this one runs before the call ends, itself and what its fields hold first (a record or
    /// list called whole is each thing it holds), as `result.runs` says (a host's `opaque` positions left out): a target
    /// known here runs the arguments it calls (`invokes`), and one that is not (a parameter's place, what calling one
    /// answers) every argument, with all that calling it answers. `all`: what calling this value answers is called too
    /// (`At::ALL`). The tree is finite and bounded; a path chosen in a recursive value (`cycles`) grows it, so the walk
    /// has a budget, past which the rest is opaque.
    pub fn reached(&self, all: bool, f: &mut dyn FnMut(&Value, Met)) {
        fn go(v: &Value, m: Met, left: &mut usize, f: &mut dyn FnMut(&Value, Met)) {
            if *left == 0 { return f(&Value { opaque: true, ..Value::default() }, m); }
            *left -= 1;
            f(v, m);
            for (_, c) in &v.fields { go(c, m, left, f); }
            for (t, args, kind) in &v.adapters {
                if *kind == Adapter::Bind { continue; }
                go(t, m, left, f);
                for a in args { go(a, Met { all: true, ..m }, left, f); }
            }
            if m.all { for (_, args, ..) in &v.answers { for a in args.unique() { go(a, m, left, f); } } }
            let Some(r) = &v.result else { return };
            let run = Met { level: m.level + 1, all: false, runs: true };
            for (t, args, mode) in r.runs.iter() {
                if mode.inert() { continue; }
                go(t, run, left, f);
                if t.opaque || !t.args.is_empty() || !t.answers.is_empty() {
                    for a in args.unique() { go(a, Met { all: true, ..run }, left, f); }
                    continue;
                }
                for at in &t.invokes {
                    let (from, on, path) = at.picks();
                    let (path, all) = At::split_all(path);
                    for a in args.iter().skip(from).take(if on { args.len() } else { 1 }) { go(&a.select_path(path), Met { all, ..run }, left, f); }
                }
            }
            if m.all { go(r, Met { level: m.level + 1, ..m }, left, f); }
        }
        go(self, Met { level: 0, all, runs: false }, &mut 4096, f);
    }
    /// A scalar operand contributes its dependencies. Retain a deferred
    /// callback only when the scalar consumes its result. A forwarded result
    /// already carries that call, with its selected path.
    pub fn read_from(&mut self, child: &Self) {
        self.read_inputs(child);
        for a in &child.answers {
            if self.answers.contains(a) { continue; }
            let r = Read::Answer(Box::new(a.clone()));
            if !self.reads.contains(&r) { self.reads.push(r); }
        }
    }
    /// Consuming a scalar reads even a bare parameter. An argument
    /// passed to another function instead follows that function's uses.
    pub fn read_operand(&mut self, child: &Self) {
        self.read_from(child);
        for p in &child.args {
            let r = Read::Part(p.clone());
            if !self.reads.contains(&r) { self.reads.push(r); }
        }
    }
    pub fn read_inputs(&mut self, child: &Self) {
        self.reads.include(child.reads.clone());
    }
    pub fn without_reads(mut self) -> Self {
        self.reads = List::default();
        self
    }
    pub fn read_selection(&mut self) {
        for p in self.args.iter().filter(|p| !p.2.is_empty()) {
            // A selection inherits its receiver's reads. Keep only the
            // deepest paths in the same frame, including any sample steps.
            let below = |q: &Place, r: &Place| q.0 == r.0 && q.1 == r.1 && q.2.starts_with(&r.2);
            if self.reads.iter().any(|r| matches!(r, Read::Part(q) if below(q, p))) { continue; }
            self.reads.retain(|r| !matches!(r, Read::Part(q) if below(p, q)));
            self.reads.push(Read::Part(p.clone()));
        }
    }
    /// Reading the callee already accounted for any peek. Calling it
    /// uses the same property names as an ordinary call.
    pub fn target(mut self) -> Self {
        if self.args.iter().any(|a| a.2.iter().any(|k| k == SAMPLE)) {
            for (_, _, p) in &mut self.args { p.retain(|k| k != SAMPLE); }
        }
        let plain = |k: &String| k != SAMPLE && k != SNAPSHOT;
        if self.answers.iter().any(|a| !a.2.iter().all(plain)) {
            for (_, _, p, _) in &mut self.answers { p.retain(plain); }
        }
        self.without_reads()
    }
    /// Selection inherits the containing value's reads. Store them once,
    /// outside the fields which would otherwise repeat them. Stop at a
    /// getter: its later read survives a snapshot of the container.
    pub fn factor_reads(&mut self) {
        fn trim(v: &mut Value, inherited: &[Read]) {
            if v.fields.is_empty() { return; }
            for (key, child) in &mut v.fields {
                if key.starts_with(GET) { continue; }
                if !child.reads.is_empty() { child.reads.retain(|r| !inherited.contains(r)); }
                trim(child, inherited);
            }
            v.fields.retain(|(_, child)| !child.empty());
        }
        if !self.reads.is_empty() && !self.fields.is_empty() {
            let shared = self.reads.clone();
            trim(self, &shared);
        }
    }
    pub fn snapshot(&mut self, sampled: bool) {
        let mark = |path: &mut Vec<String>| {
            if !path.last().is_some_and(|k| k == SNAPSHOT) { path.push(SNAPSHOT.into()); }
        };
        let sample = |p: &mut Place| {
            let path = std::mem::take(&mut p.2);
            for k in path {
                if k != SAMPLE { p.2.extend([SAMPLE.into(), k]); }
            }
        };
        if sampled {
            self.read_selection();
            self.args.iter_mut().for_each(sample);
        }
        let reads = std::mem::take(&mut self.reads);
        if sampled {
            // Sampling happens in the callee. The caller already evaluated
            // its arguments, even for `peek(p.x + 1)` or `peek(p.x ? t : f)`.
            for read in reads {
                let read = match read {
                    Read::Source(peek) => Read::Sampled { peek },
                    Read::Watch { .. } => continue,
                    Read::Part(mut p) => { sample(&mut p); Read::Part(p) }
                    Read::Answer(mut a) => { mark(&mut a.2); Read::Answer(a) }
                    r => r,
                };
                if !self.reads.contains(&read) { self.reads.push(read); }
            }
        }
        for (_, _, path, _) in &mut self.answers { mark(path); }
        for (k, v) in &mut self.fields { if !k.starts_with(GET) { v.snapshot(sampled); } }
    }
    /// RG-6d: reads and callback answers are delayed together. Keep the
    /// distinction on the field edge, even when an eager record can also
    /// supply this field. Other rules see the ordinary property names.
    pub fn members(&self) -> impl Iterator<Item = (&str, &Self)> {
        self.fields.iter().map(|(k, v)| (k.strip_prefix(GET).unwrap_or(k), v))
    }
    fn sampled(&self) -> bool {
        let marked = |path: &[String]| path.iter().any(|k| k == SNAPSHOT || k == SAMPLE);
        self.reads.iter().any(|r| match r {
            Read::Sampled { .. } => true,
            Read::Answer(a) => marked(&a.2),
            Read::Part(p) => marked(&p.2),
            _ => false,
        }) || self.answers.iter().any(|a| marked(&a.2))
            || self.fields.iter().any(|(k, v)| !k.starts_with(GET) && v.sampled())
    }
    /// Walk eager data only. Getters and closures start their own computation.
    fn eager<'a>(&'a self, f: &mut impl FnMut(&'a Self)) {
        f(self);
        for (k, v) in &self.fields { if !k.starts_with(GET) { v.eager(f); } }
    }
    fn watch(&mut self, v: &Self) {
        let mut add = |mut r: Read| {
            let path = match &mut r {
                Read::Source(k) => { r = Read::Watch { watch: std::mem::take(k) }; None }
                Read::Watch { .. } => None,
                Read::Sampled { .. } => return,
                Read::Part(p) => Some(&mut p.2),
                Read::Answer(a) => Some(&mut a.2),
            };
            if let Some(path) = path {
                if path.last().is_some_and(|k| k == SNAPSHOT) { return; }
                if !path.last().is_some_and(|k| k == WATCH) { path.push(WATCH.into()); }
            }
            if !self.reads.contains(&r) { self.reads.push(r); }
        };
        v.eager(&mut |x| {
            for r in &x.reads { add(r.clone()); }
            for a in &x.answers { add(Read::Answer(Box::new(a.clone()))); }
        });
    }
    pub fn data_reads<'a>(&'a self, f: &mut dyn FnMut(&'a String)) {
        let mut watched = std::collections::HashSet::new();
        let mut sampled = vec![];
        self.eager(&mut |x| for r in &x.reads {
            match r {
                Read::Source(k) => f(k),
                Read::Watch { watch } => { watched.insert(watch); }
                Read::Sampled { peek } => sampled.push(peek),
                _ => {}
            }
        });
        for k in sampled { if watched.contains(k) { f(k); } }
    }
    /// What the fields hold, at any depth, joined (each node's own facts, its fields taken apart: no subtree is copied).
    fn below(fields: Vec<(String, Value)>, alternatives: bool) -> Value {
        let mut acc = Value::default();
        for (_, mut c) in fields {
            let sub = std::mem::take(&mut c.fields);
            if !c.empty() { acc.join_with(c, alternatives); }
            if !sub.is_empty() { acc.join_with(Self::below(sub.to_vec(), alternatives), alternatives); }
        }
        acc
    }
    fn cut(&mut self, k: usize, alternatives: bool) {
        if self.fields.is_empty() { return; }
        if k > 0 { for (_, f) in &mut self.fields { f.cut(k - 1, alternatives); } return; }
        let mut acc = Self::below(std::mem::take(&mut self.fields), alternatives);
        if !acc.empty() {
            acc.join(Value { cycles: vec![vec!["*".into()]].into(), ..Value::default() });
            self.fields.push(("*".into(), acc));
        }
    }
    /// Inflationary source iteration. Start with the longest observable
    /// argument path and shorten it only as required by the field bound.
    pub(crate) fn widen_held(&mut self, next: Value) {
        self.join_with(next, true);
        let mut depth = At::DEEPEST;
        while depth > 1 && self.nodes_cut(depth) > LOCAL_NODES { depth -= 1; }
        self.cut(depth, true);
        self.cut_results(At::DEEPEST);
    }

    // A result starts another field tree. At the frontier join the
    // callable facts of the suffix and make both selection and invocation
    // return those facts again. Never move a place across its binder or
    // turn a deferred call into an eager one. Such trees still have to
    // fit the independent held/call budgets.
    fn cut_results(&mut self, left: usize) {
        if left == 0 {
            let mut flat = Self::default();
            let mut reads = Self::default();
            let mut work = vec![(&*self, false)];
            while let Some((v, nested)) = work.pop() {
                if v.row_sizes() != [0; 3] || !v.args.is_empty()
                    || v.reads.iter().any(|r| matches!(r, Read::Part((1.., ..)) | Read::Answer(_))) { return; }
                let mut own = v.clone();
                own.fields.clear();
                own.result = None;
                own.cycles.clear();
                // Reads of the immediately enclosing call stay under
                // exactly one binder. Repeat them on each further call.
                reads.reads.include(v.reads.iter().filter(|r| matches!(r, Read::Part(_))).cloned().collect());
                if nested { own.reads.retain(|r| !matches!(r, Read::Part(_))); }
                flat.join_with(own, true);
                work.extend(v.fields.iter().map(|(_, f)| (f, nested)));
                if let Some(r) = v.result.as_deref() { work.push((r, true)); }
            }
            if !reads.empty() { flat.result = Some(Box::new(reads)); }
            if !flat.empty() { flat.cycles = vec![vec!["*".into()], vec![RESULT.into()]].into(); }
            *self = flat;
            return;
        }
        for (_, f) in &mut self.fields { f.cut_results(left); }
        if let Some(r) = &mut self.result { r.cut_results(left - 1); }
    }
    /// Whether every part of it and what calling it answers is it again (`any_part`).
    pub fn repeats(&self) -> bool { self.cycles.iter().any(|p| p.len() == 1 && p[0] == RESULT) }
    fn repeated_result(&self) -> Option<Self> {
        if !self.repeats() { return None; }
        let mut next = self.clone();
        next.reads.retain(|r| !matches!(r, Read::Part(_)));
        Some(next)
    }
    /// Bounded inside the module (`LOCAL_NODES`).
    pub fn bounded(self) -> Self { self.bounded_at(LOCAL_NODES) }
    pub fn bounded_at(mut self, limit: usize) -> Self {
        if self.nodes() <= limit { return self; }
        let wide = limit.max(self.nodes_cut(1));
        for k in (1..=self.height()).rev() {
            if self.nodes_cut(k) <= wide { self.cut(k, false); return self; }
        }
        self.cut(0, false);
        self
    }
    /// A signature's value: bounded at `MAX_NODES`, its fields' and its result's too. The reference's `exported`.
    pub fn exported(self) -> Self {
        let mut r = self.bounded_at(MAX_NODES);
        for (_, f) in &mut r.fields { *f = std::mem::take(f).exported(); }
        if let Some(x) = r.result.take() { r.result = Some(Box::new((*x).exported())); }
        r
    }
}

/// In `Value::stores`: what is given is called while something is computed.
pub const CALLED: &str = "!";
/// In `Value::sources`: a function given from elsewhere, not known here, is called.
pub const UNKNOWN: &str = "?";
/// With `given`: what is called there may be a function given from elsewhere (`UNKNOWN`).
fn known_sources(mut xs: List<Vec<String>>, given: bool) -> List<Vec<String>> {
    if given && !xs.iter().any(|p| p[0] == UNKNOWN) { xs.push(vec![UNKNOWN.to_string()]); }
    xs
}
/// The longest path of a source read that is kept: past it, anything below.
fn short(p: &mut Vec<String>) {
    if p.len() > At::DEEPEST { p.truncate(At::DEEPEST); p.push(At::ALL.into()); }
}
/// A step on the path of a source read.
fn step(p: &mut Vec<String>, key: &str) {
    if p.last().is_some_and(|k| k == At::ALL) || p[0] == UNKNOWN || p[0] == ANY_WRITE { return; }
    p.push(key.into());
    short(p);
}
/// Many paths of the sources read (a cycle of writes makes them): each source at any path, and of many sources, any (`*`).
fn few(xs: &mut List<Vec<String>>) {
    let any = xs.iter().any(|p| p[0] == ANY_WRITE);
    if xs.len() <= 8 && !any { return; }
    let mut out: List<Vec<String>> = List::default();
    for p in &*xs { let whole = if p[0] == UNKNOWN { p.clone() } else { vec![p[0].clone(), At::ALL.into()] }; if !out.contains(&whole) { out.push(whole); } }
    if any || out.len() > 8 {
        let unknown = out.iter().any(|p| p[0] == UNKNOWN);
        out = vec![vec![ANY_WRITE.to_string()]].into();
        if unknown { out.push(vec![UNKNOWN.to_string()]); }
    }
    *xs = out;
}

/// Parameter paths joined (2026-12-15): one entry per path; two copies of the same path are one copy whose names written
/// after it are those both name (a field either copy may hold is the copy's). The reference's `argsJoin`.
fn ordinary(path: &[String]) -> bool {
    path.iter().all(|k| !k.starts_with('\0') && !matches!(k.as_str(), "**" | "call" | "apply" | "bind"))
}

fn args_add(out: &mut Vec<(usize, Argument, Vec<String>)>, x: (usize, Argument, Vec<String>)) {
    if out.contains(&x) { return; }
    if let Some(last) = x.2.last().filter(|l| l.starts_with(COPY)) {
        let head = &x.2[..x.2.len() - 1];
        if let Some(y) = out.iter_mut().find(|y| y.0 == x.0 && y.1 == x.1 && y.2.last().is_some_and(|l| l.starts_with(COPY)) && &y.2[..y.2.len() - 1] == head) {
            let mine = copy_except(last);
            let kept: Vec<String> = copy_except(y.2.last().unwrap()).into_iter().filter(|k| mine.contains(k)).collect();
            *y.2.last_mut().unwrap() = if kept.is_empty() { COPY.into() } else { format!("{COPY}{}", serde_json::to_string(&kept).unwrap()) };
            return;
        }
    }
    out.push(x);
}

/// The copy step on a parameter's path (`Value::copied`): `COPY` alone, or followed by the names written after the copy as
/// JSON (`Value::overwrite`). A signature carries it, so a helper's copy is a copy in the importer too.
pub const COPY: &str = "\0copy";
/// A selection inside `peek` samples a getter, but not ordinary data
/// the caller evaluated before the call. Retain it on that step only.
const WATCH: &str = "\0watch";
pub const SAMPLE: &str = "\0sample";
/// An untracked read of a callback's answer (C-3), replayed at substitution.
pub const SNAPSHOT: &str = "\0peek";
/// A live record has a getter for each field. Its read dependencies stay
/// separate from eager reads, even on the same field of a conditional.
const GET: &str = "\0get:";
/// An iterator's items (`Value::iterator`): read by `*` (a spread, `for … of`), by no name a program writes.
const RESULT: &str = "\0result";
pub const ITEMS: &str = "\0items";
pub fn copy_except(step: &str) -> Vec<String> {
    step.strip_prefix(COPY).filter(|t| !t.is_empty()).and_then(|t| serde_json::from_str(t).ok()).unwrap_or_default()
}

fn decode_cycles<'de, D: serde::Deserializer<'de>>(d: D) -> Result<List<Vec<String>>, D::Error> {
    let paths = Vec::<Vec<String>>::deserialize(d)?;
    if paths.iter().any(Vec::is_empty) {
        return Err(serde::de::Error::custom("empty path"));
    }
    Ok(paths.into())
}
fn decode_stores<'de, D: serde::Deserializer<'de>>(d: D) -> Result<List<(At, Vec<String>)>, D::Error> {
    let stores = Vec::<(At, Vec<String>)>::deserialize(d)?;
    if stores.iter().any(|(_, p)| p.is_empty()) { return Err(serde::de::Error::custom("empty path")); }
    Ok(stores.into())
}

impl Value {
    pub fn has_renders(&self) -> bool {
        self.renders || self.fields.iter().any(|(_, f)| f.has_renders())
    }
    pub fn has_owned(&self) -> bool {
        self.owned || self.fields.iter().any(|(_, f)| f.has_owned())
    }
    pub fn empty(&self) -> bool {
        self.args.is_empty() && self.reads.is_empty() && self.answers.is_empty() && self.only_arguments()
    }
    // Compare against an empty summary without building or dropping one.
    // Keep this exhaustive so a new kind of fact can never disappear.
    fn only_arguments(&self) -> bool {
        let Self {
            args: _, answers: _, effect: None, undecided: _, result: None, setup: None, awaits: false, opaque: false,
            checked: false, any: false, pending: false, rejecting: false, rejected: false, disposer: false,
            cleanup: false, owned: false, renders: false, instantiates: false,
            reads, sources, stores, fields, runs, origins, local, needs, writes, fails, rejects, mutates, keeps, relays, invokes,
            transient, delayed, escapes, voids, answered, loose, handlers, promise, adapters, cycles, inputs,
            rest_origins, shares, copies, data, blocks: _,
        } = self else { return false };
        reads.is_empty() && sources.is_empty() && stores.is_empty() && fields.is_empty() && runs.is_empty() && origins.is_empty() && local.is_empty()
            && needs.is_empty() && writes.is_empty() && fails.is_empty() && rejects.is_empty() && mutates.is_empty()
            && keeps.is_empty() && relays.is_empty() && invokes.is_empty() && transient.is_empty() && delayed.is_empty()
            && escapes.is_empty() && voids.is_empty() && answered.is_empty() && loose.is_empty() && handlers.is_empty()
            && promise.is_empty() && adapters.is_empty() && cycles.is_empty() && inputs.is_empty()
            && rest_origins.is_empty() && shares.is_empty() && copies.is_empty() && data.is_empty()
    }

    pub fn action() -> Self {
        Self {
            effect: Some(Effect::Action),
            ..Self::default()
        }
    }

    pub fn add(&mut self, key: String, v: Self) { self.add_with(key, v, false); }
    pub(crate) fn add_with(&mut self, key: String, v: Self, alternatives: bool) {
        if v.empty() {
            return;
        }
        if let Some((_, child)) = self.fields.iter_mut().find(|(k, _)| k == &key) {
            child.join_with(v, alternatives);
        } else {
            self.fields.push((key, v));
        }
    }

    pub fn join(&mut self, other: Self) { self.join_with(other, false); }

    fn row_sizes(&self) -> [usize; 3] { [self.adapters.len(), self.runs.len(), self.answers.len()] }

    // A choice is a set of complete bodies. In particular [f] and
    // [f,f] are distinct, even when adjacent in the flattened stream.
    // Use the public encoding for order only. Equality must also compare
    // lexical identities and origins, which never go on the wire.
    fn join_rows(&mut self, other: &mut Self, alternatives: bool) {
        let sizes = self.row_sizes();
        if other.row_sizes() == [0; 3] { return; }
        if sizes == [0; 3] {
            std::mem::swap(&mut self.blocks, &mut other.blocks);
        } else if alternatives {
            let mut rows = vec![];
            for v in [&mut *self, other] {
                let sizes = v.row_sizes();
                let mut lengths = std::mem::take(&mut v.blocks);
                // Substitution may have changed the number of calls.
                if lengths.iter().fold([0; 3], |[a,b,c], [x,y,z]| [a+x,b+y,c+z]) != sizes {
                    lengths = vec![sizes].into();
                }
                let mut adapters = std::mem::take(&mut v.adapters).into_iter();
                let mut runs = std::mem::take(&mut v.runs).into_vec().into_iter();
                let mut answers = std::mem::take(&mut v.answers).into_iter();
                for [a,b,c] in lengths {
                    let row = (adapters.by_ref().take(a).collect::<Vec<_>>(),
                        runs.by_ref().take(b).collect::<Vec<_>>(), answers.by_ref().take(c).collect::<Vec<_>>());
                    if !rows.contains(&row) { rows.push(row); }
                }
            }
            if rows.len() > 1 {
                rows.sort_by_cached_key(|row| serde_json::to_string(row).unwrap());
                self.blocks = rows.iter().map(|(a,b,c)| [a.len(), b.len(), c.len()]).collect();
            }
            for (a,b,c) in rows {
                self.adapters.append_all(a.into());
                self.runs.append_all(b.into());
                self.answers.append_all(c.into());
            }
            return;
        } else {
            self.blocks.clear();
        }
        self.adapters.append_all(std::mem::take(&mut other.adapters));
        self.runs.append_all(std::mem::take(&mut other.runs));
        self.answers.append_all(std::mem::take(&mut other.answers));
    }

    pub(crate) fn join_with(&mut self, mut other: Self, alternatives: bool) {
        if other.empty() { return; }
        self.join_rows(&mut other, alternatives);
        // (2026-12-18, follow-ups 3) the positions declared as data bind a result's places: a member without one adds none
        match (self.result.is_some(), other.result.is_some()) {
            (false, true) => self.data.clone_from(&other.data),
            (true, true) => self.data.retain(|i| other.data.contains(i)),
            _ => {}
        }
        // the draft that alone says the two together are io: one that is so by a decision, or by another draft's lack of one, says it too
        self.undecided = match (self.effect, other.effect) {
            (None, _) => other.undecided,
            (_, None) => self.undecided.take(),
            (Some(Effect::Io), Some(Effect::Io)) => self.undecided.take().zip(other.undecided).map(|(a, b)| a.min(b)),
            _ => None,
        };
        if self.effect != Some(Effect::Action) {
            self.effect = other.effect.or(self.effect);
        }
        self.awaits |= other.awaits;
        self.absorb_opaque(other.opaque, other.checked);
        self.rejecting |= other.rejecting;
        self.rejected |= other.rejected;
        self.disposer |= other.disposer;
        self.cleanup |= other.cleanup;
        self.pending |= other.pending;
        self.owned |= other.owned;
        self.renders |= other.renders;
        self.instantiates |= other.instantiates;
        self.setup = match (self.setup, other.setup) {
            (Some(a), Some(b)) if a != b => Some(Setup::Mixed),
            (a, b) => a.or(b),
        };
        self.needs.include(other.needs);
        self.fails.include(other.fails);
        self.writes.include(other.writes);
        self.reads.include(other.reads);
        self.sources.include(other.sources);
        few(&mut self.sources);
        self.stores.include(other.stores);
        self.rejects.include(other.rejects);
        self.mutates.include(other.mutates);
        self.local.include(other.local);
        self.transient.include(other.transient);
        self.delayed.include(other.delayed);
        self.relays.include(other.relays);
        self.keeps.include(other.keeps);
        for i in other.invokes {
            At::join(&mut self.invokes, i);
        }
        self.escapes.include(other.escapes);
        self.voids.include(other.voids);
        self.answered.include(other.answered);
        self.loose.include(other.loose);
        self.handlers.include(other.handlers);
        if self.args.is_empty() && other.args.len() == 1 { self.args = other.args; }
        else { for a in other.args { args_add(&mut self.args, a); } }
        self.promise.include(other.promise);
        if alternatives { self.inputs.include(other.inputs); }
        else { self.inputs.append_all(other.inputs); }
        self.origins.include(other.origins);
        for o in other.rest_origins {
            add_rest(&mut self.rest_origins, o);
        }
        self.cycles.include(other.cycles);
        self.shares.include(other.shares);
        self.join_copies(other.copies.to_vec());
        for (k, v) in other.fields {
            self.add_with(k, v, alternatives);
        }
        if let Some(v) = other.result {
            self.result.get_or_insert_with(Default::default).join_with(*v, alternatives);
        }
        if alternatives {
            // Source alternatives have no declaration order.
            if self.fields.len() > 1 { self.fields.sort_by(|a,b| a.0.cmp(&b.0)); }
            fn ordered<T: Serialize + Clone + 'static>(xs: &mut List<T>) {
                if xs.len() > 1 { xs.sort_by_cached_key(|x| serde_json::to_string(x).unwrap()); }
            }
            ordered(&mut self.fails);
            ordered(&mut self.rejects);
            ordered(&mut self.writes);
            ordered(&mut self.reads);
            ordered(&mut self.sources);
            ordered(&mut self.stores);
            ordered(&mut self.mutates);
            ordered(&mut self.keeps);
            ordered(&mut self.escapes);
            ordered(&mut self.relays);
            ordered(&mut self.args);
            ordered(&mut self.cycles);
        }
    }

    /// `F.call`, `F.apply` and `F.bind` are Function.prototype's methods read off F; run through call, apply or bind
    /// they act on that call's `this`, not on F: `F.bind.call(T, …)` is `T.bind(…)`. A bound function ignores `this`.
    /// The reference's `rethis`.
    fn rethis(mut self, this: Option<&Self>) -> Self {
        if !self.adapters.iter().any(|(_, _, k)| *k != Adapter::Bound) { return self; }
        let (bound, own): (Vec<_>, Vec<_>) = std::mem::take(&mut self.adapters).into_iter().partition(|(_, _, k)| *k == Adapter::Bound);
        self.adapters = bound.into();
        let empty = Self::default();
        for (_, _, k) in own {
            self.join(this.unwrap_or(&empty).select(match k { Adapter::Call => "call", Adapter::Apply => "apply", _ => "bind" }));
        }
        self
    }
    /// W-1a: through Function.prototype's own, include what the call's `this` changes
    /// (`same.call.call(add, null, src)`). The reference's `mutatesAt`.
    pub fn mutates_at(&self, args: &[Self], fuel: usize) -> Vec<At> {
        let mut out: Vec<_> = self.mutates.iter().cloned().collect();
        if fuel > 0 {
            for (held, prefix, kind) in &self.adapters {
                let target = if *kind == Adapter::Bound { held.clone() } else { held.clone().rethis(args.first()) };
                match kind {
                    Adapter::Call => out.extend(target.mutates_at(args.get(1..).unwrap_or(&[]), fuel - 1).into_iter().map(At::shifted)),
                    Adapter::Apply => out.extend(target.mutates_at(&[], fuel - 1).iter().map(At::packed)),
                    Adapter::Bound => {
                        let all: Vec<Self> = prefix.iter().chain(args).cloned().collect();
                        out.extend(target.mutates_at(&all, fuel - 1).iter().filter_map(|at| at.after(prefix.len())));
                    }
                    Adapter::Bind => {}
                }
            }
        }
        out.sort_unstable();
        out.dedup();
        out
    }
    /// R-f-6 (2026-12-15): whether calling this function with `args` calls one whose row declares `rejects(…)`
    /// (`rejecting`, an action that declares it): itself, or through Function.prototype's own what it runs
    /// (`save.bind(null)`, `quiet.bind.call(save, null)`). The reference's `callRejects`.
    pub fn call_rejects(&self, args: &[Self], fuel: usize) -> bool {
        if self.rejecting || (self.effect == Some(Effect::Action) && !self.rejects.is_empty()) { return true; }
        if fuel == 0 { return false; }
        // A returned closure can already have a concrete callback substituted.
        if self.result.as_ref().is_some_and(|r| r.runs.period().iter().any(|(target, actual, mode)|
            matches!(mode, Mode::Return | Mode::Sync) && target.call_rejects(&actual.clone().expand(), fuel - 1)
        )) { return true; }
        self.adapters.iter().any(|(held, prefix, kind)| {
            let target = if *kind == Adapter::Bound { held.clone() } else { held.clone().rethis(args.first()) };
            match kind {
                Adapter::Call => target.call_rejects(args.get(1..).unwrap_or(&[]), fuel - 1),
                Adapter::Apply => target.call_rejects(&[], fuel - 1),
                Adapter::Bound => target.call_rejects(&prefix.iter().chain(args).cloned().collect::<Vec<_>>(), fuel - 1),
                Adapter::Bind => false,
            }
        })
    }
    /// `select`, field by field (2026-12-18, `At`); `"()"` is what calling it answers (`result`).
    pub fn select_path(&self, path: &[String]) -> std::borrow::Cow<'_, Self> {
use std::borrow::Cow;
        let mut v = Cow::Borrowed(self);
        for k in path {
            v = Cow::Owned(if k == At::ANSWER {
                let mut r = v.result.as_deref().cloned().unwrap_or_default();
                if let Some(next) = v.repeated_result() { r.join_with(next, true); }
                // `f.bind(…)` answers `f`, bound
                for (f, given, _) in v.adapters.iter().filter(|a| a.2 == Adapter::Bind) { r.adapters.push((f.clone(), given.clone(), Adapter::Bound)); }
                r.absorb_opaque(v.opaque, v.checked);
                r
            } else {
                v.select(k)
            });
        }
        v
    }
    fn selected(&self) -> Self {
        Self {
            opaque: self.opaque,
            checked: self.checked,
            args: self.args.clone(),
            answers: self.answers.clone(),
            inputs: self.inputs.clone(),
            sources: self.sources.clone(),
            reads: self.reads.clone(),
            origins: self.origins.clone(),
            ..Self::default()
        }
    }

    pub fn select(&self, key: &str) -> Self {
        let mut out = self.selected();
        for (w, module, except) in &self.rest_origins {
            let o = (*w, *module);
            if (key == "*" || !except.iter().any(|k| k == key)) && !out.origins.contains(&o) { out.origins.push(o); }
        }
        // Defer symbolic receivers to substitution. A plain object can have unrelated fields named call, apply or
        // bind. Kept for an inert function too (`calm.bind`): run through call it acts on another
        // (`calm.bind.call(log)`, `rethis`).
        if matches!(key, "call" | "apply" | "bind") {
            let kind = match key { "call" => Adapter::Call, "apply" => Adapter::Apply, _ => Adapter::Bind };
            let mut target = self.clone();
            target.args.clear();
            target.answers.clear();
            out.adapters.push((target, vec![], kind));
            if !self.mutates.is_empty() {
                out.mutates = if kind == Adapter::Apply { self.mutates.iter().map(At::packed).collect() } else { self.mutates.iter().cloned().map(At::shifted).collect() };
            }
            out.owned = kind == Adapter::Bind && self.owned;
        }
        for (_, _, p) in &mut out.args {
            p.push(key.into());
        }
        for (_, _, p, _) in &mut out.answers {
            p.push(key.into());
        }
        for (_, p) in &mut out.inputs {
            p.push(key.into());
        }
        for p in &mut out.sources { step(p, key); }
        for path in &self.cycles {
            if let Some((first, rest)) = path.split_first() {
                if first != RESULT && (first == key || first == "*" || key == "*") {
                    let mut target = self.clone();
                    for step in rest.iter().rev() {
                        target = if step == RESULT {
                            Self { result: Some(Box::new(target)), ..Self::default() }
                        } else {
                            Self { fields: vec![(step.clone(), target)].into(), ..Self::default() }
                        };
                    }
                    out.join(target);
                }
            }
        }
        for (k, v) in self.members() {
            if k == key || k == "*" || key == "*" {
                out.join(v.clone());
            }
        }
        if out.sampled() { out.watch(self); }
        out
    }

    pub fn project(&self, path: &[String]) -> Self {
        // A symbolic reference has no fields to search. Ordinary
        // selections just append to its path, in one copy.
        if !path.is_empty() && self.fields.is_empty() && self.cycles.is_empty() && self.rest_origins.is_empty()
            && ordinary(path) && !self.sampled() {
            let mut out = self.selected();
            for (_, _, p) in &mut out.args { p.extend_from_slice(path); }
            for (_, _, p, _) in &mut out.answers { p.extend_from_slice(path); }
            for (_, p) in &mut out.inputs { p.extend_from_slice(path); }
            for p in &mut out.sources { for k in path { step(p, k); } }
            return out;
        }
        // A field selection only needs the selected branches. Avoid copying
        // the entire argument (including unrelated callbacks) before selecting.
        if let Some((key, rest)) = path.split_first() {
            if key != "**" && !key.starts_with('\0') {
                return self.select(key).into_project(rest);
            }
        }
        self.clone().into_project(path)
    }

    fn into_project(self, path: &[String]) -> Self {
        let mut v = self;
        for (i, k) in path.iter().enumerate() {
            if let Some(encoded) = k.strip_prefix("\0repeat:") {
                // Repeat only declared edges. Keep the selector intact on
                // unresolved arguments until their caller supplies a value.
                let Ok(routes) = serde_json::from_str::<Vec<Vec<String>>>(encoded) else { return Self::default() };
                if routes.iter().any(Vec::is_empty) { return Self::default(); }
                let mut out = Self::default();
                let mut pending = vec![&v];
                let mut seen = std::collections::HashSet::new();
                while let Some(node) = pending.pop() {
                    if !seen.insert(std::ptr::from_ref(node)) { continue; }
                    let mut concrete = node.clone();
                    let mut refs = Self {
                        args: std::mem::take(&mut concrete.args),
                        answers: std::mem::take(&mut concrete.answers),
                        inputs: std::mem::take(&mut concrete.inputs),
                        sources: std::mem::take(&mut concrete.sources),
                        ..Self::default()
                    };
                    for step in &path[i..] { refs = refs.select(step); }
                    out.join(concrete.into_project(&path[i + 1..]));
                    out.join(refs);
                    for route in &routes {
                        let mut level = vec![node];
                        for step in route {
                            level = level.into_iter().flat_map(|x| x.members()
                                .filter(|(key, _)| step == "*" || *key == "*" || *key == step)
                                .map(|(_, field)| field)).collect();
                        }
                        pending.extend(level);
                    }
                }
                return out;
            }
            if k == SAMPLE {
                for (key, f) in &mut v.fields { if key.starts_with(GET) { f.snapshot(true); } }
                for (_, _, p) in &mut v.args { p.push(SAMPLE.into()); }
                for (_, _, p, _) in &mut v.answers { p.push(SAMPLE.into()); }
                continue;
            }
            if k == WATCH {
                let mut watched = Self::default();
                watched.watch(&v);
                v = watched;
                continue;
            }
            if k == SNAPSHOT { v.snapshot(true); continue; }
            if k == At::GIVEN {
                let given = v.opaque;
                v = v.callable_part();
                v.reads.clear();
                (v.opaque, v.checked) = (false, false);
                if given { v.sources = known_sources(v.sources, true); }
                v.each_once();
                for p in v.args.iter_mut().map(|a| &mut a.2).chain(v.answers.iter_mut().map(|a| &mut a.2)) {
                    if p.last().is_none_or(|k| k != At::GIVEN) { p.push(At::GIVEN.into()); }
                }
                continue;
            }
            if k.starts_with(COPY) {
                v = v.copied();
                for key in copy_except(k) { v.overwrite(&key); }
                continue;
            }
            if k == "**" {
                let refs = Self {
                    args: std::mem::take(&mut v.args),
                    answers: std::mem::take(&mut v.answers),
                    inputs: std::mem::take(&mut v.inputs),
                    sources: std::mem::take(&mut v.sources),
                    ..Self::default()
                };
                v.join(refs.select("**"));
                for (_, f) in v.fields.clone() {
                    v.join(f.into_project(&["**".into()]));
                }
                break;
            }
            v = v.select(k);
        }
        v
    }

    /// Every part of it, and what calling it answers, is it again.
    pub fn any_part() -> Self { Self { cycles: vec![vec!["*".into()], vec![RESULT.into()]].into(), ..Self::default() } }
    /// A JavaScript value typed `any`: what calling any part of it answers holds, and may call, what it is given.
    pub fn any_js() -> Self {
        let given = |depth: usize, path: &[&str]| Self { args: vec![(depth, Argument::Tail { rest: 0 }, path.iter().map(|k| k.to_string()).collect())].into(), ..Self::default() };
        let mut answer = given(0, &["*", At::GIVEN]);
        answer.join(Self { result: Some(Box::new(Self { runs: vec![(given(1, &["*"]), Actuals::default(), Mode::May)].into(), ..Self::default() })), ..Self::any_part() });
        // (a call of the value itself is a command, R-io-4: that is not its parts')
        let part = Self { result: Some(Box::new(answer.clone())), ..Self::any_part() };
        Self { result: Some(Box::new(answer)), fields: vec![("*".into(), part)].into(), ..Self::default() }
    }
    /// Each call once: what calling it may do, not how often.
    fn each_once(&mut self) {
        if self.runs.len() > 1 {
            let mut runs: Vec<Run> = vec![];
            for r in self.runs.period() { if !runs.contains(r) { runs.push(r.clone()); } }
            self.runs = runs.into();
        }
        self.blocks.clear();
        if let Some(r) = &mut self.result { r.each_once(); }
    }
    /// The parts of the parameters of the function `depth` out that this holds, each with where it stands, or, called, what
    /// may call it.
    pub fn holds_parameters(&self, depth: usize, on: &mut Vec<String>, out: &mut Vec<(At, Vec<String>, bool)>) {
        fn named(v: &Value, depth: usize) -> Vec<At> {
            let place = |(_, arg, path): &Place, more: &[String]| {
                let path: Vec<String> = path.iter().chain(more).filter(|k| *k != At::GIVEN).cloned().collect();
                match arg { Argument::One(i) => Some(At(*i, path).bounded()), Argument::Tail { rest } => Some(At::of_rest(*rest, &path).bounded()), Argument::Context { .. } => None }
            };
            let answer = |(f, _, path, _): &Answer| f.args.iter().filter(|a| a.0 == depth).filter_map(|a| place(a, &[&[At::ANSWER.to_string()], &path[..]].concat())).collect::<Vec<_>>();
            v.args.iter().filter(|a| a.0 == depth).filter_map(|a| place(a, &[])).chain(v.answers.iter().flat_map(answer)).collect()
        }
        out.extend(named(self, depth).into_iter().map(|at| (at, on.clone(), false)));
        // bound, it is called by the call; given to a function not known here, it may be anywhere in the answer
        for (f, prefix, _) in self.adapters.iter() { for v in std::iter::once(f).chain(prefix.iter()) { out.extend(named(v, depth).into_iter().map(|at| (at, on.clone(), true))); } }
        let below: Vec<String> = on.iter().cloned().chain([At::ALL.to_string()]).collect();
        for (_, given, ..) in self.answers.iter() { for v in given.unique() { out.extend(named(v, depth).into_iter().map(|at| (at, below.clone(), false))); } }
        if on.len() >= At::DEEPEST { return; }
        for (k, f) in self.members() { on.push(k.to_string()); f.holds_parameters(depth, on, out); on.pop(); }
        let Some(r) = &self.result else { return };
        for (f, ..) in r.runs.period() { out.extend(named(f, depth + 1).into_iter().map(|at| (at, on.clone(), true))); }
        on.push(At::ANSWER.into());
        r.holds_parameters(depth + 1, on, out);
        on.pop();
    }
    /// This, as something `by` functions further in names it.
    pub fn out_of(mut self, by: usize) -> Self { self.shift(by, 0); self }

    // Move under returned closures without capturing references bound inside this value.
    fn shift(&mut self, by: usize, bound: usize) {
        if by == 0 {
            return;
        }
        for (d, _, _) in self.places_mut() {
            if *d >= bound {
                *d = d.saturating_add(by);
            }
        }
        self.visit_calls(None, |v| v.shift(by, bound));
        for (_, f) in &mut self.fields {
            f.shift(by, bound);
        }
        if let Some(result) = &mut self.result {
            result.shift(by, bound + 1);
        }
    }

    fn places_mut(&mut self) -> impl Iterator<Item = &mut Place> {
        self.args.iter_mut().chain(self.reads.iter_mut().filter_map(|r| match r { Read::Part(p) => Some(p), _ => None }))
    }

    fn visit_calls(&mut self, budget: Option<&std::cell::Cell<usize>>, mut visit: impl FnMut(&mut Self)) {
        // One call can contribute to the answer, reads and effects. During
        // this visit the operation, lexical depth, arguments and fuel are
        // fixed. Transform each shared list once, charging the full cost
        // on reuse. Retain the original so its pointer stays unique.
        let unmetered = std::cell::Cell::new(usize::MAX);
        let left = budget.unwrap_or(&unmetered);
        let mut saved: rustc_hash::FxHashMap<_, (Actuals, Actuals, usize)> = Default::default();
        let many = self.runs.len() + self.answers.len() + self.reads.len() > 1;
        let mut call = |target: &mut Self, args: &mut Actuals| {
            visit(target);
            if !args.unique().any(|v| !v.empty()) { return; }
            let key = args.0.shared().filter(|_| many).map(Rc::as_ptr);
            if let Some((_, out, cost)) = key.and_then(|k| saved.get(&k)) {
                if left.get() > *cost {
                    left.set(left.get() - *cost);
                    *args = out.clone();
                    return;
                }
            }
            let prior = key.map(|k| (k, args.clone(), left.get()));
            for arg in args.unique_mut() { visit(arg); }
            if let Some((k, original, before)) = prior {
                if left.get() > 0 { saved.insert(k, (original, args.clone(), before - left.get())); }
            }
        };
        let before = left.get();
        let original = (budget.is_some() && self.runs.copies() > 1).then(|| self.runs.clone());
        for (target, args, _) in self.runs.period_mut() { call(target, args); }
        if let Some(original) = original {
            // A copy straddling exhaustion can produce a different answer.
            // Replay the remaining copies in order in that case.
            let cost = before - left.get();
            let extra = cost * (original.copies() - 1);
            if left.get() > extra {
                left.set(left.get() - extra);
            } else {
                let mut calls = self.runs.period().to_vec();
                for (mut t, mut a, m) in original.iter().skip(calls.len()).cloned() {
                    call(&mut t, &mut a);
                    calls.push((t, a, m));
                }
                self.runs = calls.into();
            }
        }
        for (target, args, _, _) in &mut self.answers { call(target, args); }
        for r in &mut self.reads {
            if let Read::Answer(a) = r { call(&mut a.0, &mut a.1); }
        }
        for (target, args, _) in &mut self.adapters {
            visit(target);
            for arg in args { visit(arg); }
        }
    }

    /// IO-2 (2026-12-21): each `stores` here as `close` says it: a signature's, where what the module calls while computing
    /// is known.
    pub fn close_stores(&mut self, close: &dyn Fn(&List<(At, Vec<String>)>) -> List<(At, Vec<String>)>) {
        if !self.stores.is_empty() { self.stores = close(&self.stores); }
        for (_, f) in &mut self.fields { f.close_stores(close); }
        if let Some(r) = &mut self.result { r.close_stores(close); }
        self.visit_calls(None, |v| v.close_stores(close));
        if self.runs.period().iter().any(|r| r.2 == Mode::May && r.0.empty()) { self.runs = std::mem::take(&mut self.runs).into_vec().into_iter().filter(|r| r.2 != Mode::May || !r.0.empty()).collect(); }
    }
    /// Whether what is here may be called, or holds what may be: of its own, or only what the call was given.
    pub fn callables(&self) -> Callables {
        let own = self.effect.is_some() || self.result.is_some() || !self.adapters.is_empty() || self.setup.is_some() || self.opaque
            || !self.sources.is_empty() || !self.inputs.is_empty() || !self.local.is_empty();
        let given = if self.args.is_empty() && self.answers.is_empty() { Callables::None } else { Callables::Given };
        self.fields.iter().map(|(_, f)| f.callables()).fold(if own { Callables::Own } else { given }, Ord::max)
    }
    pub fn has_stores(&self) -> bool { !self.stores.is_empty() || self.fields.iter().any(|(_, f)| f.has_stores()) || self.result.as_ref().is_some_and(|r| r.has_stores()) || self.runs.period().iter().any(|r| r.0.has_stores()) }
    /// Whether it, a field or item of it, or what calling it answers or calls, may be a function given from elsewhere.
    pub fn given(&self) -> bool {
        self.opaque || self.sources.iter().any(|p| p[0] == UNKNOWN) || self.fields.iter().any(|(_, f)| f.given())
            || self.result.as_ref().is_some_and(|r| r.given()) || self.runs.period().iter().any(|(f, ..)| f.given())
    }

    pub fn map_keys(&mut self, map: &dyn Fn(&mut String)) {
        self.needs.iter_mut().for_each(|k| crate::declare::map_need(k, map)); // MO-12e: the key, not its `unless`
        for (_, arg, _) in self.places_mut() {
            if let Argument::Context { context } = arg { map(context); }
        }
        self.writes.iter_mut().chain(self.rejects.iter_mut()).chain(self.fails.iter_mut()).chain(self.promise.iter_mut()).for_each(map);
        for (_, _, mode) in self.runs.period_mut() {
            if let Mode::Catch(classes) = mode { classes.iter_mut().for_each(map); }
        }
        self.sources.iter_mut().for_each(|p| map(&mut p[0]));
        self.stores.iter_mut().filter(|(_, p)| p[0] != CALLED).for_each(|(_, p)| map(&mut p[0]));
        for r in &mut self.reads { if let Read::Source(k) | Read::Sampled { peek: k } | Read::Watch { watch: k } = r { map(k); } }
        for (_, field) in &mut self.fields { field.map_keys(map); }
        if let Some(result) = &mut self.result { result.map_keys(map); }
        self.visit_calls(None, |v| v.map_keys(map));
    }

    /// C-3, O-4b (2026-12-18, follow-ups 3): this value given at a parameter declared as data (`data`): opacity of a value
    /// typed by a bare type parameter (`checked`) is none there, as TypeScript checks such a value against the declared
    /// type where it is given. Everything else stays: a function written there is a TypeScript error rx-tsc reports, and a
    /// value of `any` (or untyped) is not checked, so what it may be still counts.
    fn data_part(mut self) -> Self {
        if self.opaque && self.checked { self.opaque = false; self.checked = false; }
        if !self.fields.is_empty() {
            self.fields.retain_mut(|(_, f)| {
                *f = std::mem::take(f).data_part();
                !f.empty()
            });
        }
        self
    }

    /// C-3, O-4b (2026-12-18, follow-ups 2): only what calling this value, or a part of it, runs, writes, calls of what it
    /// is given, keeps and relays — what a source may hold (`held_value`), an effect's `$n`, an action's answer. What it
    /// waits for, fails with or rejects, where it is shared, what it renders or needs, and the kind of call it is (an
    /// action, io) are left out: those rules read the source, the input or the action as before.
    pub fn callable_part(&self) -> Self {
        let mut out = Self {
            effect: self.effect,
            undecided: self.undecided.clone(),
            opaque: self.opaque,
            checked: self.checked,
            writes: self.writes.clone(),
            reads: self.reads.clone(),
            sources: self.sources.clone(),
            stores: self.stores.clone(),
            inputs: { let mut xs = List::default(); for (r, p) in &self.inputs { let mut p = p.clone(); short(&mut p); if !xs.contains(&(*r, p.clone())) { xs.push((*r, p)); } } xs },
            mutates: self.mutates.clone(),
            keeps: self.keeps.clone(),
            escapes: self.escapes.clone(),
            relays: self.relays.clone(),
            invokes: self.invokes.clone(),
            args: self.args.clone(),
            cycles: self.cycles.clone(),
            local: self.local.clone(),
            adapters: self.adapters.iter().map(|(f, a, k)| (f.callable_part(), a.iter().map(Self::callable_part).collect(), *k)).collect(),
            blocks: self.blocks.clone(),
            runs: self.runs.clone().map(|(f, a, m)| (f.callable_part(), a.map(|v| v.callable_part()), m)),
            answers: self.answers.iter().map(|(f, a, p, w)| (f.callable_part(), a.clone().map(|v| v.callable_part()), p.clone(), *w)).collect(),
            ..Self::default()
        };
        for (k, f) in &self.fields {
            let f = f.callable_part();
            if !f.empty() { out.fields.push((k.clone(), f)); }
        }
        if let Some(r) = &self.result {
            let r = r.callable_part();
            if !r.empty() { out.result = Some(Box::new(r)); }
        }
        // A collapsed wildcard can carry only a write or a local
        // identity. It must still match selections at every depth.
        if !out.cycles.is_empty() {
            let cycles = std::mem::take(&mut out.cycles);
            if !out.empty() { out.cycles = cycles; }
        }
        out
    }

    pub fn public(mut self) -> Self {
        self.visit_calls(None, |v| *v = std::mem::take(v).public());
        self.blocks.clear();
        self.local.clear();
        self.inputs.clear();
        self.origins.clear();
        self.rest_origins.clear();
        for (k, v) in std::mem::take(&mut self.fields) {
            self.add(k, v.public());
        }
        if let Some(v) = self.result.take() {
            let child = v.public();
            if !child.empty() {
                self.result = Some(Box::new(child));
            }
        }
        self
    }

    /// `copies` merged as `rest_origins` are (`add_rest`), one per kind; a kind `shares` holds whole needs none.
    fn join_copies(&mut self, more: Vec<(bool, Vec<String>)>) {
        if more.is_empty() && (self.copies.is_empty() || self.shares.is_empty()) { return; }
        let mut rest: Vec<(usize, bool, Vec<String>)> = std::mem::take(&mut self.copies).into_iter().map(|(m, e)| (0, m, e)).collect();
        for (m, e) in more { add_rest(&mut rest, (0, m, e)); }
        self.copies = rest.into_iter().filter(|(_, m, _)| !self.shares.contains(m)).map(|(_, m, e)| (m, e)).collect();
    }

    /// What an exported function answers, as its signature carries it (`public` after): its `origins` and `rest_origins`,
    /// on it and its fields, become `shares` and `copies`.
    /// `place`: whether an origin is a place at all (the checker's `origin_text`), as ref/ keeps only those.
    pub fn shared(mut self, place: &dyn Fn(usize, bool) -> bool) -> Self {
        for (w, module) in std::mem::take(&mut self.origins) {
            if place(w, module) && !self.shares.contains(&module) { self.shares.push(module); }
        }
        let rest = std::mem::take(&mut self.rest_origins);
        self.join_copies(rest.into_iter().filter(|(w, m, _)| place(*w, *m)).map(|(_, m, e)| (m, e)).collect());
        for (_, args, _) in self.runs.period_mut() {
            for v in args.unique_mut() { *v = std::mem::take(v).shared(place); }
        }
        self.fields = std::mem::take(&mut self.fields).into_iter().map(|(k, v)| (k, v.shared(place))).collect();
        if let Some(r) = self.result.take() { self.result = Some(Box::new(r.shared(place))); }
        self
    }

    /// A signature's `shares`, read where it is imported: the import `id` is the place (what it hands out is shared).
    pub fn localized(mut self, id: usize) -> Self {
        for module in std::mem::take(&mut self.shares) {
            if !self.origins.contains(&(id, module)) { self.origins.push((id, module)); }
        }
        for (module, except) in std::mem::take(&mut self.copies) { add_rest(&mut self.rest_origins, (id, module, except)); }
        // (what the import itself gives is shared whole: a copy's field of the same kind adds nothing)
        for (_, args, _) in self.runs.period_mut() {
            for v in args.unique_mut() { *v = std::mem::take(v).localized(id); }
        }
        self.fields = std::mem::take(&mut self.fields).into_iter().map(|(k, v)| (k, v.localized(id))).collect();
        if let Some(r) = self.result.take() { self.result = Some(Box::new(r.localized(id))); }
        self
    }

    fn symbolic(&self) -> bool {
        (!self.args.is_empty() || !self.answers.is_empty())
            && self.only_arguments()
    }
    fn unchanged(&self, args: &[Self], depth: usize, left: &mut usize) -> bool {
        // A symbolic call whose arguments still name the same parameters
        // needs no substitution. Charge one unit per deferred invocation.
        if !self.reads.is_empty() || !self.runs.is_empty() || !self.fields.is_empty() || self.result.is_some() || !self.adapters.is_empty() { return false; }
        if self.args.is_empty() && self.answers.is_empty() { return true; }
        if self.args.len() > 1 || !self.symbolic() { return false; }
        for (at, which, path) in &self.args {
            if !ordinary(path) || *at > depth { return false; }
            if *at < depth { continue; }
            let Argument::One(i) = which else { return false };
            let Some(arg) = args.get(*i) else { return false };
            if !matches!(arg.args.as_slice(), [(0, k, p)] if k == which && p.is_empty())
                || !arg.answers.is_empty() || !arg.only_arguments() { return false; }
        }
        for (f, a, p, _) in &self.answers {
            if *left == 0 || a.stale() || !ordinary(p) || f.args.is_empty() && f.answers.is_empty() { return false; }
            *left -= 1;
            if !f.unchanged(args, depth, left) || !a.unique().all(|v| v.unchanged(args, depth, left)) { return false; }
        }
        true
    }

    /// If the substituted target is still symbolic, invoking it just
    /// defers the call again. Preserve paths and charge as usual.
    fn still_deferred(&self, actual: &Actuals, path: &[String], fuel: usize, budget: &std::cell::Cell<usize>) -> bool {
        if fuel <= 1 || budget.get() == 0 || !self.symbolic()
            || actual.unique().any(|a| !a.reads.is_empty()) || !ordinary(path)
        { return false; }
        budget.set(budget.get() - 1);
        true
    }

    /// Replace parameter references in the answer with the corresponding argument parts.
    fn apply(mut self, args: &[Self], tail: Option<&Self>, depth: usize, fuel: usize, budget: &std::cell::Cell<usize>, context: &dyn Fn(&str) -> Self) -> Self {
        // A leaf that refers only to an outer parameter is already
        // in the caller's scope. Keep the whole value, including its reads.
        if self.fields.is_empty() && self.result.is_none() && self.runs.is_empty() && self.answers.is_empty() && self.adapters.is_empty()
            && !self.args.iter().any(|(d, _, _)| *d >= depth)
            && !self.reads.iter().any(|r| matches!(r, Read::Part(_) | Read::Answer(_))) {
            return self;
        }
        if fuel > 1 && !self.answers.is_empty() {
            let mut left = budget.get();
            if self.unchanged(args, depth, &mut left) {
                budget.set(left);
                return self;
            }
        }
        let sub = |v: Self| v.apply(args, tail, depth, fuel, budget, context);
        self.visit_calls(Some(budget), |v| *v = sub(std::mem::take(v)));
        self.settle_may(fuel, budget, context);
        // A callback's answer is already in the caller's scope. Never
        // substitute the original parameters into it a second time.
        let fields = std::mem::take(&mut self.fields);
        let result = self.result.take();
        let refs = std::mem::take(&mut self.args);
        let reads = std::mem::take(&mut self.reads);
        let mut parts = vec![];
        for r in reads {
            match r {
                Read::Source(_) | Read::Sampled { .. } | Read::Watch { .. } => self.reads.push(r),
                Read::Part(p) => parts.push(p),
                Read::Answer(a) => {
                    let (f, args, path, wait) = *a;
                    if f.still_deferred(&args, &path, fuel, budget) {
                        let a = (f.target(), args.normalized(), path, wait);
                        if !self.answers.contains(&a) {
                            let r = Read::Answer(Box::new(a));
                            if !self.reads.contains(&r) { self.reads.push(r); }
                        }
                        continue;
                    }
                    let (answer, _) = f.invoke_inner(args.expand(), Mode::Return, None, fuel - 1, budget, context);
                    let v = if wait { answer.awaited() } else { answer }.into_project(&path);
                    self.read_operand(&v);
                    for (k, field) in &v.fields { if !k.starts_with(GET) { self.watch(field); } }
                }
            }
        }
        for (f, a, path, wait) in std::mem::take(&mut self.answers) {
            if f.still_deferred(&a, &path, fuel, budget) {
                self.answers.push((f.target(), a.normalized(), path, wait));
                continue;
            }
            let (answer, _) = f.invoke_inner(a.expand(), Mode::Return, None, fuel - 1, budget, context);
            self.join(if wait { answer.awaited() } else { answer }.into_project(&path));
        }
        for (k, v) in fields {
            self.add(k, sub(v));
        }
        if let Some(result) = result {
            let nested = result.apply(args, tail, depth + 1, fuel, budget, context);
            if !nested.empty() {
                self.result.get_or_insert_with(Default::default).join(nested);
            }
        }
        for ((d, i, path), reading) in refs.iter().map(|p| (p, false)).chain(parts.iter().map(|p| (p, true))) {
            if *d != depth {
                let p = (if *d > depth { d - 1 } else { *d }, i.clone(), path.clone());
                if reading { self.reads.push(Read::Part(p)); } else { self.args.push(p); }
                continue;
            }
            let mut v = match i {
                Argument::One(index) => {
                    if let Some(arg) = args.get(*index) { arg.project(path) }
                    else if let Some(list) = tail { list.select(&(index - args.len()).to_string()).into_project(path) }
                    else { continue }
                }
                Argument::Context { context: key } => context(key).into_project(path),
                Argument::Tail { rest } => match tail {
                    Some(list) => list.project(path),
                    None => {
                        let mut list = Self::default();
                        for (k, arg) in args.iter().skip(*rest).enumerate() {
                            if !arg.empty() { list.fields.push((k.to_string(), arg.clone())); }
                        }
                        list.into_project(path)
                    }
                },
            };
            v.shift(depth, 0);
            if reading {
                self.read_operand(&v);
            } else {
                if !path.is_empty() { v.reads.clear(); }
                self.join(v);
            }
        }
        self.factor_reads();
        self
    }

    /// What a JavaScript function's answer may call, once what it was given is known: a command, or what is still a
    /// parameter's, each once. So `compose(compose(f, g), h)` holds three functions, however deep, and one given only
    /// functions that compute holds none.
    fn settle_may(&mut self, fuel: usize, budget: &std::cell::Cell<usize>, context: &dyn Fn(&str) -> Self) {
        let settles = |r: &Run| r.2 == Mode::May && r.0.stores.is_empty() && r.1.len() == 0;
        let plain = |r: &Run| r.0.effect.is_none() && r.0.result.is_none() && r.0.fields.is_empty() && r.0.adapters.is_empty() && r.0.symbolic();
        if fuel <= 1 || !self.runs.period().iter().any(|r| settles(r) && !plain(r)) { return; }
        let (may, mut runs): (Vec<Run>, Vec<Run>) = std::mem::take(&mut self.runs).into_vec().into_iter().partition(settles);
        let mut met = Self::default();
        met.run_callbacks(may, &Mode::Sync, fuel, budget, context);
        for r in std::mem::take(&mut met.runs).into_vec() { if !runs.contains(&r) { runs.push(r); } }
        let known = Self { effect: met.effect, undecided: met.undecided, inputs: met.inputs, sources: met.sources, ..Self::default() };
        if !known.empty() { let r = (known, Actuals::default(), Mode::May); if !runs.contains(&r) { runs.push(r); } }
        self.runs = runs.into();
    }

    /// An await still consumes the promise after substitution of a callback.
    pub fn awaited(mut self) -> Self {
        self.promise.clear();
        self.rejected = false;
        for (_, _, _, wait) in &mut self.answers { *wait = true; }
        self
    }

    /// Separate the answer from effects run now. Only unresolved targets
    /// cross another function boundary. An inner sync consumer stays sync.
    pub fn invoke(self, args: Vec<Self>, mode: Mode) -> (Self, Self) {
        self.invoke_at(args, mode, None, &|_| Self::default())
    }

    pub fn invoke_at(self, args: Vec<Self>, mode: Mode, tail: Option<&Self>, context: &dyn Fn(&str) -> Self) -> (Self, Self) {
        // Self-application may branch through both answers and effects.
        // Bound the total work as well as the recursion depth.
        self.invoke_inner(args, mode, tail, 32, &std::cell::Cell::new(2 * CALL_LIMIT), context)
    }

    fn invoke_inner(self, args: Vec<Self>, mode: Mode, tail: Option<&Self>, fuel: usize, budget: &std::cell::Cell<usize>, context: &dyn Fn(&str) -> Self) -> (Self, Self) {
        if fuel == 0 || budget.get() == 0 {
            let io = Self { effect: Some(Effect::Io), opaque: true, ..Self::default() };
            return (io.clone(), io);
        }
        budget.set(budget.get() - 1);
        // (2026-12-18, follow-ups 3) an argument at a position declared as data gives its data only
        let args: Vec<Self> = if self.data.is_empty() { args } else { args.into_iter().enumerate().map(|(i, a)| if self.data.contains(&i) { a.data_part() } else { a }).collect() };
        let (stored, waiting) = self.stored_calls(&args, tail, fuel, budget, context);
        let live = self.instantiates && self.result.as_ref().is_some_and(|v| v.owned);
        let repeated = self.repeated_result();
        let mut answer = self.result.map(|r| r.apply(&args, tail, 0, fuel, budget, context)).unwrap_or_default();
        if live {
            for (k, _) in &mut answer.fields { if !k.starts_with(GET) { k.insert_str(0, GET); } }
        }
        answer.absorb_opaque(self.opaque, self.checked);
        let runs = std::mem::take(&mut answer.runs);
        if let Some(v) = repeated { answer.join_with(v, true); }
        // what calling it hands the host is the call's, not what it answers
        answer.voids.clear();
        answer.answered.clear();
        answer.handlers.clear();
        answer.loose.clear();
        if self.rejecting || (self.effect == Some(Effect::Action) && !self.rejects.is_empty()) { answer.rejected = true; }
        let mut effects = Self {
            effect: self.effect,
            undecided: self.undecided,
            awaits: self.awaits,
            instantiates: self.instantiates || self.setup.is_some(),
            inputs: self.inputs,
            sources: self.sources,
            pending: answer.pending,
            fails: answer.fails.clone(),
            stores: stored,
            ..Self::default()
        };
        if let Some(run) = waiting { effects.runs.push(run); }
        match mode {
            Mode::Sync => effects.promise.clone_from(&answer.promise),
            Mode::Await | Mode::Catch(_) => effects.join(Self { fails: answer.promise.clone(), ..Self::default() }),
            Mode::Return => effects.rejects.clone_from(&answer.promise),
            Mode::Opaque | Mode::List | Mode::May => {}
        }
        // Evaluation of g(f()) has already read f(), even if g samples
        // that same source with peek. This also holds when substitution
        // just resolved g. Fields and callback bodies keep their own reads.
        let sampled = answer.sampled();
        for arg in &args {
            answer.read_inputs(arg);
            if sampled { answer.watch(arg); }
        }
        if !self.args.is_empty() || !self.answers.is_empty() {
            let target = Self { args: self.args, answers: self.answers, ..Self::default() }.target();
            // Store the eager reads once outside the deferred call.
            let actual = Actuals::from(args.iter().cloned().map(Self::without_reads).collect::<Vec<_>>());
            answer.answers.push((target.clone(), actual.clone(), vec![], false));
            effects.runs.push((target, actual, mode.clone()));
        }
        for (held, mut prefix, kind) in self.adapters {
            let target = if kind == Adapter::Bound { held } else { held.rethis(args.first()) };
            if kind == Adapter::Bind {
                let n = args.len().saturating_sub(1);
                let mutates = target.mutates.iter().filter_map(|at| at.after(n)).collect();
                answer.join(Self {
                    owned: target.owned, mutates,
                    adapters: vec![(target, args.iter().skip(1).cloned().collect(), Adapter::Bound)].into(),
                    ..Self::default()
                });
                continue;
            }
            let (actual, packed) = match kind {
                Adapter::Bound => { prefix.extend_from_slice(&args); (prefix, tail) }
                Adapter::Call => (args.iter().skip(1).cloned().collect(), tail),
                Adapter::Apply => (vec![], args.get(1)),
                Adapter::Bind => unreachable!(),
            };
            let (value, nested) = target.invoke_inner(actual, mode.clone(), packed, fuel - 1, budget, context);
            answer.join(value);
            effects.join(nested);
        }
        // Nested effects are a stable union except for runs and inputs,
        // which concatenate. Opaque calls inspect the preceding output.
        if runs.copies() > 1 && !runs.period().iter().any(|r| matches!(r.2, Mode::Opaque | Mode::List)) {
            let before = budget.get();
            let mut block = Self::default();
            block.run_callbacks(runs.period().iter().cloned(), &mode, fuel, budget, context);
            let extra = (before - budget.get()) * (runs.copies() - 1);
            if budget.get() > extra {
                budget.set(budget.get() - extra);
                block.runs.repeat(runs.copies());
                if !block.inputs.is_empty() {
                    let inputs = block.inputs.clone();
                    for _ in 1..runs.copies() { block.inputs.append_all(inputs.clone()); }
                }
                effects.join(block);
            } else {
                effects.join(block);
                effects.run_callbacks(runs.iter().skip(runs.period().len()).cloned(), &mode, fuel, budget, context);
            }
        } else if !runs.is_empty() {
            effects.run_callbacks(runs.into_vec(), &mode, fuel, budget, context);
        }
        if let Mode::Catch(classes) = mode {
            effects.fails.retain(|c| !classes.is_empty() && (c == "Error" || !classes.contains(c)));
        }
        (answer, effects)
    }

    /// IO-2 (2026-12-21): what a call with these arguments stores (`stores`) that is a command, and, where a part stored is
    /// still made of a parameter, the call as whoever gives that parameter will ask it again.
    fn stored_calls(&self, args: &[Self], tail: Option<&Self>, fuel: usize, budget: &std::cell::Cell<usize>, context: &dyn Fn(&str) -> Self) -> (List<(At, Vec<String>)>, Option<Run>) {
        let (mut out, mut waiting): (Vec<(At, Vec<String>)>, Vec<_>) = (vec![], vec![]);
        for (at, to) in &self.stores {
            let (from, on, part) = at.picks();
            let (part, all) = At::split_all(part);
            let mut open = false;
            let given = args.iter().skip(from).take(if on { args.len() } else { 1 }).map(|a| a.select_path(part).into_owned())
                .chain(tail.filter(|_| on || from >= args.len()).map(|t| t.select("*").into_project(part)));
            for v in given {
                open |= v.free(0);
                v.commands(&mut vec![], fuel, budget, context, &mut |path, effect| {
                    let (ends, called) = (to.len() > 1 && to.last().is_some_and(|k| k == At::ANSWER || k == At::ALL), to[0] == CALLED);
                    if called && !all && !path.is_empty() { return; }
                    let store = to.iter().chain(path.iter().filter(|_| !called && !ends)).cloned().collect();
                    let new = (At::whole(usize::from(effect == Effect::Action)), store);
                    if !out.contains(&new) { out.push(new); }
                });
            }
            if open { waiting.push((at.clone(), to.clone())); }
        }
        let run = (!waiting.is_empty()).then(|| (Self { stores: waiting.into(), ..Self::default() },
            Actuals::from(args.iter().cloned().map(Self::without_reads).collect::<Vec<_>>()), Mode::May));
        (out.into(), run)
    }
    /// The effect of calling each part of this value, by its path.
    fn commands(&self, at: &mut Vec<String>, fuel: usize, budget: &std::cell::Cell<usize>, context: &dyn Fn(&str) -> Self, f: &mut dyn FnMut(&[String], Effect)) {
        if self.effect.is_some() || self.result.is_some() || !self.adapters.is_empty() {
            let own = Self { fields: List::default(), stores: List::default(), ..self.clone() };
            if let Some(e) = own.invoke_inner(vec![], Mode::Sync, None, fuel - 1, budget, context).1.effect { f(at, e); }
        }
        if at.len() >= At::DEEPEST { return; }
        for (k, v) in self.members() { at.push(k.to_string()); v.commands(at, fuel, budget, context, f); at.pop(); }
    }
    /// Whether this is, or calls, something of a parameter `depth` functions out or further.
    pub fn free(&self, depth: usize) -> bool {
        self.args.iter().any(|a| a.0 >= depth) || self.fields.iter().any(|(_, f)| f.free(depth))
            || self.answers.iter().any(|(t, a, ..)| t.free(depth) || a.unique().any(|a| a.free(depth)))
            || self.runs.period().iter().any(|(t, a, _)| t.free(depth) || a.unique().any(|a| a.free(depth)))
            || self.adapters.iter().any(|(t, a, _)| t.free(depth) || a.iter().any(|a| a.free(depth)))
            || self.result.as_ref().is_some_and(|r| r.free(depth + 1))
    }

    fn run_callbacks(&mut self, runs: impl IntoIterator<Item = Run>, mode: &Mode, fuel: usize, budget: &std::cell::Cell<usize>, context: &dyn Fn(&str) -> Self) {
        for (target, actual, usage) in runs {
            if usage == Mode::List { self.run_list(target, true, fuel, budget, context); continue; }
            if usage != Mode::Opaque && target.still_deferred(&actual, &[], fuel, budget) {
                let usage = if usage == Mode::Return { mode.clone() } else { usage };
                self.runs.push((target.target(), actual.normalized(), usage));
                continue;
            }
            let actual = actual.expand();
            if usage == Mode::May {
                let given = target.opaque;
                let (_, nested) = target.invoke_inner(actual, Mode::Sync, None, fuel - 1, budget, context);
                self.join(Self {
                    effect: nested.effect.map(|_| Effect::Io), undecided: nested.undecided, inputs: nested.inputs, sources: known_sources(nested.sources, given), stores: nested.stores,
                    runs: nested.runs.map(|(t, a, _)| (t, a, Mode::May)), ..Self::default()
                });
                continue;
            }
            if usage == Mode::Opaque {
                // Only what is still a parameter's crosses on, itself opaque: whatever it runs, the host may run.
                // A parameter's part held anywhere in what the host is given (a field, an item, a function's answer)
                // may be called by it too.
                fn held(v: &Value, out: &mut Vec<(usize, Argument, Vec<String>)>) {
                    out.extend(v.args.iter().cloned());
                    for (_, f) in &v.fields { held(f, out); }
                    if let Some(r) = &v.result { held(r, out); }
                }
                let mut refs = vec![];
                held(&target, &mut refs);
                let (answer, nested) = target.invoke_inner(actual.clone(), Mode::Opaque, None, fuel - 1, budget, context);
                held(&answer, &mut refs);
                self.runs.append_all(nested.runs.map(|(t, a, _)| (t, a, Mode::Opaque)));
                for r in refs {
                    // This is a possible call, just like the one above. A
                    // peek changes tracking, never which field is called.
                    let t = Self { args: vec![r].into(), ..Self::default() }.target();
                    if !self.runs.iter().any(|(x, _, m)| *m == Mode::Opaque && *x == t) { self.runs.push((t, Actuals::default(), Mode::Opaque)); }
                }
                continue;
            }
            let (_, nested) = target.invoke_inner(actual, if usage == Mode::Return { mode.clone() } else { usage }, None, fuel - 1, budget, context);
            self.join(nested);
        }
    }

    /// What this callee, a method read off a list, is a place of: a parameter's path that ends in a list method's name
    /// (one that ends otherwise is an item, which `*` names). Taken out of it, as the run a caller checks (`Mode::List`).
    pub fn take_list(&mut self) -> Option<Run> {
        let method = |p: &Vec<String>| p.last().is_some_and(|k| crate::reads::collection_method(k));
        let mut target = Self { args: std::mem::take(&mut self.args), answers: std::mem::take(&mut self.answers), ..Self::default() };
        target.args.retain(|(_, _, p)| method(p));
        target.answers.retain(|(_, _, p, _)| method(p));
        (!target.args.is_empty() || !target.answers.is_empty()).then(|| (target.target(), Actuals::default(), Mode::List))
    }
    /// A run of `Mode::List`, its places given their values. What is still a caller's crosses on, once. A function found
    /// there is not the built-in: it is called, and so is every function its answer holds, as the module goes on to use
    /// that answer as a list (`rows.filter(f).map(g)`). `method`: whether `v` was read under a list method's name.
    fn run_list(&mut self, mut v: Self, method: bool, fuel: usize, budget: &std::cell::Cell<usize>, context: &dyn Fn(&str) -> Self) {
        // (2026-12-21) a prop's or a context's, or a source given from elsewhere: whoever gives it says what is there
        let places = Self { inputs: std::mem::take(&mut v.inputs), sources: std::mem::take(&mut v.sources), ..Self::default() };
        let named = |p: &Vec<String>| !method || p.last().is_some_and(|k| crate::reads::collection_method(k));
        for x in places.inputs { if named(&x.1) && !self.inputs.contains(&x) { self.inputs.push(x); } }
        for p in places.sources { if named(&p) && !self.sources.contains(&p) { self.sources.push(p); } }
        let run = if method { v.take_list() } else {
            let target = Self { args: std::mem::take(&mut v.args), answers: std::mem::take(&mut v.answers), ..Self::default() };
            (!target.args.is_empty() || !target.answers.is_empty()).then(|| (target.target(), Actuals::default(), Mode::Sync))
        };
        if let Some(run) = run { if !self.runs.iter().any(|r| *r == run) { self.runs.push(run); } }
        if !method { for (_, f) in std::mem::take(&mut v.fields) { self.run_list(f, false, fuel, budget, context); } }
        if v.effect.is_none() && v.result.is_none() && v.adapters.is_empty() { return; }
        let (answer, nested) = v.invoke_inner(vec![], Mode::Sync, None, fuel.saturating_sub(1), budget, context);
        self.join(nested);
        if fuel > 1 { self.run_list(answer, false, fuel - 1, budget, context); }
    }
    /// One entry per place a list method is called on (`Mode::List`): a set, not a sequence of calls, so that a fn that
    /// calls another twice does not hold its places twice, at every level.
    pub fn unique_lists(&mut self) {
        if !self.runs.period().iter().any(|r| r.2 == Mode::List) { return; }
        let mut out: Vec<Run> = vec![];
        for r in std::mem::take(&mut self.runs).into_vec() { if r.2 != Mode::List || !out.contains(&r) { out.push(r); } }
        self.runs = out.into();
    }

    /// `ints`: the arguments written out as integers; `len`: how many items `xs` certainly has (`Checker::exact_items`).
    pub fn collection_result(name: &str, xs: &Self, args: &[Self], ints: &[Option<i64>], len: Option<usize>) -> Option<Self> {
        let mut item = xs.select("*");
        match (name, ints.first().copied().flatten(), len) {
            ("at", Some(i), Some(n)) => {
                let i = if i < 0 { n as i64 + i } else { i };
                return Some(if (0..n as i64).contains(&i) { xs.select(&i.to_string()) } else { Self::default() });
            }
            ("at", Some(i), None) if i >= 0 => return Some(xs.select(&i.to_string())),
            // JavaScript reads two arguments: whatever else is passed is not read
            ("slice", _, Some(n)) if args.is_empty() || ints.iter().take(2).all(Option::is_some) => {
                // a copy of the very items kept, in their new places
                let Some(range) = crate::reads::slice_range(n, ints) else { return None };
                let mut out = Self { rest_origins: xs.clone().copied().rest_origins, ..Self::default() };
                for (k, j) in range.enumerate() { out.add(k.to_string(), xs.select(&j.to_string())); }
                return Some(out);
            }
            // (2026-12-15, soundness round) a reversed copy, a copy with one item replaced: the very items, in their places
            ("toReversed", _, Some(n)) => {
                let mut out = Self { rest_origins: xs.clone().copied().rest_origins, ..Self::default() };
                for k in 0..n { out.add(k.to_string(), xs.select(&(n - 1 - k).to_string())); }
                return Some(out);
            }
            ("with", Some(i), Some(n)) if args.len() > 1 && (-(n as i64)..n as i64).contains(&i) => {
                let j = if i < 0 { n as i64 + i } else { i } as usize;
                let mut out = Self { rest_origins: xs.clone().copied().rest_origins, ..Self::default() };
                for k in 0..n { out.add(k.to_string(), if k == j { args[1].clone() } else { xs.select(&k.to_string()) }); }
                return Some(out);
            }
            _ => {}
        }
        match name {
            "at" => return Some(item),
            // (2026-12-15, soundness round) the list itself; an iterator of its items (or of `[i, item]` pairs)
            "valueOf" => return Some(xs.clone()),
            "values" => return Some(Self::iterator(item)),
            "entries" => return Some(Self::iterator(item.at(&["*".into()]))),
            "keys" => return Some(Self::default()),
            "shift" => return Some(xs.select("0")),
            "pop" => return Some(item),
            "slice" if args.is_empty() => return Some(xs.clone().copied()),
            "slice" | "toReversed" | "reverse" | "splice" => {}
            "with" => if let Some(v) = args.get(1) { item.join(v.clone()); },
            "toSpliced" => for v in args.iter().skip(2) { item.join(v.clone()); },
            "concat" => for v in args { item.join(v.clone()); item.join(v.select("*")); },
            "flat" if args.is_empty() => item.join(item.select("*")),
            "flat" => item = item.into_project(&["**".into()]),
            _ => return None,
        }
        Some(item.at(&["*".into()]))
    }

    /// An iterator of `item`s: stepped (`next().value`), or spread or iterated (what `*` reads: every field). Its items
    /// are under a key no program writes, not `*`: `*` is any key, and `it.next` is not an item.
    fn iterator(item: Self) -> Self {
        if item.empty() { return Self::default(); }
        let mut out = Self::default();
        // `next` is a function: what its answer holds of an enclosing function's parameters is one level out (2026-12-15:
        // read at depth 0, an exported helper's `[xs].values().next().value` lost its parameter)
        let mut answer = item.clone().at(&["value".into()]);
        answer.shift(1, 0);
        out.add("next".into(), Self { result: Some(Box::new(answer)), ..Self::default() });
        out.add(ITEMS.into(), item);
        out
    }

    pub fn collection(name: &str, xs: Self, callback: Self, initial: Option<Self>, len: Option<usize>) -> (Self, Self) {
        // a list written out maps item by item (`[save, quiet].map(f)[1]` is `f(quiet)`), within a bound
        if let (Some(n @ 0..=16), "map") = (len, name) {
            let (mut answer, mut effects) = (Self::default(), Self::default());
            for i in 0..n {
                let (mut mapped, e) = callback.clone().invoke(vec![xs.select(&i.to_string()), Self::default(), xs.clone()], Mode::Sync);
                mapped.read_selection();
                answer.add(i.to_string(), mapped);
                effects.join(e);
            }
            return (answer, effects);
        }
        let item = xs.select("*");
        let fold = matches!(name, "reduce" | "reduceRight");
        let compare = matches!(name, "sort" | "toSorted");
        let seed = initial.unwrap_or_else(|| item.clone());
        let args = if fold {
            vec![seed.clone(), item.clone(), Self::default(), xs]
        } else if compare {
            vec![item.clone(), item.clone()]
        } else {
            vec![item.clone(), Self::default(), xs]
        };
        let (mut mapped, effects) = callback.invoke(args, Mode::Sync);
        mapped.read_selection();
        let mut answer = Self::default();
        match name {
            "map" | "flatMap" => {
                if name == "flatMap" { mapped.join(mapped.select("*")); }
                answer.add("*".into(), mapped);
            }
            "sort" | "toSorted" | "filter" => { answer.add("*".into(), item); answer.read_operand(&mapped); }
            "find" | "findLast" => { answer = item; answer.read_operand(&mapped); }
            "reduce" | "reduceRight" => { answer = seed; answer.join(mapped); }
            _ => answer.read_operand(&mapped),
        }
        (answer, effects)
    }

    /// W-1a (2026-12-15): a shallow copy of this value (`[...xs]`, `{ ...o }`, `xs.slice()`): a new container, so not the
    /// shared value itself; its items and fields are the same values, so what is shared about it moves to them.
    ///
    /// A parameter or a callback's answer is copied when it is substituted: the copy step is kept on its path (`COPY`), so
    /// `fn copy(y) => [...y]` answers a copy of what it is given, not the value itself (`copy(roles).reverse()`).
    pub fn copied(mut self) -> Self {
        if self.fields.iter().any(|(k, _)| k.starts_with(GET)) {
            for (k, f) in std::mem::take(&mut self.fields) {
                self.add(k.strip_prefix(GET).map(String::from).unwrap_or(k), f);
            }
        }
        for (w, module) in std::mem::take(&mut self.origins) {
            add_rest(&mut self.rest_origins, (w, module, vec![]));
        }
        // a copy of a copy is one copy (its names written after it, `overwrite`, gather on the one step): a chain of copies
        // and choices keeps one path per parameter, not one per subset of the copies (2026-12-15, signature size)
        let step = |p: &mut Vec<String>| if !p.last().is_some_and(|l| l.starts_with(COPY)) { p.push(COPY.into()); };
        for (_, _, p) in &mut self.args { step(p); }
        for a in std::mem::take(&mut self.args) { args_add(&mut self.args, a); }
        for (_, _, p, _) in &mut self.answers { step(p); }
        self
    }

    /// A record field written by name (`{ …, key: v }`): it overrides what came before under that name — an earlier field
    /// of it, and a copied value's unnamed fields (`rest_origins`).
    pub fn set_field(&mut self, key: String, v: Self) {
        self.overwrite(&key);
        self.add(key, v);
    }

    /// (2026-12-15) A name a record defines for certain after what came before (`{ k: roles, ...{ k: [] } }`, the spread
    /// writes `k` in any case): what came before under it is gone — an earlier field, a copy's unnamed fields
    /// (`rest_origins`) and a parameter copied there (its copy step lists the names written after it).
    pub fn overwrite(&mut self, key: &str) {
        self.fields.retain(|(k, _)| k.strip_prefix(GET).unwrap_or(k) != key);
        for (_, _, except) in &mut self.rest_origins {
            if !except.iter().any(|k| k == key) { except.push(key.into()); }
        }
        let paths = self.args.iter_mut().map(|(_, _, p)| p).chain(self.answers.iter_mut().map(|(_, _, p, _)| p));
        for p in paths {
            let Some(last) = p.last_mut().filter(|k| k.starts_with(COPY)) else { continue };
            let mut except = copy_except(last);
            if !except.iter().any(|k| k == key) { except.push(key.into()); }
            *last = format!("{COPY}{}", serde_json::to_string(&except).unwrap());
        }
    }

    pub fn at(mut self, path: &[String]) -> Self {
        for k in path.iter().rev() {
            let mut parent = Self::default();
            parent.add(k.clone(), self);
            self = parent;
        }
        self
    }

    pub fn legacy(paths: Vec<Vec<String>>) -> Self {
        let mut v = Self::default();
        for path in paths {
            v.join(Self::action().at(&path));
        }
        v
    }

    /// AC-1h: the paths where it is an action that awaits
    pub fn await_paths(&self) -> Vec<Vec<String>> {
        let mut paths = vec![];
        if self.awaits { paths.push(vec![]); }
        for (k, v) in self.members() {
            for mut p in v.await_paths() {
                p.insert(0, k.into());
                paths.push(p);
            }
        }
        paths
    }
    pub fn paths(&self, effect: Effect) -> Vec<Vec<String>> {
        let mut paths = vec![];
        if self.effect == Some(effect) {
            paths.push(vec![]);
        }
        for (k, v) in self.members() {
            for mut p in v.paths(effect) {
                p.insert(0, k.into());
                paths.push(p);
            }
        }
        paths
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn argument(i: usize) -> Value {
        Value { args: vec![(0, Argument::One(i), vec![])].into(), ..Value::default() }
    }
    fn deferred(target: Value) -> Value {
        Value { answers: vec![(target, Actuals::default(), vec![], false)].into(), ..Value::default() }
    }

    #[test]
    fn alternatives_preserve_order_and_multiplicity_inside_each_body() {
        let body = |ids: &[usize]| Value {
            runs: ids.iter().map(|&id| (argument(id), Actuals::default(), Mode::Sync)).collect(),
            ..Value::default()
        };
        let bodies = [body(&[0]), body(&[0,0]), body(&[1,0]), body(&[0,1])];
        let union = |order: [usize; 4]| {
            let mut v = Value::default();
            for i in order { v.join_with(bodies[i].clone(), true); }
            v
        };
        let mut v = union([0,1,2,3]);
        let reversed = union([3,2,1,0]);
        assert_eq!(v, reversed);
        v.join_with(reversed.clone(), true);
        assert_eq!(v, reversed);
        assert_eq!(v.runs.len(), 7);
        assert_eq!(v.blocks.len(), 4);
        v.join(reversed);
        assert_eq!(v.runs.len(), 14);
    }

    #[test]
    fn repeated_blocks_charge_logical_calls_and_substitute_once() {
        use std::cell::Cell;
        let ctx = Value { args: vec![(0, Argument::Context { context: "a#theme".into() }, vec![])].into(), ..Value::default() };
        let mut runs: DeferredRuns = vec![
            (ctx, vec![argument(1), argument(1)].into(), Mode::Return),
            (argument(0), vec![argument(2), argument(1)].into(), Mode::Sync),
        ].into();
        let mut n = 2;
        while n <= CALL_LIMIT {
            let value = Value { runs: runs.clone(), ..Value::default() };
            assert_eq!(value.runs.len(), n);
            assert_eq!(value.runs.period().len(), 2);
            assert!(value.calls_fit());
            let visits = Cell::new(0);
            let callee = Value { result: Some(Box::new(value)), ..Value::default() };
            let budget = Cell::new(CALL_LIMIT * 2);
            let (_, effects) = callee.invoke_inner(vec![argument(2), argument(1), argument(0)], Mode::Await,
                None, 32, &budget, &|key| {
                    assert_eq!(key, "a#theme");
                    visits.set(visits.get() + 1);
                    argument(3)
                });
            assert_eq!(visits.get(), 1);
            assert_eq!(budget.get(), CALL_LIMIT * 2 - 1 - n);
            assert_eq!(effects.runs.len(), n);
            assert_eq!(effects.runs.period().len(), 2);
            for (i, (target, actual, mode)) in effects.runs.iter().enumerate() {
                let even = i % 2 == 0;
                assert_eq!(target, &argument(if even { 3 } else { 2 }));
                assert_eq!(actual.unique().count(), if even { 1 } else { 2 });
                assert_eq!(*mode, if even { Mode::Await } else { Mode::Sync });
            }
            runs.append_all(runs.clone());
            n *= 2;
        }
        assert!(!Value { runs, ..Value::default() }.calls_fit());
    }

    #[test]
    fn repeated_blocks_match_flat_calls_at_exhaustion() {
        use std::cell::Cell;
        let captured = Value { origins: vec![(7, false)].into(), owned: true, cleanup: true, ..Value::default() };
        let other = Value { origins: vec![(8, false)].into(), ..captured.clone() };
        let action = Value { inputs: vec![(9, vec!["x".into()])].into(), awaits: true,
            result: Some(Box::new(Value { promise: vec!["E".into()].into(), ..Value::default() })), ..Value::action() };
        // Equal public shapes with different lexical origins are distinct.
        let one = |v| DeferredRuns::from(vec![(argument(0), Actuals::from(vec![v]), Mode::Sync)]);
        let mut separate = one(captured.clone());
        separate.append_all(one(other.clone()));
        assert_eq!(separate.period().len(), 2);
        let mut nested = one(deferred(argument(0)));
        nested.repeat(CALL_LIMIT / 2);
        assert!(Value { runs: nested.clone(), ..Value::default() }.calls_fit());
        nested.append_all(one(deferred(argument(0))));
        assert!(!Value { runs: nested, ..Value::default() }.calls_fit());
        for mode in [Mode::Return, Mode::Opaque, Mode::Catch(vec!["E".into()])] {
            let mut block: DeferredRuns = vec![
                (argument(0), vec![deferred(argument(1)), captured.clone(), captured.clone()].into(), mode),
                (argument(1), vec![captured.clone(), other.clone()].into(), Mode::Sync),
            ].into();
            block.append_all(block.clone());
            block.append_all(block.clone());
            // Wire format omits local origins. Compare that separately
            // and keep the original origins in the invocation control.
            let flat: DeferredRuns = block.iter().cloned().collect();
            let wire = serde_json::to_string(&block).unwrap();
            assert_eq!(wire, serde_json::to_string(&flat).unwrap());
            assert_eq!(serde_json::from_str::<DeferredRuns>(&wire).unwrap().len(), 8);
            assert_eq!(flat.period().len(), 8);
            assert_eq!(flat, block);
            for fuel in [1, 2, 32] {
                for left in 0..=16 {
                    let run = |runs| {
                        let budget = Cell::new(left);
                        let callee = Value { result: Some(Box::new(Value { runs, ..Value::default() })), ..Value::default() };
                        let result = callee.invoke_inner(vec![action.clone(), argument(3)], Mode::Await, None, fuel, &budget, &|_| unreachable!());
                        (result, budget.get())
                    };
                    assert_eq!(run(block.clone()), run(flat.clone()), "fuel {fuel}, budget {left}");
                }
            }
        }
    }

    // A use of the same callback result as both arguments is counted
    // once within a call, once again for a second use of that call.
    #[test]
    fn sharing_preserves_the_call_budget() {
        use std::cell::Cell;
        let packed = || Actuals::from(vec![deferred(argument(0)), deferred(argument(0))]);
        let run = |shared: bool, fuel, limit| {
            let a = packed();
            assert_eq!(a.unique().count(), 1);
            let b = if shared { a.clone() } else { packed() };
            let runs = vec![(argument(0), a, Mode::Return), (argument(1), b, Mode::Sync)].into();
            let budget = Cell::new(limit);
            let out = Value { runs, ..Value::default() }.apply(
                &[argument(0), argument(1)], None, 0, fuel, &budget, &|_| unreachable!(),
            );
            (out, budget.get())
        };
        for fuel in [1, 2, 32] {
            for limit in 0..=4 {
                let answer = run(true, fuel, limit);
                assert_eq!(answer, run(false, fuel, limit), "fuel {fuel}, budget {limit}");
                if fuel == 1 { continue; }
                assert_eq!(answer.1, limit.saturating_sub(2));
                for (i, (_, actuals, _)) in answer.0.runs.iter().enumerate() {
                    let v = actuals.unique().next().unwrap();
                    assert_eq!(v.opaque, limit <= i);
                    assert_eq!(v.answers.len(), usize::from(limit > i));
                }
            }
        }
    }

    #[test]
    fn deferred_arguments_keep_their_binding() {
        let args = [argument(0)];
        let same = |v: Value| v.unchanged(&args, 0, &mut 8);
        assert!(same(deferred(argument(0))));
        assert!(!same(deferred(argument(1))));
        assert!(!same(Value { writes: vec!["x".into()].into(), ..deferred(argument(0)) }));
        for marker in [SAMPLE, SNAPSHOT, "bind"] {
            let mut v = deferred(argument(0));
            v.answers[0].2.push(marker.into());
            assert!(!same(v));
        }
        let ctx = Argument::Context { context: "a#theme".into() };
        let value = Value { args: vec![(0, ctx, vec![])].into(), ..Value::default() };
        assert!(!same(deferred(value.clone())));
        let actual = value.apply(&args, None, 0, 32, &std::cell::Cell::new(8), &|_| Value::action());
        assert_eq!(actual.effect, Some(Effect::Action));
    }

    /// W-1a (2026-12-15, third review): `a0 = { ...roles }; aN = on > N ? { ...aPrev, kN: [] } : aPrev`, as the checker
    /// builds it (a spread is `copied`, a named field `set_field`, a choice `join`): one rest entry per shared value at any
    /// depth (it was 2^N), and `select` answers as the 2^N entries did (ref/units.ts, the unit of this name)
    #[test]
    fn copy_provenance_stays_one_entry_per_origin() {
        let shared = (7usize, true);
        let mut a = Value { origins: vec![shared].into(), ..Value::default() }.copied();
        for i in 1..=64 {
            let mut arm = a.clone().copied();
            arm.set_field(format!("k{i}"), Value::default());
            arm.join(a);
            a = arm;
            assert_eq!(a.rest_origins.len(), 1, "depth {i}");
        }
        assert_eq!(a.rest_origins[0].2, Vec::<String>::new());
        assert!(a.select("name").origins.contains(&shared));
        assert!(a.select("k5").origins.contains(&shared));
        // overridden in every arm: no arm gives the shared value's field
        let both = |x: &Value, v: Value| { let mut y = x.clone().copied(); y.set_field("k".into(), v); y };
        let mut c = both(&a, Value::default());
        c.join(both(&a, Value { awaits: true, ..Value::default() }));
        assert_eq!(c.rest_origins.len(), 1);
        assert!(!c.select("k").origins.contains(&shared));
        assert!(c.select("name").origins.contains(&shared));
        // two shared values stay two entries, each with its own exceptions
        let mut d = both(&a, Value::default());
        d.join(Value { origins: vec![(9, false)].into(), ..Value::default() }.copied());
        assert_eq!(d.rest_origins.len(), 2);
        assert!(!d.select("k").origins.contains(&shared) && d.select("k").origins.contains(&(9, false)));
    }

    /// (2026-12-15, item 3) A helper's copy is a copy where it is called (`fn copy(y) => [...y]`), a name written after
    /// the copy overrides it there (`fn over(y) => ({ ...y, k: … })`), and what an exported function answers keeps, through
    /// its printed signature, that it is shared — never which place (ref/units.ts, the unit of this name).
    #[test]
    fn copy_steps_and_shares_survive_substitution() {
        let roles = Value { origins: vec![(3, true)].into(), ..Value::default() };
        let param = || Value { args: vec![(0, Argument::One(0), vec![])].into(), ..Value::default() };
        let call = |body: Value, arg: Value| Value { result: Some(Box::new(body)), ..Value::default() }.invoke(vec![arg], Mode::Return).0;
        // a copy: not the place itself, its items are
        let copy = call(param().copied(), roles.clone());
        assert!(copy.origins.is_empty());
        assert!(copy.select("0").origins.contains(&(3, true)));
        // the same helper without the copy answers the place
        assert!(call(param(), roles.clone()).origins.contains(&(3, true)));
        // a name written after the copy: the argument's field of that name is gone, the others stay
        let mut over = param().copied();
        over.overwrite("k");
        let given = Value { fields: vec![("k".into(), roles.clone()), ("j".into(), roles.clone())].into(), ..Value::default() };
        let answer = call(over, given);
        assert!(answer.select("k").origins.is_empty());
        assert!(answer.select("j").origins.contains(&(3, true)));
        // a copy of a copy is still one copy step each, and the step reads back from a printed signature
        let printed = serde_json::to_string(&param().copied().public()).unwrap();
        let read: Value = serde_json::from_str(&printed).unwrap();
        assert!(call(read, roles.clone()).origins.is_empty());
        // shared, printed and read back where it is imported: the import is the place, with its kind; a copy's
        // overridden field is not
        let mut cfg = Value { rest_origins: vec![(4, false, vec!["x".into()])].into(), ..Value::default() };
        cfg.add("list".into(), Value { origins: vec![(5, true)].into(), ..Value::default() });
        let gives = Value { origins: vec![(3, true)].into(), fields: vec![("cfg".into(), cfg)].into(), ..Value::default() };
        let printed = serde_json::to_string(&gives.shared(&|_, _| true).public()).unwrap();
        assert!(!printed.contains("\"origins\"") && printed.contains("\"shares\""));
        let read: Value = serde_json::from_str::<Value>(&printed).unwrap().localized(9);
        assert_eq!(read.origins, vec![(9, true)].into());
        assert!(read.select("cfg").select("y").origins.contains(&(9, false)));
        assert!(!read.select("cfg").select("x").origins.contains(&(9, false)));
        assert!(read.select("cfg").select("list").origins.contains(&(9, true)));
        // an origin that names no place is not carried
        assert!(Value { origins: vec![(3, false)].into(), ..Value::default() }.shared(&|_, _| false).public().empty());
        // a list written out: the item by its place, a cut keeps the very items
        let list = Value { fields: vec![("0".into(), roles.clone())].into(), ..Value::default() };
        assert!(Value::collection_result("at", &list, &[Value::default()], &[Some(-1)], Some(2)).unwrap().origins.is_empty());
        assert!(Value::collection_result("at", &list, &[Value::default()], &[Some(-2)], Some(2)).unwrap().origins.contains(&(3, true)));
        assert!(Value::collection_result("slice", &list, &[Value::default()], &[Some(1)], Some(2)).unwrap().select("0").origins.is_empty());
        assert!(Value::collection_result("slice", &list, &[Value::default()], &[Some(0)], Some(2)).unwrap().select("0").origins.contains(&(3, true)));
    }
}
