//! W-1a (round H, re-check 18's F1): which `let` locals hold what they name across a change of the state — the emitter
//! wraps them in `__rt.hold`, as it does a local that names a whole source. ref/src/holds.ts.
use crate::ast::{any_node, Expr, ExprKind, Node, Stmt, StmtKind};

/// W-1a (round H, re-check 18's F1): whether a `let` local is read after its body may have changed the state — a later
/// statement reads it after a write, an `await` or a call of a name (an action) — or one statement that is not a plain
/// write both changes the state and reads it. Such a local is held (`__rt.hold`), as one that names a whole source is,
/// so that the write leaves what it holds as it was (the value it was bound to: 02 H-10). One read before any change
/// (`let t = xs.find(…); xs := xs.map(…)`) holds nothing: the row stays the list's own, its region kept.
/// ref/src/holds.ts `readAfterChange`.
pub fn read_after_change(ss: &[Stmt], name: &str) -> bool {
    let mentions = |n: Node| any_node(n, &|m| matches!(m, Node::E(Expr { k: ExprKind::Id(x) | ExprKind::Pre { name: x, .. }, .. }) if x == name));
    let changes = |n: Node| any_node(n, &|m| match m {
        Node::S(Stmt { k: StmtKind::Write { .. } | StmtKind::Optimistic { .. }, .. }) => true,
        Node::E(Expr { k: ExprKind::Await { .. }, .. }) => true,
        Node::E(Expr { k: ExprKind::Call { f, .. }, .. }) => matches!(f.k, ExprKind::Id(_)),
        _ => false,
    });
    let mut after = false;
    for s in ss {
        let reads = mentions(Node::S(s));
        if reads && after {
            return true;
        }
        if changes(Node::S(s)) {
            if reads && !matches!(s.k, StmtKind::Write { .. }) {
                return true;
            }
            after = true;
        }
    }
    false
}
