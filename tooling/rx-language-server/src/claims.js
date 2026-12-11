// 09 MO-15b (2026-12-01, the honest-words round): how much of a program rests on words nobody showed. A `.d.rx` word
// (`pure`, `handler(x)` — a `listener(…)` is one —, `instantiates`, `uses(c)`, `provides(c)`, `draft(x)`, `rejects(E)`,
// `nests(…)`, `renders(H)`) and `import pure` are believed by both checkers. rx-tsc counts, over the declarations the
// program consumed and its `import pure`s, each word as one of:
//   proven     rx-declare's reading of the code writes it: the generated draft of the same module has the word on the same
//              export (a draft writes nothing else; `import pure { x }` too, where the draft read by the import says `pure fn x`), or — a module no draft is read under: a local module's own `.d.rx` —
//              rx-declare's audit of the file says the code shows it (MO-8w);
//   verified   a record rx-verify wrote beside the declaration (`<name>.verified.json`, MO-8j) holds the claim — for the
//              row as it is now, against the library as it is installed now;
//   claimed    neither: a person's word, believed.
// A generated draft's own words are not counted (each is proven by construction), nor a shared declaration's rows after
// its `//@ drafted below` line (the draft's, as it wrote them). A shared declaration
// (`node_modules/@rx-types/…`, MO-8k) is counted as any other: its words are proven or verified by its record, which is
// what makes it shared and verified (MO-15c). The output is a function of the files alone, in a fixed order.
const fs = require("node:fs");
const path = require("node:path");
const { rowsOf, hashOf, claimOf } = require("./rows.js");

/** A row's words as the audit names them (declare-audit.js `wordsOf`). */
const wordsOfRow = row => { try { return require("./declare-audit.js").wordsOf(row).all; } catch { return []; } };
const recordOf = file => { try { return JSON.parse(fs.readFileSync(file.replace(/\.d\.rx$/, ".verified.json"), "utf8")); } catch { return null; } };
const read = f => { try { return fs.readFileSync(f, "utf8"); } catch { return null; } };

/** @param {{ file: string, importer: string, spec: string }[]} uses the declarations the program consumed (rx-tsc's)
 *  @param {string[]} rxFiles the program's `.rx` modules
 *  @returns {{ claimed: { file, line, name, word, why }[], proven: number, verified: number, files: number, imports: number }} */
