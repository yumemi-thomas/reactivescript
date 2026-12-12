// The .rx language plugin for Volar (spec/11 CP-8). A `.rx` file's virtual code is its TSX projection (spec/13 TY-1c),
// made by the crate with mappings onto the `.rx`: TypeScript's hover, definition, references, rename, completion and
// type errors come back through them. The crate's own diagnostics (rule IDs, spec/99) are a service of their own.
const { analyze, preludeFor } = require("./rxc");

/** The page that explains a diagnostic code and its fix (the compiler's guide/diagnostics.md, one section a code). */
const guideUrl = code => `https://github.com/solidjs/reactivescript/blob/main/guide/diagnostics.md#${String(code).toLowerCase()}`;

/** Every feature, where the projection copies the `.rx`'s text (a name, a member, a literal, a type, a tag). */
const EXACT = { verification: true, completion: true, semantic: true, navigation: true, structure: true, format: false };
/** Where it wrote text for a piece of the `.rx` (an expression, a statement): only for placing type errors. */
const COARSE = { verification: true };

/** A module: `.rx`, not a declaration file (`.d.rx`, MO-8/MO-9), which the crate reads beside the modules that import it. */
const isModule = f => f.endsWith(".rx") && !f.endsWith(".d.rx");
/** `include` globs take `.d.rx` too; Volar's tsc stops on a program file with no script, so it is an empty module. */
const isDeclaration = f => f.endsWith(".d.rx");

const snapshotOf = text => ({ getText: (s, e) => text.slice(s, e), getLength: () => text.length, getChangeRange: () => undefined });

/** MO-8l: a declaration drafted for each package the module imports that nothing declares, once per set of imports. */
const drafted = new Map();
function draft(file, text) {
  const key = [...text.matchAll(/^\s*(?:import\b|export\s+(?=(?:type\s*)?\{))[^"'`;]*?\bfrom\s*["']([^"']+)["']/gm)].map(m => m[1]).join("\n");
  if (drafted.get(file) === key) return;
  drafted.set(file, key);
  try { require("./generate.js").ensureDeclarations(file, { text }); } catch (e) { console.error(`rx: drafting declarations for ${file} failed: ${e?.stack ?? e}`); }
}

// Ask the compiler about the actual resolution inputs, including absent files
// (a new index.rx, a closer package installation) and canonical symlink targets.
const fs = require("node:fs");
function version(file, overlays) {
  if (Object.hasOwn(overlays, file)) return "overlay:" + overlays[file];
  if (file.startsWith("\0realpath:")) {
    try { return fs.realpathSync(file.slice(10)); } catch { return null; }
  }
  try {
    const stat = fs.statSync(file, { bigint: true, throwIfNoEntry: false });
    return stat?.isFile() ? [stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join("/") : null;
  } catch { return null; }
}
let documents = () => ({});
function setDocuments(get) { documents = get; cache.clear(); }
const cache = new Map();
function analysis(file, text) {
  const hit = cache.get(file);
  const overlays = documents();
  if (hit && hit.text === text && hit.inputs?.every(([f, previous]) => previous === version(f, overlays))) return hit.result;
  let result;
  draft(file, text);
  try { result = analyze(file, text, preludeFor(file), overlays); } catch (e) {
    console.error(`rx: analyzing ${file} failed: ${e?.stack ?? e}`); // the server's log, else the failure is silent
    result = { code: null, mappings: [], ranges: [], diagnostics: [], error: String(e) };
  }
  const inputs = result.inputs?.filter(f => f !== file).map(f => [f, version(f, overlays)]);
  cache.set(file, { text, result, inputs });
  return result;
}

function virtualCode(file, snapshot) {
  const text = snapshot.getText(0, snapshot.getLength());
  const a = analysis(file, text);
  const code = a.code ?? "";
  const mappings = [
    ...(a.mappings ?? []).map(([g, s, n]) => ({ sourceOffsets: [s], generatedOffsets: [g], lengths: [n], data: EXACT })),
    ...(a.ranges ?? []).map(([g, gn, s, n]) => ({ sourceOffsets: [s], generatedOffsets: [g], lengths: [n], generatedLengths: [gn], data: COARSE })),
  ];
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

function rxDiagnostics() {
  return require("./editor.js").editorService(analysis, () => documents(), guideUrl);
}

/** Every `.rx` module analyzed so far, with its last analysis (the command line reports their crate diagnostics). */
const analyses = () => [...cache].filter(([f]) => isModule(f)).map(([file, { result }]) => ({ file, result }));

module.exports = { rxLanguagePlugin, rxDiagnostics, analysis, analyses, guideUrl, setDocuments };
