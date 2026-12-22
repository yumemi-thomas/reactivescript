// RX facts supplement the native language service in source coordinates.
const fs = require("node:fs");
const path = require("node:path");
const { URI } = require("vscode-uri");
const { listCopy } = require("./index.js");

function describe(s, file, analysis) {
  const origin = s.trace?.at(-1);
  const js = s.kind === "import" || origin?.draft !== undefined;
  const asserted = js && analysis.uncheckedImports?.some(r => r.file === file && r.line === s.line &&
    r.bindings?.some(b => b.alias === s.name));
  const action = s.kind === "action" || s.effect === "action";
  const io = s.io || s.effect === "io";
  const kinds = { source: "Reactive source", eq: "Reactive equation", comp: "Component",
    context: "Context", props: "Component props", fn: "Pure function", server: "Server function",
    errclass: "Error class", field: "Reactive field" };
  const value = origin?.value || (s.kind === "import" && !origin && io);
  const label = action ? "Action" : value ? "JavaScript value" : io ? "IO" :
    s.instantiates ? "Setup function" : s.kind === "import" ? "Pure import" : kinds[s.kind];
  if (!label) return;
  const lines = [`**${label}** \`${s.name}\``];
  const relative = target => path.relative(path.dirname(file), target).split(path.sep).join("/").replace(/[`\r\n]/g, "");
  if (origin?.draft !== undefined) {
    const where = relative(origin.file);
    lines.push(`${origin.draft ? "Generated draft" : "RX declaration"} for \`${origin.name}\` in \`${where}#L${origin.line}\`.`);
  } else if (js) lines.push("No matching RX declaration.");
  if (asserted) lines.push("`import pure` is your assertion. RX may repeat this call while computing an equation.");
  else if (value) lines.push("Read directly. If callable, call it from a handler or action.");
  else if (action || io) lines.push("Call from a handler or another imperative scope.");
  if (s.question) lines.push("Reactive question with an optimistic value.");
  if (s.kind === "source" && s.imported) lines.push("Read-only here. The declaring module owns writes.");
  if (s.owned) lines.push("Owned by its creating scope. Keep it within that lifetime.");
  if (s.instantiates) lines.push("Creates an owned instance. Bind it once in its owner.");
  if (s.pending) lines.push("May suspend. Requires a loading boundary.");
  if (s.renders) lines.push("Carries rendering requirements.");
  const list = (title, xs) => {
    if (xs?.length) lines.push(title + " " + xs.map(n => "`" + (path.isAbsolute(n) ? relative(n) : n) + "`").join(", "));
  };
  list("Requires context", s.requires);
  list("Provides context", s.provides);
  list("Action fields", s.actions?.filter(p => p.length).map(p => p.join(".")));
  list("May fail with", s.fails);
  list("May reject with", s.rejects);
  return lines.join("\n\n");
}

const rangeOf = (document, start, end) => ({ start: document.positionAt(start), end: document.positionAt(end) });

function at(a, document, position) {
  const offset = document.offsetAt(position);
  for (const symbol of a.symbols ?? []) {
    for (const [start, end] of symbol.sites) {
      if (start <= offset && offset < end) return { symbol, range: rangeOf(document, start, end) };
    }
  }
}

function identifiers(text) {
  return text.matchAll(/[\p{L}_$][\p{L}\p{N}_$]*/gu);
}

// Use the unsaved target, including an unsaved barrel. Omit missing files.
function location(origin, overlays) {
  let text = overlays[origin.file];
  if (text === undefined) {
    try { text = fs.readFileSync(origin.file, "utf8"); } catch { return; }
  }
  const line = origin.line - 1;
  const row = text.split("\n")[line];
  if (row === undefined) return;
  const character = origin.column ?? [...identifiers(row)].find(m => m[0] === origin.name)?.index;
  const start = character ?? 0;
  const end = character === undefined ? row.length : start + origin.name.length;
  return { uri: URI.file(origin.file).toString(), range: { start: { line, character: start }, end: { line, character: end } } };
}

const position = p => ({ line: p.line - 1, character: p.column });
const lspRange = range => ({ start: position(range.start), end: position(range.end) });

