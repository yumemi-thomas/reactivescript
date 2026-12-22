// Random schedules of edits against one server, in Chromium, on @reactivescript/edits as built (packages/edits).
// Each seed starts and answers up to ten edits (add, rename, close, delete), changes the filter and back, reloads,
// dismisses and tries again, in a random order (one seed in four keeps to edits that are mostly refused). The server takes an edit some time before it says so, may never say so,
// may refuse it, and answers a list as it stood at any moment between the question and the answer, or fails.
//
// What the screen must show is worked out here from what was sent and when, never from the package's own state:
//   rows    the newest-asked list that arrived for the filter on screen, with every edit still out, and every edit accepted
//           after that list was asked, done to it in the order they were started. While a filter's own list is out, the
//           rows stay as they were (spec/02 H-2). Its list is out until the first answer to it, or to the same question
//           asked again since (an accepted edit, a reload): a list that is never answered, the first one included, holds
//           nothing up once a later one is.
//   failed  exactly the edits refused and not dismissed, at every step, also while a list is out.
//   twice   no issue shows twice.
//   rest    when all that will be answered has been, the server's list with the edits never answered on it.
//
// Usage: node compiler/test/edits-schedules.mjs [seeds=200] [first=1] [--controls] [--guess] [--answered] [--trace] [--json <file>] [--prod]
//   --answered  every edit and list is answered in the end
//   --record    the key is a record the page holds in a source, changed field by field, or replaced with its fields in
//               another order
//   --guess     the same page written with `guess`, for comparison (it is not expected to pass)
//   --controls  also builds the package with one fault at a time; the schedules must notice each
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { install, compile, bundle } from "./edits-kit.mjs";

const args = process.argv.slice(2), flag = f => args.includes(f), nums = args.filter(a => /^\d+$/.test(a)).map(Number);
const [seeds = 200, first = 1] = nums, json = flag("--json") ? args[args.indexOf("--json") + 1] : null;
const { chromium } = createRequire(import.meta.url)("playwright");

const program = `import { createEdits } from "@reactivescript/edits"
import { changed, describe } from "./issues"
import { fetchIssues, next, sendChange } from "./api.js"
import type { Filter } from "./api.js"

export default component App() {
  source filter: Filter := "all"
  edits = createEdits({ key: filter, read: fetchIssues, save: sendChange, apply: changed })
  issues key id = edits.value
  failed key id = edits.failed
  action step() {
    let s = next()
    if (s.filter != null) { filter := s.filter }
    if (s.reload) { edits.reload() }
    if (s.dismiss != null) { edits.dismiss(s.dismiss) }
    if (s.change != null) { edits.run(s.change) }
  }
  <div>
    <button id="step" onClick={step} />
    <ul id="failed">{for f in failed { <li data-id={f.id}>{f.error}</li> }}</ul>
    <p id="behind">{errored fallback(e) { <i>unread</i> } { {loading fallback { <i>loading</i> } { <b>{edits.refreshError}</b> }} }}</p>
    {errored fallback(e) { <p id="unread">{e.message}</p> } { {loading fallback { <p id="loading">loading</p> } {
      <ul id="rows">{for i in issues { <li>{i.id}={i.title}{i.open ? "" : "x"}</li> }}</ul>
    }} }}
  </div>
}
`;
if (flag("--record") && flag("--guess")) throw new Error("--record is for createEdits");
// The same page, its key a record (a live one: Solid hands out a proxy that follows the source).
const recorded = program.replace("export default", `type Query = { page: number; where: { status: Filter; tags: string[] } }
fn read(q: Query) => fetchIssues(q.where.status)
fn apply(issues: Issue[], change: Change, q: Query): Issue[] => changed(issues, change, q.where.status)

export default`).replace('import type { Filter }', 'import type { Change, Filter, Issue }').replace('source filter: Filter := "all"', 'source filter: Query := { page: 1, where: { status: "all", tags: ["x"] } }').replace("read: fetchIssues", "read").replace("apply: changed", "apply")
  .replace("if (s.filter != null) { filter := s.filter }", "if (s.filter != null && s.whole) { filter := { where: { tags: [\"x\"], status: s.filter }, page: 1 } } else if (s.filter != null) { filter.where.status := s.filter }");
