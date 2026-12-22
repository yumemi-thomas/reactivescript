// MO-8j: strict declarations. `rx-verify --record` writes, beside `lib.d.rx`, `lib.verified.json`: each row it ran, by a
// hash of the row and its local type dependencies, with what running showed (ok, n/a, unverified, mismatch). `rx-tsc --rx-strict` (or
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
function rowsOf(file, withKeys = false) {
  const r = parsed(file);
  if (!r || r.error) throw new Error(`${path.basename(file)}: ${r?.error ?? "cannot read it"}`);
  const lines = fs.readFileSync(file, "utf8").split("\n");
  const source = x => collapse(lines.slice(x.line - 1, x.end).map(codeOf).join(" ")).trim();
  const rows = r.rows.filter(x => CHECKED.has(x.kind)).map(x => ({ ...x, text: source(x) }));
  if (!withKeys) return rows;
  const types = new Map(r.rows.filter(x => x.kind === "type").map(x => [x.name, source(x)]));
  return rows.map(row => {
    const key = evidenceKey(row.text, types);
    // An older compiler could record existence without observing callbacks
    // hidden behind named types. Such evidence cannot answer the new claims.
    const temporal = row.obligations.filter(o => o === "cleanup" || o === "retention");
    const previous = row.inferredCallbacks ? hashOf(JSON.stringify([key, row.inferredCallbacks])) : key;
    return { ...row, evidenceKey: temporal.length ? hashOf(JSON.stringify([previous, temporal])) : previous };
  });
}
// The spelling of a row alone is insufficient when the contract names a
// local type. Follow the transitive definitions by identifier, ignoring
// comments and quoted strings. Cycles and declaration order are immaterial.
// Preserve existing keys exactly for rows with no local type dependencies.
function evidenceKey(text, types) {
  if (!types.size) return hashOf(text);
  const { createScanner, tokenIsIdentifierOrKeyword } = require("tsrs/ast/scanner");
  const { SyntaxKind, LanguageVariant } = require("tsrs/ast");
  const seen = new Set(), todo = [text];
  while (todo.length) {
    const scanner = createScanner(true, LanguageVariant.Standard, todo.pop());
    for (let k = scanner.scan(); k !== SyntaxKind.EndOfFile; k = scanner.scan()) {
      if (!tokenIsIdentifierOrKeyword(k)) continue;
      const name = scanner.getTokenValue();
      if (types.has(name) && !seen.has(name)) {
        seen.add(name);
        todo.push(types.get(name));
      }
    }
  }
  return hashOf(seen.size ? JSON.stringify([text, ...[...seen].sort().map(name => types.get(name))]) : text);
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
const AT = { provides: c => `provides(${c})`, callbacks: c => `callback ${c} (handler, tracked or pure)`, controls: c => `controls(${c} …), that given it the component leaves its change to the callback`, };
const WHAT = { cleanup: "its cleanup result", retention: "callback retention and forwarding", exists: "the export", pure: "pure", uses: "uses(…)", provides: "provides", fields: "its result's fields (ref, pending, fails)", fails: "fails(…)", callbacks: "its callbacks (handler, tracked or pure)", draft: "draft", placement: "where it renders what it is given (renders, nests, forwards, joins, outlet)", methods: "methods(…), that its instance's methods make a value once" };
/** The meaning of a record: what rx-verify checked when it wrote one. A record from a version whose checks differ (2:
 *  each claim the crate reads must be answered; 3: each context provided and each callback position is a claim of its
 *  own, a component's function-typed props included; 4: provides(c) only through a hook or part that uses c alone and
 *  fails without it, and a component's function-typed props are run; 5: a callback delivered
 *  before a mount, assertion or cleanup failure cannot verify the row) does not count. */
const RECORD_VERSION = 5;
// Both runners must invalidate a probe when a consumer resolves a different
// version, even when both versions satisfy the same declaration range.
// An overlay also relies on the type graph behind that import.
function packageInputs(file, importer) {
  const { PIN, installed } = require("./versions.js");
  const dir = path.dirname(file);
  const from = importer ? path.dirname(path.resolve(importer)) : dir;
  const inputs = {};
  for (const l of fs.readFileSync(file, "utf8").split("\n")) { const m = PIN.exec(l); if (m) inputs[`package ${m[1]}`] = installed(m[1], from) ?? "not installed"; }
  const at = file.split(path.sep).lastIndexOf("rx-types");
  if (at >= 0) { const spec = file.split(path.sep).slice(at + 1).join("/").replace(/\.d\.rx$/, ""); const pkg = spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0]; inputs[`package ${pkg}`] = installed(pkg, from) ?? "not installed"; }
  if (parsed(file)?.rows?.some(row => row.overlay)) {
    const spec = require("./boundary.js").moduleOf(file);
    inputs.types = spec && require("./generate.js").typesStamp(require("./native.js").backend(), spec, at >= 0 && importer ? importer : file) || "missing";
  }
  return inputs;
}
/** What a record was verified against: the library (an installed package's version, or the JS module's own text beside
 *  the declaration) and the probe file. A record made against other inputs does not count (the library moved under it). */
