// Shared RX analysis and tsrs content mapping. All offsets are UTF-16.
const { analyze, preludeFor } = require("./rxc");

/** The page that explains a diagnostic code and its fix (the compiler's guide/diagnostics.md, one section a code). */
const guideUrl = code => `https://github.com/solidjs/reactivescript/blob/main/guide/diagnostics.md#${String(code).toLowerCase()}`;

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
    if (stat?.isDirectory()) return fs.realpathSync(file);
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
  // An analysis miss can mean a new name from the same package, a changed
  // dependency, or an edited overlay. Let the generator judge coverage.
  const draftInputs = new Set();
  try { require("./generate.js").ensureDeclarations(file, { text, overlays, inputs: draftInputs }); }
  catch (e) { console.error(`rx: drafting declarations for ${file} failed: ${e?.stack ?? e}`); }
  try { result = analyze(file, text, preludeFor(file), overlays); } catch (e) {
    console.error(`rx: analyzing ${file} failed: ${e?.stack ?? e}`); // the server's log, else the failure is silent
    result = { code: null, mappings: [], ranges: [], diagnostics: [], error: String(e) };
  }
  if (result.inputs && draftInputs.size) result.inputs = [...new Set([...result.inputs, ...draftInputs])];
  const inputs = result.inputs?.filter(f => f !== file).map(f => [f, version(f, overlays)]);
  cache.set(file, { text, result, inputs });
  return result;
}

// tsrs requires disjoint segments in virtual order. Split nested compiler
// ranges at their endpoints. Exact copies own their interiors, then the
// smallest enclosing expression supplies a diagnostic-only atom.
const ALL_FEATURES = 1048575, FORMATTING = 2048; // tsrs contentmapper.schema.json
function projectionMappings({ code, mappings, ranges }, source) {
  const events = [];
  function add(g, n, s, len, exact) {
    if (!n || g < 0 || g + n > code.length || s < 0 || s + len > source.length) return;
    const span = { g, n, s, len, exact };
    events.push([g, span, true], [g + n, span, false]);
  }
  for (const [g, s, n] of mappings ?? []) add(g, n, s, n, code.slice(g, g + n) === source.slice(s, s + n));
  for (const range of ranges ?? []) add(...range, false);
  events.sort(([a], [b]) => a - b);
  const active = new Set(), out = [];
  let start = 0, previous;
  for (const [end, span, enter] of events) {
    if (start < end) {
      let best;
      for (const x of active) {
        if (!best || x.exact > best.exact || (x.exact === best.exact && x.n < best.n)) best = x;
      }
      if (best) {
        const n = end - start;
        if (best === previous) {
          out.at(-1)[1] += n;
          if (best.exact) out.at(-1)[3] += n;
        } else out.push(best.exact ? [start, n, best.s + start - best.g, n, 0, ALL_FEATURES & ~FORMATTING]
          : [start, n, best.s, best.len, 1, 0]);
      }
      previous = best;
      start = end;
    }
    if (enter) active.add(span); else active.delete(span);
  }
  return out;
}

function transform(file, content, { report = true } = {}) {
  if (file.endsWith(".d.rx")) return { text: "export {};\n", extension: ".ts" };
  const a = analysis(file, content);
  if (a.error) throw Error(a.error);
  const output = { text: a.code || "export {};\n", extension: ".tsx", mappings: projectionMappings(a, content) };
  // Standalone tsrs has only numeric mapper codes. rx-tsc and the editor
  // render the full compiler result themselves (rules, related sites, fixes).
  if (report) {
    const lines = [0];
    for (const m of content.matchAll(/\r\n?|\n/g)) lines.push(m.index + m[0].length);
    const offset = p => p ? lines[p.line - 1] + p.column : 0;
    output.diagnostics = (a.diagnostics ?? []).map(d => ({
      code: 1, messageText: d.code + ": " + d.message + " (" + d.rule + ")",
      start: offset(d.range?.start), length: offset(d.range?.end) - offset(d.range?.start),
    }));
  }
  return output;
}

// The compiler knows the complete receiver. Only tsrs knows whether
// this array method is missing under the project's target library.
function listCopy(fixes, message, start, end) {
  if (!/^Property '(toSorted|toReversed)' does not exist on type '(?:[^'\n]+\[\]|(?:Readonly)?Array<[^'\n]+>)'\./.test(message)) return;
  return fixes?.find(f => f.code === 2550 && f.start === start && f.end === end);
}

module.exports = { listCopy, projectionMappings, transform, analysis, guideUrl, setDocuments, PROJECTION: "rx-projection" };
