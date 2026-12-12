//! MO-3. Sparse value semantics, mirrored by ref/src/value.ts. Field pairs preserve
//! source order, including integer keys. A missing entry adds no restrictions.
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Effect {
    Action,
    Io,
}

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
    Context { context: String },
}

/// How the enclosing body consumes a callback's answer.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Return,
    Sync,
    Await,
    Catch(Vec<String>),
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Value {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub effect: Option<Effect>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub pending: bool,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub fails: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub rejects: Vec<String>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub owned: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub renders: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub instantiates: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub setup: Option<Setup>,
    /// Provider keys required at a returned factory's binding.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub needs: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub args: Vec<(usize, Argument, Vec<String>)>, // enclosing call depth, argument index, path
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub promise: Vec<String>, // rejection classes when this value is a promise
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub runs: Vec<(Value, Vec<Value>, Mode)>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub answers: Vec<(Value, Vec<Value>, Vec<String>, bool)>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub fields: Vec<(String, Value)>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result: Option<Box<Value>>,
    /// Local prop/context origins are discharged by the application pass.
    #[serde(skip)]
    pub inputs: Vec<(usize, Vec<String>)>,
}

impl Value {
    pub fn has_renders(&self) -> bool {
        self.renders || self.fields.iter().any(|(_, f)| f.has_renders())
    }
    pub fn has_owned(&self) -> bool {
        self.owned || self.fields.iter().any(|(_, f)| f.has_owned())
    }
    pub fn empty(&self) -> bool {
        self == &Self::default()
    }

    pub fn action() -> Self {
        Self {
            effect: Some(Effect::Action),
            ..Self::default()
        }
    }

    pub fn add(&mut self, key: String, v: Self) {
        if v.empty() {
            return;
        }
        if let Some((_, child)) = self.fields.iter_mut().find(|(k, _)| k == &key) {
            child.join(v);
        } else {
            self.fields.push((key, v));
        }
    }

    pub fn join(&mut self, other: Self) {
        if self.effect != Some(Effect::Action) {
            self.effect = other.effect.or(self.effect);
        }
        self.pending |= other.pending;
        self.owned |= other.owned;
        self.renders |= other.renders;
        self.instantiates |= other.instantiates;
        self.setup = match (self.setup, other.setup) {
            (Some(a), Some(b)) if a != b => Some(Setup::Mixed),
            (a, b) => a.or(b),
        };
        for k in other.needs {
            if !self.needs.contains(&k) { self.needs.push(k); }
        }
        for k in other.fails {
            if !self.fails.contains(&k) {
                self.fails.push(k);
            }
        }
        for k in other.rejects {
            if !self.rejects.contains(&k) {
                self.rejects.push(k);
            }
        }
        self.args.extend(other.args);
        for k in other.promise {
            if !self.promise.contains(&k) { self.promise.push(k); }
        }
        self.runs.extend(other.runs);
        self.answers.extend(other.answers);
        self.inputs.extend(other.inputs);
        for (k, v) in other.fields {
            self.add(k, v);
        }
        if let Some(v) = other.result {
            self.result.get_or_insert_with(Default::default).join(*v);
        }
    }

    pub fn select(&self, key: &str) -> Self {
        let mut out = Self {
            args: self.args.clone(),
            answers: self.answers.clone(),
            inputs: self.inputs.clone(),
            ..Self::default()
        };
        for (_, _, p) in &mut out.args {
            p.push(key.into());
        }
        for (_, _, p, _) in &mut out.answers {
            p.push(key.into());
        }
        for (_, p) in &mut out.inputs {
            p.push(key.into());
        }
        for (k, v) in &self.fields {
            if k == key || k == "*" || key == "*" {
                out.join(v.clone());
            }
        }
        out
    }

    pub fn project(&self, path: &[String]) -> Self {
        let mut v = self.clone();
        for k in path {
            if k == "**" {
                for (_, f) in v.fields.clone() {
                    v.join(f.project(&["**".into()]));
                }
                break;
            }
            v = v.select(k);
        }
        v
    }

    // Move under returned closures without capturing references bound inside this value.
    fn shift(&mut self, by: usize, bound: usize) {
        if by == 0 {
            return;
        }
        for (d, _, _) in &mut self.args {
            if *d >= bound {
                *d = d.saturating_add(by);
            }
        }
        for (f, args) in self.calls_mut() {
            f.shift(by, bound);
            for a in args { a.shift(by, bound); }
        }
        for (_, f) in &mut self.fields {
            f.shift(by, bound);
        }
        if let Some(result) = &mut self.result {
            result.shift(by, bound + 1);
        }
    }

    fn calls_mut(&mut self) -> impl Iterator<Item = (&mut Self, &mut Vec<Self>)> {
        self.runs.iter_mut().map(|(f, a, _)| (f, a))
            .chain(self.answers.iter_mut().map(|(f, a, _, _)| (f, a)))
    }

    pub fn map_contexts(&mut self, map: &dyn Fn(&mut String)) {
        self.needs.iter_mut().for_each(map);
        for (_, arg, _) in &mut self.args {
            if let Argument::Context { context } = arg { map(context); }
        }
        for (_, field) in &mut self.fields { field.map_contexts(map); }
        if let Some(result) = &mut self.result { result.map_contexts(map); }
        for (f, args) in self.calls_mut() {
            f.map_contexts(map);
            for a in args { a.map_contexts(map); }
        }
    }

