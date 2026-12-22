//! What the compiler says of a program: a code, the rule it is of, a place and a message (guide/diagnostics.md).

use crate::ast::Span;

#[derive(Debug, Clone, PartialEq)]
pub struct Diagnostic {
    /// Exact source expression when available. Synthetic diagnostics fall back to the statement line.
    pub span: Span,
    pub code: String,
    pub rule: String,
    pub line: i64,
    pub msg: String,
    pub file: Option<String>,
}
impl Diagnostic {
    pub fn to_json(&self) -> serde_json::Value {
        let mut m = serde_json::Map::new();
        m.insert("code".into(), self.code.clone().into());
        m.insert("rule".into(), self.rule.clone().into());
        m.insert("line".into(), self.line.into());
        m.insert("msg".into(), self.msg.clone().into());
        if let Some(f) = &self.file {
            m.insert("file".into(), f.clone().into());
        }
        serde_json::Value::Object(m)
    }
}