function count(uses, rxFiles) {
  const G = require("./generate.js");
  const out = { claimed: [], proven: 0, verified: 0, files: 0, imports: 0 };
  const generated = f => { const t = read(f); return t !== null && G.GENERATED_ANY.test(t); };
  // each declaration once, with the drafts it is read over (the same import's other files that are generated)
  const byFile = new Map();
  for (const u of uses) {
    const f = path.resolve(u.file); if (generated(f)) continue;
    const e = byFile.get(f) ?? { spec: u.spec, drafts: new Set(), under: new Set() };
    for (const o of uses) if (o.spec === u.spec && o.importer === u.importer && path.resolve(o.file) !== f) (generated(path.resolve(o.file)) ? e.drafts : e.under).add(path.resolve(o.file));
    byFile.set(f, e);
  }
  const drafted = new Map();   // a draft's rows' words, by export
  const draftWords = d => { if (!drafted.has(d)) { const m = new Map(); try { for (const r of rowsOf(d)) m.set(r.name, new Set([...(m.get(r.name) ?? []), ...wordsOfRow(r)])); } catch { /* unread: nothing proven by it */ } drafted.set(d, m); } return drafted.get(d); };
  // what is proven of each export, kept for `import pure` (by spec)
  const pureBySpec = new Map(), readsBySpec = new Map();   // (MO-15f: …and of `reads`, kept for `import reads`)
  const shown = new Map();   // each declaration's words that are proven or verified: file → "name word" → by
  const order = [...byFile.keys()].sort((a, b) => (byFile.get(a).under.size - byFile.get(b).under.size) || (a < b ? -1 : a > b ? 1 : 0));   // (a file under another first)
  for (const f of order) {
    const { spec, drafts, under } = byFile.get(f);
    const mine = new Map(); shown.set(f, mine);
    let rows; try { rows = rowsOf(f); } catch { continue; }
    out.files++;
    const rec = recordOf(f);
    let audit;   // asked once, where no draft is read under the file
    const audited = () => { if (audit === undefined) { try { audit = require("./declare-audit.js").auditFile(f) ?? { rows: [], unread: "the audit read nothing of it" }; } catch (e) { audit = { rows: [], unread: String(e?.message ?? e) }; } } return audit; };
    // (MO-15c: a shared declaration's rows after `//@ drafted below` are the draft's, not counted as a draft's are not)
    const below = (read(f) ?? "").split("\n").findIndex(l => l.trim() === "//@ drafted below") + 1;
    for (const row of rows) {
      if (below > 0 && row.line > below) continue;
      const words = wordsOfRow(row); if (!words.length) continue;
      const held = rec?.rows?.[hashOf(row.text)]?.claims ?? {};
      for (const w of words) {
        let by = "claimed", why = "";
        const below = [...under].map(o => shown.get(o)?.get(`${row.name} ${w}`)).find(Boolean);
        if ([...drafts].some(d => draftWords(d).get(row.name)?.has(w))) by = "proven";
        else if (below) by = below;   // (a word restated over a shared declaration that shows it: MO-15c)
        else if (claimOf(w) && ["held", "read"].includes(held[claimOf(w)]?.status)) by = "verified";
        // (2026-12-02, round C2: `instantiates` is no claim of a row's own, but a record that ran it and held it shows it —
        // a hook's, called with no owner; a constructor's, each call an instance of its own)
        else if (w === "instantiates" && held.instantiates?.status === "held") by = "verified";
        else if (!drafts.size) {
          const a = audited(), v = a.rows?.find(x => x.line === row.line)?.words?.find(x => x.word === w);
          if (v?.verdict === "proven") by = "proven"; else why = v?.why ?? a.unread ?? "the code does not show it";
        } else why = `rx-declare's draft of ${spec} does not write it`;
        if (by !== "claimed") mine.set(`${row.name} ${w}`, by);
        if (by === "proven") out.proven++; else if (by === "verified") out.verified++; else out.claimed.push({ file: f, line: row.line, name: row.name, word: w, why });
        if (w === "pure" && by !== "claimed") (pureBySpec.get(spec) ?? pureBySpec.set(spec, new Set()).get(spec)).add(row.name);
        if (w === "reads" && by !== "claimed") (readsBySpec.get(spec) ?? readsBySpec.set(spec, new Set()).get(spec)).add(row.name);
      }
    }
  }
  // `import pure { … }`: a claim of each name, unless the declaration it is read by already shows `pure`; MO-15f: `import
  // reads { … }` too, unless it shows `reads` or `pure`
  for (const f of [...new Set(rxFiles.map(x => path.resolve(x)))].sort()) {
    const lines = (read(f) ?? "").split("\n");
    lines.forEach((l, i) => {
      // (re-check 12: a default import's claim too — \`import pure i18next from "i18next"\`, \`import reads X, { y } from "m"\`:
      // the default is the row named \`default\`, MO-8u)
      const m = /^\s*import\s+(pure|reads)\s+(?:([A-Za-z_$][\w$]*)\s*(?:,\s*)?)?(?:\{([^}]*)\})?\s*from\s*"([^"]+)"/.exec(l); if (!m || (!m[2] && m[3] === undefined)) return;
      const [, word, def, braced, spec] = m; const list = `${def ? `default as ${def},` : ""}${braced ?? ""}`;
      if (word === "reads") out.readsImports = (out.readsImports ?? 0) + 1; else out.imports++;
      const drafted = (n, w) => uses.some(u => u.spec === spec && u.importer && path.resolve(u.importer) === f && generated(path.resolve(u.file)) && draftWords(path.resolve(u.file)).get(n)?.has(w));
      for (const [n, shown] of list.split(",").map(s => s.trim()).filter(Boolean).map(s => { const [a, b] = s.split(/\s+as\s+/); return [a, a === "default" && b ? b : a]; })) {
        if (pureBySpec.get(spec)?.has(n) || (word === "reads" && readsBySpec.get(spec)?.has(n))) { out.proven++; continue; }
        // (MO-15e: a generated draft of the module that writes `pure` on the row: the code shows it, the word adds nothing)
        if (drafted(n, "pure") || (word === "reads" && drafted(n, "reads"))) { out.proven++; continue; }
        out.claimed.push({ file: f, line: i + 1, name: shown, word: `import ${word}`, why: word === "pure" && drafted(n, "reads") ? `rx-declare's draft says ${shown} is \`reads\`, not \`pure\`: what it reads may change (MO-15f)` : `nothing shows ${shown} ${word === "pure" ? "is pure" : "writes nothing"}` });
      }
    });
  }
  out.claimed.sort((a, b) => a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line || (a.word < b.word ? -1 : a.word > b.word ? 1 : 0));
  return out;
}
/** The summary line. */
const summary = c => `words: ${c.claimed.length} claimed, ${c.proven + c.verified} proven (${c.proven} read from the code by rx-declare, ${c.verified} held by rx-verify's record) — in ${c.files} declaration${c.files === 1 ? "" : "s"} and ${c.imports} \`import pure\`${c.readsImports ? ` and ${c.readsImports} \`import reads\`` : ""}${c.claimed.length ? "; rx-tsc --rx-words lists the claimed ones" : ""} (MO-15b)`;
/** One line a claimed word: `<file>:<line> - claimed <word> on <name>: <why>`. */
const report = (c, cwd) => c.claimed.map(x => `${path.relative(cwd, x.file).split(path.sep).join("/")}:${x.line} - claimed ${x.word} on ${x.name}: ${x.why}`);
module.exports = { count, summary, report };