// The same page with a guess for each edit (guide/async.md section 3).
const guessed = program.replace('import { createEdits } from "@reactivescript/edits"\n', "").replace('import type { Filter } from "./api.js"', 'import type { Change, Filter } from "./api.js"\ntype Failed = { id: number; error: string }')
  .replace(/  edits = createEdits[\s\S]*?  action step/, () => `  issues key id = await fetchIssues(filter)
  source failed: Failed[] := []
  action run(change: Change) {
    try {
      guess issues := rows => changed(rows, change, filter)
      await sendChange(change)
      refresh issues
    } catch (e) {
      onFlush(() => { failed := fs => [...fs, { id: fs.length == 0 ? 1 : fs[fs.length - 1].id + 1, error: e.message }] })
    }
  }
  action step`).replace("edits.reload()", "refresh issues").replace("edits.dismiss(s.dismiss)", "let id = s.dismiss failed := fs => fs.filter(f => f.id != id)").replace("edits.run(", "run(").replace("<b>{edits.refreshError}</b>", "<b></b>");
const api = `export const fetchIssues = filter => server.read(filter);
export const sendChange = change => server.save(change);
export const next = () => server.step;
export const newId = () => "";
`;
const apiTypes = s => s + "export fn next(): { whole: boolean; filter: Filter | null; reload: boolean; dismiss: number | null; change: Change | null }\n";

