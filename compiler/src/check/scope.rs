//! What a program declares and where: its symbols, the scopes names are found in, and the regions they live in.
//!
//! The walk fills these and every rule reads them, so reading is free (`names[s]`, `regions[r]`) and changing one is said:
//! `edit`. Nothing here knows of the checker: a question that needs only names is a method of `Names` (beside the rules that
//! ask it), and cannot reach what the rules keep.
use super::*;
use std::ops::Index;

#[derive(Default)]
pub(super) struct Names<'a> {
    syms: Vec<Sym<'a>>,
    envs: Vec<Env>,
    root: Option<EId>,
    /// a component's name, by its root region
    components: HashMap<RId, SId>,
    /// MO-1d: the symbols import declarations bound, which no declaration in a nested block may shadow
    imports: HashSet<SId>,
    /// EF-1b: a type declared in this module, by name: its text
    types: HashMap<String, String>,
    /// SF-3b: which equations are constants, as far as it was asked
    pub(super) constants: std::cell::RefCell<HashMap<SId, Option<()>>>,
}
impl<'a> Index<SId> for Names<'a> {
    type Output = Sym<'a>;
    fn index(&self, s: SId) -> &Sym<'a> {
        &self.syms[s]
    }
}
impl<'a> Names<'a> {
    pub(super) fn edit(&mut self, s: SId) -> &mut Sym<'a> {
        &mut self.syms[s]
    }
    pub(super) fn len(&self) -> usize {
        self.syms.len()
    }
    pub(super) fn all(&self) -> impl Iterator<Item = &Sym<'a>> {
        self.syms.iter()
    }
    /// A symbol of no scope: what a rule stores where a name would stand, or one bound by `put`.
    pub(super) fn new_sym(&mut self, s: Sym<'a>) -> SId {
        self.syms.push(s);
        self.syms.len() - 1
    }
    /// A scope; the first one is the module's.
    pub(super) fn env(&mut self, parent: Option<EId>, region: RId) -> EId {
        self.envs.push(Env { vars: IndexMap::new(), parent, region });
        let env = self.envs.len() - 1;
        self.root.get_or_insert(env);
        env
    }
    pub(super) fn root(&self) -> EId {
        self.root.unwrap()
    }
    pub(super) fn put(&mut self, env: EId, name: String, s: SId) {
        self.envs[env].vars.insert(name, s);
    }
    /// A constant (`let`, a parameter, a row binding): bound, not part of the model.
    pub(super) fn set_value(&mut self, env: EId, name: &str, line: i64) {
        let s = self.new_sym(Sym::new(SymKind::Value, name, self.reg(env), line));
        self.put(env, name.to_string(), s);
    }
    pub(super) fn names_component(&mut self, region: RId, s: SId) {
        self.components.insert(region, s);
    }
    pub(super) fn component(&self, region: RId) -> Option<SId> {
        self.components.get(&region).copied()
    }
    pub(super) fn declared_components(&self) -> impl Iterator<Item = (RId, &'a Decl)> + '_ { self.components.iter().filter_map(|(&r, &s)| Some((r, self[s].comp.filter(|_| self[s].comp_region == Some(r))?))) }
    pub(super) fn component_where(&self, is: impl Fn(RId) -> bool) -> Option<RId> { self.components.keys().copied().find(|&r| is(r)) }
    pub(super) fn import(&mut self, s: SId) {
        self.imports.insert(s);
    }
    pub(super) fn is_import(&self, s: SId) -> bool {
        self.imports.contains(&s)
    }
    pub(super) fn declare_type(&mut self, name: &str, text: &str) {
        self.types.entry(name.to_string()).or_insert_with(|| text.to_string());
    }
    /// The text of a type this module declares.
    pub(super) fn declared_type(&self, name: &str) -> Option<&String> {
        self.types.get(name)
    }
    /// What `n` names at `env` (RG-7a: the nearest scope that binds it).
    pub(super) fn lookup(&self, env: EId, n: &str) -> Option<SId> {
        let mut at = Some(env);
        while let Some(e) = at {
            if let Some(s) = self.here(e, n) { return Some(s); }
            at = self.outer(e);
        }
        None
    }
    /// What this scope itself binds `n` to.
    pub(super) fn here(&self, env: EId, n: &str) -> Option<SId> {
        let vars = &self.envs[env].vars;
        if vars.len() <= 8 { return vars.iter().find_map(|(k, &s)| (k == n).then_some(s)); }
        vars.get(n).copied()
    }
    /// All this scope itself binds.
    pub(super) fn bound(&self, env: EId) -> impl Iterator<Item = SId> + '_ {
        self.envs[env].vars.values().copied()
    }
    pub(super) fn names(&self, env: EId) -> impl Iterator<Item = (&str, SId)> + '_ {
        self.envs[env].vars.iter().map(|(n, &s)| (n.as_str(), s))
    }
    pub(super) fn outer(&self, env: EId) -> Option<EId> {
        self.envs[env].parent
    }
    pub(super) fn reg(&self, env: EId) -> RId {
        self.envs[env].region
    }
}

#[derive(Default)]
pub(super) struct Regions {
    list: Vec<Region>,
    /// the regions and the computations the model has numbered
    seq: usize,
}
impl Index<RId> for Regions {
    type Output = Region;
    fn index(&self, r: RId) -> &Region {
        &self.list[r]
    }
}
impl Regions {
    pub(super) fn edit(&mut self, r: RId) -> &mut Region {
        &mut self.list[r]
    }
    /// The model's next number.
    pub(super) fn number(&mut self) -> usize {
        self.seq += 1;
        self.seq - 1
    }
    pub(super) fn open(&mut self, parent: Option<RId>, component: bool) -> RId {
        let (id, r) = (self.number(), self.list.len());
        let depth = parent.map(|p| self[p].depth + 1).unwrap_or(0);
        let comp = if component { Some(r) } else { parent.and_then(|p| self[p].component) };
        self.list.push(Region { id, depth, parent, component: comp, is_component_root: component, provides: IndexSet::new(), catches: None, kids: None, kids_field: None, js: false, draft: None, sig: None, key: None });
        r
    }
}
