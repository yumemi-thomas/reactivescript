// Exercise the packaged stdio protocol. No language-service internals.
const fs = require("node:fs");
const { spawn } = require("node:child_process");
const { createMessageConnection } = require("vscode-jsonrpc/node");
const { URI } = require("vscode-uri");
const { TextDocument } = require("vscode-languageserver-textdocument");

function startLanguageServer(entry, cwd) {
  const child = spawn(process.execPath, [entry, "--stdio"], { cwd, stdio: ["pipe", "pipe", "inherit"] });
  const rpc = createMessageConnection(child.stdout, child.stdin);
  const docs = new Map(), transforms = [];
  rpc.onRequest((method, p) => method === "workspace/configuration" ? p.items.map(() => ({})) : null);
  rpc.onNotification((method, p) => {
    if (method === "reactivescript/transform") transforms.push(p);
    if (process.env.VERBOSE && (method !== "window/logMessage" || p.type === 1)) console.error(method, p);
  });
  rpc.listen();
  const request = (method, uri, params) => rpc.sendRequest("textDocument/" + method, { textDocument: { uri }, ...params });
  return {
    transforms,
    async initialize(rootUri, initializationOptions = { workspaceTrusted: true }) {
      const r = await rpc.sendRequest("initialize", { processId: process.pid, rootUri, initializationOptions,
        capabilities: { workspace: { workspaceEdit: { documentChanges: true }, applyEdit: true }, textDocument: { hover: { contentFormat: ["markdown"] }, definition: { linkSupport: true },
          diagnostic: {}, codeAction: { codeActionLiteralSupport: { codeActionKind: { valueSet: ["quickfix"] } } }, completion: { completionItem: { snippetSupport: true } } } } });
      await rpc.sendNotification("initialized", {});
      return r;
    },
    async openTextDocument(file, languageId, text = fs.readFileSync(file, "utf8")) {
      const uri = URI.file(file).toString();
      const doc = TextDocument.create(uri, languageId, 1, text);
      docs.set(uri, doc);
      await rpc.sendNotification("textDocument/didOpen", { textDocument: { uri, languageId, version: 1, text } });
      return doc;
    },
    async updateTextDocument(uri, edits) {
      const doc = docs.get(uri), version = doc.version + 1;
      const contentChanges = edits.map(({ range, newText }) => ({ range, text: newText }));
      TextDocument.update(doc, contentChanges, version);
      await rpc.sendNotification("textDocument/didChange", { textDocument: { uri, version }, contentChanges });
      return doc;
    },
    fileChanged: file => rpc.sendNotification("workspace/didChangeWatchedFiles", { changes: [{ uri: URI.file(file).toString(), type: 2 }] }),
    sendHoverRequest: (u, position) => request("hover", u, { position }),
    sendDefinitionRequest: (u, position) => request("definition", u, { position }),
    sendReferencesRequest: (u, position, context) => request("references", u, { position, context }),
    sendRenameRequest: (u, position, newName) => request("rename", u, { position, newName }),
    sendCompletionRequest: (u, position) => request("completion", u, { position }),
    sendDocumentDiagnosticRequest: u => request("diagnostic", u),
    sendCodeActionsRequest: (u, range, context) => request("codeAction", u, { range, context }),
    async shutdown() {
      try { await rpc.sendRequest("shutdown"); await rpc.sendNotification("exit"); }
      finally { rpc.dispose(); child.stdin.end(); }
    },
    kill: () => child.kill(),
  };
}
module.exports = { startLanguageServer };
