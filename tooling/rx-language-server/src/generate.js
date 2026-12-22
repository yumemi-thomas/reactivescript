// MO-8l: generated declarations. A package an .rx program imports with no declaration in the project (`rx-types/`), the
// package or a shared `@rx-types` package (MO-8k) gets one drafted from its TypeScript types, written to
// `node_modules/.rx-types/<spec>.d.rx`, the last place the compiler looks. Disk builds, the language server and rx-tsc
// call `ensureDeclarations(entry)` before they read the program; `RX_GENERATE=0` (or the plugin's `generate: false`) turns
// it off. The draft is rx-declare's, from types alone (the package is not run). Its fns are io: a name is a convention, not
// a fact, so no draft guesses `pure` (an import nothing reviewed cannot make the checker accept more). What types cannot
// show is left out. Where a component renders what it is given then takes the cautious reading
// (MO-11s); a hook's context (`uses`) and a field that waits or throws (`pending`, `fails`) go unchecked, failing at run
// time as they would in TypeScript, until a project declaration says them. Strict mode counts no generated row verified.
// A draft is redone when the installed version, the drafting rules or the types it was made from change; one that cannot be
// drafted (no types) is not written. A draft is written whole (renamed into place), and only under `.rx-types/`.
// A draft holds the rows for what the program imports from the specifier (src/usage.js), with what those rows need, and
// says so on its `//@ covers` line: a program that imports a name the line does not cover (a new import, a second
// program sharing node_modules) has the draft redone for both sets of names, never read without the new rows. An import
// clause the scanner cannot read drafts the whole module (`//@ covers *`).
const fs = require("node:fs");
const crypto = require("node:crypto");
const path = require("node:path");
const { backend } = require("./native.js");
const { draftLookups, draftChecks } = require("./rxc");
const { draftSession, importProgram } = require("./declare.js");
const { installation } = require("./versions.js");
const { importClauses, pkgOf } = require("./usage.js");

const GENERATED = /^\/\/@ generated (\S+)@(\S+) \(MO-8l, draft (\d+)(?:, types ([0-9a-f]+))?\)/;
const LEGACY = /^\/\/@ generated (\S+)@\S+ \(MO-8l\)/;
// The drafting rules a generated file was written under. A draft is kept only while the package's version and this both
// stand, so a change of rule (2: no guessed purity, 3: disposers and updater callbacks, 4: updater replacements, 5: scoped
// to the program's imports, `//@ covers`) redrafts what an earlier rule wrote. Bump it with any change to what a draft says.
const FORMAT = 9;   // prompt for the read / command decision on promise answers too
const COVERS = /^\/\/@ covers (.*)$/m;

/** Scan the graph once, collecting all names at each resolution site. */
function sites(entry, { text, overlays } = {}) {
  const texts = new Map(Object.entries(overlays ?? {}));
  if (text !== undefined) texts.set(path.resolve(entry), text);
  const needs = new Map();
  for (const c of importClauses([entry], texts)) {
    if (c.local) continue;
    const key = `${c.spec}\0${c.file}`;
    const n = needs.get(key) ?? { spec: c.spec, from: c.file, names: new Set(), whole: false };
    if (c.unknown) n.whole = true; else for (const x of c.names) n.names.add(x.name);
    needs.set(key, n);
  }
  return [...needs.values()];
}
const packageImportSites = (entry, text) => sites(entry, { text }).map(s => [s.spec, s.from]);
/** The package specifiers the program at `entry` imports, each with the first `.rx` module that imports it. */
function packageImports(entry, text) {
  const specs = new Map();
  for (const [spec, f] of packageImportSites(entry, text)) if (!specs.has(spec)) specs.set(spec, f);
  return specs;
}

/** Hash the same declaration graph used for the draft. A package can be
 * just a forwarding entry. Its dependencies can move at the same version. */
