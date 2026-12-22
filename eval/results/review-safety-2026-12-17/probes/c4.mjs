import { chk, clean, run, h } from "./lib.mjs";
// false-positive controls for feedback rule, peek and seeds, plus the hang a static rule misses
const host = { "host.js": "export const wait = async () => {}; export const size = el => 1; export const note = x => { (window.log ??= []).push(x); }", "host.d.rx": "export fn wait(): Promise<void>\nexport fn size(el: any): number\nexport fn note(x: any): void" };
const A = (d, v = "<p>{n}</p>") => ({ ...host, "main.rx": `import { wait, size, note } from "./host.js"
export default component App() {
  source n := 0
  source box: HTMLElement | undefined := undefined
  ${d}
  ${v}
}` });
const t = (n, f) => clean(chk(n, f).dir);
t("write only another source", A("source m := 0\n  effect (n) { note($0); m := 1 }"));
t("reset on change (seen flag)", A("source seen := 0\n  effect (n) { if ($0 > 3) { seen := $0 } }"));
t("write in cleanup of own input", A("effect (n) { return () => { n := 0 } }"));
t("write in onSettled", A("effect (n) { onSettled(() => { n := v => v + 1 }) }"));
t("peek own source in apply", A("effect (n) { note(peek(n)) }"));
t("seed from prop const literal", A("limit = 10\n  source left := limit"));
t("seed from const string template", A('a = "x"\n  source left := `${a}-1`'));
t("seed from const list len", A("xs = [1, 2]\n  source left := len(xs)"));
t("seed from source (should refuse)", A("source left := n"));
t("seed from cond of const", A("k = true\n  source left := k ? 1 : 2"));
for (const mode of ["development", "production"]) await run("cleanup writes own input", A("effect (n) { note($0); return () => { n := v => v + 1 } }", "<button onClick={() => { n := 1 }}>{n}</button>"), async p => { await p.click("button"); await p.waitForTimeout(200); return [await p.textContent("button"), (await p.evaluate(() => window.log)).length]; }, { mode });
await h.closeBrowser();