function related(a, document, d, overlays) {
  if (d.origin) {
    const { file, range } = d.origin;
    const start = { line: 0, character: 0 };
    const location = { uri: URI.file(file).toString(), range: range ? lspRange(range) : { start, end: start } };
    return [{ location, message: "Check " + path.basename(file) }];
  }
  // Prefer the callee at the diagnostic start. Other imports in its
  // arguments (or another handler on the same line) have their own origins.
  const start = document.offsetAt(position(d.range.start));
  const end = document.offsetAt(position(d.range.end));
  const names = new Set([...identifiers(d.message)].map(m => m[0]));
  const candidates = (a.symbols ?? []).filter(s => s.trace?.length && names.has(s.name)
    && s.sites.some(([lo, hi]) => start <= lo && hi <= end));
  const symbol = candidates.length === 1 ? candidates[0] : candidates.find(s => s.sites.some(([lo]) => lo === start));
  if (!symbol) return;
  return symbol.trace.flatMap((origin, i, trace) => {
    const target = location(origin, overlays);
    return target ? [{ location: target, message: (i === trace.length - 1 ? "Declared here as " : "Re-exported here as ") + origin.name }] : [];
  });
}

function editorService(analysis, documents, guideUrl) {
  function query(document) {
    if (document.languageId !== "reactivescript") return;
    const source = URI.parse(document.uri);
    if (source.scheme !== "file" || source.path.endsWith(".d.rx")) return;
    return analysis(source.fsPath, document.getText());
  }
  return {
    provideHover(document, position) {
      const a = query(document);
      const hit = a && at(a, document, position);
      const value = hit && describe(hit.symbol, URI.parse(document.uri).fsPath, a);
      if (value) return { contents: { kind: "markdown", value }, range: hit.range };
    },
    provideDefinition(document, position) {
      const a = query(document);
      const hit = a && at(a, document, position);
      const origin = hit?.symbol.trace?.at(-1);
      if (!origin) return;
      const target = location(origin, documents());
      if (target) return [{ originSelectionRange: hit.range, targetUri: target.uri,
        targetRange: target.range, targetSelectionRange: target.range }];
    },
    provideDiagnostics(document) {
      const a = query(document);
      if (!a) return;
      const overlays = documents();
      const render = (items, severity) => (items ?? []).filter(d => d.range).map(d => ({
        range: lspRange(d.range),
        severity, source: "rx", code: d.code,
        codeDescription: { href: guideUrl(d.code) },
        message: `${d.message} (${d.rule})`,
        relatedInformation: related(a, document, d, overlays),
      }));
      // LSP Information. Advice is separate from errors throughout
      // analysis so batch checks and build exit codes stay unchanged.
      return [...render(a.diagnostics, 1), ...render(a.advice, 3)];
    },
    provideCodeActions(document, range, request) {
      if (request.only && !request.only.includes("quickfix")) return;
      const a = query(document);
      const fixes = a?.fixes?.filter(f => f.source !== "ts") ?? [];
      // tsrs 7.1 reports spelling suggestions in TS2551 without a code
      // action. Offer only the exact member it suggests on the marked word.
      for (const d of request.diagnostics) {
        if (d.source !== "ts") continue;
        if (d.code === 2550) {
          const copy = listCopy(a?.fixes, d.message,
            document.offsetAt(d.range.start), document.offsetAt(d.range.end));
          if (copy) fixes.push(copy);
        }
        if (d.code !== 2551) continue;
        const match = /^Property '([\w$]+)' does not exist on type .*\. Did you mean '([a-zA-Z_$][\w$]*)'\?$/.exec(d.message);
        if (match && document.getText(d.range) === match[1]) fixes.push({
          title: "Change to '" + match[2] + "'", code: d.code, source: d.source, text: match[2],
          start: document.offsetAt(d.range.start), end: document.offsetAt(d.range.end),
        });
      }
      return fixes.flatMap(f => {
        const edit = { range: rangeOf(document, f.editStart ?? f.start, f.end), newText: f.text };
        const start = document.offsetAt(range.start), end = document.offsetAt(range.end);
        if (start >= f.end || (start === end ? start < f.start : end <= f.start)) return [];
        const diagnostics = request.diagnostics.filter(d => d.source === (f.source ?? "rx") && d.code === f.code
          && document.offsetAt(d.range.start) === f.start && document.offsetAt(d.range.end) === f.end);
        if (!diagnostics.length) return [];
        return [{ title: f.title, kind: "quickfix", diagnostics, edit: { changes: { [document.uri]: [edit] } } }];
      });
    },
  };
}

module.exports = { editorService };
