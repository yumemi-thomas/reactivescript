// @reactivescript/edits (packages/edits) end to end, through the app that uses it (examples/edits): the package built by
// `rxc build --lib` and installed as built, the app type-checked by rx-tsc, compiled for the browser and the server, and
// driven in Chromium against a server this file answers for, one question at a time. Nothing in the page counts requests
// for the test: the order an answer was asked in is the package's own.
// Needs the crate's release build, its WebAssembly one, runtime/dist, ref/node_modules and Playwright's Chromium.
// Usage: node compiler/test/edits.mjs
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { repo, install, compile, bundle } from "./edits-kit.mjs";

const ws = install("edits");
let pass = 0, fail = 0;
const check = (name, ok, got) => { ok ? pass++ : fail++; console.log(`${ok ? "  ✓" : "  ✗"} ${name}${ok ? "" : `\n      ${JSON.stringify(got)?.slice(0, 900)}`}`); };

// ---- types
const rxTsc = () => { try { execFileSync(process.execPath, [path.join(repo, "tooling/rx-language-server/bin/tsc.js"), "--noEmit", "-p", "tsconfig.json"], { cwd: ws, encoding: "utf8" }); return ""; } catch (e) { return String(e.stdout ?? "") + String(e.stderr ?? ""); } };
const main = path.join(ws, "src/main.rx"), good = readFileSync(main, "utf8");
const initial = rxTsc();
check("rx-tsc: the app, with the package's published types", initial === "", initial);
const refused = (name, edit, want) => { const bad = edit(good); if (bad === good) return check(name, false, "the edit changes nothing"); writeFileSync(main, bad); const out = rxTsc(); writeFileSync(main, good); check(name, want.test(out), out); };
refused("an edit of the wrong shape is refused where it is given", s => s.replace('{ kind: "remove", id: props.issue.id }', '{ kind: "remove", key: props.issue.id }'), /main\.rx\(\d+,\d+\): error TS2353/);
refused("what `apply` answers is what `read` answers", s => s.replace("apply: changed", "apply: describe"), /main\.rx\(\d+,\d+\): error TS/);
refused("`value` is typed by `read`", s => s.replace("{props.issue.title}</button>", "{props.issue.title}</button>").replace("issues.find(i => i.id == selected)", "issues.find(i => i.name == selected)"), /main\.rx\(\d+,\d+\): error TS2339/);

// ---- the app, for each side, with this server in place of its own
writeFileSync(path.join(ws, "src/api.js"), `const s = globalThis.server;
export const fetchIssues = filter => s.ask("read", filter);
export const sendChange = change => s.ask("save", change);
export const newId = () => "n" + (++s.ids);
`);
const program = compile(ws, "src/main.rx");
// The page's server. A question stays out until the test answers it. A read answers what the server held when it was
// answered, or, with { old: true }, when it was asked.
const serverScript = `globalThis.server = { ids: 0, out: [], log: [], rows: [{ id: "a", title: "A", open: true }, { id: "b", title: "B", open: true }, { id: "c", title: "C", open: false }],
  ask(kind, what) { if (this.sync) { const m = this.sync; this.sync = null; throw new Error(m); } return new Promise((ok, no) => { this.out.push({ n: this.out.length, kind, what, at: this.rows, ok, no, done: false }); this.log.push(kind); }); },
  open(kind) { return this.out.filter(q => !q.done && (!kind || q.kind === kind)); },
  take(c) { this.rows = c.kind === "add" ? [...this.rows, c.issue] : c.kind === "remove" ? this.rows.filter(i => i.id !== c.id) : this.rows.map(i => i.id !== c.id ? i : c.kind === "rename" ? { ...i, title: c.title } : { ...i, open: c.open }); },
  answer(q, how = {}) { if (typeof q === "number") q = this.out[q]; if (q.done) throw new Error("answered twice"); q.done = true;
    if (how.error) return q.no(new Error(how.error));
    if (q.kind === "save") { if (!how.lost) this.take(q.what); return q.ok(); }
    q.ok((how.old ? q.at : this.rows).filter(i => q.what === "all" || i.open === (q.what === "open")).map(i => ({ ...i }))); } };`;
