const app = (decls, btn = "go()") => `import { send, ping } from "./api.js"
export default component App() {
  source n := 1
  source m := 0
  source on := true
${decls}
  <p>{n} {m} {on ? 1 : 0}</p>
  <button onClick={() => { ${btn} }}>x</button>
}
`;
const files = { "api.js": "", "api.d.rx": "export fn send(n: number): Promise<number>\nexport fn ping(n: number): void\n" };
const T = (name, want, d, b) => [name, want, app(d, b), files], L = "LOST_UPDATE";
export default [
  // the four variants and their neighbours: the second write comes after the `await` on every path
  T("in the try, after the await", "adv", "  action go() { m := n + 1; try { await send(1); n := 2 } catch {} }"),
  T("after the try", "adv", "  action go() { m := n + 1; try { await send(1) } catch {}\n n := 2 }"),
  T("in the catch", "adv", "  action go() { m := n + 1; try { await send(1) } catch { n := 2 } }"),
  T("in the finally", "adv", "  action go() { m := n + 1; try { await send(1) } catch {} finally { n := 2 } }"),
  T("after the try, then a second await", "adv", "  action go() { m := n + 1; try { await send(1) } catch {}\n n := 2\n try { await send(2) } catch {} }"),
  T("a guess first in the try", "adv", "  action go() { m := n + 1; try { guess on := false; await send(1) } catch {}\n n := 2 }"),
  T("one arm awaits, then the end", "adv", "  action go() { m := n + 1; if (on) { try { await send(1) } catch {} }\n n := 2 }"),
  T("nested try", "adv", "  action go() { m := n + 1; try { try { await send(1) } finally { n := 2 } } catch {} }"),
  // true positives: both in one change that waits
  T("same step, then an await", L, "  action go() { m := n + 1; n := 2; try { await send(1) } catch {} }"),
  T("both in the try before the await", L, "  action go() { try { m := n + 1; n := 2; await send(1) } catch {} }"),
  T("across the try's start", L, "  action go() { m := n + 1; try { n := 2; await send(1) } catch {} }"),
  T("one arm skips the await, and another await holds both", L, "  action go() { m := n + 1; if (on) { try { await send(1) } catch {} }\n n := 2\n try { await send(2) } catch {} }"),
  T("the try can fail before its await, and another holds both", L, "  action go() { m := n + 1; try { ping(1); await send(1) } catch {}\n n := 2\n try { await send(2) } catch {} }"),
  T("thrown before the await", L, "  action go() { m := n + 1; try { if (on) { throw Error(\"x\") } await send(1) } catch { n := 2; try { await send(2) } catch {} } }"),
  T("second segment", L, "  action go() { try { await send(1) } catch {}\n m := n + 1; n := 2; try { await send(2) } catch {} }"),
  T("after the await, with a launch", L, "  action save() { try { await send(2) } catch {} }\n  action go() { try { await send(1) } catch {}\n m := n + 1; n := 2; save() }"),
  T("inline action launched", L, "  action go() { m := n + 1; n := 2; action { try { await send(1) } catch {} } }"),
  T("through a called action", L, "  action move() { n := 2 }\n  action go() { m := n + 1; move(); try { await send(1) } catch {} }"),
  // nothing waits
  T("no await", "", "  action go() { m := n + 1; n := 2 }"),
  T("both after the last await", "", "  action go() { try { await send(1) } catch {}\n m := n + 1; n := 2 }"),
  T("latest", "adv", "  action go() { m := latest n + 1; n := 2; try { await send(1) } catch {} }"),
];