function inputsOf(file, importer) {
  file = path.resolve(file);
  const { installed } = require("./versions.js");
  const dir = path.dirname(file), base = file.replace(/\.d\.rx$/, "");
  const inputs = packageInputs(file, importer);
  const at = file.split(path.sep).lastIndexOf("rx-types");
  const js = at < 0 && require("./beside.js").jsOf(file);
  if (js) inputs[`module ${path.basename(js)}`] = hashOf(fs.readFileSync(js, "utf8"));
  const probe = [".probe.mjs", ".probe.js"].map(x => base + x).find(f => fs.existsSync(f));
  inputs.probe = probe ? hashOf(fs.readFileSync(probe, "utf8")) : "none";
  const runnerHash = files => hashOf([...files, "../bin/verify.js"].map(f => fs.readFileSync(require.resolve(f), "utf8")).join("\n"));
  if (probe) inputs.runner = runnerHash(["./verify-place.js", "./verify-exercise.js"]);
  let source;
  if (fs.existsSync(base + ".probe.json")) {
    if (fs.existsSync(base + ".source.mjs")) {
      source = base + ".source.mjs";
      inputs.source = hashOf(fs.readFileSync(source, "utf8"));
    }
    inputs.fixture = hashOf(fs.readFileSync(base + ".probe.json", "utf8"));
    inputs.runner = runnerHash(["./lifecycle.js", "./verify-reactive.js", "./verify-async.js"]);
    inputs.solid = installed("solid-js", dir) ?? "not installed";
  }
  if (js || probe || source) Object.assign(inputs, require("./static.js").dependencyInputs([js, probe, source], dir, hashOf));
  return inputs;
}
const changedInputs = (was, now) => Object.keys({ ...was, ...now }).filter(k => (was ?? {})[k] !== now[k]);
const hashOf = text => crypto.createHash("sha256").update(text).digest("hex").slice(0, 16);
const recordOf = file => file.replace(/\.d\.rx$/, ".verified.json");
const RANK = { fail: 3, unverified: 2, ok: 1, na: 0 };

/** Write the record of one rx-verify run: each row's worst status, by the hash of the row and its local type dependencies. A claim of the row no
 *  result answers is recorded as not verified (MO-8j). */
function writeRecord(file, results) {
  const all = rowsOf(file, true);
  const rows = {};
  const answered = results.concat(unanswered(file, results).filter(u => !results.some(r => r.line === u.line && r.ob === u.ob)));
  for (const r of answered) {
    const row = all.find(x => r.line >= x.line && r.line <= x.end); if (!row) continue;
    const h = row.evidenceKey, prev = rows[h];
    if (!prev || RANK[r.status] > RANK[prev.status]) rows[h] = { line: row.line, status: r.status, what: r.what };
    else if (prev.status === r.status && !r.quiet) prev.what += `; ${r.what}`;
  }
  const at = recordOf(file);
  fs.writeFileSync(at, JSON.stringify({ verifiedBy: "rx-verify", version: RECORD_VERSION, inputs: inputsOf(file), rows }, null, 2) + "\n");
  return at;
}

/** The audit and strict checking share evidence. Keep explicit trust separate
 *  from the probe outcome so it cannot hide a mismatch or an expired record. */