const entry = hydrate => `import main from "${program}/dom/main.rx.js"; import { createApp } from "@reactivescript/runtime/web";
const app = createApp({ root: document.getElementById("app") }); globalThis.dispose = app.mount(main(app)${hydrate ? ", true" : ""}); globalThis.ready = true;`;
const js = { mount: bundle(ws, entry(false)), hydrate: bundle(ws, entry(true)) };

const { chromium } = createRequire(import.meta.url)("playwright");
const browser = await chromium.launch();
const problems = [];
async function open() {
  const page = await browser.newPage(); problems.length = 0;
  page.on("console", m => { if (["error", "warning"].includes(m.type())) problems.push(m.text().slice(0, 300)); }); page.on("pageerror", e => problems.push(String(e).slice(0, 300)));
  return drive(page);
}
function drive(page) {
  const settle = () => page.evaluate(async () => { for (let i = 0; i < 4; i++) await new Promise(r => setTimeout(r, 0)); });
  const t = {
    page, settle,
    async mount() { await page.setContent('<div id="app"></div>'); await page.addScriptTag({ content: serverScript }); await page.addScriptTag({ content: js.mount }); await settle(); },
    async answer(kind, what, how) { // the oldest open question of that kind (and of what it is about)
      await page.evaluate(([kind, what, how]) => { const q = server.open(kind).find(q => what == null || q.what === what || q.what.id === what || q.what.title === what || q.what.issue?.title === what); if (!q) throw new Error("no open " + kind + " " + what); server.answer(q, how); }, [kind, what, how]); await settle();
    },
    open: kind => page.evaluate(kind => server.open(kind).map(q => q.what.id ?? q.what.issue?.title ?? q.what), kind),
    rows: () => page.evaluate(() => [...document.querySelectorAll(".issue")].map(li => li.querySelector(".title").textContent + (li.querySelector("input").checked ? " (closed)" : "") + (li.classList.contains("saving") ? " …" : "")).join(", ")),
    failed: () => page.evaluate(() => [...document.querySelectorAll(".failed li")].map(li => [...li.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join("")).map(s => s.trim()).join(" | ")),
    text: sel => page.evaluate(sel => document.querySelector(sel)?.textContent.trim() ?? null, sel),
    async click(sel) { await page.click(sel); await settle(); },
    async fill(sel, v) { await page.fill(sel, v); await settle(); },
    async rename(title, to) { await t.click(`.issue:has-text("${title}") .title`); await t.fill(".draft", to); await t.click(".save"); },
    async remove(title) { await t.click(`.issue:has(.title:text-is("${title}")) .remove`); },
    async add(title) { await t.fill(".new", title); await t.click("form:has(.new) button"); },
  };
  return t;
}
const same = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), { got, want });

