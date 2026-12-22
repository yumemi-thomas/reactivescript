const fs = require("node:fs");
const path = require("node:path");
const { backend, nearest, mappedConfig } = require("./native.js");
const { analysis, listCopy, PROJECTION } = require("./index.js");

// Route file reads through Node for the production gate and watch. Record
// missing paths too, including failed lookups that can change resolution.
function compilerHost(track, projected = false) {
  const { useOS } = backend().serverFS;
  const stat = file => {
    let s;
    try { s = fs.statSync(file, { throwIfNoEntry: false }); } catch {}
    track?.file(file, s);
    return s;
  };
  const host = {
    fileExists: f => !!stat(f)?.isFile(), directoryExists: d => !!stat(d)?.isDirectory(),
    readFile(f) {
      if (!stat(f)?.isFile()) return undefined;
      return fs.readFileSync(f, "utf8");
    },
    realpath(f) { try { return fs.realpathSync(f); } catch { return useOS; } },
    getAccessibleEntries(dir) {
      if (!stat(dir)?.isDirectory()) return useOS;
      const files = [], directories = [], symlinks = [];
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.isSymbolicLink()) symlinks.push(e.name);
        const directory = e.isSymbolicLink() ? stat(path.join(dir, e.name))?.isDirectory() : e.isDirectory();
        (directory ? directories : files).push(e.name);
      }
      track?.directory(dir);
      return { files, directories, symlinks };
    },
    stat, writeFile: useOS, removeFile: useOS,
  };
  if (projected) require("./declarations.js").patchSystem(host);
  return host;
}

class CommandError extends Error {}
function command(api, args) {
  const { options, raw, fileNames, errors } = api.parseCommandLine(args);
  if (errors.length) throw new CommandError(backend().formatDiagnostics(errors, api));
  if (options.project && fileNames.length) throw new CommandError("Cannot mix --project and source files");
  let cfg = options.project || nearest(process.cwd());
  if (cfg && fs.statSync(cfg, { throwIfNoEntry: false })?.isDirectory()) cfg = path.join(cfg, "tsconfig.json");
  let config;
  if (fileNames.length) {
    cfg = path.resolve("tsconfig.json");
    config = { files: fileNames };
  } else {
    if (!cfg) throw new CommandError("Cannot find tsconfig.json");
    const read = api.readConfigFile(cfg);
    if (read.error) throw new CommandError(backend().formatDiagnostics([read.error], api));
    config = read.config;
  }
  // parseCommandLine's enum values are numbers. The config parser expects
  // their CLI spellings. Keep the SDK's normalized paths for file options.
  const overrides = { ...raw };
  if (overrides.lib) overrides.lib = overrides.lib.map(name => name.replace(/^lib\.(.*)\.d\.ts$/, "$1"));
  for (const k of ["project", "watch", "preserveWatchOutput", "pretty", "runExternalCode"]) delete overrides[k];
  for (const [k, value] of Object.entries(overrides)) {
    if (typeof value === "number") {
      const i = args.findIndex(a => a.toLowerCase() === "--" + k.toLowerCase() || a === ({ module: "-m", target: "-t" })[k]);
      if (i >= 0 && !Number.isFinite(Number(args[i + 1]))) overrides[k] = args[i + 1];
    }
  }
  return { cfg, config, overrides, pretty: options.pretty };
}

function check(args, report, track) {
  const ts = backend();
  const real = new ts.API({ fs: compilerHost(track) });
  try {
    const { cfg, config, overrides, pretty } = command(real, args);
    const raw = mappedConfig(cfg, config, path.resolve(__dirname, ".."), overrides);
    const parsed = real.parseJsonConfigFileContent(raw, { configFileName: cfg });
    const options = { ...parsed.options, noEmit: true };
    const conditions = (options.customConditions ?? []).filter(c => c !== PROJECTION);
    options.customConditions = conditions;
    raw.compilerOptions.customConditions = [...conditions, PROJECTION];
    const host = compilerHost(track, true);
    const input = host.readFile, exists = host.fileExists;
    const text = JSON.stringify(raw);
    host.readFile = f => f === cfg ? text : input(f);
    host.fileExists = f => f === cfg || exists(f);
    const projection = new ts.API({ fs: host, runExternalCode: true });
    try {
      const snap = projection.createSnapshot({ openProjects: [cfg] });
      const project = snap.getConfiguredProject(cfg);
      if (!project) throw Error("tsrs could not open " + cfg);
      const p = project.program;
      const diagnostics = ts.sortAndDeduplicateDiagnostics([...parsed.errors, ...p.getConfigFileParsingDiagnostics(),
        ...p.getProgramDiagnostics(), ...p.getGlobalDiagnostics(), ...p.getSyntacticDiagnostics(), ...p.getSemanticDiagnostics()]);
      // A declaration that does not parse binds nothing, so each use of its name is "Cannot find name" too: said once, by the
      // parse error in the same module. Other type errors there are kept.
      const unparsed = file => analysis(file, input(file)).diagnostics?.some(x => x.code === "PARSE");
      const shown = diagnostics.filter(d => !((d.code === 2304 || d.code === 2552) && d.fileName?.endsWith(".rx") && unparsed(d.fileName)));
      const display = shown.map(d => {
        if (!d.fileName?.endsWith(".rx")) return d;
        if (d.code === 5097) return { ...d, text: d.text + " In a bundler project, omit the TypeScript extension on a local helper, for example `./estimate`." };
        if (d.code !== 2550) return d;
        const source = input(d.fileName);
        const copy = source && listCopy(analysis(d.fileName, source).fixes, d.text, d.pos, d.end);
        return copy ? { ...d, text: d.text + " " + copy.title + "." } : d;
      });
      const output = (pretty ? ts.formatDiagnosticsWithColorAndContext : ts.formatDiagnostics)(display, projection);
      const all = [];
      for (const file of p.getSourceFileNames()) {
        if (!file.endsWith(".rx") || file.endsWith(".d.rx")) continue;
        const result = analysis(file, input(file));
        if (result.error) throw Error(result.error);
        all.push({ file, result });
        for (const f of result.inputs ?? []) track?.file(f.replace(/^\0realpath:/, ""));
      }
      const checked = report(all, {
        cfg, parsed, readConfig: f => real.readConfigFile(f).config,
        boundaries: scope => require("./boundary.js").checkBoundaries(real, [], options, scope),
        hostViews: () => require("./split.js").hostViews(real, p, options),
      });
      if (process.env.RX_TSRS_TRACE) {
        const legacy = Object.keys(require.cache).some(f => /[\\/]typescript[\\/]lib[\\/]typescript\.js$/.test(f));
        process.stderr.write("rx-tsc: tsrs 7.1.0 content mapper + host, TS6 loaded=" + legacy + "\n");
      }
      return { output, count: shown.length, report: checked };
    } finally { projection.close(); }
  } catch (e) {
    if (!(e instanceof CommandError)) throw e;
    return { count: 1, output: e.message.trimEnd() + "\n", report: { errors: 0, declarations: [], lines: [] } };
  } finally { real.close(); }
}

module.exports = { check, compilerHost };