function auditRows(file, importers = [], useStatic = false) {
  const at = recordOf(file);
  let rec = null;
  try { rec = JSON.parse(fs.readFileSync(at, "utf8")); } catch {}
  if (rec?.verifiedBy !== "rx-verify") rec = null;
  // One declaration may be shared by two workspace packages with different
  // installations. The record has to match each consuming module.
  const dirs = new Map(importers.map(f => [path.dirname(f), f]));
  const sites = dirs.size ? [...dirs.values()] : [undefined];
  const moved = rec ? [...new Set(sites.flatMap(site => changedInputs(rec.inputs, inputsOf(file, site))))] : [];
  const text = fs.readFileSync(file, "utf8");
  const generated = isDraft(file, text);
  const open = openDecisions(text);
  // Browser evidence (src/verify-browser.js): its own record and inputs. It counts only while current, and only for a
  // row whose every claim the browser run answered (its row status is the worst over them, the unanswered ones included).
  const vb = require("./verify-browser.js");
  let brec = null;
  try { brec = JSON.parse(fs.readFileSync(vb.recordOf(file), "utf8")); } catch {}
  if (brec?.verifiedBy !== "rx-verify-browser") brec = null;
  const bmoved = brec ? [...new Set(sites.flatMap(site => changedInputs(brec.inputs, vb.inputsOf(file, site))))] : [];
  const browserOf = key => !brec || brec.version !== RECORD_VERSION || bmoved.length ? undefined : brec.rows?.[key];
  const rows = rowsOf(file, !!rec || !!brec);
  const proofs = useStatic && require("./static.js").inspect(path.resolve(file), rows);
  return rows.map(({ text, evidenceKey, ...row }, i) => {
    row.declaration = text;
    // MO-8j (fixed 2026-12-14 after review): what a draft leaves undecided is not a fact a run can verify — a record of the
    // row (which checks only what the row claims: an io default claims nothing to run), a static proof or `trusted` never
    // makes it one. A row of a generated draft, or one an open `// TODO` names, is refused until a person decides it.
    if (generated || open.has(row.name)) {
      const reason = generated
        ? `${path.basename(file)} is a generated draft (${generated}): what it leaves undecided (io, handler, instantiates, ref, renders) is not a fact, and no record, static proof or \`trusted\` makes it one — decide its rows in a declaration of your own (for a package, rx-types/<spec>.d.rx; for the app's own JS, this file with its \`//@ generated\` line removed), then verify it`
        : `an open decision names it (\`// TODO ${row.name}: …\`): decide it and delete the TODO line, then verify it`;
      return { file, ...row, generated: !!generated, status: "undecided", reason, undecided: true };
    }
    const b = browserOf(evidenceKey);
    const withProof = result => { if (!proofs) return result; const proof = proofs[i]; return proof.status === "mismatch" ? { ...result, static: proof, status: "mismatch", reason: proof.reason } : { ...result, static: proof }; };
    if (b?.status === "fail") return withProof({ file, ...row, generated, status: "mismatch", reason: `rx-verify-browser found a mismatch (${String(b.what).slice(0, 90)})`, browser: b });
    if (b?.status === "ok" && !(rec?.rows?.[evidenceKey]?.status === "fail" && rec.version === RECORD_VERSION && !moved.length))
      return withProof({ file, ...row, generated, status: "verified", reason: undefined, browser: b });
    const r = rec?.rows?.[evidenceKey];
    const status = !rec ? "missing" : rec.version !== RECORD_VERSION || moved.length || !r ? "stale"
      : r.status === "ok" ? "verified" : r.status === "na" ? "na" : r.status === "fail" ? "mismatch" : "unverified";
    const reason = !rec ? `nothing verified it: run \`rx-verify --record ${path.basename(file)}\` (with a probe beside it)`
      : rec.version !== RECORD_VERSION ? `${path.basename(at)} was recorded by an older rx-verify, whose checks differ: run it again`
      : moved.length ? `${moved.join(", ")} changed since rx-verify recorded ${path.basename(at)}: run it again`
      : !r ? `it or a referenced type changed since rx-verify last recorded ${path.basename(at)}: run it again`
      : status === "mismatch" ? `rx-verify found a mismatch (${String(r.what).slice(0, 90)})`
      : status === "unverified" ? `rx-verify could not check it (${String(r.what).slice(0, 90)})` : undefined;
    const expiredBrowser = brec?.rows?.[evidenceKey] && bmoved.length && status !== "verified" && status !== "mismatch";
    const result = expiredBrowser
      ? { file, ...row, generated, status: "stale", reason: `${bmoved.join(", ")} changed since browser verification: rerun rx-verify-browser --record ${path.basename(file)} against the consuming installation` }
      : { file, ...row, generated, status, reason };
    if (!proofs) return result;
    const proof = proofs[i];
    result.static = proof;
    if (proof.status === "mismatch") return { ...result, status: "mismatch", reason: proof.reason };
    // Never overwrite a counterexample or treat explicit trust as proof.
    if (!result.reason || status === "mismatch" || row.trusted) return result;
    if (row.obligations.some(o => o === "cleanup" || o === "retention")) return result;
    if (proof.status === "verified") return { ...result, status: "static", reason: undefined };
    return { ...result, reason: proof.reason + "; " + result.reason };
  });
}

