//! 06 AC-1d, AC-1h across a module, a hook, a record, a context or a prop (2026-12-23; `ref/src/places.ts` is the same code).
//! What reading a value reads of the module's state, and what calling a function writes and reads of it in its caller's
//! change, each as a place: the source's declaration identity and the path in it. The value summary (`value.rs`) says which
//! sources a function writes, whenever it does; this says where in them, and only what the same change sees. It follows
//! names, fields, records, calls of an RX `fn` and `? :`, and says nothing of the rest: a place it does not know is no claim.
use serde::{Deserialize, Serialize};

/// [key, ...path]. A key is a source's identity (`./cart.rx#items`, `./cart.rx#useCart.items`, `./app.rx#cart.items` for the
/// instance bound to `cart`), or, for what is given from outside, `use <context>` or `props <region>`.
pub type Place = Vec<String>;
type Places = Vec<Place>;
pub const USE: &str = "use ";
pub const PROPS: &str = "props ";
/// In `again`, a run of this module, by its number: what it asks is known once all of them are read.
pub const RUN: &str = "@run";
/// The last of a path whose name is called: `rows.includes(x)` reads the rows, `api.save()` nothing of `api`. Which of the two a
/// name given from outside is, is known where it is given.
pub const CALLED: &str = "()";

/// from: where the value stands, a field of it one path further; uses: what else it was computed from. Of a function: moves,
/// what a call writes before its first `await` (a guess is told apart: it shows at once); late, after it; counts, whenever it does,
/// computed from the value it replaces, read plainly; sees, what it reads; asks, the
/// functions from outside it calls before its first `await`; turns, the places it writes as a function of the value there; hands, what
/// the values it stores, sends or gives on were computed from; puts, the places a parameter is written to as it is given; held, in
/// a signature, those of `turns` and `puts` an action of the module holds a write to; own: the prefix of its own sources, which
/// each instance replaces; result: what it answers. made: a call answered it, and what a method of it does is not known.
/// safe: a call of it rejects with nothing, as long as none of these does (R-f-6); without the word it may.
/// again: the declared questions a call of it asks again (AC-4b); without the word it may ask any.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct State {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub from: Places,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub uses: Places,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub moves: Places,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub late: Places,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub counts: Places,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sees: Places,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub asks: Places,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub turns: Places,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub hands: Places,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub held: Places,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub puts: Vec<(usize, Place)>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub own: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub made: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub safe: Option<Places>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub again: Option<Places>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub fields: Vec<(String, State)>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub result: Option<Box<State>>,
}
pub fn given(p: &Place) -> bool { p[0].starts_with(USE) || p[0].starts_with(PROPS) }
/// More places than this of one kind are not told apart: a module that reads more is read by its sources alone.
const MOST: usize = 48;
const DEEP: usize = 6;

/// Each once, and none that another one holds.
pub fn places(ps: impl IntoIterator<Item = Place>) -> Places {
    let mut out: Places = vec![];
    for p in ps {
        if out.iter().any(|q| p.starts_with(q)) { continue; }
        out.retain(|q| !q.starts_with(&p));
        out.push(p);
    }
    if out.len() <= MOST { return out; }
    let keys: indexmap::IndexSet<String> = out.into_iter().map(|mut p| p.swap_remove(0)).collect();
    keys.into_iter().map(|k| vec![k]).collect()
}
fn union(a: &Places, b: &Places) -> Places { places(a.iter().chain(b).cloned()) }