// ---- in the page
const harness = `globalThis.play = async (seed, trace) => {
  const rng = (s => () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; })(seed * 7919);
  const pick = xs => xs[Math.floor(rng() * xs.length)], chance = p => rng() < p;
  const channel = new MessageChannel(); let woken; channel.port1.onmessage = () => woken();
  const settle = async () => { for (let i = 0; i < 6; i++) await new Promise(r => { woken = r; channel.port2.postMessage(0); }); };
  const belongs = (i, f) => f === "all" || i.open === (f === "open");
  const take = (rows, c, f = "all") => c.kind === "add" ? (rows.some(i => i.id === c.issue.id) || !belongs(c.issue, f) ? rows : [...rows, c.issue])
    : c.kind === "remove" ? rows.filter(i => i.id !== c.id) : rows.map(i => i.id !== c.id ? i : c.kind === "rename" ? { ...i, title: c.title } : { ...i, open: c.open }).filter(i => belongs(i, f));
  const show = rows => rows.map(i => i.id + "=" + i.title + (i.open ? "" : "x")).join(" ");
  let time = 0, truth = ["a", "b", "c"].map(id => ({ id, title: id, open: id !== "c" })), filter = "all", broken = false, paged = true;
  const edits = [], reads = [], refusals = [], st = { steps: 0, held: 0, hungSaves: 0, hungReads: 0, hungLists: 0, lateLists: 0, broughtBack: 0, afterFailing: 0, refused: 0, accepted: 0, failedReads: 0, aheadOfServer: 0, refusedShown: 0, failureHidden: 0, restWrong: 0 }, wrong = [], lines = [];
  globalThis.server = { step: null,
    read: f => new Promise((ok, no) => { const page = paged, list = page ? null : pageRead(); reads.push({ filter: f, asked: ++time, at: truth, ok, no, page, done: 0, list: list && !list.here && list.filter === f ? list : null }); paged = false; }),
    save: change => new Promise((ok, no) => { const e = edits.find(e => !e.sent && JSON.stringify(e.change) === JSON.stringify(change)); e.sent = true; e.ok = ok; e.no = no; }) };
  const root = document.createElement("div"); document.body.append(root);
  const errors = []; const onError = e => { errors.push(String(e.reason?.message ?? e.message)); e.preventDefault(); }; addEventListener("error", onError); addEventListener("unhandledrejection", onError);
  const dispose = mountAt(root);
  const el = id => root.querySelector("#" + id), text = id => el(id)?.textContent ?? null;
  const screen = () => el("rows") ? [...el("rows").children].map(li => li.textContent).join(" ") : el("unread") ? "UNREAD" : "LOADING";
  const pageRead = () => reads.filter(r => r.page && r.filter === filter).at(-1);
  let frozen = "LOADING";
  // \`here\`: the list, or the same question asked again while it was out, has been answered
  const expect = () => { const p = pageRead(); if (!p || !p.done && !p.here) return null; if (p.failed && !p.here) return "UNREAD";
    const on = reads.filter(r => r.filter === filter && r.rows).sort((a, b) => b.asked - a.asked)[0];
    return show(edits.filter(e => e.state === "out" || e.state === "ok" && e.said > on.asked).reduce((rows, e) => take(rows, e.change, filter), on.rows)); };
  const check = what => { st.steps++; const got = screen(), want = expect(), bad = [];
    if (want === null) { st.held++; if (got !== frozen && frozen !== "UNREAD" && frozen !== "LOADING") bad.push("rows moved while a list was out: " + frozen); } else { if (got !== want) bad.push("rows, want " + want); frozen = got; }
    const ids = got.split(" ").map(s => s.split("=")[0]); if (new Set(ids).size < ids.length) bad.push("twice");
    const f = [...el("failed").children].map(li => li.textContent).join(" "), wf = refusals.filter(r => !r.dismissed).map(r => r.error).join(" "); if (f !== wf) st.failureHidden++; if (f !== wf) bad.push("failed shows [" + f + "], want [" + wf + "]");
    if (errors.length) bad.push("error: " + errors.splice(0).join("; "));
    if (want !== null && want !== "UNREAD" && got !== show(edits.filter(e => e.state === "out" && !e.taken).reduce((rows, e) => take(rows, e.change, filter), truth.filter(i => belongs(i, filter))))) st.aheadOfServer++;
    if (want !== null && edits.some(e => e.state === "no" && (e.change.title ?? e.change.issue) && !edits.some(o => o.change === e.change && o.state !== "no") && got.split(" ").some(i => i.split("=")[1]?.replace(/x$/, "") === (e.change.title ?? e.change.issue?.title) && !truth.some(t => t.title === (e.change.title ?? e.change.issue?.title))))) st.refusedShown++;
    if (bad.length) wrong.push({ step: st.steps, what, got, bad });
    if (trace) lines.push(what.padEnd(30) + " | " + got + " | " + f + reads.filter(r => !r.traced && (r.traced = true)).map(r => " | asks " + r.filter + "@" + r.asked + (r.page ? " (the list)" : "")).join("") + (bad.length ? "   ✗ " + bad.join("; ") : "")); };
  const isBroken = () => { const p = pageRead(); return !!p && p.done && p.failed && !p.here; }; // the list itself could not be read: whatever asks next asks for it
  const step = async s => { if (isBroken()) paged = true; server.step = { filter: null, whole: false, reload: false, dismiss: null, change: null, ...s }; el("step").click(); await settle(); paged = false; };
  const answer = async (r, clean) => { paged = isBroken(); r.done = ++time; const fails = !clean && chance(.12); if (!fails) { if (r.list && !r.list.here) { st.broughtBack++; if (r.list.failed) st.afterFailing++; } r.here = true; if (r.list) r.list.here = true; } if (fails) { r.failed = true; st.failedReads++; r.no(new Error("read" + r.asked)); } else { r.rows = (!r.hung && (chance(.5) || clean) ? truth : r.at).filter(i => belongs(i, r.filter)).map(i => ({ ...i })); r.ok(r.rows); } await settle(); paged = false; check((fails ? "list fails " : "list ") + r.filter + "@" + r.asked); };
  const say = async (e, yes) => { e.said = ++time; paged = isBroken(); if (yes) { if (!e.taken) { e.taken = true; truth = take(truth, e.change); } e.state = "ok"; st.accepted++; e.ok(); } else { e.state = "no"; st.refused++; const error = "no" + e.n; refusals.push({ error, change: e.change }); e.no(new Error(error)); } await settle(); paged = false; check((yes ? "accepted " : "refused ") + e.n); };
  const hangs = r => { if (r.hung === undefined) { r.hung = HUNG && chance(.12); if (r.hung) r.page ? st.hungLists++ : st.hungReads++; } return r.hung; };
  await settle(); check("mount"); if (!hangs(reads[0])) await answer(reads[0], true);
  // One schedule in four stays on one filter and has most of its edits refused: the rows go back to a list they were on before.
  const calm = seed % 4 === 0;
  let made = 0; const start = async change => { const e = { n: edits.length + 1, change, state: "out", hung: HUNG && chance(.12) }; if (e.hung) st.hungSaves++; edits.push(e); time++; await step({ change }); check("start " + e.n + (e.hung ? " (never answered) " : " ") + change.kind + " " + (change.id ?? change.issue.id)); };
  for (let i = 0; i < 34; i++) {
    const x = calm ? rng() * .6 : rng(), out = edits.filter(e => e.state === "out" && !e.hung), open = reads.filter(r => !r.done && !hangs(r));
    if (x < .33 && edits.length < 10) {
      const seen = el("rows") ? [...el("rows").children].map(li => li.textContent.split("=")[0]) : [], k = pick(["add", "rename", "rename", "state", "remove"]);
      if (k === "add") { const n = ++made; await start({ kind: "add", issue: { id: "n" + n, title: "n" + n, open: filter !== "closed" && chance(.8) } }); }
      else if (seen.length) { const id = pick(seen); await start(k === "rename" ? { kind: k, id, title: id + "r" + ++made } : k === "state" ? { kind: k, id, open: chance(.5) } : { kind: k, id }); }
    } else if (x < .60 && out.length) { const e = pick(out); if (!e.taken && chance(calm ? .1 : .35)) { e.taken = true; truth = take(truth, e.change); check("the server takes " + e.n); } else await say(e, e.taken || chance(calm ? .15 : .5)); }
    else if (x < .82 && open.length) {
      const late = reads.filter(r => r.hung && !r.done && r.page && (r.here || r !== pageRead()));   // one that was given up on answers after all, with what it was asked for
      if (late.length && chance(.3)) { st.lateLists++; await answer(pick(late)); } else await answer(pick(open)); }
    else if (x < .90) { const f = pick(["all", "open", "closed"].filter(f => f !== filter)); filter = f; paged = true; await step({ filter: f, whole: chance(.3) }); check("filter " + f); }
    else if (x < .94) { await step({ reload: true }); check("reload"); }
    else { const left = refusals.filter(r => !r.dismissed); if (left.length) { const r = pick(left); r.dismissed = true; const id = +[...el("failed").children].find(li => li.textContent === r.error)?.dataset.id; await step({ dismiss: id }); check("dismiss " + r.error); if (chance(.5)) await start(r.change); } }
  }
  for (const e of edits.filter(e => e.hung && !e.taken && chance(.5))) { e.taken = true; truth = take(truth, e.change); }
  for (const e of edits.filter(e => e.state === "out" && !e.hung)) await say(e, e.taken || chance(.5));
  for (let r; (r = reads.find(r => !r.done && !r.hung && r.page));) await answer(r, true);
  for (let k = 0; k < 2; k++) { await step({ reload: true }); for (let r; (r = reads.findLast(r => !r.done && (k || !r.hung)));) await answer(r, true); }   // the last one answers the hung ones too, the newest first
  const rest = show(edits.filter(e => e.state === "out").reduce((rows, e) => take(rows, e.change, filter), truth.filter(i => belongs(i, filter))));
  if (screen() !== rest) st.restWrong++; if (screen() !== rest) wrong.push({ step: st.steps, what: "at rest", got: screen(), bad: ["want " + rest] });
  if (text("behind") !== "") wrong.push({ step: st.steps, what: "at rest", got: text("behind"), bad: ["a refresh error after a reload"] });
  if (trace) lines.push("AT REST " + screen() + "   want " + rest);
  dispose(); await settle(); if (errors.length) wrong.push({ step: st.steps, what: "dispose", got: "", bad: errors }); root.remove(); removeEventListener("error", onError); removeEventListener("unhandledrejection", onError);
  return { seed, st, wrong, lines };
};`;

