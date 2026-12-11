//! MO-3. Sparse value semantics, mirrored by ref/src/value.ts. Field pairs preserve
//! source order, including integer keys. A missing entry adds no restrictions.
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Effect {
    Action,
    Io,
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
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub args: Vec<(usize, usize, Vec<String>)>, // enclosing call depth, argument index, path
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
            inputs: self.inputs.clone(),
            ..Self::default()
        };
        for (_, _, p) in &mut out.args {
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
        for (_, f) in &mut self.fields {
            f.shift(by, bound);
        }
        if let Some(result) = &mut self.result {
            result.shift(by, bound + 1);
        }
    }

    pub fn public(mut self) -> Self {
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
    pub fn apply(mut self, args: &[Self], depth: usize) -> Self {
        for (k, v) in std::mem::take(&mut self.fields) {
            self.add(k, v.apply(args, depth));
        }
        if let Some(result) = self.result.take() {
            let nested = result.apply(args, depth + 1);
            if !nested.empty() {
                self.result = Some(Box::new(nested));
            }
        }
        for (d, i, path) in std::mem::take(&mut self.args) {
            if d != depth {
                self.args.push((if d > depth { d - 1 } else { d }, i, path));
                continue;
            }
            if let Some(arg) = args.get(i) {
                let mut v = arg.project(&path);
                v.shift(depth, 0);
                self.join(v);
            }
        }
        self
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