impl State {
    pub fn at(p: Place) -> State { State { from: vec![p], ..State::default() } }
    pub fn used(uses: Places) -> State { State { uses, ..State::default() } }
    pub fn nothing(&self) -> bool {
        self.lists().iter().all(|l| l.is_empty()) && self.puts.is_empty() && self.safe.is_none() && self.again.is_none() && self.fields.iter().all(|(_, f)| f.nothing()) && self.result.as_ref().is_none_or(|r| r.nothing())
    }
    fn lists(&self) -> [&Places; 10] { [&self.from, &self.uses, &self.moves, &self.late, &self.counts, &self.sees, &self.asks, &self.turns, &self.hands, &self.held] }
    fn lists_mut(&mut self) -> [&mut Places; 10] {
        [&mut self.from, &mut self.uses, &mut self.moves, &mut self.late, &mut self.counts, &mut self.sees, &mut self.asks, &mut self.turns, &mut self.hands, &mut self.held]
    }
    fn field(&self, k: &str) -> Option<&State> { self.fields.iter().find(|(n, _)| n == k).map(|(_, f)| f) }
    /// The value, also computed from what `u` says it uses.
    pub fn using(mut self, u: &State) -> State {
        self.uses = union(&self.uses, &u.uses);
        self.made |= u.made;
        self
    }
    /// What cannot reject in it, a few fields down: nothing else (R-f-6).
    pub fn only_safe(&self, depth: usize) -> State {
        if self.safe.as_ref().is_some_and(Vec::is_empty) { return State { safe: Some(vec![]), ..State::default() }; }
        if depth == 0 { return State::default(); }
        State { fields: self.fields.iter().map(|(k, f)| (k.clone(), f.only_safe(depth - 1))).filter(|(_, f)| !f.nothing()).collect(), ..State::default() }
    }
    /// The same said of what is given from outside at `p`.
    pub fn given_at(&self, p: Place) -> State {
        let fields = self.fields.iter().map(|(k, f)| (k.clone(), f.given_at(p.iter().cloned().chain([k.clone()]).collect()))).collect();
        State { from: vec![p], safe: self.safe.clone(), fields, ..State::default() }
    }
    /// One value or the other.
    pub fn either(&self, b: &State) -> State { self.either_at(b, 0) }
    fn either_at(&self, b: &State, depth: usize) -> State {
        let mut s = State::default();
        for ((to, x), y) in s.lists_mut().into_iter().zip(self.lists()).zip(b.lists()) { *to = union(x, y); }
        s.puts = self.puts.clone();
        s.puts.extend(b.puts.iter().filter(|p| !self.puts.contains(p)).cloned());
        s.own = self.own.clone().or_else(|| b.own.clone());
        s.made = self.made || b.made;
        if let (Some(x), Some(y)) = (&self.safe, &b.safe) { s.safe = Some(union(x, y)); }
        if let (Some(x), Some(y)) = (&self.again, &b.again) { s.again = Some(union(x, y)); }
        if depth < DEEP {
            let none = State::default();
            let mut names: Vec<&String> = vec![];
            for (k, _) in self.fields.iter().chain(&b.fields) { if !names.contains(&k) { names.push(k); } }
            s.fields = names.into_iter().map(|k| (k.clone(), self.field(k).unwrap_or(&none).either_at(b.field(k).unwrap_or(&none), depth + 1))).collect();
            if self.result.is_some() || b.result.is_some() {
                s.result = Some(Box::new(self.result.as_deref().unwrap_or(&none).either_at(b.result.as_deref().unwrap_or(&none), depth + 1)));
            }
        }
        s
    }
    /// Its field `k`; `*`: one of them, whichever: of what a field written here holds, nothing is said then.
    pub fn step(&self, k: &str) -> State {
        if k == CALLED {
            if !(self.moves.is_empty() && self.sees.is_empty() && self.asks.is_empty() && self.result.is_none() && self.fields.is_empty() && !self.made && (self.safe.is_none() || !self.from.is_empty())) { return State::default(); }
            let from = self.from.iter().filter(|p| p.len() > 1 && !(p.len() == 2 && p[0].starts_with(PROPS))).map(|p| if given(p) { p.iter().cloned().chain([k.to_string()]).collect() } else { p[..p.len() - 1].to_vec() }).collect();
            return State { from, uses: self.uses.clone(), ..State::default() };
        }
        let f = self.field(k);
        let mut out = f.cloned().unwrap_or_default();
        if f.is_none() {
            let on = |ps: &Places| -> Places { ps.iter().map(|p| p.iter().cloned().chain([k.to_string()]).collect()).collect() };
            out.from = on(&self.from);
            out.safe = self.safe.as_ref().filter(|s| !s.is_empty()).map(on);
        }
        out.uses = union(&out.uses, &self.uses);
        out.made |= self.made;
        out
    }
    /// Without what stands more than a few fields down, but for what it reads: a record of records twice named is as large as
    /// its names are many.
    pub fn shallow(self) -> State { self.shallow_at(DEEP) }
    fn shallow_at(mut self, depth: usize) -> State {
        if depth == 0 {
            let of = State { fields: std::mem::take(&mut self.fields), ..State::default() };
            self.uses = union(&self.uses, &of.reads());
            self.result = None;
            return self;
        }
        self.fields = self.fields.into_iter().map(|(k, f)| (k, f.shallow_at(depth - 1))).collect();
        self.result = self.result.map(|r| Box::new(r.shallow_at(depth - 1)));
        self
    }
    pub fn steps(self, path: &[String]) -> State { path.iter().fold(self, |s, k| s.step(k)) }
    /// A record's spread over what was written before it.
    pub fn spread(&self, s: &State) -> State {
        let mut out = self.either(s);
        let mut names: Vec<&String> = vec![];
        for (k, _) in self.fields.iter().chain(&s.fields) { if !names.contains(&k) { names.push(k); } }
        out.fields = names.into_iter().map(|k| (k.clone(), if s.field(k).is_some() { s.step(k) } else { self.step(k).either(&s.step(k)) })).collect();
        out
    }
    /// What reading it whole reads.
    pub fn reads(&self) -> Places {
        fn go(s: &State, out: &mut Places) {
            out.extend(s.from.iter().chain(&s.uses).cloned());
            for (_, f) in &s.fields { go(f, out); }
        }
        let mut out = vec![];
        go(self, &mut out);
        places(out)
    }
    /// The functions from outside a call of it calls.
    pub fn asked(&self) -> Places { places(self.from.iter().filter(|p| given(p)).chain(&self.asks).cloned()) }
    /// Every key through `key`.
    pub fn map_keys(&mut self, key: &dyn Fn(&mut String)) {
        for l in self.lists_mut() { for p in l { key(&mut p[0]); } }
        for (_, p) in &mut self.puts { key(&mut p[0]); }
        if let Some(o) = &mut self.own { key(o); }
        for p in self.safe.iter_mut().chain(&mut self.again).flatten() { key(&mut p[0]); }
        for (_, f) in &mut self.fields { f.map_keys(key); }
        if let Some(r) = &mut self.result { r.map_keys(key); }
    }
    /// What a call of a `fn` answers, its own sources under the name the instance is bound to; without one they are not told
    /// apart from another instance's, and nothing is said of them.
    pub fn instance(&self, own: Option<&str>, at: Option<&str>) -> State {
        let mut out = self.clone();
        let Some(own) = own else { return out };
        if let Some(at) = at { out.map_keys(&|k| if let Some(rest) = k.strip_prefix(own) { *k = format!("{at}.{rest}"); }); } else { out.forget(own); }
        out
    }
    fn forget(&mut self, own: &str) {
        for l in self.lists_mut() { l.retain(|p| !p[0].starts_with(own)); }
        self.puts.retain(|(_, p)| !p[0].starts_with(own));
        for (_, f) in &mut self.fields { f.forget(own); }
        if let Some(r) = &mut self.result { r.forget(own); }
    }
    /// As an export says it, in one order: nothing empty, and no prop of a component, which no importer can name.
    pub fn published(&self) -> Option<State> {
        let mut out = State::default();
        for (to, l) in out.lists_mut().into_iter().zip(self.lists()) {
            *to = l.iter().filter(|p| !p[0].starts_with(PROPS) && !p[0].contains("#@")).cloned().collect();
            to.sort();
        }
        out.puts = self.puts.iter().filter(|(_, p)| !p[0].contains("#@")).cloned().collect();
        out.puts.sort();
        out.fields = self.fields.iter().filter_map(|(k, f)| Some((k.clone(), f.published()?))).collect();
        out.fields.sort_by(|(a, _), (b, _)| a.cmp(b));
        if let Some(r) = self.result.as_ref().and_then(|r| r.published()) { out.result = Some(Box::new(r)); out.own = self.own.clone(); }
        out.made = self.made && !(out.from.is_empty() && out.uses.is_empty());
        out.safe = self.safe.clone().filter(Vec::is_empty);
        out.again = self.again.clone().filter(|a| !a.iter().any(|p| p[0] == RUN));
        if let Some(a) = &mut out.again { a.sort(); }
        (!out.nothing()).then_some(out)
    }
    /// Whether a signature may say so.
    pub fn sound(&self) -> bool {
        self.lists().iter().all(|l| l.iter().all(is_place)) && self.puts.iter().all(|(_, p)| is_place(p)) && self.own.as_ref().is_none_or(|o| o.contains('#'))
            && self.again.iter().flatten().all(|p| p.len() == 1 && is_place(p) && p[0].contains('#'))
            && self.fields.iter().all(|(_, f)| f.sound()) && self.result.as_ref().is_none_or(|r| r.sound())
    }
}
fn is_place(p: &Place) -> bool { p.first().is_some_and(|k| k.contains('#') || k == "props") }

