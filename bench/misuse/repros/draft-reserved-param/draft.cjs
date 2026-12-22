// Drafts ./host.js as generated mode does (tooling/rx-language-server src/declare.js, types only) and prints the row for
// `later`: its rest parameter keeps the name `arguments`, which TypeScript refuses in a module (TY-6 then reports
// DECLARATION_MISMATCH "Invalid use of 'arguments'"). Usage: node draft.cjs (with the language server installed).
const path = require("node:path");
const ls = path.resolve(__dirname, "../../../../tooling/rx-language-server");
const { declare } = require(path.join(ls, "src/declare.js"));
const ts = require(path.join(ls, "src/native.js")).backend();
const text = declare(ts, "./host.js", __dirname, {}, {});
console.log(text.split("\n").filter(l => /later/.test(l)).join("\n"));