    pub fn public(mut self) -> Self {
        for (f, args) in self.calls_mut() {
            *f = std::mem::take(f).public();
            for a in args { *a = std::mem::take(a).public(); }
        }
        self.inputs.clear();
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

    /// Replace references to parameters in the returned value with the corresponding argument parts.
    fn apply(mut self, args: &[Self], tail: Option<&Self>, depth: usize, fuel: usize, budget: &std::cell::Cell<usize>, context: &dyn Fn(&str) -> Self) -> Self {
        let sub = |v: Self| v.apply(args, tail, depth, fuel, budget, context);
        for (f, a) in self.calls_mut() {
            *f = sub(std::mem::take(f));
            for arg in a { *arg = sub(std::mem::take(arg)); }
        }
        // A callback's answer is already in the caller's scope. Never
        // substitute the original parameters into it a second time.
        let fields = std::mem::take(&mut self.fields);
        let result = self.result.take();
        let refs = std::mem::take(&mut self.args);
        for (f, a, path, wait) in std::mem::take(&mut self.answers) {
            let (answer, _) = f.invoke_inner(a, Mode::Return, None, fuel - 1, budget, context);
            self.join(if wait { answer.awaited() } else { answer }.project(&path));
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
        for (d, i, path) in refs {
            if d != depth {
                self.args.push((if d > depth { d - 1 } else { d }, i, path));
                continue;
            }
            let mut v = match i {
                Argument::One(index) => {
                    let Some(arg) = args.get(index) else { continue };
                    arg.project(&path)
                }
                Argument::Context { context: key } => context(&key).project(&path),
                Argument::Tail { rest } => match tail {
                    Some(list) => list.project(&path),
                    None => {
                        let mut list = Self::default();
                        for (k, arg) in args.iter().skip(rest).enumerate() {
                            if !arg.empty() { list.fields.push((k.to_string(), arg.clone())); }
                        }
                        list.project(&path)
                    }
                },
            };
            v.shift(depth, 0);
            self.join(v);
        }
        self
    }

    /// An await still consumes the promise after substitution of a callback.
    pub fn awaited(mut self) -> Self {
        self.promise.clear();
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
        self.invoke_inner(args, mode, tail, 32, &std::cell::Cell::new(1024), context)
    }

    fn invoke_inner(self, args: Vec<Self>, mode: Mode, tail: Option<&Self>, fuel: usize, budget: &std::cell::Cell<usize>, context: &dyn Fn(&str) -> Self) -> (Self, Self) {
        if fuel == 0 || budget.get() == 0 {
            let io = Self { effect: Some(Effect::Io), ..Self::default() };
            return (io.clone(), io);
        }
        budget.set(budget.get() - 1);
        let mut answer = self.result.map(|r| r.apply(&args, tail, 0, fuel, budget, context)).unwrap_or_default();
        let runs = std::mem::take(&mut answer.runs);
        let mut effects = Self {
            effect: self.effect,
            instantiates: self.instantiates || self.setup.is_some(),
            inputs: self.inputs,
            pending: answer.pending,
            fails: answer.fails.clone(),
            ..Self::default()
        };
        match mode {
            Mode::Sync => effects.promise.clone_from(&answer.promise),
            Mode::Await | Mode::Catch(_) => effects.join(Self { fails: answer.promise.clone(), ..Self::default() }),
            Mode::Return => effects.rejects.clone_from(&answer.promise),
        }
        if !self.args.is_empty() || !self.answers.is_empty() {
            let target = Self { args: self.args, answers: self.answers, ..Self::default() };
            answer.answers.push((target.clone(), args.clone(), vec![], false));
            effects.runs.push((target, args, mode.clone()));
        }
        for (target, actual, usage) in runs {
            let (_, nested) = target.invoke_inner(actual, if usage == Mode::Return { mode.clone() } else { usage }, None, fuel - 1, budget, context);
            effects.join(nested);
        }
        if let Mode::Catch(classes) = mode {
            effects.fails.retain(|c| !classes.is_empty() && (c == "Error" || !classes.contains(c)));
        }
        (answer, effects)
    }

    pub fn collection(name: &str, xs: Self, callback: Self, initial: Option<Self>) -> (Self, Self) {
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
        let mut answer = Self::default();
        match name {
            "map" | "flatMap" => {
                if name == "flatMap" { mapped.join(mapped.select("*")); }
                answer.add("*".into(), mapped);
            }
            "sort" | "toSorted" | "filter" => answer.add("*".into(), item),
            "find" | "findLast" => answer = item,
            "reduce" | "reduceRight" => { answer = seed; answer.join(mapped); }
            _ => {}
        }
        (answer, effects)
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

    pub fn paths(&self, effect: Effect) -> Vec<Vec<String>> {
        let mut paths = vec![];
        if self.effect == Some(effect) {
            paths.push(vec![]);
        }
        for (k, v) in &self.fields {
            for mut p in v.paths(effect) {
                p.insert(0, k.clone());
                paths.push(p);
            }
        }
        paths
    }
}