function stampReader(ts, inputs) {
  const { useOS } = ts.serverFS;
  const manifests = new Set();
  const track = file => { inputs?.add(file); return useOS; };
  const api = new ts.API({ fs: {
    readFile(file) {
      if (path.basename(file) === "package.json") manifests.add(file);
      return track(file);
    },
    fileExists: inputs ? track : useOS, realpath: inputs ? track : useOS,
    // No file lookup follows a missing directory. Remember it as well
    // so a nearer installation cannot stay hidden behind a cached answer.
    directoryExists: inputs ? dir => {
      if (!fs.existsSync(dir)) inputs.add(dir);
      return useOS;
    } : useOS,
    stat: useOS, getAccessibleEntries: useOS, writeFile: useOS, removeFile: useOS,
  } });
  // Share the native process for this graph only. Each import gets a
  // fresh program and its own manifest set. Only the editor's watch list
  // accumulates reads and failed lookups across the graph.
  function read(spec, from, root) {
    manifests.clear();
    const { snapshot, program, entry, imp } = importProgram({ ...ts, api }, spec, path.dirname(from), { noLib: true });
    try {
      const resolved = program.getResolvedModuleFromModuleSpecifier(imp.moduleSpecifier, entry);
      if (!resolved) return "";
      // TS may walk past an untyped installation and find the same package's
      // declarations higher up. Keep @types and linked workspaces working.
      if (root) {
        const file = path.normalize(resolved.originalPath || resolved.resolvedFileName);
        const suffix = path.join("node_modules", pkgOf(spec)) + path.sep;
        const at = file.lastIndexOf(path.sep + suffix);
        if (at >= 0 && fs.realpathSync(file.slice(0, at + 1 + suffix.length)) !== fs.realpathSync(path.join(root, suffix))) return "";
      }
      const h = crypto.createHash("sha256");
      for (const file of program.getSourceFileNames()) {
        if (file !== entry) h.update(fs.readFileSync(file)).update("\0");
      }
      for (const file of [...manifests].sort()) h.update(fs.readFileSync(file));
      return h.digest("hex").slice(0, 12);
    } finally { snapshot.dispose(); }
  }
  return { read, close: () => api.close() };
}
function typesStamp(ts, spec, from, { root, inputs } = {}) {
  const reader = stampReader(ts, inputs);
  try { return reader.read(spec, from, root); }
  finally { reader.close(); }
}

/** Whether `spec` names a file of its own under `.rx-types/`: a package name and plain path segments. One with `.` or
 *  `..` segments (`kit/../../src/x`), an empty one or a backslash would put the draft elsewhere: beside a source file,
 *  where it would be read as that module's declaration (MO-8a), or outside the project. */
const plainSpec = spec => !spec.includes("\\") && spec.split("/").every(seg => seg !== "" && seg !== "." && seg !== "..");

function cached(file) {
  try { return fs.readFileSync(file, "utf8"); }
  catch (e) { if (e.code === "ENOENT") return null; throw e; }
}

/** Serialize just the final compare and rename. If a sibling added names
 *  while TypeScript was running, retry with its coverage before publishing. */
function publish(file, was, text) {
  const tmp = file + ".tmp";
  let fd;
  for (let i = 0; ; i++) {
    try { fd = fs.openSync(tmp, "wx"); break; }
    catch (e) {
      if (e.code !== "EEXIST" || i === 100) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    }
  }
  let renamed = false;
  try {
    try { if (text !== null) fs.writeFileSync(fd, text); }
    finally { fs.closeSync(fd); }
    if (cached(file) !== was) return false;
    if (text === null) fs.unlinkSync(file);
    else { fs.renameSync(tmp, file); renamed = true; }
    return true;
  } finally { if (!renamed) fs.rmSync(tmp, { force: true }); }
}

/** Try drafts in memory. Only a refused draft needs its export lines checked separately. */
function parseDrafts(texts) {
  const answers = draftChecks(texts);
  return texts.map((text, i) => {
    if (!answers[i].error) return text;
    const lines = text.split("\n");
    const exported = line => /^export\b/.test(line);
    const checks = draftChecks(lines.filter(exported).map(line => line + "\n"));
    let j = 0;
    return lines.map(line => exported(line) && checks[j++].error
      ? `// left out, the .d.rx notation cannot say it: ${line}` : line).join("\n");
  });
}

/** Draft what `entry`'s program imports and nothing declares. Returns what it did, one entry per package specifier:
 *  `{ spec, file, status: "written" | "current" | "declared" | "failed", reason? }`. */
