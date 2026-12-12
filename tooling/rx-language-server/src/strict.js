// MO-8j: strict declarations. `rx-verify --record` writes, beside `lib.d.rx`, `lib.verified.json`: each row it ran, by a
// hash of the row's text, with what running showed (ok, n/a, unverified, mismatch). `rx-tsc --rx-strict` (or
// `"reactivescript": { "strict": true }` in the tsconfig) then refuses every row of a declaration the program imports
// that is not recorded as verified (or as not applicable), unless the row says `trusted`: trust becomes a word a reviewer
// reads, not the default. A row edited since the record was written is not verified any more (its hash changed).
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const { rows: parsed } = require("./rxc");
/** The kinds of row running can check: fns, components, error classes and values. */
const CHECKED = new Set(["fn", "component", "error", "const"]);
/** A line without its `// comment`; a `//` inside a string literal is not one. */
function codeOf(line) {
  let q = "";
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) { if (ch === "\\") i++; else if (ch === q) q = ""; continue; }
    if (ch === '"' || ch === "'" || ch === "`") { q = ch; continue; }
    if (ch === "/" && line[i + 1] === "/") return line.slice(0, i);
  }
  return line;
}
/** `text` with each run of whitespace outside a string literal made one space, and a string literal kept as written:
 *  `"a  b"` and `"a b"` are different types. */
function collapse(text) {
  let out = "", q = "", gap = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { out += ch; if (ch === "\\" && i + 1 < text.length) out += text[++i]; else if (ch === q) q = ""; continue; }
    if (/\s/.test(ch)) { gap = true; continue; }
    if (gap && out) out += " "; gap = false;
    out += ch;
    if (ch === '"' || ch === "'" || ch === "`") q = ch;
  }
  return out;
}
/** A declaration's rows, as the crate's parser reads them, each with its text: every line it spans (a multi-line props
 *  type included), comments dropped outside string literals, whitespace collapsed outside them. Throws on a file that
 *  does not parse. */
function rowsOf(file) {
  const r = parsed(file);
  if (!r || r.error) throw new Error(`${path.basename(file)}: ${r?.error ?? "cannot read it"}`);
  const lines = fs.readFileSync(file, "utf8").split("\n");
  return r.rows.filter(x => CHECKED.has(x.kind)).map(x => ({ ...x, text: collapse(lines.slice(x.line - 1, x.end).map(codeOf).join(" ")).trim() }));
}
/** The file's text with each row on one line, at the line the row starts on (its other lines blank), comments dropped:
 *  what rx-verify reads, so a claim is found wherever the row's layout puts it. */
function rowText(file) {
  const r = parsed(file);
  const lines = fs.readFileSync(file, "utf8").split("\n");
  if (!r || r.error) return lines.join("\n");
  const out = lines.slice();
  for (const x of r.rows) {
    const text = collapse(lines.slice(x.line - 1, x.end).map(codeOf).join(" ")).trim();
    for (let i = x.line - 1; i < x.end && i < out.length; i++) out[i] = "";
    out[x.line - 1] = text;
  }
  return out.join("\n");
}
/** MO-8j: what each row claims as the crate's parser reads it (`obligations`), with no result among `results` (tagged
 *  `ob`) answering it: an `unverified` result for each, so a row counts as verified only when every claim was run. */
function unanswered(file, results) {
  const out = [];
  for (const row of rowsOf(file)) {
    const mine = results.filter(r => r.line >= row.line && r.line <= row.end);
    if (mine.some(r => r.ob === undefined)) continue;   // a result with no claim named is about the whole row (a caller of writeRecord that checks rows its own way)
    const got = new Set(mine.flatMap(r => [].concat(r.ob)));
    for (const ob of row.obligations ?? []) if (!got.has(ob)) { const [kind, at] = ob.split(/:(.*)/s); out.push({ line: row.line, ob, status: "unverified", what: `${row.name}: ${at ? (AT[kind] ?? (x => `${kind} ${x}`))(at) : WHAT[ob] ?? ob} not checked by running${ob === "exists" ? "" : ": give it in a probe, or mark the row `trusted`"}` }); }
  }
  return out;
}
/** A claim about one position (`provides:theme`, `callbacks:options.onSuccess`, RFC 28/29), in words. */
const AT = { provides: c => `provides(${c})`, callbacks: c => `callback ${c} (handler, tracked or pure)` };
const WHAT = { exists: "the export", pure: "pure", uses: "uses(…)", provides: "provides", fields: "its result's fields (ref, pending, fails)", fails: "fails(…)", callbacks: "its callbacks (handler, tracked or pure)", draft: "draft", placement: "where it renders what it is given (renders, nests, forwards, joins, outlet)", methods: "methods(…), that its instance's methods make a value once" };
/** The meaning of a record: what rx-verify checked when it wrote one. A record from a version whose checks differ (2:
 *  each claim the crate reads must be answered; 3: each context provided and each callback position is a claim of its
 *  own, a component's function-typed props included; 4: provides(c) only through a hook or part that uses c alone and
 *  fails without it, and a component's function-typed props are run) does not count. */
const RECORD_VERSION = 4;
/** What a record was verified against: the library (an installed package's version, or the JS module's own text beside
 *  the declaration) and the probe file. A record made against other inputs does not count (the library moved under it). */
