// The .rx language plugin for Volar (spec/11 CP-8). A `.rx` file's virtual code is its TSX projection (spec/13 TY-1c),
// made by the crate with mappings onto the `.rx`: TypeScript's hover, definition, references, rename, completion and
// type errors come back through them. The crate's own diagnostics (rule IDs, spec/99) are a service of their own.
const fs = require("node:fs");
const path = require("node:path");
const { analyze, preludeFor, character } = require("./rxc");

/** The page that explains a diagnostic code and its fix (the compiler's guide/diagnostics.md, one section a code). */
const guideUrl = code => `https://github.com/solidjs/reactivescript/blob/main/guide/diagnostics.md#${String(code).toLowerCase()}`;

/** Every feature, where the projection copies the `.rx`'s text (a name, a member, a literal, a type, a tag). */
const EXACT = { verification: true, completion: true, semantic: true, navigation: true, structure: true, format: false };
/** Where it wrote text for a piece of the `.rx` (an expression, a statement): only for placing type errors. */
const COARSE = { verification: true };

/** A module: `.rx`, not a declaration file (`.d.rx`, MO-8/MO-9), which the crate reads beside the modules that import it. */
const isModule = f => f.endsWith(".rx") && !f.endsWith(".d.rx");
/** `include` globs take `.d.rx` too; a program file with no script stops Volar, so it is an empty module there. */
const isDeclaration = f => f.endsWith(".d.rx");

const snapshotOf = text => ({ getText: (s, e) => text.slice(s, e), getLength: () => text.length, getChangeRange: () => undefined });

