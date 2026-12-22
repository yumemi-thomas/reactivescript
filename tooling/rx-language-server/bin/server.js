#!/usr/bin/env node
// The native server owns TypeScript features and edit mapping. Keep the RX
// compiler in this process so transforms and reactive answers see the same
// unsaved dependencies, even when tsrs transforms several files concurrently.
const fs = require("node:fs");
const path = require("node:path");
const net = require("node:net");
const { spawn } = require("node:child_process");
const { URI } = require("vscode-uri");
const { createMessageConnection, IPCMessageReader, IPCMessageWriter } = require("vscode-jsonrpc/node");
const { TextDocument } = require("vscode-languageserver-textdocument");
const { backend, nearest, mappedConfig } = require("../src/native.js");
const { analysis, guideUrl, setDocuments, transform, PROJECTION } = require("../src/index.js");

const client = process.send ? createMessageConnection(new IPCMessageReader(process), new IPCMessageWriter(process))
  : createMessageConnection(process.stdin, process.stdout);
const declarations = require("../src/declarations.js");
const documents = new Map(), configs = new Map(), virtual = new Map();
let openFiles;
const overlays = () => openFiles ??= Object.fromEntries([...documents.values()].flatMap(d => {
  const uri = URI.parse(d.uri);
  return uri.scheme === "file" && uri.path.endsWith(".rx") ? [[uri.fsPath, d.getText()]] : [];
}));
setDocuments(overlays);
const rx = require("../src/editor.js").editorService(analysis, overlays, guideUrl);
let server, child, api, workspace, listener, roots;
const inside = (root, file) => {
  const rel = path.relative(root, file);
  return !path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + path.sep);
};

// Expose only our own manifest as an executable mapper workspace to tsrs.
// User configs are overlays, never rewritten on disk. No workspace command,
// tsdk or node_modules package is selected as the server executable.
async function start(params) {
  if (params.initializationOptions?.workspaceTrusted !== true)
    throw Error("ReactiveScript requires workspace trust (initializationOptions.workspaceTrusted)");
  roots = (params.workspaceFolders?.length ? params.workspaceFolders.map(f => f.uri) : [params.rootUri])
    .filter(Boolean).map(s => URI.parse(s)).filter(u => u.scheme === "file").map(u => u.fsPath);
  if (!roots.length) throw Error("ReactiveScript requires a file workspace");
  const ts = backend();
  api = new ts.API({ fs: require("../src/tsrs.js").compilerHost(undefined, true) });
  workspace = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "rx-mapper-"));
  const socket = process.platform === "win32" ? "\\\\.\\pipe\\" + path.basename(workspace) + process.pid : path.join(workspace, "rpc");
  const exec = [process.execPath, path.join(__dirname, "mapper.js"), socket];
  fs.writeFileSync(path.join(workspace, "package.json"), JSON.stringify({
    name: "rx-editor", version: "1.0.0", typescript: { contentMapper: { exec, extensions: [".rx"] } },
  }));
  listener = net.createServer(stream => {
    const mapper = createMessageConnection(stream, stream);
    mapper.onRequest("transform", ({ fileName, content, configFileName }) => {
      const config = configs.get(configFileName);
      const trace = params.initializationOptions?.traceTransforms && {
        fileName, configFileName, configured: !!config, length: content.length,
        version: documents.get(URI.file(fileName).toString())?.version,
        current: overlays()[fileName] === content, overlays: documents.size,
      };
      try {
        const output = transform(fileName, content, { report: false });
        if (config) projectImports(output, fileName, config);
        if (trace) trace.projected = output.text.length;
        return output;
      } catch (error) {
        if (trace) trace.error = String(error);
        throw error;
      } finally {
        if (trace) client.sendNotification("reactivescript/transform", trace);
      }
    });
    mapper.listen();
  });
  await new Promise((resolve, reject) => listener.once("error", reject).listen(socket, resolve));
  child = spawn(ts.binary, ["--lsp", "--stdio"], { stdio: ["pipe", "pipe", "inherit"] });
  server = createMessageConnection(child.stdout, child.stdin);
  server.onRequest((method, p, token) => {
    if (method === "workspace/workspaceFolders") return [{ name: "ReactiveScript mapper", uri: URI.file(workspace).toString() }];
    if (method === "client/registerCapability" || method === "client/unregisterCapability") return null;
    return client.sendRequest(method, p, token);
  });
  server.onNotification((method, p) => client.sendNotification(method, p));
  server.onClose(() => { if (child) process.exit(1); });
  server.listen();
  const rootUri = URI.file(workspace).toString();
  const result = await server.sendRequest("initialize", { ...params, processId: process.pid, rootUri, rootPath: workspace,
    workspaceFolders: [{ name: "ReactiveScript mapper", uri: rootUri }],
    capabilities: { ...params.capabilities, general: { positionEncodings: ["utf-16"] } },
    initializationOptions: { runExternalCode: true } });
  result.capabilities.diagnosticProvider = { interFileDependencies: true, workspaceDiagnostics: false };
  return result;
}