function ensureDeclarations(entry, options = {}) {   // options.text: the entry's text as an editor has it
  if (process.env.RX_GENERATE === "0" || options.generate === false) return [];
  const out = [];
  const groups = new Map();
  const done = new Set();
  const needs = sites(entry, options);
  const lookups = draftLookups(needs);
  for (const [i, need] of needs.entries()) {
    const { spec, from } = need;
    const found = lookups[i];
    if (found?.unavailable) {
      out.push({ spec, file: null, status: "failed", reason: found.unavailable });
      continue;
    }
    const pkg = pkgOf(spec);
    if (found && !/[\\/]node_modules[\\/]\.rx-types[\\/]/.test(found)) { const k = `declared\0${path.resolve(found)}`; if (!done.has(k)) { done.add(k); out.push({ spec, file: found, status: "declared" }); } continue; }
    const dir = path.dirname(from);
    const copy = installation(pkg, dir); if (!copy) continue;   // not installed: the bundler reports it
    const key = `${path.resolve(copy.root, "node_modules", pkg)}\0${spec}`;
    const g = groups.get(key);
    if (g) { for (const n of need.names) g.names.add(n); g.whole ||= need.whole; continue; }
    groups.set(key, { ...need, ...copy });
  }
  const pending = [...groups.values()];
  let reader, writer;
  try {
    return refresh(pending, out, () => reader ??= stampReader(backend(), options.inputs),
      () => writer ??= draftSession(backend()));
  } finally {
    try { writer?.close(); } finally { reader?.close(); }
  }
}
function refresh(pending, out, stamps, drafts) {
  // Keep the graph's order. If another writer won the final compare,
  // prepare that group again with the names now covered on disk.
  while (pending.length) {
    const groups = pending;
    pending = [];
    const batch = groups.map(group => prepare(group, stamps, drafts));
    const parsed = parseDrafts(batch.filter(item => item?.finish).map(item => item.text));
    let next = 0;
    for (const [i, item] of batch.entries()) {
      const result = item?.finish ? item.finish(parsed[next++]) : item;
      if (result) out.push(result); else pending.push(groups[i]);
    }
  }
  return out;
}
function prepare(group, stamps, drafts) {
  const { spec, from, root, version = "0.0.0", names, whole } = group;
  const pkg = pkgOf(spec);
  const dir = path.dirname(from);
  const home = path.join(root, "node_modules", ".rx-types");
  const file = path.join(home, ...spec.split("/")) + ".d.rx";
  // a draft is written under .rx-types/ and nowhere else
  if (!plainSpec(spec) || !file.startsWith(home + path.sep)) { return { spec, file: null, status: "failed", reason: `${spec} is not a package path a draft can be written for (MO-8l)` }; }
  // A cache path alone doesn't give us ownership of its contents.
  const was = cached(file);
  const head = GENERATED.exec(was ?? "");
  if (was !== null && (head || LEGACY.exec(was))?.[1] !== pkg) {
    return { spec, file, status: "declared" };
  }
  const stamp = stamps().read(spec, from, root);
  let covered = null;   // what the draft on disk covers, when it is current in every other way
  if (stamp && head && head[2] === version && Number(head[3]) === FORMAT && (head[4] ?? "") === stamp) {
    const c = COVERS.exec(was)?.[1]?.trim();
    covered = c === "*" ? "*" : new Set((c ?? "").split(/\s+/).filter(n => n && n !== "-"));
    if (covered === "*" || (!whole && [...names].every(n => covered.has(n)))) { return { spec, file, status: "current" }; }
  }
  // a name an earlier program needed stays drafted: two programs sharing node_modules do not redraft each other away
  const scope = whole || covered === "*" ? null : new Set([...names, ...(covered ?? [])].sort());
  let text;
  try {
    if (!stamp) throw new Error(`${spec}: no TypeScript types found for this installation`);
    text = drafts().declare(spec, dir, {}, { only: scope && { names: scope, types: new Set(), sites: [] } });
  } catch (e) {
    // a draft written for another version or under other rules is not kept when it cannot be redone: its rows (an
    // earlier rule's guessed `pure`) would still be read, so the import falls back to undeclared, the cautious reading
    const removed = was !== null;
    if (removed && !publish(file, was, null)) return null;
    return { spec, file, status: "failed", reason: e.message, ...(removed ? { removed } : {}) };
  }
  return { text, finish };
  function finish(checked) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const draft = [
      `//@ generated ${pkg}@${version} (MO-8l, draft ${FORMAT}, types ${stamp}): drafted from ${spec}'s TypeScript types, the package not run. Its fns are io`,
      `// (no draft guesses \`pure\`); a component it is given is checked under a root of its own (MO-11s); a hook's context and`,
      `// a field that waits or throws are not checked. To say them, write rx-types/${spec}.d.rx, which comes first (MO-8k):`,
      `// npx rx-declare ${spec} --out rx-types/${spec}.d.rx (it reads the package's code for evidence; --run also runs it).`,
      checked.trimEnd(),
      "",
    ].join("\n");
    if (!publish(file, was, draft)) return null;
    return { spec, file, status: "written", covers: scope ? [...scope].sort() : "*" };
  }
}

module.exports = { typesStamp, ensureDeclarations, packageImports, packageImportSites, parsing: text => parseDrafts([text])[0] };