const conditions = flag("--prod") ? ["browser"] : ["browser", "development"];
function build(name, change) {
  const ws = install(name, change);
  writeFileSync(path.join(ws, "src/main.rx"), flag("--guess") ? guessed : flag("--record") ? recorded : program); writeFileSync(path.join(ws, "src/api.js"), api);
  const types = path.join(ws, "src/api.d.rx"); writeFileSync(types, apiTypes(readFileSync(types, "utf8")));
  const out = compile(ws, "src/main.rx", ["dom"]);
  return bundle(ws, `import main from "${out}/dom/main.rx.js"; import { createApp } from "@reactivescript/runtime/web";
globalThis.mountAt = root => { const app = createApp({ root }); return app.mount(main(app)); };`, conditions);
}
const browser = await chromium.launch({ args: ["--js-flags=--max-old-space-size=1024"] });
async function run(js, n, from) {
  const all = [], queue = []; for (let s = from; s < from + n; s += 20) queue.push([s, Math.min(20, from + n - s)]);
  await Promise.all(Array.from({ length: Math.min(6, queue.length) }, async () => {
    for (let job; (job = queue.shift());) {
      const page = await browser.newPage(); await page.setContent(""); await page.addScriptTag({ content: js }); await page.addScriptTag({ content: `globalThis.HUNG = ${!flag("--answered")};` + harness });
      const late = setTimeout(() => page.close(), 120_000); // a schedule that never ends fails the run
      all.push(...await page.evaluate(async ([s, n, trace]) => { const out = []; for (let i = 0; i < n; i++) out.push(await play(s + i, trace)); return out; }, [...job, flag("--trace")]));
      clearTimeout(late); await page.close();
    }
  }));
  all.sort((a, b) => a.seed - b.seed);
  const sum = {}; for (const r of all) for (const k in r.st) sum[k] = (sum[k] ?? 0) + r.st[k];
  return { all, sum, wrong: all.filter(r => r.wrong.length) };
}
const t0 = Date.now();
const real = await run(build("edits-schedules"), seeds, first);
console.log(`${seeds} schedules from seed ${first} (${flag("--prod") ? "production" : "development"} build${flag("--record") ? ", a record key" : ""}), ${((Date.now() - t0) / 1000).toFixed(1)} s: ${JSON.stringify(real.sum)}`);
console.log(`  ${real.wrong.length ? "✗" : "✓"} ${real.wrong.length} of them wrong`);
for (const r of real.wrong.slice(0, 5)) { console.log(`    seed ${r.seed}: ${JSON.stringify(r.wrong[0])}`); }
if (flag("--trace")) for (const r of real.all) console.log(`\nseed ${r.seed}\n  ${r.lines.join("\n  ")}`);
let bad = real.wrong.length, controls = [];
if (flag("--controls")) {
  const edit = (from, to, file = "index.rx") => src => { const p = path.join(src, file), s = readFileSync(p, "utf8"); if (!s.includes(from)) throw new Error(`control: no ${from}`); writeFileSync(p, s.replace(from, () => to)); };
  for (const [name, change] of [
    ["an accepted edit is dropped when the server says so", edit("es.map(x => x.id == id ? { ...x, savedAt } : x)", "es.filter(x => x.id != id)")],
    ["the last list to arrive wins", edit("place: answer => answer.by === by ? answer.n : 0", "place: (seen => answer => seen.get(answer) ?? (seen.set(answer, ++asked), asked))(new WeakMap())", "host/asks.js")],
    ["the question holds the page's own record", edit("key = copy(key);", "", "host/asks.js")],
    ["a list that is never answered is waited for", edit("if (mine?.out) mine.take(a);\n        else if", "if", "host/asks.js")],
    ["a failed re-ask is the edit's failure", edit("refused := r => r.asked > asked ? r : { asked, message: messageOf(e) }", "failed := es => [...es, ...kept.filter(k => k.savedAt != null).map(k => ({ id: k.id, op: k.op, error: messageOf(e) }))]")],
    ["the rows are the answer's own objects", edit("export function copy(value) {", "export function copy(value) { return value;", "host/asks.js")],
    ["the failure waits with the rows", edit("onFlush(() => { failed := es => [...es, { id, op, error: messageOf(e) }] })\n      onFlush(() => { kept := es => es.filter(x => x.id != id) })", "onFlush(() => { failed := es => [...es, { id, op, error: messageOf(e) }] kept := es => es.filter(x => x.id != id) })")],
  ]) {
    if (name.includes("own record") && !flag("--record")) continue;
    if (args.includes("--only") && !name.includes(args[args.indexOf("--only") + 1])) continue;
    const r = await run(build("edits-control", change), Math.min(seeds, 1000), first);
    controls.push({ name, wrong: r.wrong.length, of: r.all.length, first: r.wrong[0] && { seed: r.wrong[0].seed, ...r.wrong[0].wrong[0] } });
    console.log(`  ${r.wrong.length ? "✓" : "✗"} control, ${name}: ${r.wrong.length} of ${r.all.length} wrong`); if (!r.wrong.length) bad++;
  }
}
if (json) writeFileSync(json, JSON.stringify({ seeds, first, build: flag("--prod") ? "production" : "development", seconds: (Date.now() - t0) / 1000, sum: real.sum, program: flag("--guess") ? "guess" : "createEdits", key: flag("--record") ? "record" : "string", wrongSchedules: real.wrong.length, wrong: real.wrong.slice(0, 20).map(({ seed, wrong }) => ({ seed, wrong: wrong.slice(0, 5) })), controls }, null, 1) + "\n");
await browser.close();
process.exit(bad ? 1 : 0);