function inputsOf(file, importer) {
  file = path.resolve(file);
  const { PIN, installed } = require("./versions.js");
  const dir = path.dirname(file), base = file.replace(/\.d\.rx$/, "");
  const from = importer ? path.dirname(path.resolve(importer)) : dir;
  const inputs = {};
  for (const l of fs.readFileSync(file, "utf8").split("\n")) { const m = PIN.exec(l); if (m) inputs[`package ${m[1]}`] = installed(m[1], from) ?? "not installed"; }
  const at = file.split(path.sep).lastIndexOf("rx-types");
  if (at >= 0) { const spec = file.split(path.sep).slice(at + 1).join("/").replace(/\.d\.rx$/, ""); const pkg = spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0]; inputs[`package ${pkg}`] = installed(pkg, from) ?? "not installed"; }
  else { const js = require("./beside.js").jsOf(file); if (js) inputs[`module ${path.basename(js)}`] = hashOf(fs.readFileSync(js, "utf8")); }
  if (parsed(file)?.rows?.some(row => row.overlay)) {
    const spec = require("./boundary.js").moduleOf(file);
    inputs.types = spec && require("./generate.js").typesStamp(require("typescript"), spec, at >= 0 && importer ? importer : file) || "missing";
  }
  const probe = [".probe.mjs", ".probe.js"].map(x => base + x).find(f => fs.existsSync(f));
  inputs.probe = probe ? hashOf(fs.readFileSync(probe, "utf8")) : "none";
  return inputs;
}
const changedInputs = (was, now) => Object.keys({ ...was, ...now }).filter(k => (was ?? {})[k] !== now[k]);
const hashOf = text => crypto.createHash("sha256").update(text).digest("hex").slice(0, 16);
const recordOf = file => file.replace(/\.d\.rx$/, ".verified.json");
const RANK = { fail: 3, unverified: 2, ok: 1, na: 0 };

/** Write the record of one rx-verify run: each row's worst status, by the hash of the row's text. A claim of the row no
 *  result answers is recorded as not verified (MO-8j). */
function writeRecord(file, results) {
  const all = rowsOf(file);
  const rows = {};
  const answered = results.concat(unanswered(file, results).filter(u => !results.some(r => r.line === u.line && r.ob === u.ob)));
  for (const r of answered) {
    const row = all.find(x => r.line >= x.line && r.line <= x.end); if (!row) continue;
    const h = hashOf(row.text), prev = rows[h];
    if (!prev || RANK[r.status] > RANK[prev.status]) rows[h] = { line: row.line, status: r.status, what: r.what };
    else if (prev.status === r.status && !r.quiet) prev.what += `; ${r.what}`;
  }
  const at = recordOf(file);
  fs.writeFileSync(at, JSON.stringify({ verifiedBy: "rx-verify", version: RECORD_VERSION, inputs: inputsOf(file), rows }, null, 2) + "\n");
  return at;
}

/** The audit and strict checking share evidence. Keep explicit trust separate
 *  from the probe outcome so it cannot hide a mismatch or an expired record. */
function auditRows(file, importers = []) {
  const at = recordOf(file);
  let rec = null;
  try { rec = JSON.parse(fs.readFileSync(at, "utf8")); } catch {}
  if (rec?.verifiedBy !== "rx-verify") rec = null;
  // One declaration may be shared by two workspace packages with different
  // installations. The record has to match each consuming module.
  const dirs = new Map(importers.map(f => [path.dirname(f), f]));
  const sites = dirs.size ? [...dirs.values()] : [undefined];
  const moved = rec ? [...new Set(sites.flatMap(site => changedInputs(rec.inputs, inputsOf(file, site))))] : [];
  const generated = fs.readFileSync(file, "utf8").startsWith("//@ generated ");
  return rowsOf(file).map(({ text, ...row }) => {
    const r = rec?.rows?.[hashOf(text)];
    const status = !rec ? "missing" : rec.version !== RECORD_VERSION || moved.length || !r ? "stale"
      : r.status === "ok" ? "verified" : r.status === "na" ? "na" : r.status === "fail" ? "mismatch" : "unverified";
    const reason = !rec ? `nothing verified it: run \`rx-verify --record ${path.basename(file)}\` (with a probe beside it)`
      : rec.version !== RECORD_VERSION ? `${path.basename(at)} was recorded by an older rx-verify, whose checks differ: run it again`
      : moved.length ? `${moved.join(", ")} changed since rx-verify recorded ${path.basename(at)}: run it again`
      : !r ? `it changed since rx-verify last recorded ${path.basename(at)}: run it again`
      : status === "mismatch" ? `rx-verify found a mismatch (${String(r.what).slice(0, 90)})`
      : status === "unverified" ? `rx-verify could not check it (${String(r.what).slice(0, 90)})` : undefined;
    return { file, ...row, generated, status, reason };
  });
}

function checkStrict(file, importers) {
  return auditRows(file, importers).filter(r => !r.trusted && r.reason).map(({ line, name, reason }) =>
    ({ file, line, name, message: `${name}: ${reason}; or mark the row \`trusted\`` }));
}

module.exports = { writeRecord, auditRows, checkStrict, recordOf, rowText, rowsOf, unanswered, RECORD_VERSION };
