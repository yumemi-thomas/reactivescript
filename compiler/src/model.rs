//! The resolved model (spec/11 CP-6, issue #1): what the checker resolved, as facts a lowering or another analysis consumes
//! instead of recognising source spellings. `ref/src/model.ts` defines it; this is the same builder, filled by the same walk,
//! so `ref/crate.ts` diffs the two. Not a stable format: no one outside this crate depends on it yet.
//!
//! A read is of a reactive symbol (a source, an equation, props, a context through `use`) and carries its mode:
//! `tracked` (reactive scope, SC-1), `snapshot` (imperative scope SC-2, `peek` E-5, a seed E-4, a value parameter's
//! argument E-10) or `pre` (C-2), and a `probe` under `latest` / `pending?` (R-9, R-12).


#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReadMode {
    Tracked,
    Snapshot,
    Pre,
}
impl ReadMode {
    fn as_str(self) -> &'static str {
        match self {
            ReadMode::Tracked => "tracked",
            ReadMode::Snapshot => "snapshot",
            ReadMode::Pre => "pre",
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Read {
    pub sym: usize,
    pub mode: ReadMode,
    pub field: Option<String>,
    pub probe: Option<&'static str>,
}
#[derive(Debug, Clone, PartialEq)]
pub struct Write {
    pub sym: usize,
    pub op: &'static str,
    pub path: bool,
}
#[derive(Debug, Clone)]
pub struct ModelRegion {
    pub id: usize,
    pub kind: &'static str,
    pub parent: Option<usize>,
    pub name: Option<String>,
}
#[derive(Debug, Clone)]
pub struct ModelSymbol {
    pub name: String,
    pub kind: &'static str,
    pub region: usize,
    pub line: i64,
    pub question: Option<bool>,
    pub io: bool,
    pub from: Option<String>,
}
#[derive(Debug, Clone)]
pub struct Computation {
    pub id: usize,
    pub kind: &'static str,
    pub region: usize,
    pub line: i64,
    pub name: Option<String>,
    pub at: Option<String>,
    pub r#in: Option<usize>,
    pub reads: Vec<Read>,
    pub writes: Vec<Write>,
    pub calls: Vec<usize>,
}

/// Filled by the checker during its walk: symbols as they are bound (by the checker's own symbol index), computations as
/// the walk enters them.
#[derive(Default)]
pub struct ModelBuilder {
    pub regions: Vec<ModelRegion>,
    /// checker symbol index → model id
    ids: std::collections::HashMap<usize, usize>,
    order: Vec<usize>,
    pub computations: Vec<Computation>,
    cur: Option<usize>,
    pub snap: usize,
    pub probe: Option<&'static str>,
}

const READ_KINDS: &[&str] = &["source", "eq", "props", "context"];
const CALL_KINDS: &[&str] = &["fn", "action", "server", "import"];

impl ModelBuilder {
    pub fn region(&mut self, id: usize, kind: &'static str, parent: Option<usize>, name: Option<String>) {
        self.regions.push(ModelRegion { id, kind, parent, name });
    }
    /// (Round G) a symbol's id in the model, where it is one (ref's `idOf`).
    pub fn id_of(&self, index: usize) -> Option<usize> {
        self.ids.get(&index).copied()
    }
    /// A symbol bound (`kind` "value" is not one).
    pub fn sym(&mut self, index: usize, kind: &str) {
        if kind == "value" || self.ids.contains_key(&index) {
            return;
        }
        self.ids.insert(index, self.order.len());
        self.order.push(index);
    }
    pub fn within(&mut self, kind: &'static str, region: usize, line: i64, name: Option<String>, at: Option<String>) -> (Option<usize>, usize, Option<&'static str>) {
        let c = Computation { id: self.computations.len(), kind, region, line, name, at, r#in: self.cur, reads: vec![], writes: vec![], calls: vec![] };
        let saved = (self.cur, self.snap, self.probe);
        self.cur = Some(c.id);
        self.computations.push(c);
        self.snap = 0;
        self.probe = None;
        saved
    }
    pub fn leave(&mut self, saved: (Option<usize>, usize, Option<&'static str>)) {
        (self.cur, self.snap, self.probe) = saved;
    }
    pub fn read(&mut self, index: usize, kind: &str, imperative: bool, pre: bool, field: Option<&str>) {
        let (Some(cur), Some(&id)) = (self.cur, self.ids.get(&index)) else { return };
        if !READ_KINDS.contains(&kind) {
            return;
        }
        let mode = if pre {
            ReadMode::Pre
        } else if imperative || self.snap > 0 {
            ReadMode::Snapshot
        } else {
            ReadMode::Tracked
        };
        let r = Read { sym: id, mode, field: field.map(String::from), probe: self.probe };
        let c = &mut self.computations[cur];
        if !c.reads.contains(&r) {
            c.reads.push(r);
        }
    }
    pub fn write(&mut self, index: Option<usize>, op: &'static str, path: bool) {
        let (Some(cur), Some(index)) = (self.cur, index) else { return };
        let Some(&id) = self.ids.get(&index) else { return };
        let w = Write { sym: id, op, path };
        let c = &mut self.computations[cur];
        if !c.writes.contains(&w) {
            c.writes.push(w);
        }
    }
    pub fn call(&mut self, index: Option<usize>, kind: &str) {
        let (Some(cur), Some(index)) = (self.cur, index) else { return };
        let Some(&id) = self.ids.get(&index) else { return };
        if !CALL_KINDS.contains(&kind) {
            return;
        }
        let c = &mut self.computations[cur];
        if !c.calls.contains(&id) {
            c.calls.push(id);
        }
    }
    /// The model, given each recorded symbol as the checker ends with it: the builder's regions and computations are moved
    /// into it (the walk is over).
    pub fn finish(&mut self, file: &str, sym: impl Fn(usize) -> ModelSymbol) -> Model {
        Model { file: file.to_string(), regions: std::mem::take(&mut self.regions), symbols: self.order.iter().map(|&i| sym(i)).collect(), computations: std::mem::take(&mut self.computations) }
    }
}

/// A module's resolved model, typed; JSON only where it is printed (`rxc model`, `conform`: what `ref/crate.ts` diffs).
#[derive(Debug, Clone)]
pub struct Model {
    pub file: String,
    pub regions: Vec<ModelRegion>,
    pub symbols: Vec<ModelSymbol>,
    pub computations: Vec<Computation>,
}
impl Model {
    /// As `ref/src/model.ts` prints it; `file`: the file named (the module's path by default).
    pub fn write(&self, j: &mut crate::json::Json, file: Option<&str>) {
        j.obj();
        j.f_str("file", file.unwrap_or(&self.file));
        j.key("regions");
        j.arr();
        for r in &self.regions {
            j.obj();
            j.f_int("id", r.id);
            j.f_str("kind", r.kind);
            if let Some(p) = r.parent {
                j.f_int("parent", p);
            }
            j.f_ostr("name", r.name.as_deref());
            j.end();
        }
        j.end();
        j.key("symbols");
        j.arr();
        for (id, s) in self.symbols.iter().enumerate() {
            j.obj();
            j.f_int("id", id);
            j.f_str("name", &s.name);
            j.f_str("kind", s.kind);
            j.f_int("region", s.region);
            j.f_int("line", s.line);
            if let Some(q) = s.question {
                j.f_bool("question", q);
            }
            j.f_flag("io", s.io);
            j.f_ostr("from", s.from.as_deref());
            j.end();
        }
        j.end();
        j.key("computations");
        j.arr();
        for c in &self.computations {
            j.obj();
            j.f_int("id", c.id);
            j.f_str("kind", c.kind);
            j.f_int("region", c.region);
            j.f_int("line", c.line);
            j.f_ostr("name", c.name.as_deref());
            j.f_ostr("at", c.at.as_deref());
            if let Some(i) = c.r#in {
                j.f_int("in", i);
            }
            j.key("reads");
            j.arr();
            for r in &c.reads {
                j.obj();
                j.f_int("sym", r.sym);
                j.f_str("mode", r.mode.as_str());
                j.f_ostr("field", r.field.as_deref());
                j.f_ostr("probe", r.probe);
                j.end();
            }
            j.end();
            j.key("writes");
            j.arr();
            for w in &c.writes {
                j.obj();
                j.f_int("sym", w.sym);
                j.f_str("op", w.op);
                j.f_flag("path", w.path);
                j.end();
            }
            j.end();
            j.key("calls");
            j.arr();
            c.calls.iter().for_each(|x| j.int(x));
            j.end();
            j.end();
        }
        j.end();
        j.end();
    }
}