function configure(uri) {
  const source = URI.parse(uri);
  if (source.scheme !== "file" || !roots.some(root => inside(root, source.fsPath))) throw Error("File outside the trusted workspace");
  const dir = path.dirname(source.fsPath);
  const found = nearest(dir);
  const cfg = found && roots.some(root => inside(root, found)) ? found : path.join(dir, "tsconfig.json");
  if (configs.has(cfg)) return configs.get(cfg);
  const raw = fs.existsSync(cfg) ? api.readConfigFile(cfg).config : { compilerOptions: {
    target: "ES2022", module: "ESNext", moduleResolution: "Bundler", jsx: "preserve",
    jsxImportSource: "@solidjs/web", skipLibCheck: true, strict: true, noImplicitAny: false, types: [], noEmit: true,
  } };
  const config = mappedConfig(cfg, raw, workspace);
  const { options } = api.parseJsonConfigFileContent(config, { configFileName: cfg });
  const customConditions = (options.customConditions ?? []).filter(c => c !== PROJECTION);
  config.compilerOptions.customConditions = customConditions;
  configs.set(cfg, { plain: api.createModuleResolver({ ...options, customConditions }),
    projected: api.createModuleResolver({ ...options, customConditions: [...customConditions, PROJECTION] }) });
  server.sendNotification("textDocument/didOpen", { textDocument: {
    uri: URI.file(cfg).toString(), languageId: "jsonc", version: 1, text: JSON.stringify(config),
  } });
  return configs.get(cfg);
}

// The LSP has no SDK filesystem callbacks. Open the same virtual declarations
// that the projection resolver selected, ahead of the document importing them.
function syncDeclarations() {
  const next = new Map();
  for (const doc of documents.values()) {
    const file = URI.parse(doc.uri).fsPath;
    if (!file.endsWith(".rx") || file.endsWith(".d.rx")) continue;
    const { projected } = configure(doc.uri);
    for (const { spec, importer } of analysis(file, doc.getText()).declarations ?? []) {
      const target = projected.resolveModuleName(spec, path.dirname(importer)).resolvedModule?.resolvedFileName;
      if (!target || fs.existsSync(target)) continue;
      const text = declarations.virtualRead(target);
      if (text != null) next.set(URI.file(target).toString(), text);
    }
  }
  for (const uri of virtual.keys()) if (!next.has(uri)) {
    server.sendNotification("textDocument/didClose", { textDocument: { uri } });
    virtual.delete(uri);
  }
  for (const [uri, text] of next) {
    const previous = virtual.get(uri);
    if (previous?.text === text) continue;
    const version = (previous?.version ?? 0) + 1;
    if (previous) server.sendNotification("textDocument/didChange", { textDocument: { uri, version }, contentChanges: [{ text }] });
    else server.sendNotification("textDocument/didOpen", { textDocument: { uri, languageId: "typescript", version, text } });
    virtual.set(uri, { text, version });
  }
}

function reload() {
  declarations.reset();
  for (const [file, config] of configs) {
    config.plain.dispose();
    config.projected.dispose();
    server.sendNotification("textDocument/didClose", { textDocument: { uri: URI.file(file).toString() } });
  }
  configs.clear();
  for (const doc of documents.values()) configure(doc.uri);
}