/** MO-8l: a declaration drafted for each package the module imports that nothing declares, once per set of imports. */
const drafted = new Map();
function draft(file, text) {
  const key = [...text.matchAll(/^\s*import\b[^"'`;]*?\bfrom\s*["']([^"']+)["']/gm)].map(m => m[1]).join("\n");
  if (drafted.get(file) === key) return;
  drafted.set(file, key);
  try { require("./generate.js").ensureDeclarations(file, { text }); } catch (e) { console.error(`rx: drafting declarations for ${file} failed: ${e?.stack ?? e}`); }
}

/** A file on disk as it stands: when it was written and how long it is ("-": not there). */
const stampOf = f => { try { const s = fs.statSync(f); return `${s.mtimeMs}:${s.ctimeMs}:${s.size}`; } catch { return "-"; } };
/** What an analysis of `file` read besides its own text (2026-11-30, the third review's R3-3): the modules it loaded,
 *  the declarations it consumed, and — for each import — where a declaration of it would be (a project's
 *  `rx-types/<spec>.d.rx`, a generated draft, the `.d.rx` beside a JS module), so that one written since is seen. An
 *  analysis is kept while each of them is as it was: a word added to a declaration, an export taken off an imported
 *  module, shows in every module that reads it, whether or not that module's own text changed. */
function readBy(file, text, result) {
  const out = new Set();
  for (const m of result.modules ?? []) if (m !== file) out.add(m);
  for (const d of result.declarations ?? []) if (d.file) out.add(d.file);
  const dirs = []; for (let d = path.dirname(file); ; d = path.dirname(d)) { dirs.push(d); if (fs.existsSync(path.join(d, "node_modules")) || path.dirname(d) === d) break; }
  for (const m of text.matchAll(/^\s*(?:import|export)\b[^"'`;]*?\bfrom\s*["']([^"']+)["']/gm)) {
    const spec = m[1];
    if (spec.startsWith(".")) { const at = path.resolve(path.dirname(file), spec); out.add(at.replace(/\.(m|c)?(j|t)sx?$/, "") + ".d.rx"); out.add(at); continue; }
    for (const d of dirs) out.add(path.join(d, "rx-types", `${spec}.d.rx`));
    out.add(path.join(dirs[dirs.length - 1], "node_modules", ".rx-types", `${spec}.d.rx`));
  }
  return [...out].map(f => [f, stampOf(f)]);
}
/** Raised when the disk is known to have changed (`analysis.forget`): nothing read before it is kept. */
let generation = 0;

/** The last analysis of each file, by its text and by what it read: the virtual code and the diagnostics share one
 *  `rxc` run. */
const cache = new Map();
function analysis(file, text) {
  const hit = cache.get(file);
  if (hit && hit.text === text && hit.generation === generation && hit.read.every(([f, s]) => stampOf(f) === s)) return hit.result;
  if (hit && hit.text === text) drafted.delete(file);   // (what it read has changed: a package's declarations may be drafted again)
  let result;
  draft(file, text);
  try { result = analyze(file, text, preludeFor(file)); } catch (e) {
    console.error(`rx: analyzing ${file} failed: ${e?.stack ?? e}`); // the server's log, else the failure is silent
    result = { code: null, mappings: [], ranges: [], diagnostics: [], error: String(e) };
  }
  cache.set(file, { text, result, generation, read: readBy(file, text, result) });
  return result;
}

/** The last analysis of `file`, with the text it is of. */
analysis.last = file => cache.get(file);
/** What was read is not kept past a change of the disk (a module's projection is read with the modules it imports). */
analysis.forget = () => { cache.clear(); drafted.clear(); generation++; };

/** The projection's mappings onto the `.rx`. */
const mappingsOf = a => [
  ...(a.mappings ?? []).map(([g, s, n]) => ({ sourceOffsets: [s], generatedOffsets: [g], lengths: [n], data: EXACT })),
  ...(a.ranges ?? []).map(([g, gn, s, n]) => ({ sourceOffsets: [s], generatedOffsets: [g], lengths: [n], generatedLengths: [gn], data: COARSE })),
];

function virtualCode(file, snapshot) {
  const text = snapshot.getText(0, snapshot.getLength());
  const a = analysis(file, text);
  const code = a.code ?? "";
  const mappings = mappingsOf(a);
  return {
    id: "root",
    languageId: "reactivescript",
    snapshot,
    mappings: [{ sourceOffsets: [0], generatedOffsets: [0], lengths: [text.length], data: { verification: true, completion: true, semantic: true, navigation: true, structure: true, format: true } }],
    embeddedCodes: [{ id: "tsx", languageId: "typescriptreact", snapshot: snapshotOf(code), mappings }],
  };
}

function declarationCode(snapshot) {
  return { id: "root", languageId: "reactivescript-declaration", snapshot, mappings: [], embeddedCodes: [{ id: "ts", languageId: "typescript", snapshot: snapshotOf("export {};\n"), mappings: [] }] };
}

/** @param {typeof import("typescript")} ts */
function rxLanguagePlugin(ts, asFileName = uri => uri.fsPath ?? String(uri)) {
  return {
    getLanguageId(id) {
      const f = String(id.path ?? id);
      return isModule(f) ? "reactivescript" : isDeclaration(f) ? "reactivescript-declaration" : undefined;
    },
    createVirtualCode(id, languageId, snapshot) {
      if (languageId === "reactivescript-declaration" || isDeclaration(asFileName(id))) return declarationCode(snapshot);
      if (languageId !== "reactivescript" || !isModule(asFileName(id))) return undefined;
      return virtualCode(asFileName(id), snapshot);
    },
    typescript: {
      extraFileExtensions: [{ extension: "rx", isMixedContent: true, scriptKind: ts.ScriptKind.Deferred }],
      getServiceScript(root) {
        const tsx = root.embeddedCodes?.find(c => c.id === "tsx");
        if (tsx) return { code: tsx, extension: ".tsx", scriptKind: ts.ScriptKind.TSX };
        const decl = root.embeddedCodes?.find(c => c.id === "ts");
        return decl ? { code: decl, extension: ".ts", scriptKind: ts.ScriptKind.TS } : undefined;
      },
    },
  };
}

/** The crate's diagnostics on a `.rx` document: the editor's parse's errors, else the checker's (CP-8d). Volar hands
 *  the service the root virtual code's document, whose URI encodes the `.rx` file's. */
function rxDiagnostics() {
  return {
    name: "reactivescript-diagnostics",
    capabilities: { diagnosticProvider: { interFileDependencies: true, workspaceDiagnostics: false } },
    create(context) {
      return {
        provideDiagnostics(document) {
          if (document.languageId !== "reactivescript") return;
          const { URI } = require("vscode-uri");
          const uri = URI.parse(document.uri);
          const source = context.decodeEmbeddedDocumentUri(uri)?.[0] ?? uri;
          if (source.scheme !== "file") return;
          const file = source.fsPath;
          if (!isModule(file)) return;
          const text = document.getText(), a = analysis(file, text);
          // 99, the advisory rows: advice about a correct program (ASYNC_WATERFALL, SNAPSHOT_IN_EFFECT, …), shown as
          // information — `rxc check` prints it as `advice` and never fails on it
          const shown = [...(a.diagnostics ?? []).map(d => [d, 1]), ...(a.advice ?? []).map(d => [d, 3])];
          // (2026-11-30, the fourth review's N4-8) by place, then severity, code and message: rx-tsc's order too
          const c = (x, y) => x < y ? -1 : x > y ? 1 : 0;
          shown.sort(([x, sx], [y, sy]) => (x.range?.start.line ?? 0) - (y.range?.start.line ?? 0) || (x.range?.start.column ?? 0) - (y.range?.start.column ?? 0) || sx - sy || c(x.code, y.code) || c(x.message, y.message));
          return shown.filter(([d]) => d.range).map(([d, severity]) => ({
            range: {
              start: { line: d.range.start.line - 1, character: character(text, d.range.start.line, d.range.start.column) },
              end: { line: d.range.end.line - 1, character: character(text, d.range.end.line, d.range.end.column) },
            },
            severity,
            source: "rx",
            code: d.code,
            codeDescription: { href: guideUrl(d.code) },
            message: `${d.message} (${d.rule})`,
          }));
        },
      };
    },
  };
}

/** Every `.rx` module analyzed so far, with its last analysis (the command line reports their crate diagnostics). */
const analyses = () => [...cache].filter(([f]) => isModule(f)).map(([file, { result }]) => ({ file, result }));

module.exports = { rxLanguagePlugin, rxDiagnostics, analysis, analyses, mappingsOf, isModule, isDeclaration, guideUrl };
