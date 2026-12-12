// The root virtual document has exactly the source's UTF-16 offsets. Leave
// the TSX document to Volar's TypeScript services, which merge their hover.
const fs = require("node:fs");
const { URI } = require("vscode-uri");

function describe(s) {
  const action = s.kind === "action" || s.effect === "action";
  const io = s.io || s.effect === "io";
  const kinds = { source: "Reactive source", eq: "Reactive equation", comp: "Component",
    context: "Context", props: "Component props", fn: "Pure function", server: "Server function",
    errclass: "Error class", field: "Reactive field" };
  const label = action ? "Action" : io ? "IO" : kinds[s.kind];
  if (!label) return;
  const lines = [`**${label}** \`${s.name}\``];
  if (action || io) lines.push("Call from a handler or another imperative scope.");
  if (s.question) lines.push("Reactive question with an optimistic value.");
  if (s.kind === "source" && s.imported) lines.push("Read-only here. The declaring module owns writes.");
  if (s.owned) lines.push("Owned by its creating scope. Keep it within that lifetime.");
  if (s.instantiates) lines.push("Creates an owned instance. Bind it once in its owner.");
  if (s.pending) lines.push("May suspend. Requires a loading boundary.");
  if (s.renders) lines.push("Carries rendering requirements.");
  const list = (title, xs) => {
    if (xs?.length) lines.push(title + " " + xs.map(n => "`" + n + "`").join(", "));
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
  const character = [...identifiers(row)].find(m => m[0] === origin.name)?.index;
  const start = character ?? 0;
  const end = character === undefined ? row.length : start + origin.name.length;
  return { uri: URI.file(origin.file).toString(), range: { start: { line, character: start }, end: { line, character: end } } };
}

function related(a, document, d, overlays) {
  // Diagnostics currently span a line. Require an unambiguous named use
  // there, so unrelated imports on the same line never get a guessed link.
  const names = new Set([...identifiers(d.message)].map(m => m[0]));
  const [symbol, other] = (a.symbols ?? []).filter(s => s.trace?.length && names.has(s.name)
    && s.sites.some(([start]) => document.positionAt(start).line + 1 === d.line));
  if (!symbol || other) return;
  return symbol.trace.flatMap((origin, i, trace) => {
    const target = location(origin, overlays);
    return target ? [{ location: target, message: (i === trace.length - 1 ? "Declared here as " : "Re-exported here as ") + origin.name }] : [];
  });
}

function editorService(analysis, documents, guideUrl) {
  return {
    name: "reactivescript",
    capabilities: {
      diagnosticProvider: { interFileDependencies: true, workspaceDiagnostics: false },
      hoverProvider: true, definitionProvider: true, codeActionProvider: { codeActionKinds: ["quickfix"] },
    },
    create(context) {
      function query(document) {
        if (document.languageId !== "reactivescript") return;
        const uri = URI.parse(document.uri);
        const source = context.decodeEmbeddedDocumentUri(uri)?.[0] ?? uri;
        if (source.scheme !== "file" || source.path.endsWith(".d.rx")) return;
        return analysis(source.fsPath, document.getText());
      }
      return {
        provideHover(document, position) {
          const a = query(document);
          const hit = a && at(a, document, position);
          const value = hit && describe(hit.symbol);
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
          return (a.diagnostics ?? []).filter(d => d.range).map(d => ({
            range: {
              start: { line: d.range.start.line - 1, character: d.range.start.column },
              end: { line: d.range.end.line - 1, character: d.range.end.column },
            },
            severity: 1, source: "rx", code: d.code,
            codeDescription: { href: guideUrl(d.code) },
            message: `${d.message} (${d.rule})`,
            relatedInformation: related(a, document, d, overlays),
          }));
        },
        provideCodeActions(document, range, request) {
          if (request.only && !request.only.includes("quickfix")) return;
          const a = query(document);
          return (a?.fixes ?? []).flatMap(f => {
            const edit = { range: rangeOf(document, f.start, f.end), newText: f.text };
            if (edit.range.start.line > range.end.line || edit.range.end.line < range.start.line) return [];
            const diagnostics = request.diagnostics.filter(d => d.code === f.code && d.range.start.line + 1 === f.line);
            if (!diagnostics.length) return [];
            return [{ title: f.title, kind: "quickfix", diagnostics, edit: { changes: { [document.uri]: [edit] } } }];
          });
        },
      };
    },
  };
}

module.exports = { editorService };