{ // ---- before the list has loaded
  const t = await open(); await t.mount(); await t.add("D"); await t.add("E"); await t.answer("save", "D", { error: "full" });
  same("an edit on a list still loading can fail", [await t.text(".loading"), await t.failed()], ["loading…", "Adding “D” did not work: full"]);
  await t.answer("read", "all", { old: true }); same("and the other is on the list when it lands", await t.rows(), "A, B, C (closed), E …");
  await t.answer("save", "E"); await t.answer("read"); same("then the server's", await t.rows(), "A, B, C (closed), E");
  check("no errors or warnings", !problems.length, problems); await t.page.close();
}
{ // ---- the list cannot be read at all
  const t = await open(); await t.mount(); await t.add("D"); await t.answer("read", "all", { error: "down" });
  same("the read's own boundary", (await t.text(".unread")).split(" try")[0], "The list could not be loaded: down");
  await t.click(".reload"); await t.answer("read", "all", { error: "still down" }); check("asked again, and down again", (await t.text(".unread")).includes("still down"), await t.text(".unread"));
  await t.answer("save", "D"); await t.answer("read"); same("the answer asked after the save brings the list back", await t.rows(), "A, B, C (closed), D");
  check("no errors or warnings", !problems.length, problems); await t.page.close();
}
{ // ---- three edits out, each on its own
  const t = await open(); await t.mount();
  same("loading, then the list", [await t.text(".loading"), await t.rows()], ["loading…", ""]);
  await t.answer("read"); same("the first answer", await t.rows(), "A, B, C (closed)");
  await t.rename("A", "A1"); await t.remove("B"); await t.add("D");
  same("three edits show at once", await t.rows(), "A1 …, C (closed), D …");
  await t.answer("save", "a", { error: "conflict" });
  same("one is refused: it alone goes, with its message, while the others are out", [await t.rows(), await t.failed()], ["A, C (closed), D …", "Renaming to “A1” did not work: conflict"]);
  await t.answer("save", "D"); same("one is accepted: it stays while the list is asked again", await t.rows(), "A, C (closed), D");
  await t.answer("save", "b", { error: "not yours" });
  same("the second refusal has its own message", [await t.rows(), await t.failed()], ["A, B, C (closed), D", "Renaming to “A1” did not work: conflict | Deleting did not work: not yours"]);
  await t.answer("read"); same("the new answer holds the accepted one, once", await t.rows(), "A, B, C (closed), D");
  await t.click(".failed li:first-child .dismiss"); same("one failure dismissed, the other kept", await t.failed(), "Deleting did not work: not yours");
  await t.click(".failed .retry"); same("the other tried again", [await t.rows(), await t.failed(), await t.open("save")], ["A, C (closed), D", "", ["b"]]);
  await t.answer("save"); await t.answer("read"); same("and accepted", await t.rows(), "A, C (closed), D");
  check("no errors or warnings", !problems.length, problems); await t.page.close();
}
{ // ---- a save the server never answers
  const t = await open(); await t.mount(); await t.answer("read");
  await t.rename("A", "stalled"); await t.add("D");
  same("the input clears at once beside a stalled save", await t.page.inputValue(".new"), "");
  await t.answer("save", "D", { error: "full" }); same("a failure shows beside a stalled save", [await t.rows(), await t.failed()], ["stalled …, B, C (closed)", "Adding “D” did not work: full"]);
  await t.remove("B"); await t.answer("save", "b"); await t.answer("read"); same("an accepted edit lands beside it", await t.rows(), "stalled …, C (closed)");
  await t.click(".filter:nth-child(2)"); await t.answer("read", "open"); same("the filter changes beside it", await t.rows(), "stalled …");
  // a failure before the first `await`: `save` throws
  await t.page.evaluate(() => { server.sync = "offline"; }); await t.add("E"); same("a save that throws is a refusal, shown at once", (await t.failed()).split(" | ")[1], "Adding “E” did not work: offline");
  check("no errors or warnings", !problems.length, problems); await t.page.close();
}
{ // ---- reads out of order, and a refresh that fails
  const t = await open(); await t.mount(); await t.answer("read");
  await t.rename("A", "A1"); await t.remove("B"); await t.answer("save", "a"); // asks: read 2
  await t.answer("save", "b"); // asks: read 3
  await t.answer("read", "all", { old: true }); // read 2 was asked before b's deletion was accepted
  same("an answer asked before an edit was accepted does not drop the edit", await t.rows(), "A1, C (closed)");
  await t.answer("read", "all", { error: "gateway" });
  same("a refresh that fails is not the edit's failure", [await t.rows(), await t.failed(), (await t.text(".behind")).startsWith("Saved, but the list may be out of date: gateway")], ["A1, C (closed)", "", true]);
  await t.click(".reload"); await t.answer("read"); same("reload clears it", [await t.rows(), await t.text(".behind")], ["A1, C (closed)", null]);
  await t.rename("A1", "A2"); await t.answer("save", "a"); await t.remove("C"); await t.answer("save", "c"); const two = await t.open("read");
  await t.page.evaluate(() => server.answer(server.open("read")[1])); same("the newer answer first", [two.length, await t.rows()], [2, "A2"]);
  await t.answer("read", "all", { old: true }); same("the older one after it changes nothing", await t.rows(), "A2");
  check("no errors or warnings", !problems.length, problems); await t.page.close();
}
{ // ---- another filter's list is still out when the server answers the edits
  const t = await open(); await t.mount(); await t.answer("read");
  await t.rename("A", "A1"); await t.remove("B"); await t.click(".filter:nth-child(2)"); await t.answer("save", "a", { error: "conflict" });
  same("a failure shows at once, whatever is still loading", await t.failed(), "Renaming to “A1” did not work: conflict");
  same("while the list waits for the filter's answer (H-2)", await t.rows(), "A1 …, C (closed)");
  await t.answer("read", "open"); same("and the list", await t.rows(), "A");
  check("no errors or warnings", !problems.length, problems); await t.page.close();
}
{ // ---- another filter, and back
  const t = await open(); await t.mount(); await t.answer("read");
  await t.click('.issue:has-text("A") input'); same("closing A", await t.rows(), "A (closed) …, B, C (closed)");
  await t.click(".filter:nth-child(2)"); await t.answer("read", "open"); same("the open list, with A leaving it", await t.rows(), "B");
  await t.add("D"); await t.click(".filter:nth-child(3)"); await t.answer("read", "closed"); same("the closed list: an open issue being added is not in it; A is not known there yet", await t.rows(), "C (closed)");
  await t.answer("save", "a"); await t.answer("read", "closed"); same("the list asked again is the one on screen", await t.rows(), "A (closed), C (closed)");
  await t.click(".filter:nth-child(1)"); await t.answer("read", "all", { old: true }); same("back to all: D still on its way", await t.rows(), "A (closed), B, C (closed), D …");
  await t.click(".filter:nth-child(2)"); await t.answer("save", "D"); // accepted while `open` is asked: the re-ask is for `open`
  same("the re-ask follows the page", await t.open("read"), ["open", "open"]);
  await t.page.evaluate(() => server.answer(server.open("read")[1])); same("the first answer to either is the filter's list", await t.rows(), "B, D");
  await t.answer("read", "open", { old: true }); same("and the older one after it changes nothing", await t.rows(), "B, D");
  check("no errors or warnings", !problems.length, problems); await t.page.close();
}
{ // ---- the editor: its own per issue, and a failure after it has closed
  const t = await open(); await t.mount(); await t.answer("read");
  await t.click('.issue:has-text("A") .title'); await t.fill(".draft", "draft of A"); await t.click('.issue:has-text("B") .title');
  same("another issue has another draft", await t.page.inputValue(".draft"), "B");
  await t.click('.issue:has-text("A") .title'); same("and coming back starts over", await t.page.inputValue(".draft"), "A");
  await t.fill(".draft", "A1"); await t.click(".save"); await t.click('.issue:has-text("B") .title'); await t.fill(".draft", "typing"); await t.answer("save", "a", { error: "conflict" });
  same("A's failure shows after its editor closed, and B's draft is untouched", [await t.failed(), await t.page.inputValue(".draft")], ["Renaming to “A1” did not work: conflict", "typing"]);
  check("no errors or warnings", !problems.length, problems); await t.page.close();
}
{ // ---- Solid's keyed store keeps the changed fields of a row that left, when the same row object returns
  const t = await open(); await t.mount(); await t.answer("read");
  await t.rename("B", "B1"); await t.remove("B1"); same("renamed, then deleted", await t.rows(), "A, C (closed)");
  await t.page.evaluate(() => { const [rename, remove] = server.open("save"); server.answer(rename, { error: "no 1" }); server.answer(remove, { error: "no 2" }); }); await t.settle();
  same("both refused: the row is back as the server has it", await t.rows(), "A, B, C (closed)");
  await t.rename("B", "B2"); await t.remove("B2"); await t.answer("save", "b", { error: "no 3" }); await t.answer("save", "b", { error: "no 4" });
  same("and again, one at a time", await t.rows(), "A, B, C (closed)");
  check("no errors or warnings", !problems.length, problems); await t.page.close();
}
{ // ---- the page closes with edits out
  const t = await open(); await t.mount(); await t.answer("read"); await t.rename("A", "A1"); await t.add("D");
  await t.page.evaluate(() => { dispose(); }); await t.answer("save", "a"); await t.answer("save", "D", { error: "late" }); await t.settle();
  check("answers after the page closed are harmless, and the save was sent", !problems.length && await t.page.evaluate(() => server.rows[0].title) === "A1", problems);
  await t.page.close();
}
{ // ---- a filter that is only guessed, and taken back
  writeFileSync(path.join(ws, "src/glance.rx"), `import { createEdits } from "@reactivescript/edits"
import { changed } from "./issues"
import { fetchIssues, sendChange } from "./api.js"
import type { Filter } from "./api.js"
export default component App() {
  source filter: Filter := "all"
  edits = createEdits({ key: filter, read: fetchIssues, save: sendChange, apply: changed })
  issues key id = edits.value
  action glance() {
    try {
      guess filter := "open"
      await sendChange({ kind: "remove", id: "glance" })
    } catch (e) {}
  }
  <main>
    <button class="glance" onClick={glance} />
    <button class="rename" onClick={() => { edits.run({ kind: "rename", id: "a", title: "A1" }) }} />
    {errored fallback(e) { <p>{e.message}</p> } { {loading fallback { <p>loading</p> } {
      {for issue in issues { <p class="issue"><b class="title">{issue.title}</b><input type="checkbox" checked={!issue.open} /></p> }}
    }} }}
  </main>
}
`);
  const glance = compile(ws, "src/glance.rx", ["dom"]), main = js.mount;
  js.mount = bundle(ws, entry(false).replace(`${program}/dom/main.rx.js`, `${glance}/dom/glance.rx.js`));
  for (const before of [false, true]) {
    const t = await open(); await t.mount(); await t.answer("read");
    if (before) { await t.click(".rename"); await t.answer("save", "a"); await t.answer("read"); }
    const rows = before ? "A1, B, C (closed)" : "A, B, C (closed)";
    await t.click(".glance"); await t.answer("read", "open"); same("the guessed filter's list", await t.rows(), rows.replace(", C (closed)", ""));
    if (before) { await t.click(".rename"); await t.answer("save", "a"); } // asks for the guessed filter; the answer comes once the guess is gone
    await t.answer("save", "glance"); while ((await t.open("read")).length) await t.answer("read"); same(before ? "taken back, after an edit made meanwhile" : "taken back", await t.rows(), rows);
    await t.click(".rename"); await t.answer("save", "a"); while ((await t.open("read")).length) await t.answer("read");
    same("an edit after it", await t.rows(), "A1, B, C (closed)"); check("no errors or warnings", !problems.length, problems); await t.page.close();
  }
  // a filter that another list is asked for too: the change waits for both, and the edit is accepted in between
  writeFileSync(path.join(ws, "src/glance.rx"), readFileSync(path.join(ws, "src/glance.rx"), "utf8").replace("  action glance", "  also = await fetchIssues(filter)\n  action glance").replace("<button class=\"glance\" onClick={glance} />", "<button class=\"glance\" onClick={() => { filter := \"open\" }} />").replace("{for issue in issues {", "<i class=\"also\">{also.length}</i>{for issue in issues {"));
  compile(ws, "src/glance.rx", ["dom"]); js.mount = bundle(ws, entry(false).replace(`${program}/dom/main.rx.js`, `${glance}/dom/glance.rx.js`));
  const t = await open(); await t.mount(); while ((await t.open("read")).length) await t.answer("read"); same("two lists", [await t.rows(), await t.text(".also")], ["A, B, C (closed)", "3"]);
  await t.click(".glance"); await t.page.evaluate(() => server.answer(server.open("read")[1])); await t.settle(); await t.click(".rename"); await t.answer("save", "a"); same("the change waits for the second", [await t.rows(), await t.text(".also"), await t.open("read")], ["A, B, C (closed)", "3", ["open", "all"]]);
  await t.answer("read", "all"); await t.answer("read", "open"); same("a list asked for the filter that was on screen is not shown for the new one", [await t.rows(), await t.text(".also")], ["A1, B", "2"]);
  check("no errors or warnings", !problems.length, problems); await t.page.close();
  js.mount = main;
}
{ // ---- a list that is never answered: \`reload\`, or an accepted edit, asks the same question again, and that answer is the list
  const t = await open(); await t.mount(); await t.add("D");
  same("the first list is never answered", [await t.text(".loading"), await t.open("read")], ["loading…", ["all"]]);
  await t.answer("save", "D"); same("an accepted edit asks for it again", await t.open("read"), ["all", "all"]);
  await t.page.evaluate(() => server.answer(server.open("read")[1])); await t.settle(); same("and its answer is the list", [await t.rows(), await t.text(".loading")], ["A, B, C (closed), D", null]);
  await t.rename("A", "A1"); await t.page.evaluate(() => server.answer(server.open("read")[0], { old: true })); await t.settle(); same("the first one, answered after all, changes nothing", await t.rows(), "A1 …, B, C (closed), D");
  await t.answer("save", "a"); await t.answer("read");
  // a filter whose list is never answered
  await t.rename("B", "B1"); await t.click(".filter:nth-child(2)"); await t.answer("save", "b", { error: "no" });
  same("a filter's list is never answered: the old one stays, and the failure shows", [await t.rows(), await t.failed()], ["A1, B1 …, C (closed), D", "Renaming to “B1” did not work: no"]);
  await t.remove("D"); await t.answer("save"); await t.page.evaluate(() => server.answer(server.open("read")[1], { error: "gateway" })); await t.settle(); same("asking again can fail too", await t.rows(), "A1, B1 …, C (closed), D");
  await t.click(".issue:has-text(\"A1\") input"); await t.answer("save", "a"); await t.page.evaluate(() => server.answer(server.open("read")[1])); await t.settle(); same("the next answer brings the page to the filter, with nothing left over", [await t.rows(), await t.failed(), await t.text(".behind")], ["B", "Renaming to “B1” did not work: no", null]);
  await t.answer("read", "open", { old: true }); same("late, it changes nothing", await t.rows(), "B");
  // it fails, after it was asked again
  await t.rename("B", "B2"); await t.click(".filter:nth-child(1)"); await t.answer("save", "b"); await t.answer("read", "all", { error: "down" }); check("the list fails", (await t.text(".unread"))?.includes("down"), await t.text(".unread"));
  await t.answer("read"); same("and what was asked after it brings it back, with no third question", [await t.rows(), await t.open("read")], ["A1 (closed), B2, C (closed)", []]);
  check("no errors or warnings", !problems.length, problems); await t.page.close();
}
// ---- the key is a record the page holds: a source, changed a field at a time. It is also the page for row identity: each
// row of \`issues key id\` has an input of its own, uncontrolled, and an editor with a draft.
writeFileSync(path.join(ws, "src/query.rx"), `import { createEdits } from "@reactivescript/edits"
import { changed } from "./issues"
import { fetchIssues, sendChange } from "./api.js"
import type { Change, Filter, Issue } from "./api.js"
type Query = { status: Filter; page: number }
fn read(q: Query) => fetchIssues(q.status)
fn apply(issues: Issue[], change: Change, q: Query): Issue[] => changed(issues, change, q.status)
component Note(props: { id: string }) {
  source draft := ""
  <input class="draft" data-of={props.id} value={draft} onInput={e => { draft := e.currentTarget.value }} />
}
export default component App() {
  source q: Query := { status: "all", page: 1 }
  edits = createEdits({ key: q, read, save: sendChange, apply })
  issues key id = edits.value
  <main>
    <button class="open" onClick={() => { q.status := "open" }} /><button class="all" onClick={() => { q := { page: 1, status: "all" } }} /><button class="closed" onClick={() => { q.status := "closed" }} />
    <button class="reload" onClick={() => { edits.reload() }} />
    <button class="rename" onClick={() => { edits.run({ kind: "rename", id: "a", title: "A1" }) }} /><button class="close" onClick={() => { edits.run({ kind: "state", id: "a", open: false }) }} />
    <p class="failed">{edits.failed.map(f => f.error).join(" ")}</p>
    {errored fallback(e) { <p class="unread">{e.message}</p> } { {loading fallback { <p class="loading">loading</p> } {
      <ul>{for issue in issues { <li class="issue"><b class="title">{issue.title}</b><input type="checkbox" checked={!issue.open} /><input class="own" /><Note id={issue.id} /></li> }}</ul>
    }} }}
  </main>
}
`);
const query = compile(ws, "src/query.rx"), queryJs = h => bundle(ws, entry(h).replace(`${program}/dom/main.rx.js`, `${query}/dom/query.rx.js`));
{
  const main = js.mount; js.mount = queryJs(false);
  const t = await open(); await t.mount(); await t.answer("read");
  await t.click(".close"); await t.click(".open"); await t.answer("save"); same("a record key: what is asked again is the key the page is moving to", await t.open("read"), ["open", "open"]);
  await t.answer("read"); await t.answer("read"); same("and the page shows its list", await t.rows(), "B");
  await t.click(".closed"); await t.click(".all"); await t.click(".open"); await t.click(".closed"); const asked = await t.open("read");
  await t.page.evaluate(() => server.answer(server.open("read")[3])); await t.settle(); same("switched quickly: the last one is shown", [asked, await t.rows()], [["closed", "all", "open", "closed"], "A (closed), C (closed)"]);
  while ((await t.open("read")).length) await t.answer("read", null, { old: true }); same("and the others, late, change nothing", await t.rows(), "A (closed), C (closed)");
  await t.click(".reload"); await t.answer("read", "closed", { error: "gateway" }); same("a reload that fails leaves it", await t.rows(), "A (closed), C (closed)");
  await t.click(".all"); await t.answer("read", "all"); await t.click(".reload"); await t.page.evaluate(() => { server.rows = server.rows.map(r => ({ ...r, title: r.title + "'" })); }); await t.answer("read", "all");
  same("a reload is shown though the record's fields were written in another order", await t.rows(), "A' (closed), B', C' (closed)");
  // row identity
  const mark = () => t.page.evaluate(() => { globalThis.rows = [...document.querySelectorAll(".own")]; const b = rows[1]; b.value = "typing"; b.focus(); b.setSelectionRange(2, 4); });
  const kept = () => t.page.evaluate(() => { const now = [...document.querySelectorAll(".own")], b = rows[1]; return { same: now.map((e, i) => e === rows[i]), focus: document.activeElement === b, value: b.value, at: [b.selectionStart, b.selectionEnd], draft: document.querySelector('[data-of="b"]').value }; });
  await t.fill('[data-of="b"]', "a draft"); await mark();
  const still = { same: [true, true, true], focus: true, value: "typing", at: [2, 4], draft: "a draft" };
  const press = async sel => { await t.page.evaluate(sel => document.querySelector(sel).click(), sel); await t.settle(); };   // without taking the focus
  await press(".rename"); same("\`issues key id\`: an edit to one row leaves the others' elements, focus, selection and drafts", [await t.rows(), await kept()], ["A1 (closed), B', C' (closed)", still]);
  await t.answer("save", "a", { error: "no" }); same("so does its refusal", await kept(), still);
  await press(".rename"); await t.answer("save", "a"); await t.answer("read", "all"); same("and the server's answer", [await t.rows(), await kept()], ["A1 (closed), B', C' (closed)", still]);
  check("no errors or warnings", !problems.length, problems); await t.page.close();
  js.mount = main;
}
{ // ---- rendered on the server, and hydrated
  const { createApp, generateHydrationScript } = await import(pathToFileURL(path.join(ws, "node_modules/@reactivescript/runtime/dist/server.js")).href);
  let visits = 0;
  globalThis.server = { ids: 0, ask: (kind, filter) => new Promise((ok, no) => setTimeout(() => globalThis.down ? no(new Error("down")) : ok([{ id: "a", title: `A${globalThis.visit}`, open: true }, { id: "b", title: "B", open: true }]), 5)) };
  const served = (await import(pathToFileURL(path.join(program, "ssr/main.rx.js")).href)).default;
  const http = createServer((rq, res) => {
    globalThis.down = rq.url === "/down";
    if (rq.url !== "/" && rq.url !== "/down") { res.statusCode = 404; return res.end(); }
    globalThis.visit = ++visits; res.setHeader("content-type", "text/html");
    res.write(`<!doctype html><html><head>${generateHydrationScript()}</head><body><div id="app">`); let first = true;
    const app = createApp({ request: new Request("http://localhost/") });
    app.stream(served(app), { write: s => { res.write(s); if (first) { first = false; res.write(`</div>`); } }, end: () => res.end(`<script>${serverScript.replace("rows: [", `rows: [{ id: "a", title: "A" + ${visits}, open: true }].concat([`).replace("open: false }]", "open: false }]).filter((r, i, a) => a.findIndex(x => x.id === r.id) === i && r.id !== \"c\")")}</script><script>${js.hydrate.replace(/<\/script/g, "<\\/script")}</script></body></html>`) });
  });
  await new Promise(r => http.listen(0, "127.0.0.1", r));
  for (const visit of [1, 2]) {
    const t = await open(); await t.page.goto(`http://127.0.0.1:${http.address().port}/`); await t.page.waitForFunction(() => globalThis.ready); await t.settle();
    same(`visit ${visit}: served and hydrated, with nothing asked again`, [await t.rows(), await t.page.evaluate(() => server.log)], [`A${visit}, B`, []]);
    await t.rename("A", "new"); await t.answer("save", "a");
    same("an edit accepted before the page has asked anything stays on the served answer", await t.rows(), "new, B");
    await t.page.evaluate(() => { server.rows = server.rows.map(r => r.id === "b" ? { ...r, title: "B (theirs)" } : r); });
    await t.answer("read"); same("and the page's own answer replaces both", await t.rows(), "new, B (theirs)");
    await t.remove("new"); await t.answer("save", "a", { error: "no" }); same("a refusal after hydration", [await t.rows(), await t.failed()], ["new, B (theirs)", "Deleting did not work: no"]);
    check("no errors or warnings", !problems.length, problems); await t.page.close();
  }
  const t = await open(); await t.page.goto(`http://127.0.0.1:${http.address().port}/down`); await t.page.waitForFunction(() => globalThis.ready); await t.settle();
  check("a list the server could not read is served as its failure", (await t.text(".unread"))?.startsWith("The list could not be loaded:") && !(await t.open("read")).length, [await t.text("#app"), await t.open("read")]);
  await t.click(".reload"); same("and asked by the page when it is tried again", await t.open("read"), ["all"]); while ((await t.open("read")).length) await t.answer("read"); same("which brings it back", await t.rows(), "A3, B");
  await t.page.close(); http.close();
}
{ // ---- a record key, served and hydrated
  const { createApp, generateHydrationScript } = await import(pathToFileURL(path.join(ws, "node_modules/@reactivescript/runtime/dist/server.js")).href);
  globalThis.down = false; globalThis.visit = "";   // the server of the visits above: its module is loaded already
  const served = (await import(pathToFileURL(path.join(query, "ssr/query.rx.js")).href)).default;
  let html = ""; const app = createApp({ request: new Request("http://localhost/") });
  await new Promise(end => app.stream(served(app), { write: s => { html += html ? s : s + "</div>"; }, end }));
  const script = serverScript.replace('{ id: "c", title: "C", open: false }', "");
  const t = await open(); await t.page.route("http://localhost/", r => r.fulfill({ contentType: "text/html", body: `<!doctype html><html><head>${generateHydrationScript()}</head><body><div id="app">${html}<script>${script}</script><script>${queryJs(true).replace(/<\/script/g, "<\\/script")}</script></body></html>` }));
  await t.page.goto("http://localhost/"); await t.page.waitForFunction(() => globalThis.ready); await t.settle();
  same("a record key served and hydrated, with nothing asked again", [await t.rows(), await t.page.evaluate(() => server.log)], ["A, B", []]);
  await t.click(".reload"); await t.page.evaluate(() => { server.rows = server.rows.map(r => ({ ...r, title: r.title + "'" })); }); await t.answer("read", "all"); same("a reload replaces the served answer", await t.rows(), "A', B'");
  await t.click(".close"); await t.click(".open"); await t.answer("save"); same("the re-ask is for the new key", await t.open("read"), ["open", "open"]);
  await t.page.evaluate(() => server.answer(server.open("read")[1])); await t.settle(); same("the newer answer is its list", await t.rows(), "B'");
  await t.answer("read", "open", { old: true }); same("the older one changes nothing", await t.rows(), "B'");
  check("no errors or warnings", !problems.length, problems); await t.page.close();
}
await browser.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
