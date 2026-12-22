// Resolve only exact, condition-independent ESM entries. No package import,
// require.resolve (CJS conditions), type declaration fallback or loader hooks.
const fs = require("node:fs");
const path = require("node:path");
const { isBuiltin } = require("node:module");

const plain = x => x && typeof x === "object" && !Array.isArray(x);
const within = (root, file) => file.startsWith(root + path.sep);
const safePath = s => s.split("/").every(p => /^[\w@.-]+$/.test(p) && ![".", "..", "node_modules"].includes(p));

function targetFor(exports, key) {
  const target = plain(exports) && Object.keys(exports).some(k => k.startsWith("."))
    ? Object.keys(exports).every(k => k.startsWith(".")) && exports[key]
    : key === "." && exports;
  if (typeof target === "string") return target;
  if (!plain(target) || typeof target.default !== "string") return;
  // A different browser, import, development or custom branch would require
  // separate evidence for every consumer. Types are checked independently.
  if (Object.entries(target).every(([k, v]) => k === "types" || v === target.default)) return target.default;
}

function packageEntries() {
  const manifests = new Map();
  function manifest(dir) {
    if (!manifests.has(dir)) {
      const file = path.join(dir, "package.json");
      manifests.set(dir, fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null);
    }
    return manifests.get(dir);
  }

  function moduleFile(root, file) {
    if (!within(root, file) || !/\.m?js$/.test(file) || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) return;
    if (fs.realpathSync(file) !== file) return; // nested symlink or escaping the package
    for (let dir = path.dirname(file); dir !== root; dir = path.dirname(dir)) {
      if (manifest(dir)) return; // independent package scope
    }
    return file;
  }

  function entry(from, spec) {
    if (!safePath(spec) || isBuiltin(spec)) return;
    const parts = spec.split("/");
    if (spec.startsWith("@") && parts.length < 2) return;
    const pkg = parts.splice(0, spec.startsWith("@") ? 2 : 1).join("/");
    const key = parts.length ? "./" + parts.join("/") : ".";
    let scope = true;
    for (let dir = path.dirname(fs.realpathSync(from)); ; dir = path.dirname(dir)) {
      if (scope) {
        const current = manifest(dir);
        if (current?.name === pkg && current.exports) return; // package self-reference
        if (current || path.basename(dir) === "node_modules") scope = false;
      }
      const candidate = path.join(dir, "node_modules", pkg);
      if (fs.existsSync(candidate)) {
        const root = fs.realpathSync(candidate);
        const meta = manifest(root);
        if (meta?.name !== pkg || meta.type !== "module") return;
        const target = targetFor(meta.exports, key);
        if (!target?.startsWith("./") || !safePath(target.slice(2))) return;
        const file = moduleFile(root, path.resolve(root, target));
        if (file) return { root, file };
        return;
      }
      if (path.dirname(dir) === dir) return;
    }
  }

  return {
    entry(from, spec) {
      try { return entry(from, spec); } catch { return undefined; }
    },
    relative(root, from, spec) {
      if (!/^(?:\.\.?\/)+[\w.-]+(?:\/[\w.-]+)*$/.test(spec)) return;
      try { return moduleFile(root, path.resolve(path.dirname(from), spec)); } catch { return undefined; }
    },
  };
}

module.exports = { packageEntries };
