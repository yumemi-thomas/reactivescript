// One optional MO-8l front end for disk builds. The generator asks the compiler
// about resolution via serve, which itself never starts a generator.
const path = require("node:path");
const { createRequire } = require("node:module");

module.exports = function drafts(entry, options = {}, compiler = path.resolve(__dirname, "..")) {
  if (process.env.RX_GENERATE === "0") return [];
  const id = "@reactivescript/language-server/src/generate.js";
  const local = path.resolve(compiler, "../tooling/rx-language-server/src/generate.js");
  for (const [dir, name] of [[path.dirname(entry), id], [compiler, id], [compiler, local]]) {
    const req = createRequire(path.resolve(dir, "package.json"));
    let file;
    try {
      file = req.resolve(name);
      // A Cargo-only checkout also has the generator's source. It is an
      // optional fallback only once its tsrs dependency is available.
      if (name === local) req.resolve("tsrs", { paths: [path.dirname(file)] });
    } catch { continue; }
    const rows = req(file).ensureDeclarations(entry, options);
    for (const r of rows) if (r.removed) console.warn(`[reactivescript] removed an outdated drafted declaration for ${r.spec} that could not be redone (${r.reason}): it is undeclared until it is declared or can be drafted again (MO-8l)`);
    return rows;
  }
  return [];
};