// tsrs applies customConditions to a whole program. Resolve split package
// specifiers in generated RX imports only, so host files and their barrels
// retain JavaScript's type-only view. Shift subsequent virtual spans.
function projectImports(output, file, { plain, projected }) {
  const dir = path.dirname(file);
  for (const m of [...output.text.matchAll(/^(?:import|export) [^\n]*? from "([^"]+)"/gm)].reverse()) {
    const spec = m[1];
    if (/^[./]/.test(spec)) continue;
    const real = plain.resolveModuleName(spec, dir).resolvedModule?.resolvedFileName;
    const target = projected.resolveModuleName(spec, dir).resolvedModule?.resolvedFileName;
    if (!target || target === real) continue;
    const start = m.index + m[0].length - spec.length - 2, end = start + spec.length + 2;
    const replacement = JSON.stringify(target.replaceAll("\\", "/").replace(/\.d\.([cm]?)ts$/, ".$1js"));
    const delta = replacement.length - (end - start);
    output.text = output.text.slice(0, start) + replacement + output.text.slice(end);
    for (const span of output.mappings) {
      if (span[0] >= end) span[0] += delta;
      else if (span[0] === start) { span[1] += delta; span[4] = 1; span[5] = 0; }
    }
  }
}

function stop() {
  const proc = child;
  child = undefined;
  proc?.kill();
  api?.close();
  listener?.close();
  if (workspace) fs.rmSync(workspace, { recursive: true, force: true });
}
process.once("exit", stop);
process.once("SIGTERM", () => process.exit());
client.onClose(() => process.exit());
client.onRequest("initialize", start);
client.onRequest("shutdown", () => server.sendRequest("shutdown"));
client.onNotification((method, params) => {
  if (method === "exit") {
    if (!child) return process.exit();
    const proc = child;
    child = undefined;
    proc.once("exit", () => process.exit());
    server.sendNotification("exit");
    setTimeout(() => { proc.kill(); process.exit(); }, 1500).unref();
    return;
  }
  if (!server) return;
  openFiles = undefined;
  // The private mapper directory must remain the only execution root.
  if (method === "workspace/didChangeWorkspaceFolders") {
    const removed = new Set(params.event.removed.map(f => URI.parse(f.uri).fsPath));
    roots = roots.filter(root => !removed.has(root));
    for (const f of params.event.added) {
      const uri = URI.parse(f.uri);
      if (uri.scheme === "file") roots.push(uri.fsPath);
    }
    for (const uri of documents.keys()) if (!roots.some(root => inside(root, URI.parse(uri).fsPath))) {
      documents.delete(uri);
      server.sendNotification("textDocument/didClose", { textDocument: { uri } });
    }
    syncDeclarations();
    return;
  }
  const td = params?.textDocument;
  if (td && method === "textDocument/didOpen") {
    configure(td.uri);
    documents.set(td.uri, TextDocument.create(td.uri, td.languageId, td.version, td.text));
  } else if (td && method === "textDocument/didChange") {
    TextDocument.update(documents.get(td.uri), params.contentChanges, td.version);
  } else if (td && method === "textDocument/didClose") documents.delete(td.uri);
  if (method === "workspace/didChangeWatchedFiles") {
    if (params.changes.some(c => /(?:\.json|\.d\.rx|\.d\.[cm]?ts)$/.test(c.uri))) reload();
    syncDeclarations();
  } else if (td && ["textDocument/didOpen", "textDocument/didChange", "textDocument/didClose"].includes(method)) syncDeclarations();
  server.sendNotification(method, params);
});
client.onRequest(async (method, params, token) => {
  const doc = documents.get(params?.textDocument?.uri);
  const result = await server.sendRequest(method, params, token);
  if (!doc) return result;
  if (method === "textDocument/diagnostic") {
    const extra = rx.provideDiagnostics(doc) ?? [];
    return { kind: "full", items: [...(result?.items ?? []), ...extra] };
  }
  if (method === "textDocument/hover") {
    const extra = rx.provideHover(doc, params.position);
    if (!result || !extra) return result || extra || null;
    return { ...extra, contents: { kind: "markdown", value: (result.contents.value ?? result.contents) + "\n\n" + extra.contents.value } };
  }
  if (method === "textDocument/definition") {
    const extra = rx.provideDefinition(doc, params.position);
    if (extra?.length && (!result?.length || extra[0].targetUri.endsWith(".d.rx"))) return extra;
  }
  if (method === "textDocument/codeAction") {
    const extra = rx.provideCodeActions(doc, params.range, params.context) ?? [];
    return [...extra, ...(result ?? [])];
  }
  return result;
});
client.listen();
