//! What the checker says: refusals and advice, each once. Rules add to it and cannot read or change what was said.
use super::*;

#[derive(Default)]
pub(super) struct Report<'a> {
    diags: Vec<Diagnostic>,
    advice: Vec<Diagnostic>,
    /// the module the diagnostics name
    file: Option<String>,
    /// MO-8l: where the project chose to accept what rests on a draft's undecided default (`Opts::drafts_advice`)
    drafts_advice: Option<&'a str>,
    /// MO-8l: while set, a refusal rests on this draft's undecided default and names it (`draft_suffix`)
    draft_note: Option<(String, &'static str)>,
}
impl<'a> Report<'a> {
    pub(super) fn new(opts: &Opts<'a>) -> Self {
        Report { file: opts.file.clone(), drafts_advice: opts.drafts_advice, ..Report::default() }
    }
    /// CP-9b (2026-12-18): a reading cut at the depth limit claims nothing — what was said before the cut is withdrawn,
    /// and the refusal for depth stands alone (the one exception to "cannot change what was said").
    pub(super) fn cut(&mut self) {
        self.diags.clear();
        self.advice.clear();
    }
    /// Refuses, once a line and message; with `each_site`, once a place in the source too.
    pub(super) fn err(&mut self, span: Span, line: i64, code: &str, rule: &str, msg: String, each_site: bool) {
        let msg = match &self.draft_note { Some((g, q)) => format!("{msg}{}", draft_suffix(g, q)), None => msg };
        if !self.diags.iter().any(|d| d.code == code && d.line == line && d.msg == msg && (!each_site || d.span == span)) {
            self.diags.push(Diagnostic { span, code: code.into(), rule: rule.into(), line, msg, file: self.file.clone() });
        }
    }
    pub(super) fn advise(&mut self, span: Span, line: i64, code: &str, rule: &str, msg: String) {
        self.advice.push(Diagnostic { span, code: code.into(), rule: rule.into(), line, msg, file: self.file.clone() });
    }
    /// MO-8l (revised 2026-12-14, after review): a refusal that rests only on `g`'s undecided default. Refused by default,
    /// as the same declaration written by a person would be, with the question to decide and where; accepted as advice
    /// (`DRAFT_UNDECIDED`, naming the file that chose it) only where the project chose `drafts: "advice"`. Answers whether
    /// it was accepted. A ground that holds whatever the draft decides is never routed here (`check_snapshots`).
    pub(super) fn draft_advice(&mut self, span: Span, line: i64, code: &str, rule: &str, msg: String, g: &str, question: &str) -> bool {
        let Some(by) = self.drafts_advice else {
            self.err(span, line, code, rule, format!("{msg}{}", draft_suffix(g, question)), true);
            return false;
        };
        let msg = format!("{code} [{rule}] {msg} — but only by {g}'s generated draft, which leaves this undecided ({question}, in {}); accepted until decided because {by} chooses `drafts: \"advice\"` (MO-8l)", draft_home(g));
        if !self.advice.iter().any(|d| d.line == line && d.msg == msg && d.span == span) { self.advise(span, line, "DRAFT_UNDECIDED", "MO-8l", msg); }
        true
    }
    /// What is refused from here on rests on this draft's undecided default; answers what it rested on before.
    pub(super) fn rests_on(&mut self, note: Option<(String, &'static str)>) -> Option<(String, &'static str)> {
        std::mem::replace(&mut self.draft_note, note)
    }
    /// Whether a line was refused with one of these already.
    pub(super) fn told(&self, line: i64, codes: &[&str]) -> bool {
        self.diags.iter().any(|d| d.line == line && codes.contains(&d.code.as_str()))
    }
    /// All of it: refusals, then advice.
    pub(super) fn finish(self) -> (Vec<Diagnostic>, Vec<Diagnostic>) {
        (self.diags, self.advice)
    }
}

fn draft_suffix(g: &str, question: &str) -> String {
    format!(" — this rests on {g}'s generated draft. {question}. Review in {} (MO-8l)", draft_home(g))
}
fn draft_home(g: &str) -> String {
    if g.starts_with('.') { format!("the declaration beside {g}, its `//@ generated` line removed") } else { format!("rx-types/{g}.d.rx") }
}