/// One side of a crossing: the places it writes or reads, those given from outside among them, and what it calls from outside.
#[derive(Debug, Clone, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Side {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub at: Places,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub asks: Places,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Crosses { Stale, Lost, Beside, Holds }
/// Two things a component does in one change, of which one or both are given to it: `stale`, `first` writes and `then` reads
/// after it; `lost`, the call `first` is given a value computed from `then` as its argument `ix`; `beside`, `first` writes a held place as
/// a function of its value, and `then` stores, sends or gives on what it computed from a read there; `holds`, what it calls in a
/// change that ends later, `first` at once and `then` also after an `await`. Whether they meet is known where the component is applied, or where a context is provided. names: how the component spells the two.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Crossing {
    pub kind: Crosses,
    pub first: Side,
    pub then: Side,
    pub names: (String, String),
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ix: Option<usize>,
}
impl Side {
    pub fn new(at: Places, asks: Places) -> Side { Side { at: places(at), asks: places(asks) } }
    pub fn open(&self) -> bool { !self.asks.is_empty() || self.at.iter().any(given) }
    pub fn idle(&self) -> bool { self.at.is_empty() && self.asks.is_empty() }
}
impl Crossing {
    pub fn idle(&self) -> bool { self.first.idle() || self.then.idle() }
    fn all(&self) -> impl Iterator<Item = &Place> { self.first.at.iter().chain(&self.first.asks).chain(&self.then.at).chain(&self.then.asks) }
    /// Its places given from outside, in order.
    pub fn given(&self) -> Vec<&Place> { self.all().filter(|p| given(p)).collect() }
    /// With what `known` says of its places given from outside: a state, or none where it says nothing yet. `held`: the places
    /// a function puts its argument to while an action holds a write there, or without one those it turns.
    pub fn settle(&self, known: &mut dyn FnMut(&Place) -> Option<State>, held: &dyn Fn(&State, Option<usize>) -> Places) -> Crossing {
        let mut go = |s: &Side, first: bool| {
            let (mut at, mut asks): (Places, Places) = (vec![], vec![]);
            for p in &s.at { match if given(p) { known(p) } else { None } { Some(k) => at.extend(k.reads()), None => at.push(p.clone()) } }
            for p in &s.asks {
                let Some(k) = known(p) else { asks.push(p.clone()); continue };
                if self.kind == Crosses::Holds { asks.extend(k.asked()); at.extend(if first { k.moves } else { k.late }); }
                else if !first {
                    asks.extend(k.asked());
                    if self.kind == Crosses::Beside { at.extend(k.hands); }
                    if self.kind != Crosses::Beside || k.result.is_some() { at.extend(k.sees); }
                }
                else if self.kind == Crosses::Stale { asks.extend(k.asked()); at.extend(k.moves); }
                else if self.kind == Crosses::Beside { asks.extend(k.asked()); at.extend(held(&k, None)); }
                else { at.extend(held(&k, self.ix)); asks.extend(k.from.into_iter().filter(given)); }
            }
            Side::new(at, asks)
        };
        Crossing { kind: self.kind, first: go(&self.first, true), then: go(&self.then, false), names: self.names.clone(), ix: self.ix }
    }
    /// The place both sides have, as the first writes it.
    pub fn met(&self) -> Option<&Place> { self.first.at.iter().find(|a| !given(a) && self.then.at.iter().any(|b| meets(a, b))) }
    pub fn map_keys(&mut self, key: &dyn Fn(&mut String)) {
        for s in [&mut self.first, &mut self.then] { for p in s.at.iter_mut().chain(&mut s.asks) { key(&mut p[0]); } }
    }
    pub fn sound(&self) -> bool { self.all().all(is_place) && (self.kind == Crosses::Lost) == self.ix.is_some() }
}
/// The crossings of a component as its signature says them: its own props are `props`, in one order.
pub fn published_crossings(cs: &[Crossing], own: usize) -> Vec<Crossing> {
    let mine = format!("{PROPS}{own}");
    let mut out: Vec<(String, Crossing)> = vec![];
    for c in cs {
        if c.all().any(|p| p[0].contains("#@") || p[0].starts_with(PROPS) && p[0] != mine) { continue; }
        let mut c = c.clone();
        c.map_keys(&|k| if *k == mine { *k = "props".into(); });
        for s in [&mut c.first, &mut c.then] { s.at.sort(); s.asks.sort(); *s = Side::new(std::mem::take(&mut s.at), std::mem::take(&mut s.asks)); }
        let text = serde_json::to_string(&c).unwrap_or_default();
        if !out.iter().any(|(t, _)| *t == text) { out.push((text, c)); }
    }
    out.sort_by(|(a, _), (b, _)| a.cmp(b));
    out.into_iter().map(|(_, c)| c).collect()
}
pub fn meets(a: &Place, b: &Place) -> bool {
    a.iter().zip(b).enumerate().all(|(i, (x, y))| x == y || i > 0 && (x == "*" || y == "*"))
}
pub fn place_name(p: &Place) -> String {
    let k = &p[0];
    let own = k[k.rfind('#').map_or(0, |i| i + 1)..].rsplit('.').next().unwrap_or_default();
    std::iter::once(own).chain(p[1..].iter().map(String::as_str).take_while(|s| *s != "*")).collect::<Vec<_>>().join(".")
}
