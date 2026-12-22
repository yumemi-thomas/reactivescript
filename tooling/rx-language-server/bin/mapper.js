#!/usr/bin/env node
const { createMessageConnection } = require("vscode-jsonrpc/node");
const { transform } = require("../src/index.js");

let editor;
if (process.argv[2]) {
  const socket = require("node:net").connect(process.argv[2]);
  editor = createMessageConnection(socket, socket);
  editor.listen();
}
const projects = new Map();
const rpc = createMessageConnection(process.stdin, process.stdout);
rpc.onRequest("initialize", ({ positionEncodings }) => {
  if (!positionEncodings.includes("utf-16")) throw Error("RX requires UTF-16 offsets");
  return { positionEncoding: "utf-16", diagnosticSource: "rx" };
});
rpc.onRequest("openProject", ({ projectHandle, options, configFileName }) => {
  projects.set(projectHandle, { options, configFileName });
  return {};
});
rpc.onRequest("transform", ({ projectHandle, fileName, content }) => {
  if (!projects.has(projectHandle)) throw Error("unknown project handle");
  const { options, configFileName } = projects.get(projectHandle);
  return editor ? editor.sendRequest("transform", { fileName, content, configFileName }) : transform(fileName, content, options);
});
rpc.onRequest("closeProject", ({ projectHandle }) => {
  projects.delete(projectHandle);
  return null;
});
rpc.listen();