function checkStrict(file, importers, useStatic = false) {
  return auditRows(file, importers, useStatic).filter(r => (!r.trusted || r.undecided || (useStatic && r.status === "mismatch")) && r.reason).map(({ line, name, status, reason, undecided }) =>
    ({ file, line, name, ...(useStatic && status === "mismatch" && { code: "DECLARATION_MISMATCH" }), ...(undecided && { code: "UNDECIDED_ROW" }),
      message: `${name}: ${reason}` + (undecided || (useStatic && status === "mismatch") ? "" : "; or mark the row `trusted`") }));
}

/** MO-8l: whether a declaration is a generated draft, and whose: by its place (`node_modules/.rx-types/`, where the
 *  tooling writes MO-8l's drafts) or its first line (`//@ generated …`, which rx-declare and MO-8l write). In strict
 *  mode this only ever refuses more: being a draft grants nothing. */
function isDraft(file, text) {
  const head = /^\/\/@ generated ([^\n]*)/.exec(text);
  if (head) return head[1].trim() || "generated";
  return /(^|[\\/])node_modules[\\/]\.rx-types[\\/]/.test(path.resolve(file)) ? "node_modules/.rx-types" : undefined;
}
/** The row names an open drafter's decision names: `// TODO a, b: question` (rx-declare and MO-8l write them; a person
 *  deletes the line once decided). */
function openDecisions(text) {
  const out = new Set();
  for (const l of text.split("\n")) {
    const m = /^\s*\/\/\s*TODO\s+([^:]+):/.exec(l);
    if (m) for (const n of m[1].split(",")) out.add(n.trim());
  }
  return out;
}

module.exports = { hostTrust, isDraft, openDecisions, packageInputs, writeRecord, auditRows, checkStrict, recordOf, rowText, rowsOf, unanswered, RECORD_VERSION };

// Only the consuming application can accept a native package's JS boundary.
// A barrel cannot vouch for the dependencies it re-exports.
function hostTrust(entry, result) {
  const rows = (result.uncheckedImports ?? []).map(({ file, line, spec, bindings }) => {
    const names = bindings?.map(({ name, alias }) => name === alias ? name : name + " as " + alias).join(", ");
    return {
      file, line, name: "import pure from " + spec, bindings, status: "unverified", code: "UNVERIFIED_ROW",
      reason: "no declaration establishes purity" + (names ? " for " + names : "") + ". Supply a verified .d.rx declaration or remove the purity assertion",
    };
  });
  if (!result.packageTrust?.length) return rows;
  let dir = path.dirname(path.resolve(entry)), manifest;
  while (true) {
    const file = path.join(dir, "package.json");
    if (fs.existsSync(file)) { manifest = file; break; }
    if (dir === path.dirname(dir)) break;
    dir = path.dirname(dir);
  }
  const accept = manifest && JSON.parse(fs.readFileSync(manifest, "utf8")).reactivescript?.trust;
  for (const name of result.packageTrust) {
    const spec = name.split(" → ")[0];
    const pkg = spec.split("/").slice(0, spec.startsWith("@") ? 2 : 1).join("/");
    const trusted = Array.isArray(accept) && accept.includes(pkg);
    rows.push({ file: manifest ?? entry, line: 1, name, package: pkg, trusted,
      status: trusted ? "accepted" : "unverified", ...(trusted ? {} : { code: "UNVERIFIED_ROW",
        reason: 'review this native package’s JS and list "' + pkg + '" in the app package.json reactivescript.trust array to accept it' }) });
  }
  return rows;
}
